import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronLeft,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  ImagePlus,
  Maximize2,
  MessageSquare,
  Minimize2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, AuthUser, hasPermission } from '../lib/api';
import { navigateHash } from '../lib/hash-router';
import { AssistantMarkdown } from './AssistantMarkdown';
import { AssistantCameraModal, type CapturedImagePayload } from './AssistantCameraModal';

interface AsistenteStatus {
  configured: boolean;
  model: string;
  canUploadImages?: boolean;
  canExportFiles?: boolean;
  debugTools?: boolean;
}

interface ImageAttachment {
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf';
  dataBase64: string;
  previewUrl: string;
}

interface InteractiveGuide {
  titulo: string;
  pasos: Array<{ texto: string; ruta?: string; label?: string }>;
}

interface DownloadFileCard {
  archivoId: string;
  nombreArchivo: string;
  formato: string;
  titulo?: string;
  downloadUrl: string;
}

interface QuickReplyOption {
  label: string;
  respuesta: string;
}

interface ChatTraceItem {
  tool: string;
  summary: string;
  ok: boolean;
}

interface ChatMsg {
  id: number;
  role: 'user' | 'model';
  text: string;
  trace?: ChatTraceItem[];
}

interface ConvSummary {
  id: number;
  titulo: string;
  updatedAt: string;
  mensajesCount: number;
}

interface Props {
  user: AuthUser;
  currentRoute: string;
  mode?: 'floating' | 'page';
}

function formatConvDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('es-AR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16);
  }
}

function inferQuickRepliesFromText(text: string): QuickReplyOption[] {
  const lower = text.toLowerCase();
  const hasQuestion = text.includes('?');
  if (!hasQuestion) return [];

  // Pregunta de formato de exportación (Excel / CSV / Word / PDF)
  const asksFormat =
    /(formato|excel|xlsx|csv|word|pdf)/i.test(text) &&
    ((lower.includes('excel') && lower.includes('pdf')) ||
      (lower.includes('csv') && lower.includes('word')));
  if (asksFormat) {
    const asksTable = /tabla|resumen en pantalla/i.test(text);
    const opts: QuickReplyOption[] = [
      {
        label: asksTable ? 'Excel (.xlsx) + tabla' : 'Excel (.xlsx)',
        respuesta: asksTable
          ? 'En Excel (.xlsx) y mostrame además un resumen en tabla en pantalla.'
          : 'En formato Excel (.xlsx) por favor.',
      },
      {
        label: 'Solo Excel (.xlsx)',
        respuesta: 'Solo en formato Excel (.xlsx), sin tabla en pantalla.',
      },
      { label: 'PDF (.pdf)', respuesta: 'En formato PDF (.pdf) por favor.' },
      { label: 'Word (.doc)', respuesta: 'En formato Word (.doc) por favor.' },
      { label: 'CSV (.csv)', respuesta: 'En formato CSV (.csv) por favor.' },
    ];
    return asksTable ? opts : opts.filter((o) => o.label !== 'Solo Excel (.xlsx)');
  }

  // Pregunta de confirmación Sí / No
  if (/¿(querés|deseás|confirmás|te gustaría|lo genero|procedo)/i.test(text)) {
    return [
      { label: 'Sí, dale', respuesta: 'Sí, por favor hacelo.' },
      { label: 'No, gracias', respuesta: 'No, por ahora no hace falta.' },
    ];
  }

  return [];
}

function extractInteractiveBlocks(raw: string): {
  cleanText: string;
  guides: InteractiveGuide[];
  files: DownloadFileCard[];
  quickReplies: QuickReplyOption[];
} {
  const guides: InteractiveGuide[] = [];
  const files: DownloadFileCard[] = [];
  const quickReplies: QuickReplyOption[] = [];

  let cleanText = raw.replace(/```siga-guia\s*([\s\S]*?)```/gi, (_match, jsonBody: string) => {
    try {
      const parsed = JSON.parse(jsonBody.trim()) as Partial<InteractiveGuide>;
      if (parsed && Array.isArray(parsed.pasos) && parsed.pasos.length > 0) {
        guides.push({
          titulo: String(parsed.titulo || 'Guía paso a paso'),
          pasos: parsed.pasos
            .filter((p) => p && typeof p.texto === 'string' && p.texto.trim())
            .map((p) => ({
              texto: String(p.texto).trim(),
              ruta:
                typeof p.ruta === 'string' && p.ruta.trim().startsWith('/')
                  ? p.ruta.trim()
                  : undefined,
              label: typeof p.label === 'string' && p.label.trim() ? p.label.trim() : undefined,
            })),
        });
        return '';
      }
    } catch {
      // Dejar intacto si vino mal formado
    }
    return _match;
  });

  cleanText = cleanText.replace(/```siga-archivo\s*([\s\S]*?)```/gi, (_match, jsonBody: string) => {
    try {
      const parsed = JSON.parse(jsonBody.trim()) as Partial<DownloadFileCard>;
      if (
        parsed &&
        typeof parsed.downloadUrl === 'string' &&
        parsed.downloadUrl.startsWith('/api/asistente/archivos/')
      ) {
        files.push({
          archivoId: String(parsed.archivoId || ''),
          nombreArchivo: String(parsed.nombreArchivo || 'documento-siga820'),
          formato: String(parsed.formato || 'pdf').toLowerCase(),
          titulo: parsed.titulo ? String(parsed.titulo) : undefined,
          downloadUrl: parsed.downloadUrl,
        });
        return '';
      }
    } catch {
      // Dejar intacto
    }
    return _match;
  });

  cleanText = cleanText.replace(/```siga-opciones\s*([\s\S]*?)```/gi, (_match, jsonBody: string) => {
    try {
      const parsed = JSON.parse(jsonBody.trim()) as {
        opciones?: Array<{ label?: string; respuesta?: string }>;
      };
      if (parsed && Array.isArray(parsed.opciones)) {
        for (const o of parsed.opciones) {
          if (o && typeof o.label === 'string' && o.label.trim()) {
            quickReplies.push({
              label: o.label.trim(),
              respuesta:
                typeof o.respuesta === 'string' && o.respuesta.trim()
                  ? o.respuesta.trim()
                  : o.label.trim(),
            });
          }
        }
        return '';
      }
    } catch {
      // Dejar intacto
    }
    return _match;
  });

  const trimmed = cleanText.trim();
  const finalReplies =
    quickReplies.length > 0 ? quickReplies : inferQuickRepliesFromText(trimmed);

  return { cleanText: trimmed, guides, files, quickReplies: finalReplies };
}

function formatBadgeLabel(fmt: string): { label: string; colorClass: string; isSheet: boolean } {
  if (fmt === 'xlsx' || fmt === 'excel') {
    return {
      label: 'Excel (.xlsx)',
      colorClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      isSheet: true,
    };
  }
  if (fmt === 'csv') {
    return {
      label: 'CSV (.csv)',
      colorClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
      isSheet: true,
    };
  }
  if (fmt === 'word' || fmt === 'doc' || fmt === 'docx') {
    return {
      label: 'Word (.doc)',
      colorClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      isSheet: false,
    };
  }
  return {
    label: 'PDF (.pdf)',
    colorClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    isSheet: false,
  };
}

export function GeminiChatWidget({ user, currentRoute, mode = 'floating' }: Props) {
  const isPage = mode === 'page';
  const [open, setOpen] = useState(isPage);
  const [expandedModal, setExpandedModal] = useState(false);
  const [status, setStatus] = useState<AsistenteStatus | null>(null);
  const [conversacionId, setConversacionId] = useState<number | null>(() => {
    try {
      const saved = sessionStorage.getItem(`siga820-asist-conv-${user.id}`);
      const n = saved ? Number(saved) : NaN;
      return Number.isInteger(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  });
  const [backgroundRunning, setBackgroundRunning] = useState(false);
  const [conversaciones, setConversaciones] = useState<ConvSummary[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<number | null>(null);
  const [previewAtt, setPreviewAtt] = useState<ImageAttachment | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canUploadImages =
    hasPermission(user, 'asistente:subir_imagenes') && status?.canUploadImages !== false;

  const loadConversaciones = async () => {
    setLoadingHistory(true);
    try {
      const res = await apiFetch<{ conversaciones: ConvSummary[] }>(
        '/api/asistente/conversaciones',
      );
      setConversaciones(res.conversaciones ?? []);
    } catch {
      // Silencioso
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    setConversacionId(null);
    setMessages([]);
    setConversaciones([]);
    setAttachments([]);
    setShowHistory(false);
    setErrorMsg(null);
  }, [user.id]);

  useEffect(() => {
    let active = true;
    const fetchStatus = () => {
      apiFetch<AsistenteStatus>('/api/asistente/status')
        .then((st) => {
          if (active) setStatus(st);
        })
        .catch(() => {
          if (active) setStatus(null);
        });
    };
    fetchStatus();
    const onConfigChanged = () => fetchStatus();
    window.addEventListener('siga820:gemini-config-changed', onConfigChanged);
    return () => {
      active = false;
      window.removeEventListener('siga820:gemini-config-changed', onConfigChanged);
    };
  }, [user.id]);

  useEffect(() => {
    try {
      if (conversacionId) {
        sessionStorage.setItem(`siga820-asist-conv-${user.id}`, String(conversacionId));
      } else {
        sessionStorage.removeItem(`siga820-asist-conv-${user.id}`);
      }
    } catch {
      // ignore
    }
  }, [conversacionId, user.id]);

  // Restaurar conversación activa tras recargar la página (F5) y sondear si seguía procesando en el servidor
  useEffect(() => {
    if ((!open && !isPage) || !status?.configured) return;
    let cancelled = false;
    (async () => {
      await loadConversaciones();
      if (cancelled) return;
      if (conversacionId && messages.length === 0) {
        try {
          const res = await apiFetch<{
            conversacion: { id: number; titulo: string; procesando?: boolean };
            mensajes: ChatMsg[];
          }>(`/api/asistente/conversaciones/${conversacionId}`);
          if (cancelled) return;
          setMessages(res.mensajes ?? []);
          setBackgroundRunning(Boolean(res.conversacion?.procesando));
        } catch {
          // Si la conversación fue borrada, limpiamos
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, isPage, status?.configured, user.id]);

  useEffect(() => {
    if (!backgroundRunning || !conversacionId) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch<{
          conversacion: { id: number; procesando?: boolean };
          mensajes: ChatMsg[];
        }>(`/api/asistente/conversaciones/${conversacionId}`);
        setMessages(res.mensajes ?? []);
        if (!res.conversacion?.procesando) {
          setBackgroundRunning(false);
          void loadConversaciones();
        }
      } catch {
        setBackgroundRunning(false);
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [backgroundRunning, conversacionId]);

  useEffect(() => {
    if ((open || isPage) && !showHistory) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, open, isPage, showHistory]);

  // Crear y revocar blob URL cuando se previsualiza un PDF adjunto
  useEffect(() => {
    if (!previewAtt || previewAtt.mimeType !== 'application/pdf') {
      setPreviewBlobUrl(null);
      return;
    }
    try {
      const bin = atob(previewAtt.dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      setPreviewBlobUrl(url);
      return () => URL.revokeObjectURL(url);
    } catch {
      setPreviewBlobUrl(null);
    }
  }, [previewAtt]);

  const startNewConversation = () => {
    setConversacionId(null);
    setMessages([]);
    setAttachments([]);
    setErrorMsg(null);
    setShowHistory(false);
  };

  const openConversation = async (id: number) => {
    setLoadingHistory(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<{
        conversacion: { id: number; titulo: string; procesando?: boolean };
        mensajes: ChatMsg[];
      }>(`/api/asistente/conversaciones/${id}`);
      setConversacionId(res.conversacion.id);
      setMessages(res.mensajes ?? []);
      setBackgroundRunning(Boolean(res.conversacion?.procesando));
      setShowHistory(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar la conversación');
    } finally {
      setLoadingHistory(false);
    }
  };

  const deleteConversation = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await apiFetch(`/api/asistente/conversaciones/${id}`, { method: 'DELETE' });
      setConversaciones((prev) => prev.filter((c) => c.id !== id));
      if (conversacionId === id) {
        setConversacionId(null);
        setMessages([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo eliminar la conversación');
    }
  };

  const suggestions =
    user.rol === 'ESTUDIANTE'
      ? [
          '¿Cómo va mi trayectoria y qué documentos me faltan?',
          'Dame una guía para subir los documentos de mi legajo',
          '¿Cuáles son mis horarios de cursada y próximas mesas?',
        ]
      : user.rol === 'DOCENTE'
        ? [
            'Listá mis cátedras activas y horarios en una tabla',
            'Generame un listado descargable de mis cátedras y mesas',
            'Dame una guía para cargar notas y actas de final',
          ]
        : [
            'Mostrame el estado general de SIGA 820',
            'Armame un listado de aulas registradas para descargar',
            'Dame una guía para crear una cátedra y asignarle aula',
          ];

  const appendAttachment = (img: CapturedImagePayload) => {
    setErrorMsg(null);
    setAttachments((prev) => {
      if (prev.length >= 2) {
        setErrorMsg('Máximo 2 imágenes adjuntas por mensaje. Eliminá una para agregar otra.');
        return prev;
      }
      return [...prev, img];
    });
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    if (!canUploadImages) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length === 0) return;
    e.preventDefault();
    setErrorMsg(null);
    const allowed = new Set(['image/png', 'image/jpeg', 'image/webp']);
    for (const file of imageFiles) {
      const mime = allowed.has(file.type) ? file.type : 'image/png';
      if (file.size > 4 * 1024 * 1024) {
        setErrorMsg('La imagen pegada supera el límite de 4 MB.');
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer la imagen pegada'));
        reader.readAsDataURL(file);
      });
      const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
      const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
      appendAttachment({
        name: file.name && file.name !== 'image.png' ? file.name : `captura-${stamp}.${ext}`,
        mimeType: mime as ImageAttachment['mimeType'],
        dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
        previewUrl: dataUrl,
      });
    }
  };

  const handlePickImage = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    const allowed = new Set(['image/png', 'image/jpeg', 'image/webp']);
    const next: ImageAttachment[] = [...attachments];
    for (const file of Array.from(files)) {
      if (next.length >= 2) break;
      if (!allowed.has(file.type)) {
        setErrorMsg('Solo se permiten imágenes PNG, JPEG o WEBP.');
        continue;
      }
      if (file.size > 4 * 1024 * 1024) {
        setErrorMsg(`La imagen "${file.name}" supera el máximo de 4 MB.`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
        reader.readAsDataURL(file);
      });
      next.push({
        name: file.name,
        mimeType: file.type as ImageAttachment['mimeType'],
        dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
        previewUrl: dataUrl,
      });
    }
    setAttachments(next);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const sendMessage = async (textToSend?: string) => {
    const text = (textToSend ?? input).trim();
    if ((!text && attachments.length === 0) || sending) return;
    const effectiveText = text || 'Analizá esta imagen adjunta.';
    const currentAttachments = [...attachments];
    setErrorMsg(null);
    const displayMsg =
      currentAttachments.length > 0
        ? `${effectiveText}\n[Imagen adjunta: ${currentAttachments.map((a) => a.name).join(', ')}]`
        : effectiveText;
    const userMsg: ChatMsg = { id: Date.now(), role: 'user', text: displayMsg };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setAttachments([]);
    setSending(true);

    try {
      const res = await apiFetch<{
        ok: boolean;
        conversacionId?: number | null;
        reply: string;
        trace?: ChatTraceItem[];
      }>('/api/asistente/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversacionId: conversacionId ?? undefined,
          messages: nextHistory.slice(-16).map((m) => ({ role: m.role, text: m.text })),
          attachments:
            currentAttachments.length > 0
              ? currentAttachments.map((a) => ({
                  mimeType: a.mimeType,
                  dataBase64: a.dataBase64,
                  name: a.name,
                }))
              : undefined,
          currentRoute,
        }),
      });
      if (res.conversacionId) {
        setConversacionId(res.conversacionId);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'model',
          text: res.reply,
          trace: res.trace ?? [],
        },
      ]);
      void loadConversaciones();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error consultando al asistente');
    } finally {
      setSending(false);
    }
  };

  if (!status?.configured) {
    if (isPage) {
      return (
        <div className="siga-card p-6 text-center text-sm text-[var(--text-muted)]">
          El Asistente AI no tiene una clave configurada actualmente.
        </div>
      );
    }
    return null;
  }

  const handleDownloadFile = async (f: DownloadFileCard) => {
    setErrorMsg(null);
    setDownloadingId(f.archivoId || f.downloadUrl);
    try {
      const res = await fetch(f.downloadUrl, { credentials: 'include' });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `No se pudo descargar el archivo (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = f.nombreArchivo || 'archivo-siga820';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error descargando el archivo.');
    } finally {
      setDownloadingId(null);
    }
  };

  const renderHistoryList = (compact: boolean) => (
    <div className="space-y-2">
      {loadingHistory ? (
        <div className="flex items-center gap-2 py-6 text-sm text-[var(--text-muted)]">
          <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />
          Cargando conversaciones...
        </div>
      ) : conversaciones.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg)] p-5 text-center text-sm text-[var(--text-muted)]">
          <MessageSquare className="mx-auto mb-2 h-6 w-6 opacity-50" />
          <p className="font-semibold text-[var(--text)]">Sin conversaciones previas</p>
          {!compact && (
            <p className="mt-1 text-xs">
              Cada consulta queda guardada acá para retomarla cuando quieras.
            </p>
          )}
        </div>
      ) : (
        conversaciones.map((conv) => {
          const active = conv.id === conversacionId;
          return (
            <div
              key={conv.id}
              role="button"
              tabIndex={0}
              onClick={() => void openConversation(conv.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void openConversation(conv.id);
                }
              }}
              className={`group flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-2.5 transition ${
                active
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)]'
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-[var(--text)]">{conv.titulo}</p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {formatConvDate(conv.updatedAt)} · {conv.mensajesCount} msg
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => void deleteConversation(conv.id, e)}
                title="Eliminar conversación"
                aria-label="Eliminar conversación"
                className="shrink-0 rounded-lg p-1 text-[var(--text-muted)] opacity-70 hover:bg-rose-500/10 hover:text-rose-600 hover:opacity-100"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          );
        })
      )}
    </div>
  );

  const renderMessagesBody = () => (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
      {messages.length === 0 ? (
        <div className="mx-auto max-w-2xl space-y-4 py-2">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
            <p className="font-display text-base font-bold text-[var(--text)]">
              ¡Hola, {user.nombre.split(' ')[0]}!
            </p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">
              ¿En qué te puedo ayudar hoy? Podés consultarme sobre tus materias, horarios, pedir
              guías con accesos directos o solicitar listados en Excel, CSV, Word o PDF.
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Sugerencias rápidas
            </p>
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void sendMessage(s)}
                className="block w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-left text-sm font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/40 hover:text-[var(--accent)]"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : (
        messages.map((m, mIdx) => {
          const isLastMessage = mIdx === messages.length - 1;
          const parsed =
            m.role === 'model'
              ? extractInteractiveBlocks(m.text)
              : { cleanText: m.text, guides: [], files: [], quickReplies: [] };
          return (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              {parsed.cleanText && (
                <div
                  className={`max-w-[94%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'whitespace-pre-wrap bg-[#0F2744] text-white dark:bg-[#0D9488]'
                      : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]'
                  }`}
                >
                  {m.role === 'model' ? (
                    <AssistantMarkdown
                      text={parsed.cleanText}
                      compact={!isPage && !expandedModal}
                      onNavigateRoute={(route) => {
                        if (!isPage && expandedModal) setExpandedModal(false);
                        navigateHash(route);
                      }}
                      onRequestExpand={!isPage && !expandedModal ? () => setExpandedModal(true) : undefined}
                    />
                  ) : (
                    parsed.cleanText
                  )}
                </div>
              )}

              {/* Tarjetas de descarga de archivos generados (Excel, CSV, Word, PDF) */}
              {parsed.files.map((f, fIdx) => {
                const badge = formatBadgeLabel(f.formato);
                return (
                  <div
                    key={fIdx}
                    className="mt-2 flex w-full max-w-xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface)] p-3.5 shadow-sm"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                        {badge.isSheet ? (
                          <FileSpreadsheet className="h-5 w-5" />
                        ) : (
                          <FileText className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-display text-sm font-bold text-[var(--text)]">
                          {f.titulo || f.nombreArchivo}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${badge.colorClass}`}>
                            {badge.label}
                          </span>
                          <span className="truncate font-mono text-xs text-[var(--text-muted)]">
                            {f.nombreArchivo}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingId === (f.archivoId || f.downloadUrl)}
                      onClick={() => void handleDownloadFile(f)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
                    >
                      {downloadingId === (f.archivoId || f.downloadUrl) ? (
                        <RefreshCw className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      Descargar
                    </button>
                  </div>
                );
              })}

              {/* Tarjetas interactivas de Guía paso a paso */}
              {parsed.guides.map((g, gIdx) => (
                <div
                  key={gIdx}
                  className="mt-2 w-full max-w-2xl rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 p-3.5 text-sm"
                >
                  <p className="flex items-center gap-2 font-display text-sm font-bold text-[#0F2744] dark:text-teal-200">
                    <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    {g.titulo}
                  </p>
                  <ol className="mt-2.5 space-y-2">
                    {g.pasos.map((p, pIdx) => (
                      <li
                        key={pIdx}
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5"
                      >
                        <p className="text-sm leading-snug text-[var(--text)]">
                          <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#0F2744] text-xs font-bold text-white dark:bg-[#0D9488]">
                            {pIdx + 1}
                          </span>
                          {p.texto}
                        </p>
                        {p.ruta && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!isPage && expandedModal) setExpandedModal(false);
                              navigateHash(p.ruta!);
                            }}
                            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white transition hover:opacity-90 dark:bg-[#0D9488]"
                          >
                            <span>{p.label || `Abrir ${p.ruta}`}</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}

              {/* Botones de respuesta rápida clicables (solo en el último mensaje del asistente) */}
              {m.role === 'model' &&
                isLastMessage &&
                !sending &&
                parsed.quickReplies.length > 0 && (
                  <div className="mt-2 flex max-w-[94%] flex-wrap gap-1.5">
                    {parsed.quickReplies.map((opt, oIdx) => (
                      <button
                        key={oIdx}
                        type="button"
                        onClick={() => void sendMessage(opt.respuesta)}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/45 bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[#0F2744] shadow-xs transition hover:border-[var(--accent)] hover:bg-[#0F2744] hover:text-white dark:text-teal-200 dark:hover:bg-[#0D9488] dark:hover:text-white"
                      >
                        <span>{opt.label}</span>
                        <ArrowRight className="h-3 w-3 opacity-75" />
                      </button>
                    ))}
                  </div>
                )}

              {/* Trazas internas SOLO si el Administrador activó el Modo DEBUG en #/avanzado */}
              {status.debugTools && m.trace && m.trace.length > 0 && (
                <div className="mt-1.5 flex max-w-[94%] flex-wrap gap-1">
                  {m.trace.map((t, idx) => (
                    <span
                      key={idx}
                      title={t.summary}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] ${
                        t.ok
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {t.tool === 'buscar_acciones_mcp' ? (
                        <Wrench className="h-3 w-3" />
                      ) : t.ok ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      {t.tool}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })
      )}

      {(sending || backgroundRunning) && (
        <div className="inline-flex items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm text-[var(--text-muted)]">
          <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />
          {backgroundRunning && !sending
            ? 'Retomando operación en curso en el servidor...'
            : 'Buscando herramientas para contestarte...'}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );

  const renderInputBar = () => (
    <div
      onPaste={(e) => void handlePaste(e)}
      className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-3.5"
    >
      {attachments.length > 0 && (
        <div className="mb-3 space-y-2">
          <div className="flex flex-wrap gap-2.5">
            {attachments.map((att, idx) => (
              <div
                key={idx}
                className="relative flex w-24 flex-col items-center rounded-xl border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-xs"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteIdx(idx);
                  }}
                  aria-label={`Eliminar ${att.name}`}
                  title="Eliminar archivo"
                  className="absolute -right-2 -top-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded-full bg-rose-600 text-white shadow-md transition hover:scale-105 hover:bg-rose-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAtt(att)}
                  title="Hacer clic para ver más grande"
                  className="w-full cursor-pointer text-left transition hover:opacity-90"
                >
                  {att.mimeType === 'application/pdf' ? (
                    <div className="flex h-16 w-full flex-col items-center justify-center rounded-lg bg-rose-500/10 text-rose-700 dark:text-rose-300">
                      <FileText className="h-6 w-6" />
                      <span className="mt-0.5 text-[10px] font-extrabold uppercase">Ver PDF</span>
                    </div>
                  ) : (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="h-16 w-full rounded-lg object-cover"
                    />
                  )}
                  <span className="mt-1 block w-full truncate text-center text-[11px] font-semibold text-[var(--text-muted)]">
                    {att.name}
                  </span>
                </button>
              </div>
            ))}
          </div>

          {confirmDeleteIdx !== null && attachments[confirmDeleteIdx] && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs">
              <span className="font-semibold text-rose-800 dark:text-rose-200">
                ¿Eliminar archivo «{attachments[confirmDeleteIdx].name}»?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteIdx(null)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--text)]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachments((prev) => prev.filter((_, i) => i !== confirmDeleteIdx));
                    setConfirmDeleteIdx(null);
                  }}
                  className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700"
                >
                  Eliminar
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="flex items-center gap-2"
      >
        {canUploadImages && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="hidden"
              onChange={(e) => void handlePickImage(e.target.files)}
            />
            <button
              type="button"
              disabled={sending || attachments.length >= 2}
              onClick={() => fileInputRef.current?.click()}
              title="Adjuntar imagen (o pegá con Ctrl+V / Cmd+V)"
              aria-label="Adjuntar imagen"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
            >
              <ImagePlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={sending || attachments.length >= 2}
              onClick={() => setCameraModalOpen(true)}
              title="Escanear con cámara (PC o celular por QR)"
              aria-label="Escanear con cámara"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
            >
              <Camera className="h-4 w-4" />
            </button>
          </>
        )}
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder={
            canUploadImages
              ? 'Escribí, pegá una captura (Ctrl+V) o pedí un listado...'
              : 'Escribí tu consulta, pedí una guía o un listado...'
          }
          className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm focus:border-[var(--accent)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || (!input.trim() && attachments.length === 0)}
          aria-label="Enviar mensaje"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F2744] text-white hover:opacity-90 disabled:opacity-40 dark:bg-[#0D9488]"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
      {cameraModalOpen && (
        <AssistantCameraModal
          onCaptured={appendAttachment}
          onClose={() => setCameraModalOpen(false)}
        />
      )}
      {previewAtt &&
        createPortal(
          <div
            onClick={() => setPreviewAtt(null)}
            className="no-print fixed inset-0 z-[140] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex h-[84vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 bg-[#0F2744] px-4 py-3 text-white">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-teal-300" />
                  <span className="truncate font-display text-sm font-bold">{previewAtt.name}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <a
                    href={
                      previewAtt.mimeType === 'application/pdf'
                        ? previewBlobUrl || '#'
                        : previewAtt.previewUrl
                    }
                    download={previewAtt.name}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-bold text-white hover:bg-white/20"
                  >
                    <Download className="h-3.5 w-3.5" /> Descargar
                  </a>
                  <button
                    type="button"
                    onClick={() => setPreviewAtt(null)}
                    aria-label="Cerrar vista previa"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 hover:bg-white/15 hover:text-white"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-slate-950/90 p-3">
                {previewAtt.mimeType === 'application/pdf' ? (
                  previewBlobUrl ? (
                    <iframe
                      src={previewBlobUrl}
                      title={previewAtt.name}
                      className="h-full w-full rounded-xl bg-white"
                    />
                  ) : (
                    <p className="text-sm text-white/80">Cargando vista previa del PDF...</p>
                  )
                ) : (
                  <img
                    src={previewAtt.previewUrl}
                    alt={previewAtt.name}
                    className="max-h-full max-w-full rounded-xl object-contain shadow-lg"
                  />
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );

  // MODO PÁGINA COMPLETA (#/asistente — pestaña dedicada con sidebar de conversaciones)
  if (isPage) {
    return (
      <div className="grid h-[calc(100vh-8.5rem)] min-h-[540px] grid-cols-1 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm lg:grid-cols-[280px_1fr]">
        <aside className="hidden min-h-0 flex-col border-r border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3.5 lg:flex">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-[var(--text)]">Conversaciones</h3>
            <button
              type="button"
              onClick={startNewConversation}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-2.5 py-1.5 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
            >
              <Plus className="h-3.5 w-3.5" /> Nueva
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{renderHistoryList(true)}</div>
        </aside>

        <div className="flex min-h-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 bg-[#0F2744] px-4 py-3 text-white">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-teal-300" />
              <h2 className="truncate whitespace-nowrap font-display text-sm font-bold">
                Asistente AI · SIGA 820
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-white/85 hover:bg-white/10 lg:hidden"
              >
                <History className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={startNewConversation}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <Plus className="h-4 w-4" /> Nueva
              </button>
            </div>
          </div>

          {showHistory ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="mb-3 inline-flex items-center gap-1 text-sm font-bold text-[var(--accent)] hover:underline"
              >
                <ChevronLeft className="h-4 w-4" /> Volver al chat
              </button>
              {renderHistoryList(false)}
            </div>
          ) : (
            <>
              {renderMessagesBody()}
              {renderInputBar()}
            </>
          )}
        </div>
      </div>
    );
  }

  // MODO FLOTANTE (compacto o modal amplio centrado)
  const panelContent = (
    <div
      className={
        expandedModal
          ? 'flex h-[84vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl'
          : 'no-print fixed bottom-20 right-3 z-[95] flex h-[600px] max-h-[84vh] w-[calc(100vw-1.5rem)] max-w-[460px] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl lg:bottom-6 lg:right-6'
      }
    >
      {/* Header compacto en 1 sola línea */}
      <div className="flex shrink-0 items-center justify-between gap-2 bg-[#0F2744] px-4 py-3 text-white">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-teal-300" />
          <h2 className="truncate whitespace-nowrap font-display text-sm font-bold tracking-tight">
            Asistente AI · SIGA 820
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const next = !showHistory;
              setShowHistory(next);
              if (next) void loadConversaciones();
            }}
            title="Conversaciones anteriores"
            className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold transition ${
              showHistory
                ? 'bg-teal-500/25 text-teal-100 ring-1 ring-teal-300/40'
                : 'text-white/85 hover:bg-white/10 hover:text-white'
            }`}
          >
            <History className="h-4 w-4" />
            {conversaciones.length > 0 && (
              <span className="rounded-full bg-white/15 px-1.5 text-[11px]">
                {conversaciones.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={startNewConversation}
            title="Nueva conversación"
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2 text-xs font-semibold text-white hover:bg-white/20"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Nueva</span>
          </button>
          <button
            type="button"
            onClick={() => setExpandedModal((v) => !v)}
            title={expandedModal ? 'Volver a ventana compacta' : 'Agrandar en modal'}
            aria-label={expandedModal ? 'Reducir ventana' : 'Agrandar ventana'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/85 hover:bg-white/15 hover:text-white"
          >
            {expandedModal ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <a
            href={`${window.location.pathname}#/asistente`}
            target="_blank"
            rel="noopener noreferrer"
            title="Abrir en una pestaña aparte"
            aria-label="Abrir en pestaña aparte"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/85 hover:bg-white/15 hover:text-white"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
          <button
            type="button"
            onClick={() => {
              setExpandedModal(false);
              setOpen(false);
            }}
            aria-label="Cerrar asistente"
            title="Cerrar"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Cuerpo */}
      {showHistory ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          <div className="mb-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="inline-flex items-center gap-1 text-sm font-bold text-[var(--accent)] hover:underline"
            >
              <ChevronLeft className="h-4 w-4" /> Volver al chat
            </button>
            <button
              type="button"
              onClick={startNewConversation}
              className="inline-flex items-center gap-1 rounded-xl bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
            >
              <Plus className="h-3.5 w-3.5" /> Nueva conversación
            </button>
          </div>
          {renderHistoryList(false)}
        </div>
      ) : (
        <>
          {renderMessagesBody()}
          {renderInputBar()}
        </>
      )}
    </div>
  );

  return createPortal(
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Abrir Asistente AI"
          className="no-print fixed bottom-20 right-4 z-[90] inline-flex items-center gap-2 rounded-full bg-[#0F2744] px-4 py-3 text-sm font-bold text-white shadow-xl ring-1 ring-white/15 transition hover:scale-[1.03] hover:bg-[#16375E] lg:bottom-6 lg:right-6 dark:bg-[#0D9488] dark:hover:bg-[#0F766E]"
        >
          <Sparkles className="h-4 w-4 text-teal-200 dark:text-white" />
          <span>Asistente AI</span>
        </button>
      )}

      {open &&
        (expandedModal ? (
          <div className="no-print fixed inset-0 z-[110] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
            {panelContent}
          </div>
        ) : (
          panelContent
        ))}
    </>,
    document.body,
  );
}

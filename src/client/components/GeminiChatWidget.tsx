import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  History,
  ImagePlus,
  MessageSquare,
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

interface AsistenteStatus {
  configured: boolean;
  model: string;
  canUploadImages?: boolean;
  debugTools?: boolean;
}

interface ImageAttachment {
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  dataBase64: string;
  previewUrl: string;
}

interface InteractiveGuide {
  titulo: string;
  pasos: Array<{ texto: string; ruta?: string; label?: string }>;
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

function extractGuidesFromReply(raw: string): { cleanText: string; guides: InteractiveGuide[] } {
  const guides: InteractiveGuide[] = [];
  const cleanText = raw
    .replace(/```siga-guia\s*([\s\S]*?)```/gi, (_match, jsonBody: string) => {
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
        // Si el JSON vino mal formado, dejamos el texto intacto
      }
      return _match;
    })
    .trim();
  return { cleanText, guides };
}

/** Renderiza negritas, cursivas y código inline de forma segura (sin dangerouslySetInnerHTML). */
function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const regex = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-bold text-[var(--text)]">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--accent)]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

/** Formatea Markdown limpio (encabezados, listas, separadores y párrafos) para las respuestas de Gemini. */
function FormattedMarkdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      i++;
      continue;
    }

    // Separador horizontal
    if (/^[-*_]{3,}$/.test(line)) {
      blocks.push(<hr key={blockKey++} className="my-2.5 border-[var(--border)]" />);
      i++;
      continue;
    }

    // Encabezados (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      blocks.push(
        <p
          key={blockKey++}
          className={
            level === 1
              ? 'mt-2 font-display text-base font-extrabold text-[var(--text)]'
              : level === 2
                ? 'mt-2 font-display text-[15px] font-bold text-[var(--text)]'
                : 'mt-1.5 font-display text-sm font-bold text-[#0F2744] dark:text-teal-200'
          }
        >
          {renderInlineMarkdown(content)}
        </p>,
      );
      i++;
      continue;
    }

    // Lista con viñetas (* o -)
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={blockKey++} className="my-1.5 space-y-1 pl-4 list-disc marker:text-[var(--accent)]">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Lista numerada (1. 2. ...)
    if (/^\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol
          key={blockKey++}
          className="my-1.5 space-y-1 pl-5 list-decimal marker:font-semibold marker:text-[var(--accent)]"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Párrafo normal (agrupa líneas contiguas que no inicien bloque)
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3}\s+|[-*•]\s+|\d+[.)]\s+|[-*_]{3,}$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={blockKey++} className="leading-relaxed">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>,
    );
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

export function GeminiChatWidget({ user, currentRoute }: Props) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AsistenteStatus | null>(null);
  const [conversacionId, setConversacionId] = useState<number | null>(null);
  const [conversaciones, setConversaciones] = useState<ConvSummary[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [sending, setSending] = useState(false);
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
      // Silencioso si no hay conversaciones aún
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

  // Consultar estado de configuración al montar y cuando el Admin cambia algo en Avanzado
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
    if (!open || !status?.configured) return;
    void loadConversaciones();
  }, [open, status?.configured, user.id]);

  useEffect(() => {
    if (open && !showHistory) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, open, showHistory]);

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
        conversacion: { id: number; titulo: string };
        mensajes: ChatMsg[];
      }>(`/api/asistente/conversaciones/${id}`);
      setConversacionId(res.conversacion.id);
      setMessages(res.mensajes ?? []);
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
            'Listá mis cátedras activas y horarios',
            'Dame una guía para cargar notas y actas de final',
            '¿Qué aulas hay registradas en el instituto?',
          ]
        : [
            'Mostrame el estado general de SIGA 820',
            'Dame una guía para crear una cátedra y asignarle aula',
            'Listá las mesas de final abiertas',
          ];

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

  // Si no hay GEMINI_API_KEY configurada, no renderizar nada del asistente
  if (!status?.configured) {
    return null;
  }

  return createPortal(
    <>
      {/* Botón flotante */}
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

      {/* Ventana del Asistente */}
      {open && (
        <div className="no-print fixed bottom-20 right-3 z-[95] flex h-[600px] max-h-[84vh] w-[calc(100vw-1.5rem)] max-w-[460px] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl lg:bottom-6 lg:right-6">
          {/* Header compacto en 1 sola línea */}
          <div className="flex shrink-0 items-center justify-between gap-2 bg-[#0F2744] px-4 py-3 text-white">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-teal-300" />
              <h2 className="truncate whitespace-nowrap font-display text-sm font-bold tracking-tight">
                Asistente AI · SIGA 820
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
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
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">Nueva</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar asistente"
                title="Cerrar"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 transition hover:bg-white/15 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Cuerpo: Historial o Chat */}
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

              {loadingHistory ? (
                <div className="flex items-center gap-2 py-8 text-sm text-[var(--text-muted)]">
                  <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />
                  Cargando conversaciones...
                </div>
              ) : conversaciones.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg)] p-6 text-center text-sm text-[var(--text-muted)]">
                  <MessageSquare className="mx-auto mb-2 h-7 w-7 opacity-50" />
                  <p className="font-semibold text-[var(--text)]">
                    Todavía no tenés conversaciones guardadas
                  </p>
                  <p className="mt-1 text-xs">
                    Cada consulta que hagas queda guardada acá para retomarla cuando quieras.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {conversaciones.map((conv) => {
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
                        className={`group flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 transition ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[var(--text)]">
                            {conv.titulo}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            {formatConvDate(conv.updatedAt)} · {conv.mensajesCount} mensajes
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => void deleteConversation(conv.id, e)}
                          title="Eliminar conversación"
                          aria-label="Eliminar conversación"
                          className="shrink-0 rounded-lg p-1.5 text-[var(--text-muted)] opacity-75 hover:bg-rose-500/10 hover:text-rose-600 hover:opacity-100"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
              {messages.length === 0 ? (
                <div className="space-y-4 py-2">
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
                    <p className="font-display text-base font-bold text-[var(--text)]">
                      ¡Hola, {user.nombre.split(' ')[0]}!
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">
                      ¿En qué te puedo ayudar hoy? Podés consultarme sobre tus materias, horarios,
                      trámites o pedirme una guía paso a paso con accesos directos.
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
                messages.map((m) => {
                  const parsed =
                    m.role === 'model'
                      ? extractGuidesFromReply(m.text)
                      : { cleanText: m.text, guides: [] };
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                    >
                      {parsed.cleanText && (
                        <div
                          className={`max-w-[92%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                            m.role === 'user'
                              ? 'whitespace-pre-wrap bg-[#0F2744] text-white dark:bg-[#0D9488]'
                              : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]'
                          }`}
                        >
                          {m.role === 'model' ? (
                            <FormattedMarkdown text={parsed.cleanText} />
                          ) : (
                            parsed.cleanText
                          )}
                        </div>
                      )}

                      {parsed.guides.map((g, gIdx) => (
                        <div
                          key={gIdx}
                          className="mt-2 w-full rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 p-3.5 text-sm"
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
                                    onClick={() => navigateHash(p.ruta!)}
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

                      {/* Trazas internas SOLO si el Administrador activó el Modo DEBUG en #/avanzado */}
                      {status.debugTools && m.trace && m.trace.length > 0 && (
                        <div className="mt-1.5 flex max-w-[92%] flex-wrap gap-1">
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

              {sending && (
                <div className="inline-flex items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm text-[var(--text-muted)]">
                  <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />
                  Buscando herramientas para contestarte...
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}

          {/* Barra de entrada */}
          {!showHistory && (
            <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-3.5">
              {attachments.length > 0 && (
                <div className="mb-2.5 flex flex-wrap gap-2">
                  {attachments.map((att, idx) => (
                    <div
                      key={idx}
                      className="relative flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-1.5 pr-7"
                    >
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="h-9 w-9 rounded-lg object-cover"
                      />
                      <span className="max-w-[120px] truncate text-xs font-semibold">
                        {att.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Quitar imagen"
                        className="absolute right-1.5 top-1.5 rounded p-0.5 text-[var(--text-muted)] hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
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
                      title="Adjuntar imagen (PNG/JPEG/WEBP, máx. 4 MB)"
                      aria-label="Adjuntar imagen"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
                    >
                      <ImagePlus className="h-4 w-4" />
                    </button>
                  </>
                )}
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={sending}
                  placeholder="Escribí tu consulta o pedí una guía..."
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
            </div>
          )}
        </div>
      )}
    </>,
    document.body,
  );
}

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ExternalLink,
  History,
  ImagePlus,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, AuthUser, hasPermission, ROL_LABELS } from '../lib/api';
import { navigateHash } from '../lib/hash-router';

interface GeminiModelOption {
  id: string;
  nombre: string;
  descripcion: string;
}

interface AsistenteStatus {
  configured: boolean;
  model: string;
  availableModels: GeminiModelOption[];
  canConfigureInUi: boolean;
  allowedActionsCount: number;
  canUploadImages?: boolean;
  profileSummary?: string[];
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
  modelUsed?: string;
}

interface ConvSummary {
  id: number;
  titulo: string;
  modelo: string;
  createdAt: string;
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

export function GeminiChatWidget({ user, currentRoute }: Props) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AsistenteStatus | null>(null);
  const [selectedModel, setSelectedModel] = useState('gemini-3.5-flash');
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

  // Al cambiar de usuario (ej. switch demo), reiniciar la conversación en pantalla
  useEffect(() => {
    setConversacionId(null);
    setMessages([]);
    setConversaciones([]);
    setShowHistory(false);
    setErrorMsg(null);
  }, [user.id]);

  // Consultar estado de configuración al montar y cuando el Admin actualiza la clave
  useEffect(() => {
    let active = true;
    const fetchStatus = () => {
      apiFetch<AsistenteStatus>('/api/asistente/status')
        .then((st) => {
          if (!active) return;
          setStatus(st);
          setSelectedModel((prev) => prev || st.model || 'gemini-3.5-flash');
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
    setErrorMsg(null);
    setShowHistory(false);
  };

  const openConversation = async (id: number) => {
    setLoadingHistory(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch<{
        conversacion: { id: number; titulo: string; modelo: string };
        mensajes: ChatMsg[];
      }>(`/api/asistente/conversaciones/${id}`);
      setConversacionId(res.conversacion.id);
      setSelectedModel(res.conversacion.modelo || selectedModel);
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
      ? ['¿Cómo va mi trayectoria y promedio?', '¿Cuáles son mis horarios de cursada?', '¿Qué mesas de final hay abiertas?']
      : user.rol === 'DOCENTE'
        ? ['Listá mis cátedras activas', '¿Qué aulas hay en el edificio?', '¿Quién está en el organigrama?']
        : ['Mostrame el estado general de SIGA 820', '¿Qué aulas hay registradas por piso?', 'Listá las mesas de final abiertas'];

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
        model: string;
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
          model: selectedModel,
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
          modelUsed: res.model,
        },
      ]);
      void loadConversaciones();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error consultando al asistente Gemini');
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
          aria-label="Abrir Asistente Gemini"
          className="no-print fixed bottom-20 right-4 z-[90] inline-flex items-center gap-2 rounded-full bg-[#0F2744] px-4 py-3 text-xs font-bold text-white shadow-xl ring-1 ring-white/15 transition hover:scale-[1.03] hover:bg-[#16375E] lg:bottom-6 lg:right-6 dark:bg-[#0D9488] dark:hover:bg-[#0F766E]"
        >
          <Sparkles className="h-4 w-4 text-teal-200 dark:text-white" />
          <span>Asistente Gemini</span>
        </button>
      )}

      {/* Panel de Chat */}
      {open && (
        <div className="no-print fixed bottom-20 right-3 z-[95] flex h-[540px] max-h-[80vh] w-[calc(100vw-1.5rem)] max-w-[420px] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl lg:bottom-6 lg:right-6">
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#0F2744] px-4 py-3 text-white">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-teal-300" />
                <p className="font-display text-sm font-bold">Asistente Gemini · SIGA 820</p>
              </div>
              <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-teal-100/85">
                <ShieldCheck className="h-3 w-3 shrink-0 text-teal-300" />
                <span>
                  {ROL_LABELS[user.rol]}
                  {status ? ` · ${status.allowedActionsCount} acciones MCP habilitadas` : ''}
                </span>
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !showHistory;
                  setShowHistory(next);
                  if (next) void loadConversaciones();
                }}
                title="Ver conversaciones anteriores"
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  showHistory
                    ? 'bg-teal-500/25 text-teal-100 ring-1 ring-teal-300/40'
                    : 'text-white/85 hover:bg-white/10 hover:text-white'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Conversaciones</span>
                {conversaciones.length > 0 && (
                  <span className="rounded-full bg-white/15 px-1.5 py-0.2 text-[10px]">
                    {conversaciones.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={startNewConversation}
                title="Nueva conversación"
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[11px] font-semibold text-white hover:bg-white/20"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Nueva</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar asistente"
                className="rounded-lg p-1.5 text-white/75 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Barra de modelo y contexto personalizado */}
          {status && (
            <div className="shrink-0 space-y-1.5 border-b border-[var(--border)] bg-[var(--bg-subtle)]/70 px-3.5 py-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-muted)]">Modelo:</span>
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--text)]"
                >
                  {(status.availableModels ?? []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nombre}
                    </option>
                  ))}
                </select>
              </div>
              {status.profileSummary && status.profileSummary.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Contexto cargado:
                  </span>
                  {status.profileSummary.map((badge, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]"
                    >
                      {badge}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Aviso si falta GEMINI_API_KEY */}
          {status && !status.configured && (
            <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
              <p className="font-bold">Falta configurar GEMINI_API_KEY</p>
              <p className="mt-0.5 text-[11px]">
                Pedile a un Administrador que pegue una clave gratuita de Google AI Studio en Setup.
              </p>
              {user.rol === 'ADMIN' && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigateHash('/setup');
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-2.5 py-1 text-[11px] font-bold text-white dark:bg-[#0D9488]"
                >
                  <ExternalLink className="h-3 w-3" /> Ir a Setup para pegar la clave
                </button>
              )}
            </div>
          )}

          {/* Historial de conversaciones o Chat activo */}
          {showHistory ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-xs">
              <div className="mb-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent)] hover:underline"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Volver al chat
                </button>
                <button
                  type="button"
                  onClick={startNewConversation}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-2.5 py-1 text-[11px] font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                >
                  <Plus className="h-3 w-3" /> Nueva conversación
                </button>
              </div>

              {loadingHistory ? (
                <div className="flex items-center gap-2 py-6 text-xs text-[var(--text-muted)]">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                  Cargando conversaciones...
                </div>
              ) : conversaciones.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] p-6 text-center text-xs text-[var(--text-muted)]">
                  <MessageSquare className="mx-auto mb-2 h-6 w-6 opacity-50" />
                  <p className="font-semibold text-[var(--text)]">Todavía no tenés conversaciones guardadas</p>
                  <p className="mt-1 text-[11px]">
                    Cada chat que inicies con el asistente queda guardado acá para retomarlo cuando quieras.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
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
                        className={`group flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-2.5 transition ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-[var(--text)]">
                            {conv.titulo}
                          </p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                            <span>{formatConvDate(conv.updatedAt)}</span>
                            <span>·</span>
                            <span>{conv.mensajesCount} msg</span>
                            <span>·</span>
                            <span className="font-mono text-[11px]">{conv.modelo}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => void deleteConversation(conv.id, e)}
                          title="Eliminar conversación"
                          aria-label="Eliminar conversación"
                          className="shrink-0 rounded-lg p-1.5 text-[var(--text-muted)] opacity-70 hover:bg-rose-500/10 hover:text-rose-600 hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
            {messages.length === 0 ? (
              <div className="space-y-3 py-2">
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  Hola <strong>{user.nombre.split(' ')[0]}</strong>. Puedo buscar y ejecutar en SIGA 820{' '}
                  <strong>únicamente las acciones para las que tu cuenta tiene permiso</strong> (vía Tool Search sobre el servidor MCP).
                </p>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Probá preguntar:
                  </p>
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void sendMessage(s)}
                      className="block w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-left text-xs font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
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
                      className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                          : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]'
                      }`}
                    >
                      {parsed.cleanText}
                    </div>
                  )}
                  {parsed.guides.map((g, gIdx) => (
                    <div
                      key={gIdx}
                      className="mt-1.5 w-full max-w-[94%] rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/55 p-3 text-xs"
                    >
                      <p className="flex items-center gap-1.5 font-display text-xs font-bold text-[#0F2744] dark:text-teal-200">
                        <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        {g.titulo}
                      </p>
                      <ol className="mt-2 space-y-2">
                        {g.pasos.map((p, pIdx) => (
                          <li key={pIdx} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2">
                            <p className="text-xs text-[var(--text)]">
                              <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#0F2744] text-[10px] font-bold text-white dark:bg-[#0D9488]">
                                {pIdx + 1}
                              </span>
                              {p.texto}
                            </p>
                            {p.ruta && (
                              <button
                                type="button"
                                onClick={() => navigateHash(p.ruta!)}
                                className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-2.5 py-1 text-[11px] font-bold text-white transition hover:opacity-90 dark:bg-[#0D9488]"
                              >
                                <span>{p.label || `Abrir ${p.ruta}`}</span>
                                <ArrowRight className="h-3 w-3" />
                              </button>
                            )}
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                  {m.trace && m.trace.length > 0 && (
                    <div className="mt-1 flex max-w-[90%] flex-wrap gap-1">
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
                            <Wrench className="h-2.5 w-2.5" />
                          ) : t.ok ? (
                            <CheckCircle2 className="h-2.5 w-2.5" />
                          ) : (
                            <XCircle className="h-2.5 w-2.5" />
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
              <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text-muted)]">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                Buscando acciones MCP y generando respuesta...
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-2.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                {errorMsg}
              </div>
            )}
            <div ref={bottomRef} />
          </div>
          )}

          {/* Input */}
          {!showHistory && (
          <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-3">
            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="relative flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1 pr-6"
                  >
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="h-8 w-8 rounded object-cover"
                    />
                    <span className="max-w-[110px] truncate text-[11px] font-semibold">
                      {att.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label="Quitar imagen"
                      className="absolute right-1 top-1 rounded p-0.5 text-[var(--text-muted)] hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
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
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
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
                placeholder="Preguntá o pedí una guía paso a paso..."
                className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || (!input.trim() && attachments.length === 0)}
                aria-label="Enviar mensaje"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F2744] text-white hover:opacity-90 disabled:opacity-40 dark:bg-[#0D9488]"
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

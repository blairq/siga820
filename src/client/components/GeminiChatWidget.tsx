import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, AuthUser, ROL_LABELS } from '../lib/api';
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

interface Props {
  user: AuthUser;
  currentRoute: string;
}

export function GeminiChatWidget({ user, currentRoute }: Props) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AsistenteStatus | null>(null);
  const [selectedModel, setSelectedModel] = useState('gemini-2.5-flash');
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    apiFetch<AsistenteStatus>('/api/asistente/status')
      .then((st) => {
        setStatus(st);
        setSelectedModel((prev) => prev || st.model || 'gemini-2.5-flash');
      })
      .catch(() => {});
  }, [open, user.id]);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, open]);

  const suggestions =
    user.rol === 'ESTUDIANTE'
      ? ['¿Cómo va mi trayectoria y promedio?', '¿Cuáles son mis horarios de cursada?', '¿Qué mesas de final hay abiertas?']
      : user.rol === 'DOCENTE'
        ? ['Listá mis cátedras activas', '¿Qué aulas hay en el edificio?', '¿Quién está en el organigrama?']
        : ['Mostrame el estado general de SIGA 820', '¿Qué aulas hay registradas por piso?', 'Listá las mesas de final abiertas'];

  const sendMessage = async (textToSend?: string) => {
    const text = (textToSend ?? input).trim();
    if (!text || sending) return;
    setErrorMsg(null);
    const userMsg: ChatMsg = { id: Date.now(), role: 'user', text };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const res = await apiFetch<{
        ok: boolean;
        model: string;
        reply: string;
        trace?: ChatTraceItem[];
      }>('/api/asistente/chat', {
        method: 'POST',
        body: JSON.stringify({
          messages: nextHistory.slice(-16).map((m) => ({ role: m.role, text: m.text })),
          model: selectedModel,
          currentRoute,
        }),
      });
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error consultando al asistente Gemini');
    } finally {
      setSending(false);
    }
  };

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
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMessages([]);
                    setErrorMsg(null);
                  }}
                  title="Limpiar conversación"
                  className="rounded-lg p-1.5 text-white/75 hover:bg-white/10 hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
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

          {/* Barra de modelo */}
          {status && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-subtle)]/70 px-3.5 py-2 text-[11px]">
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

          {/* Historial */}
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
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                        : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]'
                    }`}
                  >
                    {m.text}
                  </div>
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
              ))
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

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] bg-[var(--surface)] p-3"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder="Preguntá o pedí una acción en SIGA 820..."
              className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Enviar mensaje"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F2744] text-white hover:opacity-90 disabled:opacity-40 dark:bg-[#0D9488]"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}
    </>,
    document.body,
  );
}

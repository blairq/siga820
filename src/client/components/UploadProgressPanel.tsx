import { AlertTriangle, CheckCircle2, Pause, Play, RefreshCw, ShieldCheck, UploadCloud, X } from 'lucide-react';
import { formatBytes } from '../lib/api';
import type { ResumableUploadState } from '../lib/resumable-upload';

interface Props {
  state: ResumableUploadState | null;
  onPause?: () => void;
  onResume?: () => void;
  onCancel?: () => void;
}

export function UploadProgressPanel({ state, onPause, onResume, onCancel }: Props) {
  if (!state || state.status === 'idle') return null;

  const isWorking = state.status === 'hashing' || state.status === 'uploading' || state.status === 'finalizing';
  const isPaused = state.status === 'paused';
  const isError = state.status === 'error';
  const isDone = state.status === 'completed';

  return (
    <div
      className={`rounded-2xl border p-4 shadow-sm transition ${
        isError
          ? 'border-rose-500/40 bg-rose-500/10'
          : isDone
            ? 'border-emerald-500/40 bg-emerald-500/10'
            : isPaused
              ? 'border-amber-500/40 bg-amber-500/10'
              : 'border-[#0D9488]/35 bg-[var(--surface)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {isDone ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          ) : isError ? (
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" />
          ) : (
            <UploadCloud className={`h-5 w-5 shrink-0 text-[var(--accent)] ${isWorking ? 'animate-pulse' : ''}`} />
          )}
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-[var(--text)]">{state.fileName}</p>
            <p className="font-mono text-[11px] text-[var(--text-muted)]">
              {formatBytes(state.uploadedBytes)} / {formatBytes(state.totalBytes)} · Bloque{' '}
              {state.currentChunk}/{state.totalChunks} ({state.percent}%)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {state.status === 'uploading' && onPause && (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-bold hover:bg-[var(--bg-subtle)]"
            >
              <Pause className="h-3 w-3" /> Pausar
            </button>
          )}
          {(isPaused || isError) && onResume && (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0D9488] px-3 py-1 text-[11px] font-bold text-white hover:bg-[#0F766E]"
            >
              {isError ? <RefreshCw className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              Reanudar desde {state.percent}%
            </button>
          )}
          {!isDone && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              title="Cancelar subida"
              className="rounded-lg border border-[var(--border)] p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Barra de progreso */}
      <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
        <div
          className={`h-full rounded-full transition-all duration-200 ${
            isError ? 'bg-rose-500' : isDone ? 'bg-emerald-500' : isPaused ? 'bg-amber-500' : 'bg-[#0D9488]'
          }`}
          style={{ width: `${Math.max(state.percent, isWorking ? 4 : 0)}%` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-[var(--text-muted)]">
          {state.status === 'hashing' && 'Verificando huella SHA-256 antes de transmitir...'}
          {state.status === 'uploading' && 'Subiendo por bloques con reanudación automática...'}
          {state.status === 'finalizing' && 'Ensamblando archivo y validando integridad en servidor...'}
          {isPaused && 'Subida pausada. Tu archivo sigue listo — tocá "Reanudar" sin volver a escanear.'}
          {isDone && (
            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" /> Subida verificada (SHA-256) y guardada correctamente.
            </span>
          )}
          {isError && (
            <span className="font-semibold text-rose-700 dark:text-rose-300">
              {state.error} — No hace falta volver a escanear ni elegir el archivo: tocá &quot;Reanudar&quot;.
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Gauge,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { apiFetch, formatBytes } from '../lib/api';
import { navigateHash } from '../lib/hash-router';
import { AdminGeminiPanel } from './AdminGeminiPanel';

interface RateLimitConfig {
  enabled: boolean;
  windowSeconds: number;
  apiMaxRequests: number;
  authMaxRequests: number;
  asistenteMaxRequests: number;
  asistenteDailyLimitPerUser: number;
  assistantDebugTools?: boolean;
}

interface RateLimitResponse {
  config: RateLimitConfig;
  defaults: RateLimitConfig;
  activeBuckets: number;
}

interface StorageResponse {
  policies: {
    asistenteExportTtlHours: number;
    asistenteExportMaxPerUser: number;
    asistenteExportMaxGlobalMb: number;
    asistenteMaxConvsPerUser: number;
    asistenteUsageLogRetentionDays: number;
    imagesInChatStoredOnDisk: boolean;
  };
  usage: {
    asistenteArchivos: { count: number; bytes: number };
    asistenteConversaciones: { count: number; bytes: number };
    asistenteMensajes: { count: number; bytes: number };
    asistenteUsoLog: { count: number; bytes: number };
    documentosLegajo: { count: number; bytes: number };
    programas: { count: number; bytes: number };
    catedraDocs: { count: number; bytes: number };
    portalDocs: { count: number; bytes: number };
    uploadSessions: { count: number; bytes: number };
    uploadChunks: { count: number; bytes: number };
  };
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function AdminAvanzadoView({ notify }: Props) {
  const [rl, setRl] = useState<RateLimitConfig>({
    enabled: true,
    windowSeconds: 60,
    apiMaxRequests: 240,
    authMaxRequests: 40,
    asistenteMaxRequests: 15,
    asistenteDailyLimitPerUser: 80,
  });
  const [defaults, setDefaults] = useState<RateLimitConfig | null>(null);
  const [activeBuckets, setActiveBuckets] = useState(0);
  const [loadingRl, setLoadingRl] = useState(true);
  const [savingRl, setSavingRl] = useState(false);
  const [storage, setStorage] = useState<StorageResponse | null>(null);
  const [cleaningStorage, setCleaningStorage] = useState(false);

  const loadStorage = useCallback(async () => {
    try {
      const res = await apiFetch<StorageResponse>('/api/admin/advanced/storage');
      setStorage(res);
    } catch {
      // silencioso
    }
  }, []);

  const loadRateLimit = useCallback(async () => {
    setLoadingRl(true);
    try {
      const res = await apiFetch<RateLimitResponse>('/api/admin/advanced/rate-limit');
      setRl(res.config);
      setDefaults(res.defaults);
      setActiveBuckets(res.activeBuckets);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error cargando configuración de Rate Limit', 'error');
    } finally {
      setLoadingRl(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadRateLimit();
    void loadStorage();
  }, [loadRateLimit, loadStorage]);

  const handleCleanupStorage = async (purgeAllExports: boolean) => {
    setCleaningStorage(true);
    try {
      const res = await apiFetch<{
        removedExports: number;
        removedOldUsageLogs: number;
        removedUploadSessions: number;
        diskTmpRemovedFiles: number;
        diskTmpFreedBytes: number;
      }>('/api/admin/advanced/storage/cleanup', {
        method: 'POST',
        body: JSON.stringify({ purgeAllExports }),
      });
      notify(
        `Limpieza lista: ${res.removedExports} exportaciones, ${res.removedUploadSessions} sesiones de subida y ${res.diskTmpRemovedFiles} archivos tmp eliminados.`,
        'success',
      );
      await loadStorage();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error ejecutando limpieza de espacio', 'error');
    } finally {
      setCleaningStorage(false);
    }
  };

  const handleSaveRateLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRl(true);
    try {
      const res = await apiFetch<{ ok: boolean; config: RateLimitConfig }>(
        '/api/admin/advanced/rate-limit',
        {
          method: 'PUT',
          body: JSON.stringify(rl),
        },
      );
      setRl(res.config);
      window.dispatchEvent(new Event('siga820:gemini-config-changed'));
      notify('Configuración de seguridad y opciones avanzadas guardada.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando Rate Limit', 'error');
    } finally {
      setSavingRl(false);
    }
  };

  const handleResetBuckets = async () => {
    try {
      await apiFetch('/api/admin/advanced/rate-limit/reset', { method: 'POST' });
      setActiveBuckets(0);
      notify('Contadores de Rate Limit reiniciados.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error reiniciando contadores', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
            <SlidersHorizontal className="h-3.5 w-3.5" /> Administración Técnica
          </p>
          <h2 className="font-display text-2xl font-extrabold tracking-tight">
            Opciones Avanzadas y Seguridad del API
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Unifica la configuración de IA (Gemini, modelos, cuotas y diagnóstico), el Rate Limiting
            global del API y los accesos rápidos de seguridad institucional.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigateHash('/rbac')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-bold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" /> Permisos RBAC (Asistente e Imágenes)
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => navigateHash('/setup')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-bold text-[var(--text)] hover:border-[var(--accent)]"
          >
            <Wrench className="h-3.5 w-3.5" /> Drive / FUSE / Logs
          </button>
        </div>
      </div>

      {/* 1. Panel de Rate Limiting Global y del Asistente */}
      <div className="siga-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Gauge className="h-4 w-4 text-[var(--accent)]" />
              <h3 className="font-display text-base font-bold">
                Seguridad del API y Rate Limiting
              </h3>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  rl.enabled
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                {rl.enabled ? 'Protección activa' : 'Desactivado'}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Limita solicitudes por usuario/IP en todo <code className="font-mono">/api/*</code>,
              en autenticación (<code className="font-mono">/api/auth/*</code>) y aplica un límite
              estricto por minuto + cupo diario por persona en el Asistente Gemini.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-muted)]">
              Buckets activos: {activeBuckets}
            </span>
            <button
              type="button"
              onClick={() => void handleResetBuckets()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text)] hover:border-[var(--accent)]"
            >
              <RotateCcw className="h-3 w-3" /> Limpiar contadores
            </button>
          </div>
        </div>

        {loadingRl ? (
          <div className="flex items-center gap-2 py-4 text-xs text-[var(--text-muted)]">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            Cargando configuración de seguridad...
          </div>
        ) : (
          <form onSubmit={handleSaveRateLimit} className="space-y-4">
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <div>
                <p className="text-xs font-bold text-[var(--text)]">
                  Habilitar Rate Limiting en toda la API
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Devuelve HTTP 429 con <code className="font-mono">Retry-After</code> al superar
                  los umbrales configurados.
                </p>
              </div>
              <input
                type="checkbox"
                checked={rl.enabled}
                onChange={(e) => setRl((prev) => ({ ...prev, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[#0D9488]"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Ventana (segundos)
                </span>
                <input
                  type="number"
                  min={10}
                  max={3600}
                  value={rl.windowSeconds}
                  onChange={(e) =>
                    setRl((prev) => ({ ...prev, windowSeconds: Number(e.target.value) || 60 }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs font-bold"
                />
                <span className="mt-1 block text-[11px] text-[var(--text-muted)]">
                  Recomendado: 60s
                </span>
              </label>

              <label className="block rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  API General (/api/*)
                </span>
                <input
                  type="number"
                  min={10}
                  max={10000}
                  value={rl.apiMaxRequests}
                  onChange={(e) =>
                    setRl((prev) => ({ ...prev, apiMaxRequests: Number(e.target.value) || 240 }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs font-bold"
                />
                <span className="mt-1 block text-[11px] text-[var(--text-muted)]">
                  Req. por ventana / usuario o IP
                </span>
              </label>

              <label className="block rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Login / Auth (/api/auth/*)
                </span>
                <input
                  type="number"
                  min={5}
                  max={1000}
                  value={rl.authMaxRequests}
                  onChange={(e) =>
                    setRl((prev) => ({ ...prev, authMaxRequests: Number(e.target.value) || 40 }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs font-bold"
                />
                <span className="mt-1 block text-[11px] text-[var(--text-muted)]">
                  Protección contra fuerza bruta
                </span>
              </label>

              <label className="block rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/35 p-3">
                <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
                  <ShieldAlert className="h-3 w-3" /> Asistente (por ventana)
                </span>
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={rl.asistenteMaxRequests}
                  onChange={(e) =>
                    setRl((prev) => ({
                      ...prev,
                      asistenteMaxRequests: Number(e.target.value) || 15,
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs font-bold"
                />
                <span className="mt-1 block text-[11px] text-[var(--text-muted)]">
                  Consultas máx. cada {rl.windowSeconds}s
                </span>
              </label>

              <label className="block rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/35 p-3 sm:col-span-2">
                <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
                  <ShieldAlert className="h-3 w-3" /> Cupo diario del Asistente por usuario
                </span>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={rl.asistenteDailyLimitPerUser}
                  onChange={(e) =>
                    setRl((prev) => ({
                      ...prev,
                      asistenteDailyLimitPerUser: Number(e.target.value) || 80,
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs font-bold"
                />
                <span className="mt-1 block text-[11px] text-[var(--text-muted)]">
                  Protege la cuota diaria de Google AI Studio contra uso excesivo de una sola cuenta.
                </span>
              </label>
            </div>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <div>
                <p className="text-xs font-bold text-[var(--text)]">
                  Modo DEBUG del Asistente (trazas de herramientas)
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Desactivado por defecto en producción. Si lo prendés, solo el Administrador verá
                  qué herramientas internas ejecutó el asistente debajo de cada respuesta.
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(rl.assistantDebugTools)}
                onChange={(e) =>
                  setRl((prev) => ({ ...prev, assistantDebugTools: e.target.checked }))
                }
                className="h-4 w-4 accent-[#0D9488]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {defaults && (
                <button
                  type="button"
                  onClick={() => setRl(defaults)}
                  className="text-xs font-bold text-[var(--text-muted)] hover:text-[var(--accent)] hover:underline"
                >
                  Restaurar valores recomendados
                </button>
              )}
              <button
                type="submit"
                disabled={savingRl}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-45 dark:bg-[#0D9488]"
              >
                <Save className="h-3.5 w-3.5" />
                {savingRl ? 'Guardando...' : 'Guardar configuración de Rate Limit'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* 2. Panel de Uso de Espacio, Retención Automática y Limpieza */}
      {storage && (
        <div className="siga-card space-y-4 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="font-display text-base font-bold">
                  Espacio, Retención Automática y Limpieza
                </h3>
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Las imágenes enviadas al chat <strong>no se guardan en disco</strong>. Los archivos
                exportados (Excel/CSV/Word/PDF) vencen automáticamente a las{' '}
                <strong>{storage.policies.asistenteExportTtlHours} horas</strong> (máx.{' '}
                {storage.policies.asistenteExportMaxPerUser}/usuario y{' '}
                {storage.policies.asistenteExportMaxGlobalMb} MB global FIFO), y cada usuario conserva
                hasta {storage.policies.asistenteMaxConvsPerUser} conversaciones.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={cleaningStorage}
                onClick={() => void handleCleanupStorage(false)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs font-bold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-45"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${cleaningStorage ? 'animate-spin' : ''}`} />
                Limpiar vencidos y tmp
              </button>
              <button
                type="button"
                disabled={cleaningStorage || storage.usage.asistenteArchivos.count === 0}
                onClick={() => void handleCleanupStorage(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-500/20 disabled:opacity-45 dark:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" /> Vaciar caché descargas AI
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Descargas AI (temp)
              </p>
              <p className="mt-1 font-display text-base font-extrabold">
                {storage.usage.asistenteArchivos.count} arch.
              </p>
              <p className="font-mono text-[11px] text-[var(--text-muted)]">
                {formatBytes(storage.usage.asistenteArchivos.bytes)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Chats guardados
              </p>
              <p className="mt-1 font-display text-base font-extrabold">
                {storage.usage.asistenteConversaciones.count} chats
              </p>
              <p className="font-mono text-[11px] text-[var(--text-muted)]">
                {storage.usage.asistenteMensajes.count} msg ·{' '}
                {formatBytes(storage.usage.asistenteMensajes.bytes)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Subidas en curso
              </p>
              <p className="mt-1 font-display text-base font-extrabold">
                {storage.usage.uploadSessions.count} ses.
              </p>
              <p className="font-mono text-[11px] text-[var(--text-muted)]">
                {storage.usage.uploadChunks.count} chunks ·{' '}
                {formatBytes(storage.usage.uploadChunks.bytes)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Docs institucionales
              </p>
              <p className="mt-1 font-display text-base font-extrabold">
                {storage.usage.documentosLegajo.count +
                  storage.usage.programas.count +
                  storage.usage.catedraDocs.count +
                  storage.usage.portalDocs.count}{' '}
                arch.
              </p>
              <p className="font-mono text-[11px] text-[var(--text-muted)]">
                {formatBytes(
                  storage.usage.documentosLegajo.bytes +
                    storage.usage.programas.bytes +
                    storage.usage.catedraDocs.bytes +
                    storage.usage.portalDocs.bytes,
                )}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 3. Panel Completo de Asistente Gemini (Token .env, Modelos Free Tier, Uso y Suite de Tests) */}
      <AdminGeminiPanel notify={notify} />
    </div>
  );
}

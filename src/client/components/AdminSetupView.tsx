import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ExternalLink,
  FolderCheck,
  HardDrive,
  HelpCircle,
  KeyRound,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Trash2,
  Unlink,
  Wrench,
} from 'lucide-react';
import { apiFetch, formatBytes } from '../lib/api';

interface GoogleDriveStatus {
  configuredOAuth: boolean;
  authMode: 'demo' | 'google';
  connected: boolean;
  mode: 'google-drive' | 'demo-drive' | 'none';
  email: string | null;
  rootFolderId: string | null;
  rootFolderName: string;
  webViewLink: string | null;
  connectedAt: string | null;
  requiredDirs: string[];
}

interface FuseStatus {
  configuredPath: string | null;
  exists: boolean;
  writable: boolean;
  isFuseOrCloudMount: boolean;
  dirsReady: boolean;
  missingDirs: string[];
  requiredDirs: string[];
  tmpFilesCount: number;
  error?: string | null;
}

interface SetupStatusResponse {
  runtime: string;
  installed: boolean;
  usingDefaultAdminPassword: boolean;
  db: {
    dbReady: boolean;
    missingTables: string[];
    planesCount: number;
    usuariosCount: number;
  };
  googleDrive: GoogleDriveStatus;
  fuse: FuseStatus;
  securityLimits: {
    maxPdfBytes: number;
    maxImageBytes: number;
    maxDocsPerEstudiante: number;
    maxDocsPerCatedra: number;
    maxProgramasPerMateria: number;
    maxPortalDocs: number;
    allowBinaryVideos: boolean;
  };
}

interface DetectedDrive {
  path: string;
  label: string;
  writable: boolean;
}

interface SystemLogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  details?: Record<string, unknown>;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onStatusChange?: (installed: boolean) => void;
}

export function AdminSetupView({ notify, onStatusChange }: Props) {
  const [status, setStatus] = useState<SetupStatusResponse | null>(null);
  const [drives, setDrives] = useState<DetectedDrive[]>([]);
  const [logs, setLogs] = useState<SystemLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const [seedDemo, setSeedDemo] = useState(false);
  const [busyInit, setBusyInit] = useState(false);
  const [busyDemoConnect, setBusyDemoConnect] = useState(false);
  const [busyDisconnect, setBusyDisconnect] = useState(false);
  const [busyCleanup, setBusyCleanup] = useState(false);

  // OAuth credentials drawer (solo si falta GOOGLE_CLIENT_ID / SECRET)
  const [showOAuthForm, setShowOAuthForm] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [savingOAuth, setSavingOAuth] = useState(false);

  // Opciones avanzadas (FUSE manual) colapsadas por defecto
  const [showAdvancedFuse, setShowAdvancedFuse] = useState(false);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [savingGemini, setSavingGemini] = useState(false);
  const [fusePathInput, setFusePathInput] = useState('');
  const [busyFuse, setBusyFuse] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [st, dr, lg] = await Promise.all([
        apiFetch<SetupStatusResponse>('/api/admin/setup/status'),
        apiFetch<{ drives: DetectedDrive[] }>('/api/admin/setup/detect-drives'),
        apiFetch<{ logs: SystemLogEntry[] }>('/api/admin/setup/logs?limit=50'),
      ]);
      setStatus(st);
      apiFetch<{ configured: boolean }>('/api/asistente/status')
        .then((r) => setGeminiConfigured(Boolean(r.configured)))
        .catch(() => {});
      setDrives(dr.drives);
      setLogs(lg.logs);
      if (st.fuse.configuredPath) {
        setFusePathInput(st.fuse.configuredPath);
      }
      onStatusChange?.(st.installed);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error consultando estado del sistema', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, onStatusChange]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleConnectGoogle = () => {
    if (!status?.googleDrive.configuredOAuth) {
      setShowOAuthForm(true);
      notify(
        'Ingresá tu Client ID y Client Secret de Google Cloud una sola vez para abrir la ventana de Google.',
        'info',
      );
      return;
    }
    window.location.href = '/api/admin/setup/google-drive/start';
  };

  const handleSaveOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOAuth(true);
    try {
      await apiFetch('/api/admin/setup/google-oauth-config', {
        method: 'POST',
        body: JSON.stringify({ clientId, clientSecret }),
      });
      notify('Credenciales de Google guardadas. Ahora podés hacer clic en Conectar con Google.', 'success');
      setShowOAuthForm(false);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando credenciales', 'error');
    } finally {
      setSavingOAuth(false);
    }
  };

  const handleDemoConnect = async () => {
    setBusyDemoConnect(true);
    try {
      await apiFetch('/api/admin/setup/google-drive/demo-connect', { method: 'POST' });
      notify('Google Drive autoconfigurado en modo demo. Ya tenés el link al Home.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error conectando en modo demo', 'error');
    } finally {
      setBusyDemoConnect(false);
    }
  };

  const handleDisconnect = async () => {
    setBusyDisconnect(true);
    try {
      await apiFetch('/api/admin/setup/google-drive/disconnect', { method: 'POST' });
      notify('Cuenta de Google Drive desconectada.', 'info');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error desconectando Drive', 'error');
    } finally {
      setBusyDisconnect(false);
    }
  };

  const handleInitializeSystem = async () => {
    setBusyInit(true);
    try {
      const res = await apiFetch<{
        createdDirs: string[];
        migrationsApplied: string[];
        seededPlanes: number;
      }>('/api/admin/setup/initialize', {
        method: 'POST',
        body: JSON.stringify({ seedDemo }),
      });
      notify(
        `¡Listo! DB inicializada (${res.seededPlanes} planes) y ${res.createdDirs.length} carpetas creadas en el Home.`,
        'success',
      );
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error generando DB y directorios', 'error');
    } finally {
      setBusyInit(false);
    }
  };

  const handleConfigureFuse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fusePathInput.trim()) return;
    setBusyFuse(true);
    try {
      await apiFetch('/api/admin/setup/fuse', {
        method: 'POST',
        body: JSON.stringify({ path: fusePathInput.trim() }),
      });
      notify('Ruta FUSE local verificada y guardada.', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error configurando FUSE', 'error');
    } finally {
      setBusyFuse(false);
    }
  };

  const handleCleanupTmp = async () => {
    setBusyCleanup(true);
    try {
      const res = await apiFetch<{ removedFiles: number; freedBytes: number }>(
        '/api/admin/setup/cleanup-tmp',
        { method: 'POST' },
      );
      notify(
        `Limpieza completada: ${res.removedFiles} archivo(s) temporario(s) eliminados (${formatBytes(res.freedBytes)}).`,
        'success',
      );
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error limpiando temporarios', 'error');
    } finally {
      setBusyCleanup(false);
    }
  };

  if (loading || !status) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[var(--text-muted)]">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
        Verificando conexión con Google Drive y estado del sistema...
      </div>
    );
  }

  const gd = status.googleDrive;
  const storageReady = gd.connected || status.fuse.writable;
  const hasWarnings = status.usingDefaultAdminPassword || !gd.connected;

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Encabezado simple */}
      <div
        className={`rounded-2xl border p-5 ${
          status.installed && !hasWarnings
            ? 'border-emerald-500/35 bg-emerald-500/10'
            : 'border-amber-500/40 bg-amber-500/10'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-xl text-white ${
                status.installed && !hasWarnings ? 'bg-emerald-600' : 'bg-amber-600'
              }`}
            >
              <Wrench className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold">
                {status.installed && !hasWarnings
                  ? 'SIGA 820 instalado y listo'
                  : status.installed
                    ? 'SIGA 820 instalado con advertencias pendientes'
                    : 'Configuración rápida en 2 pasos'}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Conectá una cuenta de Google para autoconfigurar la carpeta Home en Drive y luego generá la base de datos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Actualizar
          </button>
        </div>

        {status.usingDefaultAdminPassword && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Contraseña local por defecto activa. Cambiala definiendo{' '}
            <code className="font-mono">LOCAL_ADMIN_PASSWORD</code> en <code className="font-mono">.dev.vars</code>.
          </div>
        )}
      </div>

      {/* PASO 1: CONECTAR A GOOGLE DRIVE (1 CLIC) */}
      <div className="siga-card space-y-4 p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase text-[var(--accent)]">
              Paso 1
            </span>
            <h3 className="mt-1.5 font-display text-lg font-bold">
              Conectar cuenta de Google Drive
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Se abrirá la ventana de Google para elegir tu cuenta institucional y crear automáticamente la carpeta{' '}
              <strong>{gd.rootFolderName}</strong>.
            </p>
          </div>
          {gd.connected && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4" /> Conectado
            </span>
          )}
        </div>

        {gd.connected ? (
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[var(--text-muted)]">Cuenta vinculada</p>
                <p className="font-mono text-sm font-bold text-[var(--text)]">{gd.email}</p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Carpeta Home: <strong>{gd.rootFolderName}</strong>
                  {gd.mode === 'demo-drive' ? ' (Modo Demo)' : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {gd.webViewLink && (
                  <a
                    href={gd.webViewLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:opacity-90 dark:bg-[#0D9488]"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Abrir Home del sistema en Google Drive
                  </a>
                )}
                <button
                  type="button"
                  disabled={busyDisconnect}
                  onClick={handleDisconnect}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2.5 text-xs font-semibold text-[var(--text-muted)] hover:text-rose-600"
                >
                  <Unlink className="h-3.5 w-3.5" /> Desconectar
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleConnectGoogle}
              className="inline-flex items-center gap-3 rounded-xl bg-[#0F2744] px-5 py-3 text-sm font-bold text-white shadow-md hover:bg-[#16375E] dark:bg-[#0D9488] dark:hover:bg-[#0F766E]"
            >
              <svg className="h-5 w-5 rounded-full bg-white p-0.5" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
              Conectar con usuario de Google
            </button>

            {gd.authMode === 'demo' && (
              <button
                type="button"
                disabled={busyDemoConnect}
                onClick={handleDemoConnect}
                className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-xs font-bold hover:border-[var(--accent)]"
              >
                {busyDemoConnect ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <FolderCheck className="h-4 w-4 text-emerald-500" />}
                Probar autoconfiguración (Modo Demo)
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowOAuthForm((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--accent)]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {gd.configuredOAuth ? 'Editar credenciales Google Cloud' : 'Configurar Client ID / Secret'}
            </button>
          </div>
        )}

        {/* Formulario + manual paso a paso con enlaces directos a Google Cloud */}
        {showOAuthForm && (
          <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
            <div className="space-y-2.5 rounded-xl border border-sky-500/25 bg-sky-500/5 p-3.5 text-xs">
              <div className="flex items-center gap-2 font-display text-sm font-bold text-sky-800 dark:text-sky-300">
                <HelpCircle className="h-4 w-4 shrink-0" />
                Manual rápido: cómo obtener tu Client ID y Client Secret (gratis, 3 minutos)
              </div>

              <ol className="list-decimal space-y-2 pl-5 text-[11px] leading-relaxed text-[var(--text)]">
                <li>
                  <strong>Creá un proyecto en Google Cloud</strong> (ej. <em>SIGA 820</em>):{' '}
                  <a
                    href="https://console.cloud.google.com/projectcreate"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-[var(--accent)] underline"
                  >
                    Abrir Crear Proyecto <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  <strong>Habilitá las APIs de Google Drive y Google Calendar</strong> (botón azul <em>Habilitar / Enable</em>):{' '}
                  <a
                    href="https://console.cloud.google.com/apis/library/drive.googleapis.com"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-[var(--accent)] underline"
                  >
                    Google Drive API <ExternalLink className="h-3 w-3" />
                  </a>{' '}
                  ·{' '}
                  <a
                    href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-[var(--accent)] underline"
                  >
                    Google Calendar API <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  <strong>Configurá la Pantalla de Consentimiento OAuth</strong>: elegí <strong>Interno (Google Workspace for Education)</strong> para que los alumnos con <code>@isettrelew.edu.ar</code> entren sin advertencias y su Google Calendar del celular reciba alertas de clases automáticamente al iniciar sesión:{' '}
                  <a
                    href="https://console.cloud.google.com/apis/credentials/consent"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-[var(--accent)] underline"
                  >
                    Abrir Pantalla de Consentimiento <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  <strong>Creá un ID de cliente OAuth 2.0</strong> → Tipo: <em>Aplicación web</em>:{' '}
                  <a
                    href="https://console.cloud.google.com/apis/credentials/oauthclient"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-[var(--accent)] underline"
                  >
                    Abrir Crear Credencial OAuth <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  En <strong>URIs de redirección autorizadas</strong>, agregá estas 3 direcciones exactas:
                  <div className="mt-1.5 space-y-1.5">
                    {[
                      `${window.location.origin}/api/admin/setup/google-drive/callback`,
                      `${window.location.origin}/api/calendario/google/callback`,
                      `${window.location.origin}/api/auth/google/callback`,
                    ].map((uri) => (
                      <div
                        key={uri}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-[11px]"
                      >
                        <span className="truncate">{uri}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(uri);
                            notify('URI copiada al portapapeles.', 'success');
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--accent-soft)] px-2 py-0.5 font-sans text-[11px] font-bold text-[var(--accent)] hover:opacity-80"
                        >
                          <Copy className="h-3 w-3" /> Copiar
                        </button>
                      </div>
                    ))}
                  </div>
                </li>
                <li>
                  Hacé clic en <strong>Crear</strong>, copiá el <strong>ID de cliente</strong> y el{' '}
                  <strong>Secreto del cliente</strong> que te muestra Google y pegalos acá abajo:
                </li>
              </ol>
            </div>

            <form onSubmit={handleSaveOAuth} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">
                    ID de cliente (GOOGLE_CLIENT_ID)
                  </label>
                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder="123456789-xxxx.apps.googleusercontent.com"
                    required
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">
                    Secreto del cliente (GOOGLE_CLIENT_SECRET)
                  </label>
                  <input
                    type="password"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    placeholder="GOCSPX-..."
                    required
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowOAuthForm(false)}
                  className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingOAuth}
                  className="rounded-lg bg-[#0F2744] px-4 py-1.5 text-xs font-bold text-white dark:bg-[#0D9488]"
                >
                  Guardar credenciales
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* PASO 2: GENERAR DB Y ESTRUCTURA DE DIRECTORIOS */}
      <div className="siga-card space-y-4 p-6">
        <div>
          <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase text-[var(--accent)]">
            Paso 2
          </span>
          <h3 className="mt-1.5 font-display text-lg font-bold">
            Generar Base de Datos y Estructura de Directorios
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            Crea las carpetas para imágenes y PDFs dentro del Home y genera/actualiza la base de datos SQLite/D1 con los 9 planes DCI y el RBAC.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {gd.requiredDirs.map((dir) => (
            <span
              key={dir}
              className="rounded-md bg-[var(--bg-subtle)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--text-muted)]"
            >
              /{dir}
            </span>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold">
            <input
              type="checkbox"
              checked={seedDemo}
              onChange={(e) => setSeedDemo(e.target.checked)}
            />
            Cargar datos de demostración iniciales
          </label>
          <button
            type="button"
            disabled={!storageReady || busyInit}
            onClick={handleInitializeSystem}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busyInit ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
            Generar DB y Estructura de Directorios
          </button>
        </div>
      </div>

      {/* SEGURIDAD Y LIMPIEZA DE TEMPORARIOS */}
      <div className="siga-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
            <div>
              <h3 className="font-display text-sm font-bold">
                Seguridad de Archivos y Limpieza de Temporarios
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                PDF ≤ {formatBytes(status.securityLimits.maxPdfBytes)} · Imágenes JPG/PNG/WebP ≤{' '}
                {formatBytes(status.securityLimits.maxImageBytes)} · Videos solo por YouTube · Validación por magic bytes y CSP sandbox.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busyCleanup || status.fuse.tmpFilesCount === 0}
            onClick={handleCleanupTmp}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              status.fuse.tmpFilesCount > 0
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-60 cursor-not-allowed'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Borrar temporarios ({status.fuse.tmpFilesCount})
          </button>
        </div>
      </div>

      {/* LOGS DEL SISTEMA */}
      <div className="siga-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
          <div className="flex items-center gap-2">
            <ScrollText className="h-4 w-4 text-[var(--accent)]" />
            <h3 className="font-display text-sm font-bold">Logs del Sistema ({logs.length})</h3>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--surface)]"
            aria-label="Actualizar logs"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border)] font-mono text-[11px]">
          {logs.length === 0 ? (
            <p className="p-5 text-xs text-[var(--text-muted)]">Sin registros aún.</p>
          ) : (
            logs.map((entry, idx) => (
              <div key={`${entry.ts}-${idx}`} className="flex flex-wrap items-start gap-2 px-4 py-2">
                <span className="text-[11px] text-[var(--text-muted)]">
                  {entry.ts.replace('T', ' ').slice(0, 19)}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] font-bold uppercase ${
                    entry.level === 'error'
                      ? 'bg-rose-500/15 text-rose-600'
                      : entry.level === 'warn'
                        ? 'bg-amber-500/15 text-amber-800'
                        : 'bg-sky-500/15 text-sky-700'
                  }`}
                >
                  {entry.level}
                </span>
                <span className="font-bold text-[var(--text)]">{entry.event}</span>
                {entry.details && (
                  <span className="break-all text-[11px] text-[var(--text-muted)]">
                    {JSON.stringify(entry.details)}
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* OPCIONES AVANZADAS: MONTAJE FUSE MANUAL (COLAPSADO) */}
      {status.runtime === 'node-workspace' && (
        <div className="siga-card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvancedFuse((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs font-bold text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <span className="inline-flex items-center gap-2">
              <HardDrive className="h-4 w-4" />
              Avanzado: Carpeta local / Montaje FUSE manual ({status.fuse.configuredPath || 'sin configurar'})
            </span>
            {showAdvancedFuse ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showAdvancedFuse && (
            <form onSubmit={handleConfigureFuse} className="space-y-3 border-t border-[var(--border)] p-5">
              {drives.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {drives.map((d) => (
                    <button
                      key={d.path}
                      type="button"
                      onClick={() => setFusePathInput(`${d.path}/SIGA820-Drive`)}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold hover:border-[var(--accent)]"
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={fusePathInput}
                  onChange={(e) => setFusePathInput(e.target.value)}
                  className="min-w-[240px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs"
                />
                <button
                  type="submit"
                  disabled={busyFuse}
                  className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                >
                  Guardar ruta FUSE
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Tarjeta Asistente Gemini API Key (Chat personalizado + Importador de Planillas) */}
      <div className="siga-card space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-base font-bold">
                Asistente Gemini — Token de API (.env)
              </h3>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  geminiConfigured
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {geminiConfigured ? 'Activo (token configurado)' : 'Oculto (sin token)'}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Pegá tu API Key gratuita de Google AI Studio acá (se guarda automáticamente en{' '}
              <code className="font-mono">.env</code>, ignorado por Git) para activar el{' '}
              <strong>Asistente Gemini personalizado</strong> y el importador inteligente de planillas en{' '}
              <code className="font-mono">#/seed</code>. Sin token, el asistente permanece oculto.
            </p>
          </div>
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--accent)] hover:border-[var(--accent)]"
          >
            Obtener API Key gratis <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!geminiKeyInput.trim()) return;
            setSavingGemini(true);
            try {
              await apiFetch('/api/admin/setup/gemini-key', {
                method: 'POST',
                body: JSON.stringify({ apiKey: geminiKeyInput.trim() }),
              });
              setGeminiConfigured(true);
              setGeminiKeyInput('');
              window.dispatchEvent(new Event('siga820:gemini-config-changed'));
              notify('GEMINI_API_KEY guardada en .env. Asistente Gemini activo.', 'success');
            } catch (err) {
              notify(err instanceof Error ? err.message : 'Error guardando GEMINI_API_KEY', 'error');
            } finally {
              setSavingGemini(false);
            }
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="password"
            value={geminiKeyInput}
            onChange={(e) => setGeminiKeyInput(e.target.value)}
            placeholder={
              geminiConfigured
                ? 'GEMINI_API_KEY ya configurada (pegá otra para reemplazar)'
                : 'AIzaSy...'
            }
            className="min-w-[240px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs"
          />
          <button
            type="submit"
            disabled={savingGemini || geminiKeyInput.trim().length < 10}
            className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white disabled:opacity-45 dark:bg-[#0D9488]"
          >
            {savingGemini ? 'Guardando...' : geminiConfigured ? 'Actualizar token' : 'Guardar token'}
          </button>
          {geminiConfigured && (
            <button
              type="button"
              disabled={savingGemini}
              onClick={async () => {
                setSavingGemini(true);
                try {
                  await apiFetch('/api/admin/setup/gemini-key', { method: 'DELETE' });
                  setGeminiConfigured(false);
                  window.dispatchEvent(new Event('siga820:gemini-config-changed'));
                  notify('Token de Gemini eliminado de .env. El asistente quedó oculto.', 'info');
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Error quitando GEMINI_API_KEY', 'error');
                } finally {
                  setSavingGemini(false);
                }
              }}
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-500/20 disabled:opacity-45 dark:text-rose-300"
            >
              Quitar token
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

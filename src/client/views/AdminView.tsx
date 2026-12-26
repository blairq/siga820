import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Users,
  BookMarked,
  Database,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Download,
  HardDrive,
  FileJson,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Plus,
  Edit3,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, formatBytes, PlanResumen, ROL_LABELS, RolUsuario } from '../lib/api';
import { RbacMatrixView } from '../components/RbacMatrixView';
import { PlanesAbmView } from '../components/PlanesAbmView';
import { RBAC_PERMISOS } from '../../domain/rbac';

const GeminiImportadorView = lazy(() => import('../components/GeminiImportadorView'));

interface UsuarioRow {
  id: number;
  email: string;
  nombre: string;
  rol: RolUsuario;
  activo: number;
  rolesExtra?: RolUsuario[];
  overridesCount?: number;
}

interface UserAccessResponse {
  usuario: { id: number; email: string; nombre: string; rol: RolUsuario; activo: boolean };
  rolesExtra: RolUsuario[];
  roles: RolUsuario[];
  permisosPorRoles: string[];
  overrides: Record<string, boolean>;
  permisosEfectivos: string[];
}

interface SeedPayload {
  version?: string;
  source?: string;
  generatedAt?: string;
  estudiantes: Array<{
    dni: string;
    apellido: string;
    nombre: string;
    fechaNacimiento?: string | null;
    ciudadNacimiento?: string | null;
    provinciaNacimiento?: string | null;
    paisNacimiento?: string | null;
  }>;
  inscripciones?: Array<{
    dni: string;
    planCodigo: string;
    cohorte: number;
    estado?: string;
  }>;
  calificaciones?: Array<{
    dni: string;
    planCodigo: string;
    materiaNumero: number;
    instancia: string;
    condicion: string;
    nota?: number | null;
    ausente?: boolean;
    fecha?: string | null;
  }>;
  rbacPermisos?: Array<{
    rol: RolUsuario;
    permiso: string;
    habilitado: boolean;
  }>;
}

interface DryRunResult {
  mode: 'dry-run';
  valid: boolean;
  resumen: {
    estudiantesNuevos: number;
    estudiantesExistentes: number;
    inscripcionesNuevas: number;
    calificacionesValidas: number;
    calificacionesOmitidas: number;
    rbacPermisosValidos?: number;
    rbacPermisosOmitidos?: number;
    porCarrera: Record<string, { inscripciones: number; calificaciones: number }>;
  };
  advertencias: string[];
  advertenciasTotal: number;
}

interface ApplyAggregate {
  estudiantesInsertados: number;
  estudiantesActualizados: number;
  inscripcionesInsertadas: number;
  calificacionesInsertadas: number;
  calificacionesOmitidasDuplicadas: number;
  calificacionesOmitidasInvalidas: number;
  rbacPermisosAplicados?: number;
}

interface Props {
  activeSection: string;
  currentUserId?: number;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CHUNK_ESTUDIANTES = 50;

export function AdminView({ activeSection, currentUserId, notify }: Props) {
  const [usuarios, setUsuarios] = useState<UsuarioRow[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('');
  const [planesVigentes, setPlanesVigentes] = useState<PlanResumen[]>([]);
  const [, setPlanesHistoricos] = useState<PlanResumen[]>([]);
  const [seedSubTab, setSeedSubTab] = useState<'gemini' | 'json'>('gemini');
  const [loading, setLoading] = useState(false);

  // ABM Usuario modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [uNombre, setUNombre] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uRol, setURol] = useState<RolUsuario>('DOCENTE');
  const [uActivo, setUActivo] = useState(true);
  const [savingUser, setSavingUser] = useState(false);

  // Modal Roles Múltiples y Permisos Individuales por Usuario
  const [accessModalUser, setAccessModalUser] = useState<UsuarioRow | null>(null);
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessSaving, setAccessSaving] = useState(false);
  const [accessRolesExtra, setAccessRolesExtra] = useState<RolUsuario[]>([]);
  const [accessPermisosPorRoles, setAccessPermisosPorRoles] = useState<Set<string>>(new Set());
  const [accessOverrides, setAccessOverrides] = useState<Record<string, boolean>>({});
  const [accessSearch, setAccessSearch] = useState('');

  const openUserAccessModal = async (u: UsuarioRow) => {
    setAccessModalUser(u);
    setAccessLoading(true);
    setAccessSearch('');
    try {
      const res = await apiFetch<UserAccessResponse>(`/api/admin/usuarios/${u.id}/accesos`);
      setAccessRolesExtra(res.rolesExtra ?? []);
      setAccessPermisosPorRoles(new Set(res.permisosPorRoles ?? []));
      setAccessOverrides(res.overrides ?? {});
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error cargando permisos del usuario', 'error');
      setAccessModalUser(null);
    } finally {
      setAccessLoading(false);
    }
  };

  const handleSaveUserAccess = async () => {
    if (!accessModalUser) return;
    setAccessSaving(true);
    try {
      const overridesArr = Object.entries(accessOverrides).map(([permiso, habilitado]) => ({
        permiso,
        habilitado,
      }));
      await apiFetch(`/api/admin/usuarios/${accessModalUser.id}/accesos`, {
        method: 'PUT',
        body: JSON.stringify({
          rolesExtra: accessRolesExtra,
          overrides: overridesArr,
        }),
      });
      notify(`Roles y permisos individuales de ${accessModalUser.nombre} actualizados.`, 'success');
      setAccessModalUser(null);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando accesos del usuario', 'error');
    } finally {
      setAccessSaving(false);
    }
  };

  // Seed Data Manual Uploader state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [seedFileName, setSeedFileName] = useState<string | null>(null);
  const [seedFileSize, setSeedFileSize] = useState<number>(0);
  const [seedPayload, setSeedPayload] = useState<SeedPayload | null>(null);
  const [dryRunResult, setDryRunResult] = useState<DryRunResult | null>(null);
  const [validating, setValidating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [applySummary, setApplySummary] = useState<ApplyAggregate | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const needsUsuarios = activeSection === 'usuarios';
      const [uRes, pRes] = await Promise.all([
        needsUsuarios
          ? apiFetch<{ usuarios: UsuarioRow[] }>('/api/admin/usuarios')
          : Promise.resolve({ usuarios: [] as UsuarioRow[] }),
        apiFetch<{ vigentes: PlanResumen[]; historicos: PlanResumen[] }>('/api/planes'),
      ]);
      if (needsUsuarios) setUsuarios(uRes.usuarios);
      setPlanesVigentes(pRes.vigentes);
      setPlanesHistoricos(pRes.historicos);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando administración', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeSection, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRoleChange = async (userId: number, rol: RolUsuario) => {
    try {
      await apiFetch(`/api/admin/usuarios/${userId}/rol`, {
        method: 'PATCH',
        body: JSON.stringify({ rol }),
      });
      notify('Rol actualizado y registrado en auditoría.', 'success');
      await loadData();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cambiando rol', 'error');
    }
  };

  const handleFile = async (file: File) => {
    setDryRunResult(null);
    setApplySummary(null);
    setImportProgress(0);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as SeedPayload;
      if (!parsed || !Array.isArray(parsed.estudiantes)) {
        throw new Error('El JSON debe contener el array "estudiantes".');
      }
      setSeedFileName(file.name);
      setSeedFileSize(file.size);
      setSeedPayload(parsed);
      notify(`Archivo "${file.name}" cargado en memoria. Ejecutá Dry-Run para validar.`, 'info');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Archivo JSON inválido', 'error');
    }
  };

  const handleDryRun = async () => {
    if (!seedPayload) return;
    setValidating(true);
    setDryRunResult(null);
    try {
      const res = await apiFetch<DryRunResult>('/api/admin/seed-import', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'dry-run',
          source: seedPayload.source ?? seedFileName ?? 'manual-upload',
          estudiantes: seedPayload.estudiantes,
          inscripciones: seedPayload.inscripciones ?? [],
          calificaciones: seedPayload.calificaciones ?? [],
          rbacPermisos: seedPayload.rbacPermisos ?? [],
        }),
      });
      setDryRunResult(res);
      notify('Validación Dry-Run completada sin modificar la base de datos.', 'success');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error en validación Dry-Run', 'error');
    } finally {
      setValidating(false);
    }
  };

  const handleApplyChunked = async () => {
    if (!seedPayload) return;
    setImporting(true);
    setImportProgress(5);
    const ests = seedPayload.estudiantes;
    const inscs = seedPayload.inscripciones ?? [];
    const cals = seedPayload.calificaciones ?? [];

    const totalChunks = Math.max(1, Math.ceil(ests.length / CHUNK_ESTUDIANTES));
    const agg: ApplyAggregate = {
      estudiantesInsertados: 0,
      estudiantesActualizados: 0,
      inscripcionesInsertadas: 0,
      calificacionesInsertadas: 0,
      calificacionesOmitidasDuplicadas: 0,
      calificacionesOmitidasInvalidas: 0,
      rbacPermisosAplicados: 0,
    };

    try {
      for (let i = 0; i < totalChunks; i += 1) {
        const chunkEsts = ests.slice(i * CHUNK_ESTUDIANTES, (i + 1) * CHUNK_ESTUDIANTES);
        const dniSet = new Set(chunkEsts.map((e) => String(e.dni).replace(/\D/g, '')));
        const chunkInscs = inscs.filter((x) => dniSet.has(String(x.dni).replace(/\D/g, '')));
        const chunkCals = cals.filter((x) => dniSet.has(String(x.dni).replace(/\D/g, '')));

        const res = await apiFetch<ApplyAggregate>('/api/admin/seed-import', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'apply',
            source: seedPayload.source ?? seedFileName ?? 'manual-upload',
            estudiantes: chunkEsts,
            inscripciones: chunkInscs,
            calificaciones: chunkCals,
            rbacPermisos: i === 0 ? (seedPayload.rbacPermisos ?? []) : [],
          }),
        });

        agg.estudiantesInsertados += res.estudiantesInsertados ?? 0;
        agg.estudiantesActualizados += res.estudiantesActualizados ?? 0;
        agg.inscripcionesInsertadas += res.inscripcionesInsertadas ?? 0;
        agg.calificacionesInsertadas += res.calificacionesInsertadas ?? 0;
        agg.calificacionesOmitidasDuplicadas += res.calificacionesOmitidasDuplicadas ?? 0;
        agg.calificacionesOmitidasInvalidas += res.calificacionesOmitidasInvalidas ?? 0;
        agg.rbacPermisosAplicados = (agg.rbacPermisosAplicados ?? 0) + (res.rbacPermisosAplicados ?? 0);

        setImportProgress(Math.round(((i + 1) / totalChunks) * 100));
      }

      setApplySummary(agg);
      notify(
        `Importación completada: ${agg.estudiantesInsertados} nuevos, ${agg.calificacionesInsertadas} calificaciones cargadas.`,
        'success',
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error durante la importación por lotes', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadTemplate = () => {
    const template: SeedPayload = {
      version: '1.0',
      source: 'plantilla-siga820',
      estudiantes: [
        {
          dni: '90001234',
          apellido: 'Ejemplo',
          nombre: 'Lucía',
          fechaNacimiento: '2001-05-14',
          ciudadNacimiento: 'Trelew',
          provinciaNacimiento: 'Chubut',
          paisNacimiento: 'Argentina',
        },
      ],
      inscripciones: [
        {
          dni: '90001234',
          planCodigo: 'Multimedios2022',
          cohorte: 2026,
          estado: 'REGULAR',
        },
      ],
      calificaciones: [
        {
          dni: '90001234',
          planCodigo: 'Multimedios2022',
          materiaNumero: 1,
          instancia: 'CURSADA',
          condicion: 'Promocionada',
          nota: 8,
          ausente: false,
          fecha: '2026-11-25',
        },
      ],
      rbacPermisos: [
        { rol: 'ESTUDIANTE', permiso: 'planes:ver', habilitado: true },
        { rol: 'DOCENTE', permiso: 'calificaciones:cargar', habilitado: true },
      ],
    };
    const blob = new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-seed-siga820.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 animate-fade-up">
      {/* === PESTAÑA: SEGURIDAD RBAC (MATRIZ ROL × PERMISO) === */}
      {activeSection === 'rbac' && <RbacMatrixView notify={notify} />}

      {/* === PESTAÑA: CARGA DE DATOS (IMPORTADOR GEMINI EXCEL/CSV + SEED JSON) === */}
      {activeSection === 'seed' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSeedSubTab('gemini')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                seedSubTab === 'gemini'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
              }`}
            >
              <Sparkles className="h-4 w-4" /> Importador Inteligente Gemini (.xlsx / .csv / Texto)
            </button>
            <button
              type="button"
              onClick={() => setSeedSubTab('json')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                seedSubTab === 'json'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
              }`}
            >
              <FileJson className="h-4 w-4" /> Carga Manual Seed JSON
            </button>
          </div>

          {seedSubTab === 'gemini' ? (
            <Suspense
              fallback={
                <div className="siga-card flex items-center justify-center py-16 text-xs text-[var(--text-muted)]">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
                  Cargando Importador Gemini...
                </div>
              }
            >
              <GeminiImportadorView planes={planesVigentes} notify={notify} />
            </Suspense>
          ) : (
            <div className="space-y-6">
          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0F2744] p-6 text-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-teal-100">
                  <ShieldCheck className="h-3.5 w-3.5" /> Privacidad garantizada · Gitignored
                </span>
                <h2 className="mt-2 font-display text-2xl font-bold">
                  Carga Manual de Seed Data en Producción
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-teal-50/90 sm:text-sm">
                  Subí el archivo <code className="rounded bg-black/25 px-1.5 py-0.5 font-mono">data/seed-data-real.json</code> generado localmente
                  desde el Excel oficial. La carga se valida primero en modo <strong>Dry-Run</strong> y luego se importa por lotes de forma <strong>idempotente</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-white/25"
              >
                <FileJson className="h-4 w-4" />
                Descargar plantilla JSON
              </button>
            </div>
          </div>

          {/* Drag & Drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            className={`siga-card flex flex-col items-center justify-center border-2 border-dashed p-10 text-center transition ${
              dragActive
                ? 'border-[#0D9488] bg-[var(--accent-soft)]'
                : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
              }}
            />
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Upload className="h-6 w-6" />
            </div>
            <p className="mt-3 font-display text-lg font-bold text-[var(--text)]">
              {seedFileName ? seedFileName : 'Arrastrá tu archivo seed-data-real.json acá'}
            </p>
            {seedPayload ? (
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {formatBytes(seedFileSize)} ·{' '}
                <strong>{seedPayload.estudiantes.length.toLocaleString('es-AR')}</strong> estudiantes ·{' '}
                <strong>{(seedPayload.inscripciones?.length ?? 0).toLocaleString('es-AR')}</strong> inscripciones ·{' '}
                <strong>{(seedPayload.calificaciones?.length ?? 0).toLocaleString('es-AR')}</strong> calificaciones
                {seedPayload.rbacPermisos && seedPayload.rbacPermisos.length > 0 ? (
                  <>
                    {' '}· <strong>{seedPayload.rbacPermisos.length}</strong> reglas RBAC
                  </>
                ) : null}
              </p>
            ) : (
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Generalo antes en tu PC con <code className="font-mono font-semibold">make seed-from-zip</code>
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
              >
                Elegir archivo JSON
              </button>
              {seedPayload && (
                <>
                  <button
                    type="button"
                    disabled={validating || importing}
                    onClick={handleDryRun}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16375E] disabled:opacity-50 dark:bg-[#1e4976]"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {validating ? 'Validando...' : '1. Validar y Previsualizar (Dry-Run)'}
                  </button>
                  <button
                    type="button"
                    disabled={importing || !dryRunResult}
                    onClick={handleApplyChunked}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0F766E] disabled:opacity-45"
                  >
                    <Database className="h-4 w-4" />
                    {importing ? `Importando ${importProgress}%...` : '2. Importar a Base de Datos'}
                  </button>
                </>
              )}
            </div>

            {importing && (
              <div className="mt-5 w-full max-w-md">
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className="h-full rounded-full bg-[#0D9488] transition-all duration-300"
                    style={{ width: `${importProgress}%` }}
                  />
                </div>
                <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                  Enviando lotes idempotentes de {CHUNK_ESTUDIANTES} estudiantes ({importProgress}%)
                </p>
              </div>
            )}
          </div>

          {/* Dry-Run Result */}
          {dryRunResult && (
            <div className="siga-card space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-lg font-bold">Resultado de Previsualización (Dry-Run)</h3>
                <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  Sin cambios en DB aún
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'Estudiantes nuevos', v: dryRunResult.resumen.estudiantesNuevos },
                  { label: 'Ya existentes', v: dryRunResult.resumen.estudiantesExistentes },
                  { label: 'Inscripciones nuevas', v: dryRunResult.resumen.inscripcionesNuevas },
                  { label: 'Notas válidas', v: dryRunResult.resumen.calificacionesValidas },
                  { label: 'Notas omitidas', v: dryRunResult.resumen.calificacionesOmitidas },
                  { label: 'Reglas RBAC válidas', v: dryRunResult.resumen.rbacPermisosValidos ?? 0 },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/60 p-3">
                    <p className="font-display text-xl font-bold">{m.v.toLocaleString('es-AR')}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{m.label}</p>
                  </div>
                ))}
              </div>
              {Object.keys(dryRunResult.resumen.porCarrera).length > 0 && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {Object.entries(dryRunResult.resumen.porCarrera).map(([code, vals]) => (
                    <div
                      key={code}
                      className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2 text-xs"
                    >
                      <span className="font-semibold">{code}</span>
                      <span className="font-mono text-[var(--text-muted)]">
                        {vals.inscripciones} insc · {vals.calificaciones} notas
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {dryRunResult.advertenciasTotal > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                  <p className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    {dryRunResult.advertenciasTotal} advertencia(s) detectada(s)
                  </p>
                  <ul className="mt-1.5 max-h-36 space-y-1 overflow-y-auto font-mono text-[11px] text-amber-900 dark:text-amber-200">
                    {dryRunResult.advertencias.slice(0, 12).map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Final Apply Result */}
          {applySummary && (
            <div className="siga-card border-emerald-500/40 bg-emerald-500/8 p-5">
              <h3 className="flex items-center gap-2 font-display text-lg font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-5 w-5" /> Importación aplicada y auditada
              </h3>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5 text-xs">
                <div className="rounded-lg bg-[var(--surface)] p-3">
                  <p className="font-mono text-lg font-bold">{applySummary.estudiantesInsertados}</p>
                  <p className="text-[var(--text-muted)]">Estudiantes insertados</p>
                </div>
                <div className="rounded-lg bg-[var(--surface)] p-3">
                  <p className="font-mono text-lg font-bold">{applySummary.estudiantesActualizados}</p>
                  <p className="text-[var(--text-muted)]">Estudiantes actualizados</p>
                </div>
                <div className="rounded-lg bg-[var(--surface)] p-3">
                  <p className="font-mono text-lg font-bold">{applySummary.calificacionesInsertadas}</p>
                  <p className="text-[var(--text-muted)]">Calificaciones nuevas</p>
                </div>
                <div className="rounded-lg bg-[var(--surface)] p-3">
                  <p className="font-mono text-lg font-bold">{applySummary.calificacionesOmitidasDuplicadas}</p>
                  <p className="text-[var(--text-muted)]">Duplicadas omitidas</p>
                </div>
                <div className="rounded-lg bg-[var(--surface)] p-3">
                  <p className="font-mono text-lg font-bold">{applySummary.rbacPermisosAplicados ?? 0}</p>
                  <p className="text-[var(--text-muted)]">Reglas RBAC aplicadas</p>
                </div>
              </div>
            </div>
          )}

          {/* Command instructions */}
          <div className="siga-card p-5">
            <h4 className="flex items-center gap-2 text-sm font-bold">
              <Terminal className="h-4 w-4 text-[var(--accent)]" />
              Cómo generar el JSON en tu equipo (100% dentro de <code>.venv</code>)
            </h4>
            <pre className="mt-3 overflow-x-auto rounded-xl bg-[#08121E] p-4 font-mono text-xs text-teal-200">
{`# 1. Colocá el .zip oficial en docs/ (está ignorado por git)
make seed-from-zip

# 2. Se generan dos archivos locales ignorados por git:
#    → data/seed-data-real.json     (subilo arriba en esta pestaña)
#    → data/reporte-errores.csv     (para revisar anomalías con Secretaría)`}
            </pre>
          </div>
            </div>
          )}
        </div>
      )}

      {/* === PESTAÑA: PLANES DE ESTUDIO (ABM CLICKEABLE DE PLANES, MATERIAS Y CORRELATIVIDADES) === */}
      {activeSection === 'planes' && <PlanesAbmView canEdit={true} notify={notify} />}

      {/* === PESTAÑA: RESPALDOS / DRIVE FUSE === */}
      {activeSection === 'backups' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="siga-card space-y-4 p-6">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Download className="h-5 w-5" />
            </div>
            <h3 className="font-display text-xl font-bold">Snapshot JSON en 1 Clic</h3>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Descargá un respaldo completo de las 16 tablas de Cloudflare D1 en formato JSON
              para guardarlo en Google Drive institucional o en tu equipo local.
            </p>
            <div className="flex flex-wrap gap-2.5">
              <a
                href="/api/admin/backup?includeFiles=false"
                className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#16375E] dark:bg-[#0D9488]"
              >
                <Download className="h-4 w-4" /> Respaldo rápido (sin PDFs)
              </a>
              <a
                href="/api/admin/backup?includeFiles=true"
                className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-strong)] px-4 py-2.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
              >
                <Download className="h-4 w-4" /> Respaldo completo (con PDFs)
              </a>
            </div>
          </div>

          <div className="siga-card space-y-4 p-6">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
              <HardDrive className="h-5 w-5" />
            </div>
            <h3 className="font-display text-xl font-bold">Respaldo Automático a Drive / FUSE</h3>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              El script en Python <code className="font-mono">scripts/backup_drive.py</code> ejecuta snapshots
              atómicos (<code className="font-mono">.sql.gz + .sha256</code>) y sincroniza a cualquier carpeta
              montada FUSE (Google Drive Desktop o <code className="font-mono">rclone mount</code>).
            </p>
            <pre className="overflow-x-auto rounded-xl bg-[#08121E] p-3.5 font-mono text-[11px] text-teal-200">
{`make mount-drive
make backup BACKUP_DIR="/ruta/GoogleDrive/SIGA820"
make backup-remote BACKUP_DIR="/ruta/GoogleDrive/SIGA820"
make restore FILE=backups/siga820-YYYYMMDD.sql.gz`}
            </pre>
          </div>
        </div>
      )}

      {/* === PESTAÑA: USUARIOS Y ROLES (default 'inicio' / 'usuarios') === */}
      {(activeSection === 'inicio' || activeSection === 'usuarios') && (
        <div className="siga-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="h-5 w-5 text-[var(--accent)]" />
              <div>
                <h3 className="font-display text-lg font-bold">Usuarios y Roles ({usuarios.length})</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  ABM completo sobre cuentas institucionales <code className="font-mono">@isettrelew.edu.ar</code> y{' '}
                  <code className="font-mono">isfd820@chubut.edu.ar</code>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Buscar nombre o correo..."
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs"
              />
              <select
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value)}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-semibold"
              >
                <option value="">Todos los roles</option>
                {(Object.keys(ROL_LABELS) as RolUsuario[]).map((r) => (
                  <option key={r} value={r}>{ROL_LABELS[r]}</option>
                ))}
              </select>
              {loading && <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />}
              <button
                type="button"
                onClick={() => {
                  setEditingUserId(null);
                  setUNombre('');
                  setUEmail('');
                  setURol('DOCENTE');
                  setUActivo(true);
                  setUserModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
              >
                <Plus className="h-3.5 w-3.5" /> Nuevo Usuario
              </button>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3">Nombre</th>
                  <th className="py-2 pr-3">Correo</th>
                  <th className="py-2 pr-3">Rol</th>
                  <th className="py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {usuarios
                  .filter((u) => {
                    if (userRoleFilter && u.rol !== userRoleFilter) return false;
                    const q = userSearch.trim().toLowerCase();
                    if (!q) return true;
                    return u.nombre.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                  })
                  .map((u) => {
                    const isSelf = currentUserId !== undefined && u.id === currentUserId;
                    return (
                  <tr key={u.id} className="border-b border-[var(--border)]/60">
                    <td className="py-2.5 pr-3 font-semibold">
                      {u.nombre}
                      {isSelf && (
                        <span className="ml-2 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                          Tu sesión
                        </span>
                      )}
                      {!u.activo && (
                        <span className="ml-2 rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-bold text-rose-600">
                          Inactivo
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--text-muted)]">{u.email}</td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-col gap-1">
                        <select
                          value={u.rol}
                          disabled={isSelf}
                          onChange={(e) => handleRoleChange(u.id, e.target.value as RolUsuario)}
                          title={isSelf ? 'No podés cambiar tu propio rol' : undefined}
                          className="w-fit rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          {(Object.keys(ROL_LABELS) as RolUsuario[]).map((r) => (
                            <option key={r} value={r}>{ROL_LABELS[r]}</option>
                          ))}
                        </select>
                        {((u.rolesExtra && u.rolesExtra.length > 0) || (u.overridesCount ?? 0) > 0) && (
                          <div className="flex flex-wrap gap-1">
                            {(u.rolesExtra ?? []).map((r) => (
                              <span
                                key={r}
                                className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]"
                              >
                                +{ROL_LABELS[r]}
                              </span>
                            ))}
                            {(u.overridesCount ?? 0) > 0 && (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                {u.overridesCount} permiso(s) indiv.
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openUserAccessModal(u)}
                          title="Asignar múltiples roles (suplencias/licencias) y permisos individuales"
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent)] hover:opacity-90"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" /> Roles y Permisos
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUserId(u.id);
                            setUNombre(u.nombre);
                            setUEmail(u.email);
                            setURol(u.rol);
                            setUActivo(Boolean(u.activo));
                            setUserModalOpen(true);
                          }}
                          className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                          aria-label="Editar usuario"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`¿Eliminar al usuario "${u.nombre}" (${u.email})?`)) return;
                              try {
                                await apiFetch(`/api/admin/usuarios/${u.id}`, { method: 'DELETE' });
                                notify('Usuario eliminado.', 'info');
                                await loadData();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Error eliminando usuario', 'error');
                              }
                            }}
                            className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                            aria-label="Eliminar usuario"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>

          {userModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSavingUser(true);
                  try {
                    if (editingUserId) {
                      await apiFetch(`/api/admin/usuarios/${editingUserId}`, {
                        method: 'PUT',
                        body: JSON.stringify({
                          nombre: uNombre.trim(),
                          email: uEmail.trim(),
                          rol: uRol,
                          activo: uActivo,
                        }),
                      });
                      notify('Usuario actualizado.', 'success');
                    } else {
                      await apiFetch('/api/admin/usuarios', {
                        method: 'POST',
                        body: JSON.stringify({
                          nombre: uNombre.trim(),
                          email: uEmail.trim(),
                          rol: uRol,
                          activo: uActivo,
                        }),
                      });
                      notify('Usuario creado correctamente.', 'success');
                    }
                    setUserModalOpen(false);
                    await loadData();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Error guardando usuario', 'error');
                  } finally {
                    setSavingUser(false);
                  }
                }}
                className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-bold">
                    {editingUserId ? 'Editar Usuario' : 'Nuevo Usuario Institucional'}
                  </h4>
                  <button type="button" onClick={() => setUserModalOpen(false)}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Nombre completo *</label>
                  <input
                    type="text"
                    value={uNombre}
                    onChange={(e) => setUNombre(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Correo electrónico *</label>
                  <input
                    type="email"
                    value={uEmail}
                    onChange={(e) => setUEmail(e.target.value)}
                    required
                    placeholder="nombre@isettrelew.edu.ar"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Rol</label>
                  <select
                    value={uRol}
                    onChange={(e) => setURol(e.target.value as RolUsuario)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    {(Object.keys(ROL_LABELS) as RolUsuario[]).map((r) => (
                      <option key={r} value={r}>{ROL_LABELS[r]}</option>
                    ))}
                  </select>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={uActivo}
                    onChange={(e) => setUActivo(e.target.checked)}
                  />
                  Cuenta activa
                </label>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setUserModalOpen(false)}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingUser}
                    className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                  >
                    Guardar
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Modal Roles Múltiples y Permisos Individuales */}
          {accessModalUser && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
                <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
                  <div>
                    <h4 className="font-display text-base font-bold">
                      Roles Múltiples y Permisos Individuales
                    </h4>
                    <p className="text-xs text-[var(--text-muted)]">
                      {accessModalUser.nombre} ({accessModalUser.email}) · Rol principal:{' '}
                      <strong>{ROL_LABELS[accessModalUser.rol]}</strong>
                    </p>
                  </div>
                  <button type="button" onClick={() => setAccessModalUser(null)}>
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {accessLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <RefreshCw className="h-6 w-6 animate-spin text-[var(--accent)]" />
                  </div>
                ) : (
                  <div className="flex-1 space-y-5 overflow-y-auto px-6 py-4">
                    {/* Sección 1: Roles adicionales */}
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-4">
                      <p className="text-xs font-bold text-[var(--text)]">
                        Roles adicionales (ideal para licencias y suplencias)
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        Los permisos efectivos son la <strong>unión</strong> de todos los roles activos del usuario.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(Object.keys(ROL_LABELS) as RolUsuario[])
                          .filter((r) => r !== accessModalUser.rol)
                          .map((r) => {
                            const checked = accessRolesExtra.includes(r);
                            return (
                              <label
                                key={r}
                                className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                                  checked
                                    ? 'border-[#0D9488] bg-[var(--accent-soft)] text-[var(--accent)]'
                                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setAccessRolesExtra((prev) =>
                                      prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r],
                                    )
                                  }
                                />
                                {ROL_LABELS[r]}
                              </label>
                            );
                          })}
                      </div>
                    </div>

                    {/* Sección 2: Permisos individuales */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[var(--text)]">
                            Permisos individuales por usuario (sobreescriben los roles)
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Ej.: otorgar <code className="font-mono">bedelia:inscribir_carrera</code> a un Bedel sin darle todo el rol Secretaría.
                          </p>
                        </div>
                        <input
                          type="search"
                          value={accessSearch}
                          onChange={(e) => setAccessSearch(e.target.value)}
                          placeholder="Filtrar permiso (ej. bedelia)..."
                          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs"
                        />
                      </div>

                      <div className="divide-y divide-[var(--border)]/60 rounded-xl border border-[var(--border)]">
                        {RBAC_PERMISOS.filter((p) => {
                          const q = accessSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            p.codigo.toLowerCase().includes(q) ||
                            p.nombre.toLowerCase().includes(q) ||
                            p.descripcion.toLowerCase().includes(q)
                          );
                        }).map((p) => {
                          const inherited = accessPermisosPorRoles.has(p.codigo);
                          const hasOverride = Object.prototype.hasOwnProperty.call(
                            accessOverrides,
                            p.codigo,
                          );
                          const state: 'inherit' | 'grant' | 'revoke' = !hasOverride
                            ? 'inherit'
                            : accessOverrides[p.codigo]
                              ? 'grant'
                              : 'revoke';

                          return (
                            <div
                              key={p.codigo}
                              className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-semibold text-[var(--text)]">
                                    {p.nombre}
                                  </span>
                                  <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                                    {p.codigo}
                                  </code>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                      inherited
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {inherited ? 'Por rol ✓' : 'No heredado'}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                  {p.descripcion}
                                </p>
                              </div>
                              <div className="inline-flex shrink-0 overflow-hidden rounded-lg border border-[var(--border)] text-[11px] font-semibold">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAccessOverrides((prev) => {
                                      const next = { ...prev };
                                      delete next[p.codigo];
                                      return next;
                                    })
                                  }
                                  className={`px-2.5 py-1 transition ${
                                    state === 'inherit'
                                      ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                                      : 'bg-[var(--bg)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                                  }`}
                                >
                                  Heredado
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAccessOverrides((prev) => ({ ...prev, [p.codigo]: true }))
                                  }
                                  className={`border-l border-[var(--border)] px-2.5 py-1 transition ${
                                    state === 'grant'
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-[var(--bg)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                                  }`}
                                >
                                  Otorgar (+)
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAccessOverrides((prev) => ({ ...prev, [p.codigo]: false }))
                                  }
                                  className={`border-l border-[var(--border)] px-2.5 py-1 transition ${
                                    state === 'revoke'
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-[var(--bg)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
                                  }`}
                                >
                                  Revocar (-)
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-6 py-3.5">
                  <button
                    type="button"
                    onClick={() => setAccessModalUser(null)}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={accessSaving || accessLoading}
                    onClick={handleSaveUserAccess}
                    className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#0D9488]"
                  >
                    {accessSaving ? 'Guardando...' : 'Guardar Roles y Permisos'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

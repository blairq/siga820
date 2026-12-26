import { useCallback, useEffect, useRef, useState } from 'react';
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
  Terminal,
  Archive,
} from 'lucide-react';
import { apiFetch, formatBytes, PlanResumen, ROL_LABELS, RolUsuario } from '../lib/api';
import { RbacMatrixView } from '../components/RbacMatrixView';

interface UsuarioRow {
  id: number;
  email: string;
  nombre: string;
  rol: RolUsuario;
  activo: number;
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
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CHUNK_ESTUDIANTES = 50;

export function AdminView({ activeSection, notify }: Props) {
  const [usuarios, setUsuarios] = useState<UsuarioRow[]>([]);
  const [planesVigentes, setPlanesVigentes] = useState<PlanResumen[]>([]);
  const [planesHistoricos, setPlanesHistoricos] = useState<PlanResumen[]>([]);
  const [loading, setLoading] = useState(false);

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
      const [uRes, pRes] = await Promise.all([
        apiFetch<{ usuarios: UsuarioRow[] }>('/api/admin/usuarios'),
        apiFetch<{ vigentes: PlanResumen[]; historicos: PlanResumen[] }>('/api/planes'),
      ]);
      setUsuarios(uRes.usuarios);
      setPlanesVigentes(pRes.vigentes);
      setPlanesHistoricos(pRes.historicos);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando administración', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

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

      {/* === PESTAÑA: CARGA MANUAL DE SEED DATA (GITIGNORED → PRODUCCIÓN) === */}
      {activeSection === 'seed' && (
        <div className="space-y-6">
          <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-gradient-to-br from-[#0F2744] via-[#123154] to-[#0D9488] p-6 text-white shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-teal-100">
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

      {/* === PESTAÑA: PLANES DE ESTUDIO (5 VIGENTES + 4 HISTÓRICOS) === */}
      {activeSection === 'planes' && (
        <div className="space-y-6">
          <div>
            <h3 className="font-display text-xl font-bold">5 Planes Vigentes Verificados</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Contrastados directamente contra los 5 PDFs oficiales del Ministerio de Educación de Chubut.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {planesVigentes.map((p) => (
              <div key={p.codigo} className="siga-card overflow-hidden">
                <div className="relative h-36 bg-[#0F2744]">
                  {p.imagenPortada && (
                    <img
                      src={p.imagenPortada}
                      alt={p.nombre}
                      className="h-full w-full object-cover"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#08121E]/85 via-transparent to-transparent" />
                  <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#0F2744]">
                    {p.codigo}
                  </span>
                </div>
                <div className="p-4">
                  <h4 className="font-display text-base font-bold leading-snug">{p.nombre}</h4>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">{p.normativa}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    <span className="rounded bg-[var(--brand-soft)] px-2 py-0.5">
                      {p.totalUC} UC
                    </span>
                    <span className="rounded bg-[var(--brand-soft)] px-2 py-0.5">
                      {p.totalHC} HC / {p.totalHR} HR
                    </span>
                    {p.tieneParejaPedagogica && (
                      <span className="rounded bg-violet-500/15 px-2 py-0.5 text-violet-700 dark:text-violet-300">
                        Pareja pedagógica
                      </span>
                    )}
                    {p.tieneTripleEje && (
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-300">
                        Triple eje
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="siga-card p-5">
            <h4 className="flex items-center gap-2 font-display text-base font-bold">
              <Archive className="h-4 w-4 text-[var(--text-muted)]" />
              4 Planes Históricos (Modo Archivo)
            </h4>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {planesHistoricos.map((h) => (
                <div
                  key={h.codigo}
                  className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold">{h.nombre}</p>
                    <p className="font-mono text-[10px] text-[var(--text-muted)]">{h.codigo}</p>
                  </div>
                  <span className="rounded-full bg-slate-500/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                    {h.totalUC} UC
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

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
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="h-5 w-5 text-[var(--accent)]" />
              <div>
                <h3 className="font-display text-lg font-bold">Usuarios y Roles ({usuarios.length})</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Control RBAC estricto sobre cuentas @isettrelew.edu.ar y isfd820@chubut.edu.ar
                </p>
              </div>
            </div>
            {loading && <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />}
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3">Nombre</th>
                  <th className="py-2 pr-3">Correo</th>
                  <th className="py-2 text-right">Rol</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map((u) => (
                  <tr key={u.id} className="border-b border-[var(--border)]/60">
                    <td className="py-2.5 pr-3 font-semibold">{u.nombre}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--text-muted)]">{u.email}</td>
                    <td className="py-2.5 text-right">
                      <select
                        value={u.rol}
                        onChange={(e) => handleRoleChange(u.id, e.target.value as RolUsuario)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-semibold"
                      >
                        {(Object.keys(ROL_LABELS) as RolUsuario[]).map((r) => (
                          <option key={r} value={r}>{ROL_LABELS[r]}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

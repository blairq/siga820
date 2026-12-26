import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  GraduationCap,
  Lock,
  Mail,
  Phone,
  BookOpen,
  Calendar,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  Award,
  Users,
  FileCheck2,
  Map as MapIcon,
  ClipboardList,
  Trash2,
} from 'lucide-react';
import {
  apiFetch,
  ConstanciaApiResponse,
  DOC_TYPE_LABELS,
  DocumentoRow,
  fileToBase64,
  formatAula,
  formatBytes,
  formatDateAR,
  formatDni,
  MateriaEvaluada,
  PromedioResultado,
} from '../lib/api';
import { DocumentScannerModal } from '../components/DocumentScannerModal';
import { CorrelationMap } from '../components/CorrelationMap';
import { UploadProgressPanel } from '../components/UploadProgressPanel';
import { ResumableUploader, type ResumableUploadState } from '../lib/resumable-upload';
import { ConstanciaPreview } from '../components/ConstanciaPreview';
import { DocumentacionEstudianteTab } from '../components/DocumentacionEstudianteTab';
import { CalendarioUnificadoTab } from '../components/CalendarioUnificadoTab';

interface CarreraResumen {
  inscripcionCarreraId: number;
  planId: number;
  planCodigo: string;
  planNombre: string;
  nombreCorto: string;
  normativa: string;
  vigente: boolean;
  imagenPortada: string | null;
  cohorte: number;
  estado: string;
  resumen: {
    totalMaterias: number;
    aprobadas: number;
    regulares: number;
    desaprobadas: number;
    pendientes: number;
    disponiblesCursar: number;
    porcentajeAvance: number;
  };
  promedio: PromedioResultado;
  promedioIncluyendoEquivalencias: PromedioResultado;
  materias: MateriaEvaluada[];
  mesasDisponibles: Array<{
    id: number;
    materiaId: number;
    materiaNumero: number;
    materiaNombre: string;
    llamado: string;
    fecha: string;
    hora: string | null;
    aula: string | null;
    presidenteNombre?: string | null;
    vocal1Nombre?: string | null;
    vocal2Nombre?: string | null;
    diasLimiteInscripcion?: number;
    diasLimiteBaja?: number;
    fechaLimiteInscripcion?: string;
    fechaLimiteBaja?: string;
    inscripcionAbiertaPorPlazo?: boolean;
    bajaAbiertaPorPlazo?: boolean;
    inscripto: boolean;
    inscripcionFinalId?: number | null;
    habilitadaFinal: boolean;
    faltantesFinal: Array<{ motivo: string }>;
  }>;
}

interface EstudianteResumenResponse {
  estudiante: {
    id: number;
    dni: string;
    apellido: string;
    nombre: string;
    nombreCompleto: string;
    emailContacto: string | null;
    condicionIngreso: string;
    trayectoIntroductorio: boolean;
  };
  inscripcionesCarrera: CarreraResumen[];
  ventanasAbiertas: Array<{
    id: number;
    nombre: string;
    tipo: string;
    fechaInicio: string;
    fechaFin: string;
  }>;
  documentos: DocumentoRow[];
}

interface Props {
  activeSection: string;
  onSectionChange: (s: string) => void;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const REQUIRED_DOCS = [
  'DNI_FRENTE',
  'DNI_DORSO',
  'TITULO_SECUNDARIO',
  'PARTIDA_NACIMIENTO',
  'CERTIFICADO_MEDICO',
];

export function EstudianteView({ activeSection, onSectionChange, notify }: Props) {
  const [data, setData] = useState<EstudianteResumenResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPlanIdx, setSelectedPlanIdx] = useState(0);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerDocType, setScannerDocType] = useState<string>('DNI_FRENTE');
  const [uploadState, setUploadState] = useState<ResumableUploadState | null>(null);
  const uploaderRef = useRef<ResumableUploader | null>(null);
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [constancia, setConstancia] = useState<ConstanciaApiResponse | null>(null);
  const [includeEq, setIncludeEq] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<EstudianteResumenResponse>('/api/estudiante/resumen');
      setData(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando trayectoria', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadConstancia = useCallback(
    async (planCodigo: string, eq: boolean) => {
      if (!data) return;
      try {
        const res = await apiFetch<ConstanciaApiResponse>(
          `/api/secretaria/constancia/${data.estudiante.id}/${encodeURIComponent(planCodigo)}?incluirEquivalencias=${eq}`,
        );
        setConstancia(res);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'No se pudo generar la constancia', 'error');
      }
    },
    [data, notify],
  );

  const activeCarrera = data?.inscripcionesCarrera[selectedPlanIdx] ?? null;

  useEffect(() => {
    if (activeSection === 'analitico' && activeCarrera) {
      loadConstancia(activeCarrera.planCodigo, includeEq);
    }
  }, [activeSection, activeCarrera, includeEq, loadConstancia]);

  const handleInscribirCursada = async (catedraId: number) => {
    setBusyId(`c-${catedraId}`);
    try {
      await apiFetch('/api/inscripciones/cursada', {
        method: 'POST',
        body: JSON.stringify({ catedraId }),
      });
      notify('¡Inscripción a cursada registrada!', 'success');
      await loadData();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'No se pudo inscribir', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleInscribirFinal = async (mesaFinalId: number) => {
    setBusyId(`f-${mesaFinalId}`);
    try {
      await apiFetch('/api/inscripciones/final', {
        method: 'POST',
        body: JSON.stringify({ mesaFinalId, condicionMesa: 'REGULAR' }),
      });
      notify('¡Inscripción a mesa de final confirmada!', 'success');
      await loadData();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'No se pudo inscribir al final', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBajaCursada = async (inscripcionId: number) => {
    if (!window.confirm('¿Querés darte de baja de esta cursada?')) return;
    setBusyId(`bc-${inscripcionId}`);
    try {
      await apiFetch(`/api/inscripciones/cursada/${inscripcionId}`, { method: 'DELETE' });
      notify('Baja de cursada registrada.', 'info');
      await loadData();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'No se pudo procesar la baja', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBajaFinal = async (inscripcionId: number) => {
    if (!window.confirm('¿Querés darte de baja de esta mesa de examen final?')) return;
    setBusyId(`bf-${inscripcionId}`);
    try {
      await apiFetch(`/api/inscripciones/final/${inscripcionId}`, { method: 'DELETE' });
      notify('Baja de mesa de final registrada.', 'info');
      await loadData();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'No se pudo procesar la baja del final', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const startResumableDocUpload = async (file: File, tipoDocumento: string, pageCount?: number) => {
    const uploader = new ResumableUploader({
      file,
      target: 'documento_estudiante',
      metadata: { tipoDocumento, paginas: pageCount ?? 1 },
      onState: setUploadState,
    });
    uploaderRef.current = uploader;
    try {
      await uploader.startOrResume();
      notify(
        `PDF${pageCount ? ` (${pageCount} pág.)` : ''} verificado (SHA-256) y enviado al legajo.`,
        'success',
      );
      await loadData();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        notify(
          err instanceof Error
            ? `${err.message} Podés reanudar sin volver a escanear.`
            : 'Error de subida. Podés reanudar sin volver a escanear.',
          'error',
        );
      }
    }
  };

  const handleResumeDocUpload = async () => {
    if (!uploaderRef.current) return;
    try {
      await uploaderRef.current.startOrResume();
      notify('Subida reanudada y completada con éxito (SHA-256 verificado).', 'success');
      await loadData();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        notify(err instanceof Error ? err.message : 'Error reanudando subida', 'error');
      }
    }
  };

  const handlePdfReady = async (file: File, pageCount: number) => {
    await startResumableDocUpload(file, scannerDocType, pageCount);
  };

  const handleDeleteDoc = async (doc: DocumentoRow) => {
    if (doc.estado_validacion === 'APROBADO') return;
    if (
      !window.confirm(
        `¿Eliminar "${doc.nombre_archivo}" (${DOC_TYPE_LABELS[doc.tipo] || doc.tipo})? Podrás volver a escanearlo o subir otro PDF.`,
      )
    ) {
      return;
    }
    setBusyId(`del-doc-${doc.id}`);
    try {
      await apiFetch(`/api/documentos/${doc.id}`, { method: 'DELETE' });
      notify('Documento eliminado. Ya podés volver a subirlo.', 'info');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo eliminar el documento', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  if (!data || !activeCarrera) {
    return (
      <div className="siga-card p-8 text-center">
        <GraduationCap className="mx-auto h-10 w-10 text-[var(--text-muted)]" />
        <p className="mt-3 font-display text-lg font-bold">Sin carrera asignada</p>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Comunicate con Secretaría del ISET N° 820 para vincular tu legajo.
        </p>
      </div>
    );
  }

  if (activeSection === 'documentacion') {
    return <DocumentacionEstudianteTab notify={notify} />;
  }

  if (activeSection === 'calendario') {
    return <CalendarioUnificadoTab notify={notify} />;
  }

  const pct = Math.min(100, Math.max(0, Math.round(activeCarrera.resumen.porcentajeAvance ?? 0)));
  const ringCircumference = 2 * Math.PI * 44;
  const ringOffset = ringCircumference * (1 - pct / 100);

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Banner persistente de Carrera Activa y selector Multi-Carrera (visible en inicio, mapa, inscripciones, analítico, documentos) */}
      <div className="siga-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F2744] text-white">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-[var(--accent)]">
                {activeCarrera.planCodigo}
              </span>
              <span className="siga-badge border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                Cohorte {activeCarrera.cohorte} · {activeCarrera.estado}
              </span>
              {data.inscripcionesCarrera.length > 1 && (
                <span className="siga-badge border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                  Carrera {selectedPlanIdx + 1} de {data.inscripcionesCarrera.length}
                </span>
              )}
            </div>
            <p className="mt-0.5 font-display text-base font-bold text-[var(--text)]">
              {activeCarrera.planNombre}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {activeCarrera.normativa}
              {data.inscripcionesCarrera.length === 1 &&
                ' · Si cursás otra carrera simultáneamente, Bedelía puede agregarla a tu mismo legajo.'}
            </p>
          </div>
        </div>

        {data.inscripcionesCarrera.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
            {data.inscripcionesCarrera.map((c, idx) => (
              <button
                key={`${c.planCodigo}-${c.cohorte}`}
                type="button"
                onClick={() => setSelectedPlanIdx(idx)}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  idx === selectedPlanIdx
                    ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                    : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)]'
                }`}
              >
                {c.nombreCorto} ({c.cohorte})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* === RESUMEN / INICIO === */}
      {activeSection === 'inicio' && (
        <div className="space-y-6">
          {/* Hero Career Card */}
          <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[#0F2744] text-white shadow-lg">
            {activeCarrera.imagenPortada && (
              <img
                src={activeCarrera.imagenPortada}
                alt={activeCarrera.planNombre}
                className="absolute inset-0 h-full w-full object-cover opacity-35"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-r from-[#08121E]/95 via-[#0F2744]/85 to-[#0F2744]/40" />

            <div className="relative z-10 flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
              <div className="space-y-2">
                <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#2DD4BF]">
                  Cohorte {activeCarrera.cohorte} · DNI {formatDni(data.estudiante.dni)}
                </p>
                <h2 className="font-display text-2xl font-bold leading-tight sm:text-3xl">
                  Hola, {data.estudiante.nombre}
                </h2>
                <p className="text-sm text-slate-200">{activeCarrera.planNombre}</p>
                <p className="text-xs text-slate-300/80">{activeCarrera.normativa}</p>

                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => onSectionChange('mapa')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0F766E]"
                  >
                    <MapIcon className="h-3.5 w-3.5" />
                    Ver mapa correlatividades
                  </button>
                  <button
                    type="button"
                    onClick={() => onSectionChange('legajo')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur transition hover:bg-white/20"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    Escanear documento PDF
                  </button>
                </div>
              </div>

              {/* SVG Progress Ring */}
              <div className="flex items-center gap-4 self-start rounded-2xl border border-white/15 bg-[#08121E]/55 p-4 backdrop-blur-md sm:self-center">
                <div className="relative h-24 w-24">
                  <svg className="h-24 w-24 -rotate-90" viewBox="0 0 104 104">
                    <circle
                      cx="52"
                      cy="52"
                      r="44"
                      stroke="rgba(255,255,255,0.16)"
                      strokeWidth="9"
                      fill="none"
                    />
                    <circle
                      cx="52"
                      cy="52"
                      r="44"
                      stroke="#2DD4BF"
                      strokeWidth="9"
                      strokeLinecap="round"
                      fill="none"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-700"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-display text-xl font-bold text-white">{pct}%</span>
                    <span className="text-[11px] uppercase tracking-wider text-teal-200">avance</span>
                  </div>
                </div>
                <div className="text-xs">
                  <p className="font-bold text-white">
                    {activeCarrera.resumen.aprobadas} / {activeCarrera.resumen.totalMaterias}
                  </p>
                  <p className="text-slate-300">materias aprobadas</p>
                  <p className="mt-2 font-bold text-[#F59E0B]">
                    Prom: {activeCarrera.promedio.promedioTexto ?? '—'}
                  </p>
                  <p className="max-w-[140px] truncate text-[11px] italic text-slate-300">
                    {activeCarrera.promedio.promedioEnLetras ?? 'sin notas'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Stats row */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Aprobadas', value: activeCarrera.resumen.aprobadas, icon: CheckCircle2, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-500/10' },
              { label: 'Regulares', value: activeCarrera.resumen.regulares, icon: Clock, color: 'text-sky-600 dark:text-sky-400', bg: 'bg-sky-500/10' },
              { label: 'Disponibles cursar', value: activeCarrera.resumen.disponiblesCursar, icon: BookOpen, color: 'text-teal-600 dark:text-teal-400', bg: 'bg-teal-500/10' },
              { label: 'Documentos subidos', value: data.documentos.length, icon: FileCheck2, color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-500/10' },
            ].map((s) => (
              <div key={s.label} className="siga-card p-4">
                <div className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${s.bg} ${s.color}`}>
                  <s.icon className="h-4.5 w-4.5" />
                </div>
                <p className="mt-3 font-display text-2xl font-bold text-[var(--text)]">{s.value}</p>
                <p className="text-xs text-[var(--text-muted)]">{s.label}</p>
              </div>
            ))}
          </div>

          {/* Active enrollment windows */}
          {data.ventanasAbiertas.length > 0 && (
            <div className="siga-card border-teal-500/30 p-5">
              <div className="mb-3 flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="font-display text-base font-bold">Ventanas de inscripción abiertas</h3>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {data.ventanasAbiertas.map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/70 p-3.5"
                  >
                    <div>
                      <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)]">
                        {v.tipo}
                      </span>
                      <p className="mt-1 text-sm font-semibold">{v.nombre}</p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {formatDateAR(v.fechaInicio)} al {formatDateAR(v.fechaFin)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSectionChange('inscripciones')}
                      className="rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
                    >
                      Inscribirme
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick list of assigned docentes (solo materias en cursada activa) */}
          <div className="siga-card p-5">
            <h3 className="font-display text-base font-bold">Tus cátedras activas y contacto docente</h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Solo se muestran las materias que estás cursando actualmente y los datos que cada docente autorizó compartir.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              {(() => {
                const activas = activeCarrera.materias.filter((m) => m.catedra?.inscripto && m.docentes.length > 0);
                const list = activas.length > 0 ? activas : activeCarrera.materias.filter((m) => m.docentes.length > 0 && m.estado !== 'APROBADA').slice(0, 4);
                return list;
              })()
                .map((m) => (
                  <div
                    key={m.numero}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[var(--text)]">
                          {m.numero}. {m.nombre}
                        </p>
                        {m.catedra?.horario && (
                          <p className="text-[11px] text-[var(--text-muted)]">{m.catedra.horario}</p>
                        )}
                      </div>
                      {m.parejaPedagogica && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                          <Users className="h-3 w-3" /> Pareja
                        </span>
                      )}
                    </div>
                    <div className="mt-2.5 space-y-1.5">
                      {m.docentes.map((d) => (
                        <div key={d.id} className="text-xs">
                          <p className="font-semibold text-[var(--text)]">{d.nombreCompleto}</p>
                          <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                            {d.email && (
                              <span className="inline-flex items-center gap-1">
                                <Mail className="h-3 w-3 text-[var(--accent)]" /> {d.email}
                              </span>
                            )}
                            {d.telefono && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="h-3 w-3 text-[var(--accent)]" /> {d.telefono}
                              </span>
                            )}
                            {d.classroomCode && (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <ExternalLink className="h-3 w-3 text-[var(--accent)]" /> Classroom: {d.classroomCode}
                              </span>
                            )}
                            {!d.email && !d.telefono && !d.classroomCode && !d.horarioConsulta && (
                              <span className="italic">Contacto privado (consultar en Bedelía)</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* === MAPA CORRELATIVIDADES === */}
      {activeSection === 'mapa' && (
        <CorrelationMap materias={activeCarrera.materias} planNombre={activeCarrera.planNombre} />
      )}

      {/* === INSCRIPCIONES CURSADA Y FINAL === */}
      {activeSection === 'inscripciones' && (
        <div className="space-y-6">
          <div className="siga-card p-5">
            <h3 className="font-display text-lg font-bold">Inscripción a Cursadas</h3>
            <p className="text-xs text-[var(--text-muted)]">
              El servidor verifica automáticamente las correlatividades oficiales del plan.
            </p>
            <div className="mt-4 space-y-2.5">
              {activeCarrera.materias
                .filter((m) => m.catedra !== null)
                .map((m) => (
                  <div
                    key={m.numero}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[var(--accent)]">
                          UC {m.numero}
                        </span>
                        <span className="text-sm font-semibold">{m.nombre}</span>
                        {m.catedra?.parejaPedagogica && (
                          <span className="rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                            Pareja Pedagógica
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {m.anio}° año · Comisión {m.catedra?.comision} · {m.catedra?.horario || 'Horario a confirmar'}
                      </p>
                      {!m.cursar.habilitada && m.cursar.faltantes.length > 0 && (
                        <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-600 dark:text-rose-400">
                          <Lock className="h-3 w-3 shrink-0" />
                          {m.cursar.faltantes.map((f) => f.motivo).join(' · ')}
                        </p>
                      )}
                    </div>

                    {m.catedra?.inscripto ? (
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/12 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Inscripto/a
                        </span>
                        {m.catedra.inscripcionCursadaId && (
                          <button
                            type="button"
                            disabled={busyId === `bc-${m.catedra.inscripcionCursadaId}`}
                            onClick={() => handleBajaCursada(m.catedra!.inscripcionCursadaId!)}
                            className="rounded-lg border border-rose-500/35 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10"
                          >
                            Darme de baja
                          </button>
                        )}
                      </div>
                    ) : m.estado === 'APROBADA' ? (
                      <span className="rounded-lg bg-[var(--brand-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--text-muted)]">
                        Aprobada ({m.notaFinal})
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!m.cursar.habilitada || busyId === `c-${m.catedra?.id}`}
                        onClick={() => m.catedra && handleInscribirCursada(m.catedra.id)}
                        className="rounded-lg bg-[#0D9488] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0F766E] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 dark:disabled:bg-slate-700 dark:disabled:text-slate-400"
                      >
                        {busyId === `c-${m.catedra?.id}`
                          ? 'Inscribiendo...'
                          : m.cursar.habilitada
                            ? 'Inscribirme'
                            : 'Bloqueada'}
                      </button>
                    )}
                  </div>
                ))}
            </div>
          </div>

          <div className="siga-card p-5">
            <h3 className="font-display text-lg font-bold">Mesas de Examen Final</h3>
            <p className="text-xs text-[var(--text-muted)]">
              En Logística 2023 también se valida el tercer eje: correlativas aprobadas para rendir final.
            </p>
            <div className="mt-4 space-y-2.5">
              {activeCarrera.mesasDisponibles.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--text-muted)]">
                  No hay mesas de final abiertas para tu plan en este momento.
                </p>
              ) : (
                activeCarrera.mesasDisponibles.map((mf) => (
                  <div
                    key={mf.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3.5"
                  >
                    <div>
                      <p className="text-sm font-semibold">
                        UC {mf.materiaNumero} · {mf.materiaNombre}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {mf.llamado} · {formatDateAR(mf.fecha)} {mf.hora || ''} · {formatAula(mf.aula)}
                      </p>
                      {(mf.presidenteNombre || mf.vocal1Nombre) && (
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          Tribunal: {mf.presidenteNombre || 'A confirmar'}
                          {mf.vocal1Nombre ? ` · ${mf.vocal1Nombre}` : ''}
                          {mf.vocal2Nombre ? ` · ${mf.vocal2Nombre}` : ''}
                        </p>
                      )}
                      {mf.fechaLimiteInscripcion && mf.fechaLimiteBaja && (
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          Inscripción hasta <strong>{formatDateAR(mf.fechaLimiteInscripcion)}</strong> · Baja hasta{' '}
                          <strong>{formatDateAR(mf.fechaLimiteBaja)}</strong>
                        </p>
                      )}
                      {!mf.habilitadaFinal && mf.faltantesFinal.length > 0 && (
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-amber-800 dark:text-amber-300">
                          {mf.faltantesFinal.map((f, idx) => (
                            <li key={idx}>{f.motivo}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    {mf.inscripto ? (
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/12 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Inscripto/a
                        </span>
                        {mf.inscripcionFinalId && (
                          <button
                            type="button"
                            disabled={mf.bajaAbiertaPorPlazo === false || busyId === `bf-${mf.inscripcionFinalId}`}
                            onClick={() => handleBajaFinal(mf.inscripcionFinalId!)}
                            title={
                              mf.bajaAbiertaPorPlazo === false
                                ? `Plazo de baja vencido (${mf.fechaLimiteBaja ? formatDateAR(mf.fechaLimiteBaja) : ''})`
                                : 'Darse de baja de la mesa'
                            }
                            className="rounded-lg border border-rose-500/35 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {mf.bajaAbiertaPorPlazo === false ? 'Plazo baja vencido' : 'Darme de baja'}
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!mf.habilitadaFinal || mf.inscripcionAbiertaPorPlazo === false || busyId === `f-${mf.id}`}
                        onClick={() => handleInscribirFinal(mf.id)}
                        className="rounded-lg bg-[#0F2744] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#16375E] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0D9488]"
                      >
                        {!mf.habilitadaFinal
                          ? 'No habilitado'
                          : mf.inscripcionAbiertaPorPlazo === false
                            ? 'Plazo inscripción vencido'
                            : 'Anotarme al final'}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* === MI LEGAJO DOCUMENTAL + ESCÁNER PDF CLIENT-SIDE === */}
      {activeSection === 'legajo' && (
        <div className="space-y-6">
          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0F2744] p-6 text-white shadow-sm">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="max-w-xl">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold text-teal-100">
                  <Camera className="h-3.5 w-3.5" /> Escáner 100% en tu navegador (0 KB externos)
                </span>
                <h3 className="mt-2 font-display text-2xl font-bold">
                  Digitalizá tu documentación con la cámara
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-teal-50/90 sm:text-sm">
                  Detecta los bordes automáticamente, endereza la perspectiva, quita sombras con el filtro
                  Mágico B&amp;N y genera un PDF multipágina A4 directo en tu celular antes de subirlo.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setScannerDocType('DNI_FRENTE');
                    setScannerOpen(true);
                  }}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-[#0F2744] shadow-md transition hover:scale-[1.02]"
                >
                  <Camera className="h-4.5 w-4.5 text-[var(--accent)]" />
                  Abrir Escáner
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScannerDocType('DNI_FRENTE');
                    filePickerRef.current?.click();
                  }}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/15 px-4 py-3 text-sm font-bold text-white backdrop-blur transition hover:bg-white/25"
                >
                  <FileText className="h-4 w-4" />
                  Adjuntar PDF
                </button>
              </div>
            </div>
          </div>

          <input
            ref={filePickerRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void startResumableDocUpload(f, scannerDocType);
              e.target.value = '';
            }}
          />

          <UploadProgressPanel
            state={uploadState}
            onPause={() => uploaderRef.current?.pause()}
            onResume={() => void handleResumeDocUpload()}
            onCancel={() => void uploaderRef.current?.cancel()}
          />

          {/* Art. 12 Checklist */}
          <div className="siga-card p-5">
            <div className="flex items-center gap-2">
              <ClipboardList className="h-4.5 w-4.5 text-[var(--accent)]" />
              <h3 className="font-display text-lg font-bold">Checklist Art. 12 RAM (Ingreso)</h3>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              {REQUIRED_DOCS.map((tipo) => {
                const uploaded = data.documentos.find((d) => d.tipo === tipo);
                const isApproved = uploaded?.estado_validacion === 'APROBADO';
                return (
                  <div
                    key={tipo}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-[var(--text)]">
                          {DOC_TYPE_LABELS[tipo] || tipo}
                        </p>
                        {uploaded && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              isApproved
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : uploaded.estado_validacion === 'RECHAZADO'
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {isApproved ? 'APROBADO · Definitivo' : uploaded.estado_validacion}
                          </span>
                        )}
                      </div>
                      {uploaded ? (
                        <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                          {uploaded.nombre_archivo} · {formatBytes(uploaded.tamano_bytes)}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">Pendiente de carga</p>
                      )}
                      {uploaded?.observacion_secretaria && (
                        <p
                          className={`mt-1 text-[11px] font-medium ${
                            isApproved
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : uploaded.estado_validacion === 'RECHAZADO'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-600 dark:text-amber-300'
                          }`}
                        >
                          Obs.: {uploaded.observacion_secretaria}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {uploaded && (
                        <a
                          href={`/api/documentos/${uploaded.id}/archivo`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] hover:border-[var(--accent)]"
                        >
                          <FileText className="h-3.5 w-3.5" /> Ver PDF
                        </a>
                      )}
                      {uploaded && !isApproved && (
                        <button
                          type="button"
                          disabled={busyId === `del-doc-${uploaded.id}`}
                          onClick={() => void handleDeleteDoc(uploaded)}
                          title="Eliminar para volver a subir"
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-45"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Eliminar
                        </button>
                      )}
                      {!isApproved ? (
                        <button
                          type="button"
                          onClick={() => {
                            setScannerDocType(tipo);
                            setScannerOpen(true);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          {uploaded ? 'Re-escanear' : 'Escanear'}
                        </button>
                      ) : (
                        <span
                          title="Documento aprobado por Secretaría; no puede eliminarse ni reenviarse"
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                        >
                          <Lock className="h-3 w-3" /> Validado
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Uploaded PDFs table */}
          <div className="siga-card p-5">
            <h3 className="font-display text-base font-bold">Documentos enviados ({data.documentos.length})</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Tipo</th>
                    <th className="py-2 pr-3">Archivo</th>
                    <th className="py-2 pr-3">Tamaño</th>
                    <th className="py-2 pr-3">Estado</th>
                    <th className="py-2 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody>
                  {data.documentos.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[var(--text-muted)]">
                        Todavía no subiste documentos.
                      </td>
                    </tr>
                  ) : (
                    data.documentos.map((doc) => (
                      <tr key={doc.id} className="border-b border-[var(--border)]/60">
                        <td className="py-2.5 pr-3 font-medium">{DOC_TYPE_LABELS[doc.tipo] || doc.tipo}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">{doc.nombre_archivo}</td>
                        <td className="py-2.5 pr-3 text-[var(--text-muted)]">{formatBytes(doc.tamano_bytes)}</td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              doc.estado_validacion === 'APROBADO'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : doc.estado_validacion === 'RECHAZADO'
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {doc.estado_validacion}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <a
                              href={`/api/documentos/${doc.id}/archivo`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
                            >
                              <FileText className="h-3.5 w-3.5" /> Ver PDF
                            </a>
                            {doc.estado_validacion !== 'APROBADO' && (
                              <button
                                type="button"
                                disabled={busyId === `del-doc-${doc.id}`}
                                onClick={() => void handleDeleteDoc(doc)}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2 py-0.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-45"
                              >
                                <Trash2 className="h-3 w-3" /> Eliminar
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* === ANALÍTICO / CONSTANCIA PROVISORIA === */}
      {activeSection === 'analitico' && (
        <div className="space-y-4">
          {constancia ? (
            <ConstanciaPreview
              data={constancia}
              onToggleEquivalencias={(inc) => setIncludeEq(inc)}
            />
          ) : (
            <div className="siga-card flex items-center justify-center p-10">
              <Award className="mr-2 h-5 w-5 animate-pulse text-[var(--accent)]" />
              <span className="text-sm">Generando constancia provisoria...</span>
            </div>
          )}
        </div>
      )}

      <DocumentScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        docTypeLabel={DOC_TYPE_LABELS[scannerDocType] || scannerDocType}
        onPdfReady={handlePdfReady}
      />
    </div>
  );
}

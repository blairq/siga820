import { useCallback, useEffect, useState } from 'react';
import {
  Users,
  FileCheck2,
  Calendar,
  Search,
  CheckCircle2,
  XCircle,
  FileText,
  Award,
  RefreshCw,
  BarChart3,
  ShieldAlert,
  ChevronLeft,
  ChevronRight,
  ToggleLeft,
  ToggleRight,
  Plus,
  Edit3,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiFetch,
  ConstanciaApiResponse,
  DOC_TYPE_LABELS,
  DocumentoRow,
  formatBytes,
  formatDateAR,
  formatDni,
  PlanResumen,
} from '../lib/api';
import { ConstanciaPreview } from '../components/ConstanciaPreview';

interface EstudianteListRow {
  id: number;
  dni: string;
  apellido: string;
  nombre: string;
  nombreCompleto: string;
  emailContacto: string | null;
  condicionIngreso: string;
  carreras: Array<{ planCodigo: string; planNombre: string; cohorte: number; estado: string }>;
}

interface EstadisticasResponse {
  totales: {
    estudiantes: number;
    inscripcionesCarrera: number;
    calificaciones: number;
    documentosPendientes: number;
    documentosAprobados: number;
    documentosRechazados: number;
  };
  porCarrera: Array<{ codigo: string; nombre_corto: string; total_inscriptos: number; vigente: number }>;
  porCohorte: Array<{ cohorte: number; cantidad: number }>;
  porCondicion: Array<{ condicion: string; cantidad: number }>;
}

interface VentanaRow {
  id: number;
  nombre: string;
  tipo: string;
  fechaInicio: string;
  fechaFin: string;
  activa: boolean;
}

interface Props {
  activeSection: string;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function SecretariaView({ activeSection, notify }: Props) {
  const [stats, setStats] = useState<EstadisticasResponse | null>(null);
  const [estudiantes, setEstudiantes] = useState<EstudianteListRow[]>([]);
  const [estTotal, setEstTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [query, setQuery] = useState('');
  const [planFilter, setPlanFilter] = useState('');
  const [planes, setPlanes] = useState<PlanResumen[]>([]);
  const [docs, setDocs] = useState<DocumentoRow[]>([]);
  const [ventanas, setVentanas] = useState<VentanaRow[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<DocumentoRow | null>(null);
  const [obsText, setObsText] = useState('');
  const [constancia, setConstancia] = useState<ConstanciaApiResponse | null>(null);
  const [constanciaTarget, setConstanciaTarget] = useState<{ estId: number; planCodigo: string } | null>(null);
  const [includeEq, setIncludeEq] = useState(false);
  const [loading, setLoading] = useState(false);

  // Exception modal
  const [excOpen, setExcOpen] = useState(false);
  const [excEstId, setExcEstId] = useState<string>('');
  const [excCatId, setExcCatId] = useState<string>('');
  const [excMotivo, setExcMotivo] = useState<string>('');

  // ABM Estudiante modal
  const [estModalOpen, setEstModalOpen] = useState(false);
  const [editingEstId, setEditingEstId] = useState<number | null>(null);
  const [eDni, setEDni] = useState('');
  const [eApellido, setEApellido] = useState('');
  const [eNombre, setENombre] = useState('');
  const [eEmail, setEEmail] = useState('');
  const [ePlanCodigo, setEPlanCodigo] = useState('');
  const [eCohorte, setECohorte] = useState(String(new Date().getFullYear()));
  const [savingEst, setSavingEst] = useState(false);

  const loadStats = useCallback(async () => {
    try {
      const [st, pl] = await Promise.all([
        apiFetch<EstadisticasResponse>('/api/secretaria/estadisticas'),
        apiFetch<{ vigentes: PlanResumen[] }>('/api/planes'),
      ]);
      setStats(st);
      setPlanes(pl.vigentes);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando estadísticas', 'error');
    }
  }, [notify]);

  const loadEstudiantes = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '15' });
      if (query.trim()) params.set('q', query.trim());
      if (planFilter) params.set('plan', planFilter);
      const res = await apiFetch<{
        total: number;
        totalPages: number;
        estudiantes: EstudianteListRow[];
      }>(`/api/secretaria/estudiantes?${params.toString()}`);
      setEstudiantes(res.estudiantes);
      setEstTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error buscando estudiantes', 'error');
    } finally {
      setLoading(false);
    }
  }, [page, query, planFilter, notify]);

  const loadDocs = useCallback(async () => {
    try {
      const res = await apiFetch<{ documentos: DocumentoRow[] }>('/api/documentos');
      setDocs(res.documentos);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando documentos', 'error');
    }
  }, [notify]);

  const loadVentanas = useCallback(async () => {
    try {
      const res = await apiFetch<{ ventanas: VentanaRow[] }>('/api/secretaria/ventanas');
      setVentanas(res.ventanas);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando ventanas', 'error');
    }
  }, [notify]);

  useEffect(() => {
    loadStats();
    loadDocs();
    loadVentanas();
  }, [loadStats, loadDocs, loadVentanas]);

  useEffect(() => {
    loadEstudiantes();
  }, [loadEstudiantes]);

  const handleEmitirConstancia = useCallback(
    async (estId: number, planCodigo: string, eq: boolean) => {
      try {
        const res = await apiFetch<ConstanciaApiResponse>(
          `/api/secretaria/constancia/${estId}/${encodeURIComponent(planCodigo)}?incluirEquivalencias=${eq}`,
        );
        setConstanciaTarget({ estId, planCodigo });
        setConstancia(res);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'No se pudo emitir la constancia', 'error');
      }
    },
    [notify],
  );

  const handleRevisarDoc = async (docId: number, estado: 'APROBADO' | 'RECHAZADO') => {
    try {
      await apiFetch(`/api/documentos/${docId}/revision`, {
        method: 'PATCH',
        body: JSON.stringify({ estadoValidacion: estado, observacionSecretaria: obsText || null }),
      });
      notify(`Documento marcado como ${estado}.`, 'success');
      setSelectedDoc(null);
      setObsText('');
      await Promise.all([loadDocs(), loadStats()]);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error revisando documento', 'error');
    }
  };

  const handleToggleVentana = async (v: VentanaRow) => {
    try {
      await apiFetch(`/api/secretaria/ventanas/${v.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ activa: !v.activa }),
      });
      notify(`Ventana ${!v.activa ? 'abierta' : 'cerrada'}.`, 'success');
      await loadVentanas();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'No se pudo actualizar la ventana', 'error');
    }
  };

  const handleExcepcion = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/inscripciones/cursada', {
        method: 'POST',
        body: JSON.stringify({
          estudianteId: Number(excEstId),
          catedraId: Number(excCatId),
          esExcepcion: true,
          motivoExcepcion: excMotivo,
        }),
      });
      notify('Inscripción por excepción autorizada y auditada.', 'success');
      setExcOpen(false);
      setExcMotivo('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error autorizando excepción', 'error');
    }
  };

  const maxCarrera = Math.max(
    1,
    ...(stats?.porCarrera.filter((p) => p.vigente === 1).map((p) => p.total_inscriptos) ?? [1]),
  );

  return (
    <div className="space-y-6 animate-fade-up">
      {constancia && (
        <ConstanciaPreview
          data={constancia}
          onClose={() => {
            setConstancia(null);
            setConstanciaTarget(null);
          }}
          onToggleEquivalencias={(eq) => {
            setIncludeEq(eq);
            if (constanciaTarget) {
              handleEmitirConstancia(constanciaTarget.estId, constanciaTarget.planCodigo, eq);
            }
          }}
        />
      )}

      {/* === RESUMEN / ESTADÍSTICAS === */}
      {!constancia && activeSection === 'inicio' && stats && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Estudiantes', value: stats.totales.estudiantes, icon: Users, color: 'text-[#0F2744] dark:text-[#2DD4BF]', bg: 'bg-[#0D9488]/12' },
              { label: 'Inscripciones a carrera', value: stats.totales.inscripcionesCarrera, icon: BarChart3, color: 'text-sky-600 dark:text-sky-400', bg: 'bg-sky-500/12' },
              { label: 'Calificaciones', value: stats.totales.calificaciones, icon: Award, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-500/12' },
              { label: 'PDFs por validar', value: stats.totales.documentosPendientes, icon: FileCheck2, color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-500/12' },
            ].map((k) => (
              <div key={k.label} className="siga-card p-4">
                <div className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${k.bg} ${k.color}`}>
                  <k.icon className="h-4.5 w-4.5" />
                </div>
                <p className="mt-3 font-display text-2xl font-bold">{k.value.toLocaleString('es-AR')}</p>
                <p className="text-xs text-[var(--text-muted)]">{k.label}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Horizontal SVG bar chart by career */}
            <div className="siga-card p-5 lg:col-span-7">
              <h3 className="font-display text-lg font-bold">Matrícula por Tecnicatura</h3>
              <p className="text-xs text-[var(--text-muted)]">5 planes oficiales vigentes en ISET N° 820</p>
              <div className="mt-4 space-y-3.5">
                {stats.porCarrera
                  .filter((p) => p.vigente === 1)
                  .map((p) => {
                    const widthPct = Math.round((p.total_inscriptos / maxCarrera) * 100);
                    return (
                      <div key={p.codigo}>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="font-semibold text-[var(--text)]">{p.nombre_corto}</span>
                          <span className="font-mono font-bold text-[var(--accent)]">
                            {p.total_inscriptos}
                          </span>
                        </div>
                        <div className="h-3 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#0F2744] to-[#0D9488] transition-all duration-700"
                            style={{ width: `${Math.max(4, widthPct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Ventanas quick control */}
            <div className="siga-card p-5 lg:col-span-5">
              <div className="mb-3 flex items-center gap-2">
                <Calendar className="h-4.5 w-4.5 text-[var(--accent)]" />
                <h3 className="font-display text-lg font-bold">Ventanas de Inscripción</h3>
              </div>
              <div className="space-y-2.5">
                {ventanas.slice(0, 5).map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">{v.nombre}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {v.tipo} · {formatDateAR(v.fechaInicio)} – {formatDateAR(v.fechaFin)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleVentana(v)}
                      className="shrink-0 text-[var(--accent)]"
                      title={v.activa ? 'Cerrar ventana' : 'Abrir ventana'}
                    >
                      {v.activa ? (
                        <ToggleRight className="h-7 w-7 text-emerald-500" />
                      ) : (
                        <ToggleLeft className="h-7 w-7 text-slate-400" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* === ESTUDIANTES Y CONSTANCIAS === */}
      {!constancia && activeSection === 'estudiantes' && (
        <div className="siga-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-bold">
                Padrón de Estudiantes ({estTotal.toLocaleString('es-AR')})
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Emití constancias oficiales o autorizá inscripciones por excepción auditadas.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingEstId(null);
                  setEDni('');
                  setEApellido('');
                  setENombre('');
                  setEEmail('');
                  setEPlanCodigo(planes[0]?.codigo ?? '');
                  setECohorte(String(new Date().getFullYear()));
                  setEstModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 dark:bg-[#0D9488]"
              >
                <Plus className="h-3.5 w-3.5" />
                Nuevo estudiante
              </button>
              <button
                type="button"
                onClick={() => setExcOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B45309]"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Inscripción por excepción
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
              <input
                type="search"
                placeholder="Buscar por DNI, apellido o nombre..."
                value={query}
                onChange={(e) => {
                  setPage(1);
                  setQuery(e.target.value);
                }}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 pl-9 pr-3 text-sm"
              />
            </div>
            <select
              value={planFilter}
              onChange={(e) => {
                setPage(1);
                setPlanFilter(e.target.value);
              }}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            >
              <option value="">Todas las carreras</option>
              {planes.map((p) => (
                <option key={p.codigo} value={p.codigo}>{p.nombreCorto}</option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3">DNI</th>
                  <th className="py-2 pr-3">Estudiante</th>
                  <th className="py-2 pr-3">Carrera(s)</th>
                  <th className="py-2 text-right">Constancia Oficial</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center">
                      <RefreshCw className="mx-auto h-5 w-5 animate-spin text-[var(--accent)]" />
                    </td>
                  </tr>
                ) : (
                  estudiantes.map((e) => (
                    <tr key={e.id} className="border-b border-[var(--border)]/60">
                      <td className="py-2.5 pr-3 font-mono text-[var(--text-muted)]">{formatDni(e.dni)}</td>
                      <td className="py-2.5 pr-3 font-semibold">{e.apellido}, {e.nombre}</td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {e.carreras.map((c) => (
                            <span
                              key={c.planCodigo}
                              className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]"
                            >
                              {c.planCodigo} ({c.cohorte})
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {e.carreras.map((c) => (
                            <button
                              key={c.planCodigo}
                              type="button"
                              onClick={() => handleEmitirConstancia(e.id, c.planCodigo, includeEq)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#16375E] dark:bg-[#0D9488]"
                            >
                              <FileText className="h-3 w-3" /> Emitir
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEstId(e.id);
                              setEDni(e.dni);
                              setEApellido(e.apellido);
                              setENombre(e.nombre);
                              setEEmail(e.emailContacto ?? '');
                              setEstModalOpen(true);
                            }}
                            className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                            aria-label="Editar estudiante"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`¿Eliminar al estudiante "${e.apellido}, ${e.nombre}" (DNI ${e.dni})?`)) return;
                              try {
                                await apiFetch(`/api/secretaria/estudiantes/${e.id}`, { method: 'DELETE' });
                                notify('Estudiante eliminado.', 'info');
                                await loadEstudiantes();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Error eliminando estudiante', 'error');
                              }
                            }}
                            title="Dar de baja estudiante (preserva historial académico)"
                            className="rounded-lg border border-amber-500/35 px-2 py-1 text-[10px] font-bold text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                            aria-label="Dar de baja estudiante"
                          >
                            Baja
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {estModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <form
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  setSavingEst(true);
                  try {
                    if (editingEstId) {
                      await apiFetch(`/api/secretaria/estudiantes/${editingEstId}`, {
                        method: 'PUT',
                        body: JSON.stringify({
                          dni: eDni.trim(),
                          apellido: eApellido.trim(),
                          nombre: eNombre.trim(),
                          emailContacto: eEmail.trim() || null,
                        }),
                      });
                      notify('Estudiante actualizado.', 'success');
                    } else {
                      await apiFetch('/api/secretaria/estudiantes', {
                        method: 'POST',
                        body: JSON.stringify({
                          dni: eDni.trim(),
                          apellido: eApellido.trim(),
                          nombre: eNombre.trim(),
                          emailContacto: eEmail.trim() || null,
                          planCodigo: ePlanCodigo || undefined,
                          cohorte: Number(eCohorte) || new Date().getFullYear(),
                        }),
                      });
                      notify('Estudiante dado de alta.', 'success');
                    }
                    setEstModalOpen(false);
                    await loadEstudiantes();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Error guardando estudiante', 'error');
                  } finally {
                    setSavingEst(false);
                  }
                }}
                className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-bold">
                    {editingEstId ? 'Editar Estudiante' : 'Nuevo Estudiante'}
                  </h4>
                  <button type="button" onClick={() => setEstModalOpen(false)}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold">DNI *</label>
                    <input
                      type="text"
                      value={eDni}
                      onChange={(ev) => setEDni(ev.target.value)}
                      required
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold">Correo (opcional)</label>
                    <input
                      type="email"
                      value={eEmail}
                      onChange={(ev) => setEEmail(ev.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                    />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold">Apellido *</label>
                    <input
                      type="text"
                      value={eApellido}
                      onChange={(ev) => setEApellido(ev.target.value)}
                      required
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold">Nombre *</label>
                    <input
                      type="text"
                      value={eNombre}
                      onChange={(ev) => setENombre(ev.target.value)}
                      required
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                    />
                  </div>
                </div>
                {!editingEstId && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold">Carrera inicial</label>
                      <select
                        value={ePlanCodigo}
                        onChange={(ev) => setEPlanCodigo(ev.target.value)}
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                      >
                        <option value="">Sin asignar aún</option>
                        {planes.map((p) => (
                          <option key={p.codigo} value={p.codigo}>
                            {p.nombreCorto}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold">Cohorte</label>
                      <input
                        type="number"
                        value={eCohorte}
                        onChange={(ev) => setECohorte(ev.target.value)}
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEstModalOpen(false)}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingEst}
                    className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                  >
                    Guardar
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 text-xs text-[var(--text-muted)]">
            <span>Página {page} de {totalPages}</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-[var(--border)] p-1.5 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-[var(--border)] p-1.5 disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === COLA DE VALIDACIÓN DE DOCUMENTOS PDF === */}
      {!constancia && activeSection === 'documentos' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="siga-card space-y-3 p-5 lg:col-span-6">
            <h3 className="font-display text-lg font-bold">
              Cola de Documentos PDF ({docs.length})
            </h3>
            <div className="space-y-2.5">
              {docs.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setSelectedDoc(d);
                    setObsText(d.observacion_secretaria ?? '');
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition ${
                    selectedDoc?.id === d.id
                      ? 'border-[#0D9488] bg-[var(--accent-soft)]'
                      : 'border-[var(--border)] bg-[var(--bg-subtle)]/40 hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {d.estudiante_apellido}, {d.estudiante_nombre}
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {DOC_TYPE_LABELS[d.tipo] || d.tipo} · {formatBytes(d.tamano_bytes)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      d.estado_validacion === 'APROBADO'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : d.estado_validacion === 'RECHAZADO'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {d.estado_validacion}
                  </span>
                </button>
              ))}
              {docs.length === 0 && (
                <p className="py-6 text-center text-sm text-[var(--text-muted)]">
                  No hay documentos digitales cargados.
                </p>
              )}
            </div>
          </div>

          <div className="siga-card p-5 lg:col-span-6">
            {selectedDoc ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--accent)]">
                      Visor PDF · {selectedDoc.storage_mode}
                    </p>
                    <h4 className="font-display text-lg font-bold">{selectedDoc.nombre_archivo}</h4>
                    <p className="text-xs text-[var(--text-muted)]">
                      {DOC_TYPE_LABELS[selectedDoc.tipo] || selectedDoc.tipo} · DNI {formatDni(selectedDoc.estudiante_dni ?? '')}
                    </p>
                  </div>
                  <a
                    href={`/api/documentos/${selectedDoc.id}/archivo`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    Abrir
                  </a>
                </div>

                <iframe
                  title={selectedDoc.nombre_archivo}
                  src={`/api/documentos/${selectedDoc.id}/archivo`}
                  className="h-80 w-full rounded-xl border border-[var(--border)] bg-slate-100"
                />

                <div>
                  <label className="mb-1 block text-xs font-semibold">Observación de Secretaría</label>
                  <textarea
                    rows={2}
                    placeholder="Opcional si aprobás; recomendado si solicitás re-escaneo..."
                    value={obsText}
                    onChange={(e) => setObsText(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-xs"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleRevisarDoc(selectedDoc.id, 'APROBADO')}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Aprobar documento
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRevisarDoc(selectedDoc.id, 'RECHAZADO')}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    <XCircle className="h-4 w-4" /> Rechazar / re-enviar
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center text-[var(--text-muted)]">
                <FileText className="h-10 w-10 opacity-40" />
                <p className="mt-2 text-sm font-medium">Seleccioná un PDF de la cola para revisarlo</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Exception modal */}
      {excOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleExcepcion} className="siga-card w-full max-w-md space-y-4 p-6">
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-600">
                Acción Auditada · Secretaría
              </p>
              <h3 className="font-display text-xl font-bold">Inscripción por Excepción</h3>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">ID Estudiante</label>
                <input
                  required
                  type="number"
                  value={excEstId}
                  onChange={(e) => setExcEstId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">ID Cátedra</label>
                <input
                  required
                  type="number"
                  value={excCatId}
                  onChange={(e) => setExcCatId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold">Motivo obligatorio</label>
              <textarea
                required
                rows={3}
                placeholder="Ej. Disposición institucional / articulación de mesa adeudada..."
                value={excMotivo}
                onChange={(e) => setExcMotivo(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setExcOpen(false)}
                className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#D97706] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B45309]"
              >
                Autorizar excepción
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

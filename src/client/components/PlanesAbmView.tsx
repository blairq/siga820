import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  Clock,
  Edit3,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Search,
  Table2,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch, PlanDetalle, PlanResumen } from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  canEdit: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const REGIMENES = ['ANUAL', '1C', '2C', '3C', '4C', '5C', '6C'] as const;
const CAMPOS = [
  { value: 'FG', label: 'FG — Formación General' },
  { value: 'FF', label: 'FF — Formación de Fundamento' },
  { value: 'FE', label: 'FE — Formación Específica' },
  { value: 'PP', label: 'PP — Práctica Profesionalizante' },
] as const;

const CORREL_TIPOS = [
  { value: 'REQUIERE_REGULAR', label: 'Requiere materia Regular (cursar)' },
  { value: 'REQUIERE_APROBADA_CURSAR', label: 'Requiere materia Aprobada (cursar)' },
  { value: 'REQUIERE_APROBADA_FINAL', label: 'Requiere materia Aprobada (final)' },
  { value: 'ANIO_COMPLETO_REGULAR', label: 'Año completo Regular' },
  { value: 'ANIO_COMPLETO_APROBADO', label: 'Año completo Aprobado (cursar)' },
  { value: 'ANIO_COMPLETO_APROBADO_FINAL', label: 'Año completo Aprobado (final)' },
] as const;

export function PlanesAbmView({ canEdit, notify }: Props) {
  const hashRoute = useHashRoute();
  const [vigentes, setVigentes] = useState<PlanResumen[]>([]);
  const [historicos, setHistoricos] = useState<PlanResumen[]>([]);
  const [selectedCodigo, setSelectedCodigo] = useState<string | null>(() => {
    const seg =
      hashRoute.segments[0] === 'planes'
        ? hashRoute.segments[1]
        : hashRoute.segments[1] === 'planes'
          ? hashRoute.segments[2]
          : undefined;
    return seg ? decodeURIComponent(seg) : null;
  });
  const [detalle, setDetalle] = useState<PlanDetalle | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDet, setLoadingDet] = useState(false);
  const [planViewMode, setPlanViewMode] = useState<'organigrama' | 'tabla'>('organigrama');
  const [hoveredMatId, setHoveredMatId] = useState<number | null>(null);
  const [pinnedMatId, setPinnedMatId] = useState<number | null>(null);
  const [orgZoom, setOrgZoom] = useState<number>(1);
  const [detailMat, setDetailMat] = useState<PlanDetalle['materias'][number] | null>(null);
  const [matSearch, setMatSearch] = useState('');

  // Grafo dinámico de correlatividades para exploración interactiva del plan
  const planGraph = useMemo(() => {
    const mats = detalle?.materias ?? [];
    const byId = new Map(mats.map((m) => [m.id, m]));
    const prereqsOf = new Map<number, Set<number>>();
    const unlocksOf = new Map<number, Set<number>>();
    for (const m of mats) {
      prereqsOf.set(m.id, new Set());
      unlocksOf.set(m.id, new Set());
    }
    for (const m of mats) {
      for (const r of m.correlatividades) {
        if (r.requiereMateriaId && byId.has(r.requiereMateriaId)) {
          prereqsOf.get(m.id)!.add(r.requiereMateriaId);
          unlocksOf.get(r.requiereMateriaId)!.add(m.id);
        } else if (r.requiereAnio) {
          for (const prev of mats) {
            if (prev.anio === r.requiereAnio && prev.id !== m.id) {
              prereqsOf.get(m.id)!.add(prev.id);
              unlocksOf.get(prev.id)!.add(m.id);
            }
          }
        }
      }
    }
    return { byId, prereqsOf, unlocksOf };
  }, [detalle]);

  // Modal Plan (Alta / Modificación)
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<number | null>(null);
  const [pCodigo, setPCodigo] = useState('');
  const [pNombre, setPNombre] = useState('');
  const [pNombreCorto, setPNombreCorto] = useState('');
  const [pNormativa, setPNormativa] = useState('');
  const [pAnio, setPAnio] = useState(String(new Date().getFullYear()));
  const [pVigente, setPVigente] = useState(true);
  const [pTotalHC, setPTotalHC] = useState('');
  const [pTotalHR, setPTotalHR] = useState('');
  const [pPareja, setPPareja] = useState(false);
  const [pTripleEje, setPTripleEje] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);

  // Modal Materia (Alta / Modificación)
  const [matModalOpen, setMatModalOpen] = useState(false);
  const [editingMatId, setEditingMatId] = useState<number | null>(null);
  const [mNumero, setMNumero] = useState('1');
  const [mAnio, setMAnio] = useState('1');
  const [mRegimen, setMRegimen] = useState<string>('ANUAL');
  const [mCampo, setMCampo] = useState<string>('FE');
  const [mNombre, setMNombre] = useState('');
  const [mHcSem, setMHcSem] = useState('4');
  const [mHcTot, setMHcTot] = useState('128');
  const [mDocentes, setMDocentes] = useState('1');
  const [savingMat, setSavingMat] = useState(false);

  // Modal Correlatividades
  const [correlMat, setCorrelMat] = useState<PlanDetalle['materias'][number] | null>(null);
  const [cTipo, setCTipo] = useState<string>('REQUIERE_REGULAR');
  const [cReqMatId, setCReqMatId] = useState<string>('');
  const [cReqAnio, setCReqAnio] = useState<string>('1');

  const loadPlanes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ vigentes: PlanResumen[]; historicos: PlanResumen[] }>(
        '/api/planes',
      );
      setVigentes(res.vigentes);
      setHistoricos(res.historicos);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando planes', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const loadDetalle = useCallback(
    async (codigo: string) => {
      setLoadingDet(true);
      try {
        const res = await apiFetch<PlanDetalle>(`/api/planes/${encodeURIComponent(codigo)}`);
        setDetalle(res);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Error cargando detalle del plan', 'error');
        setDetalle(null);
      } finally {
        setLoadingDet(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    loadPlanes();
  }, [loadPlanes]);

  // Sincronizar con hash #/planes/<codigo>
  useEffect(() => {
    if (hashRoute.segments[0] === 'planes') {
      const code = hashRoute.segments[1] ? decodeURIComponent(hashRoute.segments[1]) : null;
      setSelectedCodigo(code);
    }
  }, [hashRoute.segments]);

  useEffect(() => {
    if (selectedCodigo) {
      loadDetalle(selectedCodigo);
    } else {
      setDetalle(null);
    }
  }, [selectedCodigo, loadDetalle]);

  const openPlan = (codigo: string) => {
    setSelectedCodigo(codigo);
    navigateHash(`/planes/${encodeURIComponent(codigo)}`);
  };

  const closePlan = () => {
    setSelectedCodigo(null);
    navigateHash('/planes');
  };

  const openNewPlanModal = () => {
    setEditingPlanId(null);
    setPCodigo('');
    setPNombre('');
    setPNombreCorto('');
    setPNormativa('Res. MECH N° ');
    setPAnio(String(new Date().getFullYear()));
    setPVigente(true);
    setPTotalHC('');
    setPTotalHR('');
    setPPareja(false);
    setPTripleEje(false);
    setPlanModalOpen(true);
  };

  const openEditPlanModal = (p: PlanResumen) => {
    setEditingPlanId(p.id);
    setPCodigo(p.codigo);
    setPNombre(p.nombre);
    setPNombreCorto(p.nombreCorto);
    setPNormativa(p.normativa);
    setPAnio(String(p.anioInicio));
    setPVigente(p.vigente);
    setPTotalHC(p.totalHC !== null ? String(p.totalHC) : '');
    setPTotalHR(p.totalHR !== null ? String(p.totalHR) : '');
    setPPareja(p.tieneParejaPedagogica);
    setPTripleEje(p.tieneTripleEje);
    setPlanModalOpen(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPlan(true);
    try {
      const payload = {
        codigo: pCodigo.trim(),
        nombre: pNombre.trim(),
        nombreCorto: pNombreCorto.trim(),
        normativa: pNormativa.trim(),
        anioInicio: Number(pAnio),
        vigente: pVigente,
        totalHC: pTotalHC ? Number(pTotalHC) : null,
        totalHR: pTotalHR ? Number(pTotalHR) : null,
        tieneParejaPedagogica: pPareja,
        tieneTripleEje: pTripleEje,
      };
      if (editingPlanId) {
        await apiFetch(`/api/admin/planes/${editingPlanId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Plan de estudios actualizado.', 'success');
      } else {
        await apiFetch('/api/admin/planes', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Plan de estudios creado.', 'success');
      }
      setPlanModalOpen(false);
      await loadPlanes();
      if (selectedCodigo) await loadDetalle(pCodigo.trim());
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando plan', 'error');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleDeletePlan = async (p: PlanResumen) => {
    if (!window.confirm(`¿Eliminar el plan "${p.nombre}" (${p.codigo})?`)) return;
    try {
      await apiFetch(`/api/admin/planes/${p.id}`, { method: 'DELETE' });
      notify('Plan eliminado.', 'info');
      if (selectedCodigo === p.codigo) closePlan();
      await loadPlanes();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo eliminar el plan', 'error');
    }
  };

  const openNewMatModal = () => {
    const nextNum = (detalle?.materias.reduce((m, x) => Math.max(m, x.numero), 0) ?? 0) + 1;
    setEditingMatId(null);
    setMNumero(String(nextNum));
    setMAnio('1');
    setMRegimen('ANUAL');
    setMCampo('FE');
    setMNombre('');
    setMHcSem('4');
    setMHcTot('128');
    setMDocentes('1');
    setMatModalOpen(true);
  };

  const openEditMatModal = (m: PlanDetalle['materias'][number]) => {
    setEditingMatId(m.id);
    setMNumero(String(m.numero));
    setMAnio(String(m.anio));
    setMRegimen(m.regimen);
    setMCampo(m.campo);
    setMNombre(m.nombre);
    setMHcSem(String(m.hcSemanales));
    setMHcTot(String(m.hcTotales));
    setMDocentes(String(m.cantidadDocentes));
    setMatModalOpen(true);
  };

  const handleSaveMateria = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detalle) return;
    setSavingMat(true);
    try {
      const payload = {
        numero: Number(mNumero),
        anio: Number(mAnio),
        regimen: mRegimen,
        campo: mCampo,
        nombre: mNombre.trim(),
        hcSemanales: Number(mHcSem),
        hcTotales: Number(mHcTot),
        cantidadDocentes: Number(mDocentes),
      };
      if (editingMatId) {
        await apiFetch(`/api/admin/materias/${editingMatId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Materia actualizada.', 'success');
      } else {
        await apiFetch(`/api/admin/planes/${detalle.id}/materias`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Materia agregada al plan.', 'success');
      }
      setMatModalOpen(false);
      await loadDetalle(detalle.codigo);
      await loadPlanes();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando materia', 'error');
    } finally {
      setSavingMat(false);
    }
  };

  const handleDeleteMateria = async (m: PlanDetalle['materias'][number]) => {
    if (!detalle) return;
    if (!window.confirm(`¿Eliminar la materia "${m.numero}. ${m.nombre}"?`)) return;
    try {
      await apiFetch(`/api/admin/materias/${m.id}`, { method: 'DELETE' });
      notify('Materia eliminada.', 'info');
      await loadDetalle(detalle.codigo);
      await loadPlanes();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo eliminar la materia', 'error');
    }
  };

  const handleAddCorrel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correlMat || !detalle) return;
    const isAnio = cTipo.startsWith('ANIO_COMPLETO');
    try {
      await apiFetch(`/api/admin/materias/${correlMat.id}/correlatividades`, {
        method: 'POST',
        body: JSON.stringify({
          tipo: cTipo,
          requiereMateriaId: isAnio ? null : Number(cReqMatId),
          requiereAnio: isAnio ? Number(cReqAnio) : null,
        }),
      });
      notify('Correlatividad agregada.', 'success');
      await loadDetalle(detalle.codigo);
      const updated = await apiFetch<PlanDetalle>(`/api/planes/${encodeURIComponent(detalle.codigo)}`);
      setDetalle(updated);
      setCorrelMat(updated.materias.find((x) => x.id === correlMat.id) ?? null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error agregando correlatividad', 'error');
    }
  };

  const handleDeleteCorrel = async (correlId: number) => {
    if (!detalle || !correlMat) return;
    try {
      await apiFetch(`/api/admin/correlatividades/${correlId}`, { method: 'DELETE' });
      notify('Correlatividad eliminada.', 'info');
      const updated = await apiFetch<PlanDetalle>(`/api/planes/${encodeURIComponent(detalle.codigo)}`);
      setDetalle(updated);
      setCorrelMat(updated.materias.find((x) => x.id === correlMat.id) ?? null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error eliminando correlatividad', 'error');
    }
  };

  /* ================= VISTA DETALLE DE UN PLAN ================= */
  if (selectedCodigo) {
    return (
      <div className="space-y-6 animate-fade-up">
        <div className="siga-card flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={closePlan}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              <ArrowLeft className="h-4 w-4" /> Volver a Planes
            </button>
            <div>
              <p className="font-mono text-[11px] font-bold uppercase text-[var(--accent)]">
                {detalle?.codigo ?? selectedCodigo} · {detalle?.vigente ? 'VIGENTE' : 'HISTÓRICO'}
              </p>
              <h2 className="font-display text-xl font-bold">
                {detalle?.nombre ?? 'Cargando plan...'}
              </h2>
              {detalle?.normativa && (
                <p className="text-xs text-[var(--text-muted)]">{detalle.normativa}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {detalle && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="search"
                    value={matSearch}
                    onChange={(e) => setMatSearch(e.target.value)}
                    placeholder="Buscar materia..."
                    className="w-40 rounded-xl border border-[var(--border)] bg-[var(--bg)] py-1.5 pl-8 pr-2.5 text-xs"
                  />
                </div>
                <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPlanViewMode('organigrama')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                      planViewMode === 'organigrama'
                        ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" /> Organigrama
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlanViewMode('tabla')}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                      planViewMode === 'tabla'
                        ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <Table2 className="h-3.5 w-3.5" /> Tabla
                  </button>
                </div>
              </>
            )}
            {canEdit && detalle && (
              <>
                <button
                  type="button"
                  onClick={() => openEditPlanModal(detalle)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Editar Plan
                </button>
                <button
                  type="button"
                  onClick={openNewMatModal}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                >
                  <Plus className="h-4 w-4" /> Nueva Materia
                </button>
              </>
            )}
          </div>
        </div>

        {loadingDet || !detalle ? (
          <div className="flex items-center justify-center py-16 text-sm text-[var(--text-muted)]">
            <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
            Cargando unidades curriculares...
          </div>
        ) : planViewMode === 'organigrama' ? (
          <div className="space-y-3">
            {/* Barra de herramientas: Leyenda + Controles de Zoom */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[11px] text-[var(--text-muted)]">
              <div className="flex flex-wrap items-center gap-3 font-semibold">
                <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Requisito previo
                </span>
                <span className="inline-flex items-center gap-1.5 text-[var(--accent)]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#0D9488]" /> Habilita en años sig.
                </span>
                <span className="hidden font-normal sm:inline">
                  · 1 clic fija la materia · Doble clic o botón Editar abre el modal
                </span>
              </div>

              <div className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setOrgZoom((z) => Math.max(0.6, Math.round((z - 0.1) * 10) / 10))}
                  disabled={orgZoom <= 0.6}
                  title="Alejar zoom"
                  className="rounded-lg p-1.5 text-[var(--text)] hover:bg-[var(--surface)] disabled:opacity-40"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setOrgZoom(1)}
                  title="Restablecer zoom a 100%"
                  className="min-w-[46px] rounded-lg px-2 py-1 font-mono text-[11px] font-bold text-[var(--text)] hover:bg-[var(--surface)]"
                >
                  {Math.round(orgZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setOrgZoom((z) => Math.min(1.3, Math.round((z + 0.1) * 10) / 10))}
                  disabled={orgZoom >= 1.3}
                  title="Acercar zoom"
                  className="rounded-lg p-1.5 text-[var(--text)] hover:bg-[var(--surface)] disabled:opacity-40"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Panel sticky de detalle de la materia marcada (siempre visible arriba) */}
            {(() => {
              const pinnedMat = pinnedMatId ? planGraph.byId.get(pinnedMatId) ?? null : null;
              if (!pinnedMat) {
                return (
                  <div className="sticky top-[4.25rem] z-10 flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)]/95 px-4 py-2.5 text-xs text-[var(--text-muted)] shadow-sm backdrop-blur-md">
                    <span>
                      <strong>Explorá el plan:</strong> hacé clic en una materia para dejarla marcada y ver acá sus correlativas y materias que habilita.
                    </span>
                  </div>
                );
              }
              const unlockIds = Array.from(planGraph.unlocksOf.get(pinnedMat.id) ?? []);
              const campoLabel =
                CAMPOS.find((c) => c.value === pinnedMat.campo)?.label ?? pinnedMat.campo;
              return (
                <div className="sticky top-[4.25rem] z-10 rounded-2xl border border-[#0D9488]/45 bg-[var(--surface)]/95 p-4 shadow-md backdrop-blur-md">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
                        UC {String(pinnedMat.numero).padStart(2, '0')} · {pinnedMat.anio}° Año · {pinnedMat.regimen} · {pinnedMat.hcSemanales}h/sem ({pinnedMat.hcTotales}h totales)
                      </span>
                      <h4 className="font-display text-base font-bold text-[var(--text)]">
                        {pinnedMat.nombre}
                      </h4>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {campoLabel}
                        {pinnedMat.parejaPedagogica ? ' · Pareja Pedagógica (2 docentes)' : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailMat(pinnedMat)}
                        className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
                      >
                        Ficha completa
                      </button>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setCorrelMat(pinnedMat);
                              const prevMat = detalle.materias.find((x) => x.id !== pinnedMat.id);
                              setCReqMatId(prevMat ? String(prevMat.id) : '');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
                          >
                            <GitBranch className="h-3 w-3 text-[var(--accent)]" /> Correlativas
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditMatModal(pinnedMat)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-2.5 py-1 text-[11px] font-bold text-white dark:bg-[#0D9488]"
                          >
                            <Edit3 className="h-3 w-3" /> Editar
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setPinnedMatId(null)}
                        className="rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                      >
                        Limpiar
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs">
                      <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                        ← Correlativas que requiere ({pinnedMat.correlatividades.length})
                      </p>
                      {pinnedMat.correlatividades.length === 0 ? (
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                          Sin requisitos previos (acceso directo).
                        </p>
                      ) : (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {pinnedMat.correlatividades.map((r, i) => {
                            const target = r.requiereMateriaId
                              ? planGraph.byId.get(r.requiereMateriaId)
                              : undefined;
                            return target ? (
                              <button
                                key={r.id ?? i}
                                type="button"
                                onClick={() => setPinnedMatId(target.id)}
                                className="rounded-lg border border-amber-500/35 bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text)] hover:border-amber-500"
                              >
                                UC {target.numero} · {target.nombre}
                              </button>
                            ) : (
                              <span
                                key={r.id ?? i}
                                className="rounded-lg bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)]"
                              >
                                {r.requiereAnio ? `${r.requiereAnio}° Año completo` : r.tipo}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-[#0D9488]/30 bg-[var(--accent-soft)]/40 p-2.5 text-xs">
                      <p className="text-[11px] font-bold text-[var(--accent)]">
                        → Materias que habilita ({unlockIds.length})
                      </p>
                      {unlockIds.length === 0 ? (
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                          Sin materias dependientes posteriores.
                        </p>
                      ) : (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {unlockIds.map((uid) => {
                            const u = planGraph.byId.get(uid);
                            if (!u) return null;
                            return (
                              <button
                                key={uid}
                                type="button"
                                onClick={() => setPinnedMatId(u.id)}
                                className="rounded-lg border border-[#0D9488]/35 bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text)] hover:border-[#0D9488]"
                              >
                                UC {u.numero} ({u.anio}°) · {u.nombre}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-1 transition-all" style={{ zoom: orgZoom }}>
              {[1, 2, 3].map((anio, idx) => {
                const q = matSearch.trim().toLowerCase();
                const mats = detalle.materias.filter((m) => {
                  if (m.anio !== anio) return false;
                  if (!q) return true;
                  return (
                    m.nombre.toLowerCase().includes(q) ||
                    String(m.numero).includes(q) ||
                    m.campo.toLowerCase().includes(q) ||
                    m.regimen.toLowerCase().includes(q)
                  );
                });
                const activeFocusId = pinnedMatId ?? hoveredMatId ?? detailMat?.id ?? null;
                const activePrereqs = activeFocusId ? planGraph.prereqsOf.get(activeFocusId) : undefined;
                const activeUnlocks = activeFocusId ? planGraph.unlocksOf.get(activeFocusId) : undefined;

                return (
                  <div key={anio}>
                    {idx > 0 && (
                      <div className="flex flex-col items-center py-1.5 text-[var(--border-strong)]">
                        <div className="h-4 w-0.5 bg-[var(--border-strong)]" />
                        <ChevronDown className="-mt-1.5 h-4 w-4 text-[var(--accent)]" />
                      </div>
                    )}
                    <div className="siga-card p-4">
                      <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--border)]/70 pb-2">
                        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
                          {anio}° Año · Estrato Curricular {anio}
                        </span>
                        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                          {mats.length} {mats.length === 1 ? 'unidad curricular' : 'unidades curriculares'}
                        </span>
                      </div>

                      {mats.length === 0 ? (
                        <p className="py-4 text-center text-xs text-[var(--text-muted)]">
                          Sin materias en {anio}° año{q ? ' para ese filtro' : ''}.
                        </p>
                      ) : (
                        <div className="flex flex-wrap justify-center gap-3">
                          {mats.map((m) => {
                            const isPinned = pinnedMatId === m.id;
                            const isFocused = activeFocusId === m.id;
                            const isPrereq = Boolean(activePrereqs?.has(m.id));
                            const isUnlocked = Boolean(activeUnlocks?.has(m.id));
                            const isDimmed =
                              activeFocusId !== null && !isFocused && !isPrereq && !isUnlocked;

                            const reqCount = planGraph.prereqsOf.get(m.id)?.size ?? 0;
                            const unlockCount = planGraph.unlocksOf.get(m.id)?.size ?? 0;

                            let cardTone =
                              'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)]';
                            if (isFocused) {
                              cardTone =
                                'border-[#0F2744] bg-[var(--surface)] ring-2 ring-[#0F2744] dark:border-[#0D9488] dark:ring-[#0D9488] shadow-md -translate-y-0.5';
                            } else if (isPrereq) {
                              cardTone =
                                'border-amber-500 bg-amber-500/10 ring-2 ring-amber-500/50 shadow-sm -translate-y-0.5';
                            } else if (isUnlocked) {
                              cardTone =
                                'border-[#0D9488] bg-[var(--accent-soft)] ring-2 ring-[#0D9488]/50 shadow-sm -translate-y-0.5';
                            }

                            return (
                              <div
                                key={m.id}
                                role="button"
                                tabIndex={0}
                                onMouseEnter={() => {
                                  if (!pinnedMatId) setHoveredMatId(m.id);
                                }}
                                onMouseLeave={() => setHoveredMatId(null)}
                                onClick={() =>
                                  setPinnedMatId((prev) => (prev === m.id ? null : m.id))
                                }
                                onDoubleClick={() => {
                                  if (canEdit) openEditMatModal(m);
                                  else setDetailMat(m);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setPinnedMatId((prev) => (prev === m.id ? null : m.id));
                                  }
                                }}
                                className={`flex min-w-[220px] max-w-[275px] flex-1 cursor-pointer select-none flex-col justify-between rounded-xl border p-3.5 text-left transition duration-200 ${cardTone} ${
                                  isDimmed ? 'opacity-45' : 'opacity-100'
                                }`}
                              >
                                <div>
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="font-mono text-[11px] font-bold text-[var(--accent)]">
                                      UC {String(m.numero).padStart(2, '0')} · {m.regimen}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-muted)]">
                                        {m.campo}
                                      </span>
                                      {canEdit ? (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            openEditMatModal(m);
                                          }}
                                          title="Editar materia (o doble clic en la tarjeta)"
                                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                        >
                                          <Edit3 className="h-3 w-3" /> Editar
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setDetailMat(m);
                                          }}
                                          title="Ver ficha completa"
                                          className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                        >
                                          Ficha
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {(isPinned || isPrereq || isUnlocked) && (
                                    <span
                                      className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                        isPinned
                                          ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                                          : isPrereq
                                            ? 'bg-amber-500 text-white'
                                            : 'bg-[#0D9488] text-white'
                                      }`}
                                    >
                                      {isPinned
                                        ? '★ Seleccionada'
                                        : isPrereq
                                          ? '← Requisito previo'
                                          : '→ Se habilita'}
                                    </span>
                                  )}

                                  <h4 className="mt-1.5 font-display text-sm font-bold leading-snug text-[var(--text)]">
                                    {m.nombre}
                                  </h4>
                                </div>

                                <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border)]/60 pt-2 text-[11px] text-[var(--text-muted)]">
                                  <span className="inline-flex items-center gap-1 font-mono">
                                    <Clock className="h-3 w-3" /> {m.hcSemanales}h/s · {m.hcTotales}h
                                  </span>
                                  <div className="flex items-center gap-1">
                                    {m.parejaPedagogica && (
                                      <span className="inline-flex items-center gap-0.5 rounded bg-violet-500/15 px-1.5 py-0.5 font-semibold text-violet-700 dark:text-violet-300">
                                        <Users className="h-2.5 w-2.5" /> 2
                                      </span>
                                    )}
                                    {reqCount > 0 && (
                                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono font-semibold text-amber-800 dark:text-amber-300">
                                        ←{reqCount}
                                      </span>
                                    )}
                                    {unlockCount > 0 && (
                                      <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono font-semibold text-[var(--accent)]">
                                        →{unlockCount}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          [1, 2, 3].map((anio) => {
            const mats = detalle.materias.filter((m) => m.anio === anio);
            return (
              <div key={anio} className="siga-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
                  <h3 className="font-display text-sm font-bold">
                    {anio}° Año ({mats.length} materias)
                  </h3>
                </div>
                {mats.length === 0 ? (
                  <p className="p-5 text-xs text-[var(--text-muted)]">
                    Sin materias cargadas en {anio}° año.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-[11px] uppercase text-[var(--text-muted)]">
                          <th className="px-4 py-2.5">N°</th>
                          <th className="px-4 py-2.5">Unidad Curricular</th>
                          <th className="px-4 py-2.5">Régimen</th>
                          <th className="px-4 py-2.5">Campo</th>
                          <th className="px-4 py-2.5">Carga</th>
                          <th className="px-4 py-2.5">Correlativas</th>
                          {canEdit && <th className="px-4 py-2.5 text-right">Acciones</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {mats.map((m) => (
                          <tr key={m.id} className="hover:bg-[var(--bg-subtle)]/40">
                            <td className="px-4 py-2.5 font-mono font-bold">{m.numero}</td>
                            <td className="px-4 py-2.5 font-semibold">
                              {m.nombre}
                              {m.parejaPedagogica && (
                                <span className="ml-2 rounded bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-bold text-violet-700 dark:text-violet-300">
                                  Pareja Pedagógica
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 font-mono">{m.regimen}</td>
                            <td className="px-4 py-2.5 font-mono">{m.campo}</td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--text-muted)]">
                              {m.hcSemanales}h/sem · {m.hcTotales}h
                            </td>
                            <td className="px-4 py-2.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setCorrelMat(m);
                                  const prevMat = detalle.materias.find((x) => x.id !== m.id);
                                  setCReqMatId(prevMat ? String(prevMat.id) : '');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] font-semibold hover:border-[var(--accent)]"
                              >
                                <GitBranch className="h-3 w-3 text-[var(--accent)]" />
                                {m.correlatividades.length} regla(s)
                              </button>
                            </td>
                            {canEdit && (
                              <td className="px-4 py-2.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditMatModal(m)}
                                    className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                                    aria-label="Editar materia"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMateria(m)}
                                    className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                                    aria-label="Eliminar materia"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Modal Detalle de Materia (Portal directo a document.body) */}
        {detailMat &&
          detalle &&
          createPortal(
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
              onClick={() => setDetailMat(null)}
            >
              <div
                className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                {(() => {
                  const reqIds = Array.from(planGraph.prereqsOf.get(detailMat.id) ?? []);
                  const unlockIds = Array.from(planGraph.unlocksOf.get(detailMat.id) ?? []);
                  const campoLabel =
                    CAMPOS.find((c) => c.value === detailMat.campo)?.label ?? detailMat.campo;
                  return (
                    <>
                      <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] p-5">
                        <div>
                          <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
                            UC {String(detailMat.numero).padStart(2, '0')} · {detailMat.anio}° Año · {detailMat.regimen}
                          </span>
                          <h3 className="mt-1 font-display text-xl font-bold text-[var(--text)]">
                            {detailMat.nombre}
                          </h3>
                          <p className="mt-1 text-xs text-[var(--text-muted)]">{campoLabel}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDetailMat(null)}
                          className="rounded-lg p-1 hover:bg-[var(--bg-subtle)]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="space-y-4 p-5 text-xs">
                        <div className="grid grid-cols-3 gap-2.5">
                          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3">
                            <p className="text-[11px] text-[var(--text-muted)]">Carga semanal</p>
                            <p className="mt-0.5 font-mono text-sm font-bold">{detailMat.hcSemanales} hs</p>
                          </div>
                          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3">
                            <p className="text-[11px] text-[var(--text-muted)]">Carga total</p>
                            <p className="mt-0.5 font-mono text-sm font-bold">{detailMat.hcTotales} hs</p>
                          </div>
                          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3">
                            <p className="text-[11px] text-[var(--text-muted)]">Docentes</p>
                            <p className="mt-0.5 font-mono text-sm font-bold">
                              {detailMat.cantidadDocentes}
                              {detailMat.parejaPedagogica ? ' (Pareja)' : ''}
                            </p>
                          </div>
                        </div>

                        {/* Correlativas requeridas */}
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
                          <p className="font-semibold text-amber-800 dark:text-amber-300">
                            Correlativas que requiere ({detailMat.correlatividades.length} regla/s)
                          </p>
                          {detailMat.correlatividades.length === 0 ? (
                            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                              Sin correlativas previas (acceso directo).
                            </p>
                          ) : (
                            <div className="mt-2 space-y-1.5">
                              {detailMat.correlatividades.map((r, i) => {
                                const targetMat = r.requiereMateriaId
                                  ? planGraph.byId.get(r.requiereMateriaId)
                                  : undefined;
                                const tipoLabel =
                                  CORREL_TIPOS.find((t) => t.value === r.tipo)?.label ?? r.tipo;
                                return (
                                  <div
                                    key={r.id ?? i}
                                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
                                  >
                                    <div>
                                      <p className="font-semibold text-[var(--text)]">
                                        {targetMat
                                          ? `UC ${targetMat.numero} · ${targetMat.nombre}`
                                          : r.requiereAnio
                                            ? `${r.requiereAnio}° Año completo`
                                            : 'Regla normativa'}
                                      </p>
                                      <p className="text-[11px] text-[var(--text-muted)]">{tipoLabel}</p>
                                    </div>
                                    {targetMat && (
                                      <button
                                        type="button"
                                        onClick={() => setDetailMat(targetMat)}
                                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--bg-subtle)] px-2 py-1 text-[11px] font-semibold text-[var(--accent)] hover:opacity-80"
                                      >
                                        Ver <ArrowRight className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Materias que habilita */}
                        <div className="rounded-xl border border-[#0D9488]/30 bg-[var(--accent-soft)]/40 p-3.5">
                          <p className="font-semibold text-[var(--accent)]">
                            Materias que habilita ({unlockIds.length})
                          </p>
                          {unlockIds.length === 0 ? (
                            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                              Materia de cierre o sin dependientes posteriores directos.
                            </p>
                          ) : (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {unlockIds.map((uid) => {
                                const u = planGraph.byId.get(uid);
                                if (!u) return null;
                                return (
                                  <button
                                    key={uid}
                                    type="button"
                                    onClick={() => setDetailMat(u)}
                                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-left text-[11px] font-semibold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                  >
                                    UC {u.numero} ({u.anio}°) · {u.nombre}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {reqIds.length > 0 && (
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Consejo: tocá cualquier materia vinculada arriba para navegar por toda la cadena del plan sin cerrar la ficha.
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-5 py-3.5">
                        {canEdit ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const target = detailMat;
                                setDetailMat(null);
                                setCorrelMat(target);
                                const prevMat = detalle.materias.find((x) => x.id !== target.id);
                                setCReqMatId(prevMat ? String(prevMat.id) : '');
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                            >
                              <GitBranch className="h-3.5 w-3.5 text-[var(--accent)]" /> Correlativas
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const target = detailMat;
                                setDetailMat(null);
                                openEditMatModal(target);
                              }}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white dark:bg-[#0D9488]"
                            >
                              <Edit3 className="h-3.5 w-3.5" /> Editar
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const target = detailMat;
                                setDetailMat(null);
                                await handleDeleteMateria(target);
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-rose-500/35 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Eliminar
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[var(--text-muted)]">Modo consulta</span>
                        )}
                        <button
                          type="button"
                          onClick={() => setDetailMat(null)}
                          className="rounded-xl border border-[var(--border)] px-4 py-1.5 text-xs font-semibold"
                        >
                          Cerrar
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>,
            document.body,
          )}

        {/* Modal Materia */}
        {matModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
            <form
              onSubmit={handleSaveMateria}
              className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold">
                  {editingMatId ? 'Editar Materia' : 'Nueva Materia'}
                </h3>
                <button type="button" onClick={() => setMatModalOpen(false)}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Número *</label>
                  <input
                    type="number"
                    value={mNumero}
                    onChange={(e) => setMNumero(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Año *</label>
                  <select
                    value={mAnio}
                    onChange={(e) => setMAnio(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    <option value="1">1° Año</option>
                    <option value="2">2° Año</option>
                    <option value="3">3° Año</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Régimen *</label>
                  <select
                    value={mRegimen}
                    onChange={(e) => setMRegimen(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    {REGIMENES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Nombre de la materia *</label>
                <input
                  type="text"
                  value={mNombre}
                  onChange={(e) => setMNombre(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Campo</label>
                  <select
                    value={mCampo}
                    onChange={(e) => setMCampo(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    {CAMPOS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Docentes (2 = Pareja Pedagógica)</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={mDocentes}
                    onChange={(e) => setMDocentes(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">HC Semanales</label>
                  <input
                    type="number"
                    value={mHcSem}
                    onChange={(e) => setMHcSem(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">HC Totales</label>
                  <input
                    type="number"
                    value={mHcTot}
                    onChange={(e) => setMHcTot(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMatModalOpen(false)}
                  className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingMat}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                >
                  <Save className="h-3.5 w-3.5" /> Guardar
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Modal Correlatividades */}
        {correlMat && detalle && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-mono text-[11px] uppercase text-[var(--accent)]">Correlatividades</p>
                  <h3 className="font-display text-base font-bold">
                    {correlMat.numero}. {correlMat.nombre}
                  </h3>
                </div>
                <button type="button" onClick={() => setCorrelMat(null)}>
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2">
                {correlMat.correlatividades.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">Sin correlatividades cargadas.</p>
                ) : (
                  correlMat.correlatividades.map((cr) => {
                    const reqM = detalle.materias.find((x) => x.id === cr.requiereMateriaId);
                    return (
                      <div
                        key={cr.id}
                        className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-mono text-[11px] font-bold text-[var(--accent)]">
                            {cr.tipo}
                          </span>
                          <p className="text-xs font-semibold">
                            {cr.requiereAnio
                              ? `Todo ${cr.requiereAnio}° año completo`
                              : reqM
                                ? `UC ${reqM.numero} — ${reqM.nombre}`
                                : `Materia #${cr.requiereMateriaNumero}`}
                          </p>
                        </div>
                        {canEdit && cr.id && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCorrel(cr.id!)}
                            className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {canEdit && (
                <form onSubmit={handleAddCorrel} className="space-y-3 border-t border-[var(--border)] pt-4">
                  <p className="text-xs font-bold">Agregar regla de correlatividad</p>
                  <select
                    value={cTipo}
                    onChange={(e) => setCTipo(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    {CORREL_TIPOS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {cTipo.startsWith('ANIO_COMPLETO') ? (
                    <select
                      value={cReqAnio}
                      onChange={(e) => setCReqAnio(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                    >
                      <option value="1">1° Año completo</option>
                      <option value="2">2° Año completo</option>
                    </select>
                  ) : (
                    <SearchableSelect
                      value={cReqMatId}
                      onChange={(val) => setCReqMatId(val)}
                      placeholder="Seleccionar materia correlativa..."
                      searchPlaceholder="Buscar por UC, año o nombre..."
                      options={detalle.materias
                        .filter((x) => x.id !== correlMat.id)
                        .map((x) => ({
                          value: String(x.id),
                          label: `UC ${x.numero} — ${x.nombre}`,
                          badge: `${x.anio}° Año`,
                          keywords: `uc ${x.numero} ${x.anio} ${x.nombre}`,
                        }))}
                    />
                  )}
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Agregar regla
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* Reusar Modal Plan si se edita desde detalle */}
        {planModalOpen && (
          <PlanFormModal
            editingPlanId={editingPlanId}
            pCodigo={pCodigo}
            setPCodigo={setPCodigo}
            pNombre={pNombre}
            setPNombre={setPNombre}
            pNombreCorto={pNombreCorto}
            setPNombreCorto={setPNombreCorto}
            pNormativa={pNormativa}
            setPNormativa={setPNormativa}
            pAnio={pAnio}
            setPAnio={setPAnio}
            pVigente={pVigente}
            setPVigente={setPVigente}
            pTotalHC={pTotalHC}
            setPTotalHC={setPTotalHC}
            pTotalHR={pTotalHR}
            setPTotalHR={setPTotalHR}
            pPareja={pPareja}
            setPPareja={setPPareja}
            pTripleEje={pTripleEje}
            setPTripleEje={setPTripleEje}
            saving={savingPlan}
            onClose={() => setPlanModalOpen(false)}
            onSubmit={handleSavePlan}
          />
        )}
      </div>
    );
  }

  /* ================= VISTA LISTADO DE PLANES ================= */
  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-xl font-bold">
            Planes de Estudio DCI ({vigentes.length} Vigentes · {historicos.length} Históricos)
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            Hacé clic en cualquier plan para ver y administrar sus materias y correlatividades.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadPlanes}
            className="rounded-xl border border-[var(--border)] p-2 hover:bg-[var(--bg-subtle)]"
            aria-label="Actualizar"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={openNewPlanModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
            >
              <Plus className="h-4 w-4" /> Nuevo Plan DCI
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {vigentes.map((p) => (
          <div
            key={p.codigo}
            className="siga-card group flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-[var(--accent)]"
          >
            <button
              type="button"
              onClick={() => openPlan(p.codigo)}
              className="flex-1 text-left"
            >
              <div className="relative h-36 bg-[#0F2744]">
                {p.imagenPortada && (
                  <img src={p.imagenPortada} alt={p.nombre} className="h-full w-full object-cover" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#08121E]/85 via-transparent to-transparent" />
                <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#0F2744]">
                  {p.codigo}
                </span>
                <span className="absolute bottom-2.5 right-3 rounded-lg bg-[#0D9488] px-2.5 py-1 text-[11px] font-bold text-white shadow">
                  Abrir materias →
                </span>
              </div>
              <div className="p-4">
                <h4 className="font-display text-base font-bold leading-snug group-hover:text-[var(--accent)]">
                  {p.nombre}
                </h4>
                <p className="mt-1 text-xs text-[var(--text-muted)]">{p.normativa}</p>
                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  <span className="rounded bg-[var(--brand-soft)] px-2 py-0.5">{p.totalUC} UC</span>
                  {p.totalHC && (
                    <span className="rounded bg-[var(--brand-soft)] px-2 py-0.5">
                      {p.totalHC} HC / {p.totalHR ?? '—'} HR
                    </span>
                  )}
                  {p.tieneParejaPedagogica && (
                    <span className="rounded bg-violet-500/15 px-2 py-0.5 text-violet-700 dark:text-violet-300">
                      Pareja pedagógica
                    </span>
                  )}
                  {p.tieneTripleEje && (
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-800 dark:text-amber-300">
                      Triple eje
                    </span>
                  )}
                </div>
              </div>
            </button>
            {canEdit && (
              <div className="flex items-center justify-end gap-1.5 border-t border-[var(--border)] bg-[var(--bg-subtle)]/40 px-4 py-2">
                <button
                  type="button"
                  onClick={() => openEditPlanModal(p)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-semibold hover:bg-[var(--surface)]"
                >
                  <Edit3 className="h-3 w-3" /> Editar
                </button>
                <button
                  type="button"
                  onClick={() => handleDeletePlan(p)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3 w-3" /> Baja
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Planes Históricos clickeables */}
      <div className="siga-card p-5">
        <h4 className="flex items-center gap-2 font-display text-base font-bold">
          <Archive className="h-4 w-4 text-[var(--text-muted)]" />
          Planes Históricos (Modo Archivo)
        </h4>
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {historicos.map((h) => (
            <div
              key={h.codigo}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 px-3.5 py-2.5 text-xs"
            >
              <button
                type="button"
                onClick={() => openPlan(h.codigo)}
                className="min-w-0 flex-1 text-left hover:text-[var(--accent)]"
              >
                <p className="truncate font-semibold">{h.nombre}</p>
                <p className="font-mono text-[11px] text-[var(--text-muted)]">
                  {h.codigo} · {h.totalUC} UC
                </p>
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openPlan(h.codigo)}
                  className="rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] font-semibold hover:bg-[var(--surface)]"
                >
                  <BookOpen className="inline h-3 w-3" /> Ver
                </button>
                {canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditPlanModal(h)}
                      className="rounded-lg border border-[var(--border)] p-1 hover:bg-[var(--surface)]"
                      aria-label="Editar plan"
                    >
                      <Edit3 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePlan(h)}
                      className="rounded-lg border border-rose-500/30 p-1 text-rose-600 hover:bg-rose-500/10"
                      aria-label="Eliminar plan"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {planModalOpen && (
        <PlanFormModal
          editingPlanId={editingPlanId}
          pCodigo={pCodigo}
          setPCodigo={setPCodigo}
          pNombre={pNombre}
          setPNombre={setPNombre}
          pNombreCorto={pNombreCorto}
          setPNombreCorto={setPNombreCorto}
          pNormativa={pNormativa}
          setPNormativa={setPNormativa}
          pAnio={pAnio}
          setPAnio={setPAnio}
          pVigente={pVigente}
          setPVigente={setPVigente}
          pTotalHC={pTotalHC}
          setPTotalHC={setPTotalHC}
          pTotalHR={pTotalHR}
          setPTotalHR={setPTotalHR}
          pPareja={pPareja}
          setPPareja={setPPareja}
          pTripleEje={pTripleEje}
          setPTripleEje={setPTripleEje}
          saving={savingPlan}
          onClose={() => setPlanModalOpen(false)}
          onSubmit={handleSavePlan}
        />
      )}
    </div>
  );
}

function PlanFormModal(props: {
  editingPlanId: number | null;
  pCodigo: string;
  setPCodigo: (v: string) => void;
  pNombre: string;
  setPNombre: (v: string) => void;
  pNombreCorto: string;
  setPNombreCorto: (v: string) => void;
  pNormativa: string;
  setPNormativa: (v: string) => void;
  pAnio: string;
  setPAnio: (v: string) => void;
  pVigente: boolean;
  setPVigente: (v: boolean) => void;
  pTotalHC: string;
  setPTotalHC: (v: string) => void;
  pTotalHR: string;
  setPTotalHR: (v: string) => void;
  pPareja: boolean;
  setPPareja: (v: boolean) => void;
  pTripleEje: boolean;
  setPTripleEje: (v: boolean) => void;
  saving: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={props.onSubmit}
        className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold">
            {props.editingPlanId ? 'Editar Plan de Estudio' : 'Nuevo Plan de Estudio DCI'}
          </h3>
          <button type="button" onClick={props.onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Código único *</label>
            <input
              type="text"
              value={props.pCodigo}
              onChange={(e) => props.setPCodigo(e.target.value)}
              placeholder="Ej. DesarrolloSoftware2027"
              required
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Nombre corto *</label>
            <input
              type="text"
              value={props.pNombreCorto}
              onChange={(e) => props.setPNombreCorto(e.target.value)}
              placeholder="Ej. Desarrollo de Software"
              required
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold">Nombre oficial *</label>
          <input
            type="text"
            value={props.pNombre}
            onChange={(e) => props.setPNombre(e.target.value)}
            placeholder="Tecnicatura Superior en..."
            required
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold">Normativa *</label>
            <input
              type="text"
              value={props.pNormativa}
              onChange={(e) => props.setPNormativa(e.target.value)}
              required
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Año inicio *</label>
            <input
              type="number"
              value={props.pAnio}
              onChange={(e) => props.setPAnio(e.target.value)}
              required
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Total Horas Cátedra</label>
            <input
              type="number"
              value={props.pTotalHC}
              onChange={(e) => props.setPTotalHC(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Total Horas Reloj</label>
            <input
              type="number"
              value={props.pTotalHR}
              onChange={(e) => props.setPTotalHR(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-4 text-xs font-semibold">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={props.pVigente} onChange={(e) => props.setPVigente(e.target.checked)} />
            Vigente
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={props.pPareja} onChange={(e) => props.setPPareja(e.target.checked)} />
            Pareja pedagógica
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={props.pTripleEje} onChange={(e) => props.setPTripleEje(e.target.checked)} />
            Triple eje
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={props.onClose}
            className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={props.saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
          >
            <Save className="h-3.5 w-3.5" /> Guardar plan
          </button>
        </div>
      </form>
    </div>
  );
}

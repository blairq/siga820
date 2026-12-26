import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BookOpen,
  Edit3,
  GitBranch,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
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
  const [selectedCodigo, setSelectedCodigo] = useState<string | null>(() =>
    hashRoute.segments[1] === 'planes' && hashRoute.segments[2]
      ? decodeURIComponent(hashRoute.segments[2])
      : null,
  );
  const [detalle, setDetalle] = useState<PlanDetalle | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDet, setLoadingDet] = useState(false);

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

  // Sincronizar con hash #/admin/planes/<codigo>
  useEffect(() => {
    if (hashRoute.segments[1] === 'planes') {
      const code = hashRoute.segments[2] ? decodeURIComponent(hashRoute.segments[2]) : null;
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
    const roleSlug = hashRoute.segments[0] || 'admin';
    setSelectedCodigo(codigo);
    navigateHash(`/${roleSlug}/planes/${encodeURIComponent(codigo)}`);
  };

  const closePlan = () => {
    const roleSlug = hashRoute.segments[0] || 'admin';
    setSelectedCodigo(null);
    navigateHash(`/${roleSlug}/planes`);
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

          {canEdit && detalle && (
            <div className="flex flex-wrap items-center gap-2">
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
            </div>
          )}
        </div>

        {loadingDet || !detalle ? (
          <div className="flex items-center justify-center py-16 text-sm text-[var(--text-muted)]">
            <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
            Cargando unidades curriculares...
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

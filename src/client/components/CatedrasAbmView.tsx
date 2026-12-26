import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Edit3,
  Layers,
  List,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch, formatAula, PlanDetalle, PlanResumen } from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';
import { HorarioBloqueInput, HorarioCalendarPicker } from './HorarioCalendarPicker';
import { CalendarioCatedrasCapasView } from './CalendarioCatedrasCapasView';
import { SearchableSelect } from './SearchableSelect';

interface CatedraAdminRow {
  id: number;
  planId: number;
  planCodigo: string;
  planNombre: string;
  materiaId: number;
  materiaNumero: number;
  materiaNombre: string;
  cicloLectivo: number;
  cuatrimestre: string;
  comision: string;
  horario: string | null;
  aula: string | null;
  classroomCode: string | null;
  activa: boolean;
  docentes: Array<{ id: number; nombreCompleto: string; rolEnCatedra: string }>;
}

interface DocenteOption {
  id: number;
  nombreCompleto: string;
  email: string;
}

interface Props {
  canEdit: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function CatedrasAbmView({ canEdit, notify }: Props) {
  const hashRoute = useHashRoute();
  const [subTab, setSubTabState] = useState<'listado' | 'calendario'>(() =>
    hashRoute.segments[2] === 'calendario' ? 'calendario' : 'listado',
  );
  const [catedras, setCatedras] = useState<CatedraAdminRow[]>([]);
  const [planes, setPlanes] = useState<PlanResumen[]>([]);
  const [docentes, setDocentes] = useState<DocenteOption[]>([]);
  const [planDetalle, setPlanDetalle] = useState<PlanDetalle | null>(null);
  const [loading, setLoading] = useState(true);

  const setSubTab = (next: 'listado' | 'calendario') => {
    setSubTabState(next);
    const roleSlug = hashRoute.segments[0] || 'admin';
    navigateHash(`/${roleSlug}/catedras/${next}`);
  };

  useEffect(() => {
    if (hashRoute.segments[1] === 'catedras') {
      if (hashRoute.segments[2] === 'calendario' || hashRoute.segments[2] === 'listado') {
        setSubTabState(hashRoute.segments[2]);
      }
    }
  }, [hashRoute.segments]);

  // Form Alta / Edición
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [planCodigo, setPlanCodigo] = useState('');
  const [materiaId, setMateriaId] = useState('');
  const [cicloLectivo, setCicloLectivo] = useState(String(new Date().getFullYear()));
  const [cuatrimestre, setCuatrimestre] = useState('ANUAL');
  const [comision, setComision] = useState('A');
  const [bloquesHorario, setBloquesHorario] = useState<HorarioBloqueInput[]>([]);
  const [comentarios, setComentarios] = useState('');
  const [aula, setAula] = useState('');
  const [classroomCode, setClassroomCode] = useState('');
  const [saving, setSaving] = useState(false);

  // Asignar docente modal
  const [assignCat, setAssignCat] = useState<CatedraAdminRow | null>(null);
  const [selDocId, setSelDocId] = useState('');
  const [selRol, setSelRol] = useState<'TITULAR' | 'PAREJA_PEDAGOGICA' | 'SUPLENTE' | 'AYUDANTE'>('TITULAR');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, pRes, dRes] = await Promise.all([
        apiFetch<{ catedras: CatedraAdminRow[] }>('/api/admin/catedras'),
        apiFetch<{ vigentes: PlanResumen[]; planes: PlanResumen[] }>('/api/planes'),
        apiFetch<{ docentes: DocenteOption[] }>('/api/admin/docentes'),
      ]);
      setCatedras(cRes.catedras);
      const list = pRes.vigentes.length > 0 ? pRes.vigentes : pRes.planes;
      setPlanes(list);
      setDocentes(dRes.docentes);
      if (list.length > 0 && !planCodigo) setPlanCodigo(list[0].codigo);
      if (dRes.docentes.length > 0 && !selDocId) setSelDocId(String(dRes.docentes[0].id));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando cátedras', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, planCodigo, selDocId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!planCodigo) return;
    apiFetch<PlanDetalle>(`/api/planes/${encodeURIComponent(planCodigo)}`)
      .then((det) => {
        setPlanDetalle(det);
        if (det.materias.length > 0) setMateriaId(String(det.materias[0].id));
      })
      .catch(() => setPlanDetalle(null));
  }, [planCodigo]);

  const openNew = () => {
    setEditingId(null);
    setCicloLectivo(String(new Date().getFullYear()));
    setCuatrimestre('ANUAL');
    setComision('A');
    setBloquesHorario([{ diaSemana: 1, horaInicio: '18:30', horaFin: '21:30', aula: '' }]);
    setComentarios('');
    setAula('');
    setClassroomCode('');
    setModalOpen(true);
  };

  const openEdit = async (cat: CatedraAdminRow) => {
    setEditingId(cat.id);
    setCicloLectivo(String(cat.cicloLectivo));
    setCuatrimestre(cat.cuatrimestre);
    setComision(cat.comision);
    setAula(cat.aula ?? '');
    setClassroomCode(cat.classroomCode ?? '');
    setBloquesHorario([]);
    setComentarios('');
    setModalOpen(true);
    try {
      const [hRes, fRes] = await Promise.all([
        apiFetch<{ bloques: Array<{ diaSemana: number; horaInicio: string; horaFin: string; aula: string | null }> }>(
          `/api/catedras/${cat.id}/horarios`,
        ),
        apiFetch<{ catedra: { comentarios: string | null } }>(
          `/api/estudiante/catedra/${cat.id}/ficha`,
        ),
      ]);
      setBloquesHorario(
        hRes.bloques.map((b) => ({
          diaSemana: b.diaSemana,
          horaInicio: b.horaInicio,
          horaFin: b.horaFin,
          aula: b.aula ?? cat.aula ?? '',
        })),
      );
      setComentarios(fRes.catedra.comentarios ?? '');
    } catch {
      // fallback empty
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      let targetCatedraId = editingId;
      if (editingId) {
        await apiFetch(`/api/admin/catedras/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify({
            cicloLectivo: Number(cicloLectivo),
            cuatrimestre,
            comision,
            aula: aula.trim() || null,
            classroomCode: classroomCode.trim() || null,
          }),
        });
      } else {
        const created = await apiFetch<{ id: number }>('/api/admin/catedras', {
          method: 'POST',
          body: JSON.stringify({
            planCodigo,
            materiaId: Number(materiaId),
            cicloLectivo: Number(cicloLectivo),
            cuatrimestre,
            comision,
            aula: aula.trim() || null,
            classroomCode: classroomCode.trim() || null,
          }),
        });
        targetCatedraId = created.id;
      }

      if (targetCatedraId) {
        await Promise.all([
          apiFetch(`/api/catedras/${targetCatedraId}/horarios`, {
            method: 'PUT',
            body: JSON.stringify({
              bloques: bloquesHorario.map((b) => ({
                diaSemana: b.diaSemana,
                horaInicio: b.horaInicio,
                horaFin: b.horaFin,
                aula: b.aula.trim() || aula.trim() || null,
              })),
            }),
          }),
          apiFetch(`/api/catedras/${targetCatedraId}/comentarios`, {
            method: 'PUT',
            body: JSON.stringify({ comentarios: comentarios.trim() || null }),
          }),
        ]);
      }

      notify(editingId ? 'Cátedra, horarios y comentarios actualizados.' : 'Cátedra creada con horarios estructurados.', 'success');
      setModalOpen(false);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando cátedra', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (cat: CatedraAdminRow) => {
    if (!window.confirm(`¿Eliminar la cátedra "${cat.materiaNombre}" (Comisión ${cat.comision})?`)) return;
    try {
      await apiFetch(`/api/admin/catedras/${cat.id}`, { method: 'DELETE' });
      notify('Cátedra eliminada.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error eliminando cátedra', 'error');
    }
  };

  const handleAssignDocente = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignCat || !selDocId) return;
    try {
      await apiFetch(`/api/admin/catedras/${assignCat.id}/docentes`, {
        method: 'POST',
        body: JSON.stringify({
          docentePerfilId: Number(selDocId),
          rolEnCatedra: selRol,
        }),
      });
      notify('Docente asignado a la cátedra.', 'success');
      setAssignCat(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error asignando docente', 'error');
    }
  };

  const handleRemoveDocente = async (catedraId: number, docenteId: number) => {
    try {
      await apiFetch(`/api/admin/catedras/${catedraId}/docentes/${docenteId}`, { method: 'DELETE' });
      notify('Docente removido de la cátedra.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error quitando docente', 'error');
    }
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="siga-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold">
              {canEdit
                ? 'ABM de Cátedras y Parejas Pedagógicas'
                : 'Cátedras y Parejas Pedagógicas (Solo lectura)'}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {canEdit
                ? `Alta, baja y modificación de comisiones, aulas, horarios y asignación docente (${catedras.length} cátedras).`
                : `Consulta de comisiones, aulas, horarios y equipos docentes vigentes (${catedras.length} cátedras).`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="rounded-xl border border-[var(--border)] p-2 hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
            >
              <Plus className="h-4 w-4" /> Nueva Cátedra
            </button>
          )}
        </div>
      </div>

      {/* Selector Listado ABM vs Calendario Maestro por Capas */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSubTab('listado')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'listado'
              ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <List className="h-4 w-4" /> Listado y ABM de Cátedras ({catedras.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('calendario')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'calendario'
              ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <Layers className="h-4 w-4" /> Calendario Maestro por Capas + Google Calendar
        </button>
      </div>

      {subTab === 'calendario' ? (
        <CalendarioCatedrasCapasView notify={notify} />
      ) : (
        <div className="siga-card divide-y divide-[var(--border)] overflow-hidden">
        {catedras.map((cat) => (
          <div key={cat.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                  {cat.planCodigo} · UC {cat.materiaNumero}
                </span>
                <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold">
                  Ciclo {cat.cicloLectivo} · {cat.cuatrimestre} · Com. {cat.comision}
                </span>
              </div>
              <p className="mt-1 text-sm font-bold">{cat.materiaNombre}</p>
              <p className="text-xs text-[var(--text-muted)]">
                {cat.horario || 'Sin horario'} {cat.aula ? `· ${formatAula(cat.aula)}` : ''}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {cat.docentes.map((d) => (
                  <span
                    key={d.id}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 text-[11px] font-semibold"
                  >
                    {d.nombreCompleto} ({d.rolEnCatedra})
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleRemoveDocente(cat.id, d.id)}
                        className="ml-0.5 text-rose-500 hover:text-rose-700"
                        aria-label="Quitar docente"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>

            {canEdit && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAssignCat(cat)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  <UserPlus className="h-3.5 w-3.5" /> Docente
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(cat)}
                  className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                  aria-label="Editar cátedra"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(cat)}
                  className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                  aria-label="Eliminar cátedra"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        ))}
        </div>
      )}

      {/* Modal Alta/Edición Cátedra */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSave}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {editingId ? 'Editar Cátedra' : 'Nueva Cátedra'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {!editingId && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Plan</label>
                  <select
                    value={planCodigo}
                    onChange={(e) => setPlanCodigo(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    {planes.map((p) => (
                      <option key={p.codigo} value={p.codigo}>
                        {p.nombreCorto}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Materia</label>
                  <SearchableSelect
                    value={materiaId}
                    onChange={(val) => setMateriaId(val)}
                    placeholder="Seleccionar materia..."
                    searchPlaceholder="Buscar por UC, año o nombre..."
                    options={(planDetalle?.materias ?? []).map((m) => ({
                      value: String(m.id),
                      label: `UC ${m.numero} — ${m.nombre}`,
                      badge: `${m.anio}° Año`,
                      keywords: `uc ${m.numero} ${m.anio} ${m.nombre}`,
                    }))}
                  />
                </div>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Ciclo Lectivo</label>
                <input
                  type="number"
                  value={cicloLectivo}
                  onChange={(e) => setCicloLectivo(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Cuatrimestre</label>
                <select
                  value={cuatrimestre}
                  onChange={(e) => setCuatrimestre(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                >
                  <option value="ANUAL">ANUAL</option>
                  <option value="1C">1C</option>
                  <option value="2C">2C</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Comisión</label>
                <input
                  type="text"
                  value={comision}
                  onChange={(e) => setComision(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Aula principal</label>
                <input
                  type="text"
                  value={aula}
                  onChange={(e) => setAula(e.target.value)}
                  placeholder="Ej. Aula 2 / Lab 1"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Código Classroom (opcional)</label>
                <input
                  type="text"
                  value={classroomCode}
                  onChange={(e) => setClassroomCode(e.target.value)}
                  placeholder="Ej. log-2027-a"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <HorarioCalendarPicker
              bloques={bloquesHorario}
              onChange={setBloquesHorario}
              defaultAula={aula}
              comentarios={comentarios}
              onComentariosChange={setComentarios}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
              >
                <Save className="h-3.5 w-3.5" /> Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Asignar Docente */}
      {assignCat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleAssignDocente}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Asignar Docente — {assignCat.materiaNombre}
              </h3>
              <button type="button" onClick={() => setAssignCat(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Docente</label>
              <SearchableSelect
                value={selDocId}
                onChange={(val) => setSelDocId(val)}
                placeholder="Buscar docente por nombre o correo..."
                searchPlaceholder="Escribí apellido, nombre o email..."
                options={docentes.map((d) => ({
                  value: String(d.id),
                  label: d.nombreCompleto,
                  sublabel: d.email,
                  keywords: `${d.nombreCompleto} ${d.email}`,
                }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Rol en cátedra</label>
              <select
                value={selRol}
                onChange={(e) => setSelRol(e.target.value as typeof selRol)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              >
                <option value="TITULAR">Titular</option>
                <option value="PAREJA_PEDAGOGICA">Pareja Pedagógica</option>
                <option value="SUPLENTE">Suplente</option>
                <option value="AYUDANTE">Ayudante</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAssignCat(null)}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
              >
                Asignar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

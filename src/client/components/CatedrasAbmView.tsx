import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Box,
  Building2,
  Edit3,
  Layers,
  List,
  Plus,
  RefreshCw,
  Save,
  Table2,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch, formatAula, PlanDetalle, PlanResumen } from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';
import { HorarioBloqueInput, HorarioCalendarPicker } from './HorarioCalendarPicker';
import { CalendarioCatedrasCapasView } from './CalendarioCatedrasCapasView';
import { SearchableSelect } from './SearchableSelect';
import { AULA_COLOR_PALETTE, type EdificioRow, type VoxelAula } from './AulasVoxel3DView';

const AulasVoxel3DView = lazy(() => import('./AulasVoxel3DView'));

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

type AulaRow = VoxelAula;

export function CatedrasAbmView({ canEdit, notify }: Props) {
  const hashRoute = useHashRoute();
  const [subTab, setSubTabState] = useState<'listado' | 'calendario' | 'aulas'>(() => {
    const seg = hashRoute.segments[1] ?? hashRoute.segments[2];
    if (seg === 'calendario') return 'calendario';
    if (seg === 'aulas') return 'aulas';
    return 'listado';
  });
  const [aulasViewMode, setAulasViewMode] = useState<'voxel' | 'tabla' | 'edificios'>('voxel');
  const [catedras, setCatedras] = useState<CatedraAdminRow[]>([]);
  const [aulas, setAulas] = useState<AulaRow[]>([]);
  const [edificios, setEdificios] = useState<EdificioRow[]>([]);
  const [planes, setPlanes] = useState<PlanResumen[]>([]);
  const [docentes, setDocentes] = useState<DocenteOption[]>([]);
  const [planDetalle, setPlanDetalle] = useState<PlanDetalle | null>(null);
  const [loading, setLoading] = useState(true);

  // ABM Edificios modal
  const [edModalOpen, setEdModalOpen] = useState(false);
  const [editingEdId, setEditingEdId] = useState<number | null>(null);
  const [edCodigo, setEdCodigo] = useState('');
  const [edNombre, setEdNombre] = useState('');
  const [edDireccion, setEdDireccion] = useState('');
  const [edPisos, setEdPisos] = useState('3');
  const [edObs, setEdObs] = useState('');
  const [edActivo, setEdActivo] = useState(true);
  const [savingEd, setSavingEd] = useState(false);

  // ABM Aulas modal
  const [aulaModalOpen, setAulaModalOpen] = useState(false);
  const [editingAulaId, setEditingAulaId] = useState<number | null>(null);
  const [aCodigo, setACodigo] = useState('');
  const [aNombre, setANombre] = useState('');
  const [aEdificio, setAEdificio] = useState('Sede Central');
  const [aPiso, setAPiso] = useState('Planta Baja');
  const [aTipo, setATipo] = useState<AulaRow['tipo']>('AULA');
  const [aCapacidad, setACapacidad] = useState('35');
  const [aEquipamiento, setAEquipamiento] = useState('');
  const [aObs, setAObs] = useState('');
  const [aActiva, setAActiva] = useState(true);
  const [aColor, setAColor] = useState('#0D9488');
  const [aEsDummy, setAEsDummy] = useState(false);
  const [aGridX, setAGridX] = useState(0);
  const [aGridY, setAGridY] = useState(0);
  const [aGridZ, setAGridZ] = useState(0);
  const [aSpanX, setASpanX] = useState(1);
  const [aSpanZ, setASpanZ] = useState(1);
  const [savingAula, setSavingAula] = useState(false);

  const setSubTab = (next: 'listado' | 'calendario' | 'aulas') => {
    setSubTabState(next);
    navigateHash(`/catedras/${next}`);
  };

  useEffect(() => {
    if (hashRoute.segments[0] === 'catedras') {
      const seg = hashRoute.segments[1];
      if (seg === 'calendario' || seg === 'listado' || seg === 'aulas') {
        setSubTabState(seg);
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
      const [cRes, pRes, dRes, aRes, eRes] = await Promise.all([
        apiFetch<{ catedras: CatedraAdminRow[] }>('/api/admin/catedras'),
        apiFetch<{ vigentes: PlanResumen[]; planes: PlanResumen[] }>('/api/planes'),
        apiFetch<{ docentes: DocenteOption[] }>('/api/admin/docentes'),
        apiFetch<{ aulas: AulaRow[] }>('/api/aulas').catch(() => ({ aulas: [] as AulaRow[] })),
        apiFetch<{ edificios: EdificioRow[] }>('/api/edificios').catch(() => ({
          edificios: [] as EdificioRow[],
        })),
      ]);
      setCatedras(cRes.catedras);
      setAulas(aRes.aulas ?? []);
      setEdificios(eRes.edificios ?? []);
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
        <button
          type="button"
          onClick={() => setSubTab('aulas')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'aulas'
              ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <Building2 className="h-4 w-4" /> Aulas, Edificios y Pisos ({aulas.length})
        </button>
      </div>

      {subTab === 'calendario' ? (
        <CalendarioCatedrasCapasView notify={notify} />
      ) : subTab === 'aulas' ? (
        <div className="space-y-4">
          <div className="siga-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <h3 className="font-display text-lg font-bold">
                Aulas, Edificios y Pisos ({aulas.length})
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Ubicá espacialmente las aulas en 3D (snap en grilla por piso) o administralas en tabla.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setAulasViewMode('voxel')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                    aulasViewMode === 'voxel'
                      ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Box className="h-3.5 w-3.5" /> Voxel 3D
                </button>
                <button
                  type="button"
                  onClick={() => setAulasViewMode('tabla')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                    aulasViewMode === 'tabla'
                      ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" /> Tabla Aulas
                </button>
                <button
                  type="button"
                  onClick={() => setAulasViewMode('edificios')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                    aulasViewMode === 'edificios'
                      ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5" /> Edificios ({edificios.length})
                </button>
              </div>
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEdId(null);
                      setEdCodigo('');
                      setEdNombre('');
                      setEdDireccion('');
                      setEdPisos('3');
                      setEdObs('');
                      setEdActivo(true);
                      setEdModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-bold hover:border-[var(--accent)]"
                  >
                    <Building2 className="h-3.5 w-3.5 text-[var(--accent)]" /> + Edificio
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAulaId(null);
                      setACodigo('');
                      setANombre('');
                      setAEdificio(edificios[0]?.nombre ?? 'Sede Central');
                      setAPiso('Planta Baja');
                      setATipo('AULA');
                      setACapacidad('35');
                      setAEquipamiento('');
                      setAObs('');
                      setAActiva(true);
                      setAColor('#0D9488');
                      setAEsDummy(false);
                      setAGridX(0);
                      setAGridY(0);
                      setAGridZ(0);
                      setASpanX(1);
                      setASpanZ(1);
                      setAulaModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                  >
                    <Plus className="h-4 w-4" /> Nueva Aula
                  </button>
                </>
              )}
            </div>
          </div>

          {aulasViewMode === 'voxel' ? (
            <Suspense
              fallback={
                <div className="siga-card flex items-center justify-center py-20 text-xs text-[var(--text-muted)]">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
                  Cargando escena Voxel 3D (Three.js)...
                </div>
              }
            >
              <AulasVoxel3DView
                aulas={aulas}
                edificios={edificios}
                canEdit={canEdit}
                onUpdated={load}
                notify={notify}
                onEditAula={(a) => {
                  setEditingAulaId(a.id);
                  setACodigo(a.codigo);
                  setANombre(a.nombre);
                  setAEdificio(a.edificio);
                  setAPiso(a.piso);
                  setATipo(a.tipo);
                  setACapacidad(a.capacidad ? String(a.capacidad) : '');
                  setAEquipamiento(a.equipamiento ?? '');
                  setAObs(a.observaciones ?? '');
                  setAActiva(a.activa);
                  setAColor(a.color ?? (a.esDummy ? '#94A3B8' : '#0D9488'));
                  setAEsDummy(a.esDummy);
                  setAGridX(a.gridX);
                  setAGridY(a.gridY);
                  setAGridZ(a.gridZ);
                  setASpanX(a.spanX);
                  setASpanZ(a.spanZ);
                  setAulaModalOpen(true);
                }}
                onNewAulaAt={(pos) => {
                  setEditingAulaId(null);
                  setACodigo('');
                  setANombre('');
                  setAEdificio(pos.edificio);
                  setAPiso(pos.piso);
                  setATipo('AULA');
                  setACapacidad('35');
                  setAEquipamiento('');
                  setAObs('');
                  setAActiva(true);
                  setAColor(pos.esDummy ? '#94A3B8' : '#0D9488');
                  setAEsDummy(Boolean(pos.esDummy));
                  setAGridX(pos.gridX);
                  setAGridY(pos.gridY);
                  setAGridZ(pos.gridZ);
                  setASpanX(1);
                  setASpanZ(1);
                  setAulaModalOpen(true);
                }}
              />
            </Suspense>
          ) : aulasViewMode === 'edificios' ? (
            <div className="siga-card p-5">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Código</th>
                      <th className="py-2 pr-3">Edificio / Sede</th>
                      <th className="py-2 pr-3">Dirección</th>
                      <th className="py-2 pr-3">Pisos</th>
                      <th className="py-2 pr-3">Aulas</th>
                      {canEdit && <th className="py-2 text-right">Acciones</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]/60">
                    {edificios.map((ed) => {
                      const countAulas = aulas.filter((a) => a.edificio === ed.nombre && !a.esDummy).length;
                      return (
                        <tr key={ed.id} className={ed.activo ? '' : 'opacity-55'}>
                          <td className="py-2.5 pr-3 font-mono font-bold text-[var(--accent)]">{ed.codigo}</td>
                          <td className="py-2.5 pr-3 font-semibold">{ed.nombre}</td>
                          <td className="py-2.5 pr-3 text-[var(--text-muted)]">{ed.direccion || '—'}</td>
                          <td className="py-2.5 pr-3 font-mono">{ed.pisos}</td>
                          <td className="py-2.5 pr-3 font-mono">{countAulas}</td>
                          {canEdit && (
                            <td className="py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingEdId(ed.id);
                                    setEdCodigo(ed.codigo);
                                    setEdNombre(ed.nombre);
                                    setEdDireccion(ed.direccion ?? '');
                                    setEdPisos(String(ed.pisos));
                                    setEdObs(ed.observaciones ?? '');
                                    setEdActivo(ed.activo);
                                    setEdModalOpen(true);
                                  }}
                                  className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                                  aria-label="Editar edificio"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!window.confirm(`¿Eliminar el edificio "${ed.nombre}"?`)) return;
                                    try {
                                      await apiFetch(`/api/edificios/${ed.id}`, { method: 'DELETE' });
                                      notify('Edificio eliminado.', 'info');
                                      await load();
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : 'Error eliminando edificio', 'error');
                                    }
                                  }}
                                  className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                                  aria-label="Eliminar edificio"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="siga-card p-5">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Código</th>
                      <th className="py-2 pr-3">Aula</th>
                      <th className="py-2 pr-3">Edificio</th>
                      <th className="py-2 pr-3">Piso</th>
                      <th className="py-2 pr-3">Tipo</th>
                      <th className="py-2 pr-3">Cap.</th>
                      <th className="py-2 pr-3">Equipamiento</th>
                      {canEdit && <th className="py-2 text-right">Acciones</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]/60">
                    {aulas.map((a) => (
                      <tr key={a.id} className={a.activa ? '' : 'opacity-55'}>
                        <td className="py-2.5 pr-3 font-mono font-bold text-[var(--accent)]">{a.codigo}</td>
                        <td className="py-2.5 pr-3 font-semibold">
                          {a.nombre}
                          {!a.activa && (
                            <span className="ml-1.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-bold text-rose-600">
                              Inactiva
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">{a.edificio}</td>
                        <td className="py-2.5 pr-3 font-medium">{a.piso}</td>
                        <td className="py-2.5 pr-3">
                          <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold">
                            {a.tipo}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">{a.capacidad ?? '—'}</td>
                        <td className="py-2.5 pr-3 text-[var(--text-muted)]">{a.equipamiento || '—'}</td>
                        {canEdit && (
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAulaId(a.id);
                                  setACodigo(a.codigo);
                                  setANombre(a.nombre);
                                  setAEdificio(a.edificio);
                                  setAPiso(a.piso);
                                  setATipo(a.tipo);
                                  setACapacidad(a.capacidad ? String(a.capacidad) : '');
                                  setAEquipamiento(a.equipamiento ?? '');
                                  setAObs(a.observaciones ?? '');
                                  setAActiva(a.activa);
                                  setAGridX(a.gridX);
                                  setAGridY(a.gridY);
                                  setAGridZ(a.gridZ);
                                  setASpanX(a.spanX);
                                  setASpanZ(a.spanZ);
                                  setAulaModalOpen(true);
                                }}
                                className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                                aria-label="Editar aula"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!window.confirm(`¿Eliminar el aula "${a.nombre}" (${a.codigo})?`)) return;
                                  try {
                                    await apiFetch(`/api/aulas/${a.id}`, { method: 'DELETE' });
                                    notify('Aula eliminada.', 'info');
                                    await load();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'Error eliminando aula', 'error');
                                  }
                                }}
                                className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                                aria-label="Eliminar aula"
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
            </div>
          )}
        </div>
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
              <label className="mb-1 block text-[11px] font-semibold">Aula principal (Edificio / Piso)</label>
              <select
                value={aulas.some((a) => a.etiqueta === aula) ? aula : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setAula(e.target.value);
                }}
                className="mb-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              >
                <option value="__custom__">— Elegir aula del catálogo o escribir abajo —</option>
                {aulas
                  .filter((a) => a.activa && !a.esDummy)
                  .map((a) => (
                    <option key={a.id} value={a.etiqueta}>
                      {a.etiqueta} ({a.tipo}{a.capacidad ? ` · ${a.capacidad} pers.` : ''})
                    </option>
                  ))}
              </select>
              <input
                type="text"
                value={aula}
                onChange={(e) => setAula(e.target.value)}
                placeholder="Ej. Aula 101 · Sede Central (Planta Baja)"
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

      {/* Modal ABM Aula / Edificio / Piso */}
      {aulaModalOpen && canEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingAula(true);
              try {
                const payload = {
                  codigo: aCodigo.trim(),
                  nombre: aNombre.trim(),
                  edificio: aEdificio.trim(),
                  piso: aPiso.trim(),
                  tipo: aTipo,
                  capacidad: aCapacidad ? Number(aCapacidad) : null,
                  equipamiento: aEquipamiento.trim() || null,
                  observaciones: aObs.trim() || null,
                  activa: aActiva,
                  color: aColor,
                  esDummy: aEsDummy,
                  gridX: aGridX,
                  gridY: aGridY,
                  gridZ: aGridZ,
                  spanX: aSpanX,
                  spanZ: aSpanZ,
                };
                if (editingAulaId) {
                  await apiFetch(`/api/aulas/${editingAulaId}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload),
                  });
                  notify('Aula actualizada.', 'success');
                } else {
                  await apiFetch('/api/aulas', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  notify('Aula creada.', 'success');
                }
                setAulaModalOpen(false);
                await load();
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Error guardando aula', 'error');
              } finally {
                setSavingAula(false);
              }
            }}
            className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {editingAulaId ? 'Editar Aula / Espacio' : 'Nueva Aula / Espacio'}
              </h3>
              <button type="button" onClick={() => setAulaModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Código *</label>
                <input
                  type="text"
                  required
                  value={aCodigo}
                  onChange={(e) => setACodigo(e.target.value)}
                  placeholder="Ej. A-201"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Nombre del aula *</label>
                <input
                  type="text"
                  required
                  value={aNombre}
                  onChange={(e) => setANombre(e.target.value)}
                  placeholder="Ej. Aula 201 / Lab Redes"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Edificio / Sede *</label>
                {edificios.length > 0 ? (
                  <select
                    value={aEdificio}
                    onChange={(e) => setAEdificio(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    {edificios.map((ed) => (
                      <option key={ed.id} value={ed.nombre}>
                        {ed.nombre}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={aEdificio}
                    onChange={(e) => setAEdificio(e.target.value)}
                    placeholder="Ej. Sede Central"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                )}
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Piso / Nivel *</label>
                <input
                  type="text"
                  required
                  value={aPiso}
                  onChange={(e) => setAPiso(e.target.value)}
                  placeholder="Ej. Planta Baja / 1° Piso / 2° Piso"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                <span>Color en mapa 3D</span>
                <input
                  type="color"
                  value={aColor}
                  onChange={(e) => setAColor(e.target.value)}
                  className="h-6 w-9 cursor-pointer rounded border border-[var(--border)] bg-transparent"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AULA_COLOR_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setAColor(hex)}
                    className={`h-6 w-6 rounded-full border-2 ${
                      aColor.toUpperCase() === hex.toUpperCase()
                        ? 'border-[var(--text)] ring-2 ring-[var(--accent)]'
                        : 'border-white/50'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/40 p-3 text-xs">
              <input
                type="checkbox"
                checked={aEsDummy}
                onChange={(e) => {
                  const next = e.target.checked;
                  setAEsDummy(next);
                  if (next) setAColor('#94A3B8');
                }}
                className="mt-0.5"
              />
              <span>
                <strong className="block">Bloque estructural / Dummy (gris)</strong>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Representa pasillos, escaleras, baños u oficinas; no aparece al asignar clases.
                </span>
              </span>
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Tipo de espacio</label>
                <select
                  value={aTipo}
                  onChange={(e) => setATipo(e.target.value as AulaRow['tipo'])}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                >
                  <option value="AULA">Aula común</option>
                  <option value="LABORATORIO">Laboratorio</option>
                  <option value="TALLER">Taller</option>
                  <option value="AUDITORIO">Auditorio / SUM</option>
                  <option value="VIRTUAL">Aula Virtual</option>
                  <option value="OTRO">Otro</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Capacidad (personas)</label>
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={aCapacidad}
                  onChange={(e) => setACapacidad(e.target.value)}
                  placeholder="35"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold">Equipamiento disponible</label>
              <input
                type="text"
                value={aEquipamiento}
                onChange={(e) => setAEquipamiento(e.target.value)}
                placeholder="Ej. Proyector, 25 PCs, aire acondicionado, pizarra"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={aActiva}
                onChange={(e) => setAActiva(e.target.checked)}
              />
              Aula activa (disponible para asignar a cátedras y mesas)
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAulaModalOpen(false)}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingAula}
                className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
              >
                {savingAula ? 'Guardando...' : 'Guardar Aula'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal ABM Edificio / Sede */}
      {edModalOpen && canEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingEd(true);
              try {
                const payload = {
                  codigo: edCodigo.trim(),
                  nombre: edNombre.trim(),
                  direccion: edDireccion.trim() || null,
                  pisos: Number(edPisos) || 3,
                  observaciones: edObs.trim() || null,
                  activo: edActivo,
                };
                if (editingEdId) {
                  await apiFetch(`/api/edificios/${editingEdId}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload),
                  });
                  notify('Edificio actualizado.', 'success');
                } else {
                  await apiFetch('/api/edificios', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  notify('Edificio creado.', 'success');
                }
                setEdModalOpen(false);
                await load();
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Error guardando edificio', 'error');
              } finally {
                setSavingEd(false);
              }
            }}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                {editingEdId ? 'Editar Edificio / Sede' : 'Nuevo Edificio / Sede'}
              </h3>
              <button type="button" onClick={() => setEdModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Código *</label>
                <input
                  type="text"
                  required
                  value={edCodigo}
                  onChange={(e) => setEdCodigo(e.target.value)}
                  placeholder="Ej. ANEXO-SUR"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Cantidad de pisos *</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  required
                  value={edPisos}
                  onChange={(e) => setEdPisos(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Nombre del edificio *</label>
              <input
                type="text"
                required
                value={edNombre}
                onChange={(e) => setEdNombre(e.target.value)}
                placeholder="Ej. Anexo Rawson / Sede Norte"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Dirección (opcional)</label>
              <input
                type="text"
                value={edDireccion}
                onChange={(e) => setEdDireccion(e.target.value)}
                placeholder="Ej. Av. Fontana 450, Trelew"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={edActivo}
                onChange={(e) => setEdActivo(e.target.checked)}
              />
              Edificio activo
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEdModalOpen(false)}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingEd}
                className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
              >
                {savingEd ? 'Guardando...' : 'Guardar Edificio'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

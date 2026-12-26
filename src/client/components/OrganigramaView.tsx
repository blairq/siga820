import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Edit3,
  GitBranch,
  Mail,
  Network,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { SearchableSelect } from './SearchableSelect';

type CategoriaCargo =
  | 'GOBIERNO'
  | 'DIRECCION'
  | 'SECRETARIA'
  | 'JEFATURA'
  | 'COORDINACION'
  | 'BEDELIA'
  | 'SOPORTE';

interface CargoRow {
  id: number;
  parentId: number | null;
  nombreCargo: string;
  categoria: CategoriaCargo;
  planId: number | null;
  planCodigo: string | null;
  planNombre: string | null;
  usuarioId: number | null;
  usuarioRol: string | null;
  titularNombre: string | null;
  titularEmail: string | null;
  descripcion: string | null;
  orden: number;
}

interface OrganigramaResponse {
  canEdit: boolean;
  normativa: string;
  cargos: CargoRow[];
  planes: Array<{ id: number; codigo: string; nombreCorto: string }>;
  usuariosDisponibles: Array<{ id: number; nombre: string; email: string; rol: string }>;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CATEGORIA_META: Record<CategoriaCargo, { label: string; badge: string; border: string }> = {
  GOBIERNO: {
    label: 'Órgano de Gobierno',
    badge: 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900',
    border: 'border-slate-500/40',
  },
  DIRECCION: {
    label: 'Dirección',
    badge: 'bg-[#0F2744] text-white dark:bg-sky-500/20 dark:text-sky-200',
    border: 'border-[#0F2744]/40 dark:border-sky-500/40',
  },
  SECRETARIA: {
    label: 'Secretaría',
    badge: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    border: 'border-amber-500/35',
  },
  JEFATURA: {
    label: 'Jefatura de Dpto. / Área',
    badge: 'bg-violet-500/15 text-violet-800 dark:text-violet-300',
    border: 'border-violet-500/35',
  },
  COORDINACION: {
    label: 'Coordinación de Carrera / Área',
    badge: 'bg-[#0D9488]/15 text-[#0F766E] dark:text-[#2DD4BF]',
    border: 'border-[#0D9488]/40',
  },
  BEDELIA: {
    label: 'Bedelía / Preceptoría',
    badge: 'bg-sky-500/15 text-sky-800 dark:text-sky-300',
    border: 'border-sky-500/35',
  },
  SOPORTE: {
    label: 'Soporte Técnico / TIC',
    badge: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
    border: 'border-emerald-500/35',
  },
};

const CARGO_SUGERENCIAS = [
  'Consejo Institucional',
  'Director/a',
  'Vicedirector/a',
  'Secretario/a Académico/a',
  'Secretario/a Administrativo/a',
  'Coordinador/a de Carrera',
  'Jefe/a de Departamento',
  'Jefe/a de Prácticas Profesionalizantes',
  'Coordinador/a de Políticas Estudiantiles',
  'Coordinador/a de Extensión / Anexos',
  'Bedel / Preceptor/a',
  'Referente Técnico / TIC',
];

export function OrganigramaView({ notify }: Props) {
  const [data, setData] = useState<OrganigramaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'tree' | 'table'>('tree');
  const [search, setSearch] = useState('');

  // Modal Alta / Edición
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [nombreCargo, setNombreCargo] = useState('');
  const [categoria, setCategoria] = useState<CategoriaCargo>('COORDINACION');
  const [parentId, setParentId] = useState('');
  const [planId, setPlanId] = useState('');
  const [usuarioId, setUsuarioId] = useState('');
  const [titularNombre, setTitularNombre] = useState('');
  const [titularEmail, setTitularEmail] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [orden, setOrden] = useState('50');
  const [sincronizarCoordinador, setSincronizarCoordinador] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<OrganigramaResponse>('/api/organigrama');
      setData(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando organigrama', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const cargos = data?.cargos ?? [];
  const canEdit = Boolean(data?.canEdit);

  const filteredCargos = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cargos;
    return cargos.filter((c) =>
      [c.nombreCargo, c.titularNombre ?? '', c.titularEmail ?? '', c.planNombre ?? '', c.descripcion ?? '']
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [cargos, search]);

  const childrenByParent = useMemo(() => {
    const map = new Map<number | null, CargoRow[]>();
    for (const c of filteredCargos) {
      const pid = c.parentId && filteredCargos.some((x) => x.id === c.parentId) ? c.parentId : null;
      const arr = map.get(pid);
      if (arr) arr.push(c);
      else map.set(pid, [c]);
    }
    return map;
  }, [filteredCargos]);

  const cargoById = useMemo(() => new Map(cargos.map((c) => [c.id, c])), [cargos]);

  const openNew = (defaultParentId?: number) => {
    setEditingId(null);
    setNombreCargo('');
    setCategoria('COORDINACION');
    setParentId(defaultParentId ? String(defaultParentId) : '');
    setPlanId('');
    setUsuarioId('');
    setTitularNombre('');
    setTitularEmail('');
    setDescripcion('');
    setOrden(String((cargos.length + 1) * 10));
    setSincronizarCoordinador(false);
    setModalOpen(true);
  };

  const openEdit = (c: CargoRow) => {
    setEditingId(c.id);
    setNombreCargo(c.nombreCargo);
    setCategoria(c.categoria);
    setParentId(c.parentId ? String(c.parentId) : '');
    setPlanId(c.planId ? String(c.planId) : '');
    setUsuarioId(c.usuarioId ? String(c.usuarioId) : '');
    setTitularNombre(c.titularNombre ?? '');
    setTitularEmail(c.titularEmail ?? '');
    setDescripcion(c.descripcion ?? '');
    setOrden(String(c.orden));
    setSincronizarCoordinador(false);
    setModalOpen(true);
  };

  const handleUserSelect = (uid: string) => {
    setUsuarioId(uid);
    if (!uid) return;
    const found = data?.usuariosDisponibles.find((u) => String(u.id) === uid);
    if (found) {
      setTitularNombre(found.nombre);
      setTitularEmail(found.email);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombreCargo.trim()) return;
    setSaving(true);
    try {
      const payload = {
        nombreCargo: nombreCargo.trim(),
        categoria,
        parentId: parentId ? Number(parentId) : null,
        planId: planId ? Number(planId) : null,
        usuarioId: usuarioId ? Number(usuarioId) : null,
        titularNombre: titularNombre.trim() || null,
        titularEmail: titularEmail.trim() || null,
        descripcion: descripcion.trim() || null,
        orden: Number(orden) || 10,
        sincronizarCoordinador,
      };
      if (editingId) {
        await apiFetch(`/api/organigrama/cargos/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Cargo actualizado en el organigrama.', 'success');
      } else {
        await apiFetch('/api/organigrama/cargos', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Nuevo cargo agregado al organigrama.', 'success');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando cargo', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: CargoRow) => {
    if (!window.confirm(`¿Eliminar el cargo "${c.nombreCargo}"? Sus cargos dependientes pasarán al nivel superior.`)) {
      return;
    }
    try {
      await apiFetch(`/api/organigrama/cargos/${c.id}`, { method: 'DELETE' });
      notify('Cargo eliminado del organigrama.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error eliminando cargo', 'error');
    }
  };

  const renderTreeNode = (cargo: CargoRow, depth = 0) => {
    const children = childrenByParent.get(cargo.id) ?? [];
    const meta = CATEGORIA_META[cargo.categoria] ?? CATEGORIA_META.COORDINACION;
    return (
      <div key={cargo.id} className={depth > 0 ? 'ml-4 border-l-2 border-[var(--border)] pl-4 sm:ml-7 sm:pl-5' : ''}>
        <div className="siga-card mb-3 p-4 transition hover:shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badge}`}>
                  {meta.label}
                </span>
                {cargo.planNombre && (
                  <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                    {cargo.planNombre}
                  </span>
                )}
              </div>
              <h3 className="mt-1.5 font-display text-base font-bold text-[var(--text)]">
                {cargo.nombreCargo}
              </h3>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                {cargo.titularNombre ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)]">
                    <UserCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
                    {cargo.titularNombre}
                  </span>
                ) : (
                  <span className="italic text-[var(--text-muted)]">Cargo vacante / sin asignar</span>
                )}
                {cargo.titularEmail && (
                  <a
                    href={`mailto:${cargo.titularEmail}`}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--accent)] hover:underline"
                  >
                    <Mail className="h-3 w-3" /> {cargo.titularEmail}
                  </a>
                )}
              </div>
              {cargo.descripcion && (
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {cargo.descripcion}
                </p>
              )}
            </div>

            {canEdit && (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openNew(cargo.id)}
                  title="Agregar cargo dependiente"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  <Plus className="h-3 w-3" /> Subcargo
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(cargo)}
                  title="Editar cargo y titular"
                  className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(cargo)}
                  title="Eliminar cargo"
                  className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {children.length > 0 && (
          <div className="space-y-1">{children.map((child) => renderTreeNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  if (loading && !data) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  const roots = childrenByParent.get(null) ?? [];

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Banner superior */}
      <div className="siga-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Network className="h-5 w-5" />
          </div>
          <div>
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
              {data?.normativa || 'ROM Res. ST N° 138/14 (Chubut)'}
            </p>
            <h2 className="font-display text-xl font-bold text-[var(--text)]">
              Organigrama Institucional — ISET N° 820
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {canEdit
                ? 'Editá los nombres de cargos, jerarquías y vinculá usuarios institucionales (permiso organigrama:editar).'
                : 'Estructura orgánica oficial de conducción, coordinaciones de carrera, jefaturas y bedelía.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cargo, titular o email..."
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-1.5 pl-8 pr-3 text-xs"
            />
          </div>

          <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('tree')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                viewMode === 'tree'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" /> Organigrama
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                viewMode === 'table'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" /> Tabla
            </button>
          </div>

          {canEdit ? (
            <button
              type="button"
              onClick={() => openNew()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
            >
              <Plus className="h-3.5 w-3.5" /> Nuevo Cargo
            </button>
          ) : (
            <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
              Solo lectura (requiere permiso organigrama:editar)
            </span>
          )}
        </div>
      </div>

      {/* Vista Árbol o Tabla */}
      {viewMode === 'tree' ? (
        <div className="space-y-2">
          {roots.length === 0 ? (
            <div className="siga-card p-8 text-center text-xs text-[var(--text-muted)]">
              No se encontraron cargos con ese filtro.
            </div>
          ) : (
            roots.map((root) => renderTreeNode(root, 0))
          )}
        </div>
      ) : (
        <div className="siga-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                <tr className="border-b border-[var(--border)]">
                  <th className="px-4 py-3">Cargo</th>
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3">Depende de</th>
                  <th className="px-4 py-3">Titular</th>
                  <th className="px-4 py-3">Email institucional</th>
                  {canEdit && <th className="px-4 py-3 text-right">Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {filteredCargos.map((c) => {
                  const meta = CATEGORIA_META[c.categoria] ?? CATEGORIA_META.COORDINACION;
                  const parent = c.parentId ? cargoById.get(c.parentId) : null;
                  return (
                    <tr key={c.id} className="border-b border-[var(--border)]/60">
                      <td className="px-4 py-3 font-semibold">
                        {c.nombreCargo}
                        {c.planNombre && (
                          <span className="ml-2 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent)]">
                            {c.planNombre}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${meta.badge}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[var(--text-muted)]">
                        {parent ? parent.nombreCargo : 'Nivel Superior'}
                      </td>
                      <td className="px-4 py-3 font-medium">
                        {c.titularNombre || <span className="italic text-[var(--text-muted)]">Vacante</span>}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[var(--accent)]">
                        {c.titularEmail || '—'}
                      </td>
                      {canEdit && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(c)}
                              className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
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
      )}

      {/* Modal Alta / Edición de Cargo */}
      {modalOpen && canEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSave}
            className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="font-display text-base font-bold">
                  {editingId ? 'Editar Cargo del Organigrama' : 'Nuevo Cargo Institucional'}
                </h3>
              </div>
              <button type="button" onClick={() => setModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold">Nombre del cargo *</label>
              <input
                type="text"
                list="cargos-rom-sugerencias"
                value={nombreCargo}
                onChange={(e) => setNombreCargo(e.target.value)}
                required
                placeholder="Ej. Coordinador/a de Carrera — Logística"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
              <datalist id="cargos-rom-sugerencias">
                {CARGO_SUGERENCIAS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Categoría</label>
                <select
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value as CategoriaCargo)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                >
                  {(Object.keys(CATEGORIA_META) as CategoriaCargo[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORIA_META[cat].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Depende de (cargo superior)</label>
                <SearchableSelect
                  value={parentId}
                  onChange={(val) => setParentId(val)}
                  clearable
                  clearLabel="Nivel superior (raíz)"
                  placeholder="Nivel superior (raíz)"
                  searchPlaceholder="Buscar cargo superior..."
                  options={cargos
                    .filter((c) => c.id !== editingId)
                    .map((c) => ({
                      value: String(c.id),
                      label: c.nombreCargo,
                      sublabel: c.titularNombre || undefined,
                      keywords: `${c.nombreCargo} ${c.titularNombre ?? ''}`,
                    }))}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Carrera asociada (opcional)</label>
                <select
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                >
                  <option value="">Transversal / Toda la institución</option>
                  {(data?.planes ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombreCorto}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Orden visual</label>
                <input
                  type="number"
                  min={0}
                  max={999}
                  value={orden}
                  onChange={(e) => setOrden(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3.5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--accent)]">
                <UserPlus className="h-3.5 w-3.5" /> Vincular Usuario / Titular del Cargo
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Usuario del sistema (autocompleta nombre y email)</label>
                <SearchableSelect
                  value={usuarioId}
                  onChange={(val) => handleUserSelect(val)}
                  clearable
                  clearLabel="Sin vincular a cuenta / Carga manual"
                  placeholder="Sin vincular a cuenta / Carga manual"
                  searchPlaceholder="Buscar por nombre, correo o rol..."
                  options={(data?.usuariosDisponibles ?? []).map((u) => ({
                    value: String(u.id),
                    label: u.nombre,
                    badge: u.rol,
                    sublabel: u.email,
                    keywords: `${u.nombre} ${u.email} ${u.rol}`,
                  }))}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Nombre del titular</label>
                  <input
                    type="text"
                    value={titularNombre}
                    onChange={(e) => setTitularNombre(e.target.value)}
                    placeholder="Apellido, Nombre"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Email institucional</label>
                  <input
                    type="email"
                    value={titularEmail}
                    onChange={(e) => setTitularEmail(e.target.value)}
                    placeholder="cargo@isettrelew.edu.ar"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
              {usuarioId && planId && (
                <label className="flex items-center gap-2 text-[11px] font-semibold text-[var(--text)]">
                  <input
                    type="checkbox"
                    checked={sincronizarCoordinador}
                    onChange={(e) => setSincronizarCoordinador(e.target.checked)}
                  />
                  Habilitar también a este usuario como Coordinador de Mesas de Final de esta carrera
                </label>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold">Funciones / Descripción (ROM / ROI)</label>
              <textarea
                rows={2}
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Responsabilidades principales del cargo..."
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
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
                className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
              >
                {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Crear cargo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Building2,
  Calendar,
  Download,
  ExternalLink,
  GraduationCap,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  apiFetch,
  apiUploadFormData,
  CalendarioEventoRow,
  DocumentoPortalRow,
  EVENTO_TIPO_LABELS,
  formatBytes,
  formatDateAR,
  PlanDetalle,
  PlanResumen,
  ProgramaMateriaRow,
  TipoEventoCalendario,
} from '../lib/api';
import { SearchableSelect } from './SearchableSelect';

export type GestionMode = 'programas' | 'institucional' | 'academica' | 'calendario';

interface Props {
  mode: GestionMode;
  canEdit: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function PortalGestionView({ mode, canEdit, notify }: Props) {
  if (mode === 'programas') {
    return <ProgramasAbmPanel canEdit={canEdit} notify={notify} />;
  }
  if (mode === 'institucional') {
    return <PortalDocsAbmPanel ambito="INSTITUCIONAL" canEdit={canEdit} notify={notify} />;
  }
  if (mode === 'academica') {
    return <PortalDocsAbmPanel ambito="ACADEMICA" canEdit={canEdit} notify={notify} />;
  }
  return <CalendarioAbmPanel canEdit={canEdit} notify={notify} />;
}

/* ================================================================== */
/* 1. ABM DE PROGRAMAS DE MATERIAS                                    */
/* ================================================================== */
function ProgramasAbmPanel({
  canEdit,
  notify,
}: {
  canEdit: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [planes, setPlanes] = useState<PlanResumen[]>([]);
  const [selectedPlanCodigo, setSelectedPlanCodigo] = useState('');
  const [planDetalle, setPlanDetalle] = useState<PlanDetalle | null>(null);
  const [programas, setProgramas] = useState<ProgramaMateriaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Form
  const [materiaId, setMateriaId] = useState('');
  const [cicloLectivo, setCicloLectivo] = useState(String(new Date().getFullYear()));
  const [titulo, setTitulo] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [urlExterna, setUrlExterna] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const loadPlanesYProgramas = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, prRes] = await Promise.all([
        apiFetch<{ vigentes: PlanResumen[]; planes: PlanResumen[] }>('/api/planes'),
        apiFetch<{ programas: ProgramaMateriaRow[] }>('/api/programas'),
      ]);
      const list = pRes.vigentes.length > 0 ? pRes.vigentes : pRes.planes;
      setPlanes(list);
      setProgramas(prRes.programas);
      if (list.length > 0 && !selectedPlanCodigo) {
        setSelectedPlanCodigo(list[0].codigo);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando programas', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, selectedPlanCodigo]);

  useEffect(() => {
    loadPlanesYProgramas();
  }, [loadPlanesYProgramas]);

  useEffect(() => {
    if (!selectedPlanCodigo) return;
    apiFetch<PlanDetalle>(`/api/planes/${encodeURIComponent(selectedPlanCodigo)}`)
      .then((det) => {
        setPlanDetalle(det);
        if (det.materias.length > 0) setMateriaId(String(det.materias[0].id));
      })
      .catch(() => setPlanDetalle(null));
  }, [selectedPlanCodigo]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!materiaId) {
      notify('Seleccioná una materia.', 'error');
      return;
    }
    if (!file && !urlExterna.trim()) {
      notify('Adjuntá el PDF del programa o ingresá una URL.', 'error');
      return;
    }

    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('materiaId', materiaId);
      fd.append('cicloLectivo', cicloLectivo);
      if (titulo.trim()) fd.append('titulo', titulo.trim());
      if (descripcion.trim()) fd.append('descripcion', descripcion.trim());
      if (file) fd.append('archivo', file);
      else fd.append('urlExterna', urlExterna.trim());

      await apiUploadFormData('/api/programas', fd, 'POST');
      notify('Programa de materia cargado correctamente.', 'success');
      setTitulo('');
      setDescripcion('');
      setUrlExterna('');
      setFile(null);
      await loadPlanesYProgramas();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error subiendo programa', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('¿Eliminar este programa de materia?')) return;
    try {
      await apiFetch(`/api/programas/${id}`, { method: 'DELETE' });
      notify('Programa eliminado.', 'info');
      await loadPlanesYProgramas();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error eliminando programa', 'error');
    }
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="siga-card flex items-center gap-3 p-5">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <BookOpen className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-display text-xl font-bold">Programas de Materias</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Alta, baja y actualización de programas oficiales por carrera y unidad curricular (permiso RBAC: <code>programas:gestionar</code>).
          </p>
        </div>
      </div>

      {canEdit && (
        <form onSubmit={handleSubmit} className="siga-card space-y-4 p-5">
          <h3 className="font-display text-sm font-bold">Subir nuevo programa</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Carrera / Plan</label>
              <select
                value={selectedPlanCodigo}
                onChange={(e) => setSelectedPlanCodigo(e.target.value)}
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
              <label className="mb-1 block text-[11px] font-semibold">Unidad Curricular</label>
              <SearchableSelect
                value={materiaId}
                onChange={(val) => setMateriaId(val)}
                placeholder="Seleccionar unidad curricular..."
                searchPlaceholder="Buscar por UC, año o nombre..."
                options={(planDetalle?.materias ?? []).map((m) => ({
                  value: String(m.id),
                  label: `UC ${m.numero} — ${m.nombre}`,
                  badge: `${m.anio}° Año`,
                  keywords: `uc ${m.numero} ${m.anio} ${m.nombre}`,
                }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Ciclo Lectivo</label>
              <input
                type="number"
                value={cicloLectivo}
                onChange={(e) => setCicloLectivo(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Título (opcional)</label>
              <input
                type="text"
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                placeholder="Se completa automáticamente si queda vacío"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Descripción / Observación</label>
              <input
                type="text"
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Ej. Aprobado por Consejo Directivo"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Archivo PDF del Programa (máx. 5 MB)</label>
              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">O URL externa (opcional si adjuntás PDF)</label>
              <input
                type="url"
                value={urlExterna}
                onChange={(e) => setUrlExterna(e.target.value)}
                placeholder="https://drive.google.com/..."
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
            >
              <Upload className="h-3.5 w-3.5" /> Guardar programa
            </button>
          </div>
        </form>
      )}

      <div className="siga-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
          <h3 className="font-display text-sm font-bold">
            Programas registrados ({programas.length})
          </h3>
          <button
            type="button"
            onClick={loadPlanesYProgramas}
            className="rounded-lg border border-[var(--border)] p-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="divide-y divide-[var(--border)]">
          {programas.length === 0 ? (
            <p className="p-6 text-xs text-[var(--text-muted)]">No hay programas cargados aún.</p>
          ) : (
            programas.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                      {p.planNombre}
                    </span>
                    <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold">
                      {p.materiaAnio}° Año · UC {p.materiaNumero} · Ciclo {p.cicloLectivo}
                    </span>
                    {p.tamanoBytes > 0 && (
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {formatBytes(p.tamanoBytes)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-bold">
                    {p.materiaNombre} — <span className="font-normal">{p.titulo}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={p.storageMode === 'URL' ? p.urlExterna || p.archivoUrl : `${p.archivoUrl}?download=1`}
                    target={p.storageMode === 'URL' ? '_blank' : undefined}
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Descargar
                  </a>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleDelete(p.id)}
                      className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                      aria-label="Eliminar programa"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/* 2. ABM DE DOCUMENTACIÓN INSTITUCIONAL / ACADÉMICA                  */
/* ================================================================== */
function PortalDocsAbmPanel({
  ambito,
  canEdit,
  notify,
}: {
  ambito: 'INSTITUCIONAL' | 'ACADEMICA';
  canEdit: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [docs, setDocs] = useState<DocumentoPortalRow[]>([]);
  const [planes, setPlanes] = useState<PlanResumen[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [titulo, setTitulo] = useState('');
  const [categoria, setCategoria] = useState(
    ambito === 'INSTITUCIONAL' ? 'Normativa Provincial' : 'Guías Académicas',
  );
  const [descripcion, setDescripcion] = useState('');
  const [planId, setPlanId] = useState('');
  const [destacado, setDestacado] = useState(false);
  const [urlExterna, setUrlExterna] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dRes, pRes] = await Promise.all([
        apiFetch<{ documentos: DocumentoPortalRow[] }>(
          `/api/documentos-portal?ambito=${ambito}&incluirOcultos=1`,
        ),
        apiFetch<{ vigentes: PlanResumen[] }>('/api/planes'),
      ]);
      setDocs(dRes.documentos);
      setPlanes(pRes.vigentes);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando documentación', 'error');
    } finally {
      setLoading(false);
    }
  }, [ambito, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titulo.trim()) {
      notify('El título es obligatorio.', 'error');
      return;
    }
    if (!file && !urlExterna.trim()) {
      notify('Adjuntá un archivo o ingresá una URL.', 'error');
      return;
    }

    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('ambito', ambito);
      fd.append('titulo', titulo.trim());
      fd.append('categoria', categoria.trim() || 'General');
      if (descripcion.trim()) fd.append('descripcion', descripcion.trim());
      if (ambito === 'ACADEMICA' && planId) fd.append('planId', planId);
      fd.append('destacado', destacado ? '1' : '0');
      if (file) fd.append('archivo', file);
      else fd.append('urlExterna', urlExterna.trim());

      await apiUploadFormData('/api/documentos-portal', fd, 'POST');
      notify('Documento publicado correctamente.', 'success');
      setTitulo('');
      setDescripcion('');
      setUrlExterna('');
      setFile(null);
      setDestacado(false);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error publicando documento', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('¿Eliminar este documento?')) return;
    try {
      await apiFetch(`/api/documentos-portal/${id}`, { method: 'DELETE' });
      notify('Documento eliminado.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error eliminando documento', 'error');
    }
  };

  const isInst = ambito === 'INSTITUCIONAL';

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="siga-card flex items-center gap-3 p-5">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
          {isInst ? <Building2 className="h-5 w-5" /> : <GraduationCap className="h-5 w-5" />}
        </div>
        <div>
          <h2 className="font-display text-xl font-bold">
            {isInst ? 'Documentación Institucional' : 'Documentación Académica'}
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            {isInst
              ? 'Reglamentos, RAM, resoluciones y formularios oficiales visibles para toda la comunidad.'
              : 'Diseños curriculares, guías académicas y normativa de carreras y prácticas.'}
          </p>
        </div>
      </div>

      {canEdit && (
        <form onSubmit={handleSubmit} className="siga-card space-y-4 p-5">
          <h3 className="font-display text-sm font-bold">Publicar documento</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Título *</label>
              <input
                type="text"
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Categoría</label>
              <input
                type="text"
                value={categoria}
                onChange={(e) => setCategoria(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Descripción</label>
              <input
                type="text"
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            {!isInst && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Carrera (opcional)</label>
                <select
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                >
                  <option value="">Todas las carreras</option>
                  {planes.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombreCorto}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">
                Archivo: PDF (máx. 5 MB) o Imagen JPG/PNG/WebP (máx. 2 MB)
              </label>
              <input
                type="file"
                accept=".pdf,application/pdf,.jpg,.jpeg,image/jpeg,.png,image/png,.webp,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">O URL externa</label>
              <input
                type="url"
                value={urlExterna}
                onChange={(e) => setUrlExterna(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={destacado}
                onChange={(e) => setDestacado(e.target.checked)}
              />
              Marcar como destacado
            </label>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
            >
              <Upload className="h-3.5 w-3.5" /> Publicar
            </button>
          </div>
        </form>
      )}

      <div className="siga-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
          <h3 className="font-display text-sm font-bold">Publicados ({docs.length})</h3>
          <button type="button" onClick={load} className="rounded-lg border border-[var(--border)] p-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="divide-y divide-[var(--border)]">
          {docs.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold">
                    {d.categoria}
                  </span>
                  {d.planNombre && (
                    <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                      {d.planNombre}
                    </span>
                  )}
                  {d.destacado && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600">
                      <Star className="h-3 w-3" /> Destacado
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs font-bold">{d.titulo}</p>
                {d.descripcion && <p className="text-[11px] text-[var(--text-muted)]">{d.descripcion}</p>}
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={d.storageMode === 'URL' ? d.urlExterna || d.archivoUrl : `${d.archivoUrl}?download=1`}
                  target={d.storageMode === 'URL' ? '_blank' : undefined}
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  {d.storageMode === 'URL' ? <ExternalLink className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                  {d.storageMode === 'URL' ? 'Abrir' : 'Descargar'}
                </a>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => handleDelete(d.id)}
                    className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                    aria-label="Eliminar"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/* 3. ABM DE CALENDARIO ACADÉMICO                                     */
/* ================================================================== */
function CalendarioAbmPanel({
  canEdit,
  notify,
}: {
  canEdit: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [eventos, setEventos] = useState<CalendarioEventoRow[]>([]);
  const [planes, setPlanes] = useState<PlanResumen[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [titulo, setTitulo] = useState('');
  const [tipo, setTipo] = useState<TipoEventoCalendario>('ACADEMICO');
  const [fechaInicio, setFechaInicio] = useState(new Date().toISOString().slice(0, 10));
  const [fechaFin, setFechaFin] = useState(new Date().toISOString().slice(0, 10));
  const [planId, setPlanId] = useState('');
  const [descripcion, setDescripcion] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [eRes, pRes] = await Promise.all([
        apiFetch<{ eventos: CalendarioEventoRow[] }>('/api/calendario-academico'),
        apiFetch<{ vigentes: PlanResumen[] }>('/api/planes'),
      ]);
      setEventos(eRes.eventos);
      setPlanes(pRes.vigentes);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando calendario académico', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/calendario-academico', {
        method: 'POST',
        body: JSON.stringify({
          titulo: titulo.trim(),
          tipo,
          fechaInicio,
          fechaFin: fechaFin || fechaInicio,
          planId: planId ? Number(planId) : null,
          descripcion: descripcion.trim() || null,
          todoElDia: true,
        }),
      });
      notify('Evento agregado al calendario académico.', 'success');
      setTitulo('');
      setDescripcion('');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando evento', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('¿Eliminar este evento del calendario académico?')) return;
    try {
      await apiFetch(`/api/calendario-academico/${id}`, { method: 'DELETE' });
      notify('Evento eliminado.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error eliminando evento', 'error');
    }
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="siga-card flex items-center gap-3 p-5">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Calendar className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-display text-xl font-bold">Calendario Académico Institucional</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Feriados, inicio y cierre de cuatrimestres, recesos, turnos de examen y jornadas (permiso RBAC: <code>calendario_academico:gestionar</code>).
          </p>
        </div>
      </div>

      {canEdit && (
        <form onSubmit={handleSubmit} className="siga-card space-y-4 p-5">
          <h3 className="font-display text-sm font-bold">Nuevo evento</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold">Título *</label>
              <input
                type="text"
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                required
                placeholder="Ej. Inicio de clases 2° Cuatrimestre"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Tipo</label>
              <select
                value={tipo}
                onChange={(e) => setTipo(e.target.value as TipoEventoCalendario)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              >
                {(Object.keys(EVENTO_TIPO_LABELS) as TipoEventoCalendario[]).map((k) => (
                  <option key={k} value={k}>
                    {EVENTO_TIPO_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Fecha Inicio *</label>
              <input
                type="date"
                value={fechaInicio}
                onChange={(e) => {
                  setFechaInicio(e.target.value);
                  if (!fechaFin || fechaFin < e.target.value) setFechaFin(e.target.value);
                }}
                required
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Fecha Fin</label>
              <input
                type="date"
                value={fechaFin}
                onChange={(e) => setFechaFin(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Carrera (opcional)</label>
              <select
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              >
                <option value="">Todas las carreras</option>
                {planes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombreCorto}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold">Descripción</label>
            <input
              type="text"
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
            >
              <Plus className="h-3.5 w-3.5" /> Agregar evento
            </button>
          </div>
        </form>
      )}

      <div className="siga-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
          <h3 className="font-display text-sm font-bold">Eventos registrados ({eventos.length})</h3>
          <button type="button" onClick={load} className="rounded-lg border border-[var(--border)] p-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="divide-y divide-[var(--border)]">
          {eventos.map((ev) => (
            <div key={ev.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                    {EVENTO_TIPO_LABELS[ev.tipo]}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)]">
                    {formatDateAR(ev.fechaInicio)}
                    {ev.fechaFin !== ev.fechaInicio ? ` → ${formatDateAR(ev.fechaFin)}` : ''}
                  </span>
                  {ev.planNombre && (
                    <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px]">
                      {ev.planNombre}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs font-bold">{ev.titulo}</p>
                {ev.descripcion && <p className="text-[11px] text-[var(--text-muted)]">{ev.descripcion}</p>}
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => handleDelete(ev.id)}
                  className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                  aria-label="Eliminar evento"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

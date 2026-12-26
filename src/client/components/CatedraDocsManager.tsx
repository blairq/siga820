import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Download,
  ExternalLink,
  FileText,
  Film,
  Link as LinkIcon,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  Youtube,
} from 'lucide-react';
import {
  apiFetch,
  apiUploadFormData,
  CatedraDocumentoRow,
  formatBytes,
  formatDateAR,
} from '../lib/api';

interface HorarioBloque {
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  aula: string;
  observacion: string;
}

interface Props {
  catedraId: number;
  catedraLabel: string;
  canManage: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const DIAS_OPTIONS = [
  { value: 1, label: 'Lunes' },
  { value: 2, label: 'Martes' },
  { value: 3, label: 'Miércoles' },
  { value: 4, label: 'Jueves' },
  { value: 5, label: 'Viernes' },
  { value: 6, label: 'Sábado' },
];

export function CatedraDocsManager({ catedraId, catedraLabel, canManage, notify }: Props) {
  const [docs, setDocs] = useState<CatedraDocumentoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Form state
  const [modo, setModo] = useState<'archivo' | 'url'>('archivo');
  const [titulo, setTitulo] = useState('');
  const [unidadTema, setUnidadTema] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [urlExterna, setUrlExterna] = useState('');
  const [file, setFile] = useState<File | null>(null);

  // Horarios estructurados
  const [bloques, setBloques] = useState<HorarioBloque[]>([]);
  const [savingHorarios, setSavingHorarios] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dRes, hRes] = await Promise.all([
        apiFetch<{ documentos: CatedraDocumentoRow[] }>(`/api/catedras/${catedraId}/documentos`),
        apiFetch<{
          bloques: Array<{
            diaSemana: number;
            horaInicio: string;
            horaFin: string;
            aula: string | null;
            observacion: string | null;
          }>;
        }>(`/api/catedras/${catedraId}/horarios`),
      ]);
      setDocs(dRes.documentos);
      setBloques(
        hRes.bloques.map((b) => ({
          diaSemana: b.diaSemana,
          horaInicio: b.horaInicio,
          horaFin: b.horaFin,
          aula: b.aula ?? '',
          observacion: b.observacion ?? '',
        })),
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando material de cátedra', 'error');
    } finally {
      setLoading(false);
    }
  }, [catedraId, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titulo.trim()) {
      notify('Ingresá un título para el material.', 'error');
      return;
    }
    if (modo === 'archivo' && !file) {
      notify('Seleccioná un archivo PDF (máx. 5 MB) o imagen JPG/PNG/WebP (máx. 2 MB).', 'error');
      return;
    }
    if (modo === 'url' && !urlExterna.trim()) {
      notify('Ingresá una URL válida (ej. YouTube, Google Drive o enlace web).', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('titulo', titulo.trim());
      if (unidadTema.trim()) fd.append('unidadTema', unidadTema.trim());
      if (descripcion.trim()) fd.append('descripcion', descripcion.trim());
      if (modo === 'archivo' && file) {
        fd.append('archivo', file);
      } else {
        fd.append('urlExterna', urlExterna.trim());
      }

      await apiUploadFormData(`/api/catedras/${catedraId}/documentos`, fd, 'POST');
      notify('Material de cátedra publicado correctamente.', 'success');
      setTitulo('');
      setUnidadTema('');
      setDescripcion('');
      setUrlExterna('');
      setFile(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error al subir material', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (docId: number) => {
    if (!window.confirm('¿Eliminar este material de la cátedra?')) return;
    try {
      await apiFetch(`/api/catedras/${catedraId}/documentos/${docId}`, { method: 'DELETE' });
      notify('Material eliminado.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error al eliminar', 'error');
    }
  };

  const handleSaveHorarios = async () => {
    setSavingHorarios(true);
    try {
      await apiFetch(`/api/catedras/${catedraId}/horarios`, {
        method: 'PUT',
        body: JSON.stringify({
          bloques: bloques.map((b) => ({
            diaSemana: b.diaSemana,
            horaInicio: b.horaInicio,
            horaFin: b.horaFin,
            aula: b.aula.trim() || null,
            observacion: b.observacion.trim() || null,
          })),
        }),
      });
      notify('Horarios de cursada actualizados en el calendario unificado.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando horarios', 'error');
    } finally {
      setSavingHorarios(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Formulario de carga de material */}
      {canManage && (
        <form onSubmit={handleSubmit} className="siga-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display text-sm font-bold">
                Subir Documentación de Cátedra — {catedraLabel}
              </h4>
              <p className="text-[11px] text-[var(--text-muted)]">
                Soporta PDF (máx. 5 MB), imágenes JPG/PNG/WebP (máx. 2 MB) y videos mediante enlace de YouTube.
              </p>
            </div>
            <div className="flex rounded-lg border border-[var(--border)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setModo('archivo')}
                className={`rounded-md px-3 py-1 font-semibold ${
                  modo === 'archivo'
                    ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Upload className="mr-1 inline h-3.5 w-3.5" /> PDF / Imagen
              </button>
              <button
                type="button"
                onClick={() => setModo('url')}
                className={`rounded-md px-3 py-1 font-semibold ${
                  modo === 'url'
                    ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Youtube className="mr-1 inline h-3.5 w-3.5" /> YouTube / Enlace
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Título *</label>
              <input
                type="text"
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                placeholder="Ej. Apunte Unidad 2 o Clase grabada"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Unidad / Tema</label>
              <input
                type="text"
                value={unidadTema}
                onChange={(e) => setUnidadTema(e.target.value)}
                placeholder="Ej. Unidad 1, TP N° 3, Bibliografía"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold">Descripción (opcional)</label>
            <input
              type="text"
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Indicaciones de lectura o consigna para los estudiantes"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>

          {modo === 'archivo' ? (
            <div>
              <label className="mb-1 block text-[11px] font-semibold">
                Archivo seguro: PDF (máx. 5 MB) o Imagen JPG/PNG/WebP (máx. 2 MB) *
              </label>
              <input
                type="file"
                accept=".pdf,application/pdf,.jpg,.jpeg,image/jpeg,.png,image/png,.webp,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
              {file && (
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Seleccionado: {file.name} ({formatBytes(file.size)})
                </p>
              )}
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[11px] font-semibold">
                URL de YouTube o enlace externo *
              </label>
              <input
                type="url"
                value={urlExterna}
                onChange={(e) => setUrlExterna(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... o enlace a Drive/web"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
            >
              {submitting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Publicar material
            </button>
          </div>
        </form>
      )}

      {/* Listado de materiales de la cátedra */}
      <div className="siga-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
          <h4 className="font-display text-sm font-bold">
            Material publicado ({docs.length})
          </h4>
          <button
            type="button"
            onClick={load}
            className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--surface)]"
            aria-label="Actualizar"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {docs.length === 0 ? (
          <p className="p-6 text-xs text-[var(--text-muted)]">
            Aún no hay documentación cargada en esta cátedra.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {docs.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                      {doc.tipoRecurso === 'YOUTUBE' ? (
                        <Youtube className="h-3 w-3" />
                      ) : doc.tipoRecurso === 'VIDEO' ? (
                        <Film className="h-3 w-3" />
                      ) : doc.tipoRecurso === 'ENLACE' ? (
                        <LinkIcon className="h-3 w-3" />
                      ) : (
                        <FileText className="h-3 w-3" />
                      )}
                      {doc.tipoRecurso}
                    </span>
                    {doc.unidadTema && (
                      <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                        {doc.unidadTema}
                      </span>
                    )}
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {formatDateAR(doc.createdAt)}
                      {doc.tamanoBytes > 0 ? ` · ${formatBytes(doc.tamanoBytes)}` : ''}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-bold">{doc.titulo}</p>
                  {doc.descripcion && (
                    <p className="text-[11px] text-[var(--text-muted)]">{doc.descripcion}</p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href={doc.storageMode === 'URL' ? doc.urlExterna || doc.archivoUrl : `${doc.archivoUrl}?download=1`}
                    target={doc.storageMode === 'URL' ? '_blank' : undefined}
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    {doc.storageMode === 'URL' ? (
                      <>
                        <ExternalLink className="h-3.5 w-3.5" /> Abrir
                      </>
                    ) : (
                      <>
                        <Download className="h-3.5 w-3.5" /> Descargar
                      </>
                    )}
                  </a>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => handleDelete(doc.id)}
                      className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                      aria-label="Eliminar material"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Editor de horarios estructurados para el calendario unificado */}
      {canManage && (
        <div className="siga-card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-[var(--accent)]" />
              <h4 className="font-display text-sm font-bold">
                Horarios de Cursada (Calendario Unificado)
              </h4>
            </div>
            <button
              type="button"
              onClick={() =>
                setBloques((prev) => [
                  ...prev,
                  { diaSemana: 1, horaInicio: '18:30', horaFin: '20:30', aula: '', observacion: '' },
                ])
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              <Plus className="h-3.5 w-3.5" /> Agregar día
            </button>
          </div>

          {bloques.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              Sin bloques estructurados. Agregá los días y horarios para que aparezcan en la grilla semanal de tus estudiantes.
            </p>
          ) : (
            <div className="space-y-2">
              {bloques.map((b, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12">
                  <select
                    value={b.diaSemana}
                    onChange={(e) =>
                      setBloques((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, diaSemana: Number(e.target.value) } : x)),
                      )
                    }
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs sm:col-span-3"
                  >
                    {DIAS_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={b.horaInicio}
                    onChange={(e) =>
                      setBloques((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, horaInicio: e.target.value } : x)),
                      )
                    }
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs sm:col-span-2"
                  />
                  <input
                    type="time"
                    value={b.horaFin}
                    onChange={(e) =>
                      setBloques((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, horaFin: e.target.value } : x)),
                      )
                    }
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs sm:col-span-2"
                  />
                  <input
                    type="text"
                    value={b.aula}
                    onChange={(e) =>
                      setBloques((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, aula: e.target.value } : x)),
                      )
                    }
                    placeholder="Aula / Taller"
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs sm:col-span-4"
                  />
                  <button
                    type="button"
                    onClick={() => setBloques((prev) => prev.filter((_, i) => i !== idx))}
                    className="flex items-center justify-center rounded-lg border border-rose-500/30 text-rose-600 hover:bg-rose-500/10 sm:col-span-1"
                    aria-label="Quitar bloque"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingHorarios}
              onClick={handleSaveHorarios}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-1.5 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
            >
              <Save className="h-3.5 w-3.5" /> Guardar horarios
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

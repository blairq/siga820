import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  GraduationCap,
  Link as LinkIcon,
  Play,
  RefreshCw,
  Search,
  Star,
  X,
  Youtube,
} from 'lucide-react';
import {
  apiFetch,
  CatedraDocumentoRow,
  DocumentoPortalRow,
  formatBytes,
  formatDateAR,
  ProgramaMateriaRow,
  TipoRecursoDoc,
} from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';

interface CatedraConDocs {
  catedraId: number;
  estadoCursada: string;
  cicloLectivo: number;
  comision: string;
  horario: string | null;
  aula: string | null;
  planCodigo: string;
  planNombre: string;
  materiaId: number;
  materiaNumero: number;
  materiaNombre: string;
  materiaAnio: number;
  documentos: CatedraDocumentoRow[];
}

interface EstudianteDocResponse {
  institucional: DocumentoPortalRow[];
  academica: DocumentoPortalRow[];
  programas: ProgramaMateriaRow[];
  catedras: CatedraConDocs[];
}

type SubTab = 'catedras' | 'institucional' | 'academica';

interface MediaPreview {
  titulo: string;
  tipo: 'YOUTUBE' | 'VIDEO';
  url: string;
  youtubeId?: string | null;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

function ResourceBadge({ tipo }: { tipo: TipoRecursoDoc | 'ARCHIVO' | 'URL' }) {
  switch (tipo) {
    case 'YOUTUBE':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
          <Youtube className="h-3 w-3" /> YouTube
        </span>
      );
    case 'VIDEO':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/15 px-2 py-0.5 text-[11px] font-bold text-purple-700 dark:text-purple-300">
          <Film className="h-3 w-3" /> Video
        </span>
      );
    case 'PDF':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300">
          <FileText className="h-3 w-3" /> PDF
        </span>
      );
    case 'ENLACE':
    case 'URL':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
          <LinkIcon className="h-3 w-3" /> Enlace
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
          <FileText className="h-3 w-3" /> Archivo
        </span>
      );
  }
}

export function DocumentacionEstudianteTab({ notify }: Props) {
  const hashRoute = useHashRoute();
  const [data, setData] = useState<EstudianteDocResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTabState] = useState<SubTab>(() => {
    const seg =
      hashRoute.segments[0] === 'documentacion' ? hashRoute.segments[1] : hashRoute.segments[2];
    return seg === 'institucional' || seg === 'academica' || seg === 'catedras' ? seg : 'catedras';
  });
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<MediaPreview | null>(null);

  const setSubTab = useCallback((next: SubTab) => {
    setSubTabState(next);
    navigateHash(`/documentacion/${next}`);
  }, []);

  useEffect(() => {
    if (hashRoute.segments[0] === 'documentacion') {
      const seg = hashRoute.segments[1];
      if (seg === 'catedras' || seg === 'institucional' || seg === 'academica') {
        setSubTabState(seg);
      } else {
        navigateHash(`/documentacion/${subTab}`, { replace: true });
      }
    }
  }, [hashRoute.segments, subTab]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<EstudianteDocResponse>('/api/estudiante/documentacion');
      setData(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando documentación', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const q = query.trim().toLowerCase();

  const filteredInstitucional = useMemo(() => {
    if (!data) return [];
    if (!q) return data.institucional;
    return data.institucional.filter(
      (d) =>
        d.titulo.toLowerCase().includes(q) ||
        d.categoria.toLowerCase().includes(q) ||
        (d.descripcion ?? '').toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredAcademica = useMemo(() => {
    if (!data) return [];
    if (!q) return data.academica;
    return data.academica.filter(
      (d) =>
        d.titulo.toLowerCase().includes(q) ||
        d.categoria.toLowerCase().includes(q) ||
        (d.descripcion ?? '').toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredProgramas = useMemo(() => {
    if (!data) return [];
    if (!q) return data.programas;
    return data.programas.filter(
      (p) =>
        p.titulo.toLowerCase().includes(q) ||
        p.materiaNombre.toLowerCase().includes(q) ||
        p.planNombre.toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredCatedras = useMemo(() => {
    if (!data) return [];
    if (!q) return data.catedras;
    return data.catedras
      .map((cat) => ({
        ...cat,
        documentos: cat.documentos.filter(
          (d) =>
            d.titulo.toLowerCase().includes(q) ||
            (d.unidadTema ?? '').toLowerCase().includes(q) ||
            (d.descripcion ?? '').toLowerCase().includes(q) ||
            cat.materiaNombre.toLowerCase().includes(q),
        ),
      }))
      .filter(
        (cat) => cat.materiaNombre.toLowerCase().includes(q) || cat.documentos.length > 0,
      );
  }, [data, q]);

  const totalCatedraDocs = useMemo(
    () => (data?.catedras ?? []).reduce((acc, c) => acc + c.documentos.length, 0),
    [data],
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[var(--text-muted)]">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
        Cargando biblioteca y documentación...
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Encabezado y buscador */}
      <div className="siga-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
            Centro de Documentación · ISET N° 820
          </p>
          <h2 className="font-display text-xl font-bold text-[var(--text)]">
            Documentación Institucional, Académica y de tus Cátedras
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Descargá reglamentos, programas oficiales y el material subido por los docentes de tus materias.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar documento, materia o unidad..."
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 pl-9 pr-3 text-xs"
          />
        </div>
      </div>

      {/* Sub-tabs ordenados */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSubTab('catedras')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'catedras'
              ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          <BookOpen className="h-4 w-4" />
          Mis Cátedras ({totalCatedraDocs})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('institucional')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'institucional'
              ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          <Building2 className="h-4 w-4" />
          Institucional ({data?.institucional.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('academica')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'academica'
              ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          <GraduationCap className="h-4 w-4" />
          Académica y Programas ({(data?.academica.length ?? 0) + (data?.programas.length ?? 0)})
        </button>
      </div>

      {/* TAB 1: MIS CÁTEDRAS */}
      {subTab === 'catedras' && (
        <div className="space-y-5">
          {filteredCatedras.length === 0 ? (
            <div className="siga-card p-8 text-center">
              <FolderOpen className="mx-auto mb-2 h-8 w-8 text-[var(--text-muted)]" />
              <p className="text-sm font-semibold">No tenés cátedras con documentación disponible.</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Cuando te inscribas a una cursada y el docente cargue apuntes, PDFs o videos, aparecerán ordenados aquí.
              </p>
            </div>
          ) : (
            filteredCatedras.map((cat) => (
              <div key={cat.catedraId} className="siga-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                        {cat.materiaAnio}° Año · UC {cat.materiaNumero}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {cat.planNombre} · Comisión {cat.comision} ({cat.cicloLectivo})
                      </span>
                    </div>
                    <h3 className="mt-1 font-display text-base font-bold text-[var(--text)]">
                      {cat.materiaNombre}
                    </h3>
                  </div>
                  {cat.horario && (
                    <span className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                      {cat.horario} {cat.aula ? `· ${cat.aula}` : ''}
                    </span>
                  )}
                </div>

                {cat.documentos.length === 0 ? (
                  <p className="px-5 py-6 text-xs text-[var(--text-muted)]">
                    El docente todavía no subió material para esta cátedra.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {cat.documentos.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-[var(--bg-subtle)]/50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <ResourceBadge tipo={doc.tipoRecurso} />
                            {doc.unidadTema && (
                              <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                                {doc.unidadTema}
                              </span>
                            )}
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {formatDateAR(doc.createdAt)}
                              {doc.tamanoBytes > 0 ? ` · ${formatBytes(doc.tamanoBytes)}` : ''}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-bold text-[var(--text)]">{doc.titulo}</p>
                          {doc.descripcion && (
                            <p className="mt-0.5 text-xs text-[var(--text-muted)]">{doc.descripcion}</p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {doc.tipoRecurso === 'YOUTUBE' && doc.youtubeId && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreview({
                                  titulo: doc.titulo,
                                  tipo: 'YOUTUBE',
                                  url: doc.urlExterna || doc.archivoUrl,
                                  youtubeId: doc.youtubeId,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                            >
                              <Play className="h-3.5 w-3.5" /> Ver video
                            </button>
                          )}

                          {doc.tipoRecurso === 'VIDEO' && doc.storageMode !== 'URL' && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreview({
                                  titulo: doc.titulo,
                                  tipo: 'VIDEO',
                                  url: doc.archivoUrl,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-purple-700"
                            >
                              <Play className="h-3.5 w-3.5" /> Reproducir
                            </button>
                          )}

                          {doc.storageMode === 'URL' ? (
                            <a
                              href={doc.urlExterna || doc.archivoUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                            >
                              <ExternalLink className="h-3.5 w-3.5" /> Abrir enlace
                            </a>
                          ) : (
                            <a
                              href={`${doc.archivoUrl}?download=1`}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                            >
                              <Download className="h-3.5 w-3.5" /> Descargar
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 2: DOCUMENTACIÓN INSTITUCIONAL */}
      {subTab === 'institucional' && (
        <div className="siga-card divide-y divide-[var(--border)]">
          {filteredInstitucional.length === 0 ? (
            <p className="p-8 text-center text-xs text-[var(--text-muted)]">
              No hay documentación institucional publicada aún.
            </p>
          ) : (
            filteredInstitucional.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-[var(--bg-subtle)]/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ResourceBadge tipo={doc.tipoRecurso} />
                    <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                      {doc.categoria}
                    </span>
                    {doc.destacado && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                        <Star className="h-3 w-3" /> Destacado
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm font-bold text-[var(--text)]">{doc.titulo}</p>
                  {doc.descripcion && (
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">{doc.descripcion}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {doc.storageMode === 'URL' ? (
                    <a
                      href={doc.urlExterna || doc.archivoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Abrir
                    </a>
                  ) : (
                    <>
                      <a
                        href={doc.archivoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Ver
                      </a>
                      <a
                        href={`${doc.archivoUrl}?download=1`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                      >
                        <Download className="h-3.5 w-3.5" /> Descargar
                      </a>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: DOCUMENTACIÓN ACADÉMICA + PROGRAMAS */}
      {subTab === 'academica' && (
        <div className="space-y-6">
          <div className="siga-card overflow-hidden">
            <div className="border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
              <h3 className="font-display text-sm font-bold">
                Documentación Académica ({filteredAcademica.length})
              </h3>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {filteredAcademica.length === 0 ? (
                <p className="p-6 text-xs text-[var(--text-muted)]">
                  Sin documentos académicos publicados.
                </p>
              ) : (
                filteredAcademica.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <ResourceBadge tipo={doc.tipoRecurso} />
                        <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                          {doc.categoria}
                        </span>
                        {doc.planNombre && (
                          <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                            {doc.planNombre}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm font-bold">{doc.titulo}</p>
                      {doc.descripcion && (
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">{doc.descripcion}</p>
                      )}
                    </div>
                    <a
                      href={doc.storageMode === 'URL' ? doc.urlExterna || doc.archivoUrl : `${doc.archivoUrl}?download=1`}
                      target={doc.storageMode === 'URL' ? '_blank' : undefined}
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {doc.storageMode === 'URL' ? 'Abrir' : 'Descargar'}
                    </a>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="siga-card overflow-hidden">
            <div className="border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
              <h3 className="font-display text-sm font-bold">
                Programas Oficiales de Materias ({filteredProgramas.length})
              </h3>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {filteredProgramas.length === 0 ? (
                <p className="p-6 text-xs text-[var(--text-muted)]">
                  No hay programas vigentes cargados para tu plan de estudios todavía.
                </p>
              ) : (
                filteredProgramas.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                          {p.materiaAnio}° Año · UC {p.materiaNumero}
                        </span>
                        <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                          Ciclo {p.cicloLectivo}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-bold">
                        {p.materiaNombre} — <span className="font-normal">{p.titulo}</span>
                      </p>
                      {p.descripcion && (
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">{p.descripcion}</p>
                      )}
                    </div>
                    <a
                      href={p.storageMode === 'URL' ? p.urlExterna || p.archivoUrl : `${p.archivoUrl}?download=1`}
                      target={p.storageMode === 'URL' ? '_blank' : undefined}
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                    >
                      <Download className="h-3.5 w-3.5" /> Descargar PDF
                    </a>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de reproducción de Video / YouTube */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
              <h3 className="truncate font-display text-sm font-bold">{preview.titulo}</h3>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-lg p-1.5 hover:bg-[var(--bg-subtle)]"
                aria-label="Cerrar reproductor"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              {preview.tipo === 'YOUTUBE' && preview.youtubeId ? (
                <iframe
                  src={`https://www.youtube-nocookie.com/embed/${preview.youtubeId}`}
                  title={preview.titulo}
                  className="h-full w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : (
                <video src={preview.url} controls autoPlay className="h-full w-full" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

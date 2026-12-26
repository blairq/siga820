import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  apiFetch,
  apiUploadFormData,
  formatAula,
  formatBytes,
  formatDateAR,
  formatDni,
  PlanDetalle,
  PlanResumen,
} from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';
import { SearchableSelect } from './SearchableSelect';
import { DocumentScannerModal } from './DocumentScannerModal';
import { UploadProgressPanel } from './UploadProgressPanel';
import { ResumableUploader, type ResumableUploadState } from '../lib/resumable-upload';

interface MesaListRow {
  id: number;
  planId: number;
  planCodigo: string;
  planNombre: string;
  materiaId: number;
  materiaNumero: number;
  materiaNombre: string;
  materiaAnio: number;
  cicloLectivo: number;
  llamado: string;
  fecha: string;
  hora: string | null;
  aula: string | null;
  presidenteNombre: string | null;
  vocal1Nombre: string | null;
  vocal2Nombre: string | null;
  libro: string | null;
  folio: string | null;
  estado: 'ABIERTA' | 'CERRADA' | 'SUSPENDIDA';
  diasLimiteInscripcion?: number;
  diasLimiteBaja?: number;
  fechaLimiteInscripcion?: string;
  fechaLimiteBaja?: string;
  esMiMesa?: boolean;
  esTribunal?: boolean;
  inscriptosCount: number;
  rindieronCount: number;
  actasCount: number;
  puedeGestionar: boolean;
  puedeConfigurarPlazos?: boolean;
  puedeCargarActa: boolean;
}

interface MesaDetalleResponse {
  mesa: {
    id: number;
    planId: number;
    planCodigo: string;
    planNombre: string;
    materiaId: number;
    materiaNumero: number;
    materiaNombre: string;
    materiaAnio: number;
    cicloLectivo: number;
    llamado: string;
    fecha: string;
    hora: string | null;
    aula: string | null;
    presidenteNombre: string | null;
    vocal1Nombre: string | null;
    vocal2Nombre: string | null;
    libro: string | null;
    folio: string | null;
    estado: 'ABIERTA' | 'CERRADA' | 'SUSPENDIDA';
  };
  permisos: {
    puedeGestionar: boolean;
    puedeCargarActa: boolean;
    puedeCargarNotas: boolean;
  };
  alumnos: Array<{
    inscripcionId: number | null;
    estudianteId: number;
    dni: string;
    apellido: string;
    nombre: string;
    nombreCompleto: string;
    condicionMesa: string;
    estadoInscripcion: string;
    resultadoId: number | null;
    asistencia: string | null;
    nota: number | null;
    condicionResultado: string | null;
    calificacionId: number | null;
    observaciones: string | null;
  }>;
  actas: Array<{
    id: number;
    numeroActa: string | null;
    libro: string | null;
    folio: string | null;
    nombreArchivo: string;
    mimeType: string;
    tamanoBytes: number;
    storageMode: string;
    observaciones: string | null;
    subidoPorNombre: string | null;
    archivoUrl: string;
    createdAt: string;
  }>;
}

interface CoordinadorRow {
  id: number;
  usuarioId: number;
  usuarioNombre: string;
  usuarioEmail: string;
  planId: number;
  planNombre: string;
}

interface Props {
  isAdmin: boolean;
  canManageGlobal: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function MesasFinalView({ isAdmin, canManageGlobal, notify }: Props) {
  const hashRoute = useHashRoute();
  const [mesas, setMesas] = useState<MesaListRow[]>([]);
  const [planes, setPlanes] = useState<PlanResumen[]>([]);
  const [misPlanesCoord, setMisPlanesCoord] = useState<number[]>([]);
  const [coordinadores, setCoordinadores] = useState<CoordinadorRow[]>([]);
  const [usuarios, setUsuarios] = useState<Array<{ id: number; nombre: string; email: string; rol: string }>>([]);
  const [docentes, setDocentes] = useState<Array<{ id: number; nombreCompleto: string }>>([]);
  const [loading, setLoading] = useState(true);

  // Filtros
  const [planFilter, setPlanFilter] = useState('');
  const [materiaFilter, setMateriaFilter] = useState('');
  const [estadoFilter, setEstadoFilter] = useState('');
  const [onlyMyMesas, setOnlyMyMesas] = useState(false);
  const [onlyMissingActa, setOnlyMissingActa] = useState(false);

  // Mesa seleccionada (#/mesas/<id>)
  const [selectedMesaId, setSelectedMesaId] = useState<number | null>(() => {
    const idSeg =
      hashRoute.segments[0] === 'mesas'
        ? hashRoute.segments[1]
        : hashRoute.segments[1] === 'mesas'
          ? hashRoute.segments[2]
          : undefined;
    if (idSeg) {
      const n = Number.parseInt(idSeg, 10);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    return null;
  });
  const [detalle, setDetalle] = useState<MesaDetalleResponse | null>(null);
  const [loadingDet, setLoadingDet] = useState(false);

  // Modal Nueva Mesa
  const [newOpen, setNewOpen] = useState(false);
  const [newPlanCodigo, setNewPlanCodigo] = useState('');
  const [newPlanDetalle, setNewPlanDetalle] = useState<PlanDetalle | null>(null);
  const [newMateriaId, setNewMateriaId] = useState('');
  const [newLlamado, setNewLlamado] = useState('1° Llamado — Turno Ordinario');
  const [newFecha, setNewFecha] = useState(new Date().toISOString().slice(0, 10));
  const [newHora, setNewHora] = useState('18:30');
  const [newAula, setNewAula] = useState('');
  const [newPresId, setNewPresId] = useState('');
  const [newVoc1Id, setNewVoc1Id] = useState('');
  const [newVoc2Id, setNewVoc2Id] = useState('');
  const [newDiasInsc, setNewDiasInsc] = useState('2');
  const [newDiasBaja, setNewDiasBaja] = useState('1');
  const [newLibro, setNewLibro] = useState('');
  const [newFolio, setNewFolio] = useState('');
  const [savingMesa, setSavingMesa] = useState(false);

  // Modal Resultado Alumno
  const [resTarget, setResTarget] = useState<MesaDetalleResponse['alumnos'][number] | null>(null);
  const [resAsistencia, setResAsistencia] = useState<'PRESENTE' | 'AUSENTE'>('PRESENTE');
  const [resCondicion, setResCondicion] = useState<'Final' | 'Libre' | 'Desaprobada' | 'Ausente'>('Final');
  const [resNota, setResNota] = useState('7');
  const [resObs, setResObs] = useState('');
  const [savingRes, setSavingRes] = useState(false);

  // Escáner / Subida de Acta
  const [scannerOpen, setScannerOpen] = useState(false);
  const [actaNumero, setActaNumero] = useState('');
  const [actaLibro, setActaLibro] = useState('');
  const [actaFolio, setActaFolio] = useState('');
  const [uploadingActa, setUploadingActa] = useState(false);
  const [actaUploadState, setActaUploadState] = useState<ResumableUploadState | null>(null);
  const actaUploaderRef = useRef<ResumableUploader | null>(null);

  // Asignar coordinador (solo Admin)
  const [coordUserId, setCoordUserId] = useState('');
  const [coordPlanId, setCoordPlanId] = useState('');

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, pRes, cRes, dRes] = await Promise.all([
        apiFetch<{ mesas: MesaListRow[]; misPlanesCoordinados: number[] }>('/api/mesas-final'),
        apiFetch<{ vigentes: PlanResumen[]; planes: PlanResumen[] }>('/api/planes'),
        apiFetch<{ coordinadores: CoordinadorRow[] }>('/api/coordinadores'),
        isAdmin || canManageGlobal
          ? apiFetch<{ docentes: Array<{ id: number; nombreCompleto: string }> }>('/api/admin/docentes').catch(
              () => ({ docentes: [] }),
            )
          : Promise.resolve({ docentes: [] as Array<{ id: number; nombreCompleto: string }> }),
      ]);
      setMesas(mRes.mesas);
      setMisPlanesCoord(mRes.misPlanesCoordinados ?? []);
      const pList = pRes.vigentes.length > 0 ? pRes.vigentes : pRes.planes;
      setPlanes(pList);
      setCoordinadores(cRes.coordinadores);
      setDocentes(dRes.docentes);

      if (pList.length > 0 && !newPlanCodigo) {
        const firstAllowed =
          !canManageGlobal && mRes.misPlanesCoordinados.length > 0
            ? pList.find((p) => mRes.misPlanesCoordinados.includes(p.id)) ?? pList[0]
            : pList[0];
        setNewPlanCodigo(firstAllowed.codigo);
        setCoordPlanId(String(pList[0].id));
      }

      if (isAdmin) {
        const uRes = await apiFetch<{
          usuarios: Array<{ id: number; nombre: string; email: string; rol: string }>;
        }>('/api/admin/usuarios').catch(() => ({ usuarios: [] }));
        setUsuarios(uRes.usuarios);
        if (uRes.usuarios.length > 0 && !coordUserId) {
          const doc = uRes.usuarios.find((u) => u.rol === 'DOCENTE') ?? uRes.usuarios[0];
          setCoordUserId(String(doc.id));
        }
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando mesas de final', 'error');
    } finally {
      setLoading(false);
    }
  }, [canManageGlobal, coordUserId, isAdmin, newPlanCodigo, notify]);

  const loadDetalle = useCallback(
    async (id: number) => {
      setLoadingDet(true);
      try {
        const res = await apiFetch<MesaDetalleResponse>(`/api/mesas-final/${id}/detalle`);
        setDetalle(res);
        setActaLibro(res.mesa.libro ?? '');
        setActaFolio(res.mesa.folio ?? '');
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Error cargando detalle de mesa', 'error');
        setDetalle(null);
      } finally {
        setLoadingDet(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (hashRoute.segments[0] === 'mesas') {
      const n = hashRoute.segments[1] ? Number.parseInt(hashRoute.segments[1], 10) : NaN;
      setSelectedMesaId(Number.isFinite(n) && n > 0 ? n : null);
    }
  }, [hashRoute.segments]);

  useEffect(() => {
    if (selectedMesaId) loadDetalle(selectedMesaId);
    else setDetalle(null);
  }, [selectedMesaId, loadDetalle]);

  useEffect(() => {
    if (!newPlanCodigo) return;
    apiFetch<PlanDetalle>(`/api/planes/${encodeURIComponent(newPlanCodigo)}`)
      .then((d) => {
        setNewPlanDetalle(d);
        if (d.materias.length > 0) setNewMateriaId(String(d.materias[0].id));
      })
      .catch(() => setNewPlanDetalle(null));
  }, [newPlanCodigo]);

  const openMesa = (id: number) => {
    setSelectedMesaId(id);
    navigateHash(`/mesas/${id}`);
  };

  const closeMesa = () => {
    setSelectedMesaId(null);
    navigateHash('/mesas');
  };

  const canCreateAnyMesa = canManageGlobal || misPlanesCoord.length > 0;

  const selectablePlanesForNew = useMemo(() => {
    if (canManageGlobal) return planes;
    return planes.filter((p) => misPlanesCoord.includes(p.id));
  }, [canManageGlobal, misPlanesCoord, planes]);

  const materiasInMesas = useMemo(() => {
    const m = new Map<number, string>();
    for (const row of mesas) {
      if (!planFilter || String(row.planId) === planFilter) {
        m.set(row.materiaId, `UC ${row.materiaNumero} — ${row.materiaNombre}`);
      }
    }
    return Array.from(m.entries());
  }, [mesas, planFilter]);

  const filteredMesas = useMemo(
    () =>
      mesas.filter(
        (m) =>
          (!planFilter || String(m.planId) === planFilter) &&
          (!materiaFilter || String(m.materiaId) === materiaFilter) &&
          (!estadoFilter || m.estado === estadoFilter) &&
          (!onlyMyMesas || m.esMiMesa) &&
          (!onlyMissingActa || m.actasCount === 0),
      ),
    [mesas, planFilter, materiaFilter, estadoFilter, onlyMyMesas, onlyMissingActa],
  );

  const handleCreateMesa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMateriaId) return;
    setSavingMesa(true);
    try {
      await apiFetch('/api/mesas-final', {
        method: 'POST',
        body: JSON.stringify({
          materiaId: Number(newMateriaId),
          llamado: newLlamado.trim(),
          fecha: newFecha,
          hora: newHora || null,
          aula: newAula.trim() || null,
          presidenteId: newPresId ? Number(newPresId) : null,
          vocal1Id: newVoc1Id ? Number(newVoc1Id) : null,
          vocal2Id: newVoc2Id ? Number(newVoc2Id) : null,
          diasLimiteInscripcion: Number(newDiasInsc) >= 0 ? Number(newDiasInsc) : 2,
          diasLimiteBaja: Number(newDiasBaja) >= 0 ? Number(newDiasBaja) : 1,
          libro: newLibro.trim() || null,
          folio: newFolio.trim() || null,
          estado: 'ABIERTA',
        }),
      });
      notify('Fecha de final habilitada. Los alumnos ya pueden verla e inscribirse.', 'success');
      setNewOpen(false);
      await loadList();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creando fecha de final', 'error');
    } finally {
      setSavingMesa(false);
    }
  };

  const handleToggleEstado = async (mesa: { id: number; estado: string }) => {
    const next = mesa.estado === 'ABIERTA' ? 'CERRADA' : 'ABIERTA';
    try {
      await apiFetch(`/api/mesas-final/${mesa.id}`, {
        method: 'PUT',
        body: JSON.stringify({ estado: next }),
      });
      notify(`Mesa marcada como ${next}.`, 'success');
      await loadList();
      if (selectedMesaId === mesa.id) await loadDetalle(mesa.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error actualizando estado', 'error');
    }
  };

  const handleUploadActaFile = async (file: File) => {
    if (!selectedMesaId) return;
    setUploadingActa(true);
    const uploader = new ResumableUploader({
      file,
      target: 'acta_final',
      metadata: {
        mesaId: selectedMesaId,
        numeroActa: actaNumero.trim() || undefined,
        libro: actaLibro.trim() || undefined,
        folio: actaFolio.trim() || undefined,
      },
      onState: setActaUploadState,
    });
    actaUploaderRef.current = uploader;
    try {
      await uploader.startOrResume();
      notify('Acta de examen final verificada (SHA-256) y guardada correctamente.', 'success');
      setActaNumero('');
      await loadDetalle(selectedMesaId);
      await loadList();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        notify(
          err instanceof Error
            ? `${err.message} Podés reanudar sin volver a escanear el acta.`
            : 'Error subiendo acta. Podés reanudar sin volver a escanear.',
          'error',
        );
      }
    } finally {
      setUploadingActa(false);
    }
  };

  const handleResumeActaUpload = async () => {
    if (!actaUploaderRef.current || !selectedMesaId) return;
    setUploadingActa(true);
    try {
      await actaUploaderRef.current.startOrResume();
      notify('Subida del acta reanudada y completada (SHA-256 verificado).', 'success');
      setActaNumero('');
      await loadDetalle(selectedMesaId);
      await loadList();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        notify(err instanceof Error ? err.message : 'Error reanudando acta', 'error');
      }
    } finally {
      setUploadingActa(false);
    }
  };

  const handleSaveResultado = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resTarget || !selectedMesaId) return;
    setSavingRes(true);
    try {
      const isAus = resAsistencia === 'AUSENTE' || resCondicion === 'Ausente';
      await apiFetch(`/api/mesas-final/${selectedMesaId}/resultados`, {
        method: 'POST',
        body: JSON.stringify({
          estudianteId: resTarget.estudianteId,
          asistencia: isAus ? 'AUSENTE' : 'PRESENTE',
          condicion: isAus ? 'Ausente' : resCondicion,
          nota: isAus ? null : Number(resNota),
          observaciones: resObs.trim() || null,
        }),
      });
      notify(`Resultado registrado para ${resTarget.nombreCompleto}.`, 'success');
      setResTarget(null);
      await loadDetalle(selectedMesaId);
      await loadList();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando resultado', 'error');
    } finally {
      setSavingRes(false);
    }
  };

  /* ================= DETALLE DE UNA FECHA DE FINAL ================= */
  if (selectedMesaId) {
    return (
      <div className="space-y-6 animate-fade-up">
        <div className="siga-card flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={closeMesa}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              <ArrowLeft className="h-4 w-4" /> Volver a Mesas
            </button>
            <div>
              <p className="font-mono text-[11px] font-bold uppercase text-[var(--accent)]">
                {detalle?.mesa.planNombre} · {detalle?.mesa.llamado} · {formatDateAR(detalle?.mesa.fecha)}
                {detalle?.mesa.hora ? ` ${detalle.mesa.hora} hs` : ''}
              </p>
              <h2 className="font-display text-xl font-bold">
                {detalle ? `UC ${detalle.mesa.materiaNumero}. ${detalle.mesa.materiaNombre}` : 'Cargando...'}
              </h2>
              {detalle?.mesa.presidenteNombre && (
                <p className="text-xs text-[var(--text-muted)]">
                  Tribunal: {detalle.mesa.presidenteNombre}
                  {detalle.mesa.vocal1Nombre ? ` / ${detalle.mesa.vocal1Nombre}` : ''}
                  {detalle.mesa.aula ? ` · ${formatAula(detalle.mesa.aula)}` : ''}
                </p>
              )}
            </div>
          </div>

          {detalle && (
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  detalle.mesa.estado === 'ABIERTA'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                }`}
              >
                {detalle.mesa.estado}
              </span>
              {detalle.permisos.puedeGestionar && (
                <button
                  type="button"
                  onClick={() => handleToggleEstado(detalle.mesa)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                >
                  {detalle.mesa.estado === 'ABIERTA' ? (
                    <>
                      <Lock className="h-3.5 w-3.5" /> Cerrar mesa
                    </>
                  ) : (
                    <>
                      <Unlock className="h-3.5 w-3.5" /> Reabrir mesa
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {loadingDet || !detalle ? (
          <div className="flex items-center justify-center py-16 text-sm text-[var(--text-muted)]">
            <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
            Cargando nómina y actas...
          </div>
        ) : (
          <>
            {/* ACTAS ESCANEADAS DE ESTA FECHA DE FINAL */}
            <div className="siga-card space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 font-display text-base font-bold">
                    <FileText className="h-4.5 w-4.5 text-[var(--accent)]" />
                    Actas de Examen Final ({detalle.actas.length})
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Escaneá el acta firmada con la cámara del celular (PDF automático) o subí un archivo PDF/imagen.
                  </p>
                </div>

                {detalle.permisos.puedeCargarActa && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={uploadingActa}
                      onClick={() => setScannerOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                    >
                      <Camera className="h-4 w-4" /> Escanear Acta con Cámara (PDF)
                    </button>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-xs font-semibold hover:border-[var(--accent)]">
                      <Upload className="h-3.5 w-3.5" /> Subir PDF/Imagen
                      <input
                        type="file"
                        accept=".pdf,application/pdf,.jpg,.jpeg,image/jpeg,.png,image/png,.webp,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadActaFile(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>

              <UploadProgressPanel
                state={actaUploadState}
                onPause={() => actaUploaderRef.current?.pause()}
                onResume={() => void handleResumeActaUpload()}
                onCancel={() => void actaUploaderRef.current?.cancel()}
              />

              {detalle.permisos.puedeCargarActa && (
                <div className="grid gap-2.5 sm:grid-cols-3">
                  <input
                    type="text"
                    value={actaNumero}
                    onChange={(e) => setActaNumero(e.target.value)}
                    placeholder="N° de Acta (opcional)"
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={actaLibro}
                    onChange={(e) => setActaLibro(e.target.value)}
                    placeholder="Libro (ej. L-14)"
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={actaFolio}
                    onChange={(e) => setActaFolio(e.target.value)}
                    placeholder="Folio (ej. F-204)"
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs"
                  />
                </div>
              )}

              {detalle.actas.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--text-muted)]">
                  Aún no hay actas escaneadas para esta fecha de final.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
                  {detalle.actas.map((a) => (
                    <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <p className="text-xs font-bold">
                          {a.nombreArchivo}{' '}
                          {a.numeroActa && (
                            <span className="ml-1 rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)]">
                              Acta {a.numeroActa}
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {a.libro ? `Libro ${a.libro}` : ''} {a.folio ? `· Folio ${a.folio}` : ''} ·{' '}
                          {formatBytes(a.tamanoBytes)} · Subida por {a.subidoPorNombre ?? 'Docente'} ({formatDateAR(a.createdAt)})
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={a.archivoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Ver
                        </a>
                        <a
                          href={`${a.archivoUrl}?download=1`}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-2.5 py-1.5 text-xs font-bold text-white dark:bg-[#0D9488]"
                        >
                          <Download className="h-3.5 w-3.5" /> Descargar
                        </a>
                        {detalle.permisos.puedeCargarActa && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm('¿Eliminar esta acta?')) return;
                              await apiFetch(`/api/actas-final/${a.id}`, { method: 'DELETE' });
                              notify('Acta eliminada.', 'info');
                              await loadDetalle(selectedMesaId);
                              await loadList();
                            }}
                            className="rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10"
                            aria-label="Eliminar acta"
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

            {/* NÓMINA DE ALUMNOS INSCRIPTOS / QUE RINDIERON EN ESTA FECHA */}
            <div className="siga-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
                <h3 className="flex items-center gap-2 font-display text-sm font-bold">
                  <Users className="h-4 w-4 text-[var(--accent)]" />
                  Alumnos de esta Fecha de Final ({detalle.alumnos.length})
                </h3>
              </div>

              {detalle.alumnos.length === 0 ? (
                <p className="p-6 text-xs text-[var(--text-muted)]">
                  Todavía no hay alumnos inscriptos en esta fecha de examen final.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[11px] uppercase text-[var(--text-muted)]">
                        <th className="px-4 py-2.5">Estudiante</th>
                        <th className="px-4 py-2.5">DNI</th>
                        <th className="px-4 py-2.5">Condición Mesa</th>
                        <th className="px-4 py-2.5">Asistencia</th>
                        <th className="px-4 py-2.5">Resultado / Nota</th>
                        {detalle.permisos.puedeCargarNotas && (
                          <th className="px-4 py-2.5 text-right">Acción</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {detalle.alumnos.map((al) => (
                        <tr key={al.estudianteId}>
                          <td className="px-4 py-2.5 font-semibold">{al.nombreCompleto}</td>
                          <td className="px-4 py-2.5 font-mono text-[var(--text-muted)]">
                            {formatDni(al.dni)}
                          </td>
                          <td className="px-4 py-2.5">{al.condicionMesa}</td>
                          <td className="px-4 py-2.5">
                            <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-bold">
                              {al.asistencia ?? al.estadoInscripcion}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono font-bold">
                            {al.condicionResultado ? (
                              <span>
                                {al.condicionResultado}
                                {al.nota !== null ? ` (${al.nota})` : ''}
                              </span>
                            ) : (
                              <span className="font-sans text-[11px] font-normal text-[var(--text-muted)]">
                                Pendiente
                              </span>
                            )}
                          </td>
                          {detalle.permisos.puedeCargarNotas && (
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setResTarget(al);
                                  setResAsistencia((al.asistencia as 'PRESENTE' | 'AUSENTE') ?? 'PRESENTE');
                                  setResCondicion(
                                    (al.condicionResultado as 'Final' | 'Libre' | 'Desaprobada' | 'Ausente') ??
                                      (al.condicionMesa === 'LIBRE' ? 'Libre' : 'Final'),
                                  );
                                  setResNota(al.nota !== null ? String(al.nota) : '7');
                                  setResObs(al.observaciones ?? '');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0D9488] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0F766E]"
                              >
                                <CheckCircle2 className="h-3 w-3" /> Cargar resultado
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {/* Escáner de cámara móvil reutilizado para Actas de Examen Final */}
        <DocumentScannerModal
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          docTypeLabel={`Acta de Final — ${detalle?.mesa.materiaNombre ?? 'Examen'}`}
          onPdfReady={async (file) => {
            await handleUploadActaFile(file);
            setScannerOpen(false);
          }}
        />

        {/* Modal cargar resultado del alumno */}
        {resTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
            <form
              onSubmit={handleSaveResultado}
              className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-mono text-[11px] uppercase text-[var(--accent)]">Resultado de Mesa</p>
                  <h4 className="font-display text-base font-bold">{resTarget.nombreCompleto}</h4>
                </div>
                <button type="button" onClick={() => setResTarget(null)}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Asistencia</label>
                  <select
                    value={resAsistencia}
                    onChange={(e) => {
                      const v = e.target.value as 'PRESENTE' | 'AUSENTE';
                      setResAsistencia(v);
                      if (v === 'AUSENTE') setResCondicion('Ausente');
                      else if (resCondicion === 'Ausente') setResCondicion('Final');
                    }}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    <option value="PRESENTE">PRESENTE</option>
                    <option value="AUSENTE">AUSENTE</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Condición RAM</label>
                  <select
                    value={resCondicion}
                    onChange={(e) => setResCondicion(e.target.value as typeof resCondicion)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  >
                    <option value="Final">Final (aprobado ≥ 4)</option>
                    <option value="Libre">Libre (aprobado ≥ 4)</option>
                    <option value="Desaprobada">Desaprobada (&lt; 4)</option>
                    <option value="Ausente">Ausente</option>
                  </select>
                </div>
              </div>
              {resAsistencia === 'PRESENTE' && resCondicion !== 'Ausente' && (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold">Nota entera (1 a 10 — RAM)</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={resNota}
                    onChange={(e) => setResNota(e.target.value)}
                    required
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Observaciones</label>
                <input
                  type="text"
                  value={resObs}
                  onChange={(e) => setResObs(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResTarget(null)}
                  className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingRes}
                  className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                >
                  Guardar resultado
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  /* ================= LISTADO DE MESAS Y ACTAS ================= */
  return (
    <div className="space-y-6 animate-fade-up">
      <div className="siga-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <ClipboardList className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold">Mesas de Examen Final y Actas</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Habilitá fechas de final, consultá el historial de actas y alumnos por fecha, y escaneá actas firmadas.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadList}
            className="rounded-xl border border-[var(--border)] p-2 hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {canCreateAnyMesa && (
            <button
              type="button"
              onClick={() => setNewOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
            >
              <Plus className="h-4 w-4" /> Habilitar Fecha de Final
            </button>
          )}
        </div>
      </div>

      {/* Panel de Coordinadores de Carrera (solo Admin) */}
      {isAdmin && (
        <div className="siga-card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold">
              <UserCheck className="h-4 w-4 text-[var(--accent)]" />
              Coordinadores de Carrera habilitados para cargar fechas de finales ({coordinadores.length})
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!coordUserId || !coordPlanId) return;
                await apiFetch('/api/admin/coordinadores', {
                  method: 'POST',
                  body: JSON.stringify({ usuarioId: Number(coordUserId), planId: Number(coordPlanId) }),
                });
                notify('Coordinador de carrera asignado.', 'success');
                await loadList();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <SearchableSelect
                value={coordUserId}
                onChange={(val) => setCoordUserId(val)}
                placeholder="Buscar usuario..."
                searchPlaceholder="Nombre, email o rol..."
                className="min-w-[220px]"
                options={usuarios.map((u) => ({
                  value: String(u.id),
                  label: u.nombre,
                  badge: u.rol,
                  sublabel: u.email,
                  keywords: `${u.nombre} ${u.email} ${u.rol}`,
                }))}
              />
              <select
                value={coordPlanId}
                onChange={(e) => setCoordPlanId(e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs"
              >
                {planes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombreCorto}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded-lg bg-[#0F2744] px-3 py-1 text-xs font-bold text-white dark:bg-[#0D9488]"
              >
                + Asignar
              </button>
            </form>
          </div>
          {coordinadores.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {coordinadores.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold"
                >
                  {c.usuarioNombre} → <strong>{c.planNombre}</strong>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/admin/coordinadores/${c.id}`, { method: 'DELETE' });
                      notify('Coordinador removido.', 'info');
                      await loadList();
                    }}
                    className="text-rose-500 hover:text-rose-700"
                    aria-label="Quitar coordinador"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Filtros por Carrera, Materia (historial de una materia) y Estado */}
      <div className="flex flex-wrap gap-2.5">
        <select
          value={planFilter}
          onChange={(e) => {
            setPlanFilter(e.target.value);
            setMateriaFilter('');
          }}
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs"
        >
          <option value="">Todas las carreras</option>
          {planes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombreCorto}
            </option>
          ))}
        </select>

        <SearchableSelect
          value={materiaFilter}
          onChange={(val) => setMateriaFilter(val)}
          clearable
          clearLabel="Todas las materias (historial completo)"
          placeholder="Todas las materias (historial completo)"
          searchPlaceholder="Filtrar materia por nombre o UC..."
          className="min-w-[240px]"
          options={materiasInMesas.map(([id, label]) => ({
            value: String(id),
            label,
          }))}
        />

        <select
          value={estadoFilter}
          onChange={(e) => setEstadoFilter(e.target.value)}
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs"
        >
          <option value="">Todos los estados</option>
          <option value="ABIERTA">Abiertas (inscripción activa)</option>
          <option value="CERRADA">Cerradas (histórico)</option>
          <option value="SUSPENDIDA">Suspendidas</option>
        </select>

        <button
          type="button"
          onClick={() => setOnlyMyMesas((v) => !v)}
          className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
            onlyMyMesas
              ? 'border-[#0D9488] bg-[#0D9488]/15 text-[var(--accent)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          Solo mis mesas
        </button>

        <button
          type="button"
          onClick={() => setOnlyMissingActa((v) => !v)}
          className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
            onlyMissingActa
              ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          Sin acta escaneada
        </button>
      </div>

      {/* Lista de Fechas de Final */}
      <div className="siga-card divide-y divide-[var(--border)] overflow-hidden">
        {filteredMesas.length === 0 ? (
          <p className="p-8 text-center text-xs text-[var(--text-muted)]">
            No hay fechas de examen final que coincidan con el filtro.
          </p>
        ) : (
          filteredMesas.map((m) => (
            <div
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-[var(--bg-subtle)]/40"
            >
              <button
                type="button"
                onClick={() => openMesa(m.id)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      m.estado === 'ABIERTA'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : m.estado === 'SUSPENDIDA'
                          ? 'bg-rose-500/15 text-rose-600'
                          : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {m.estado}
                  </span>
                  <span className="font-mono text-xs font-bold text-[var(--accent)]">
                    {formatDateAR(m.fecha)} {m.hora ? `· ${m.hora}` : ''}
                  </span>
                  <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold">
                    {m.planNombre} · {m.materiaAnio}° Año · {m.llamado}
                  </span>
                  {m.esTribunal && (
                    <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[11px] font-bold text-violet-700 dark:text-violet-300">
                      Sos tribunal
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm font-bold">
                  UC {m.materiaNumero}. {m.materiaNombre}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Tribunal: {m.presidenteNombre || 'Sin presidente'}
                  {m.vocal1Nombre ? ` · V1: ${m.vocal1Nombre}` : ''}
                  {m.vocal2Nombre ? ` · V2: ${m.vocal2Nombre}` : ''}
                  {m.libro || m.folio ? ` · L° ${m.libro || '—'} / F° ${m.folio || '—'}` : ''}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  {m.inscriptosCount} {m.inscriptosCount === 1 ? 'inscripto' : 'inscriptos'} · {m.rindieronCount} con resultado ·{' '}
                  <strong>{m.actasCount} acta(s) escaneada(s)</strong>
                  {m.aula ? ` · ${formatAula(m.aula)}` : ''}
                  {m.fechaLimiteInscripcion && m.fechaLimiteBaja && (
                    <>
                      {' · '}Inscr. hasta <strong>{formatDateAR(m.fechaLimiteInscripcion)}</strong> ({m.diasLimiteInscripcion}d) · Baja hasta{' '}
                      <strong>{formatDateAR(m.fechaLimiteBaja)}</strong> ({m.diasLimiteBaja}d)
                    </>
                  )}
                </p>
              </button>

              <div className="flex items-center gap-2">
                {m.puedeGestionar && (
                  <button
                    type="button"
                    onClick={() => handleToggleEstado(m)}
                    className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    {m.estado === 'ABIERTA' ? 'Cerrar' : 'Habilitar'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openMesa(m.id)}
                  className="rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
                >
                  Ver Alumnos y Actas →
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal Habilitar Nueva Fecha de Final */}
      {newOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCreateMesa}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Habilitar Nueva Fecha de Examen Final</h3>
              <button type="button" onClick={() => setNewOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Carrera / Plan</label>
                <select
                  value={newPlanCodigo}
                  onChange={(e) => setNewPlanCodigo(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                >
                  {selectablePlanesForNew.map((p) => (
                    <option key={p.codigo} value={p.codigo}>
                      {p.nombreCorto}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Materia</label>
                <SearchableSelect
                  value={newMateriaId}
                  onChange={(val) => setNewMateriaId(val)}
                  placeholder="Seleccionar materia..."
                  searchPlaceholder="Buscar por UC, año o nombre..."
                  options={(newPlanDetalle?.materias ?? []).map((m) => ({
                    value: String(m.id),
                    label: `UC ${m.numero} — ${m.nombre}`,
                    badge: `${m.anio}° Año`,
                    keywords: `uc ${m.numero} ${m.anio} ${m.nombre}`,
                  }))}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold">Llamado / Turno *</label>
              <input
                type="text"
                value={newLlamado}
                onChange={(e) => setNewLlamado(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Fecha *</label>
                <input
                  type="date"
                  value={newFecha}
                  onChange={(e) => setNewFecha(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Hora</label>
                <input
                  type="time"
                  value={newHora}
                  onChange={(e) => setNewHora(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Aula</label>
                <input
                  type="text"
                  value={newAula}
                  onChange={(e) => setNewAula(e.target.value)}
                  placeholder="Aula 1"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Presidente Tribunal</label>
                <SearchableSelect
                  value={newPresId}
                  onChange={(val) => setNewPresId(val)}
                  clearable
                  clearLabel="Sin asignar"
                  placeholder="Sin asignar"
                  searchPlaceholder="Buscar docente..."
                  options={docentes.map((d) => ({
                    value: String(d.id),
                    label: d.nombreCompleto,
                  }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Vocal 1</label>
                <SearchableSelect
                  value={newVoc1Id}
                  onChange={(val) => setNewVoc1Id(val)}
                  clearable
                  clearLabel="Sin asignar"
                  placeholder="Sin asignar"
                  searchPlaceholder="Buscar docente..."
                  options={docentes.map((d) => ({
                    value: String(d.id),
                    label: d.nombreCompleto,
                  }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">Vocal 2</label>
                <SearchableSelect
                  value={newVoc2Id}
                  onChange={(val) => setNewVoc2Id(val)}
                  clearable
                  clearLabel="Sin asignar"
                  placeholder="Sin asignar"
                  searchPlaceholder="Buscar docente..."
                  options={docentes.map((d) => ({
                    value: String(d.id),
                    label: d.nombreCompleto,
                  }))}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold">
                  Días límite para inscribirse (antes de la fecha)
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={newDiasInsc}
                  onChange={(e) => setNewDiasInsc(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold">
                  Días límite para darse de baja (antes de la fecha)
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={newDiasBaja}
                  onChange={(e) => setNewDiasBaja(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={newLibro}
                onChange={(e) => setNewLibro(e.target.value)}
                placeholder="Libro (opcional)"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={newFolio}
                onChange={(e) => setNewFolio(e.target.value)}
                placeholder="Folio (opcional)"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingMesa}
                className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
              >
                Habilitar fecha de final
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Users,
  Shield,
  Save,
  History,
  PlusCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  Phone,
  Clock,
  RefreshCw,
  LayoutGrid,
  Table2,
  Search,
  MapPin,
  Calendar,
  Printer,
} from 'lucide-react';
import { apiFetch, CalificacionHistorial, formatAula, formatDateAR, formatDni } from '../lib/api';
import { CatedraDocsManager } from '../components/CatedraDocsManager';
import { PlanillaFinalCursadaModal } from '../components/PlanillaFinalCursadaModal';
import { navigateHash, useHashRoute } from '../lib/hash-router';

interface DocentePerfil {
  id: number;
  dni?: string | null;
  apellido: string;
  nombre: string;
  tituloHabilitante: string | null;
  emailContacto: string | null;
  telefono: string | null;
  classroomCode: string | null;
  horarioConsulta: string | null;
  mostrarEmail: boolean;
  mostrarTelefono: boolean;
  mostrarClassroom: boolean;
  mostrarHorario: boolean;
}

interface CatedraDocente {
  id: number;
  planId: number;
  planCodigo: string;
  planNombre: string;
  materiaId: number;
  materiaNumero: number;
  materiaNombre: string;
  anio: number;
  regimen: string;
  cicloLectivo: number;
  comision: string;
  horario: string | null;
  aula: string | null;
  libroCursada?: string | null;
  folioCursada?: string | null;
  fechaCierreCursada?: string | null;
  parejaPedagogica: boolean;
  docentes?: Array<{ nombreCompleto: string; rolEnCatedra: string }>;
}

interface AlumnoCatedra {
  estudianteId: number;
  dni: string;
  apellido: string;
  nombre: string;
  nombreCompleto: string;
  estado: string;
  notaFinal: number | null;
  inscriptoCatedra?: boolean;
  cohorte?: number;
  parciales?: {
    parcial1: string | null;
    recup1: string | null;
    parcial2: string | null;
    recup2: string | null;
    notaFinal: string | null;
    condicionFinal: string | null;
    observaciones: string | null;
  };
  historial: CalificacionHistorial[];
}

interface Props {
  activeSection: string;
  canManageDocs?: boolean;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CONDICIONES = [
  'Promocionada',
  'Cursada',
  'Final',
  'Libre',
  'Equivalencia',
  'Desaprobada',
  'Ausente',
] as const;

const NOTA_PARCIAL_OPTIONS = ['', 'Aus.', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const;

interface ParcialesDraftRow {
  parcial1: string;
  recup1: string;
  parcial2: string;
  recup2: string;
  notaFinal: string;
  condicionFinal: string;
  observaciones: string;
}

const CONDICIONES_CURSADA_INLINE = [
  '',
  'Promocionada',
  'Cursada',
  'Desaprobada',
  'Ausente',
  'Libre',
] as const;

function inferCondicionRamFromNota(notaFinal: string): string {
  if (!notaFinal) return '';
  if (notaFinal === 'Aus.') return 'Ausente';
  const num = Number(notaFinal);
  if (Number.isInteger(num) && num >= 7 && num <= 10) return 'Promocionada';
  if (Number.isInteger(num) && num >= 4 && num <= 6) return 'Cursada';
  if (Number.isInteger(num) && num >= 1 && num <= 3) return 'Desaprobada';
  return '';
}

function makeParcialesRow(a: AlumnoCatedra): ParcialesDraftRow {
  const lastCond = a.historial[0]?.condicion ?? '';
  const notaFinal =
    a.parciales?.notaFinal ??
    (a.notaFinal !== null ? String(a.notaFinal) : lastCond === 'Ausente' ? 'Aus.' : '');
  const condicionFinal =
    a.parciales?.condicionFinal ??
    (lastCond && (CONDICIONES_CURSADA_INLINE as readonly string[]).includes(lastCond)
      ? lastCond
      : inferCondicionRamFromNota(notaFinal));
  return {
    parcial1: a.parciales?.parcial1 ?? '',
    recup1: a.parciales?.recup1 ?? '',
    parcial2: a.parciales?.parcial2 ?? '',
    recup2: a.parciales?.recup2 ?? '',
    notaFinal,
    condicionFinal,
    observaciones: a.parciales?.observaciones ?? '',
  };
}

export function DocenteView({ activeSection, canManageDocs = true, notify }: Props) {
  const hashRoute = useHashRoute();
  const [perfil, setPerfil] = useState<DocentePerfil | null>(null);
  const [catedras, setCatedras] = useState<CatedraDocente[]>([]);
  const [selectedCat, setSelectedCat] = useState<CatedraDocente | null>(null);
  const [catViewMode, setCatViewMode] = useState<'cards' | 'table'>('cards');
  const [alumnosViewMode, setAlumnosViewMode] = useState<'table' | 'cards'>('table');
  const [catSearch, setCatSearch] = useState('');
  const [alumnoSearch, setAlumnoSearch] = useState('');
  const [soloInscriptos, setSoloInscriptos] = useState(true);
  const [planillaModalOpen, setPlanillaModalOpen] = useState(false);
  const [catSubTab, setCatSubTabState] = useState<'alumnos' | 'material'>(() =>
    hashRoute.segments[2] === 'material' || hashRoute.segments[3] === 'material'
      ? 'material'
      : 'alumnos',
  );

  const openCatedra = useCallback((cat: CatedraDocente, tab: 'alumnos' | 'material' = 'alumnos') => {
    setSelectedCat(cat);
    setCatSubTabState(tab);
    setAlumnoSearch('');
    navigateHash(`/mis-catedras/catedra-${cat.id}/${tab}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const closeCatedra = useCallback(() => {
    setSelectedCat(null);
    navigateHash('/mis-catedras');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const setCatSubTab = useCallback(
    (next: 'alumnos' | 'material') => {
      setCatSubTabState(next);
      if (selectedCat) {
        navigateHash(`/mis-catedras/catedra-${selectedCat.id}/${next}`);
      }
    },
    [selectedCat],
  );

  useEffect(() => {
    if (activeSection !== 'inicio') return;
    if (hashRoute.segments[0] === 'mis-catedras') {
      const catSeg = hashRoute.segments[1];
      const tabSeg = hashRoute.segments[2];
      if (!catSeg) {
        setSelectedCat(null);
        return;
      }
      if (catSeg.startsWith('catedra-')) {
        const cid = Number.parseInt(catSeg.slice('catedra-'.length), 10);
        const found = catedras.find((c) => c.id === cid);
        if (found) setSelectedCat(found);
      }
      if (tabSeg === 'alumnos' || tabSeg === 'material') {
        setCatSubTabState(tabSeg);
      }
    }
  }, [activeSection, hashRoute.segments, catedras]);

  const [alumnos, setAlumnos] = useState<AlumnoCatedra[]>([]);
  const [loadingAlumnos, setLoadingAlumnos] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingPriv, setSavingPriv] = useState(false);

  // Grade entry modal state
  const [gradeTarget, setGradeTarget] = useState<AlumnoCatedra | null>(null);
  const [condicion, setCondicion] = useState<string>('Promocionada');
  const [nota, setNota] = useState<string>('8');
  const [fecha, setFecha] = useState<string>(new Date().toISOString().slice(0, 10));
  const [resolucion, setResolucion] = useState<string>('');
  const [savingGrade, setSavingGrade] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<AlumnoCatedra | null>(null);

  // Inline parciales / recuperatorios / cierre de cursada state
  const [parcialesDraft, setParcialesDraft] = useState<Record<number, ParcialesDraftRow>>({});
  const [dirtyEstIds, setDirtyEstIds] = useState<number[]>([]);
  const [libroDraft, setLibroDraft] = useState<string>('');
  const [folioDraft, setFolioDraft] = useState<string>('');
  const [fechaCierreDraft, setFechaCierreDraft] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [metaDirty, setMetaDirty] = useState<boolean>(false);
  const [savingParciales, setSavingParciales] = useState<boolean>(false);

  const loadCatedras = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ docente: DocentePerfil | null; catedras: CatedraDocente[] }>(
        '/api/docente/catedras',
      );
      setPerfil(res.docente);
      setCatedras(res.catedras);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando cátedras', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadCatedras();
  }, [loadCatedras]);

  const loadAlumnos = useCallback(
    async (catedraId: number) => {
      setLoadingAlumnos(true);
      try {
        const res = await apiFetch<{ alumnos: AlumnoCatedra[] }>(
          `/api/docente/catedras/${catedraId}/alumnos`,
        );
        setAlumnos(res.alumnos);
        const nextDraft: Record<number, ParcialesDraftRow> = {};
        for (const a of res.alumnos) {
          nextDraft[a.estudianteId] = makeParcialesRow(a);
        }
        setParcialesDraft(nextDraft);
        setDirtyEstIds([]);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Error cargando alumnos', 'error');
      } finally {
        setLoadingAlumnos(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    if (selectedCat) {
      setLibroDraft(selectedCat.libroCursada ?? '');
      setFolioDraft(selectedCat.folioCursada ?? '');
      setFechaCierreDraft(selectedCat.fechaCierreCursada ?? new Date().toISOString().slice(0, 10));
      setMetaDirty(false);
      loadAlumnos(selectedCat.id);
    } else {
      setAlumnos([]);
      setParcialesDraft({});
      setDirtyEstIds([]);
    }
  }, [selectedCat, loadAlumnos]);

  const updateParcialCell = useCallback(
    (estudianteId: number, field: keyof ParcialesDraftRow, value: string) => {
      setParcialesDraft((prev) => {
        const base =
          prev[estudianteId] ?? {
            parcial1: '',
            recup1: '',
            parcial2: '',
            recup2: '',
            notaFinal: '',
            condicionFinal: '',
            observaciones: '',
          };
        const updated: ParcialesDraftRow = { ...base, [field]: value };
        if (field === 'notaFinal') {
          updated.condicionFinal = inferCondicionRamFromNota(value);
        } else if (field === 'condicionFinal' && value === 'Ausente') {
          updated.notaFinal = 'Aus.';
        }
        return {
          ...prev,
          [estudianteId]: updated,
        };
      });
      setDirtyEstIds((prev) => (prev.includes(estudianteId) ? prev : [...prev, estudianteId]));
    },
    [],
  );

  const handleSaveParciales = async () => {
    if (!selectedCat) return;
    setSavingParciales(true);
    try {
      const items = dirtyEstIds.map((estudianteId) => {
        const row = parcialesDraft[estudianteId];
        return {
          estudianteId,
          parcial1: row?.parcial1 || null,
          recup1: row?.recup1 || null,
          parcial2: row?.parcial2 || null,
          recup2: row?.recup2 || null,
          notaFinal: row?.notaFinal || null,
          condicionFinal: row?.condicionFinal || null,
          observaciones: row?.observaciones || null,
        };
      });
      const res = await apiFetch<{
        ok: boolean;
        savedCount: number;
        ramSyncedCount?: number;
        ramErrors?: string[];
      }>(`/api/docente/catedras/${selectedCat.id}/parciales`, {
        method: 'PUT',
        body: JSON.stringify({
          libroCursada: libroDraft.trim() || null,
          folioCursada: folioDraft.trim() || null,
          fechaCierreCursada: fechaCierreDraft.trim() || null,
          items,
        }),
      });
      const updatedMeta = {
        libroCursada: libroDraft.trim() || null,
        folioCursada: folioDraft.trim() || null,
        fechaCierreCursada: fechaCierreDraft.trim() || null,
      };
      setCatedras((prev) =>
        prev.map((c) => (c.id === selectedCat.id ? { ...c, ...updatedMeta } : c)),
      );
      setSelectedCat((prev) => (prev && prev.id === selectedCat.id ? { ...prev, ...updatedMeta } : prev));
      setDirtyEstIds([]);
      setMetaDirty(false);
      if (res.ramErrors && res.ramErrors.length > 0) {
        notify(
          `Planilla guardada, pero hubo advertencias RAM: ${res.ramErrors.join(' · ')}`,
          'error',
        );
      } else {
        const ramPart =
          res.ramSyncedCount && res.ramSyncedCount > 0
            ? ` · ${res.ramSyncedCount} nota${res.ramSyncedCount === 1 ? '' : 's'} final${res.ramSyncedCount === 1 ? '' : 'es'} registrada${res.ramSyncedCount === 1 ? '' : 's'} en el historial RAM oficial`
            : '';
        notify(
          items.length > 0
            ? `Planilla guardada (${items.length} estudiante${items.length === 1 ? '' : 's'})${ramPart}.`
            : 'Datos de cierre de cursada (Libro/Folio/Fecha) guardados.',
          'success',
        );
      }
      await loadAlumnos(selectedCat.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudieron guardar los parciales', 'error');
    } finally {
      setSavingParciales(false);
    }
  };

  const filteredCatedras = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    if (!q) return catedras;
    return catedras.filter(
      (c) =>
        c.materiaNombre.toLowerCase().includes(q) ||
        c.planCodigo.toLowerCase().includes(q) ||
        c.planNombre.toLowerCase().includes(q) ||
        String(c.materiaNumero).includes(q) ||
        (c.aula ?? '').toLowerCase().includes(q),
    );
  }, [catedras, catSearch]);

  const inscriptosCount = useMemo(
    () => alumnos.filter((a) => a.inscriptoCatedra).length,
    [alumnos],
  );

  const filteredAlumnos = useMemo(() => {
    const q = alumnoSearch.trim().toLowerCase();
    const base = soloInscriptos && inscriptosCount > 0 ? alumnos.filter((a) => a.inscriptoCatedra) : alumnos;
    if (!q) return base;
    return base.filter(
      (a) =>
        (a.apellido ?? '').toLowerCase().includes(q) ||
        (a.nombre ?? '').toLowerCase().includes(q) ||
        (a.dni ?? '').toLowerCase().includes(q) ||
        (a.estado ?? '').toLowerCase().includes(q),
    );
  }, [alumnos, alumnoSearch, soloInscriptos, inscriptosCount]);

  const handleSavePrivacy = async () => {
    if (!perfil) return;
    setSavingPriv(true);
    try {
      await apiFetch('/api/docente/perfil-privacidad', {
        method: 'PUT',
        body: JSON.stringify({
          emailContacto: perfil.emailContacto,
          telefono: perfil.telefono,
          classroomCode: perfil.classroomCode,
          horarioConsulta: perfil.horarioConsulta,
          mostrarEmail: perfil.mostrarEmail,
          mostrarTelefono: perfil.mostrarTelefono,
          mostrarClassroom: perfil.mostrarClassroom,
          mostrarHorario: perfil.mostrarHorario,
        }),
      });
      notify('Preferencias de privacidad guardadas (filtradas en el servidor).', 'success');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error guardando privacidad', 'error');
    } finally {
      setSavingPriv(false);
    }
  };

  // Client-side RAM rule preview
  const ramWarning = (() => {
    const n = nota === '' ? null : Number(nota);
    if (condicion === 'Ausente' && n !== null) return 'Ausente no puede llevar nota numérica.';
    if (condicion === 'Promocionada' && (n === null || n < 7 || n > 10 || !Number.isInteger(n))) {
      return 'Promocionada requiere nota entera entre 7 y 10 (RAM).';
    }
    if ((condicion === 'Final' || condicion === 'Libre') && (n === null || n < 4 || n > 10 || !Number.isInteger(n))) {
      return `${condicion} aprobado requiere nota entera entre 4 y 10.`;
    }
    if (condicion === 'Desaprobada' && n !== null && (n < 1 || n > 3 || !Number.isInteger(n))) {
      return 'Desaprobada solo admite nota 1, 2 o 3 (o vacía).';
    }
    return null;
  })();

  const handleSaveGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gradeTarget || !selectedCat) return;
    setSavingGrade(true);
    try {
      const instancia =
        condicion === 'Equivalencia'
          ? 'EQUIVALENCIA'
          : condicion === 'Libre'
            ? 'LIBRE'
            : condicion === 'Final'
              ? 'FINAL'
              : 'CURSADA';
      await apiFetch('/api/calificaciones', {
        method: 'POST',
        body: JSON.stringify({
          estudianteId: gradeTarget.estudianteId,
          catedraId: selectedCat.id,
          planId: selectedCat.planId,
          materiaId: selectedCat.materiaId,
          instancia,
          condicion,
          ausente: condicion === 'Ausente',
          nota: condicion === 'Ausente' || nota === '' ? null : Number(nota),
          fecha,
          resolucionEquivalencia: condicion === 'Equivalencia' ? resolucion || null : null,
        }),
      });
      notify('Calificación agregada al historial inmutable (append-only).', 'success');
      setGradeTarget(null);
      await loadAlumnos(selectedCat.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo cargar la calificación', 'error');
    } finally {
      setSavingGrade(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-up">
      {/* === MIS CÁTEDRAS === */}
      {activeSection !== 'privacidad' && (
        <div className="space-y-6">
          {!selectedCat ? (
            /* -------- LISTA DE CÁTEDRAS (TARJETA O TABLA) -------- */
            <div className="space-y-4">
              <div className="siga-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
                    Panel Docente · Mis Cátedras
                  </p>
                  <h2 className="font-display text-xl font-bold text-[var(--text)]">
                    Seleccioná una materia para gestionarla
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    {catedras.length} cátedra{catedras.length === 1 ? '' : 's'} asignada{catedras.length === 1 ? '' : 's'}. Hacé clic en cualquier materia para abrir su planilla de calificaciones, documentación y horarios.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={catSearch}
                      onChange={(e) => setCatSearch(e.target.value)}
                      placeholder="Buscar materia o plan..."
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--text)] outline-none focus:border-[#0D9488]"
                    />
                  </div>

                  <div
                    className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5"
                    role="group"
                    aria-label="Cambiar vista de cátedras"
                  >
                    <button
                      type="button"
                      onClick={() => setCatViewMode('cards')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        catViewMode === 'cards'
                          ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" /> Tarjetas
                    </button>
                    <button
                      type="button"
                      onClick={() => setCatViewMode('table')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                        catViewMode === 'table'
                          ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Table2 className="h-3.5 w-3.5" /> Tabla
                    </button>
                  </div>
                </div>
              </div>

              {filteredCatedras.length === 0 ? (
                <div className="siga-card p-8 text-center text-sm text-[var(--text-muted)]">
                  No se encontraron cátedras que coincidan con el filtro.
                </div>
              ) : catViewMode === 'cards' ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {filteredCatedras.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => openCatedra(cat, 'alumnos')}
                      className="siga-card group flex flex-col justify-between p-5 text-left transition hover:-translate-y-0.5 hover:border-[#0D9488] hover:shadow-md"
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="rounded-md bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                            {cat.planCodigo} · UC {cat.materiaNumero}
                          </span>
                          {cat.parejaPedagogica && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                              <Users className="h-3 w-3" /> Pareja Pedagógica
                            </span>
                          )}
                        </div>
                        <h3 className="mt-3 font-display text-lg font-bold leading-snug text-[var(--text)] group-hover:text-[var(--accent)]">
                          {cat.materiaNombre}
                        </h3>
                        <p className="mt-1 text-xs font-medium text-[var(--text-muted)]">
                          {cat.anio}° año · Comisión {cat.comision} · Ciclo {cat.cicloLectivo} · {cat.regimen}
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5 text-[var(--accent)]" />
                            {cat.horario || 'Horario a confirmar'}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
                            {formatAula(cat.aula, 'Aula —')}
                          </span>
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs font-bold text-[var(--accent)]">
                        <span>Abrir materia y nómina</span>
                        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="siga-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                        <tr className="border-b border-[var(--border)]">
                          <th className="px-4 py-3">Plan / UC</th>
                          <th className="px-4 py-3">Materia</th>
                          <th className="px-4 py-3">Año / Com.</th>
                          <th className="px-4 py-3">Horario y Aula</th>
                          <th className="px-4 py-3 text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredCatedras.map((cat) => (
                          <tr
                            key={cat.id}
                            onClick={() => openCatedra(cat, 'alumnos')}
                            className="cursor-pointer border-b border-[var(--border)]/60 transition hover:bg-[var(--bg-subtle)]/70"
                          >
                            <td className="px-4 py-3">
                              <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                                {cat.planCodigo} · UC {cat.materiaNumero}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-semibold text-[var(--text)]">{cat.materiaNombre}</p>
                              {cat.parejaPedagogica && (
                                <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                                  <Users className="h-3 w-3" /> Pareja Pedagógica
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-[var(--text-muted)]">
                              {cat.anio}° · Com. {cat.comision} ({cat.cicloLectivo})
                            </td>
                            <td className="px-4 py-3 text-[var(--text-muted)]">
                              {cat.horario || 'A confirmar'} · {formatAula(cat.aula, '—')}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openCatedra(cat, 'alumnos');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0F2744] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0D9488] dark:bg-[#0D9488]"
                              >
                                Abrir <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* -------- VISTA ENFOCADA DE LA CÁTEDRA ACTIVA -------- */
            <div className="space-y-5">
              {/* Banner destacado de la materia seleccionada */}
              <div className="rounded-2xl border border-white/10 bg-[#0F2744] p-5 text-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={closeCatedra}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-bold text-white backdrop-blur-sm transition hover:bg-white/25"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" /> Volver a Mis Cátedras ({catedras.length})
                  </button>

                  {catedras.length > 1 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-white/80">Cambiar materia:</span>
                      <select
                        value={selectedCat.id}
                        onChange={(e) => {
                          const next = catedras.find((c) => c.id === Number(e.target.value));
                          if (next) openCatedra(next, catSubTab);
                        }}
                        className="max-w-[260px] rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-bold text-white outline-none backdrop-blur-sm focus:bg-[#0F2744]"
                      >
                        {catedras.map((c) => (
                          <option key={c.id} value={c.id} className="text-slate-900">
                            [{c.planCodigo} · UC {c.materiaNumero}] {c.materiaNombre}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-emerald-400/20 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-emerald-200 ring-1 ring-emerald-300/40">
                        ● Viendo Cátedra Activa
                      </span>
                      <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-mono text-[11px] font-bold">
                        {selectedCat.planCodigo} · UC {selectedCat.materiaNumero}
                      </span>
                      {selectedCat.parejaPedagogica && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-violet-400/25 px-2.5 py-0.5 text-[11px] font-bold text-violet-100">
                          <Users className="h-3 w-3" /> Pareja Pedagógica
                        </span>
                      )}
                    </div>
                    <h2 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                      {selectedCat.materiaNumero}. {selectedCat.materiaNombre}
                    </h2>
                    <p className="mt-1 text-xs text-white/85">
                      {selectedCat.planNombre} · {selectedCat.anio}° año · Comisión {selectedCat.comision} · Ciclo {selectedCat.cicloLectivo} · {selectedCat.horario || 'Horario a confirmar'} · {formatAula(selectedCat.aula, 'Aula —')}
                    </p>
                    {selectedCat.docentes && selectedCat.docentes.length > 0 && (
                      <p className="mt-1 text-[11px] text-white/75">
                        Equipo docente: {selectedCat.docentes.map((d) => `${d.nombreCompleto} (${d.rolEnCatedra})`).join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="rounded-xl bg-white/15 px-4 py-2 text-center backdrop-blur-sm">
                      <p className="font-mono text-xl font-extrabold leading-none">{alumnos.length}</p>
                      <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wider text-white/80">
                        Estudiantes
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Pestañas de la cátedra activa */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCatSubTab('alumnos')}
                    className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                      catSubTab === 'alumnos'
                        ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                        : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    Nómina y Calificaciones ({alumnos.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatSubTab('material')}
                    className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                      catSubTab === 'material'
                        ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                        : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    Documentación de Cátedra y Horarios
                  </button>
                </div>

                {catSubTab === 'alumnos' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="text"
                        value={alumnoSearch}
                        onChange={(e) => setAlumnoSearch(e.target.value)}
                        placeholder="Filtrar estudiante o DNI..."
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--text)] outline-none focus:border-[#0D9488]"
                      />
                    </div>
                    <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5">
                      <button
                        type="button"
                        onClick={() => setAlumnosViewMode('table')}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                          alumnosViewMode === 'table'
                            ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        <Table2 className="h-3.5 w-3.5" /> Tabla
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlumnosViewMode('cards')}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                          alumnosViewMode === 'cards'
                            ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" /> Tarjetas
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {catSubTab === 'material' ? (
                <CatedraDocsManager
                  catedraId={selectedCat.id}
                  catedraLabel={`${selectedCat.materiaNumero}. ${selectedCat.materiaNombre}`}
                  canManage={canManageDocs}
                  notify={notify}
                />
              ) : (
                <div className="siga-card p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
                        Planilla de Cursada · Parciales, Recuperatorios y Nota Final
                      </p>
                      {inscriptosCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setSoloInscriptos((v) => !v)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                            soloInscriptos
                              ? 'border-[#0D9488]/40 bg-[#0D9488]/10 text-[var(--accent)]'
                              : 'border-[var(--border)] bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                          }`}
                        >
                          {soloInscriptos
                            ? `Solo inscriptos (${inscriptosCount}) · Ver todo el plan (${alumnos.length})`
                            : `Mostrando todo el plan (${alumnos.length}) · Filtrar inscriptos (${inscriptosCount})`}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={savingParciales || (dirtyEstIds.length === 0 && !metaDirty)}
                        onClick={handleSaveParciales}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition disabled:cursor-not-allowed disabled:opacity-45 ${
                          dirtyEstIds.length > 0 || metaDirty
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-emerald-600/70'
                        }`}
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingParciales
                          ? 'Guardando...'
                          : dirtyEstIds.length > 0
                            ? `Guardar parciales (${dirtyEstIds.length})`
                            : 'Guardar parciales'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlanillaModalOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:opacity-90 dark:bg-[#0D9488]"
                      >
                        <Printer className="h-3.5 w-3.5" /> Imprimir Planilla Final
                      </button>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-soft)] px-3 py-1 text-xs font-semibold">
                        <BookOpen className="h-3.5 w-3.5" /> {filteredAlumnos.length} en vista
                      </span>
                    </div>
                  </div>

                  {/* Barra compacta de Cierre de Cursada (Libro / Folio / Fecha) */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/55 px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Cierre de Cursada:
                      </span>
                      <label className="inline-flex items-center gap-1.5">
                        <span className="font-semibold text-[var(--text-muted)]">Libro</span>
                        <input
                          type="text"
                          value={libroDraft}
                          onChange={(e) => {
                            setLibroDraft(e.target.value);
                            setMetaDirty(true);
                          }}
                          placeholder="Ej. 14"
                          className="w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs text-[var(--text)] outline-none focus:border-[#0D9488]"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <span className="font-semibold text-[var(--text-muted)]">Folio</span>
                        <input
                          type="text"
                          value={folioDraft}
                          onChange={(e) => {
                            setFolioDraft(e.target.value);
                            setMetaDirty(true);
                          }}
                          placeholder="Ej. 32"
                          className="w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs text-[var(--text)] outline-none focus:border-[#0D9488]"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <span className="font-semibold text-[var(--text-muted)]">Fecha</span>
                        <input
                          type="date"
                          value={fechaCierreDraft}
                          onChange={(e) => {
                            setFechaCierreDraft(e.target.value);
                            setMetaDirty(true);
                          }}
                          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-xs text-[var(--text)] outline-none focus:border-[#0D9488]"
                        />
                      </label>
                    </div>
                    {(dirtyEstIds.length > 0 || metaDirty) && (
                      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        Tenés cambios sin guardar · Presioná «Guardar parciales»
                      </span>
                    )}
                  </div>

                  {loadingAlumnos ? (
                    <div className="flex items-center justify-center py-10">
                      <RefreshCw className="h-5 w-5 animate-spin text-[var(--accent)]" />
                    </div>
                  ) : filteredAlumnos.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                      No hay estudiantes registrados que coincidan con el filtro.
                    </div>
                  ) : alumnosViewMode === 'cards' ? (
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {filteredAlumnos.map((a) => {
                        const row = parcialesDraft[a.estudianteId] ?? makeParcialesRow(a);
                        const isDirty = dirtyEstIds.includes(a.estudianteId);
                        return (
                          <div
                            key={a.estudianteId}
                            className={`rounded-xl border p-4 transition ${
                              isDirty
                                ? 'border-emerald-500/60 bg-emerald-500/5'
                                : 'border-[var(--border)] bg-[var(--bg-subtle)]/40'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-bold text-[var(--text)]">
                                  {a.apellido}, {a.nombre}
                                </p>
                                <p className="font-mono text-[11px] text-[var(--text-muted)]">
                                  DNI {formatDni(a.dni)}
                                </p>
                              </div>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                  a.estado === 'APROBADA'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : a.estado === 'REGULAR'
                                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                      : a.estado === 'DESAPROBADA'
                                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                        : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {a.estado}
                              </span>
                            </div>

                            {/* Parciales, recuperatorios y Nota Final oficial RAM en tarjeta */}
                            <div className="mt-3 grid grid-cols-5 gap-1.5">
                              {(
                                [
                                  { key: 'parcial1', label: '1° P.' },
                                  { key: 'recup1', label: 'Rec.1' },
                                  { key: 'parcial2', label: '2° P.' },
                                  { key: 'recup2', label: 'Rec.2' },
                                  { key: 'notaFinal', label: 'Final RAM' },
                                ] as const
                              ).map((col) => (
                                <label key={col.key} className="flex flex-col gap-0.5 text-center">
                                  <span className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                                    {col.label}
                                  </span>
                                  <select
                                    value={row[col.key]}
                                    onChange={(e) =>
                                      updateParcialCell(a.estudianteId, col.key, e.target.value)
                                    }
                                    className={`w-full rounded-lg border px-1 py-1 text-center font-mono text-xs outline-none focus:border-[#0D9488] ${
                                      col.key === 'notaFinal'
                                        ? 'border-[#0D9488]/60 bg-[#0D9488]/12 font-bold text-[var(--text)]'
                                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
                                    }`}
                                  >
                                    {NOTA_PARCIAL_OPTIONS.map((opt) => (
                                      <option key={opt || 'empty'} value={opt}>
                                        {opt || '—'}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              ))}
                            </div>

                            <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-[var(--text-muted)]">Condición RAM:</span>
                              <select
                                value={row.condicionFinal}
                                onChange={(e) =>
                                  updateParcialCell(a.estudianteId, 'condicionFinal', e.target.value)
                                }
                                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-semibold text-[var(--text)] outline-none focus:border-[#0D9488]"
                              >
                                {CONDICIONES_CURSADA_INLINE.map((c) => (
                                  <option key={c || 'none'} value={c}>
                                    {c || 'Sin definir'}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                              <span>
                                Nota RAM: <strong className="font-mono text-[var(--text)]">{a.notaFinal ?? '—'}</strong>
                              </span>
                              <span className="font-mono">{a.historial.length} intento{a.historial.length === 1 ? '' : 's'}</span>
                            </div>

                            <div className="mt-3 flex items-center gap-2 border-t border-[var(--border)] pt-3">
                              <button
                                type="button"
                                onClick={() => setHistoryTarget(a)}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
                              >
                                <History className="h-3 w-3" /> Historial
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setGradeTarget(a);
                                  const num = Number(row.notaFinal);
                                  if (Number.isInteger(num) && num >= 1 && num <= 10) {
                                    setNota(String(num));
                                    setCondicion(num >= 7 ? 'Promocionada' : num >= 4 ? 'Cursada' : 'Desaprobada');
                                  } else if (row.notaFinal === 'Aus.') {
                                    setCondicion('Ausente');
                                    setNota('');
                                  } else {
                                    setCondicion('Promocionada');
                                    setNota('8');
                                  }
                                }}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#0D9488] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0F766E]"
                              >
                                <PlusCircle className="h-3 w-3" /> Nota RAM
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                            <th className="py-2 pr-2 text-center">N°</th>
                            <th className="py-2 pr-3">DNI</th>
                            <th className="py-2 pr-3">Estudiante</th>
                            <th className="py-2 px-1.5 text-center">1° Parcial</th>
                            <th className="py-2 px-1.5 text-center">Recup.</th>
                            <th className="py-2 px-1.5 text-center">2° Parcial</th>
                            <th className="py-2 px-1.5 text-center">Recup.</th>
                            <th className="py-2 px-1.5 text-center">Nota Final (RAM)</th>
                            <th className="py-2 px-1.5 text-center">Condición RAM</th>
                            <th className="py-2 pl-2 text-right">Historial</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAlumnos.map((a, idx) => {
                            const row = parcialesDraft[a.estudianteId] ?? makeParcialesRow(a);
                            const isDirty = dirtyEstIds.includes(a.estudianteId);
                            return (
                              <tr
                                key={a.estudianteId}
                                className={`border-b border-[var(--border)]/60 transition ${
                                  isDirty ? 'bg-emerald-500/5' : ''
                                }`}
                              >
                                <td className="py-2 pr-2 text-center font-mono text-[11px] text-[var(--text-muted)]">
                                  {idx + 1}
                                </td>
                                <td className="py-2 pr-3 font-mono text-[11px] text-[var(--text-muted)]">
                                  {formatDni(a.dni)}
                                </td>
                                <td className="py-2 pr-3">
                                  <div className="font-semibold text-[var(--text)]">
                                    {a.apellido}, {a.nombre}
                                  </div>
                                  <div className="mt-0.5 flex items-center gap-1.5">
                                    <span
                                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                                        a.estado === 'APROBADA'
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                          : a.estado === 'REGULAR'
                                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                            : a.estado === 'DESAPROBADA'
                                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                              : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                                      }`}
                                    >
                                      {a.estado}
                                    </span>
                                    {a.notaFinal !== null && (
                                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                        RAM: {a.notaFinal}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                {(
                                  ['parcial1', 'recup1', 'parcial2', 'recup2', 'notaFinal'] as const
                                ).map((field) => (
                                  <td key={field} className="px-1 py-2 text-center">
                                    <select
                                      aria-label={`${field} de ${a.apellido}, ${a.nombre}`}
                                      value={row[field]}
                                      onChange={(e) =>
                                        updateParcialCell(a.estudianteId, field, e.target.value)
                                      }
                                      className={`w-[62px] rounded-lg border px-1 py-1 text-center font-mono text-xs outline-none focus:border-[#0D9488] ${
                                        field === 'notaFinal'
                                          ? 'border-[#0D9488]/60 bg-[#0D9488]/12 font-bold text-[var(--text)]'
                                          : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
                                      }`}
                                    >
                                      {NOTA_PARCIAL_OPTIONS.map((opt) => (
                                        <option key={opt || 'empty'} value={opt}>
                                          {opt || '—'}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                ))}
                                <td className="px-1 py-2 text-center">
                                  <select
                                    aria-label={`Condición RAM de ${a.apellido}, ${a.nombre}`}
                                    value={row.condicionFinal}
                                    onChange={(e) =>
                                      updateParcialCell(a.estudianteId, 'condicionFinal', e.target.value)
                                    }
                                    className="w-[116px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1 text-[11px] font-semibold text-[var(--text)] outline-none focus:border-[#0D9488]"
                                  >
                                    {CONDICIONES_CURSADA_INLINE.map((c) => (
                                      <option key={c || 'none'} value={c}>
                                        {c || '—'}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="py-2 pl-2 text-right">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setHistoryTarget(a)}
                                      title="Ver historial append-only"
                                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] font-semibold hover:bg-[var(--bg-subtle)]"
                                    >
                                      <History className="h-3 w-3" /> {a.historial.length}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setGradeTarget(a);
                                        const num = Number(row.notaFinal);
                                        if (Number.isInteger(num) && num >= 1 && num <= 10) {
                                          setNota(String(num));
                                          setCondicion(
                                            row.condicionFinal ||
                                              (num >= 7
                                                ? 'Promocionada'
                                                : num >= 4
                                                  ? 'Cursada'
                                                  : 'Desaprobada'),
                                          );
                                        } else if (row.notaFinal === 'Aus.') {
                                          setCondicion('Ausente');
                                          setNota('');
                                        } else {
                                          setCondicion('Equivalencia');
                                          setNota('8');
                                        }
                                      }}
                                      title="Registrar equivalencia u otra instancia especial en el historial RAM"
                                      className="inline-flex items-center gap-1 rounded-lg border border-[#0D9488]/40 bg-[#0D9488]/10 px-2 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[#0D9488]/20"
                                    >
                                      <PlusCircle className="h-3 w-3" /> Otros
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* === MI PRIVACIDAD === */}
      {activeSection === 'privacidad' && perfil && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="siga-card space-y-5 p-6 lg:col-span-7">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0D9488]/12 text-[var(--accent)]">
                <Shield className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-xl font-bold">Privacidad de Datos de Contacto</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Los campos desactivados se eliminan en el backend antes de responder al estudiante.
                </p>
              </div>
            </div>

            <div className="space-y-4">
              {[
                {
                  label: 'Correo institucional / contacto',
                  valueKey: 'emailContacto' as const,
                  flagKey: 'mostrarEmail' as const,
                  placeholder: 'docente@isettrelew.edu.ar',
                },
                {
                  label: 'Teléfono / WhatsApp laboral',
                  valueKey: 'telefono' as const,
                  flagKey: 'mostrarTelefono' as const,
                  placeholder: '+54 280 ...',
                },
                {
                  label: 'Código de Google Classroom',
                  valueKey: 'classroomCode' as const,
                  flagKey: 'mostrarClassroom' as const,
                  placeholder: 'abc1234',
                },
                {
                  label: 'Horario de consulta',
                  valueKey: 'horarioConsulta' as const,
                  flagKey: 'mostrarHorario' as const,
                  placeholder: 'Martes 18:30 a 20:00',
                },
              ].map((field) => {
                const enabled = perfil[field.flagKey];
                return (
                  <div
                    key={field.flagKey}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3.5"
                  >
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <label className="text-xs font-semibold text-[var(--text)]">
                        {field.label}
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setPerfil({ ...perfil, [field.flagKey]: !perfil[field.flagKey] })
                        }
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                          enabled
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        {enabled ? 'Visible a alumnos' : 'Oculto (privado)'}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={perfil[field.valueKey] ?? ''}
                      placeholder={field.placeholder}
                      onChange={(e) =>
                        setPerfil({ ...perfil, [field.valueKey]: e.target.value || null })
                      }
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]"
                    />
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              disabled={savingPriv}
              onClick={handleSavePrivacy}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#16375E] disabled:opacity-60 dark:bg-[#0D9488]"
            >
              <Save className="h-4 w-4" />
              {savingPriv ? 'Guardando...' : 'Guardar preferencias'}
            </button>
          </div>

          {/* Live student preview card */}
          <div className="lg:col-span-5">
            <div className="siga-card sticky top-20 p-5">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                Vista previa en vivo
              </p>
              <h4 className="mt-1 font-display text-lg font-bold">Así te ven tus estudiantes</h4>
              <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/70 p-4">
                <p className="font-semibold text-[var(--text)]">
                  {perfil.apellido}, {perfil.nombre}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {perfil.tituloHabilitante || 'Docente ISET N° 820'}
                </p>
                <div className="mt-3 space-y-1.5 text-xs">
                  {perfil.mostrarEmail && perfil.emailContacto && (
                    <p className="flex items-center gap-2">
                      <Mail className="h-3.5 w-3.5 text-[var(--accent)]" /> {perfil.emailContacto}
                    </p>
                  )}
                  {perfil.mostrarTelefono && perfil.telefono && (
                    <p className="flex items-center gap-2">
                      <Phone className="h-3.5 w-3.5 text-[var(--accent)]" /> {perfil.telefono}
                    </p>
                  )}
                  {perfil.mostrarClassroom && perfil.classroomCode && (
                    <p className="font-mono text-[11px]">Classroom: {perfil.classroomCode}</p>
                  )}
                  {perfil.mostrarHorario && perfil.horarioConsulta && (
                    <p className="flex items-center gap-2">
                      <Clock className="h-3.5 w-3.5 text-[var(--accent)]" /> {perfil.horarioConsulta}
                    </p>
                  )}
                  {!perfil.mostrarEmail &&
                    !perfil.mostrarTelefono &&
                    !perfil.mostrarClassroom &&
                    !perfil.mostrarHorario && (
                      <p className="italic text-[var(--text-muted)]">
                        Ningún dato de contacto expuesto públicamente.
                      </p>
                    )}
                </div>
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                Secretaría y Admin siempre ven el contacto completo por razones institucionales.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cargar nueva calificación (append-only) */}
      {gradeTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
            onClick={() => setGradeTarget(null)}
          >
            <form
              onSubmit={handleSaveGrade}
              onClick={(e) => e.stopPropagation()}
              className="siga-card max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto p-6"
            >
            <div>
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent)]">
                Nuevo registro append-only
              </p>
              <h3 className="font-display text-xl font-bold">
                {gradeTarget.apellido}, {gradeTarget.nombre}
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">Condición</label>
                <select
                  value={condicion}
                  onChange={(e) => {
                    setCondicion(e.target.value);
                    if (e.target.value === 'Ausente') setNota('');
                  }}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                >
                  {CONDICIONES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">Nota (1–10)</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  step={1}
                  disabled={condicion === 'Ausente'}
                  value={nota}
                  onChange={(e) => setNota(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-sm disabled:opacity-50"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Fecha</label>
              <input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              />
            </div>

            {condicion === 'Equivalencia' && (
              <div>
                <label className="mb-1 block text-xs font-semibold">Resolución de Equivalencia</label>
                <input
                  type="text"
                  placeholder="Ej. Res. Rect. N° 12/2026"
                  value={resolucion}
                  onChange={(e) => setResolucion(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                />
              </div>
            )}

            {ramWarning && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-300">
                {ramWarning}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setGradeTarget(null)}
                className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingGrade || Boolean(ramWarning)}
                className="rounded-lg bg-[#0D9488] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0F766E] disabled:opacity-50"
              >
                {savingGrade ? 'Guardando...' : 'Registrar nota'}
              </button>
            </div>
            </form>
          </div>,
          document.body,
        )}

      {/* Modal: Historial append-only */}
      {historyTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
            onClick={() => setHistoryTarget(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="siga-card max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-6"
            >
            <div className="flex items-start justify-between">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent)]">
                  Historial académico inmutable
                </p>
                <h3 className="font-display text-lg font-bold">
                  {historyTarget.apellido}, {historyTarget.nombre}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-semibold"
              >
                Cerrar
              </button>
            </div>
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {historyTarget.historial.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--text-muted)]">Sin intentos registrados.</p>
              ) : (
                historyTarget.historial.map((h) => (
                  <div
                    key={h.id}
                    className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold">
                        {h.condicion} · <span className="font-mono text-[11px] text-[var(--text-muted)]">{h.instancia}</span>
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">{formatDateAR(h.fecha)}</p>
                    </div>
                    <span className="font-mono text-base font-bold text-[var(--text)]">
                      {h.nota ?? '—'}
                    </span>
                  </div>
                ))
              )}
            </div>
            </div>
          </div>,
          document.body,
        )}

      {planillaModalOpen && selectedCat && (
        <PlanillaFinalCursadaModal
          catedra={{
            ...selectedCat,
            libroCursada: libroDraft.trim() || selectedCat.libroCursada || null,
            folioCursada: folioDraft.trim() || selectedCat.folioCursada || null,
            fechaCierreCursada: fechaCierreDraft.trim() || selectedCat.fechaCierreCursada || null,
          }}
          alumnos={filteredAlumnos.map((a) => {
            const draft = parcialesDraft[a.estudianteId];
            if (!draft) return a;
            return {
              ...a,
              parciales: {
                parcial1: draft.parcial1 || null,
                recup1: draft.recup1 || null,
                parcial2: draft.parcial2 || null,
                recup2: draft.recup2 || null,
                notaFinal: draft.notaFinal || null,
                condicionFinal: draft.condicionFinal || null,
                observaciones: draft.observaciones || null,
              },
            };
          })}
          docenteTitularLabel={
            perfil ? `${perfil.apellido}, ${perfil.nombre}` : 'Docente Responsable'
          }
          docenteDni={perfil?.dni ?? null}
          notify={notify}
          onSaved={() => {
            void loadCatedras();
            void loadAlumnos(selectedCat.id);
          }}
          onClose={() => setPlanillaModalOpen(false)}
        />
      )}
    </div>
  );
}

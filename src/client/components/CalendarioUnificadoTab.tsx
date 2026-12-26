import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Mail,
  MapPin,
  Phone,
  Play,
  RefreshCw,
  Unlink,
  Users,
  X,
  Youtube,
} from 'lucide-react';
import {
  apiFetch,
  CalendarioEventoRow,
  EVENTO_TIPO_LABELS,
  formatBytes,
  formatDateAR,
  HorarioSemanalItem,
  TipoEventoCalendario,
} from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';

interface MesaResumen {
  id: number;
  llamado: string;
  fecha: string;
  hora: string | null;
  aula: string | null;
  estado: string;
  condicionMesa: string;
  materiaNumero: number;
  materiaNombre: string;
  planNombre: string;
}

interface VentanaResumen {
  id: number;
  nombre: string;
  tipo: string;
  fechaInicio: string;
  fechaFin: string;
  descripcion: string | null;
}

interface EstudianteCalendarioResponse {
  horariosSemanales: HorarioSemanalItem[];
  eventosAcademicos: CalendarioEventoRow[];
  mesasFinal: MesaResumen[];
  ventanas: VentanaResumen[];
}

interface FichaCatedraResponse {
  catedra: {
    id: number;
    planCodigo: string;
    planNombre: string;
    materiaNumero: number;
    materiaNombre: string;
    materiaAnio: number;
    regimen: string;
    hcSemanales: number;
    hcTotales: number;
    cicloLectivo: number;
    cuatrimestre: string;
    comision: string;
    aula: string | null;
    classroomCode: string | null;
    comentarios: string | null;
  };
  horarios: Array<{
    diaSemana: number;
    diaNombre: string;
    horaInicio: string;
    horaFin: string;
    aula: string | null;
    observacion: string | null;
  }>;
  docentes: Array<{
    id: number;
    nombreCompleto: string;
    tituloHabilitante: string | null;
    rolEnCatedra: string;
    email: string | null;
    telefono: string | null;
    classroomCode: string | null;
    horarioConsulta: string | null;
  }>;
  documentos: Array<{
    id: number;
    titulo: string;
    descripcion: string | null;
    unidadTema: string | null;
    tipoRecurso: string;
    tamanoBytes: number;
    storageMode: string;
    urlExterna: string | null;
    youtubeId: string | null;
    archivoUrl: string;
  }>;
  programa: {
    id: number;
    cicloLectivo: number;
    titulo: string;
    descripcion: string | null;
    storageMode: string;
    archivoUrl: string;
  } | null;
}

type VistaCal = 'semanal' | 'mensual' | 'anual';

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const DIAS = [
  { num: 1, nombre: 'Lunes', corto: 'Lun' },
  { num: 2, nombre: 'Martes', corto: 'Mar' },
  { num: 3, nombre: 'Miércoles', corto: 'Mié' },
  { num: 4, nombre: 'Jueves', corto: 'Jue' },
  { num: 5, nombre: 'Viernes', corto: 'Vie' },
  { num: 6, nombre: 'Sábado', corto: 'Sáb' },
];

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const TIPO_COLORS: Record<TipoEventoCalendario, string> = {
  FERIADO: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  INICIO_FIN: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  EXAMEN: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  INSCRIPCION: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  INSTITUCIONAL: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  ACADEMICO: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
  RECESO: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
};

const MAT_COLORS = [
  'border-teal-500/40 bg-teal-500/12 text-teal-900 dark:text-teal-100',
  'border-sky-500/40 bg-sky-500/12 text-sky-900 dark:text-sky-100',
  'border-violet-500/40 bg-violet-500/12 text-violet-900 dark:text-violet-100',
  'border-amber-500/40 bg-amber-500/12 text-amber-900 dark:text-amber-100',
  'border-emerald-500/40 bg-emerald-500/12 text-emerald-900 dark:text-emerald-100',
];

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function downloadIcsWithAlarms(data: EstudianteCalendarioResponse, alarmaMin: number) {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ISET 820//SIGA 820 Calendario Estudiantil//ES',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:SIGA 820 - Mis Clases y Exámenes',
  ];
  const byDayMap: Record<number, string> = { 1: 'MO', 2: 'TU', 3: 'WE', 4: 'TH', 5: 'FR', 6: 'SA', 7: 'SU' };
  const today = new Date();

  const pushAlarm = (summary: string) => {
    if (alarmaMin > 0) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `TRIGGER:-PT${alarmaMin}M`,
        `DESCRIPTION:Recordatorio: ${summary}`,
        'END:VALARM',
      );
    }
  };

  for (const h of data.horariosSemanales) {
    const targetDow = h.diaSemana % 7;
    const next = new Date(today);
    const diff = (targetDow - next.getDay() + 7) % 7;
    next.setDate(next.getDate() + diff);
    const ymd = next.toISOString().slice(0, 10).replace(/-/g, '');
    const startT = `${h.horaInicio.replace(':', '')}00`;
    const endT = `${h.horaFin.replace(':', '')}00`;
    const summary = `${h.materiaNombre} (Com. ${h.comision})`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:siga820-cat-${h.catedraId}-d${h.diaSemana}-${startT}@isettrelew.edu.ar`,
      `DTSTART:${ymd}T${startT}`,
      `DTEND:${ymd}T${endT}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${byDayMap[h.diaSemana] ?? 'MO'};COUNT=32`,
      `SUMMARY:${summary}`,
      `LOCATION:${h.aula ?? 'ISET N° 820'}`,
      `DESCRIPTION:${h.planNombre}${h.docentes ? ` — Docente: ${h.docentes}` : ''}`,
    );
    pushAlarm(summary);
    lines.push('END:VEVENT');
  }

  for (const ev of data.eventosAcademicos) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:siga820-ev-${ev.id}@isettrelew.edu.ar`,
      `DTSTART;VALUE=DATE:${ev.fechaInicio.replace(/-/g, '')}`,
      `DTEND;VALUE=DATE:${ev.fechaFin.replace(/-/g, '')}`,
      `SUMMARY:[${EVENTO_TIPO_LABELS[ev.tipo] ?? ev.tipo}] ${ev.titulo}`,
      `DESCRIPTION:${(ev.descripcion ?? '').replace(/\n/g, ' ')}`,
      'END:VEVENT',
    );
  }

  for (const m of data.mesasFinal) {
    const summary = `Final: ${m.materiaNombre} (${m.llamado})`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:siga820-mesa-${m.id}@isettrelew.edu.ar`,
      `DTSTART;VALUE=DATE:${m.fecha.replace(/-/g, '')}`,
      `SUMMARY:${summary}`,
      `LOCATION:${m.aula ?? 'ISET N° 820'}`,
    );
    pushAlarm(summary);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'siga820-mi-calendario.ics';
  a.click();
  URL.revokeObjectURL(url);
}

export function CalendarioUnificadoTab({ notify }: Props) {
  const hashRoute = useHashRoute();
  const [data, setData] = useState<EstudianteCalendarioResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [vista, setVistaState] = useState<VistaCal>(() => {
    const seg =
      hashRoute.segments[0] === 'calendario' ? hashRoute.segments[1] : hashRoute.segments[2];
    return seg === 'mensual' || seg === 'anual' || seg === 'semanal' ? seg : 'semanal';
  });
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  // Alarmas e integración directa con Google Calendar del alumno
  const [alarmaMin, setAlarmaMin] = useState(30);
  const [gcalStatus, setGcalStatus] = useState<{
    connected: boolean;
    configuredOAuth: boolean;
    authMode: 'demo' | 'google';
    googleEmail: string | null;
    calendarName: string;
    alarmaMinutos: number;
    mode: 'google' | 'demo' | null;
    lastSyncedAt: string | null;
    lastSyncCount: number;
  } | null>(null);
  const [busyGcal, setBusyGcal] = useState(false);

  // Modal Ficha de Materia al tocar en el calendario
  const [ficha, setFicha] = useState<FichaCatedraResponse | null>(null);
  const [loadingFicha, setLoadingFicha] = useState(false);
  const [ytPreview, setYtPreview] = useState<{ titulo: string; youtubeId: string } | null>(null);

  const setVista = useCallback((next: VistaCal) => {
    setVistaState(next);
    navigateHash(`/calendario/${next}`);
  }, []);

  useEffect(() => {
    if (hashRoute.segments[0] === 'calendario') {
      const seg = hashRoute.segments[1];
      if (seg === 'semanal' || seg === 'mensual' || seg === 'anual') {
        setVistaState(seg);
      } else {
        navigateHash(`/calendario/${vista}`, { replace: true });
      }
    }
  }, [hashRoute.segments, vista]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, gc] = await Promise.all([
        apiFetch<EstudianteCalendarioResponse>('/api/estudiante/calendario'),
        apiFetch<{
          connected: boolean;
          configuredOAuth: boolean;
          authMode: 'demo' | 'google';
          googleEmail: string | null;
          calendarName: string;
          alarmaMinutos: number;
          mode: 'google' | 'demo' | null;
          lastSyncedAt: string | null;
          lastSyncCount: number;
        }>('/api/calendario/google/status'),
      ]);
      setData(res);
      setGcalStatus(gc);
      if (gc.connected) setAlarmaMin(gc.alarmaMinutos);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando calendario', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const openMateriaFicha = async (catedraId: number) => {
    setLoadingFicha(true);
    setFicha(null);
    try {
      const res = await apiFetch<FichaCatedraResponse>(`/api/estudiante/catedra/${catedraId}/ficha`);
      setFicha(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error abriendo ficha de materia', 'error');
    } finally {
      setLoadingFicha(false);
    }
  };

  const handleConnectGoogleCalendar = async () => {
    if (gcalStatus?.configuredOAuth) {
      window.location.href = '/api/calendario/google/start';
      return;
    }
    if (gcalStatus?.authMode === 'demo') {
      setBusyGcal(true);
      try {
        const res = await apiFetch<{ syncedCount: number }>('/api/calendario/google/demo-connect', {
          method: 'POST',
          body: JSON.stringify({ alarmaMinutos: alarmaMin }),
        });
        notify(
          `Calendario "SIGA 820 — ISET N° 820" integrado (${res.syncedCount} eventos sincronizados automáticamente).`,
          'success',
        );
        await load();
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Error integrando Google Calendar', 'error');
      } finally {
        setBusyGcal(false);
      }
      return;
    }
    notify('Falta configurar GOOGLE_CLIENT_ID en el servidor para conectar Google Calendar.', 'info');
  };

  const handleManualSyncGcal = async () => {
    setBusyGcal(true);
    try {
      const res = await apiFetch<{ syncedCount: number }>('/api/calendario/google/sync', {
        method: 'POST',
        body: JSON.stringify({ alarmaMinutos: alarmaMin }),
      });
      notify(`Sincronización completa: ${res.syncedCount} eventos actualizados en Google Calendar.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error sincronizando', 'error');
    } finally {
      setBusyGcal(false);
    }
  };

  const handleDisconnectGcal = async () => {
    setBusyGcal(true);
    try {
      await apiFetch('/api/calendario/google/disconnect', { method: 'POST' });
      notify('Google Calendar desconectado.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error desconectando', 'error');
    } finally {
      setBusyGcal(false);
    }
  };

  const handleEnableBrowserAlarm = async () => {
    if (typeof Notification === 'undefined') {
      notify('Tu navegador no soporta notificaciones locales.', 'info');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      new Notification('SIGA 820 — Alarmas activadas', {
        body: `Te avisaremos ${alarmaMin} minutos antes de cada clase y mesa de final.`,
      });
      notify(`Recordatorios activados (${alarmaMin} min antes).`, 'success');
    } else {
      notify('Permiso de notificaciones denegado por el navegador.', 'error');
    }
  };

  const catedraColorMap = useMemo(() => {
    const map = new Map<number, string>();
    const ids = Array.from(new Set((data?.horariosSemanales ?? []).map((h) => h.catedraId)));
    ids.forEach((id, i) => map.set(id, MAT_COLORS[i % MAT_COLORS.length]));
    return map;
  }, [data]);

  const cargaHorariaPorMateria = useMemo(() => {
    const acc = new Map<number, { catedraId: number; nombre: string; horas: number; bloques: number }>();
    for (const h of data?.horariosSemanales ?? []) {
      const mins = Math.max(0, parseMinutes(h.horaFin) - parseMinutes(h.horaInicio));
      const prev = acc.get(h.catedraId) ?? {
        catedraId: h.catedraId,
        nombre: h.materiaNombre,
        horas: 0,
        bloques: 0,
      };
      prev.horas = Math.round((prev.horas + mins / 60) * 10) / 10;
      prev.bloques += 1;
      acc.set(h.catedraId, prev);
    }
    return Array.from(acc.values()).sort((a, b) => b.horas - a.horas);
  }, [data]);

  const horasSemanalesTotales = useMemo(
    () => Math.round(cargaHorariaPorMateria.reduce((s, x) => s + x.horas, 0) * 10) / 10,
    [cargaHorariaPorMateria],
  );

  const horariosPorDia = useMemo(() => {
    const map = new Map<number, HorarioSemanalItem[]>();
    for (const d of DIAS) map.set(d.num, []);
    for (const h of data?.horariosSemanales ?? []) {
      map.get(h.diaSemana)?.push(h);
    }
    return map;
  }, [data]);

  const calendarCells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1);
    const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
    const startOffset = (first.getDay() + 6) % 7;
    const cells: Array<{
      iso: string | null;
      dayNum: number | null;
      clases: HorarioSemanalItem[];
      eventos: CalendarioEventoRow[];
      mesas: MesaResumen[];
    }> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ iso: null, dayNum: null, clases: [], eventos: [], mesas: [] });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = ((new Date(cursor.year, cursor.month, d).getDay() + 6) % 7) + 1;
      const eventos = (data?.eventosAcademicos ?? []).filter(
        (ev) => ev.fechaInicio <= iso && ev.fechaFin >= iso,
      );
      const isOff = eventos.some((e) => e.tipo === 'FERIADO' || e.tipo === 'RECESO');
      const clases = isOff ? [] : (data?.horariosSemanales ?? []).filter((h) => h.diaSemana === dow);
      const mesas = (data?.mesasFinal ?? []).filter((m) => m.fecha === iso);
      cells.push({ iso, dayNum: d, clases, eventos, mesas });
    }
    return cells;
  }, [cursor, data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[var(--text-muted)]">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
        Armando tu calendario unificado...
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Encabezado + Switch Semanal/Mensual/Anual + Alarmas + Google Calendar */}
      <div className="siga-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
              Calendario Estudiantil Interactivo
            </p>
            <h2 className="font-display text-xl font-bold text-[var(--text)]">
              Mis Clases, Carga Horaria, Alarmas y Exámenes
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Tocá cualquier materia en el calendario para ver su documentación, programa y contacto del profesor.
            </p>
          </div>

          <div className="flex rounded-xl border border-[var(--border)] p-0.5 text-xs">
            {(['semanal', 'mensual', 'anual'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setVista(v)}
                className={`rounded-lg px-3.5 py-1.5 font-bold capitalize transition ${
                  vista === v
                    ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

        {/* Barra de Alarmas + Google Calendar + Export .ics */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Bell className="h-4 w-4 text-[var(--accent)]" />
            <span className="font-semibold">Alarma:</span>
            <select
              value={alarmaMin}
              onChange={(e) => setAlarmaMin(Number(e.target.value))}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs"
            >
              <option value={0}>Sin alarma</option>
              <option value={15}>15 min antes</option>
              <option value={30}>30 min antes</option>
              <option value={60}>1 hora antes</option>
              <option value={1440}>1 día antes</option>
            </select>
            <button
              type="button"
              onClick={handleEnableBrowserAlarm}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold hover:border-[var(--accent)]"
            >
              Activar aviso en navegador
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!gcalStatus?.connected && (
              <button
                type="button"
                disabled={busyGcal}
                onClick={handleConnectGoogleCalendar}
                className="inline-flex items-center gap-2 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                {gcalStatus?.configuredOAuth
                  ? 'Integrar a mi Google Calendar'
                  : 'Integrar a mi Google Calendar (Demo)'}
              </button>
            )}
            {data && (
              <button
                type="button"
                onClick={() => downloadIcsWithAlarms(data, alarmaMin)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
              >
                <Download className="h-3.5 w-3.5" /> Descargar .ICS
              </button>
            )}
          </div>
        </div>

        {gcalStatus?.connected && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Integrado a tu Google Calendar ({gcalStatus.calendarName})
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Cuenta: <strong>{gcalStatus.googleEmail}</strong> · {gcalStatus.lastSyncCount} eventos · Se actualiza automáticamente cuando cambian horarios, comentarios o fechas académicas.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <a
                href="https://calendar.google.com"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Abrir mi Google Calendar
              </a>
              <button
                type="button"
                disabled={busyGcal}
                onClick={handleManualSyncGcal}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold"
              >
                <RefreshCw className={`h-3 w-3 ${busyGcal ? 'animate-spin' : ''}`} /> Sincronizar
              </button>
              <button
                type="button"
                disabled={busyGcal}
                onClick={handleDisconnectGcal}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold text-rose-600"
              >
                <Unlink className="h-3 w-3" /> Desconectar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* RESUMEN DE CARGA HORARIA */}
      <div className="siga-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4.5 w-4.5 text-[var(--accent)]" />
            <h3 className="font-display text-sm font-bold">
              Carga Horaria Semanal: {horasSemanalesTotales} horas reloj ({cargaHorariaPorMateria.length}{' '}
              {cargaHorariaPorMateria.length === 1 ? 'materia' : 'materias'})
            </h3>
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">
            Tocá cualquier materia para abrir su ficha completa
          </span>
        </div>
        {cargaHorariaPorMateria.length > 0 && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {cargaHorariaPorMateria.map((m) => (
              <button
                key={m.catedraId}
                type="button"
                onClick={() => openMateriaFicha(m.catedraId)}
                className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-left text-xs transition hover:border-[var(--accent)]"
              >
                <span className="truncate font-semibold">{m.nombre}</span>
                <span className="ml-2 shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--accent)]">
                  {m.horas} h/sem
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* VISTA 1: SEMANAL */}
      {vista === 'semanal' && (
        <div className="siga-card p-5">
          <h3 className="mb-4 font-display text-base font-bold">Grilla Semanal de Cursada</h3>
          {(data?.horariosSemanales.length ?? 0) === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--text-muted)]">
              Todavía no tenés horarios semanales asignados.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              {DIAS.map((dia) => {
                const items = horariosPorDia.get(dia.num) ?? [];
                return (
                  <div
                    key={dia.num}
                    className={`flex flex-col rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 ${
                      items.length === 0 ? 'hidden sm:flex' : ''
                    }`}
                  >
                    <p className="mb-2 border-b border-[var(--border)] pb-1.5 font-display text-xs font-bold uppercase text-[var(--accent)]">
                      {dia.nombre}
                    </p>
                    {items.length === 0 ? (
                      <p className="py-4 text-center text-[11px] text-[var(--text-muted)]">Sin clases</p>
                    ) : (
                      <div className="space-y-2">
                        {items.map((h, idx) => (
                          <button
                            key={`${h.catedraId}-${idx}`}
                            type="button"
                            onClick={() => openMateriaFicha(h.catedraId)}
                            className={`w-full rounded-lg border p-2.5 text-left transition hover:scale-[1.02] hover:shadow-sm ${
                              catedraColorMap.get(h.catedraId) ?? MAT_COLORS[0]
                            }`}
                          >
                            <p className="font-mono text-[11px] font-bold">
                              {h.horaInicio} – {h.horaFin}
                            </p>
                            <p className="mt-0.5 text-xs font-bold leading-snug">{h.materiaNombre}</p>
                            {h.aula && (
                              <p className="mt-1 flex items-center gap-1 text-[11px] opacity-80">
                                <MapPin className="h-3 w-3 shrink-0" /> {h.aula}
                              </p>
                            )}
                            {h.docentes && (
                              <p className="mt-0.5 flex items-center gap-1 text-[11px] opacity-80">
                                <Users className="h-3 w-3 shrink-0" /> {h.docentes}
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VISTA 2: MENSUAL */}
      {vista === 'mensual' && (
        <div className="siga-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="font-display text-base font-bold">
              {MESES[cursor.month]} {cursor.year}
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setCursor((p) =>
                    p.month === 0 ? { year: p.year - 1, month: 11 } : { year: p.year, month: p.month - 1 },
                  )
                }
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const n = new Date();
                  setCursor({ year: n.getFullYear(), month: n.getMonth() });
                }}
                className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold"
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() =>
                  setCursor((p) =>
                    p.month === 11 ? { year: p.year + 1, month: 0 } : { year: p.year, month: p.month + 1 },
                  )
                }
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase text-[var(--text-muted)]">
            {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => (
              <div key={d} className="py-1">{d}</div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {calendarCells.map((cell, i) => (
              <div
                key={i}
                className={`min-h-[84px] rounded-lg border p-1.5 text-left ${
                  cell.dayNum ? 'border-[var(--border)] bg-[var(--bg)]' : 'border-transparent'
                }`}
              >
                {cell.dayNum && (
                  <>
                    <p className="font-mono text-[11px] font-bold text-[var(--text-muted)]">{cell.dayNum}</p>
                    <div className="mt-1 space-y-1">
                      {cell.eventos.map((ev) => (
                        <div
                          key={`ev-${ev.id}`}
                          className={`truncate rounded border px-1 py-0.5 text-[11px] font-bold ${TIPO_COLORS[ev.tipo]}`}
                        >
                          {ev.titulo}
                        </div>
                      ))}
                      {cell.mesas.map((m) => (
                        <div
                          key={`m-${m.id}`}
                          className="truncate rounded border border-amber-500/40 bg-amber-500/20 px-1 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-200"
                        >
                          Final: {m.materiaNombre}
                        </div>
                      ))}
                      {cell.clases.map((cl, idx) => (
                        <button
                          key={`cl-${cl.catedraId}-${idx}`}
                          type="button"
                          onClick={() => openMateriaFicha(cl.catedraId)}
                          className={`block w-full truncate rounded border px-1 py-0.5 text-left text-[11px] font-semibold ${
                            catedraColorMap.get(cl.catedraId) ?? MAT_COLORS[0]
                          }`}
                        >
                          {cl.horaInicio} {cl.materiaNombre}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* VISTA 3: ANUAL */}
      {vista === 'anual' && (
        <div className="siga-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="font-display text-base font-bold">Vista Anual {cursor.year}</h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCursor((p) => ({ ...p, year: p.year - 1 }))}
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setCursor((p) => ({ ...p, year: p.year + 1 }))}
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {MESES.map((mesNombre, mIdx) => {
              const prefix = `${cursor.year}-${String(mIdx + 1).padStart(2, '0')}`;
              const evsMes = (data?.eventosAcademicos ?? []).filter(
                (e) => e.fechaInicio.startsWith(prefix) || e.fechaFin.startsWith(prefix),
              );
              const mesasMes = (data?.mesasFinal ?? []).filter((m) => m.fecha.startsWith(prefix));
              return (
                <button
                  key={mesNombre}
                  type="button"
                  onClick={() => {
                    setCursor({ year: cursor.year, month: mIdx });
                    setVista('mensual');
                  }}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-left transition hover:border-[var(--accent)]"
                >
                  <div className="flex items-center justify-between">
                    <p className="font-display text-xs font-bold text-[var(--accent)]">{mesNombre}</p>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {evsMes.length + mesasMes.length} hitos
                    </span>
                  </div>
                  <div className="mt-2 space-y-1">
                    {mesasMes.map((m) => (
                      <p key={m.id} className="truncate rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-200">
                        Final: {m.materiaNombre} ({m.fecha.slice(8, 10)}/{m.fecha.slice(5, 7)})
                      </p>
                    ))}
                    {evsMes.slice(0, 3).map((e) => (
                      <p key={e.id} className="truncate text-[11px] text-[var(--text)]">
                        • {e.fechaInicio.slice(8, 10)}/{e.fechaInicio.slice(5, 7)} {e.titulo}
                      </p>
                    ))}
                    {evsMes.length === 0 && mesasMes.length === 0 && (
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Cursada regular ({horasSemanalesTotales} h/sem)
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* AGENDA DE EVENTOS Y MESAS */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="siga-card p-5">
          <h3 className="mb-3 font-display text-sm font-bold">
            Eventos del Calendario Académico ({data?.eventosAcademicos.length ?? 0})
          </h3>
          <div className="space-y-2">
            {(data?.eventosAcademicos.length ?? 0) === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                No hay eventos institucionales publicados para las próximas fechas.
              </p>
            ) : (
              data?.eventosAcademicos.map((ev) => (
              <div key={ev.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${TIPO_COLORS[ev.tipo]}`}>
                    {EVENTO_TIPO_LABELS[ev.tipo]}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {formatDateAR(ev.fechaInicio)}
                    {ev.fechaFin !== ev.fechaInicio ? ` al ${formatDateAR(ev.fechaFin)}` : ''}
                  </span>
                </div>
                <p className="mt-1 text-xs font-bold">{ev.titulo}</p>
              </div>
              ))
            )}
          </div>
        </div>

        <div className="siga-card p-5">
          <h3 className="mb-3 flex items-center gap-2 font-display text-sm font-bold">
            <GraduationCap className="h-4 w-4 text-[var(--accent)]" />
            Mesas de Final y Ventanas
          </h3>
          <div className="space-y-2">
            {data?.mesasFinal.map((m) => (
              <div key={m.id} className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-amber-800 dark:text-amber-300">Final · {m.condicionMesa}</span>
                  <span className="font-mono font-bold">{formatDateAR(m.fecha)}</span>
                </div>
                <p className="mt-1 text-xs font-bold">{m.materiaNombre}</p>
              </div>
            ))}
            {data?.ventanas.map((v) => (
              <div key={v.id} className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-sky-800 dark:text-sky-300">Ventana {v.tipo}</span>
                  <span className="font-mono">{formatDateAR(v.fechaInicio)} → {formatDateAR(v.fechaFin)}</span>
                </div>
                <p className="mt-1 text-xs font-bold">{v.nombre}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* MODAL FICHA DE MATERIA (DOCUMENTACIÓN + CONTACTO DOCENTE + PROGRAMA + HORARIOS) */}
      {(loadingFicha || ficha) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            {loadingFicha || !ficha ? (
              <div className="flex items-center justify-center p-12 text-sm text-[var(--text-muted)]">
                <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
                Abriendo ficha de la materia...
              </div>
            ) : (
              <div className="space-y-5 p-6">
                <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                  <div>
                    <p className="font-mono text-[11px] font-bold uppercase text-[var(--accent)]">
                      {ficha.catedra.planNombre} · {ficha.catedra.materiaAnio}° Año · UC {ficha.catedra.materiaNumero} · Com. {ficha.catedra.comision}
                    </p>
                    <h3 className="mt-1 font-display text-xl font-bold">{ficha.catedra.materiaNombre}</h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Régimen {ficha.catedra.regimen} · {ficha.catedra.hcSemanales} hs cátedra/sem ({ficha.catedra.hcTotales} hs totales)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFicha(null)}
                    className="rounded-lg p-1.5 hover:bg-[var(--bg-subtle)]"
                    aria-label="Cerrar ficha"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {/* Horarios y comentarios */}
                <div className="space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase text-[var(--text-muted)]">
                    <Clock className="h-3.5 w-3.5 text-[var(--accent)]" /> Horarios de Cursada
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {ficha.horarios.map((h, i) => (
                      <span
                        key={i}
                        className="rounded-xl border border-teal-500/30 bg-teal-500/10 px-3 py-1.5 text-xs font-semibold"
                      >
                        {h.diaNombre} {h.horaInicio}–{h.horaFin} {h.aula ? `· ${h.aula}` : ''}
                      </span>
                    ))}
                  </div>
                  {ficha.catedra.comentarios && (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
                      <p className="font-bold">Comentarios de la cátedra:</p>
                      <p className="mt-0.5 text-[var(--text-muted)]">{ficha.catedra.comentarios}</p>
                    </div>
                  )}
                </div>

                {/* Contacto del profesor (respetando privacidad opt-in) */}
                <div className="space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase text-[var(--text-muted)]">
                    <Users className="h-3.5 w-3.5 text-[var(--accent)]" /> Equipo Docente y Contacto
                  </h4>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {ficha.docentes.map((d) => (
                      <div key={d.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
                        <p className="font-bold">{d.nombreCompleto}</p>
                        <p className="text-[11px] text-[var(--accent)]">{d.rolEnCatedra}</p>
                        <div className="mt-2 space-y-1 text-[11px] text-[var(--text-muted)]">
                          {d.email && (
                            <p className="flex items-center gap-1.5">
                              <Mail className="h-3 w-3 shrink-0" /> {d.email}
                            </p>
                          )}
                          {d.telefono && (
                            <p className="flex items-center gap-1.5">
                              <Phone className="h-3 w-3 shrink-0" /> {d.telefono}
                            </p>
                          )}
                          {d.classroomCode && (
                            <p className="font-mono text-[11px]">
                              Classroom: <strong>{d.classroomCode}</strong>
                            </p>
                          )}
                          {d.horarioConsulta && <p>Consulta: {d.horarioConsulta}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Programa Oficial */}
                {ficha.programa && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
                    <div>
                      <p className="text-[11px] font-bold uppercase text-[var(--accent)]">
                        Programa Oficial · Ciclo {ficha.programa.cicloLectivo}
                      </p>
                      <p className="text-xs font-bold">{ficha.programa.titulo}</p>
                    </div>
                    <a
                      href={
                        ficha.programa.storageMode === 'URL'
                          ? ficha.programa.archivoUrl
                          : `${ficha.programa.archivoUrl}?download=1`
                      }
                      target={ficha.programa.storageMode === 'URL' ? '_blank' : undefined}
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white dark:bg-[#0D9488]"
                    >
                      <Download className="h-3.5 w-3.5" /> Descargar Programa
                    </a>
                  </div>
                )}

                {/* Documentación de la Cátedra */}
                <div className="space-y-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase text-[var(--text-muted)]">
                    <BookOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Documentación de la Cátedra ({ficha.documentos.length})
                  </h4>
                  {ficha.documentos.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      El docente aún no cargó material en esta cátedra.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg)]">
                      {ficha.documentos.map((doc) => (
                        <div key={doc.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {doc.tipoRecurso === 'YOUTUBE' ? (
                                <Youtube className="h-3.5 w-3.5 text-rose-500" />
                              ) : (
                                <FileText className="h-3.5 w-3.5 text-sky-500" />
                              )}
                              <span className="text-xs font-bold">{doc.titulo}</span>
                              {doc.unidadTema && (
                                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold">
                                  {doc.unidadTema}
                                </span>
                              )}
                            </div>
                            {doc.tamanoBytes > 0 && (
                              <p className="text-[11px] text-[var(--text-muted)]">
                                {formatBytes(doc.tamanoBytes)}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {doc.youtubeId && (
                              <button
                                type="button"
                                onClick={() =>
                                  setYtPreview({ titulo: doc.titulo, youtubeId: doc.youtubeId! })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white"
                              >
                                <Play className="h-3 w-3" /> Ver
                              </button>
                            )}
                            <a
                              href={
                                doc.storageMode === 'URL'
                                  ? doc.urlExterna || doc.archivoUrl
                                  : `${doc.archivoUrl}?download=1`
                              }
                              target={doc.storageMode === 'URL' ? '_blank' : undefined}
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold"
                            >
                              {doc.storageMode === 'URL' ? (
                                <>
                                  <ExternalLink className="h-3 w-3" /> Abrir
                                </>
                              ) : (
                                <>
                                  <Download className="h-3 w-3" /> Descargar
                                </>
                              )}
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal YouTube dentro de ficha */}
      {ytPreview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
              <h4 className="truncate font-display text-sm font-bold">{ytPreview.titulo}</h4>
              <button type="button" onClick={() => setYtPreview(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${ytPreview.youtubeId}`}
                title={ytPreview.titulo}
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

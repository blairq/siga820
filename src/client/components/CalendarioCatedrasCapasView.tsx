import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Layers,
  MapPin,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface MaestroBloque {
  catedraId: number;
  planId: number;
  planCodigo: string;
  planNombre: string;
  materiaId: number;
  materiaNumero: number;
  materiaNombre: string;
  materiaAnio: number;
  cicloLectivo: number;
  cuatrimestre: string;
  comision: string;
  diaSemana: number;
  diaNombre: string;
  horaInicio: string;
  horaFin: string;
  aula: string | null;
  observacion: string | null;
  comentarios: string | null;
  docentes: string | null;
}

interface MaestroEvento {
  id: number;
  titulo: string;
  descripcion: string | null;
  tipo: string;
  fechaInicio: string;
  fechaFin: string;
  planId: number | null;
}

interface PlanCapa {
  id: number;
  codigo: string;
  nombreCorto: string;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const PLAN_PALETTE = [
  'border-teal-500/40 bg-teal-500/15 text-teal-800 dark:text-teal-200',
  'border-sky-500/40 bg-sky-500/15 text-sky-800 dark:text-sky-200',
  'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200',
  'border-violet-500/40 bg-violet-500/15 text-violet-800 dark:text-violet-200',
  'border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-200',
  'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
];

const DIAS = [
  { num: 1, nombre: 'Lunes' },
  { num: 2, nombre: 'Martes' },
  { num: 3, nombre: 'Miércoles' },
  { num: 4, nombre: 'Jueves' },
  { num: 5, nombre: 'Viernes' },
  { num: 6, nombre: 'Sábado' },
];

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

interface AulaConflict {
  key: string;
  diaSemana: number;
  diaNombre: string;
  aula: string;
  overlapStart: string;
  overlapEnd: string;
  a: MaestroBloque;
  b: MaestroBloque;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((x) => Number.parseInt(x, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function fromMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function cuatrimestresOverlap(c1: string, c2: string): boolean {
  const a = (c1 || 'ANUAL').toUpperCase();
  const b = (c2 || 'ANUAL').toUpperCase();
  if (a === 'ANUAL' || b === 'ANUAL') return true;
  return a === b;
}

function bloqueKey(b: MaestroBloque): string {
  return `${b.catedraId}:${b.diaSemana}:${b.horaInicio}:${b.horaFin}`;
}

export function CalendarioCatedrasCapasView({ notify }: Props) {
  const [bloques, setBloques] = useState<MaestroBloque[]>([]);
  const [eventos, setEventos] = useState<MaestroEvento[]>([]);
  const [planes, setPlanes] = useState<PlanCapa[]>([]);
  const [loading, setLoading] = useState(true);

  // Capas activas
  const [activePlans, setActivePlans] = useState<Set<number>>(new Set());
  const [activeAnios, setActiveAnios] = useState<Set<number>>(new Set([1, 2, 3]));
  const [showEventos, setShowEventos] = useState(true);
  const [aulaFilter, setAulaFilter] = useState('');
  const [onlyConflicts, setOnlyConflicts] = useState(false);

  // Vista: semanal | mensual | anual
  const [vista, setVista] = useState<'semanal' | 'mensual' | 'anual'>('semanal');
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  // Suscripción auto-actualizable a Google Calendar
  const [alarmaMin, setAlarmaMin] = useState(30);
  const [feedInfo, setFeedInfo] = useState<{
    feedUrl: string;
    googleCalendarUrl: string;
  } | null>(null);
  const [selectedBloque, setSelectedBloque] = useState<MaestroBloque | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        bloques: MaestroBloque[];
        eventosAcademicos: MaestroEvento[];
        planes: PlanCapa[];
      }>('/api/calendario/maestro');
      setBloques(res.bloques);
      setEventos(res.eventosAcademicos);
      setPlanes(res.planes);
      setActivePlans(new Set(res.planes.map((p) => p.id)));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando calendario maestro', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const planColorMap = useMemo(() => {
    const m = new Map<number, string>();
    planes.forEach((p, idx) => m.set(p.id, PLAN_PALETTE[idx % PLAN_PALETTE.length]));
    return m;
  }, [planes]);

  const aulas = useMemo(
    () => Array.from(new Set(bloques.map((b) => b.aula).filter(Boolean) as string[])).sort(),
    [bloques],
  );

  // Detectar conflictos de superposición en la misma aula y día (sobre todos los bloques visibles por capa)
  const { conflicts, conflictBloqueKeys, conflictsByBloque } = useMemo(() => {
    const base = bloques.filter(
      (b) =>
        activePlans.has(b.planId) &&
        activeAnios.has(b.materiaAnio) &&
        (!aulaFilter || b.aula === aulaFilter),
    );
    const list: AulaConflict[] = [];
    const keys = new Set<string>();
    const byBloque = new Map<string, AulaConflict[]>();

    for (let i = 0; i < base.length; i++) {
      const a = base[i];
      const aulaA = (a.aula ?? '').trim();
      if (!aulaA) continue;
      const startA = toMinutes(a.horaInicio);
      const endA = toMinutes(a.horaFin);

      for (let j = i + 1; j < base.length; j++) {
        const b = base[j];
        if (a.diaSemana !== b.diaSemana) continue;
        if (a.catedraId === b.catedraId) continue;
        const aulaB = (b.aula ?? '').trim();
        if (!aulaB || aulaA.toLowerCase() !== aulaB.toLowerCase()) continue;
        if (!cuatrimestresOverlap(a.cuatrimestre, b.cuatrimestre)) continue;

        const startB = toMinutes(b.horaInicio);
        const endB = toMinutes(b.horaFin);
        if (startA < endB && startB < endA) {
          const ovStart = fromMinutes(Math.max(startA, startB));
          const ovEnd = fromMinutes(Math.min(endA, endB));
          const kA = bloqueKey(a);
          const kB = bloqueKey(b);
          const conflict: AulaConflict = {
            key: `${kA}|${kB}`,
            diaSemana: a.diaSemana,
            diaNombre: DIAS.find((d) => d.num === a.diaSemana)?.nombre ?? a.diaNombre,
            aula: aulaA,
            overlapStart: ovStart,
            overlapEnd: ovEnd,
            a,
            b,
          };
          list.push(conflict);
          keys.add(kA);
          keys.add(kB);
          byBloque.set(kA, [...(byBloque.get(kA) ?? []), conflict]);
          byBloque.set(kB, [...(byBloque.get(kB) ?? []), conflict]);
        }
      }
    }

    return { conflicts: list, conflictBloqueKeys: keys, conflictsByBloque: byBloque };
  }, [bloques, activePlans, activeAnios, aulaFilter]);

  const filteredBloques = useMemo(
    () =>
      bloques.filter(
        (b) =>
          activePlans.has(b.planId) &&
          activeAnios.has(b.materiaAnio) &&
          (!aulaFilter || b.aula === aulaFilter) &&
          (!onlyConflicts || conflictBloqueKeys.has(bloqueKey(b))),
      ),
    [bloques, activePlans, activeAnios, aulaFilter, onlyConflicts, conflictBloqueKeys],
  );

  const togglePlan = (id: number) => {
    setActivePlans((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAnio = (a: number) => {
    setActiveAnios((prev) => {
      const next = new Set(prev);
      if (next.has(a)) next.delete(a);
      else next.add(a);
      return next;
    });
  };

  const handleGenerateFeed = async () => {
    try {
      const selectedPlanId = activePlans.size === 1 ? Array.from(activePlans)[0] : null;
      const res = await apiFetch<{ feedUrl: string; googleCalendarUrl: string }>(
        '/api/calendario/suscripcion',
        {
          method: 'POST',
          body: JSON.stringify({
            tipo: 'MAESTRO',
            planId: selectedPlanId,
            alarmaMinutos: alarmaMin,
          }),
        },
      );
      setFeedInfo(res);
      notify('Feed .ICS auto-actualizable listo para conectar a Google Calendar.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error generando suscripción', 'error');
    }
  };

  const monthCells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1);
    const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
    const startOffset = (first.getDay() + 6) % 7;
    const cells: Array<{
      day: number | null;
      clases: MaestroBloque[];
      evs: MaestroEvento[];
    }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ day: null, clases: [], evs: [] });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${cursor.year}-${String(cursor.month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = ((new Date(cursor.year, cursor.month, d).getDay() + 6) % 7) + 1;
      const evs = showEventos ? eventos.filter((e) => e.fechaInicio <= iso && e.fechaFin >= iso) : [];
      const isOff = evs.some((e) => e.tipo === 'FERIADO' || e.tipo === 'RECESO');
      const clases = isOff ? [] : filteredBloques.filter((b) => b.diaSemana === dow);
      cells.push({ day: d, clases, evs });
    }
    return cells;
  }, [cursor, filteredBloques, eventos, showEventos]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-[var(--text-muted)]">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
        Cargando calendario maestro por capas...
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Panel de Capas y Conexión a Google Calendar */}
      <div className="siga-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers className="h-5 w-5 text-[var(--accent)]" />
            <div>
              <h3 className="font-display text-lg font-bold">
                Calendario Maestro de Cátedras por Capas
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Activá o desactivá capas por carrera, año o aula, y conectalo en vivo a Google Calendar.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-[var(--border)] p-0.5 text-xs">
              {(['semanal', 'mensual', 'anual'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVista(v)}
                  className={`rounded-lg px-3 py-1.5 font-bold capitalize ${
                    vista === v
                      ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Capas de Carreras */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase text-[var(--text-muted)]">Carreras:</span>
          {planes.map((p) => {
            const on = activePlans.has(p.id);
            const cls = planColorMap.get(p.id) ?? PLAN_PALETTE[0];
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => togglePlan(p.id)}
                className={`rounded-full border px-3 py-1 text-[11px] font-bold transition ${
                  on ? cls : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] opacity-50'
                }`}
              >
                {p.nombreCorto}
              </button>
            );
          })}
        </div>

        {/* Capas de Años, Aula y Eventos */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase text-[var(--text-muted)]">Años:</span>
            {[1, 2, 3].map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => toggleAnio(a)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                  activeAnios.has(a)
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] text-[var(--text-muted)] opacity-50'
                }`}
              >
                {a}° Año
              </button>
            ))}
          </div>

          <select
            value={aulaFilter}
            onChange={(e) => setAulaFilter(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs"
          >
            <option value="">Todas las aulas</option>
            {aulas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
            <input
              type="checkbox"
              checked={showEventos}
              onChange={(e) => setShowEventos(e.target.checked)}
            />
            Mostrar eventos académicos
          </label>

          <button
            type="button"
            onClick={() => setOnlyConflicts((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
              onlyConflicts
                ? 'border-rose-500 bg-rose-600 text-white'
                : conflicts.length > 0
                  ? 'border-rose-500/45 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {conflicts.length > 0 ? (
              <>
                <AlertTriangle className="h-3.5 w-3.5" />
                {onlyConflicts
                  ? `Mostrando solo conflictos (${conflicts.length})`
                  : `${conflicts.length} conflicto(s) de aula`}
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" /> 0 conflictos de aulas
              </>
            )}
          </button>
        </div>

        {/* Panel de Conflictos de Superposición de Aulas */}
        {conflicts.length > 0 && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/8 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="inline-flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Se detectaron {conflicts.length} superposición(es) de aula en las capas activas
              </p>
              {aulaFilter && (
                <button
                  type="button"
                  onClick={() => setAulaFilter('')}
                  className="rounded-lg border border-rose-500/35 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
                >
                  Ver todas las aulas
                </button>
              )}
            </div>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
              {conflicts.map((cf) => (
                <div
                  key={cf.key}
                  className="flex flex-col justify-between gap-2 rounded-lg border border-rose-500/30 bg-[var(--surface)] p-2.5"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-mono text-[11px] font-bold text-rose-700 dark:text-rose-300">
                        {cf.diaNombre} · {cf.overlapStart}–{cf.overlapEnd}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                        <MapPin className="h-3 w-3" /> {cf.aula}
                      </span>
                    </div>
                    <p className="mt-1 font-semibold text-[var(--text)]">
                      1) {cf.a.materiaNombre} ({cf.a.planNombre} · {cf.a.horaInicio}–{cf.a.horaFin})
                    </p>
                    <p className="font-semibold text-[var(--text)]">
                      2) {cf.b.materiaNombre} ({cf.b.planNombre} · {cf.b.horaInicio}–{cf.b.horaFin})
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAulaFilter(cf.aula);
                        setVista('semanal');
                      }}
                      className="rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] font-semibold hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      Aislar aula en calendario
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Sincronización automática con Google Calendar + Export .ics */}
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
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleGenerateFeed}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white hover:opacity-90 dark:bg-[#0D9488]"
            >
              <CalendarIcon className="h-3.5 w-3.5" /> Conectar a Google Calendar (Auto-actualizable)
            </button>
          </div>
        </div>

        {feedInfo && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs">
            <div className="min-w-0 flex-1">
              <p className="font-bold text-emerald-800 dark:text-emerald-300">
                Feed .ICS auto-actualizable activo (se sincroniza solo con Google Calendar / Apple / Outlook):
              </p>
              <p className="truncate font-mono text-[11px]">{feedInfo.feedUrl}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <a
                href={feedInfo.googleCalendarUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Abrir en Google Calendar
              </a>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(feedInfo.feedUrl);
                  notify('URL .ICS copiada al portapapeles.', 'success');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold"
              >
                <Copy className="h-3.5 w-3.5" /> Copiar URL
              </button>
              <a
                href={feedInfo.feedUrl}
                download="siga820-calendario-maestro.ics"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-semibold"
              >
                <Download className="h-3.5 w-3.5" /> Descargar .ics
              </a>
            </div>
          </div>
        )}
      </div>

      {/* VISTA SEMANAL POR CAPAS */}
      {vista === 'semanal' && (
        <div className="siga-card p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            {DIAS.map((d) => {
              const items = filteredBloques
                .filter((b) => b.diaSemana === d.num)
                .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));
              return (
                <div
                  key={d.num}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3"
                >
                  <p className="mb-2 border-b border-[var(--border)] pb-1.5 font-display text-xs font-bold uppercase text-[var(--accent)]">
                    {d.nombre} ({items.length})
                  </p>
                  {items.length === 0 ? (
                    <p className="py-4 text-center text-[11px] text-[var(--text-muted)]">—</p>
                  ) : (
                    <div className="space-y-2">
                      {items.map((b, i) => {
                        const hasConflict = conflictBloqueKeys.has(bloqueKey(b));
                        return (
                        <button
                          key={`${b.catedraId}-${i}`}
                          type="button"
                          onClick={() => setSelectedBloque(b)}
                          className={`w-full rounded-lg border p-2 text-left transition hover:scale-[1.01] ${
                            hasConflict
                              ? 'border-rose-500 bg-rose-500/15 text-rose-900 ring-2 ring-rose-500/50 dark:text-rose-100'
                              : planColorMap.get(b.planId) ?? PLAN_PALETTE[0]
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <p className="font-mono text-[11px] font-bold">
                              {b.horaInicio}–{b.horaFin}
                            </p>
                            {hasConflict && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                                <AlertTriangle className="h-2.5 w-2.5" /> Choque
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] font-bold leading-tight">{b.materiaNombre}</p>
                          <p className="mt-0.5 text-[11px] opacity-85">
                            {b.planNombre} · {b.materiaAnio}° · Com. {b.comision}
                          </p>
                          {b.aula && (
                            <p className="mt-0.5 flex items-center gap-0.5 text-[11px] opacity-85">
                              <MapPin className="h-2.5 w-2.5" /> {b.aula}
                            </p>
                          )}
                        </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VISTA MENSUAL POR CAPAS */}
      {vista === 'mensual' && (
        <div className="siga-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h4 className="font-display text-base font-bold">
              {MESES[cursor.month]} {cursor.year}
            </h4>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setCursor((c) =>
                    c.month === 0 ? { year: c.year - 1, month: 11 } : { year: c.year, month: c.month - 1 },
                  )
                }
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setCursor((c) =>
                    c.month === 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: c.month + 1 },
                  )
                }
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase text-[var(--text-muted)]">
            {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((x) => (
              <div key={x} className="py-1">{x}</div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {monthCells.map((cell, idx) => (
              <div
                key={idx}
                className={`min-h-[82px] rounded-lg border p-1 text-left ${
                  cell.day ? 'border-[var(--border)] bg-[var(--bg)]' : 'border-transparent'
                }`}
              >
                {cell.day && (
                  <>
                    <p className="font-mono text-[11px] font-bold text-[var(--text-muted)]">{cell.day}</p>
                    <div className="mt-0.5 space-y-0.5">
                      {cell.evs.map((e) => (
                        <div key={e.id} className="truncate rounded bg-rose-500/15 px-1 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                          {e.titulo}
                        </div>
                      ))}
                      {cell.clases.slice(0, 3).map((b, i) => (
                        <button
                          key={`${b.catedraId}-${i}`}
                          type="button"
                          onClick={() => setSelectedBloque(b)}
                          className={`block w-full truncate rounded border px-1 text-left text-[11px] font-semibold ${
                            planColorMap.get(b.planId) ?? PLAN_PALETTE[0]
                          }`}
                        >
                          {b.horaInicio} {b.materiaNombre}
                        </button>
                      ))}
                      {cell.clases.length > 3 && (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          +{cell.clases.length - 3} más
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* VISTA ANUAL */}
      {vista === 'anual' && (
        <div className="siga-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h4 className="font-display text-base font-bold">Calendario Anual {cursor.year}</h4>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCursor((c) => ({ ...c, year: c.year - 1 }))}
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setCursor((c) => ({ ...c, year: c.year + 1 }))}
                className="rounded-lg border border-[var(--border)] p-1.5"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {MESES.map((mesNombre, mIdx) => {
              const prefix = `${cursor.year}-${String(mIdx + 1).padStart(2, '0')}`;
              const evsMes = eventos.filter(
                (e) => e.fechaInicio.startsWith(prefix) || e.fechaFin.startsWith(prefix),
              );
              return (
                <button
                  key={mesNombre}
                  type="button"
                  onClick={() => {
                    setCursor({ year: cursor.year, month: mIdx });
                    setVista('mensual');
                  }}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-left hover:border-[var(--accent)]"
                >
                  <p className="font-display text-xs font-bold text-[var(--accent)]">{mesNombre}</p>
                  {evsMes.length === 0 ? (
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      Cursada regular ({filteredBloques.length} bloques/sem)
                    </p>
                  ) : (
                    <div className="mt-1.5 space-y-1">
                      {evsMes.slice(0, 3).map((e) => (
                        <p key={e.id} className="truncate text-[11px] font-semibold">
                          • {e.fechaInicio.slice(8, 10)}/{e.fechaInicio.slice(5, 7)} {e.titulo}
                        </p>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal detalle de bloque */}
      {selectedBloque && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[11px] font-bold uppercase text-[var(--accent)]">
                  {selectedBloque.planNombre} · {selectedBloque.materiaAnio}° Año · Com. {selectedBloque.comision}
                </p>
                <h4 className="font-display text-base font-bold">{selectedBloque.materiaNombre}</h4>
              </div>
              <button type="button" onClick={() => setSelectedBloque(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-1.5 text-xs">
              <p>
                <strong>Horario:</strong> {selectedBloque.diaNombre} {selectedBloque.horaInicio} – {selectedBloque.horaFin}
              </p>
              {selectedBloque.aula && (
                <p className="flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" /> <strong>Aula:</strong> {selectedBloque.aula}
                </p>
              )}
              {selectedBloque.docentes && (
                <p className="flex items-center gap-1">
                  <Users className="h-3.5 w-3.5 text-[var(--accent)]" /> <strong>Docentes:</strong> {selectedBloque.docentes}
                </p>
              )}
              {selectedBloque.comentarios && (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-[11px]">
                  <p className="font-bold">Comentarios:</p>
                  <p className="mt-0.5 text-[var(--text-muted)]">{selectedBloque.comentarios}</p>
                </div>
              )}
              {(conflictsByBloque.get(bloqueKey(selectedBloque)) ?? []).length > 0 && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs">
                  <p className="inline-flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="h-4 w-4" /> Superposición de aula detectada
                  </p>
                  <ul className="mt-1.5 space-y-1 text-[11px] text-rose-800 dark:text-rose-200">
                    {(conflictsByBloque.get(bloqueKey(selectedBloque)) ?? []).map((cf) => {
                      const other = cf.a.catedraId === selectedBloque.catedraId ? cf.b : cf.a;
                      return (
                        <li key={cf.key}>
                          • Choca con <strong>{other.materiaNombre}</strong> ({other.planNombre} · {other.horaInicio}–{other.horaFin}) entre <strong>{cf.overlapStart}–{cf.overlapEnd}</strong> en <strong>{cf.aula}</strong>.
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

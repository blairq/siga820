import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Lock,
  Sparkles,
  Users,
  XCircle,
  RotateCcw,
  Info,
} from 'lucide-react';
import { MateriaEvaluada } from '../lib/api';

interface Props {
  materias: MateriaEvaluada[];
  planNombre: string;
  onSelectMateria?: (m: MateriaEvaluada) => void;
}

export function CorrelationMap({ materias, planNombre, onSelectMateria }: Props) {
  const [selectedNum, setSelectedNum] = useState<number | null>(null);
  const [simMode, setSimMode] = useState(false);
  const [simulated, setSimulated] = useState<Set<number>>(new Set());

  const byYear = useMemo(() => {
    const groups: Record<number, MateriaEvaluada[]> = { 1: [], 2: [], 3: [] };
    for (const m of materias) {
      const y = m.anio >= 1 && m.anio <= 3 ? m.anio : 1;
      groups[y].push(m);
    }
    return groups;
  }, [materias]);

  // Compute simulated unlocks client-side based on cursar.faltantes
  const simUnlocked = useMemo(() => {
    if (!simMode || simulated.size === 0) return new Set<number>();
    const unlocked = new Set<number>();
    const statusMap = new Map<number, 'APROBADA' | 'REGULAR' | 'DESAPROBADA' | 'PENDIENTE'>();
    for (const m of materias) {
      statusMap.set(m.numero, simulated.has(m.numero) ? 'APROBADA' : m.estado);
    }
    for (const m of materias) {
      if (m.estado === 'APROBADA' || m.cursar.habilitada) continue;
      const stillBlocked = m.cursar.faltantes.some((f) => {
        if (f.materiaNumero !== undefined) {
          const st = statusMap.get(f.materiaNumero);
          if (f.tipo === 'REQUIERE_REGULAR') return st !== 'REGULAR' && st !== 'APROBADA';
          return st !== 'APROBADA';
        }
        if (f.anio !== undefined) {
          const yearMats = materias.filter((x) => x.anio === f.anio);
          if (f.tipo === 'ANIO_COMPLETO_REGULAR') {
            return yearMats.some((x) => {
              const st = statusMap.get(x.numero);
              return st !== 'REGULAR' && st !== 'APROBADA';
            });
          }
          return yearMats.some((x) => statusMap.get(x.numero) !== 'APROBADA');
        }
        return true;
      });
      if (!stillBlocked) unlocked.add(m.numero);
    }
    return unlocked;
  }, [materias, simMode, simulated]);

  const selected = materias.find((m) => m.numero === selectedNum) ?? null;

  const prereqNumbers = useMemo(() => {
    if (!selected) return new Set<number>();
    const set = new Set<number>();
    for (const f of [...selected.cursar.faltantes, ...selected.final.faltantes]) {
      if (f.materiaNumero) set.add(f.materiaNumero);
    }
    return set;
  }, [selected]);

  const toggleSim = (num: number) => {
    setSimulated((prev) => {
      const next = new Set(prev);
      if (next.has(num)) next.delete(num);
      else next.add(num);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <div>
          <h3 className="font-display text-lg font-bold text-[var(--text)]">
            Mapa Interactivo de Correlatividades
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            {planNombre} · Tocá una materia para ver requisitos o activá el simulador.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSimMode((v) => !v);
              if (simMode) setSimulated(new Set());
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              simMode
                ? 'bg-[#D97706] text-white shadow-sm'
                : 'border border-[var(--border-strong)] bg-[var(--bg)] text-[var(--text)] hover:border-[#D97706]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {simMode ? 'Simulador Activo' : '¿Qué pasa si apruebo X?'}
          </button>
          {simMode && simulated.size > 0 && (
            <button
              type="button"
              onClick={() => setSimulated(new Set())}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
            >
              <RotateCcw className="h-3 w-3" />
              Limpiar ({simulated.size})
            </button>
          )}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 px-1 text-[11px] font-medium text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Aprobada
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-sky-500" /> Regular
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-teal-500" /> Disponible para cursar
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-400" /> Bloqueada
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Desaprobada
        </span>
        {simMode && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Desbloqueada en simulación ({simUnlocked.size})
          </span>
        )}
      </div>

      {/* Panel de detalle SIEMPRE visible y fijo arriba al scrollear */}
      <div className="sticky top-[4.25rem] z-10 rounded-2xl border border-[#0D9488]/40 bg-[var(--surface)]/95 p-4 shadow-md backdrop-blur-md">
        {selected ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                  UC {selected.numero} · {selected.anio}° Año · {selected.regimen}
                  {selected.notaFinal !== null ? ` · Nota: ${selected.notaFinal}` : ''}
                </span>
                <h4 className="font-display text-base font-bold text-[var(--text)] sm:text-lg">
                  {selected.nombre}
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[var(--brand-soft)] px-3 py-1 text-xs font-semibold text-[var(--text)]">
                  Estado: {selected.estado}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedNum(null)}
                  className="rounded-lg border border-[var(--border)] px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                >
                  Limpiar
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/60 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Para cursar
                </p>
                {selected.cursar.habilitada ? (
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" /> Habilitada para cursar
                  </p>
                ) : (
                  <ul className="mt-1.5 space-y-1 text-xs text-rose-600 dark:text-rose-400">
                    {selected.cursar.faltantes.map((f, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{f.motivo}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/60 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Para aprobar (Final)
                </p>
                {selected.final.habilitada ? (
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" /> Habilitada para mesa de final
                  </p>
                ) : (
                  <ul className="mt-1.5 space-y-1 text-xs text-amber-800 dark:text-amber-300">
                    {selected.final.faltantes.map((f, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{f.motivo}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2.5 text-xs text-[var(--text-muted)]">
            <Info className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span>
              <strong>Detalle de materia:</strong> tocá cualquier unidad curricular del mapa para ver acá al instante sus requisitos para cursar y para rendir final.
            </span>
          </div>
        )}
      </div>

      {/* 3-Year Column Board */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {[1, 2, 3].map((year) => (
          <div key={year} className="rounded-2xl border border-[var(--border)] bg-[var(--bg-subtle)]/70 p-3.5">
            <div className="mb-3 flex items-center justify-between px-1">
              <span className="font-display text-sm font-bold text-[var(--text)]">
                {year}° Año
              </span>
              <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-muted)]">
                {byYear[year].filter((m) => m.estado === 'APROBADA').length} / {byYear[year].length}
              </span>
            </div>

            <div className="space-y-2">
              {byYear[year].map((m) => {
                const isSim = simulated.has(m.numero);
                const isUnlockedSim = simUnlocked.has(m.numero);
                const isSelected = selectedNum === m.numero;
                const isPrereq = prereqNumbers.has(m.numero);

                let style =
                  'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]';
                let icon = <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />;

                if (isSim) {
                  style =
                    'border-amber-500 bg-amber-500/15 text-[var(--text)] ring-2 ring-amber-500/30';
                  icon = <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-500" />;
                } else if (m.estado === 'APROBADA') {
                  style =
                    'border-emerald-500/35 bg-emerald-500/8 text-[var(--text)]';
                  icon = <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />;
                } else if (m.estado === 'REGULAR') {
                  style =
                    'border-sky-500/35 bg-sky-500/8 text-[var(--text)]';
                  icon = <Clock className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />;
                } else if (m.estado === 'DESAPROBADA') {
                  style =
                    'border-rose-500/35 bg-rose-500/8 text-[var(--text)]';
                  icon = <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />;
                } else if (isUnlockedSim) {
                  style =
                    'border-amber-400 bg-amber-500/10 text-[var(--text)] ring-1 ring-amber-400/50';
                  icon = <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-500" />;
                } else if (m.cursar.habilitada) {
                  style =
                    'border-teal-500/40 bg-teal-500/7 text-[var(--text)]';
                  icon = <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-teal-500" />;
                }

                if (isSelected) style += ' ring-2 ring-[#0D9488] border-[#0D9488]';
                else if (isPrereq) style += ' ring-2 ring-amber-500/60';

                return (
                  <button
                    key={m.numero}
                    type="button"
                    onClick={() => {
                      if (simMode && m.estado !== 'APROBADA') {
                        toggleSim(m.numero);
                      } else {
                        setSelectedNum(isSelected ? null : m.numero);
                        onSelectMateria?.(m);
                      }
                    }}
                    className={`flex w-full items-start gap-2.5 rounded-xl border p-2.5 text-left transition hover:-translate-y-0.5 hover:shadow-sm ${style}`}
                  >
                    <span className="mt-0.5 font-mono text-[11px] font-bold text-[var(--text-muted)]">
                      {String(m.numero).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold leading-snug">{m.nombre}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <span className="rounded bg-[var(--brand-soft)] px-1.5 py-0.5 font-mono">
                          {m.regimen}
                        </span>
                        {m.parejaPedagogica && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-violet-500/12 px-1.5 py-0.5 font-semibold text-violet-700 dark:text-violet-300">
                            <Users className="h-2.5 w-2.5" /> 2 doc.
                          </span>
                        )}
                        {m.notaFinal !== null && (
                          <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                            Nota: {m.notaFinal}
                          </span>
                        )}
                        {isUnlockedSim && (
                          <span className="font-semibold text-amber-600 dark:text-amber-300">
                            ¡Desbloqueada!
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-0.5">{icon}</div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

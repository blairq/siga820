import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Check,
  RotateCcw,
  Search,
  GraduationCap,
  BookOpen,
  Building2,
  Settings2,
  Eye,
  RefreshCw,
  AlertTriangle,
  Sparkles,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

type RolRBAC = 'ESTUDIANTE' | 'DOCENTE' | 'SECRETARIA' | 'ADMIN' | 'AUDITORIA';
type NivelRiesgo = 'read' | 'write' | 'critical';

interface PermisoDef {
  codigo: string;
  nombre: string;
  descripcion: string;
  categoria: string;
  riesgo: NivelRiesgo;
  esMutacion: boolean;
}

interface CategoriaMeta {
  id: string;
  nombre: string;
  descripcion: string;
}

interface RolMeta {
  rol: RolRBAC;
  nombre: string;
  descripcion: string;
  guardrail?: string;
}

interface LockState {
  locked: boolean;
  forcedValue?: boolean;
  reason?: string;
}

interface RbacResponse {
  categorias: CategoriaMeta[];
  permisos: PermisoDef[];
  roles: RolMeta[];
  rolesOrder: RolRBAC[];
  usuariosPorRol: Record<RolRBAC, number>;
  matriz: Record<RolRBAC, Record<string, boolean>>;
  locks: Record<RolRBAC, Record<string, LockState>>;
  personalizaciones: number;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const ROLE_VISUAL: Record<
  RolRBAC,
  { icon: typeof GraduationCap; gradient: string; bar: string; ring: string }
> = {
  ESTUDIANTE: {
    icon: GraduationCap,
    gradient: 'from-[#0D9488] to-[#0F766E]',
    bar: 'bg-[#0D9488]',
    ring: 'text-teal-600 dark:text-teal-400',
  },
  DOCENTE: {
    icon: BookOpen,
    gradient: 'from-[#16375E] to-[#0F2744]',
    bar: 'bg-[#1E4976]',
    ring: 'text-sky-600 dark:text-sky-400',
  },
  SECRETARIA: {
    icon: Building2,
    gradient: 'from-[#D97706] to-[#B45309]',
    bar: 'bg-[#D97706]',
    ring: 'text-amber-600 dark:text-amber-400',
  },
  ADMIN: {
    icon: Settings2,
    gradient: 'from-[#0F2744] to-[#0D9488]',
    bar: 'bg-gradient-to-r from-[#0F2744] to-[#0D9488]',
    ring: 'text-[#0F2744] dark:text-[#2DD4BF]',
  },
  AUDITORIA: {
    icon: Eye,
    gradient: 'from-[#475569] to-[#334155]',
    bar: 'bg-slate-500',
    ring: 'text-slate-600 dark:text-slate-300',
  },
};

const RISK_BADGE: Record<NivelRiesgo, { label: string; cls: string }> = {
  read: {
    label: 'Lectura',
    cls: 'bg-teal-500/12 text-teal-700 border-teal-500/25 dark:text-teal-300',
  },
  write: {
    label: 'Escritura',
    cls: 'bg-amber-500/12 text-amber-700 border-amber-500/25 dark:text-amber-300',
  },
  critical: {
    label: 'Crítico',
    cls: 'bg-rose-500/12 text-rose-700 border-rose-500/25 dark:text-rose-300',
  },
};

export function RbacMatrixView({ notify }: Props) {
  const [data, setData] = useState<RbacResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [riskFilter, setRiskFilter] = useState<string>('ALL');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<RbacResponse>('/api/admin/rbac');
      setData(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando matriz RBAC', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggle = async (rol: RolRBAC, permiso: string, currentValue: boolean) => {
    if (!data) return;
    const nextValue = !currentValue;
    const key = `${rol}:${permiso}`;
    setBusyKey(key);

    // Actualización optimista
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        matriz: {
          ...prev.matriz,
          [rol]: {
            ...prev.matriz[rol],
            [permiso]: nextValue,
          },
        },
      };
    });

    try {
      await apiFetch('/api/admin/rbac/toggle', {
        method: 'PUT',
        body: JSON.stringify({ rol, permiso, habilitado: nextValue }),
      });
      notify(
        `${nextValue ? 'Habilitado' : 'Revocado'} "${permiso}" para ${rol}.`,
        'success',
      );
      // Refrescar conteo de personalizaciones silenciosamente
      const fresh = await apiFetch<RbacResponse>('/api/admin/rbac').catch(() => null);
      if (fresh) setData(fresh);
    } catch (e) {
      // Rollback optimista
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          matriz: {
            ...prev.matriz,
            [rol]: {
              ...prev.matriz[rol],
              [permiso]: currentValue,
            },
          },
        };
      });
      notify(e instanceof Error ? e.message : 'No se pudo actualizar el permiso', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('¿Restaurar todos los permisos a la configuración institucional por defecto?')) {
      return;
    }
    setResetting(true);
    try {
      await apiFetch('/api/admin/rbac/reset', { method: 'POST' });
      notify('Matriz RBAC restaurada a los valores por defecto.', 'success');
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error restaurando matriz RBAC', 'error');
    } finally {
      setResetting(false);
    }
  };

  const filteredCategorias = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.categorias
      .filter((cat) => catFilter === 'ALL' || cat.id === catFilter)
      .map((cat) => {
        const permisos = data.permisos.filter((p) => {
          if (p.categoria !== cat.id) return false;
          if (riskFilter !== 'ALL' && p.riesgo !== riskFilter) return false;
          if (!q) return true;
          return (
            p.nombre.toLowerCase().includes(q) ||
            p.codigo.toLowerCase().includes(q) ||
            p.descripcion.toLowerCase().includes(q)
          );
        });
        return { ...cat, permisos };
      })
      .filter((cat) => cat.permisos.length > 0);
  }, [data, search, catFilter, riskFilter]);

  if (loading && !data) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  if (!data) return null;

  const totalPermisos = data.permisos.length;

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-gradient-to-br from-[#08121E] via-[#0F2744] to-[#0D9488] p-6 text-white shadow-lg sm:p-7">
        <div className="pointer-events-none absolute -right-12 -top-12 h-56 w-56 rounded-full bg-[#2DD4BF]/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 left-20 h-48 w-48 rounded-full bg-[#D97706]/15 blur-3xl" />

        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-teal-200 backdrop-blur">
              <ShieldCheck className="h-3.5 w-3.5 text-[#2DD4BF]" />
              RBAC Dinámico · Enforcement real en D1
            </div>
            <h2 className="mt-2.5 font-display text-2xl font-bold tracking-tight sm:text-3xl">
              Matriz de Seguridad y Permisos por Rol
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-200/90 sm:text-sm">
              Activá o revocá permisos granulares en tiempo real. Cada cambio se valida contra
              guardrails de seguridad (<em>anti-lockout</em> en Administrador y <em>solo lectura</em>{' '}
              en Auditoría Ministerial) y queda registrado en la bitácora inmutable.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {data.personalizaciones > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-1.5 font-mono text-[11px] font-semibold text-amber-200 ring-1 ring-amber-400/30">
                <Sparkles className="h-3.5 w-3.5" />
                {data.personalizaciones} regla(s) personalizada(s)
              </span>
            )}
            <button
              type="button"
              disabled={resetting}
              onClick={handleReset}
              className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white backdrop-blur transition hover:bg-white/20 disabled:opacity-50"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
              Restaurar defaults
            </button>
          </div>
        </div>
      </div>

      {/* 5 Role Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {data.roles.map((r) => {
          const vis = ROLE_VISUAL[r.rol];
          const Icon = vis.icon;
          const activeCount = Object.values(data.matriz[r.rol] ?? {}).filter(Boolean).length;
          const pct = Math.round((activeCount / totalPermisos) * 100);
          const users = data.usuariosPorRol[r.rol] ?? 0;

          return (
            <div key={r.rol} className="siga-card flex flex-col justify-between p-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br ${vis.gradient} text-white shadow-sm`}
                  >
                    <Icon className="h-4.5 w-4.5" />
                  </div>
                  {r.guardrail && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      <Lock className="h-2.5 w-2.5" />
                      {r.guardrail}
                    </span>
                  )}
                </div>

                <h3 className="mt-3 font-display text-sm font-bold text-[var(--text)]">
                  {r.nombre}
                </h3>
                <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                  <Users className="h-3 w-3" /> {users} {users === 1 ? 'usuario' : 'usuarios'}
                </p>
              </div>

              <div className="mt-3">
                <div className="mb-1 flex items-baseline justify-between">
                  <span className="font-mono text-xs font-bold text-[var(--text)]">
                    {activeCount}
                    <span className="font-normal text-[var(--text-muted)]">/{totalPermisos}</span>
                  </span>
                  <span className={`font-mono text-[10px] font-bold ${vis.ring}`}>{pct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${vis.bar}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Filters Toolbar (2 filas para que el buscador tenga ancho real) */}
      <div className="siga-card space-y-3 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="search"
              placeholder="Buscar permiso por nombre, descripción o código..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 pl-9 pr-3 text-xs sm:text-sm"
            />
          </div>

          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs font-semibold"
            aria-label="Filtrar por nivel de riesgo"
          >
            <option value="ALL">Todos los riesgos</option>
            <option value="read">Solo Lectura</option>
            <option value="write">Escritura</option>
            <option value="critical">Críticos</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCatFilter('ALL')}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                catFilter === 'ALL'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Todos
            </button>
            {data.categorias.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCatFilter(c.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  catFilter === c.id
                    ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                    : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {c.nombre}
              </button>
            ))}
          </div>
          <p className="text-[10px] text-[var(--text-muted)]">
            <span className="font-semibold text-emerald-600">● Permitido</span> ·{' '}
            <span className="font-semibold text-slate-400">○ Denegado</span> ·{' '}
            <span className="font-semibold text-amber-600">🔒 Guardrail</span>
          </p>
        </div>
      </div>

      {/* Interactive Permission Matrix Table */}
      <div className="siga-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)]/80">
                <th className="sticky left-0 z-10 min-w-[290px] border-r border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Permiso / Módulo
                </th>
                {data.roles.map((r) => {
                  const Icon = ROLE_VISUAL[r.rol].icon;
                  return (
                    <th key={r.rol} className="px-3 py-3.5 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <Icon className="h-4 w-4 text-[var(--accent)]" />
                        <span className="text-[11px] font-bold text-[var(--text)]">
                          {r.nombre}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {filteredCategorias.length === 0 ? (
                <tr>
                  <td
                    colSpan={data.roles.length + 1}
                    className="py-12 text-center text-sm text-[var(--text-muted)]"
                  >
                    No hay permisos que coincidan con tu búsqueda.
                  </td>
                </tr>
              ) : (
                filteredCategorias.map((cat) => (
                  <FragmentGroup
                    key={cat.id}
                    cat={cat}
                    roles={data.roles}
                    matriz={data.matriz}
                    locks={data.locks}
                    busyKey={busyKey}
                    onToggle={handleToggle}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--bg-subtle)]/50 px-5 py-3 text-[11px] text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0D9488] text-white">
                <Check className="h-2.5 w-2.5" />
              </span>
              Permitido
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-4 w-4 rounded-full border border-[var(--border-strong)] bg-[var(--surface)]" />
              Denegado
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-amber-500" />
              Protegido por guardrail
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
            Los cambios aplican al instante y quedan auditados.
          </span>
        </div>
      </div>
    </div>
  );
}

function FragmentGroup({
  cat,
  roles,
  matriz,
  locks,
  busyKey,
  onToggle,
}: {
  cat: CategoriaMeta & { permisos: PermisoDef[] };
  roles: RolMeta[];
  matriz: Record<RolRBAC, Record<string, boolean>>;
  locks: Record<RolRBAC, Record<string, LockState>>;
  busyKey: string | null;
  onToggle: (rol: RolRBAC, permiso: string, currentValue: boolean) => void;
}) {
  return (
    <>
      <tr className="border-y border-[var(--border)] bg-[var(--brand-soft)]">
        <td
          colSpan={roles.length + 1}
          className="px-5 py-2.5"
        >
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-display text-xs font-bold uppercase tracking-wider text-[var(--text)]">
              {cat.nombre}
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">{cat.descripcion}</span>
          </div>
        </td>
      </tr>

      {cat.permisos.map((p) => {
        const risk = RISK_BADGE[p.riesgo];
        return (
          <tr
            key={p.codigo}
            className="group border-b border-[var(--border)]/60 transition hover:bg-[var(--bg-subtle)]/45"
          >
            <td className="sticky left-0 z-10 border-r border-[var(--border)] bg-[var(--surface)] px-5 py-3 transition group-hover:bg-[var(--bg-subtle)]/90">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[var(--text)]">{p.nombre}</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${risk.cls}`}
                >
                  {risk.label}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">
                {p.descripcion}
              </p>
              <code className="mt-1 inline-block rounded bg-[var(--brand-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                {p.codigo}
              </code>
            </td>

            {roles.map((r) => {
              const enabled = Boolean(matriz[r.rol]?.[p.codigo]);
              const lock = locks[r.rol]?.[p.codigo];
              const isLocked = Boolean(lock?.locked);
              const isBusy = busyKey === `${r.rol}:${p.codigo}`;

              return (
                <td key={r.rol} className="px-3 py-3 text-center">
                  <button
                    type="button"
                    disabled={isLocked || isBusy}
                    title={
                      isLocked
                        ? lock?.reason || 'Protegido por política de seguridad'
                        : `${enabled ? 'Revocar' : 'Habilitar'} ${p.codigo} para ${r.nombre}`
                    }
                    onClick={() => onToggle(r.rol, p.codigo, enabled)}
                    aria-label={`${r.nombre} - ${p.nombre}: ${enabled ? 'Habilitado' : 'Denegado'}`}
                    aria-pressed={enabled}
                    className={`relative mx-auto inline-flex h-8 w-14 items-center rounded-full border transition-all duration-200 ${
                      isLocked
                        ? enabled
                          ? 'cursor-not-allowed border-[#0D9488]/40 bg-[#0D9488]/20'
                          : 'cursor-not-allowed border-[var(--border)] bg-[var(--bg-subtle)]/80 opacity-70'
                        : enabled
                          ? 'cursor-pointer border-[#0D9488] bg-[#0D9488] shadow-sm shadow-[#0D9488]/25 hover:bg-[#0F766E]'
                          : 'cursor-pointer border-[var(--border-strong)] bg-[var(--bg-subtle)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 transform items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-200 ${
                        enabled ? 'translate-x-7' : 'translate-x-0.5'
                      }`}
                    >
                      {isBusy ? (
                        <RefreshCw className="h-3 w-3 animate-spin text-[#0D9488]" />
                      ) : isLocked ? (
                        <Lock
                          className={`h-3 w-3 ${enabled ? 'text-[#0D9488]' : 'text-slate-400'}`}
                        />
                      ) : enabled ? (
                        <Check className="h-3.5 w-3.5 text-[#0D9488]" />
                      ) : null}
                    </span>
                  </button>
                </td>
              );
            })}
          </tr>
        );
      })}
    </>
  );
}

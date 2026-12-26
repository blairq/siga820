import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Eye,
  ShieldCheck,
  RefreshCw,
  Activity,
  Download,
  Search,
  ChevronDown,
  ChevronRight,
  X,
  Bot,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';

interface AuditRow {
  id: number;
  usuarioEmail: string | null;
  usuarioNombre: string | null;
  usuarioRol: string | null;
  accion: string;
  entidad: string;
  entidadId: string | null;
  detalle: unknown;
  ipOOrigen?: string | null;
  createdAt: string;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type DisplayItem =
  | { kind: 'single'; row: AuditRow }
  | { kind: 'group'; key: string; accion: string; rows: AuditRow[] };

function badgeClassForAction(accion: string): string {
  if (/BAJA|DELETE|RESET|REVOC|ROL|RBAC/i.test(accion)) {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
  }
  if (/EXCEPCION|MODIFICACION|BACKUP|PRIVACIDAD/i.test(accion)) {
    return 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
  }
  return 'bg-[var(--accent-soft)] text-[var(--accent)]';
}

export function AuditoriaView({ notify }: Props) {
  const [registros, setRegistros] = useState<AuditRow[]>([]);
  const [accionFilter, setAccionFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [inspectRow, setInspectRow] = useState<AuditRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = accionFilter
        ? `?accion=${encodeURIComponent(accionFilter)}&limit=300`
        : '?limit=300';
      const res = await apiFetch<{ registros: AuditRow[] }>(`/api/auditoria${qs}`);
      setRegistros(res.registros);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando auditoría', 'error');
    } finally {
      setLoading(false);
    }
  }, [accionFilter, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const distinctActions = useMemo(() => {
    const set = new Set<string>(registros.map((r) => r.accion));
    return Array.from(set).sort();
  }, [registros]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return registros;
    return registros.filter((r) => {
      const text = [
        r.accion,
        r.entidad,
        r.entidadId ?? '',
        r.usuarioNombre ?? '',
        r.usuarioEmail ?? '',
        r.ipOOrigen ?? '',
        r.detalle ? JSON.stringify(r.detalle) : '',
      ]
        .join(' ')
        .toLowerCase();
      return text.includes(q);
    });
  }, [registros, search]);

  // Agrupar lotes consecutivos idénticos de IMPORTACION_SEED_DATA para que no tapen eventos críticos
  const displayItems = useMemo<DisplayItem[]>(() => {
    const out: DisplayItem[] = [];
    let i = 0;
    while (i < filtered.length) {
      const cur = filtered[i];
      if (cur.accion === 'IMPORTACION_SEED_DATA') {
        const batch: AuditRow[] = [cur];
        let j = i + 1;
        while (j < filtered.length && filtered[j].accion === 'IMPORTACION_SEED_DATA') {
          batch.push(filtered[j]);
          j += 1;
        }
        if (batch.length > 1) {
          out.push({
            kind: 'group',
            key: `seed-${batch[0].id}-${batch.length}`,
            accion: cur.accion,
            rows: batch,
          });
          i = j;
          continue;
        }
      }
      out.push({ kind: 'single', row: cur });
      i += 1;
    }
    return out;
  }, [filtered]);

  const exportCsv = () => {
    const header = ['id', 'fecha', 'accion', 'usuario_email', 'rol', 'entidad', 'entidad_id', 'origen', 'detalle_json'];
    const lines = [
      header.join(','),
      ...filtered.map((r) =>
        [
          r.id,
          r.createdAt,
          r.accion,
          r.usuarioEmail ?? '',
          r.usuarioRol ?? '',
          r.entidad,
          r.entidadId ?? '',
          r.ipOOrigen ?? '',
          r.detalle ? JSON.stringify(r.detalle) : '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `siga820-auditoria-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-600 text-white">
            <Eye className="h-5 w-5" />
          </div>
          <div>
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
              Supervisión Ministerial · Solo Lectura
            </p>
            <h2 className="font-display text-xl font-bold text-[var(--text)]">
              Bitácora de Auditoría
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Registro cronológico de eventos sensibles. Hacé clic en cualquier fila para inspeccionar el detalle completo y origen.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> Exportar CSV ({filtered.length})
          </button>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-3 py-1 text-xs font-semibold text-sky-700 dark:text-sky-300">
            <ShieldCheck className="h-3.5 w-3.5" /> Append-Only · Solo Lectura
          </span>
        </div>
      </div>

      <div className="siga-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent)]" />
            <h3 className="font-display text-base font-bold">
              Eventos registrados ({filtered.length})
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar usuario, entidad, MCP..."
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[#0D9488]"
              />
            </div>
            <SearchableSelect
              value={accionFilter}
              onChange={(val) => setAccionFilter(val)}
              clearable
              clearLabel={`Todas las acciones (${distinctActions.length})`}
              placeholder={`Todas las acciones (${distinctActions.length})`}
              searchPlaceholder="Filtrar acción auditada..."
              className="min-w-[210px]"
              options={distinctActions.map((act) => ({
                value: act,
                label: act,
              }))}
            />
            <button
              type="button"
              onClick={load}
              className="rounded-lg border border-[var(--border)] p-1.5 hover:bg-[var(--bg-subtle)]"
              aria-label="Actualizar"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Acción</th>
                <th className="py-2 pr-3">Usuario / Origen</th>
                <th className="py-2 pr-3">Entidad</th>
                <th className="py-2">Detalle</th>
              </tr>
            </thead>
            <tbody>
              {displayItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                    No hay eventos de auditoría con ese filtro.
                  </td>
                </tr>
              ) : (
                displayItems.map((item) => {
                  if (item.kind === 'group') {
                    const isOpen = Boolean(expandedGroups[item.key]);
                    const first = item.rows[0];
                    return (
                      <>
                        <tr
                          key={item.key}
                          onClick={() =>
                            setExpandedGroups((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                          }
                          className="cursor-pointer border-b border-[var(--border)]/60 bg-[var(--bg-subtle)]/60 hover:bg-[var(--bg-subtle)]"
                        >
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                            {first.createdAt?.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300">
                              {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                              {item.accion} ({item.rows.length} lotes agrupados)
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-[var(--text-muted)]">
                            {first.usuarioNombre || 'Sistema'}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px]">
                            {first.entidad}
                            {first.entidadId ? `#${first.entidadId}` : ''}
                          </td>
                          <td className="py-2.5 text-[11px] font-semibold text-[var(--accent)]">
                            {isOpen ? 'Ocultar lotes' : 'Clic para desplegar los lotes'}
                          </td>
                        </tr>
                        {isOpen &&
                          item.rows.map((r) => (
                            <tr
                              key={r.id}
                              onClick={() => setInspectRow(r)}
                              className="cursor-pointer border-b border-[var(--border)]/40 bg-[var(--bg)]/40 hover:bg-[var(--bg-subtle)]/60"
                            >
                              <td className="py-2 pl-4 pr-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                                #{r.id} · {r.createdAt?.slice(11, 19)}
                              </td>
                              <td className="py-2 pr-3 font-mono text-[11px] text-[var(--text-muted)]">
                                {r.accion}
                              </td>
                              <td className="py-2 pr-3 font-mono text-[11px] text-[var(--text-muted)]">
                                {r.usuarioEmail || '—'}
                              </td>
                              <td className="py-2 pr-3 font-mono text-[11px]">
                                {r.entidad}#{r.entidadId}
                              </td>
                              <td className="py-2 font-mono text-[11px] text-[var(--accent)] underline">
                                Ver JSON completo
                              </td>
                            </tr>
                          ))}
                      </>
                    );
                  }

                  const r = item.row;
                  const isMcp = Boolean(r.ipOOrigen && r.ipOOrigen.startsWith('mcp:'));
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setInspectRow(r)}
                      className="cursor-pointer border-b border-[var(--border)]/60 align-top transition hover:bg-[var(--bg-subtle)]/60"
                    >
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {r.createdAt?.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${badgeClassForAction(r.accion)}`}
                        >
                          {r.accion}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold">{r.usuarioNombre || 'Sistema'}</p>
                        <p className="font-mono text-[11px] text-[var(--text-muted)]">
                          {r.usuarioEmail || '—'}
                        </p>
                        {isMcp && (
                          <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300">
                            <Bot className="h-2.5 w-2.5" /> {r.ipOOrigen}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px]">
                        {r.entidad}
                        {r.entidadId ? `#${r.entidadId}` : ''}
                      </td>
                      <td className="py-2.5 max-w-xs">
                        <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                          {r.detalle ? JSON.stringify(r.detalle) : '—'}
                        </p>
                        {Boolean(r.detalle) && (
                          <span className="text-[11px] font-semibold text-[var(--accent)]">
                            Ver detalle completo →
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de inspección completa de evento */}
      {inspectRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setInspectRow(null)}
        >
          <div
            className="siga-card max-h-[85vh] w-full max-w-xl overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
              <div>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${badgeClassForAction(inspectRow.accion)}`}
                >
                  {inspectRow.accion}
                </span>
                <h4 className="mt-1.5 font-display text-base font-bold">
                  Evento #{inspectRow.id} · {inspectRow.entidad}
                  {inspectRow.entidadId ? `#${inspectRow.entidadId}` : ''}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setInspectRow(null)}
                className="rounded-lg p-1 hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div>
                <p className="text-[11px] uppercase text-[var(--text-muted)]">Fecha UTC</p>
                <p className="font-mono font-semibold">{inspectRow.createdAt}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase text-[var(--text-muted)]">IP / Origen</p>
                <p className="font-mono font-semibold">{inspectRow.ipOOrigen || 'web'}</p>
              </div>
              <div className="col-span-2">
                <p className="text-[11px] uppercase text-[var(--text-muted)]">Actor</p>
                <p className="font-semibold">
                  {inspectRow.usuarioNombre || 'Sistema'} ({inspectRow.usuarioEmail || '—'}) ·{' '}
                  {inspectRow.usuarioRol || '—'}
                </p>
              </div>
            </div>
            <div className="mt-4">
              <p className="mb-1 text-[11px] font-bold uppercase text-[var(--text-muted)]">
                Payload de auditoría (JSON)
              </p>
              <pre className="max-h-72 overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-3 font-mono text-[11px] leading-relaxed">
                {inspectRow.detalle ? JSON.stringify(inspectRow.detalle, null, 2) : 'Sin detalle adicional.'}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

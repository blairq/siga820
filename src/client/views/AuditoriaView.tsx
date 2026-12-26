import { useCallback, useEffect, useState } from 'react';
import { Eye, ShieldCheck, RefreshCw, Activity } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface AuditRow {
  id: number;
  usuarioEmail: string | null;
  usuarioNombre: string | null;
  usuarioRol: string | null;
  accion: string;
  entidad: string;
  entidadId: string | null;
  detalle: unknown;
  createdAt: string;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function AuditoriaView({ notify }: Props) {
  const [registros, setRegistros] = useState<AuditRow[]>([]);
  const [accionFilter, setAccionFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = accionFilter ? `?accion=${encodeURIComponent(accionFilter)}&limit=150` : '?limit=150';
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

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-600 text-white">
            <Eye className="h-5 w-5" />
          </div>
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
              Supervisión Ministerial · Solo Lectura
            </p>
            <h2 className="font-display text-xl font-bold text-[var(--text)]">
              Bitácora Inmutable de Auditoría
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Cualquier intento de escritura desde la cuenta de auditoría es rechazado con HTTP 403 en el servidor.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" /> Integridad verificada
        </span>
      </div>

      <div className="siga-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4.5 w-4.5 text-[var(--accent)]" />
            <h3 className="font-display text-base font-bold">
              Eventos registrados ({registros.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={accionFilter}
              onChange={(e) => setAccionFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs"
            >
              <option value="">Todas las acciones</option>
              <option value="IMPORTACION_SEED_DATA">IMPORTACION_SEED_DATA</option>
              <option value="CARGA_CALIFICACION">CARGA_CALIFICACION</option>
              <option value="INSCRIPCION_CURSADA_EXCEPCION">INSCRIPCION_CURSADA_EXCEPCION</option>
              <option value="REVISION_DOCUMENTO">REVISION_DOCUMENTO</option>
              <option value="CAMBIO_ROL_USUARIO">CAMBIO_ROL_USUARIO</option>
              <option value="PRIVACIDAD_DOCENTE">PRIVACIDAD_DOCENTE</option>
            </select>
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
                <th className="py-2 pr-3">Usuario</th>
                <th className="py-2 pr-3">Entidad</th>
                <th className="py-2">Detalle</th>
              </tr>
            </thead>
            <tbody>
              {registros.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                    No hay eventos de auditoría con ese filtro.
                  </td>
                </tr>
              ) : (
                registros.map((r) => (
                  <tr key={r.id} className="border-b border-[var(--border)]/60 align-top">
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                      {r.createdAt?.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--accent)]">
                        {r.accion}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold">{r.usuarioNombre || 'Sistema'}</p>
                      <p className="font-mono text-[10px] text-[var(--text-muted)]">{r.usuarioEmail || '—'}</p>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">
                      {r.entidad}
                      {r.entidadId ? `#${r.entidadId}` : ''}
                    </td>
                    <td className="py-2.5 font-mono text-[10px] text-[var(--text-muted)] max-w-xs truncate">
                      {r.detalle ? JSON.stringify(r.detalle) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

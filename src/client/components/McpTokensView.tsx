import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface McpTokenItem {
  id: number;
  nombre: string;
  tokenPrefix: string;
  rol: 'ADMIN' | 'SECRETARIA' | 'AUDITORIA';
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  expirado: boolean;
  revocado: boolean;
  activo: boolean;
}

interface CreatedTokenResponse {
  id: number;
  nombre: string;
  token: string;
  tokenPrefix: string;
  rol: string;
  scopes: string[];
  expiresAt: string;
  mcpEndpoint: string;
}

const SCOPE_LABELS: Record<string, string> = {
  'read:catalog': 'Leer catálogo, padrón, mesas y organigrama',
  'write:planes': 'Crear planes DCI y materias',
  'write:catedras': 'Gestionar cátedras y horarios',
  'write:calendario': 'Crear eventos de calendario y ventanas',
  'write:documentos': 'Publicar documentación institucional/académica',
  'write:estudiantes': 'Bedelía: alta de estudiantes e inscripción multi-carrera',
  'write:mesas': 'Mesas de final, plazos y coordinadores de carrera',
  'write:organigrama': 'Editar organigrama institucional (ROM 138/14)',
  'write:calificaciones': 'Cargar calificaciones RAM (append-only)',
  'write:usuarios': 'Usuarios, multi-rol y matriz RBAC (solo Admin)',
  'read:auditoria': 'Ver bitácora de auditoría',
  'admin:setup': 'Instalación: FUSE, Google Drive, DB y logs (solo Admin)',
};

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function McpTokensView({ notify }: Props) {
  const [tokens, setTokens] = useState<McpTokenItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [nombre, setNombre] = useState('Antigravity — Carga de datos');
  const [rol, setRol] = useState<'ADMIN' | 'SECRETARIA' | 'AUDITORIA'>('SECRETARIA');
  const [expiresInHours, setExpiresInHours] = useState(12);
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    'read:catalog',
    'write:planes',
    'write:calendario',
    'write:documentos',
  ]);
  const [justCreated, setJustCreated] = useState<CreatedTokenResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ tokens: McpTokenItem[] }>('/api/admin/mcp-tokens');
      setTokens(res.tokens);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Error cargando tokens MCP', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleScope = (sc: string) => {
    setSelectedScopes((prev) =>
      prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc],
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) return;
    setCreating(true);
    try {
      const res = await apiFetch<CreatedTokenResponse>('/api/admin/mcp-tokens', {
        method: 'POST',
        body: JSON.stringify({
          nombre: nombre.trim(),
          rol,
          expiresInHours,
          scopes: selectedScopes.length > 0 ? selectedScopes : ['read:catalog'],
        }),
      });
      setJustCreated(res);
      notify(`Token MCP creado (vence en ${expiresInHours} hs). Copialo ahora, solo se muestra una vez.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creando token MCP', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (t: McpTokenItem) => {
    if (!window.confirm(`¿Borrar definitivamente el token MCP "${t.nombre}"?`)) return;
    try {
      await apiFetch(`/api/admin/mcp-tokens/${t.id}`, { method: 'DELETE' });
      notify('Token MCP dado de baja.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error borrando token', 'error');
    }
  };

  const mcpJsonSnippet = justCreated
    ? JSON.stringify(
        {
          mcpServers: {
            siga820: {
              url: justCreated.mcpEndpoint,
              headers: {
                Authorization: `Bearer ${justCreated.token}`,
              },
            },
          },
        },
        null,
        2,
      )
    : '';

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="siga-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold">Conexión MCP (Antigravity / Agentes)</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Generá tokens efímeros (por defecto <strong>12 horas</strong>) para que Antigravity cargue datos en{' '}
              <code className="font-mono">/api/mcp</code> con auditoría y auto-revocación (<code className="font-mono">siga_revoke_self_token</code>).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          className="rounded-xl border border-[var(--border)] p-2 hover:bg-[var(--bg-subtle)]"
          aria-label="Actualizar"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Formulario de creación */}
      <form onSubmit={handleCreate} className="siga-card space-y-4 p-5">
        <h3 className="flex items-center gap-2 font-display text-sm font-bold">
          <KeyRound className="h-4 w-4 text-[var(--accent)]" /> Generar nuevo token MCP
        </h3>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Nombre descriptivo *</label>
            <input
              type="text"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              required
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Rol del token</label>
            <select
              value={rol}
              onChange={(e) => setRol(e.target.value as typeof rol)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            >
              <option value="SECRETARIA">Secretaría (carga académica)</option>
              <option value="ADMIN">Administrador (puede borrar tokens)</option>
              <option value="AUDITORIA">Auditoría (estricto solo lectura)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold">Vencimiento</label>
            <select
              value={expiresInHours}
              onChange={(e) => setExpiresInHours(Number(e.target.value))}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
            >
              <option value={1}>1 hora</option>
              <option value={4}>4 horas</option>
              <option value={8}>8 horas</option>
              <option value={12}>12 horas (Recomendado)</option>
              <option value={24}>24 horas (máximo)</option>
            </select>
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[11px] font-semibold">Permisos (scopes) habilitados:</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(SCOPE_LABELS).map(([code, label]) => {
              const disabled =
                (rol === 'AUDITORIA' && code.startsWith('write:')) ||
                (rol !== 'ADMIN' && code === 'admin:setup');
              const active = !disabled && selectedScopes.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleScope(code)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] opacity-60'
                  } disabled:cursor-not-allowed disabled:opacity-30`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
          >
            <Plus className="h-4 w-4" /> Generar Token MCP ({expiresInHours} hs)
          </button>
        </div>
      </form>

      {/* Token recién creado (se muestra UNA SOLA VEZ) */}
      {justCreated && (
        <div className="space-y-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="h-5 w-5" />
            Token generado — copialo ahora (no se volverá a mostrar, solo guardamos su hash SHA-256)
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 font-mono text-xs">
            <span className="break-all">{justCreated.token}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(justCreated.token);
                notify('Token copiado.', 'success');
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0F2744] px-3 py-1.5 font-sans text-[11px] font-bold text-white dark:bg-[#0D9488]"
            >
              <Copy className="h-3.5 w-3.5" /> Copiar Token
            </button>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-xs font-semibold">
              <span>Configuración lista para pegar en Antigravity MCP:</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(mcpJsonSnippet);
                  notify('JSON de configuración MCP copiado.', 'success');
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--accent)]"
              >
                <Copy className="h-3 w-3" /> Copiar JSON
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-[#08121E] p-3.5 font-mono text-[11px] text-teal-200">
              {mcpJsonSnippet}
            </pre>
          </div>

          <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            Cuando Antigravity termine de cargar datos, podés pedirle <em>&quot;dá de baja tu token MCP&quot;</em> y llamará automáticamente a <code className="font-mono">siga_revoke_self_token</code>.
          </p>
        </div>
      )}

      {/* Listado de tokens */}
      <div className="siga-card overflow-hidden">
        <div className="border-b border-[var(--border)] bg-[var(--bg-subtle)] px-5 py-3">
          <h3 className="font-display text-sm font-bold">Tokens MCP emitidos ({tokens.length})</h3>
        </div>
        {tokens.length === 0 ? (
          <p className="p-6 text-xs text-[var(--text-muted)]">No hay tokens MCP activos.</p>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {tokens.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold">{t.nombre}</span>
                    <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px]">
                      {t.tokenPrefix}
                    </span>
                    <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                      {t.rol}
                    </span>
                    {t.activo ? (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                        Activo
                      </span>
                    ) : (
                      <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-bold text-rose-600">
                        {t.expirado ? 'Expirado' : 'Revocado'}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" /> Vence: {t.expiresAt.replace('T', ' ').slice(0, 16)} UTC
                    </span>
                    <span>· Scopes: {t.scopes.join(', ')}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(t)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Borrar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

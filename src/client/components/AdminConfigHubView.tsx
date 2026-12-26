import {
  Bot,
  Database,
  HardDrive,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react';
import { AuthUser, hasPermission } from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';
import { AdminAvanzadoView } from './AdminAvanzadoView';
import { AdminSetupView } from './AdminSetupView';
import { McpTokensView } from './McpTokensView';
import { AdminView } from '../views/AdminView';

export type ConfigTabId = 'avanzado' | 'rbac' | 'setup' | 'mcp' | 'seed' | 'backups';

interface TabDef {
  id: ConfigTabId;
  label: string;
  icon: typeof Settings;
}

interface Props {
  user: AuthUser;
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function AdminConfigHubView({ user, notify }: Props) {
  const hashRoute = useHashRoute();
  const isAdmin = user.rol === 'ADMIN' || (user.roles?.includes('ADMIN') ?? false);

  const tabs: TabDef[] = [];
  if (isAdmin) {
    tabs.push({ id: 'avanzado', label: 'IA, Rate Limit y Espacio', icon: SlidersHorizontal });
  }
  if (hasPermission(user, 'rbac:gestionar')) {
    tabs.push({ id: 'rbac', label: 'Seguridad RBAC', icon: ShieldCheck });
  }
  if (isAdmin) {
    tabs.push({ id: 'setup', label: 'Google Drive / Setup', icon: Wrench });
    tabs.push({ id: 'mcp', label: 'MCP / Antigravity', icon: Bot });
  }
  if (hasPermission(user, 'sistema:seed_y_backup')) {
    tabs.push({ id: 'seed', label: 'Seed Data / Importador', icon: Database });
    tabs.push({ id: 'backups', label: 'Respaldos', icon: HardDrive });
  }

  const segTab = hashRoute.segments[1] as ConfigTabId | undefined;
  const activeTab: ConfigTabId =
    segTab && tabs.some((t) => t.id === segTab)
      ? segTab
      : tabs[0]?.id ?? 'avanzado';

  return (
    <div className="space-y-5">
      {/* Cabecera unificada de Configuración del Sistema */}
      <div className="siga-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
              <Settings className="h-3.5 w-3.5" /> Panel Central de Configuración
            </p>
            <h1 className="font-display text-xl font-extrabold tracking-tight text-[var(--text)]">
              Configuración del Sistema
            </h1>
          </div>
        </div>

        {/* Sub-pestañas unificadas */}
        <div className="mt-4 flex flex-wrap gap-1.5 border-t border-[var(--border)] pt-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => navigateHash(`/configuracion/${t.id}`)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                    : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Contenido de la sub-pestaña activa */}
      {activeTab === 'avanzado' && <AdminAvanzadoView notify={notify} />}
      {activeTab === 'setup' && <AdminSetupView notify={notify} />}
      {activeTab === 'mcp' && <McpTokensView notify={notify} />}
      {(activeTab === 'rbac' || activeTab === 'seed' || activeTab === 'backups') && (
        <AdminView activeSection={activeTab} currentUserId={user.id} notify={notify} />
      )}
    </div>
  );
}

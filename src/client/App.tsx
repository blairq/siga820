import { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Map as MapIcon,
  ClipboardCheck,
  Camera,
  FileText,
  Users,
  Shield,
  ShieldCheck,
  BookOpen,
  FileCheck2,
  Database,
  HardDrive,
  Eye,
  LogOut,
  Sun,
  Moon,
  CheckCircle2,
  AlertCircle,
  Info,
  RefreshCw,
  FolderOpen,
  Calendar,
  Building2,
  GraduationCap,
  BookMarked,
  Wrench,
  Bot,
  Layers,
  MoreHorizontal,
  X,
  Network,
} from 'lucide-react';
import {
  apiFetch,
  AuthUser,
  DemoUser,
  hasPermission,
  ROL_LABELS,
  RolUsuario,
} from './lib/api';
import { LoginView } from './views/LoginView';
import { EstudianteView } from './views/EstudianteView';
import { DocenteView } from './views/DocenteView';
import { SecretariaView } from './views/SecretariaView';
import { AdminView } from './views/AdminView';
import { AuditoriaView } from './views/AuditoriaView';
import { PortalGestionView } from './components/PortalGestionView';
import { AdminSetupView } from './components/AdminSetupView';
import { CatedrasAbmView } from './components/CatedrasAbmView';
import { McpTokensView } from './components/McpTokensView';
import { MesasFinalView } from './components/MesasFinalView';
import { OrganigramaView } from './components/OrganigramaView';
import { navigateHash, parseCurrentHash, useHashRoute } from './lib/hash-router';

interface NavItem {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
}

const NAV_BY_ROLE: Record<RolUsuario, NavItem[]> = {
  ESTUDIANTE: [
    { id: 'inicio', label: 'Inicio', icon: LayoutDashboard },
    { id: 'mapa', label: 'Mapa', icon: MapIcon },
    { id: 'inscripciones', label: 'Inscribirme', icon: ClipboardCheck },
    { id: 'documentacion', label: 'Documentación', icon: FolderOpen },
    { id: 'calendario', label: 'Calendario', icon: Calendar },
    { id: 'legajo', label: 'Escáner PDF', icon: Camera },
    { id: 'analitico', label: 'Analítico', icon: FileText },
  ],
  DOCENTE: [
    { id: 'inicio', label: 'Mis Cátedras', icon: BookOpen },
    { id: 'privacidad', label: 'Mi Privacidad', icon: Shield },
  ],
  SECRETARIA: [
    { id: 'inicio', label: 'Resumen', icon: LayoutDashboard },
    { id: 'estudiantes', label: 'Estudiantes', icon: Users },
    { id: 'documentos', label: 'Validar PDFs', icon: FileCheck2 },
  ],
  ADMIN: [
    { id: 'inicio', label: 'Usuarios', icon: Users },
    { id: 'setup', label: 'Google Drive / Setup', icon: Wrench },
    { id: 'mcp', label: 'MCP / Antigravity', icon: Bot },
    { id: 'rbac', label: 'Seguridad RBAC', icon: ShieldCheck },
    { id: 'auditoria', label: 'Auditoría', icon: Eye },
    { id: 'seed', label: 'Carga Seed Data', icon: Database },
    { id: 'planes', label: 'Planes DCI', icon: BookOpen },
    { id: 'backups', label: 'Respaldos', icon: HardDrive },
  ],
  AUDITORIA: [{ id: 'inicio', label: 'Auditoría', icon: Eye }],
};

function buildNavItemsForUser(user: AuthUser): NavItem[] {
  const base = [...(NAV_BY_ROLE[user.rol] || NAV_BY_ROLE.ESTUDIANTE)];
  const existingIds = new Set(base.map((n) => n.id));
  const addUnique = (item: NavItem) => {
    if (!existingIds.has(item.id)) {
      base.push(item);
      existingIds.add(item.id);
    }
  };
  const isAuditoria = user.rol === 'AUDITORIA' && (user.roles?.length ?? 1) <= 1;
  const isCoordinator = (user.planesCoordinados?.length ?? 0) > 0;

  if (
    hasPermission(user, 'bedelia:inscribir_carrera') ||
    hasPermission(user, 'estudiantes:gestionar')
  ) {
    addUnique({ id: 'estudiantes', label: 'Bedelía / Alumnos', icon: Users });
  }
  if (isAuditoria || hasPermission(user, 'catedras:administrar')) {
    addUnique({ id: 'catedras', label: 'Cátedras', icon: Layers });
  }
  if (
    isAuditoria ||
    isCoordinator ||
    hasPermission(user, 'mesas:gestionar') ||
    hasPermission(user, 'mesas:configurar_plazos') ||
    hasPermission(user, 'actas_final:cargar')
  ) {
    addUnique({ id: 'mesas', label: 'Mesas y Actas', icon: ClipboardCheck });
  }
  if (isAuditoria || hasPermission(user, 'programas:gestionar')) {
    addUnique({ id: 'programas', label: 'Programas', icon: BookMarked });
  }
  if (isAuditoria || hasPermission(user, 'doc_institucional:gestionar')) {
    addUnique({ id: 'doc_institucional', label: 'Doc. Institucional', icon: Building2 });
  }
  if (isAuditoria || hasPermission(user, 'doc_academica:gestionar')) {
    addUnique({ id: 'doc_academica', label: 'Doc. Académica', icon: GraduationCap });
  }
  if (isAuditoria || hasPermission(user, 'calendario_academico:gestionar')) {
    addUnique({ id: 'calendario_academico', label: 'Calendario Acad.', icon: Calendar });
  }
  addUnique({ id: 'organigrama', label: 'Organigrama', icon: Network });
  return base;
}

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

export function App() {
  const [authMode, setAuthMode] = useState<'demo' | 'google'>('demo');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [demoUsers, setDemoUsers] = useState<DemoUser[]>([]);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeSection, setActiveSectionState] = useState('inicio');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const hashRoute = useHashRoute();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );

  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      document.documentElement.style.colorScheme = next;
      try {
        localStorage.setItem('siga820-theme', next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const setActiveSection = useCallback(
    (section: string, options?: { replace?: boolean }) => {
      setActiveSectionState(section);
      if (user) {
        const roleSlug = user.rol.toLowerCase();
        const cur = parseCurrentHash();
        // Si ya estamos en la misma sección con sub-ruta más profunda, la preservamos en replace
        if (
          options?.replace &&
          cur.segments[0] === roleSlug &&
          cur.segments[1] === section &&
          cur.segments.length > 2
        ) {
          return;
        }
        navigateHash(`/${roleSlug}/${section}`, options);
      }
    },
    [user],
  );

  // Sincronizar URL `#/...` ↔ estado `activeSection` (soporta Atrás/Adelante y recarga)
  useEffect(() => {
    if (checkingAuth) return;
    if (!user) {
      if (!hashRoute.path.startsWith('/login')) {
        navigateHash('/login', { replace: true });
      }
      return;
    }

    const roleSlug = user.rol.toLowerCase();
    const allowedIds = new Set(buildNavItemsForUser(user).map((n) => n.id));
    const [segRole, segSection] = hashRoute.segments;

    if (segRole === roleSlug && segSection && allowedIds.has(segSection)) {
      if (activeSection !== segSection) {
        setActiveSectionState(segSection);
      }
    } else if (segRole && allowedIds.has(segRole)) {
      // Compatibilidad con hashes cortos tipo #/calendario -> normaliza a #/<rol>/calendario
      setActiveSectionState(segRole);
      navigateHash(`/${roleSlug}/${segRole}`, { replace: true });
    } else {
      const fallback = allowedIds.has(activeSection) ? activeSection : 'inicio';
      setActiveSectionState(fallback);
      navigateHash(`/${roleSlug}/${fallback}`, { replace: true });
    }
  }, [checkingAuth, user, hashRoute.path, hashRoute.segments, activeSection]);

  const checkAdminSetupStatus = useCallback(async (rol: RolUsuario) => {
    if (rol !== 'ADMIN') return;
    try {
      const st = await apiFetch<{ installed: boolean }>('/api/admin/setup/status');
      if (!st.installed) {
        setActiveSectionState('setup');
        navigateHash('/admin/setup', { replace: true });
      }
    } catch {
      // ignore
    }
  }, []);

  const loadSession = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const me = await apiFetch<{
        authenticated: boolean;
        authMode: 'demo' | 'google';
        user: AuthUser | null;
      }>('/api/auth/me');
      setAuthMode(me.authMode);
      setUser(me.authenticated ? me.user : null);
      if (me.authenticated && me.user) {
        checkAdminSetupStatus(me.user.rol);
      }

      if (me.authMode === 'demo') {
        const dRes = await apiFetch<{ users: DemoUser[] }>('/api/auth/demo-users').catch(() => ({
          users: [] as DemoUser[],
        }));
        setDemoUsers(dRes.users ?? []);
      }
    } catch {
      setUser(null);
    } finally {
      setCheckingAuth(false);
    }
  }, [checkAdminSetupStatus]);

  useEffect(() => {
    loadSession();
    const params = new URLSearchParams(window.location.search);
    const setupParam = params.get('setup');
    if (setupParam) {
      setActiveSectionState('setup');
      navigateHash('/admin/setup', { replace: true });
      if (setupParam === 'drive_connected') {
        notify('Google Drive conectado y carpeta Home autoconfigurada.', 'success');
      } else if (setupParam === 'missing_oauth') {
        notify('Configurá el Client ID y Client Secret de Google Cloud para conectar.', 'info');
      } else if (setupParam === 'drive_error') {
        notify(params.get('msg') || 'No se pudo conectar con Google Drive.', 'error');
      }
      window.history.replaceState({}, '', `${window.location.pathname}#/admin/setup`);
    }
  }, [loadSession, notify]);

  const handleDemoLogin = async (email: string) => {
    const res = await apiFetch<{ user: AuthUser }>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    setUser(res.user);
    setActiveSectionState('inicio');
    navigateHash(`/${res.user.rol.toLowerCase()}/inicio`, { replace: true });
    notify(`Sesión iniciada como ${ROL_LABELS[res.user.rol]}.`, 'success');
    checkAdminSetupStatus(res.user.rol);
  };

  const handleLocalAdminLogin = async (email: string, password: string) => {
    const res = await apiFetch<{ user: AuthUser; usingDefaultPassword?: boolean }>(
      '/api/auth/admin-local-login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      },
    );
    setUser(res.user);
    setActiveSectionState('inicio');
    navigateHash('/admin/inicio', { replace: true });
    notify('Sesión iniciada como Administrador Local.', 'success');
    await checkAdminSetupStatus('ADMIN');
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    setActiveSectionState('inicio');
    navigateHash('/login', { replace: true });
  };

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)]">
        <div className="flex items-center gap-3 text-sm text-[var(--text-muted)]">
          <RefreshCw className="h-5 w-5 animate-spin text-[var(--accent)]" />
          Iniciando SIGA 820...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginView
          authMode={authMode}
          demoUsers={demoUsers}
          onDemoLogin={handleDemoLogin}
          onLocalAdminLogin={handleLocalAdminLogin}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  const navItems = buildNavItemsForUser(user);
  const isSharedGestionSection =
    activeSection === 'programas' ||
    activeSection === 'doc_institucional' ||
    activeSection === 'doc_academica' ||
    activeSection === 'calendario_academico';

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop Sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-[var(--border)] bg-[var(--surface)] lg:flex">
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-5 py-4">
          <img
            src="/assets/iset820-emblem.jpg"
            alt="ISET N° 820"
            className="h-10 w-10 rounded-xl border border-[var(--border)] object-cover"
          />
          <div>
            <p className="font-display text-lg font-bold leading-tight text-[var(--text)]">
              SIGA 820
            </p>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent)]">
              ISET N° 820 · Trelew
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                  active
                    ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text)]'
                }`}
              >
                <Icon className="h-4.5 w-4.5" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Quick demo role switcher */}
        {authMode === 'demo' && demoUsers.length > 0 && (
          <div className="border-t border-[var(--border)] p-3">
            <p className="mb-1.5 px-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
              Cambiar rol demo
            </p>
            <select
              value={user.email}
              onChange={(e) => handleDemoLogin(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-medium"
            >
              {demoUsers.map((d) => (
                <option key={d.email} value={d.email}>
                  {ROL_LABELS[d.rol]} — {d.nombre}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="border-t border-[var(--border)] p-3">
          <div className="mb-2 px-2">
            <p className="truncate text-xs font-bold">{user.nombre}</p>
            <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">{user.email}</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5" />}
              {theme === 'dark' ? 'Claro' : 'Oscuro'}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center justify-center rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
              aria-label="Cerrar sesión"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        {/* Top bar */}
        <header className="no-print siga-glass sticky top-0 z-20 flex items-center justify-between gap-4 border-b border-[var(--border)] px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <img
              src="/assets/iset820-emblem.jpg"
              alt="ISET N° 820"
              className="h-8 w-8 rounded-lg object-cover lg:hidden"
            />
            <div>
              <h1 className="font-display text-lg font-bold leading-tight text-[var(--text)]">
                {navItems.find((n) => n.id === activeSection)?.label || 'SIGA 820'}
              </h1>
              <p className="text-[11px] text-[var(--text-muted)]">
                {ROL_LABELS[user.rol]}
                {user.readOnly ? ' · Solo lectura' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg border border-[var(--border)] p-2"
              aria-label="Cambiar tema"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-[var(--border)] p-2 text-rose-500"
              aria-label="Salir"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>

          <div className="hidden items-center gap-2 lg:flex">
            {user.planesCoordinados && user.planesCoordinados.length > 0 && (
              <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                Coordinador: {user.planesCoordinados.map((p) => p.planNombre).join(', ')}
              </span>
            )}
            {authMode === 'demo' && (
              <span className="rounded-full bg-[var(--amber-soft)] px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                Modo Demo
              </span>
            )}
            <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
              {ROL_LABELS[user.rol]}
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-12">
          {activeSection === 'catedras' ? (
            <CatedrasAbmView
              canEdit={hasPermission(user, 'catedras:administrar')}
              notify={notify}
            />
          ) : activeSection === 'mesas' ? (
            <MesasFinalView
              isAdmin={user.rol === 'ADMIN'}
              canManageGlobal={hasPermission(user, 'mesas:gestionar')}
              notify={notify}
            />
          ) : activeSection === 'organigrama' ? (
            <OrganigramaView notify={notify} />
          ) : isSharedGestionSection ? (
            <PortalGestionView
              mode={
                activeSection === 'programas'
                  ? 'programas'
                  : activeSection === 'doc_institucional'
                    ? 'institucional'
                    : activeSection === 'doc_academica'
                      ? 'academica'
                      : 'calendario'
              }
              canEdit={
                activeSection === 'programas'
                  ? hasPermission(user, 'programas:gestionar')
                  : activeSection === 'doc_institucional'
                    ? hasPermission(user, 'doc_institucional:gestionar')
                    : activeSection === 'doc_academica'
                      ? hasPermission(user, 'doc_academica:gestionar')
                      : hasPermission(user, 'calendario_academico:gestionar')
              }
              notify={notify}
            />
          ) : activeSection === 'estudiantes' && user.rol !== 'SECRETARIA' ? (
            <SecretariaView activeSection="estudiantes" notify={notify} />
          ) : (
            <>
              {user.rol === 'ESTUDIANTE' && (
                <EstudianteView
                  activeSection={activeSection}
                  onSectionChange={setActiveSection}
                  notify={notify}
                />
              )}
              {user.rol === 'DOCENTE' && (
                <DocenteView
                  activeSection={activeSection}
                  canManageDocs={hasPermission(user, 'catedra_docs:gestionar')}
                  notify={notify}
                />
              )}
              {user.rol === 'SECRETARIA' && (
                <SecretariaView activeSection={activeSection} notify={notify} />
              )}
              {user.rol === 'ADMIN' && activeSection === 'setup' ? (
                <AdminSetupView notify={notify} />
              ) : user.rol === 'ADMIN' && activeSection === 'mcp' ? (
                <McpTokensView notify={notify} />
              ) : user.rol === 'ADMIN' && activeSection === 'auditoria' ? (
                <AuditoriaView notify={notify} />
              ) : (
                user.rol === 'ADMIN' && (
                  <AdminView activeSection={activeSection} currentUserId={user.id} notify={notify} />
                )
              )}
              {user.rol === 'AUDITORIA' && <AuditoriaView notify={notify} />}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Nav (máximo 5 ítems para no cortarse en pantallas de 360-412px) */}
      <nav className="no-print safe-bottom siga-glass fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-[var(--border)] px-1 pt-1.5 lg:hidden">
        {(navItems.length > 5 ? navItems.slice(0, 4) : navItems).map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveSection(item.id);
                setMobileMoreOpen(false);
              }}
              className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-semibold transition ${
                active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span className="max-w-full truncate">{item.label}</span>
            </button>
          );
        })}
        {navItems.length > 5 && (
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[11px] font-semibold transition ${
              mobileMoreOpen || navItems.slice(4).some((n) => n.id === activeSection)
                ? 'text-[var(--accent)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            <MoreHorizontal className="h-5 w-5 shrink-0" />
            <span>Más</span>
          </button>
        )}
      </nav>

      {/* Bottom Sheet móvil para las secciones restantes */}
      {mobileMoreOpen && navItems.length > 5 && (
        <div
          className="no-print fixed inset-0 z-40 flex items-end bg-black/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-[var(--border)] bg-[var(--surface)] p-5 pb-8 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="font-display text-sm font-bold text-[var(--text)]">Más secciones</p>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="rounded-lg p-1 hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {navItems.slice(4).map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveSection(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-3 text-left text-xs font-bold transition ${
                      active
                        ? 'border-[#0D9488] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text)]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <ToastStack toasts={toasts} />
    </div>
  );
}

function ToastStack({ toasts }: { toasts: Toast[] }) {
  if (toasts.length === 0) return null;
  return (
    <div className="no-print fixed right-4 top-16 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`animate-fade-up flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg backdrop-blur-md ${
            t.type === 'success'
              ? 'border-emerald-500/35 bg-emerald-600 text-white'
              : t.type === 'error'
                ? 'border-rose-500/35 bg-rose-600 text-white'
                : 'border-[var(--border)] bg-[#0F2744] text-white'
          }`}
        >
          {t.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : t.type === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0" />
          ) : (
            <Info className="h-4 w-4 shrink-0" />
          )}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

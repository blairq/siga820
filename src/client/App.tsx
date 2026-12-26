import { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Map as MapIcon,
  ClipboardCheck,
  Camera,
  FileText,
  Users,
  Shield,
  Settings,
  Sparkles,
  BookOpen,
  FileCheck2,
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
  Layers,
  MoreHorizontal,
  X,
  Network,
  Scale,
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
import { AdminConfigHubView } from './components/AdminConfigHubView';
import { MobileScanBridgeView } from './components/MobileScanBridgeView';
import { CatedrasAbmView } from './components/CatedrasAbmView';
import { MesasFinalView } from './components/MesasFinalView';
import { OrganigramaView } from './components/OrganigramaView';
import { RomGestionView } from './components/RomGestionView';
import { GlobalNavSearch } from './components/GlobalNavSearch';
import { GeminiChatWidget } from './components/GeminiChatWidget';
import { navigateHash, parseCurrentHash, useHashRoute } from './lib/hash-router';

interface NavItem {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'estudiante' | 'docencia' | 'secretaria' | 'institucional' | 'admin';
}

const LEGACY_ROLE_SLUGS = new Set(['estudiante', 'docente', 'secretaria', 'admin', 'auditoria']);
const CONFIG_SUBTABS = new Set(['avanzado', 'rbac', 'setup', 'mcp', 'seed', 'backups']);

const NAV_GROUP_ORDER: Array<{
  id: NavItem['group'];
  label: string;
}> = [
  { id: 'estudiante', label: 'Mi Portal' },
  { id: 'docencia', label: 'Docencia' },
  { id: 'secretaria', label: 'Gestión Académica' },
  { id: 'institucional', label: 'Institución' },
  { id: 'admin', label: 'Administración' },
];

function userHasRole(user: AuthUser, rol: RolUsuario): boolean {
  if (user.rol === rol) return true;
  return Array.isArray(user.roles) && user.roles.includes(rol);
}

function buildNavItemsForUser(user: AuthUser): NavItem[] {
  const items: NavItem[] = [];
  const existingIds = new Set<string>();
  const add = (item: NavItem) => {
    if (!existingIds.has(item.id)) {
      items.push(item);
      existingIds.add(item.id);
    }
  };

  const roles = user.roles && user.roles.length > 0 ? user.roles : [user.rol];
  const isOnlyAuditoria = roles.length === 1 && roles[0] === 'AUDITORIA';
  const isCoordinator = (user.planesCoordinados?.length ?? 0) > 0;
  const isAdmin = userHasRole(user, 'ADMIN');
  const isSecretaria = userHasRole(user, 'SECRETARIA');
  const isDocente = userHasRole(user, 'DOCENTE');
  const isEstudiante = userHasRole(user, 'ESTUDIANTE');

  // 1. Portal Estudiante (si tiene rol ESTUDIANTE o permiso trayectoria:ver_propia)
  if (isEstudiante || hasPermission(user, 'trayectoria:ver_propia')) {
    add({ id: 'mi-trayectoria', label: 'Mi Trayectoria', icon: LayoutDashboard, group: 'estudiante' });
    add({ id: 'mapa', label: 'Mapa', icon: MapIcon, group: 'estudiante' });
    add({ id: 'inscripciones', label: 'Inscribirme', icon: ClipboardCheck, group: 'estudiante' });
    add({ id: 'documentacion', label: 'Documentación', icon: FolderOpen, group: 'estudiante' });
    add({ id: 'calendario', label: 'Calendario', icon: Calendar, group: 'estudiante' });
    add({ id: 'legajo', label: 'Escáner PDF', icon: Camera, group: 'estudiante' });
    add({ id: 'analitico', label: 'Analítico', icon: FileText, group: 'estudiante' });
  }

  // 2. Portal Docente (si tiene rol DOCENTE o permiso docente_privacidad:editar)
  if (isDocente || hasPermission(user, 'docente_privacidad:editar')) {
    add({ id: 'mis-catedras', label: 'Mis Cátedras', icon: BookOpen, group: 'docencia' });
    add({ id: 'privacidad', label: 'Mi Privacidad', icon: Shield, group: 'docencia' });
  }

  // 3. Gestión Académica (Secretaría / Bedelía / Coordinación / Planes)
  if (!isOnlyAuditoria && (isSecretaria || hasPermission(user, 'estadisticas:ver'))) {
    add({ id: 'resumen', label: 'Resumen Inst.', icon: LayoutDashboard, group: 'secretaria' });
  }
  if (
    hasPermission(user, 'bedelia:inscribir_carrera') ||
    hasPermission(user, 'estudiantes:gestionar')
  ) {
    add({ id: 'estudiantes', label: 'Bedelía / Alumnos', icon: Users, group: 'secretaria' });
  }
  if (!isOnlyAuditoria && (hasPermission(user, 'documentos:validar') || (isSecretaria && hasPermission(user, 'documentos:ver_todos')))) {
    add({ id: 'validar-pdfs', label: 'Validar PDFs', icon: FileCheck2, group: 'secretaria' });
  }
  if (isOnlyAuditoria || hasPermission(user, 'catedras:administrar')) {
    add({ id: 'catedras', label: 'Cátedras', icon: Layers, group: 'secretaria' });
  }
  if (
    isOnlyAuditoria ||
    isCoordinator ||
    hasPermission(user, 'mesas:gestionar') ||
    hasPermission(user, 'mesas:configurar_plazos') ||
    hasPermission(user, 'actas_final:cargar')
  ) {
    add({ id: 'mesas', label: 'Mesas y Actas', icon: ClipboardCheck, group: 'secretaria' });
  }
  if (isAdmin || isSecretaria || isOnlyAuditoria || hasPermission(user, 'sistema:seed_y_backup')) {
    add({ id: 'planes', label: 'Planes DCI', icon: BookOpen, group: 'secretaria' });
  }
  if (isOnlyAuditoria || hasPermission(user, 'programas:gestionar')) {
    add({ id: 'programas', label: 'Programas', icon: BookMarked, group: 'secretaria' });
  }

  // 4. Institución (Asistente, Organigrama, Documentación y Calendario)
  if (hasPermission(user, 'asistente:usar')) {
    add({ id: 'asistente', label: 'Asistente AI', icon: Sparkles, group: 'institucional' });
  }
  add({ id: 'organigrama', label: 'Organigrama', icon: Network, group: 'institucional' });
  if (
    hasPermission(user, 'rom:planta_ver') ||
    hasPermission(user, 'rom:padrones_ver') ||
    hasPermission(user, 'rom:consejo_ver') ||
    hasPermission(user, 'rom:evaluaciones_ver') ||
    hasPermission(user, 'rom:concursos_ver') ||
    hasPermission(user, 'rom:convenios_ver') ||
    hasPermission(user, 'rom:libro_ver')
  ) {
    add({ id: 'rom', label: 'Gestión ROM', icon: Scale, group: 'institucional' });
  }
  add({ id: 'doc_institucional', label: 'Doc. Institucional', icon: Building2, group: 'institucional' });
  if (isOnlyAuditoria || hasPermission(user, 'doc_academica:gestionar')) {
    add({ id: 'doc_academica', label: 'Doc. Académica', icon: GraduationCap, group: 'institucional' });
  }
  if (isOnlyAuditoria || hasPermission(user, 'calendario_academico:gestionar')) {
    add({ id: 'calendario_academico', label: 'Calendario Acad.', icon: Calendar, group: 'institucional' });
  }

  // 5. Administración (Usuarios, Auditoría y TODA la Configuración unificada en un solo lugar)
  if (isAdmin || hasPermission(user, 'usuarios:gestionar')) {
    add({ id: 'usuarios', label: 'Usuarios', icon: Users, group: 'admin' });
  }
  if (isOnlyAuditoria || hasPermission(user, 'auditoria:ver')) {
    add({ id: 'auditoria', label: 'Auditoría', icon: Eye, group: 'admin' });
  }
  if (
    isAdmin ||
    hasPermission(user, 'rbac:gestionar') ||
    hasPermission(user, 'sistema:seed_y_backup')
  ) {
    add({ id: 'configuracion', label: 'Configuración', icon: Settings, group: 'admin' });
  }
  return items;
}

function getDefaultSectionForUser(user: AuthUser, navItems: NavItem[]): string {
  const byRoleDefault: Record<RolUsuario, string> = {
    ESTUDIANTE: 'mi-trayectoria',
    DOCENTE: 'mis-catedras',
    SECRETARIA: 'resumen',
    ADMIN: 'usuarios',
    AUDITORIA: 'auditoria',
  };
  const preferred = byRoleDefault[user.rol];
  if (navItems.some((n) => n.id === preferred)) return preferred;
  return navItems[0]?.id ?? 'organigrama';
}

function resolveLegacySection(roleSlug: string, sectionSlug: string): string {
  if (sectionSlug === 'inicio') {
    if (roleSlug === 'estudiante') return 'mi-trayectoria';
    if (roleSlug === 'docente') return 'mis-catedras';
    if (roleSlug === 'secretaria') return 'resumen';
    if (roleSlug === 'admin') return 'usuarios';
    if (roleSlug === 'auditoria') return 'auditoria';
  }
  if (roleSlug === 'secretaria' && sectionSlug === 'documentos') return 'validar-pdfs';
  return sectionSlug;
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
      const normalized = section === 'inicio' && user ? getDefaultSectionForUser(user, buildNavItemsForUser(user)) : section;
      setActiveSectionState(normalized);
      if (user) {
        const cur = parseCurrentHash();
        // Si ya estamos en la misma sección con sub-ruta más profunda, la preservamos en replace
        if (options?.replace && cur.segments[0] === normalized && cur.segments.length > 1) {
          return;
        }
        navigateHash(`/${normalized}`, options);
      }
    },
    [user],
  );

  // Sincronizar URL semántica `#/<seccion>[/subruta]` ↔ estado `activeSection`
  // (con redirección retrocompatible para URLs antiguas `#/<rol>/<seccion>`)
  useEffect(() => {
    if (checkingAuth) return;
    if (!user) {
      if (!hashRoute.path.startsWith('/login') && !hashRoute.path.startsWith('/scan-movil/')) {
        navigateHash('/login', { replace: true });
      }
      return;
    }

    const nav = buildNavItemsForUser(user);
    const allowedIds = new Set(nav.map((n) => n.id));
    const [seg0, seg1, ...rest] = hashRoute.segments;

    if (seg0 && allowedIds.has(seg0)) {
      if (activeSection !== seg0) {
        setActiveSectionState(seg0);
      }
      return;
    }

    // Rutas directas de configuración (#/setup, #/avanzado, #/rbac, #/mcp, #/seed, #/backups)
    // redirigen automáticamente al Hub unificado #/configuracion/<tab>
    if (seg0 && CONFIG_SUBTABS.has(seg0) && allowedIds.has('configuracion')) {
      if (activeSection !== 'configuracion') setActiveSectionState('configuracion');
      navigateHash(`/configuracion/${seg0}`, { replace: true });
      return;
    }

    // Compatibilidad retroactiva: #/<rol>/<seccion>[/...] -> #/<seccion-canonica>[/...]
    if (seg0 && LEGACY_ROLE_SLUGS.has(seg0) && seg1) {
      const mapped = resolveLegacySection(seg0, seg1);
      if (allowedIds.has(mapped)) {
        const tail = rest.length > 0 ? `/${rest.join('/')}` : '';
        if (activeSection !== mapped) setActiveSectionState(mapped);
        navigateHash(`/${mapped}${tail}`, { replace: true });
        return;
      }
    }

    const fallback = allowedIds.has(activeSection)
      ? activeSection
      : getDefaultSectionForUser(user, nav);
    setActiveSectionState(fallback);
    navigateHash(`/${fallback}`, { replace: true });
  }, [checkingAuth, user, hashRoute.path, hashRoute.segments, activeSection]);

  const checkAdminSetupStatus = useCallback(async (rol: RolUsuario) => {
    if (rol !== 'ADMIN') return;
    try {
      const st = await apiFetch<{ installed: boolean }>('/api/admin/setup/status');
      if (!st.installed) {
        setActiveSectionState('configuracion');
        navigateHash('/configuracion/setup', { replace: true });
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
      setActiveSectionState('configuracion');
      navigateHash('/configuracion/setup', { replace: true });
      if (setupParam === 'drive_connected') {
        notify('Google Drive conectado y carpeta Home autoconfigurada.', 'success');
      } else if (setupParam === 'missing_oauth') {
        notify('Configurá el Client ID y Client Secret de Google Cloud para conectar.', 'info');
      } else if (setupParam === 'drive_error') {
        notify(params.get('msg') || 'No se pudo conectar con Google Drive.', 'error');
      }
      window.history.replaceState({}, '', `${window.location.pathname}#/configuracion/setup`);
    }
  }, [loadSession, notify]);

  const handleDemoLogin = async (email: string) => {
    const res = await apiFetch<{ user: AuthUser }>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    setUser(res.user);
    const nextDefault = getDefaultSectionForUser(res.user, buildNavItemsForUser(res.user));
    setActiveSectionState(nextDefault);
    navigateHash(`/${nextDefault}`, { replace: true });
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
    const nextDefault = getDefaultSectionForUser(res.user, buildNavItemsForUser(res.user));
    setActiveSectionState(nextDefault);
    navigateHash(`/${nextDefault}`, { replace: true });
    notify('Sesión iniciada como Administrador Local.', 'success');
    await checkAdminSetupStatus('ADMIN');
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    setActiveSectionState('inicio');
    navigateHash('/login', { replace: true });
  };

  // Puente público de escaneo móvil por QR efímero (#/scan-movil/<token>)
  if (hashRoute.segments[0] === 'scan-movil' && hashRoute.segments[1]) {
    return <MobileScanBridgeView token={hashRoute.segments[1]} />;
  }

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
  const allowedNavIds = new Set(navItems.map((n) => n.id));
  const safeSection = allowedNavIds.has(activeSection)
    ? activeSection
    : getDefaultSectionForUser(user, navItems);
  const isSharedGestionSection =
    safeSection === 'programas' ||
    safeSection === 'doc_institucional' ||
    safeSection === 'doc_academica' ||
    safeSection === 'calendario_academico';

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop Sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden h-screen w-64 flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface)] lg:flex">
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border)] px-5 py-4">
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

        <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          {NAV_GROUP_ORDER.map((grp) => {
            const groupItems = navItems.filter((item) => item.group === grp.id);
            if (groupItems.length === 0) return null;
            return (
              <div key={grp.id} className="space-y-0.5">
                <p className="px-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  {grp.label}
                </p>
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const active = safeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveSection(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold transition ${
                        active
                          ? 'bg-[#0F2744] text-white shadow-sm dark:bg-[#0D9488]'
                          : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Quick demo role switcher */}
        {authMode === 'demo' && demoUsers.length > 0 && (
          <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-3">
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

        <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-3">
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
              className="flex items-center justify-center gap-1 rounded-lg border border-rose-500/30 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Salir</span>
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
                {(user.roles && user.roles.length > 0 ? user.roles : [user.rol])
                  .map((r) => ROL_LABELS[r])
                  .join(' · ')}
                {user.readOnly ? ' · Solo lectura' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <GlobalNavSearch user={user} />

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
                {(user.roles && user.roles.length > 0 ? user.roles : [user.rol])
                  .map((r) => ROL_LABELS[r])
                  .join(' + ')}
              </span>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-12">
          {safeSection === 'catedras' ? (
            <CatedrasAbmView
              canEdit={hasPermission(user, 'catedras:administrar')}
              notify={notify}
            />
          ) : safeSection === 'mesas' ? (
            <MesasFinalView
              isAdmin={userHasRole(user, 'ADMIN')}
              canManageGlobal={hasPermission(user, 'mesas:gestionar')}
              notify={notify}
            />
          ) : safeSection === 'organigrama' ? (
            <OrganigramaView notify={notify} />
          ) : safeSection === 'rom' ? (
            <RomGestionView user={user} notify={notify} />
          ) : isSharedGestionSection ? (
            <PortalGestionView
              mode={
                safeSection === 'programas'
                  ? 'programas'
                  : safeSection === 'doc_institucional'
                    ? 'institucional'
                    : safeSection === 'doc_academica'
                      ? 'academica'
                      : 'calendario'
              }
              canEdit={
                safeSection === 'programas'
                  ? hasPermission(user, 'programas:gestionar')
                  : safeSection === 'doc_institucional'
                    ? hasPermission(user, 'doc_institucional:gestionar')
                    : safeSection === 'doc_academica'
                      ? hasPermission(user, 'doc_academica:gestionar')
                      : hasPermission(user, 'calendario_academico:gestionar')
              }
              notify={notify}
            />
          ) : safeSection === 'configuracion' ? (
            <AdminConfigHubView user={user} notify={notify} />
          ) : safeSection === 'asistente' && hasPermission(user, 'asistente:usar') ? (
            <GeminiChatWidget user={user} currentRoute={hashRoute.path} mode="page" />
          ) : safeSection === 'auditoria' ? (
            <AuditoriaView notify={notify} />
          ) : safeSection === 'usuarios' || safeSection === 'planes' ? (
            <AdminView activeSection={safeSection} currentUserId={user.id} notify={notify} />
          ) : safeSection === 'resumen' ||
            safeSection === 'estudiantes' ||
            safeSection === 'validar-pdfs' ? (
            <SecretariaView
              activeSection={
                safeSection === 'resumen'
                  ? 'inicio'
                  : safeSection === 'validar-pdfs'
                    ? 'documentos'
                    : 'estudiantes'
              }
              notify={notify}
            />
          ) : safeSection === 'mis-catedras' || safeSection === 'privacidad' ? (
            <DocenteView
              activeSection={safeSection === 'mis-catedras' ? 'inicio' : 'privacidad'}
              canManageDocs={hasPermission(user, 'catedra_docs:gestionar')}
              notify={notify}
            />
          ) : (
            <EstudianteView
              activeSection={safeSection === 'mi-trayectoria' ? 'inicio' : safeSection}
              onSectionChange={(sec) =>
                setActiveSection(sec === 'inicio' ? 'mi-trayectoria' : sec)
              }
              notify={notify}
            />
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

      {hasPermission(user, 'asistente:usar') && safeSection !== 'asistente' && (
        <GeminiChatWidget user={user} currentRoute={hashRoute.path} />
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

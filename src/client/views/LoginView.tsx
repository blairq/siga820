import { useState } from 'react';
import {
  ShieldCheck,
  GraduationCap,
  BookOpen,
  Building2,
  Settings2,
  Eye,
  ArrowRight,
  Lock,
  Smartphone,
  Sparkles,
  Sun,
  Moon,
  KeyRound,
} from 'lucide-react';
import { DemoUser, ROL_LABELS, RolUsuario } from '../lib/api';
import { navigateHash, useHashRoute } from '../lib/hash-router';

interface Props {
  authMode: 'demo' | 'google';
  demoUsers: DemoUser[];
  onDemoLogin: (email: string) => Promise<void>;
  onLocalAdminLogin: (email: string, password: string) => Promise<void>;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const ROLE_META: Record<
  RolUsuario,
  { icon: typeof GraduationCap; color: string; badge: string; desc: string }
> = {
  ESTUDIANTE: {
    icon: GraduationCap,
    color: 'from-[#0D9488] to-[#0F766E]',
    badge: 'Portal Alumno',
    desc: 'Mapa de correlatividades, inscripciones, escáner PDF y analítico.',
  },
  DOCENTE: {
    icon: BookOpen,
    color: 'from-[#16375E] to-[#0F2744]',
    badge: 'Cátedra & Privacidad',
    desc: 'Carga de notas RAM append-only, parejas pedagógicas y visibilidad.',
  },
  SECRETARIA: {
    icon: Building2,
    color: 'from-[#D97706] to-[#B45309]',
    badge: 'Gestión Académica',
    desc: 'Validación de PDFs, excepciones auditadas, mesas y constancias.',
  },
  ADMIN: {
    icon: Settings2,
    color: 'from-[#0F2744] to-[#0D9488]',
    badge: 'Administración Total',
    desc: 'Roles, planes, carga de Seed Data JSON y respaldos Drive/FUSE.',
  },
  AUDITORIA: {
    icon: Eye,
    color: 'from-[#475569] to-[#334155]',
    badge: 'Solo Lectura · Chubut',
    desc: 'Supervisión ministerial (isfd820@chubut.edu.ar) y bitácora inmutable.',
  },
};

export function LoginView({
  authMode,
  demoUsers,
  onDemoLogin,
  onLocalAdminLogin,
  theme,
  onToggleTheme,
}: Props) {
  const hashRoute = useHashRoute();
  const [loadingEmail, setLoadingEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLocalAdmin, setShowLocalAdmin] = useState(() => hashRoute.segments[1] === 'admin-local');
  const [adminEmail, setAdminEmail] = useState('admin.local@isettrelew.edu.ar');
  const [adminPassword, setAdminPassword] = useState('');
  const [loadingAdmin, setLoadingAdmin] = useState(false);

  const handleDemo = async (email: string) => {
    setError(null);
    setLoadingEmail(email);
    try {
      await onDemoLogin(email);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo iniciar sesión.');
    } finally {
      setLoadingEmail(null);
    }
  };

  const handleLocalAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoadingAdmin(true);
    try {
      await onLocalAdminLogin(adminEmail, adminPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Credenciales de administrador inválidas.');
    } finally {
      setLoadingAdmin(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Top floating theme toggle */}
      <button
        type="button"
        onClick={onToggleTheme}
        className="siga-glass fixed right-4 top-4 z-30 inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--text)] transition hover:scale-105"
        aria-label="Cambiar tema claro/oscuro"
      >
        {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-[#0F2744]" />}
      </button>

      <div className="grid min-h-screen lg:grid-cols-12 lg:items-start">
        {/* Left: Patagonian Hero Artwork (sticky en viewport en desktop para no estirarse ni descentrarse en modo demo) */}
        <section className="relative flex flex-col justify-between overflow-hidden bg-[#08121E] p-8 text-white lg:sticky lg:top-0 lg:col-span-6 lg:h-screen lg:p-12 xl:col-span-7">
          <img
            src="/assets/hero-campus-patagonia.jpg"
            alt="Campus tecnológico ISET N° 820 en Patagonia"
            className="absolute inset-0 h-full w-full object-cover opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#08121E] via-[#08121E]/55 to-[#08121E]/40" />

          <div className="relative z-10 flex items-center gap-3.5">
            <img
              src="/assets/iset820-emblem.jpg"
              alt="Emblema ISET N° 820"
              className="h-12 w-12 rounded-xl border border-white/25 bg-white object-cover shadow-lg"
            />
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#2DD4BF]">
                Trelew · Chubut · Patagonia
              </p>
              <p className="font-display text-lg font-semibold leading-tight">
                ISET N° 820
              </p>
            </div>
          </div>

          <div className="relative z-10 my-10 max-w-xl lg:my-auto">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-teal-200 backdrop-blur-md">
              <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
              Sistema Integral de Gestión Académica · ISET N° 820
            </div>
            <h1 className="font-display text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl xl:text-6xl">
              Tu trayectoria técnica,{' '}
              <span className="bg-gradient-to-r from-[#2DD4BF] to-[#F59E0B] bg-clip-text text-transparent">
                clara y sin papeles
              </span>
            </h1>
            <p className="mt-4 max-w-lg text-sm leading-relaxed text-slate-200/90 sm:text-base">
              Correlatividades verificadas sobre los 5 Diseños Curriculares oficiales del Chubut,
              escáner documental móvil directo a PDF desde tu celular y sincronización con Google Calendar.
            </p>

            <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                { icon: ShieldCheck, title: 'Acceso Institucional', sub: 'Google Workspace' },
                { icon: Smartphone, title: 'Escáner PDF Móvil', sub: 'Directo con tu cámara' },
                { icon: Lock, title: 'Historial Seguro', sub: 'Trazabilidad oficial' },
              ].map((item) => (
                <div
                  key={item.title}
                  className="rounded-xl border border-white/15 bg-[#0F2744]/55 p-3.5 backdrop-blur-md"
                >
                  <item.icon className="h-4 w-4 text-[#2DD4BF]" />
                  <p className="mt-2 text-xs font-semibold text-white">{item.title}</p>
                  <p className="text-[11px] text-slate-300">{item.sub}</p>
                </div>
              ))}
            </div>
          </div>

          <p className="relative z-10 text-xs text-slate-300/75">
            ROM Res. ST N° 138/14 · RAM Res. MECH N° 640/14 · Instituto Superior de Educación Tecnológica N° 820
          </p>
        </section>

        {/* Right: Auth Panel */}
        <section className="patagonia-grid flex flex-col justify-center p-6 sm:p-10 lg:col-span-6 xl:col-span-5 lg:p-12">
          <div className="mx-auto w-full max-w-md animate-fade-up">
            <div className="mb-6">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-[var(--accent)]">
                SIGA 820
              </p>
              <h2 className="mt-1 font-display text-3xl font-bold tracking-tight text-[var(--text)]">
                Ingresar al portal
              </h2>
              <p className="mt-1.5 text-sm text-[var(--text-muted)]">
                Exclusivo para cuentas institucionales{' '}
                <code className="rounded bg-[var(--brand-soft)] px-1.5 py-0.5 font-mono text-xs font-semibold text-[var(--text)]">
                  @isettrelew.edu.ar
                </code>{' '}
                y supervisión ministerial.
              </p>
            </div>

            {error && (
              <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {/* Official Google SSO Button */}
            <a
              href="/api/auth/google/start"
              className="group flex w-full items-center justify-center gap-3 rounded-xl bg-[#0F2744] px-5 py-3.5 text-sm font-semibold text-white shadow-lg shadow-[#0F2744]/20 transition hover:bg-[#16375E] dark:bg-[#0D9488] dark:shadow-[#0D9488]/20 dark:hover:bg-[#0F766E]"
            >
              <svg className="h-5 w-5 rounded-full bg-white p-0.5" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
              Continuar con Google Institucional
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </a>
            <p className="mt-2.5 flex items-start justify-center gap-1.5 text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
              <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span>
                Con 1 clic integrás tu cuenta <code className="font-mono font-semibold">@isettrelew.edu.ar</code> y recibís alertas de clases y exámenes directo en el Google Calendar de tu celular.
              </span>
            </p>

            {/* Demo role switcher */}
            {authMode === 'demo' && demoUsers.length > 0 && (
              <div className="mt-7">
                <div className="relative mb-4 flex items-center">
                  <div className="flex-grow border-t border-[var(--border)]" />
                  <span className="mx-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--amber-soft)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                    Modo Demo · 1 clic por rol
                  </span>
                  <div className="flex-grow border-t border-[var(--border)]" />
                </div>

                <div className="space-y-2.5">
                  {demoUsers.map((u) => {
                    const meta = ROLE_META[u.rol] || ROLE_META.ESTUDIANTE;
                    const Icon = meta.icon;
                    const busy = loadingEmail === u.email;
                    return (
                      <button
                        key={u.email}
                        type="button"
                        disabled={loadingEmail !== null}
                        onClick={() => handleDemo(u.email)}
                        className="siga-card group flex w-full items-center gap-3.5 p-3.5 text-left transition hover:-translate-y-0.5 hover:border-[var(--accent)] disabled:opacity-60"
                      >
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${meta.color} text-white shadow-sm`}
                        >
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-bold text-[var(--text)]">
                              {ROL_LABELS[u.rol]}
                            </span>
                            <span className="hidden rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)] sm:inline">
                              {meta.badge}
                            </span>
                          </div>
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {u.email}
                          </p>
                          <p className="mt-0.5 hidden text-[11px] text-[var(--text-muted)]/85 sm:block">
                            {meta.desc}
                          </p>
                        </div>
                        <span className="text-xs font-semibold text-[var(--accent)] transition group-hover:translate-x-0.5">
                          {busy ? '...' : <ArrowRight className="h-4 w-4" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Acceso Administrador Local (siempre disponible, incluso sin Google SSO o sin DB) */}
            <div className="mt-6 border-t border-[var(--border)] pt-5">
              <button
                type="button"
                onClick={() =>
                  setShowLocalAdmin((prev) => {
                    const next = !prev;
                    navigateHash(next ? '/login/admin-local' : '/login');
                    return next;
                  })
                }
                className="flex w-full items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs font-bold text-[var(--text)] hover:border-[var(--accent)]"
              >
                <span className="inline-flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[var(--accent)]" />
                  Acceso Administrador Local (Instalación / FUSE)
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {showLocalAdmin ? 'Ocultar' : 'Ingresar'}
                </span>
              </button>

              {showLocalAdmin && (
                <form
                  onSubmit={handleLocalAdminSubmit}
                  className="siga-card mt-3 space-y-3 p-4 animate-fade-up"
                >
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold">
                      Correo de Administrador Local
                    </label>
                    <input
                      type="email"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      required
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold">Contraseña</label>
                    <input
                      type="password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      required
                      placeholder="Contraseña configurada en LOCAL_ADMIN_PASSWORD"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loadingAdmin}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-2.5 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#0D9488]"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {loadingAdmin ? 'Verificando...' : 'Ingresar como Administrador Local'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

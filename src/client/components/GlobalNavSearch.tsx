import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Bot,
  Box,
  Building2,
  Calendar,
  Camera,
  ClipboardCheck,
  CornerDownLeft,
  Database,
  Eye,
  FileCheck2,
  FileText,
  FolderOpen,
  GraduationCap,
  HardDrive,
  Layers,
  LayoutDashboard,
  List,
  Map as MapIcon,
  Network,
  Search,
  Shield,
  ShieldCheck,
  Tags,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { AuthUser, hasPermission, RolUsuario } from '../lib/api';
import { navigateHash } from '../lib/hash-router';

interface SearchableView {
  id: string;
  path: string;
  title: string;
  subtitle: string;
  category: string;
  keywords: string;
  icon: typeof LayoutDashboard;
}

interface Props {
  user: AuthUser;
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function userHasRole(user: AuthUser, rol: RolUsuario): boolean {
  if (user.rol === rol) return true;
  return Array.isArray(user.roles) && user.roles.includes(rol);
}

function buildSearchableViews(user: AuthUser): SearchableView[] {
  const list: SearchableView[] = [];
  const seen = new Set<string>();
  const add = (item: SearchableView) => {
    if (!seen.has(item.path)) {
      list.push(item);
      seen.add(item.path);
    }
  };

  const roles = user.roles && user.roles.length > 0 ? user.roles : [user.rol];
  const isOnlyAuditoria = roles.length === 1 && roles[0] === 'AUDITORIA';
  const isCoordinator = (user.planesCoordinados?.length ?? 0) > 0;
  const isAdmin = userHasRole(user, 'ADMIN');
  const isSecretaria = userHasRole(user, 'SECRETARIA');
  const isDocente = userHasRole(user, 'DOCENTE');
  const isEstudiante = userHasRole(user, 'ESTUDIANTE');

  // 1. Portal Estudiante
  if (isEstudiante || hasPermission(user, 'trayectoria:ver_propia')) {
    add({
      id: 'mi-trayectoria',
      path: '/mi-trayectoria',
      title: 'Mi Trayectoria',
      subtitle: 'Resumen de avance, promedio y materias aprobadas',
      category: 'Estudiante',
      keywords:
        'trayectoria inicio avance carrera promedio porcentaje materias aprobadas alumno estudiante',
      icon: LayoutDashboard,
    });
    add({
      id: 'mapa',
      path: '/mapa',
      title: 'Mapa de Correlatividades',
      subtitle: 'Grafo interactivo de requisitos para cursar y rendir final',
      category: 'Estudiante',
      keywords:
        'mapa correlativas correlatividades grafo prerequisitos plan cursar final materias',
      icon: MapIcon,
    });
    add({
      id: 'inscripciones',
      path: '/inscripciones',
      title: 'Inscribirme (Cursadas y Finales)',
      subtitle: 'Inscripción online a materias y mesas de examen final',
      category: 'Estudiante',
      keywords:
        'inscripciones inscribirme anotarme cursada finales mesas examen materias ventana',
      icon: ClipboardCheck,
    });
    add({
      id: 'documentacion-catedras',
      path: '/documentacion/catedras',
      title: 'Documentación de Cátedras',
      subtitle: 'Apuntes, guías, bibliografía y material subido por docentes',
      category: 'Estudiante',
      keywords: 'documentacion apuntes catedras material guias bibliografia videos pdf archivos',
      icon: FolderOpen,
    });
    add({
      id: 'documentacion-institucional',
      path: '/documentacion/institucional',
      title: 'Documentación Institucional (Portal Alumno)',
      subtitle: 'Reglamentos, RAM, resoluciones y circulares del ISET 820',
      category: 'Estudiante',
      keywords: 'documentacion institucional reglamento ram normativa resoluciones circulares',
      icon: Building2,
    });
    add({
      id: 'documentacion-academica',
      path: '/documentacion/academica',
      title: 'Documentación Académica (Portal Alumno)',
      subtitle: 'Formularios, constancias, planes y documentación académica',
      category: 'Estudiante',
      keywords: 'documentacion academica formularios constancias planes programas tramites',
      icon: GraduationCap,
    });
    add({
      id: 'calendario-semanal',
      path: '/calendario/semanal',
      title: 'Calendario Semanal y Horarios',
      subtitle: 'Grilla horaria semanal, aulas y sincronización con Google Calendar',
      category: 'Estudiante',
      keywords: 'calendario semanal horarios clases aulas google calendar alarmas cursada',
      icon: Calendar,
    });
    add({
      id: 'calendario-mensual',
      path: '/calendario/mensual',
      title: 'Calendario Mensual',
      subtitle: 'Vista mensual de cursadas, feriados y mesas de final',
      category: 'Estudiante',
      keywords: 'calendario mensual mes eventos feriados examenes fechas',
      icon: Calendar,
    });
    add({
      id: 'calendario-anual',
      path: '/calendario/anual',
      title: 'Calendario Anual',
      subtitle: 'Cronograma completo del ciclo lectivo',
      category: 'Estudiante',
      keywords: 'calendario anual ciclo lectivo cuatrimestre cronograma fechas',
      icon: Calendar,
    });
    add({
      id: 'legajo',
      path: '/legajo',
      title: 'Escáner PDF y Legajo Digital',
      subtitle: 'Digitalización de DNI, título secundario y certificados',
      category: 'Estudiante',
      keywords:
        'escaner scanner pdf legajo dni titulo secundario certificado subir documentos camara',
      icon: Camera,
    });
    add({
      id: 'analitico',
      path: '/analitico',
      title: 'Analítico y Constancia de Alumno Regular',
      subtitle: 'Historial completo de calificaciones y emisión de constancias',
      category: 'Estudiante',
      keywords:
        'analitico certificado constancia alumno regular notas calificaciones historial imprimir',
      icon: FileText,
    });
  }

  // 2. Portal Docente
  if (isDocente || hasPermission(user, 'docente_privacidad:editar')) {
    add({
      id: 'mis-catedras',
      path: '/mis-catedras',
      title: 'Mis Cátedras (Portal Docente)',
      subtitle: 'Nómina de alumnos, carga de notas, programas y material de cátedra',
      category: 'Docencia',
      keywords:
        'mis catedras docente profesor alumnos inscriptos cargar notas calificaciones material programas',
      icon: BookOpen,
    });
    add({
      id: 'privacidad',
      path: '/privacidad',
      title: 'Mi Privacidad Docente',
      subtitle: 'Visibilidad de correo, teléfono, Classroom y horario de consulta',
      category: 'Docencia',
      keywords: 'privacidad perfil docente contacto telefono email classroom horario consulta',
      icon: Shield,
    });
  }

  // 3. Secretaría y Bedelía
  if (!isOnlyAuditoria && (isSecretaria || hasPermission(user, 'estadisticas:ver'))) {
    add({
      id: 'resumen',
      path: '/resumen',
      title: 'Resumen Institucional y Estadísticas',
      subtitle: 'Métricas generales, matrícula y ventanas de inscripción',
      category: 'Secretaría',
      keywords:
        'resumen dashboard estadisticas indicadores matricula ventanas inscripcion secretaria reportes',
      icon: LayoutDashboard,
    });
  }
  if (
    hasPermission(user, 'bedelia:inscribir_carrera') ||
    hasPermission(user, 'estudiantes:gestionar')
  ) {
    add({
      id: 'estudiantes',
      path: '/estudiantes',
      title: 'Bedelía / Alumnos',
      subtitle: 'Padrón de estudiantes, inscripción a carreras, legajos y calificaciones',
      category: 'Bedelía',
      keywords:
        'bedelia alumnos estudiantes inscribir carrera padron dni alta estudiante calificaciones equivalencias legajo',
      icon: Users,
    });
  }
  if (
    !isOnlyAuditoria &&
    (hasPermission(user, 'documentos:validar') ||
      (isSecretaria && hasPermission(user, 'documentos:ver_todos')))
  ) {
    add({
      id: 'validar-pdfs',
      path: '/validar-pdfs',
      title: 'Validar PDFs y Legajos',
      subtitle: 'Bandeja de revisión, aprobación y observación de documentación estudiantil',
      category: 'Secretaría',
      keywords: 'validar pdfs documentos aprobar rechazar observar legajos secretaria bandeja',
      icon: FileCheck2,
    });
  }

  // 4. Gestión Académica e Institucional (Cátedras + sub-vistas)
  if (isOnlyAuditoria || hasPermission(user, 'catedras:administrar')) {
    add({
      id: 'catedras-listado',
      path: '/catedras/listado',
      title: 'Listado de Cátedras y Comisiones',
      subtitle: 'ABM de cátedras, horarios, aulas y asignación de docentes',
      category: 'Cátedras',
      keywords:
        'catedras listado comisiones abm pareja pedagogica asignar docente horarios classroom',
      icon: List,
    });
    add({
      id: 'catedras-calendario',
      path: '/catedras/calendario',
      title: 'Calendario Maestro y Conflictos',
      subtitle: 'Vista por capas de cursadas, detección de choques de aula/docente y Google Calendar',
      category: 'Cátedras',
      keywords:
        'catedras calendario maestro capas conflictos superposicion choques horarios google calendar',
      icon: Layers,
    });
    add({
      id: 'catedras-aulas',
      path: '/catedras/aulas',
      title: 'Aulas Voxel 3D, Edificios y Pisos',
      subtitle: 'Mapa 3D interactivo de edificios, pisos, aulas, laboratorios y talleres',
      category: 'Cátedras',
      keywords:
        'aulas edificios pisos voxel 3d sedes laboratorios talleres espacios mapa 3d capacidad',
      icon: Box,
    });
    add({
      id: 'catedras-roles',
      path: '/catedras/roles',
      title: 'Roles de Cátedra',
      subtitle: 'ABM de roles docentes (Titular, Pareja Pedagógica, Interino, Suplente, JTP, Tutor)',
      category: 'Cátedras',
      keywords:
        'roles catedra roles de catedra titular pareja pedagogica interino suplente ayudante jtp tutor adscripto',
      icon: Tags,
    });
  }

  if (
    isOnlyAuditoria ||
    isCoordinator ||
    hasPermission(user, 'mesas:gestionar') ||
    hasPermission(user, 'mesas:configurar_plazos') ||
    hasPermission(user, 'actas_final:cargar')
  ) {
    add({
      id: 'mesas',
      path: '/mesas',
      title: 'Mesas y Actas de Examen Final',
      subtitle: 'Llamados, tribunales, actas volantes, plazos de inscripción y carga de resultados',
      category: 'Académica',
      keywords:
        'mesas actas finales examenes llamados tribunal libro folio plazos coordinador calificaciones',
      icon: ClipboardCheck,
    });
  }

  if (isOnlyAuditoria || hasPermission(user, 'programas:gestionar')) {
    add({
      id: 'programas',
      path: '/programas',
      title: 'Programas de Materia',
      subtitle: 'Repositorio oficial de programas y planificaciones por carrera',
      category: 'Académica',
      keywords: 'programas planificaciones materias pdf curricula repositorio',
      icon: BookMarked,
    });
  }

  if (isOnlyAuditoria || hasPermission(user, 'doc_institucional:gestionar')) {
    add({
      id: 'doc_institucional',
      path: '/doc_institucional',
      title: 'Documentación Institucional',
      subtitle: 'Publicación de reglamentos, RAM, resoluciones y disposiciones',
      category: 'Institucional',
      keywords: 'doc institucional documentacion reglamentos ram resoluciones disposiciones circulares',
      icon: Building2,
    });
  }

  if (isOnlyAuditoria || hasPermission(user, 'doc_academica:gestionar')) {
    add({
      id: 'doc_academica',
      path: '/doc_academica',
      title: 'Documentación Académica',
      subtitle: 'Gestión de formularios, protocolos y documentación académica',
      category: 'Académica',
      keywords: 'doc academica documentacion formularios protocolos becas actas',
      icon: GraduationCap,
    });
  }

  if (isOnlyAuditoria || hasPermission(user, 'calendario_academico:gestionar')) {
    add({
      id: 'calendario_academico',
      path: '/calendario_academico',
      title: 'Calendario Académico Institucional',
      subtitle: 'Fechas de inicio/fin de cuatrimestres, feriados, recesos y llamados',
      category: 'Institucional',
      keywords: 'calendario academico feriados fechas llamados receso eventos ciclo lectivo',
      icon: Calendar,
    });
  }

  if (isAdmin || isSecretaria || isOnlyAuditoria || hasPermission(user, 'sistema:seed_y_backup')) {
    add({
      id: 'planes',
      path: '/planes',
      title: 'Planes de Estudio (DCI)',
      subtitle: 'ABM de diseños curriculares, unidades curriculares y correlatividades',
      category: 'Académica',
      keywords:
        'planes dci carreras diseno curricular materias correlatividades multimedios redes software indumentaria energia administracion',
      icon: BookOpen,
    });
  }

  // 5. Administración y Seguridad
  if (isAdmin || hasPermission(user, 'usuarios:gestionar')) {
    add({
      id: 'usuarios',
      path: '/usuarios',
      title: 'Usuarios y Roles',
      subtitle: 'Gestión de cuentas, multi-rol, coordinadores y permisos individuales',
      category: 'Administración',
      keywords: 'usuarios cuentas roles permisos multirol coordinadores alta baja docentes secretaria',
      icon: Users,
    });
  }

  if (hasPermission(user, 'rbac:gestionar')) {
    add({
      id: 'rbac',
      path: '/rbac',
      title: 'Seguridad RBAC',
      subtitle: 'Matriz dinámica de permisos por rol institucional',
      category: 'Administración',
      keywords: 'rbac seguridad permisos matriz roles accesos privilegios autorizacion',
      icon: ShieldCheck,
    });
  }

  if (isAdmin) {
    add({
      id: 'setup',
      path: '/setup',
      title: 'Google Drive / Setup / Gemini API',
      subtitle: 'Configuración inicial, OAuth de Google Drive, GEMINI_API_KEY y diagnóstico',
      category: 'Administración',
      keywords: 'setup configuracion google drive oauth instalacion carpeta home sistema gemini api key ia',
      icon: Wrench,
    });
    add({
      id: 'mcp',
      path: '/mcp',
      title: 'MCP / Antigravity',
      subtitle: 'Tokens de acceso API para agentes e integraciones MCP',
      category: 'Administración',
      keywords: 'mcp antigravity tokens api agentes inteligencia artificial integraciones',
      icon: Bot,
    });
  }

  if (hasPermission(user, 'sistema:seed_y_backup')) {
    add({
      id: 'seed',
      path: '/seed',
      title: 'Importador Gemini & Seed Data',
      subtitle: 'Subir planillas Excel (.xlsx), CSV o texto con Gemini IA + validación Dry-Run',
      category: 'Administración',
      keywords: 'seed data importar excel xlsx csv planilla notas gemini ia asistente carga masiva estudiantes',
      icon: Database,
    });
    add({
      id: 'backups',
      path: '/backups',
      title: 'Respaldos y Snapshots',
      subtitle: 'Descarga de respaldos JSON completos de la base de datos',
      category: 'Administración',
      keywords: 'respaldos backups snapshot copia seguridad exportar base de datos d1',
      icon: HardDrive,
    });
  }

  if (isOnlyAuditoria || hasPermission(user, 'auditoria:ver')) {
    add({
      id: 'auditoria',
      path: '/auditoria',
      title: 'Auditoría',
      subtitle: 'Registro inmutable de acciones, cambios y trazabilidad institucional',
      category: 'Administración',
      keywords: 'auditoria logs historial cambios trazabilidad acciones registro',
      icon: Eye,
    });
  }

  // 6. Siempre accesible
  add({
    id: 'organigrama',
    path: '/organigrama',
    title: 'Organigrama Institucional',
    subtitle: 'Autoridades, equipo directivo, coordinaciones y estructura del ISET N° 820',
    category: 'Institucional',
    keywords: 'organigrama autoridades directivos rector coordinadores cargos estructura iset',
    icon: Network,
  });

  return list;
}

export function GlobalNavSearch({ user }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const allViews = useMemo(() => buildSearchableViews(user), [user]);

  const filtered = useMemo(() => {
    const tokens = normalizeSearch(query).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return allViews;
    return allViews.filter((item) => {
      const haystack = normalizeSearch(
        `${item.title} ${item.subtitle} ${item.category} ${item.path} ${item.keywords}`,
      );
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [allViews, query]);

  // Atajo global Cmd+K / Ctrl+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    } else {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLButtonElement>(
      `[data-search-idx="${selectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, open]);

  const selectItem = (item: SearchableView) => {
    navigateHash(item.path);
    setOpen(false);
    setQuery('');
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[selectedIndex];
      if (target) selectItem(target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <>
      {/* Trigger Desktop */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden w-64 items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-left text-xs text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)] md:flex xl:w-80"
        aria-label="Ir a una vista del sistema (Ctrl+K)"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <span className="truncate">Ir a vista o sección...</span>
        </span>
        <kbd className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-muted)]">
          ⌘K
        </kbd>
      </button>

      {/* Trigger Mobile */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-[var(--border)] p-2 text-[var(--text)] hover:bg-[var(--bg-subtle)] md:hidden"
        aria-label="Buscar vistas del sistema"
        title="Ir a vista (Ctrl+K)"
      >
        <Search className="h-4 w-4" />
      </button>

      {/* Paleta Quick Jump */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-16 backdrop-blur-xs sm:pt-24"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Buscador global de vistas de SIGA 820"
        >
          <div
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Buscar vistas: roles, edificios, bedelía, mesas, permisos, escáner..."
                className="w-full bg-transparent text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none"
                aria-label="Buscar vista del sistema"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text)]"
                  aria-label="Limpiar búsqueda"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md border border-[var(--border)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                ESC
              </button>
            </div>

            <div ref={listRef} className="max-h-[60vh] overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                  No se encontraron vistas habilitadas para &ldquo;{query}&rdquo;.
                </div>
              ) : (
                <div className="space-y-1">
                  {filtered.map((item, idx) => {
                    const Icon = item.icon;
                    const isSelected = idx === selectedIndex;
                    return (
                      <button
                        key={item.path}
                        type="button"
                        data-search-idx={idx}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => selectItem(item)}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                          isSelected
                            ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                            : 'text-[var(--text)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            isSelected
                              ? 'bg-white/15 text-white'
                              : 'bg-[var(--bg-subtle)] text-[var(--accent)]'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-bold">{item.title}</span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                              }`}
                            >
                              {item.category}
                            </span>
                          </div>
                          <p
                            className={`truncate text-[11px] ${
                              isSelected ? 'text-white/85' : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {item.subtitle}
                          </p>
                        </div>
                        <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                          <span
                            className={`font-mono text-[11px] ${
                              isSelected ? 'text-white/80' : 'text-[var(--text-muted)]'
                            }`}
                          >
                            #{item.path}
                          </span>
                          {isSelected && <CornerDownLeft className="h-3.5 w-3.5 text-white/90" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg-subtle)]/50 px-4 py-2 text-[11px] text-[var(--text-muted)]">
              <div className="flex items-center gap-3">
                <span>
                  <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1 font-mono">
                    ↑↓
                  </kbd>{' '}
                  Navegar
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1 font-mono">
                    Enter
                  </kbd>{' '}
                  Ir a vista
                </span>
              </div>
              <span className="font-mono">
                {filtered.length} de {allViews.length} vistas habilitadas
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

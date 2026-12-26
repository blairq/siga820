/**
 * Catálogo y motor RBAC (Control de Acceso Basado en Roles) — SIGA 820.
 * 100% puro TypeScript: sin imports de Node.js ni dependencias externas.
 */

export type RolRBAC = 'ESTUDIANTE' | 'DOCENTE' | 'SECRETARIA' | 'ADMIN' | 'AUDITORIA';

export type CategoriaPermiso =
  | 'academico'
  | 'inscripciones'
  | 'docencia'
  | 'documentos'
  | 'institucional'
  | 'admin';

export type NivelRiesgo = 'read' | 'write' | 'critical';

export type PermisoCodigo =
  // Académico (6)
  | 'trayectoria:ver_propia'
  | 'trayectoria:ver_todos'
  | 'planes:ver'
  | 'constancia:emitir'
  | 'programas:gestionar'
  | 'doc_academica:gestionar'
  // Inscripciones (5)
  | 'cursadas:inscribir'
  | 'finales:inscribir'
  | 'inscripciones:excepcion'
  | 'ventanas:gestionar'
  | 'bedelia:inscribir_carrera'
  // Docencia (6)
  | 'catedras:ver'
  | 'docente_privacidad:editar'
  | 'calificaciones:cargar'
  | 'docentes_contacto:ver_completo'
  | 'catedra_docs:gestionar'
  | 'actas_final:cargar'
  // Documentos (3)
  | 'documentos:subir'
  | 'documentos:ver_todos'
  | 'documentos:validar'
  // Institucional (9)
  | 'estudiantes:gestionar'
  | 'mesas:gestionar'
  | 'mesas:configurar_plazos'
  | 'estadisticas:ver'
  | 'auditoria:ver'
  | 'doc_institucional:gestionar'
  | 'calendario_academico:gestionar'
  | 'organigrama:editar'
  | 'rom:planta_ver'
  | 'rom:padrones_ver'
  | 'rom:consejo_ver'
  | 'rom:evaluaciones_ver'
  | 'rom:concursos_ver'
  | 'rom:convenios_ver'
  | 'rom:libro_ver'
  | 'rom:gestionar'
  | 'asistente:usar'
  | 'asistente:subir_imagenes'
  | 'asistente:exportar_archivos'
  // Administración & Seguridad (4)
  | 'usuarios:gestionar'
  | 'catedras:administrar'
  | 'sistema:seed_y_backup'
  | 'rbac:gestionar';

export interface PermisoDefinicion {
  codigo: PermisoCodigo;
  nombre: string;
  descripcion: string;
  categoria: CategoriaPermiso;
  riesgo: NivelRiesgo;
  esMutacion: boolean;
}

export interface CategoriaMeta {
  id: CategoriaPermiso;
  nombre: string;
  descripcion: string;
}

export interface RolMeta {
  rol: RolRBAC;
  nombre: string;
  descripcion: string;
  guardrail?: string;
}

export interface RbacOverrideRow {
  rol: RolRBAC;
  permiso: string;
  habilitado: number | boolean;
}

export interface PermissionLockState {
  locked: boolean;
  forcedValue?: boolean;
  reason?: string;
}

export const RBAC_ROLES_ORDER: readonly RolRBAC[] = [
  'ESTUDIANTE',
  'DOCENTE',
  'SECRETARIA',
  'ADMIN',
  'AUDITORIA',
];

export const RBAC_ROLES_META: readonly RolMeta[] = [
  {
    rol: 'ESTUDIANTE',
    nombre: 'Estudiante',
    descripcion: 'Portal personal, mapa de correlatividades, inscripciones y escáner documental PDF.',
  },
  {
    rol: 'DOCENTE',
    nombre: 'Docente',
    descripcion: 'Cátedras asignadas (incl. parejas pedagógicas), carga de notas RAM y privacidad.',
  },
  {
    rol: 'SECRETARIA',
    nombre: 'Secretaría',
    descripcion: 'Padrón estudiantil, excepciones auditadas, ventanas, mesas, PDFs y constancias.',
  },
  {
    rol: 'ADMIN',
    nombre: 'Administrador',
    descripcion: 'Control institucional completo, roles, seed data, respaldos y matriz RBAC.',
    guardrail: 'Anti-lockout',
  },
  {
    rol: 'AUDITORIA',
    nombre: 'Auditoría',
    descripcion: 'Supervisión ministerial (isfd820@chubut.edu.ar) en modo estrictamente solo lectura.',
    guardrail: 'Solo Lectura',
  },
];

export const RBAC_CATEGORIAS: readonly CategoriaMeta[] = [
  {
    id: 'academico',
    nombre: 'Académico',
    descripcion: 'Trayectorias, planes de estudio y constancias analíticas.',
  },
  {
    id: 'inscripciones',
    nombre: 'Inscripciones',
    descripcion: 'Cursadas, mesas de final, ventanas y excepciones normativas.',
  },
  {
    id: 'docencia',
    nombre: 'Docencia & Notas',
    descripcion: 'Cátedras, parejas pedagógicas, privacidad y calificaciones append-only.',
  },
  {
    id: 'documentos',
    nombre: 'Legajo & PDFs',
    descripcion: 'Digitalización móvil Art. 12 RAM y validación de Secretaría.',
  },
  {
    id: 'institucional',
    nombre: 'Institucional',
    descripcion: 'Padrón, mesas de examen, estadísticas y bitácora inmutable.',
  },
  {
    id: 'admin',
    nombre: 'Administración & Seguridad',
    descripcion: 'Gestión de usuarios, cátedras, seed data, backups y matriz RBAC.',
  },
];

export const RBAC_PERMISOS: readonly PermisoDefinicion[] = [
  // Académico
  {
    codigo: 'trayectoria:ver_propia',
    nombre: 'Ver trayectoria propia',
    descripcion: 'Consultar avance, correlatividades y promedio de su propio legajo.',
    categoria: 'academico',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'trayectoria:ver_todos',
    nombre: 'Ver todos los legajos',
    descripcion: 'Acceder a la trayectoria y notas de cualquier estudiante.',
    categoria: 'academico',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'planes:ver',
    nombre: 'Explorar planes DCI',
    descripcion: 'Consultar planes vigentes (5) e históricos en archivo (4).',
    categoria: 'academico',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'constancia:emitir',
    nombre: 'Emitir constancias',
    descripcion: 'Generar Constancia de Materias Aprobadas (oficial o provisoria con QR).',
    categoria: 'academico',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'programas:gestionar',
    nombre: 'ABM programas de materias',
    descripcion: 'Subir, actualizar o dar de baja programas oficiales de unidades curriculares.',
    categoria: 'academico',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'doc_academica:gestionar',
    nombre: 'Documentación académica',
    descripcion: 'Publicar y administrar documentación académica (diseños, guías, normativas de carrera).',
    categoria: 'academico',
    riesgo: 'write',
    esMutacion: true,
  },

  // Inscripciones
  {
    codigo: 'cursadas:inscribir',
    nombre: 'Inscribir a cursadas',
    descripcion: 'Registrar inscripciones a materias validando correlatividades y ventana.',
    categoria: 'inscripciones',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'finales:inscribir',
    nombre: 'Inscribir a finales',
    descripcion: 'Anotar estudiantes en mesas de examen final (incluye triple eje).',
    categoria: 'inscripciones',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'inscripciones:excepcion',
    nombre: 'Inscribir por excepción',
    descripcion: 'Saltear correlatividades o ventanas con motivo obligatorio auditado.',
    categoria: 'inscripciones',
    riesgo: 'critical',
    esMutacion: true,
  },
  {
    codigo: 'ventanas:gestionar',
    nombre: 'Abrir/cerrar ventanas',
    descripcion: 'Crear y habilitar períodos de inscripción (nov–feb / jun–ago).',
    categoria: 'inscripciones',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'bedelia:inscribir_carrera',
    nombre: 'Bedelía: alta e inscripción a carreras',
    descripcion: 'Dar de alta estudiantes/cuentas institucionales e inscribir alumnos en una o más carreras.',
    categoria: 'inscripciones',
    riesgo: 'write',
    esMutacion: true,
  },

  // Docencia
  {
    codigo: 'catedras:ver',
    nombre: 'Ver cátedras y alumnos',
    descripcion: 'Listar cátedras asignadas y nómina de estudiantes con historial.',
    categoria: 'docencia',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'docente_privacidad:editar',
    nombre: 'Editar privacidad docente',
    descripcion: 'Configurar qué datos de contacto se exponen a los estudiantes.',
    categoria: 'docencia',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'calificaciones:cargar',
    nombre: 'Cargar calificaciones RAM',
    descripcion: 'Agregar intentos inmutables (append-only) validados por el RAM.',
    categoria: 'docencia',
    riesgo: 'critical',
    esMutacion: true,
  },
  {
    codigo: 'docentes_contacto:ver_completo',
    nombre: 'Ver contacto docente completo',
    descripcion: 'Omitir filtros opt-in de privacidad docente por fines institucionales.',
    categoria: 'docencia',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'catedra_docs:gestionar',
    nombre: 'Subir documentación de cátedra',
    descripcion: 'Subir y administrar materiales de cátedra (PDF, imágenes y enlaces YouTube).',
    categoria: 'docencia',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'actas_final:cargar',
    nombre: 'Escanear/cargar actas de final',
    descripcion: 'Digitalizar con cámara o subir actas de mesas de examen final y registrar resultados.',
    categoria: 'docencia',
    riesgo: 'write',
    esMutacion: true,
  },

  // Documentos
  {
    codigo: 'documentos:subir',
    nombre: 'Subir PDFs al legajo',
    descripcion: 'Digitalizar con cámara o subir documentación Art. 12 en PDF.',
    categoria: 'documentos',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'documentos:ver_todos',
    nombre: 'Ver cola de documentos',
    descripcion: 'Listar y visualizar PDFs enviados por todos los estudiantes.',
    categoria: 'documentos',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'documentos:validar',
    nombre: 'Aprobar/rechazar PDFs',
    descripcion: 'Dictaminar sobre documentación del legajo con observación auditada.',
    categoria: 'documentos',
    riesgo: 'write',
    esMutacion: true,
  },

  // Institucional
  {
    codigo: 'estudiantes:gestionar',
    nombre: 'Alta y padrón estudiantil',
    descripcion: 'Buscar en el padrón completo y dar de alta nuevos legajos.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'mesas:gestionar',
    nombre: 'Gestionar mesas de final',
    descripcion: 'Crear y administrar llamados, fechas y tribunales de examen.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'mesas:configurar_plazos',
    nombre: 'Configurar plazos de finales (inscripción y baja)',
    descripcion: 'Definir días límite previos para inscribirse y para darse de baja en mesas de examen final.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'estadisticas:ver',
    nombre: 'Ver estadísticas',
    descripcion: 'Consultar indicadores de matrícula por carrera, cohorte y condición.',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'auditoria:ver',
    nombre: 'Ver bitácora de auditoría',
    descripcion: 'Inspeccionar el registro inmutable de eventos sensibles del sistema.',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'doc_institucional:gestionar',
    nombre: 'Documentación institucional',
    descripcion: 'Publicar y administrar reglamentos, RAM, resoluciones y formularios institucionales.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'calendario_academico:gestionar',
    nombre: 'Calendario académico',
    descripcion: 'Crear, editar y eliminar eventos del calendario académico institucional.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'organigrama:editar',
    nombre: 'Editar organigrama institucional',
    descripcion: 'Crear, renombrar y estructurar cargos del organigrama (ROM Res. 138/14) y vincular titulares/correos.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'rom:planta_ver',
    nombre: 'ROM: Ver Planta Funcional (MEC/SAE)',
    descripcion: 'Consultar planta docente consolidada, secuencias MEC, puestos SAE y carga horaria por docente.',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'rom:padrones_ver',
    nombre: 'ROM: Ver Padrones Electorales',
    descripcion: 'Consultar y exportar los 4 padrones electorales oficiales ponderados (Art. 9 Electoral).',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'rom:consejo_ver',
    nombre: 'ROM: Ver Consejo Institucional',
    descripcion: 'Consultar miembros, sesiones públicas y actas del Consejo Institucional (Arts. 27–34).',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'rom:evaluaciones_ver',
    nombre: 'ROM: Ver Evaluaciones Docentes (Art. 75)',
    descripcion: 'Consultar fichas de evaluación bianual docente (los docentes solo ven las propias).',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'rom:concursos_ver',
    nombre: 'ROM: Ver Concursos y Órdenes de Mérito',
    descripcion: 'Consultar convocatorias a concursos docentes, jurados y órdenes de mérito vigentes.',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'rom:convenios_ver',
    nombre: 'ROM: Ver Convenios de Prácticas (Arts. 89–92)',
    descripcion: 'Consultar acuerdos y convenios vigentes de Prácticas Profesionalizantes y extensión.',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'rom:libro_ver',
    nombre: 'ROM: Ver Libro de Entradas y Salidas',
    descripcion: 'Consultar el registro documental de Secretaría Administrativa (Art. 38).',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'rom:gestionar',
    nombre: 'ROM: Administrar módulos institucionales',
    descripcion: 'Alta, modificación y baja en Consejo Institucional, Evaluaciones Art. 75, Concursos, Convenios y Libro E/S.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'asistente:usar',
    nombre: 'Usar Asistente Gemini (Chat + MCP)',
    descripcion: 'Acceder al chat del Asistente Gemini y guardar historial de conversaciones con los permisos propios.',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },
  {
    codigo: 'asistente:subir_imagenes',
    nombre: 'Subir imágenes al Asistente Gemini',
    descripcion: 'Adjuntar imágenes (PNG/JPEG/WEBP) en el chat del Asistente Gemini para análisis multimodal.',
    categoria: 'institucional',
    riesgo: 'write',
    esMutacion: false,
  },
  {
    codigo: 'asistente:exportar_archivos',
    nombre: 'Exportar listados y documentos desde el Asistente',
    descripcion: 'Permitir que el Asistente AI genere archivos descargables (Excel, CSV, Word, PDF) con listados o texto propio.',
    categoria: 'institucional',
    riesgo: 'read',
    esMutacion: false,
  },

  // Administración & Seguridad
  {
    codigo: 'usuarios:gestionar',
    nombre: 'Gestionar usuarios y roles',
    descripcion: 'Cambiar roles asignados y activar o desactivar cuentas institucionales.',
    categoria: 'admin',
    riesgo: 'critical',
    esMutacion: true,
  },
  {
    codigo: 'catedras:administrar',
    nombre: 'Administrar cátedras',
    descripcion: 'Crear comisiones y asignar titulares o parejas pedagógicas.',
    categoria: 'admin',
    riesgo: 'write',
    esMutacion: true,
  },
  {
    codigo: 'sistema:seed_y_backup',
    nombre: 'Carga Seed Data y Backups',
    descripcion: 'Importar seed JSON (dry-run/apply) y descargar respaldos completos.',
    categoria: 'admin',
    riesgo: 'critical',
    esMutacion: true,
  },
  {
    codigo: 'rbac:gestionar',
    nombre: 'Administrar matriz RBAC',
    descripcion: 'Modificar permisos asignados a cada rol en tiempo real.',
    categoria: 'admin',
    riesgo: 'critical',
    esMutacion: true,
  },
];

export const PERMISO_BY_CODIGO: ReadonlyMap<PermisoCodigo, PermisoDefinicion> = new Map(
  RBAC_PERMISOS.map((p) => [p.codigo, p]),
);

export const ALL_PERMISO_CODIGOS: readonly PermisoCodigo[] = RBAC_PERMISOS.map((p) => p.codigo);

export const DEFAULT_ROLE_PERMISSIONS: Readonly<Record<RolRBAC, readonly PermisoCodigo[]>> = {
  ESTUDIANTE: [
    'trayectoria:ver_propia',
    'planes:ver',
    'constancia:emitir',
    'cursadas:inscribir',
    'finales:inscribir',
    'documentos:subir',
    'rom:consejo_ver',
    'rom:concursos_ver',
    'asistente:usar',
  ],
  DOCENTE: [
    'planes:ver',
    'catedras:ver',
    'docente_privacidad:editar',
    'calificaciones:cargar',
    'catedra_docs:gestionar',
    'actas_final:cargar',
    'rom:padrones_ver',
    'rom:consejo_ver',
    'rom:evaluaciones_ver',
    'rom:concursos_ver',
    'rom:convenios_ver',
    'asistente:usar',
    'asistente:subir_imagenes',
    'asistente:exportar_archivos',
  ],
  SECRETARIA: [
    'trayectoria:ver_todos',
    'planes:ver',
    'constancia:emitir',
    'programas:gestionar',
    'doc_academica:gestionar',
    'cursadas:inscribir',
    'finales:inscribir',
    'inscripciones:excepcion',
    'ventanas:gestionar',
    'bedelia:inscribir_carrera',
    'catedras:ver',
    'calificaciones:cargar',
    'docentes_contacto:ver_completo',
    'catedra_docs:gestionar',
    'actas_final:cargar',
    'documentos:subir',
    'documentos:ver_todos',
    'documentos:validar',
    'estudiantes:gestionar',
    'mesas:gestionar',
    'mesas:configurar_plazos',
    'estadisticas:ver',
    'auditoria:ver',
    'doc_institucional:gestionar',
    'calendario_academico:gestionar',
    'organigrama:editar',
    'rom:planta_ver',
    'rom:padrones_ver',
    'rom:consejo_ver',
    'rom:evaluaciones_ver',
    'rom:concursos_ver',
    'rom:convenios_ver',
    'rom:libro_ver',
    'rom:gestionar',
    'asistente:usar',
    'asistente:subir_imagenes',
    'asistente:exportar_archivos',
  ],
  ADMIN: ALL_PERMISO_CODIGOS,
  AUDITORIA: [
    'trayectoria:ver_todos',
    'planes:ver',
    'constancia:emitir',
    'catedras:ver',
    'docentes_contacto:ver_completo',
    'documentos:ver_todos',
    'estadisticas:ver',
    'auditoria:ver',
    'rom:planta_ver',
    'rom:padrones_ver',
    'rom:consejo_ver',
    'rom:evaluaciones_ver',
    'rom:concursos_ver',
    'rom:convenios_ver',
    'rom:libro_ver',
    'asistente:usar',
    'asistente:exportar_archivos',
  ],
};

/**
 * Permisos protegidos que ADMIN no puede revocarse a sí mismo (evita lockout).
 */
export const ADMIN_LOCKED_PERMISSIONS: ReadonlySet<PermisoCodigo> = new Set([
  'rbac:gestionar',
  'usuarios:gestionar',
]);

export function getPermissionLockState(
  rol: RolRBAC,
  permiso: PermisoCodigo,
): PermissionLockState {
  const def = PERMISO_BY_CODIGO.get(permiso);
  if (!def) {
    return { locked: true, forcedValue: false, reason: 'Permiso desconocido.' };
  }
  if (rol === 'ADMIN' && ADMIN_LOCKED_PERMISSIONS.has(permiso)) {
    return {
      locked: true,
      forcedValue: true,
      reason: 'Protegido para evitar bloqueo total del administrador (anti-lockout).',
    };
  }
  if (rol === 'AUDITORIA' && def.esMutacion) {
    return {
      locked: true,
      forcedValue: false,
      reason: 'Auditoría ministerial es estrictamente de solo lectura.',
    };
  }
  return { locked: false };
}

export function buildDefaultMatrix(): Record<RolRBAC, Record<PermisoCodigo, boolean>> {
  const matrix = {} as Record<RolRBAC, Record<PermisoCodigo, boolean>>;
  for (const rol of RBAC_ROLES_ORDER) {
    const defaults = new Set<PermisoCodigo>(DEFAULT_ROLE_PERMISSIONS[rol]);
    const row = {} as Record<PermisoCodigo, boolean>;
    for (const p of ALL_PERMISO_CODIGOS) {
      row[p] = defaults.has(p);
    }
    matrix[rol] = row;
  }
  return matrix;
}

export function mergeMatrixWithOverrides(
  overrides: readonly RbacOverrideRow[],
): Record<RolRBAC, Record<PermisoCodigo, boolean>> {
  const matrix = buildDefaultMatrix();

  for (const ov of overrides) {
    if (!(ov.rol in matrix)) continue;
    const perm = ov.permiso as PermisoCodigo;
    if (!PERMISO_BY_CODIGO.has(perm)) continue;
    const lock = getPermissionLockState(ov.rol, perm);
    if (lock.locked) continue;
    matrix[ov.rol][perm] = ov.habilitado === 1 || ov.habilitado === true;
  }

  // Re-asegurar guardrails invariables siempre
  for (const rol of RBAC_ROLES_ORDER) {
    for (const perm of ALL_PERMISO_CODIGOS) {
      const lock = getPermissionLockState(rol, perm);
      if (lock.locked && lock.forcedValue !== undefined) {
        matrix[rol][perm] = lock.forcedValue;
      }
    }
  }

  return matrix;
}

export function buildLockMap(): Record<RolRBAC, Partial<Record<PermisoCodigo, PermissionLockState>>> {
  const locks = {} as Record<RolRBAC, Partial<Record<PermisoCodigo, PermissionLockState>>>;
  for (const rol of RBAC_ROLES_ORDER) {
    const row: Partial<Record<PermisoCodigo, PermissionLockState>> = {};
    for (const perm of ALL_PERMISO_CODIGOS) {
      const st = getPermissionLockState(rol, perm);
      if (st.locked) row[perm] = st;
    }
    locks[rol] = row;
  }
  return locks;
}

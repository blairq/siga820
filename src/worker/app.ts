import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  buildRamSnapshotForCondicion,
  calcularPromedio,
  evaluarCorrelatividades,
  evaluarPlanCompleto,
  generarTextoConstancia,
  ordenarCalificaciones,
  validarCalificacionRAM,
  type Calificacion as DomainCalificacion,
  type CondicionCalificacion,
  type CorrelatividadRegla,
  type InstanciaCalificacion,
  type PlanEstudio as DomainPlanEstudio,
  type RegimenMateria,
  type TipoReglaCorrelatividad,
  ALL_PERMISO_CODIGOS,
  buildLockMap,
  getPermissionLockState,
  mergeMatrixWithOverrides,
  PERMISO_BY_CODIGO,
  RBAC_CATEGORIAS,
  RBAC_PERMISOS,
  RBAC_ROLES_META,
  RBAC_ROLES_ORDER,
  type PermisoCodigo,
  type RbacOverrideRow,
  type RolRBAC,
} from '../domain';
import {
  ensureRbacTable,
  ensureUserRbacTables,
  getEffectivePermissionsForUser,
  registerAuthRoutes,
  rejectAuditoriaMutations,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  requireRoles,
  sessionMiddleware,
} from './auth';
import { getAuthMode, type AppVars, type Env, type RolUsuario } from './env';
import { registerDocsCalendarRoutes } from './docs-calendar-routes';
import { registerSetupRoutes } from './setup-routes';
import { ensureRolesCatedraTable, registerAbmRoutes } from './abm-routes';
import { registerCalendarAdvancedRoutes } from './calendar-advanced-routes';
import { registerMcpRoutes } from './mcp-routes';
import { registerMesasActasRoutes } from './mesas-actas-routes';
import { registerOrganigramaRoutes } from './organigrama-routes';
import { registerResumableUploadRoutes } from './upload-routes';
import { registerAsistenteRoutes } from './asistente-routes';
import { registerRomRoutes } from './rom-routes';
import { rateLimitMiddleware, registerRateLimitRoutes } from './rate-limit';
import { syncUserGoogleCalendar } from './gcal-sync';
import { SECURITY_LIMITS } from './file-security';

const MAX_PDF_BYTES = SECURITY_LIMITS.maxPdfBytes; // 5 MB
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

const ALL_TABLES = [
  'usuarios',
  'auditoria',
  'planes_estudio',
  'materias',
  'correlatividades',
  'estudiantes',
  'inscripciones_carrera',
  'docentes_perfil',
  'catedras',
  'catedra_docentes',
  'ventanas_inscripcion',
  'inscripciones_cursada',
  'mesas_final',
  'inscripciones_final',
  'calificaciones',
  'documentos_estudiante',
  'rbac_rol_permisos',
  'usuario_roles',
  'usuario_permisos',
  'programas_materia',
  'catedra_documentos',
  'documentos_portal',
  'calendario_academico',
  'catedra_horarios',
  'catedra_notas',
  'calendario_feeds',
  'google_calendar_sync',
  'coordinadores_carrera',
  'actas_final',
  'mesa_final_resultados',
  'organigrama_cargos',
  'edificios',
  'aulas',
  'roles_catedra',
  'asistente_conversaciones',
  'asistente_mensajes',
  'cursada_parciales',
  'consejo_institucional_miembros',
  'consejo_institucional_sesiones',
  'evaluaciones_docentes',
  'concursos_docentes',
  'convenios_institucionales',
  'libro_entradas_salidas',
] as const;

async function ensureCursadaParcialesSchema(db: Env['DB']): Promise<void> {
  for (const col of ['libro_cursada', 'folio_cursada', 'fecha_cierre_cursada']) {
    try {
      await db.prepare(`ALTER TABLE catedras ADD COLUMN ${col} TEXT`).run();
    } catch {
      // Ya existe la columna
    }
  }
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS cursada_parciales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        parcial1 TEXT,
        recup1 TEXT,
        parcial2 TEXT,
        recup2 TEXT,
        nota_final TEXT,
        condicion_final TEXT,
        observaciones TEXT,
        updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (catedra_id, estudiante_id)
      )`,
    )
    .run();
}

type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

/* ------------------------------------------------------------------ */
/* Helpers puros (100% Web Standards — cero node:*)                   */
/* ------------------------------------------------------------------ */

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeDni(raw: string): string {
  return raw.replace(/\D/g, '').trim();
}

function isValidIsoDate(val: string | null | undefined): boolean {
  if (!val) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val.trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function base64ToUint8Array(rawB64: string): Uint8Array | null {
  try {
    const cleaned = rawB64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    if (!cleaned) return null;
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_MAGIC.length) return false;
  for (let i = 0; i < PDF_MAGIC.length; i += 1) {
    if (bytes[i] !== PDF_MAGIC[i]) return false;
  }
  return true;
}

function safeFileName(name: string): string {
  const base = name.replace(/[/\\:*?"<>|\r\n]+/g, '_').trim();
  const safe = base.length > 0 ? base.slice(0, 140) : 'documento.pdf';
  return safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`;
}

function mapRegimenDbToDomain(regimen: string): RegimenMateria {
  switch (regimen) {
    case '1C':
      return 'CUATRIMESTRAL_1';
    case '2C':
      return 'CUATRIMESTRAL_2';
    case '3C':
      return 'CUATRIMESTRAL_3';
    case '4C':
      return 'CUATRIMESTRAL_4';
    case '5C':
      return 'CUATRIMESTRAL_5';
    case '6C':
      return 'CUATRIMESTRAL_6';
    case 'ANUAL':
    default:
      return 'ANUAL';
  }
}

function getClientIp(c: AppContext): string {
  return (
    c.req.header('cf-connecting-ip') ??
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
    'local'
  );
}

async function writeAudit(
  c: AppContext,
  params: {
    accion: string;
    entidad: string;
    entidadId?: string | number | null;
    detalle?: Record<string, unknown>;
  },
): Promise<void> {
  const user = c.get('user');
  const detalleJson = params.detalle ? JSON.stringify(params.detalle) : null;
  await c.env.DB.prepare(
    `INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle_json, ip_o_origen)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      user?.userId ?? null,
      params.accion,
      params.entidad,
      params.entidadId !== undefined && params.entidadId !== null ? String(params.entidadId) : null,
      detalleJson,
      getClientIp(c),
    )
    .run();
}

/* ------------------------------------------------------------------ */
/* Helpers de carga desde D1                                          */
/* ------------------------------------------------------------------ */

interface DbPlanRow {
  id: number;
  codigo: string;
  nombre: string;
  nombre_corto: string;
  normativa: string;
  anio_inicio: number;
  vigente: number;
  estado: 'VIGENTE' | 'HISTORICO';
  total_uc: number;
  total_hc: number | null;
  total_hr: number | null;
  tiene_pareja_pedagogica: number;
  tiene_triple_eje: number;
  imagen_portada: string | null;
  nota_institucional: string | null;
}

interface DbMateriaRow {
  id: number;
  plan_id: number;
  numero: number;
  anio: number;
  regimen: string;
  campo: string;
  nombre: string;
  hc_semanales: number;
  hc_totales: number;
  cantidad_docentes: number;
  nota_auditoria: string | null;
}

interface DbCorrelRow {
  id: number;
  plan_id: number;
  materia_id: number;
  tipo: TipoReglaCorrelatividad;
  requiere_materia_id: number | null;
  requiere_anio: number | null;
}

interface LoadedPlanBundle {
  planRow: DbPlanRow;
  materiasRows: DbMateriaRow[];
  correlRows: DbCorrelRow[];
  materiaIdToNumero: Map<number, number>;
  materiaNumeroToId: Map<number, number>;
  domainPlan: DomainPlanEstudio;
}

async function loadPlanBundleByIdOrCodigo(
  db: D1Database,
  ref: { id?: number; codigo?: string },
): Promise<LoadedPlanBundle | null> {
  const planRow =
    ref.id !== undefined
      ? await db.prepare(`SELECT * FROM planes_estudio WHERE id = ? LIMIT 1`).bind(ref.id).first<DbPlanRow>()
      : await db
          .prepare(`SELECT * FROM planes_estudio WHERE codigo = ? LIMIT 1`)
          .bind(ref.codigo ?? '')
          .first<DbPlanRow>();

  if (!planRow) return null;

  const [materiasRes, correlRes] = await Promise.all([
    db
      .prepare(`SELECT * FROM materias WHERE plan_id = ? ORDER BY anio ASC, numero ASC`)
      .bind(planRow.id)
      .all<DbMateriaRow>(),
    db
      .prepare(`SELECT * FROM correlatividades WHERE plan_id = ? ORDER BY id ASC`)
      .bind(planRow.id)
      .all<DbCorrelRow>(),
  ]);

  const materiasRows = materiasRes.results ?? [];
  const correlRows = correlRes.results ?? [];
  const materiaIdToNumero = new Map<number, number>();
  const materiaNumeroToId = new Map<number, number>();
  for (const m of materiasRows) {
    materiaIdToNumero.set(m.id, m.numero);
    materiaNumeroToId.set(m.numero, m.id);
  }

  const correlByMateriaId = new Map<number, CorrelatividadRegla[]>();
  for (const cr of correlRows) {
    const rule: CorrelatividadRegla = {
      tipo: cr.tipo,
      materiaRequerida:
        cr.requiere_materia_id !== null ? materiaIdToNumero.get(cr.requiere_materia_id) : undefined,
      anioRequerido: cr.requiere_anio ?? undefined,
    };
    const arr = correlByMateriaId.get(cr.materia_id);
    if (arr) arr.push(rule);
    else correlByMateriaId.set(cr.materia_id, [rule]);
  }

  const domainPlan: DomainPlanEstudio = {
    codigo: planRow.codigo,
    nombreOficial: planRow.nombre,
    nombreCorto: planRow.nombre_corto,
    normativa: planRow.normativa,
    anioPlan: planRow.anio_inicio,
    vigente: planRow.vigente === 1,
    totalMaterias: planRow.total_uc,
    cargaHorariaCatedra: planRow.total_hc ?? undefined,
    cargaHorariaReloj: planRow.total_hr ?? undefined,
    notasValidacion: planRow.nota_institucional ?? undefined,
    materias: materiasRows.map((m) => ({
      numero: m.numero,
      nombre: m.nombre,
      anio: m.anio as 1 | 2 | 3,
      regimen: mapRegimenDbToDomain(m.regimen),
      horasCatedra: m.hc_totales,
      parejaPedagogica: m.cantidad_docentes > 1,
      docentesCount: m.cantidad_docentes,
      notas: m.nota_auditoria ?? undefined,
      correlatividades: correlByMateriaId.get(m.id) ?? [],
    })),
  };

  return {
    planRow,
    materiasRows,
    correlRows,
    materiaIdToNumero,
    materiaNumeroToId,
    domainPlan,
  };
}

interface DbCalificacionJoinRow {
  id: number;
  estudiante_id: number;
  inscripcion_carrera_id: number;
  plan_id: number;
  materia_id: number;
  materia_numero: number;
  materia_nombre: string;
  instancia: InstanciaCalificacion;
  condicion: CondicionCalificacion;
  nota: number | null;
  ausente: number;
  fecha: string | null;
  libro_folio: string | null;
  resolucion_equivalencia: string | null;
  observaciones: string | null;
  origen: string;
  cargada_por: number | null;
  created_at: string;
  ram_normativa?: string | null;
  ram_nota_min_aprobacion?: number | null;
  ram_acredita_aprobacion?: number | null;
}

function dbCalToDomain(row: DbCalificacionJoinRow): DomainCalificacion {
  return {
    id: row.id,
    materiaNumero: row.materia_numero,
    instancia: row.instancia,
    condicion: row.condicion,
    nota: row.nota === null ? null : Number(row.nota),
    ausente: row.ausente === 1,
    fecha: row.fecha ?? '',
    createdAt: row.created_at,
    resolucionEquivalencia: row.resolucion_equivalencia,
    observaciones: row.observaciones,
    ramNormativa: row.ram_normativa ?? null,
    ramNotaMinAprobacion:
      row.ram_nota_min_aprobacion !== undefined && row.ram_nota_min_aprobacion !== null
        ? Number(row.ram_nota_min_aprobacion)
        : null,
    ramAcreditaAprobacion:
      row.ram_acredita_aprobacion === 1
        ? true
        : row.ram_acredita_aprobacion === 0
          ? false
          : null,
  };
}

interface DbDocenteCatedraRow {
  catedra_id: number;
  docente_perfil_id: number;
  rol_en_catedra: string;
  apellido: string;
  nombre: string;
  titulo_habilitante: string | null;
  email_contacto: string | null;
  telefono: string | null;
  classroom_code: string | null;
  horario_consulta: string | null;
  mostrar_email: number;
  mostrar_telefono: number;
  mostrar_classroom: number;
  mostrar_horario: number;
}

/**
 * Filtro estricto de privacidad docente en el BACKEND:
 * Si el rol solicitante es ESTUDIANTE y el flag correspondiente está en 0,
 * el campo sensible se devuelve estrictamente como `null` (nunca viaja en el JSON).
 */
function sanitizeDocenteForRole(
  d: DbDocenteCatedraRow,
  role: RolUsuario,
  catedraClassroomFallback?: string | null,
) {
  const canSeeAll = role === 'SECRETARIA' || role === 'ADMIN' || role === 'AUDITORIA';
  const showEmail = canSeeAll || d.mostrar_email === 1;
  const showTelefono = canSeeAll || d.mostrar_telefono === 1;
  const showClassroom = canSeeAll || d.mostrar_classroom === 1;
  const showHorario = canSeeAll || d.mostrar_horario === 1;

  return {
    id: d.docente_perfil_id,
    nombre: d.nombre,
    apellido: d.apellido,
    nombreCompleto: `${d.apellido}, ${d.nombre}`,
    tituloHabilitante: d.titulo_habilitante,
    rolEnCatedra: d.rol_en_catedra,
    email: showEmail ? d.email_contacto : null,
    telefono: showTelefono ? d.telefono : null,
    classroomCode: showClassroom ? (d.classroom_code ?? catedraClassroomFallback ?? null) : null,
    horarioConsulta: showHorario ? d.horario_consulta : null,
    privacidad: {
      mostrarEmail: d.mostrar_email === 1,
      mostrarTelefono: d.mostrar_telefono === 1,
      mostrarClassroom: d.mostrar_classroom === 1,
      mostrarHorario: d.mostrar_horario === 1,
    },
  };
}

async function isWindowOpen(
  db: D1Database,
  tipo: 'CURSADA' | 'FINAL',
  planId: number,
  fechaRef: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM ventanas_inscripcion
       WHERE tipo = ?
         AND activa = 1
         AND (plan_id IS NULL OR plan_id = ?)
         AND fecha_inicio <= ?
         AND fecha_fin >= ?
       LIMIT 1`,
    )
    .bind(tipo, planId, fechaRef, fechaRef)
    .first<{ id: number }>();
  return row !== null;
}

/* ------------------------------------------------------------------ */
/* Esquemas Zod                                                       */
/* ------------------------------------------------------------------ */

const inscripcionCursadaSchema = z.object({
  catedraId: z.coerce.number().int().positive(),
  estudianteId: z.coerce.number().int().positive().optional(),
  esExcepcion: z.boolean().optional().default(false),
  motivoExcepcion: z.string().trim().max(500).optional(),
});

const inscripcionFinalSchema = z.object({
  mesaFinalId: z.coerce.number().int().positive(),
  estudianteId: z.coerce.number().int().positive().optional(),
  condicionMesa: z.enum(['REGULAR', 'LIBRE']).optional().default('REGULAR'),
  esExcepcion: z.boolean().optional().default(false),
  motivoExcepcion: z.string().trim().max(500).optional(),
});

const privacidadDocenteSchema = z.object({
  emailContacto: z.string().trim().email().max(180).nullable().optional(),
  telefono: z.string().trim().max(60).nullable().optional(),
  classroomCode: z.string().trim().max(60).nullable().optional(),
  horarioConsulta: z.string().trim().max(240).nullable().optional(),
  mostrarEmail: z.boolean().optional(),
  mostrarTelefono: z.boolean().optional(),
  mostrarClassroom: z.boolean().optional(),
  mostrarHorario: z.boolean().optional(),
  // Aliases snake_case por compatibilidad con distintos clientes
  mostrar_email: z.boolean().optional(),
  mostrar_telefono: z.boolean().optional(),
  mostrar_classroom: z.boolean().optional(),
  mostrar_horario: z.boolean().optional(),
});

const crearCalificacionSchema = z.object({
  estudianteId: z.coerce.number().int().positive(),
  planId: z.coerce.number().int().positive().optional(),
  planCodigo: z.string().trim().min(2).max(60).optional(),
  materiaId: z.coerce.number().int().positive().optional(),
  materiaNumero: z.coerce.number().int().positive().optional(),
  catedraId: z.coerce.number().int().positive().optional(),
  instancia: z.enum(['CURSADA', 'FINAL', 'LIBRE', 'EQUIVALENCIA']).optional(),
  condicion: z.enum([
    'Promocionada',
    'Cursada',
    'Final',
    'Libre',
    'Equivalencia',
    'Desaprobada',
    'Ausente',
  ]),
  nota: z.number().nullable().optional(),
  ausente: z.boolean().optional().default(false),
  fecha: z.string().trim().max(32).optional(),
  libroFolio: z.string().trim().max(80).nullable().optional(),
  resolucionEquivalencia: z.string().trim().max(120).nullable().optional(),
  observaciones: z.string().trim().max(500).nullable().optional(),
});

const crearEstudianteSchema = z.object({
  dni: z.string().trim().min(6).max(20),
  apellido: z.string().trim().min(1).max(120),
  nombre: z.string().trim().min(1).max(120),
  emailContacto: z.string().trim().email().max(180).nullable().optional(),
  telefono: z.string().trim().max(60).nullable().optional(),
  fechaNacimiento: z.string().trim().max(20).nullable().optional(),
  ciudadNacimiento: z.string().trim().max(120).nullable().optional(),
  provinciaNacimiento: z.string().trim().max(120).nullable().optional(),
  paisNacimiento: z.string().trim().max(120).nullable().optional(),
  condicionIngreso: z
    .enum(['SECUNDARIO_COMPLETO', 'ADEUDA_MATERIAS', 'ARTICULO_7', 'PASE', 'EXTRANJERO'])
    .optional()
    .default('SECUNDARIO_COMPLETO'),
  trayectoIntroductorio: z.boolean().optional().default(true),
  planCodigo: z.string().trim().min(2).max(60).optional(),
  cohorte: z.coerce.number().int().min(2000).max(2100).optional(),
  crearUsuario: z.boolean().optional().default(false),
});

const inscribirCarreraEstudianteSchema = z.object({
  planCodigo: z.string().trim().min(2).max(60),
  cohorte: z.coerce.number().int().min(2000).max(2100).optional(),
  estado: z
    .enum(['REGULAR', 'EGRESADO', 'PASE', 'BAJA', 'REINCORPORADO'])
    .optional()
    .default('REGULAR'),
});

const actualizarAccesosUsuarioSchema = z.object({
  rolesExtra: z
    .array(z.enum(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']))
    .max(5)
    .optional()
    .default([]),
  overrides: z
    .array(
      z.object({
        permiso: z.string().trim().min(3).max(80),
        habilitado: z.boolean(),
      }),
    )
    .max(100)
    .optional()
    .default([]),
});

const crearVentanaSchema = z.object({
  nombre: z.string().trim().min(2).max(160),
  tipo: z.enum(['CURSADA', 'FINAL', 'INGRESO']),
  planId: z.coerce.number().int().positive().nullable().optional(),
  fechaInicio: z.string().trim().min(10).max(20),
  fechaFin: z.string().trim().min(10).max(20),
  activa: z.boolean().optional().default(true),
  descripcion: z.string().trim().max(500).nullable().optional(),
});

const actualizarVentanaSchema = z.object({
  nombre: z.string().trim().min(2).max(160).optional(),
  fechaInicio: z.string().trim().min(10).max(20).optional(),
  fechaFin: z.string().trim().min(10).max(20).optional(),
  activa: z.boolean().optional(),
  descripcion: z.string().trim().max(500).nullable().optional(),
});

const crearMesaSchema = z.object({
  planId: z.coerce.number().int().positive().optional(),
  planCodigo: z.string().trim().min(2).max(60).optional(),
  materiaId: z.coerce.number().int().positive().optional(),
  materiaNumero: z.coerce.number().int().positive().optional(),
  cicloLectivo: z.coerce.number().int().min(2000).max(2100).optional(),
  llamado: z.string().trim().min(2).max(80),
  fecha: z.string().trim().min(10).max(20),
  hora: z.string().trim().max(20).nullable().optional(),
  aula: z.string().trim().max(80).nullable().optional(),
  presidenteId: z.coerce.number().int().positive().nullable().optional(),
  vocal1Id: z.coerce.number().int().positive().nullable().optional(),
  vocal2Id: z.coerce.number().int().positive().nullable().optional(),
  libro: z.string().trim().max(40).nullable().optional(),
  folio: z.string().trim().max(40).nullable().optional(),
  estado: z.enum(['ABIERTA', 'CERRADA', 'SUSPENDIDA']).optional().default('ABIERTA'),
});

const TIPOS_DOC = [
  'DNI_FRENTE',
  'DNI_DORSO',
  'TITULO_SECUNDARIO',
  'CONSTANCIA_ADEUDO',
  'PARTIDA_NACIMIENTO',
  'CERTIFICADO_MEDICO',
  'ARTICULO_7',
  'PASE',
  'OTRO',
] as const;

const documentoJsonSchema = z.object({
  tipo: z.enum(TIPOS_DOC).optional(),
  tipoDocumento: z.enum(TIPOS_DOC).optional(),
  nombreArchivo: z.string().trim().min(1).max(160),
  paginas: z.coerce.number().int().positive().max(100).optional(),
  pdfBase64: z.string().min(8),
  estudianteId: z.coerce.number().int().positive().optional(),
});

const revisionDocumentoSchema = z.object({
  estado: z.enum(['APROBADO', 'RECHAZADO', 'OBSERVADO']).optional(),
  estadoValidacion: z.enum(['APROBADO', 'RECHAZADO', 'OBSERVADO']).optional(),
  observacion: z.string().trim().max(500).nullable().optional(),
  observacionSecretaria: z.string().trim().max(500).nullable().optional(),
});

const actualizarRolSchema = z.object({
  rol: z.enum(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
  activo: z.boolean().optional(),
});

const crearCatedraSchema = z.object({
  planId: z.coerce.number().int().positive().optional(),
  planCodigo: z.string().trim().min(2).max(60).optional(),
  materiaId: z.coerce.number().int().positive().optional(),
  materiaNumero: z.coerce.number().int().positive().optional(),
  cicloLectivo: z.coerce.number().int().min(2000).max(2100),
  cuatrimestre: z.string().trim().min(1).max(20).optional().default('ANUAL'),
  comision: z.string().trim().min(1).max(20).optional().default('A'),
  horario: z.string().trim().max(200).nullable().optional(),
  aula: z.string().trim().max(80).nullable().optional(),
  classroomCode: z.string().trim().max(60).nullable().optional(),
});

const asignarDocenteCatedraSchema = z.object({
  docentePerfilId: z.coerce.number().int().positive(),
  rolEnCatedra: z.string().trim().min(2).max(50).optional().default('TITULAR'),
});

const seedImportEstudianteSchema = z.object({
  dni: z.string().trim().min(4).max(24),
  apellido: z.string().trim().min(1).max(160),
  nombre: z.string().trim().min(1).max(160),
  fechaNacimiento: z.string().trim().max(32).nullable().optional(),
  ciudadNacimiento: z.string().trim().max(120).nullable().optional(),
  provinciaNacimiento: z.string().trim().max(120).nullable().optional(),
  paisNacimiento: z.string().trim().max(120).nullable().optional(),
  emailContacto: z.string().trim().max(180).nullable().optional(),
  telefono: z.string().trim().max(60).nullable().optional(),
  condicionIngreso: z
    .enum(['SECUNDARIO_COMPLETO', 'ADEUDA_MATERIAS', 'ARTICULO_7', 'PASE', 'EXTRANJERO'])
    .optional(),
  trayectoIntroductorio: z.boolean().optional(),
});

const seedImportInscripcionSchema = z.object({
  dni: z.string().trim().min(4).max(24),
  planCodigo: z.string().trim().min(2).max(80),
  cohorte: z.coerce.number().int().min(1990).max(2100),
  estado: z
    .enum(['REGULAR', 'EGRESADO', 'INACTIVO', 'PASE', 'ABANDONO'])
    .optional()
    .default('REGULAR'),
  fechaEgreso: z.string().trim().max(32).nullable().optional(),
  legajoInterno: z.string().trim().max(60).nullable().optional(),
});

const seedImportCalificacionSchema = z.object({
  dni: z.string().trim().min(4).max(24),
  planCodigo: z.string().trim().min(2).max(80),
  materiaNumero: z.coerce.number().int().positive().max(100),
  instancia: z.enum(['CURSADA', 'FINAL', 'LIBRE', 'EQUIVALENCIA']),
  condicion: z.enum([
    'Promocionada',
    'Cursada',
    'Final',
    'Libre',
    'Equivalencia',
    'Desaprobada',
    'Ausente',
  ]),
  nota: z.number().nullable().optional(),
  ausente: z.boolean().optional().default(false),
  fecha: z.string().trim().max(32).nullable().optional(),
  libroFolio: z.string().trim().max(80).nullable().optional(),
  resolucionEquivalencia: z.string().trim().max(120).nullable().optional(),
  observaciones: z.string().trim().max(500).nullable().optional(),
});

const seedImportRbacPermisoSchema = z.object({
  rol: z.enum(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
  permiso: z.string().trim().min(3).max(80),
  habilitado: z.boolean(),
});

const seedImportRequestSchema = z.object({
  mode: z.enum(['dry-run', 'apply']).optional().default('dry-run'),
  source: z.string().trim().max(200).optional(),
  estudiantes: z.array(seedImportEstudianteSchema).max(5000).optional().default([]),
  inscripciones: z.array(seedImportInscripcionSchema).max(10000).optional().default([]),
  calificaciones: z.array(seedImportCalificacionSchema).max(50000).optional().default([]),
  rbacPermisos: z.array(seedImportRbacPermisoSchema).max(500).optional().default([]),
});

/* ------------------------------------------------------------------ */
/* Fábrica principal de la aplicación Hono                            */
/* ------------------------------------------------------------------ */

export function createApp(): Hono<{ Bindings: Env; Variables: AppVars }> {
  const app = new Hono<{ Bindings: Env; Variables: AppVars }>();

  app.use(
    '/api/*',
    cors({
      origin: (origin, c) => {
        if (!origin) return '';
        try {
          const reqOrigin = new URL(c.req.url).origin;
          if (origin === reqOrigin) return origin;
        } catch {
          // ignore
        }
        // Permitir puertos locales de desarrollo (Vite / Preview)
        if (
          origin === 'http://localhost:5173' ||
          origin === 'http://127.0.0.1:5173' ||
          origin === 'http://localhost:8787' ||
          origin === 'http://127.0.0.1:8787'
        ) {
          return origin;
        }
        return '';
      },
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  // Cargar sesión HMAC si existe cookie, aplicar Rate Limiting y bloquear mutaciones de AUDITORIA
  app.use('/api/*', sessionMiddleware);
  app.use('/api/*', rateLimitMiddleware);
  app.use('/api/*', rejectAuditoriaMutations);

  // Manejador global de errores
  app.onError((err, c) => {
    console.error('[SIGA820 API ERROR]', err);
    return c.json(
      { error: err instanceof Error ? err.message : 'Error interno del servidor.' },
      500,
    );
  });

  /* ---------------------------------------------------------------- */
  /* Salud del sistema                                                */
  /* ---------------------------------------------------------------- */
  app.get('/api/health', async (c) => {
    const start = performance.now();
    const [planesRow, estudiantesRow] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS total FROM planes_estudio`).first<{ total: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS total FROM estudiantes`).first<{ total: number }>(),
    ]);
    const dbLatencyMs = Math.round((performance.now() - start) * 100) / 100;

    return c.json({
      status: 'ok',
      app: c.env.APP_NAME ?? 'SIGA 820',
      institution: c.env.INSTITUTION_NAME ?? 'Instituto Superior de Educación Tecnológica N° 820',
      city: c.env.INSTITUTION_CITY ?? 'Trelew, Chubut',
      authMode: getAuthMode(c.env),
      r2Enabled: Boolean(c.env.DOCS_BUCKET),
      counts: {
        planes: planesRow?.total ?? 0,
        estudiantes: estudiantesRow?.total ?? 0,
      },
      dbLatencyMs,
    });
  });

  /* ---------------------------------------------------------------- */
  /* Autenticación (SSO Google + Modo Demo)                           */
  /* ---------------------------------------------------------------- */
  registerAuthRoutes(app);

  /* ---------------------------------------------------------------- */
  /* Planes de estudio (público autenticado o lectura de catálogo)    */
  /* ---------------------------------------------------------------- */
  app.get('/api/planes', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, codigo, nombre, nombre_corto, normativa, anio_inicio, vigente, estado,
              total_uc, total_hc, total_hr, tiene_pareja_pedagogica, tiene_triple_eje,
              imagen_portada, nota_institucional
       FROM planes_estudio
       ORDER BY vigente DESC, anio_inicio DESC, nombre ASC`,
    ).all<DbPlanRow>();

    const planes = (results ?? []).map((p) => ({
      id: p.id,
      codigo: p.codigo,
      nombre: p.nombre,
      nombreCorto: p.nombre_corto,
      normativa: p.normativa,
      anioInicio: p.anio_inicio,
      vigente: p.vigente === 1,
      estado: p.estado,
      totalUC: p.total_uc,
      totalHC: p.total_hc,
      totalHR: p.total_hr,
      tieneParejaPedagogica: p.tiene_pareja_pedagogica === 1,
      tieneTripleEje: p.tiene_triple_eje === 1,
      imagenPortada: p.imagen_portada,
      notaInstitucional: p.nota_institucional,
    }));

    return c.json({
      vigentes: planes.filter((p) => p.vigente),
      historicos: planes.filter((p) => !p.vigente),
      planes,
    });
  });

  app.get('/api/planes/:codigo', async (c) => {
    const codigo = c.req.param('codigo');
    const bundle = await loadPlanBundleByIdOrCodigo(c.env.DB, { codigo });
    if (!bundle) {
      return c.json({ error: `Plan de estudios "${codigo}" no encontrado.` }, 404);
    }

    const p = bundle.planRow;
    const correlByMat = new Map<number, Array<{ id: number; tipo: string; requiereMateriaId: number | null; requiereMateriaNumero: number | null; requiereAnio: number | null }>>();
    for (const cr of bundle.correlRows) {
      const item = {
        id: cr.id,
        tipo: cr.tipo,
        requiereMateriaId: cr.requiere_materia_id,
        requiereMateriaNumero:
          cr.requiere_materia_id !== null
            ? (bundle.materiaIdToNumero.get(cr.requiere_materia_id) ?? null)
            : null,
        requiereAnio: cr.requiere_anio,
      };
      const arr = correlByMat.get(cr.materia_id);
      if (arr) arr.push(item);
      else correlByMat.set(cr.materia_id, [item]);
    }

    return c.json({
      id: p.id,
      codigo: p.codigo,
      nombre: p.nombre,
      nombreCorto: p.nombre_corto,
      normativa: p.normativa,
      anioInicio: p.anio_inicio,
      vigente: p.vigente === 1,
      estado: p.estado,
      totalUC: p.total_uc,
      totalHC: p.total_hc,
      totalHR: p.total_hr,
      tieneParejaPedagogica: p.tiene_pareja_pedagogica === 1,
      tieneTripleEje: p.tiene_triple_eje === 1,
      imagenPortada: p.imagen_portada,
      notaInstitucional: p.nota_institucional,
      materias: bundle.materiasRows.map((m) => ({
        id: m.id,
        numero: m.numero,
        anio: m.anio,
        regimen: m.regimen,
        campo: m.campo,
        nombre: m.nombre,
        hcSemanales: m.hc_semanales,
        hcTotales: m.hc_totales,
        cantidadDocentes: m.cantidad_docentes,
        parejaPedagogica: m.cantidad_docentes > 1,
        notaAuditoria: m.nota_auditoria,
        correlatividades: correlByMat.get(m.id) ?? [],
      })),
    });
  });

  /* ---------------------------------------------------------------- */
  /* Resumen del estudiante (multi-carrera + privacidad docente)      */
  /* ---------------------------------------------------------------- */
  app.get(
    '/api/estudiante/resumen',
    requireAnyPermission(['trayectoria:ver_propia', 'trayectoria:ver_todos']),
    async (c) => {
      const user = c.get('user')!;
      const estIdParam = c.req.query('estudianteId');

      let estudianteRow: {
        id: number;
        usuario_id: number | null;
        dni: string;
        apellido: string;
        nombre: string;
        email_contacto: string | null;
        telefono: string | null;
        fecha_nacimiento: string | null;
        ciudad_nacimiento: string | null;
        provincia_nacimiento: string | null;
        pais_nacimiento: string | null;
        condicion_ingreso: string;
        trayecto_introductorio: number;
      } | null = null;

      if (estIdParam) {
        const parsedId = Number(estIdParam);
        if (!Number.isInteger(parsedId) || parsedId <= 0) {
          return c.json({ error: 'Parámetro estudianteId inválido.' }, 400);
        }
        if (user.rol === 'ESTUDIANTE') {
          estudianteRow = await c.env.DB.prepare(
            `SELECT * FROM estudiantes WHERE id = ? AND usuario_id = ? LIMIT 1`,
          )
            .bind(parsedId, user.userId)
            .first();
          if (!estudianteRow) {
            return c.json({ error: 'No tenés permiso para consultar otro legajo estudiantil.' }, 403);
          }
        } else {
          estudianteRow = await c.env.DB.prepare(`SELECT * FROM estudiantes WHERE id = ? LIMIT 1`)
            .bind(parsedId)
            .first();
        }
      } else {
        if (user.rol === 'ESTUDIANTE') {
          estudianteRow = await c.env.DB.prepare(
            `SELECT * FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
          )
            .bind(user.userId)
            .first();
        } else {
          return c.json({ error: 'Indicá el parámetro estudianteId para consultar un legajo.' }, 400);
        }
      }

      if (!estudianteRow) {
        return c.json({ error: 'Legajo estudiantil no encontrado.' }, 404);
      }

      // Todas las inscripciones a carrera (soporte multi-carrera)
      const inscCarrRes = await c.env.DB.prepare(
        `SELECT ic.id, ic.plan_id, ic.cohorte, ic.estado, ic.fecha_inscripcion, ic.fecha_egreso,
                ic.legajo_interno, p.codigo AS plan_codigo, p.nombre AS plan_nombre,
                p.nombre_corto, p.normativa, p.total_uc, p.vigente, p.imagen_portada
         FROM inscripciones_carrera ic
         JOIN planes_estudio p ON p.id = ic.plan_id
         WHERE ic.estudiante_id = ?
         ORDER BY p.vigente DESC, ic.cohorte DESC`,
      )
        .bind(estudianteRow.id)
        .all<{
          id: number;
          plan_id: number;
          cohorte: number;
          estado: string;
          fecha_inscripcion: string | null;
          fecha_egreso: string | null;
          legajo_interno: string | null;
          plan_codigo: string;
          plan_nombre: string;
          nombre_corto: string;
          normativa: string;
          total_uc: number;
          vigente: number;
          imagen_portada: string | null;
        }>();

      const inscripcionesCarrera = inscCarrRes.results ?? [];

      // Calificaciones append-only del estudiante
      const calRes = await c.env.DB.prepare(
        `SELECT c.*, m.numero AS materia_numero, m.nombre AS materia_nombre
         FROM calificaciones c
         JOIN materias m ON m.id = c.materia_id
         WHERE c.estudiante_id = ?
         ORDER BY COALESCE(c.fecha, '') ASC, c.id ASC`,
      )
        .bind(estudianteRow.id)
        .all<DbCalificacionJoinRow>();

      const allCalRows = calRes.results ?? [];

      // Inscripciones actuales a cursada y a final
      const [inscCursRes, inscFinRes, ventanasRes, docsRes] = await Promise.all([
        c.env.DB.prepare(
          `SELECT id, catedra_id, materia_id, ciclo_lectivo, estado, es_excepcion, motivo_excepcion
           FROM inscripciones_cursada
           WHERE estudiante_id = ? AND estado != 'BAJA'`,
        )
          .bind(estudianteRow.id)
          .all<{
            id: number;
            catedra_id: number;
            materia_id: number;
            ciclo_lectivo: number;
            estado: string;
            es_excepcion: number;
            motivo_excepcion: string | null;
          }>(),
        c.env.DB.prepare(
          `SELECT id, mesa_final_id, materia_id, condicion_mesa, estado, es_excepcion, motivo_excepcion
           FROM inscripciones_final
           WHERE estudiante_id = ? AND estado != 'BAJA'`,
        )
          .bind(estudianteRow.id)
          .all<{
            id: number;
            mesa_final_id: number;
            materia_id: number;
            condicion_mesa: string;
            estado: string;
            es_excepcion: number;
            motivo_excepcion: string | null;
          }>(),
        c.env.DB.prepare(
          `SELECT id, nombre, tipo, plan_id, fecha_inicio, fecha_fin, activa, descripcion
           FROM ventanas_inscripcion
           WHERE activa = 1
           ORDER BY fecha_inicio DESC`,
        ).all<{
          id: number;
          nombre: string;
          tipo: string;
          plan_id: number | null;
          fecha_inicio: string;
          fecha_fin: string;
          activa: number;
          descripcion: string | null;
        }>(),
        c.env.DB.prepare(
          `SELECT id, estudiante_id, tipo, nombre_archivo, mime_type, tamano_bytes,
                  storage_mode, estado_validacion, observacion_secretaria, revisado_at, created_at
           FROM documentos_estudiante
           WHERE estudiante_id = ?
           ORDER BY created_at DESC, id DESC`,
        )
          .bind(estudianteRow.id)
          .all(),
      ]);

      const inscCursByCatedra = new Map((inscCursRes.results ?? []).map((r) => [r.catedra_id, r]));
      const inscFinByMesa = new Map((inscFinRes.results ?? []).map((r) => [r.mesa_final_id, r]));
      const hoy = todayIsoDate();
      const ventanasAbiertas = (ventanasRes.results ?? []).filter(
        (v) => v.fecha_inicio <= hoy && v.fecha_fin >= hoy,
      );

      // Evaluar cada carrera inscrita
      const carreras = [];
      for (const ic of inscripcionesCarrera) {
        const bundle = await loadPlanBundleByIdOrCodigo(c.env.DB, { id: ic.plan_id });
        if (!bundle) continue;

        const calRowsPlan = allCalRows.filter((row) => row.plan_id === ic.plan_id);
        const domainCals = calRowsPlan.map(dbCalToDomain);
        const planEvaluado = evaluarPlanCompleto(bundle.domainPlan, domainCals);
        const promedio = calcularPromedio(domainCals, { incluirEquivalencias: false });
        const promedioConEquivalencias = calcularPromedio(domainCals, {
          incluirEquivalencias: true,
        });

        // Cátedras activas del plan con docentes estrictamente filtrados por privacidad
        const catRes = await c.env.DB.prepare(
          `SELECT cat.id, cat.materia_id, cat.ciclo_lectivo, cat.cuatrimestre, cat.comision,
                  cat.horario, cat.aula, cat.classroom_code, m.numero AS materia_numero
           FROM catedras cat
           JOIN materias m ON m.id = cat.materia_id
           WHERE cat.plan_id = ? AND cat.activa = 1
           ORDER BY cat.ciclo_lectivo DESC, m.numero ASC`,
        )
          .bind(ic.plan_id)
          .all<{
            id: number;
            materia_id: number;
            ciclo_lectivo: number;
            cuatrimestre: string;
            comision: string;
            horario: string | null;
            aula: string | null;
            classroom_code: string | null;
            materia_numero: number;
          }>();

        const catedrasRows = catRes.results ?? [];
        const docMap = new Map<number, DbDocenteCatedraRow[]>();
        if (catedrasRows.length > 0) {
          const catIds = catedrasRows.map((x) => x.id);
          const placeholders = catIds.map(() => '?').join(',');
          const docRes = await c.env.DB.prepare(
            `SELECT cd.catedra_id, cd.docente_perfil_id, cd.rol_en_catedra,
                    dp.apellido, dp.nombre, dp.titulo_habilitante,
                    dp.email_contacto, dp.telefono, dp.classroom_code, dp.horario_consulta,
                    dp.mostrar_email, dp.mostrar_telefono, dp.mostrar_classroom, dp.mostrar_horario
             FROM catedra_docentes cd
             JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
             WHERE cd.catedra_id IN (${placeholders})
             ORDER BY CASE cd.rol_en_catedra
               WHEN 'TITULAR' THEN 1
               WHEN 'PAREJA_PEDAGOGICA' THEN 2
               ELSE 3
             END, dp.apellido ASC`,
          )
            .bind(...catIds)
            .all<DbDocenteCatedraRow>();

          for (const d of docRes.results ?? []) {
            const arr = docMap.get(d.catedra_id);
            if (arr) arr.push(d);
            else docMap.set(d.catedra_id, [d]);
          }
        }

        const catedraByMateriaNum = new Map<
          number,
          {
            id: number;
            cicloLectivo: number;
            cuatrimestre: string;
            comision: string;
            horario: string | null;
            aula: string | null;
            inscripto: boolean;
            inscripcionCursadaId: number | null;
            parejaPedagogica: boolean;
            docentes: ReturnType<typeof sanitizeDocenteForRole>[];
          }
        >();

        for (const cat of catedrasRows) {
          if (catedraByMateriaNum.has(cat.materia_numero)) continue;
          const rawDocs = docMap.get(cat.id) ?? [];
          const docentesFiltrados = rawDocs.map((d) =>
            sanitizeDocenteForRole(d, user.rol, cat.classroom_code),
          );
          const inscRow = inscCursByCatedra.get(cat.id);
          catedraByMateriaNum.set(cat.materia_numero, {
            id: cat.id,
            cicloLectivo: cat.ciclo_lectivo,
            cuatrimestre: cat.cuatrimestre,
            comision: cat.comision,
            horario: cat.horario,
            aula: cat.aula,
            inscripto: Boolean(inscRow),
            inscripcionCursadaId: inscRow?.id ?? null,
            parejaPedagogica: rawDocs.length > 1,
            docentes: docentesFiltrados,
          });
        }

        // Mesas de final disponibles del plan (incluyendo tribunal y plazos separados de inscripción / baja)
        const mesasRes = await c.env.DB.prepare(
          `SELECT mf.id, mf.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre,
                  mf.ciclo_lectivo, mf.llamado, mf.fecha, mf.hora, mf.aula, mf.estado,
                  COALESCE(mf.dias_limite_inscripcion, p.dias_limite_inscripcion_final, 2) AS dias_limite_inscripcion,
                  COALESCE(mf.dias_limite_baja, p.dias_limite_baja_final, 1) AS dias_limite_baja,
                  (dp0.apellido || ', ' || dp0.nombre) AS presidente_nombre,
                  (dp1.apellido || ', ' || dp1.nombre) AS vocal1_nombre,
                  (dp2.apellido || ', ' || dp2.nombre) AS vocal2_nombre
           FROM mesas_final mf
           JOIN planes_estudio p ON p.id = mf.plan_id
           JOIN materias m ON m.id = mf.materia_id
           LEFT JOIN docentes_perfil dp0 ON dp0.id = mf.presidente_id
           LEFT JOIN docentes_perfil dp1 ON dp1.id = mf.vocal1_id
           LEFT JOIN docentes_perfil dp2 ON dp2.id = mf.vocal2_id
           WHERE mf.plan_id = ? AND mf.estado = 'ABIERTA'
           ORDER BY mf.fecha ASC, m.numero ASC`,
        )
          .bind(ic.plan_id)
          .all<{
            id: number;
            materia_id: number;
            materia_numero: number;
            materia_nombre: string;
            ciclo_lectivo: number;
            llamado: string;
            fecha: string;
            hora: string | null;
            aula: string | null;
            estado: string;
            dias_limite_inscripcion: number;
            dias_limite_baja: number;
            presidente_nombre: string | null;
            vocal1_nombre: string | null;
            vocal2_nombre: string | null;
          }>();

        const shiftDays = (ymd: string, minusDays: number): string => {
          const p = ymd.split('-').map((x) => Number.parseInt(x, 10));
          if (p.length !== 3 || p.some((x) => Number.isNaN(x))) return ymd;
          const dt = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
          dt.setUTCDate(dt.getUTCDate() - Math.max(0, minusDays));
          return dt.toISOString().slice(0, 10);
        };

        const matEvalByNum = new Map(planEvaluado.materias.map((m) => [m.numero, m]));
        const mesasDisponibles = (mesasRes.results ?? []).map((mf) => {
          const ev = matEvalByNum.get(mf.materia_numero);
          const inscFin = inscFinByMesa.get(mf.id);
          const diasInsc = Number(mf.dias_limite_inscripcion ?? 2);
          const diasBaja = Number(mf.dias_limite_baja ?? 1);
          const fechaLimiteInscripcion = shiftDays(mf.fecha, diasInsc);
          const fechaLimiteBaja = shiftDays(mf.fecha, diasBaja);
          return {
            id: mf.id,
            materiaId: mf.materia_id,
            materiaNumero: mf.materia_numero,
            materiaNombre: mf.materia_nombre,
            cicloLectivo: mf.ciclo_lectivo,
            llamado: mf.llamado,
            fecha: mf.fecha,
            hora: mf.hora,
            aula: mf.aula,
            estado: mf.estado,
            presidenteNombre: mf.presidente_nombre ?? null,
            vocal1Nombre: mf.vocal1_nombre ?? null,
            vocal2Nombre: mf.vocal2_nombre ?? null,
            diasLimiteInscripcion: diasInsc,
            diasLimiteBaja: diasBaja,
            fechaLimiteInscripcion,
            fechaLimiteBaja,
            inscripcionAbiertaPorPlazo: hoy <= fechaLimiteInscripcion,
            bajaAbiertaPorPlazo: hoy <= fechaLimiteBaja,
            inscripto: Boolean(inscFin),
            inscripcionFinalId: inscFin?.id ?? null,
            condicionMesa: inscFin?.condicion_mesa ?? null,
            habilitadaFinal: ev ? ev.final.habilitada : false,
            faltantesFinal: ev ? ev.final.faltantes : [],
          };
        });

        // Historial por materia (append-only)
        const historialPorMateria = new Map<number, DbCalificacionJoinRow[]>();
        for (const r of calRowsPlan) {
          const arr = historialPorMateria.get(r.materia_numero);
          if (arr) arr.push(r);
          else historialPorMateria.set(r.materia_numero, [r]);
        }

        const materiasConDetalle = planEvaluado.materias.map((m) => {
          const matRow = bundle.materiasRows.find((r) => r.numero === m.numero);
          const catedra = catedraByMateriaNum.get(m.numero) ?? null;
          const hist = (historialPorMateria.get(m.numero) ?? []).map((h) => ({
            id: h.id,
            instancia: h.instancia,
            condicion: h.condicion,
            nota: h.nota,
            ausente: h.ausente === 1,
            fecha: h.fecha,
            libroFolio: h.libro_folio,
            resolucionEquivalencia: h.resolucion_equivalencia,
            observaciones: h.observaciones,
            origen: h.origen,
            createdAt: h.created_at,
          }));
          return {
            ...m,
            materiaId: matRow?.id ?? null,
            campo: matRow?.campo ?? null,
            hcTotales: matRow?.hc_totales ?? null,
            parejaPedagogica: (matRow?.cantidad_docentes ?? 1) > 1,
            catedra,
            docentes: catedra?.docentes ?? [],
            historial: hist,
          };
        });

        carreras.push({
          inscripcionCarreraId: ic.id,
          planId: ic.plan_id,
          planCodigo: ic.plan_codigo,
          planNombre: ic.plan_nombre,
          nombreCorto: ic.nombre_corto,
          normativa: ic.normativa,
          vigente: ic.vigente === 1,
          imagenPortada: ic.imagen_portada,
          cohorte: ic.cohorte,
          estado: ic.estado,
          fechaInscripcion: ic.fecha_inscripcion,
          fechaEgreso: ic.fecha_egreso,
          legajoInterno: ic.legajo_interno,
          resumen: planEvaluado.resumen,
          promedio,
          promedioIncluyendoEquivalencias: promedioConEquivalencias,
          materias: materiasConDetalle,
          mesasDisponibles,
        });
      }

      return c.json({
        estudiante: {
          id: estudianteRow.id,
          dni: estudianteRow.dni,
          apellido: estudianteRow.apellido,
          nombre: estudianteRow.nombre,
          nombreCompleto: `${estudianteRow.apellido}, ${estudianteRow.nombre}`,
          emailContacto: estudianteRow.email_contacto,
          telefono: estudianteRow.telefono,
          fechaNacimiento: estudianteRow.fecha_nacimiento,
          ciudadNacimiento: estudianteRow.ciudad_nacimiento,
          provinciaNacimiento: estudianteRow.provincia_nacimiento,
          paisNacimiento: estudianteRow.pais_nacimiento,
          condicionIngreso: estudianteRow.condicion_ingreso,
          trayectoIntroductorio: estudianteRow.trayecto_introductorio === 1,
        },
        inscripcionesCarrera: carreras,
        ventanasAbiertas: ventanasAbiertas.map((v) => ({
          id: v.id,
          nombre: v.nombre,
          tipo: v.tipo,
          planId: v.plan_id,
          fechaInicio: v.fecha_inicio,
          fechaFin: v.fecha_fin,
          descripcion: v.descripcion,
        })),
        documentos: docsRes.results ?? [],
      });
    },
  );

  /* ---------------------------------------------------------------- */
  /* Inscripciones a Cursada y Mesa de Final (correlatividades + exc.)*/
  /* ---------------------------------------------------------------- */
  app.post(
    '/api/inscripciones/cursada',
    requireRoles(['ESTUDIANTE', 'SECRETARIA', 'ADMIN']),
    async (c) => {
      const user = c.get('user')!;
      const body = await c.req.json().catch(() => null);
      const parsed = inscripcionCursadaSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de inscripción inválidos.', detalles: parsed.error.flatten() }, 400);
      }

      const data = parsed.data;
      const isStaff = user.rol === 'SECRETARIA' || user.rol === 'ADMIN';

      if (data.esExcepcion && !isStaff) {
        return c.json(
          { error: 'Solo Secretaría o Admin pueden registrar inscripciones por excepción.' },
          403,
        );
      }
      if (data.esExcepcion && (!data.motivoExcepcion || data.motivoExcepcion.trim().length < 3)) {
        return c.json(
          { error: 'Toda inscripción por excepción exige un motivoExcepcion obligatorio.' },
          400,
        );
      }

      const catedra = await c.env.DB.prepare(
        `SELECT cat.id, cat.plan_id, cat.materia_id, cat.ciclo_lectivo, cat.activa,
                m.numero AS materia_numero, m.nombre AS materia_nombre
         FROM catedras cat
         JOIN materias m ON m.id = cat.materia_id
         WHERE cat.id = ? LIMIT 1`,
      )
        .bind(data.catedraId)
        .first<{
          id: number;
          plan_id: number;
          materia_id: number;
          ciclo_lectivo: number;
          activa: number;
          materia_numero: number;
          materia_nombre: string;
        }>();

      if (!catedra || !catedra.activa) {
        return c.json({ error: 'Cátedra no encontrada o inactiva.' }, 404);
      }

      // Resolver estudiante
      let estudianteId = data.estudianteId;
      if (user.rol === 'ESTUDIANTE') {
        const own = await c.env.DB.prepare(
          `SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
        )
          .bind(user.userId)
          .first<{ id: number }>();
        if (!own) return c.json({ error: 'Tu usuario no tiene un legajo estudiantil vinculado.' }, 404);
        if (estudianteId && estudianteId !== own.id) {
          return c.json({ error: 'No podés inscribir a otro estudiante.' }, 403);
        }
        estudianteId = own.id;
      } else if (!estudianteId) {
        return c.json({ error: 'Debés indicar estudianteId.' }, 400);
      }

      const inscCarrera = await c.env.DB.prepare(
        `SELECT id FROM inscripciones_carrera WHERE estudiante_id = ? AND plan_id = ? LIMIT 1`,
      )
        .bind(estudianteId, catedra.plan_id)
        .first<{ id: number }>();

      if (!inscCarrera) {
        return c.json({ error: 'El estudiante no está inscripto en el plan de esa cátedra.' }, 400);
      }

      // Validar ventana abierta (salvo excepción autorizada por Secretaría/Admin)
      if (!data.esExcepcion) {
        const ventanaOk = await isWindowOpen(c.env.DB, 'CURSADA', catedra.plan_id, todayIsoDate());
        if (!ventanaOk) {
          return c.json(
            { error: 'No hay una ventana de inscripción a cursada abierta para este plan.' },
            409,
          );
        }
      }

      // Validar correlatividades en servidor
      const bundle = await loadPlanBundleByIdOrCodigo(c.env.DB, { id: catedra.plan_id });
      if (!bundle) return c.json({ error: 'Plan no encontrado.' }, 404);

      const calRes = await c.env.DB.prepare(
        `SELECT c.*, m.numero AS materia_numero, m.nombre AS materia_nombre
         FROM calificaciones c
         JOIN materias m ON m.id = c.materia_id
         WHERE c.estudiante_id = ? AND c.plan_id = ?`,
      )
        .bind(estudianteId, catedra.plan_id)
        .all<DbCalificacionJoinRow>();

      const evalResult = evaluarCorrelatividades(
        bundle.domainPlan,
        (calRes.results ?? []).map(dbCalToDomain),
        catedra.materia_numero,
        'CURSAR',
      );

      if (!evalResult.habilitada && !data.esExcepcion) {
        return c.json(
          {
            error: `Correlatividades no cumplidas para cursar ${catedra.materia_nombre}.`,
            faltantes: evalResult.faltantes,
          },
          409,
        );
      }

      // Evitar duplicado
      const existente = await c.env.DB.prepare(
        `SELECT id, estado FROM inscripciones_cursada WHERE estudiante_id = ? AND catedra_id = ? LIMIT 1`,
      )
        .bind(estudianteId, catedra.id)
        .first<{ id: number; estado: string }>();

      if (existente && existente.estado !== 'BAJA') {
        return c.json({ error: 'Ya existe una inscripción activa a esta cátedra.' }, 409);
      }

      let id: number;
      if (existente && existente.estado === 'BAJA') {
        await c.env.DB.prepare(
          `UPDATE inscripciones_cursada
           SET estado = 'INSCRIPTO', es_excepcion = ?, motivo_excepcion = ?, autorizada_por = ?
           WHERE id = ?`,
        )
          .bind(
            data.esExcepcion ? 1 : 0,
            data.esExcepcion ? (data.motivoExcepcion ?? null) : null,
            data.esExcepcion ? user.userId : null,
            existente.id,
          )
          .run();
        id = existente.id;
      } else {
        const res = await c.env.DB.prepare(
          `INSERT INTO inscripciones_cursada
           (estudiante_id, inscripcion_carrera_id, catedra_id, materia_id, ciclo_lectivo, estado, es_excepcion, motivo_excepcion, autorizada_por)
           VALUES (?, ?, ?, ?, ?, 'INSCRIPTO', ?, ?, ?)`,
        )
          .bind(
            estudianteId,
            inscCarrera.id,
            catedra.id,
            catedra.materia_id,
            catedra.ciclo_lectivo,
            data.esExcepcion ? 1 : 0,
            data.esExcepcion ? (data.motivoExcepcion ?? null) : null,
            data.esExcepcion ? user.userId : null,
          )
          .run();
        id = Number(res.meta.last_row_id);
      }

      await writeAudit(c, {
        accion: data.esExcepcion ? 'EXCEPCION_INSCRIPCION_CURSADA' : 'INSCRIPCION_CURSADA',
        entidad: 'inscripciones_cursada',
        entidadId: id,
        detalle: {
          estudianteId,
          catedraId: catedra.id,
          materiaNumero: catedra.materia_numero,
          esExcepcion: data.esExcepcion,
          motivoExcepcion: data.motivoExcepcion ?? null,
          faltantesOmitidos: data.esExcepcion ? evalResult.faltantes : [],
        },
      });

      // Actualizar automáticamente el Google Calendar del alumno en su celular
      try {
        const estUser = await c.env.DB.prepare(`SELECT usuario_id FROM estudiantes WHERE id = ? LIMIT 1`)
          .bind(estudianteId)
          .first<{ usuario_id: number | null }>();
        if (estUser?.usuario_id) {
          await syncUserGoogleCalendar(c.env, estUser.usuario_id);
        }
      } catch {
        // No bloquear inscripción si el alumno no conectó Google Calendar
      }

      return c.json(
        {
          ok: true,
          id,
          catedraId: catedra.id,
          materiaNombre: catedra.materia_nombre,
          esExcepcion: data.esExcepcion,
          motivoExcepcion: data.motivoExcepcion ?? null,
        },
        201,
      );
    },
  );

  app.post(
    '/api/inscripciones/final',
    requireRoles(['ESTUDIANTE', 'SECRETARIA', 'ADMIN']),
    async (c) => {
      const user = c.get('user')!;
      const body = await c.req.json().catch(() => null);
      const parsed = inscripcionFinalSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de inscripción a final inválidos.', detalles: parsed.error.flatten() }, 400);
      }

      const data = parsed.data;
      const isStaff = user.rol === 'SECRETARIA' || user.rol === 'ADMIN';

      if (data.esExcepcion && !isStaff) {
        return c.json(
          { error: 'Solo Secretaría o Admin pueden autorizar excepciones en mesas de final.' },
          403,
        );
      }
      if (data.esExcepcion && (!data.motivoExcepcion || data.motivoExcepcion.trim().length < 3)) {
        return c.json(
          { error: 'Toda inscripción por excepción exige un motivoExcepcion obligatorio.' },
          400,
        );
      }

      const mesa = await c.env.DB.prepare(
        `SELECT mf.id, mf.plan_id, mf.materia_id, mf.estado, mf.llamado, mf.fecha,
                m.numero AS materia_numero, m.nombre AS materia_nombre
         FROM mesas_final mf
         JOIN materias m ON m.id = mf.materia_id
         WHERE mf.id = ? LIMIT 1`,
      )
        .bind(data.mesaFinalId)
        .first<{
          id: number;
          plan_id: number;
          materia_id: number;
          estado: string;
          llamado: string;
          fecha: string;
          materia_numero: number;
          materia_nombre: string;
        }>();

      if (!mesa || mesa.estado !== 'ABIERTA') {
        return c.json({ error: 'Mesa de final no encontrada o no está abierta.' }, 404);
      }

      let estudianteId = data.estudianteId;
      if (user.rol === 'ESTUDIANTE') {
        const own = await c.env.DB.prepare(
          `SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
        )
          .bind(user.userId)
          .first<{ id: number }>();
        if (!own) return c.json({ error: 'Tu usuario no tiene un legajo estudiantil vinculado.' }, 404);
        if (estudianteId && estudianteId !== own.id) {
          return c.json({ error: 'No podés inscribir a otro estudiante.' }, 403);
        }
        estudianteId = own.id;
      } else if (!estudianteId) {
        return c.json({ error: 'Debés indicar estudianteId.' }, 400);
      }

      const inscCarrera = await c.env.DB.prepare(
        `SELECT id FROM inscripciones_carrera WHERE estudiante_id = ? AND plan_id = ? LIMIT 1`,
      )
        .bind(estudianteId, mesa.plan_id)
        .first<{ id: number }>();

      if (!inscCarrera) {
        return c.json({ error: 'El estudiante no está inscripto en el plan de esa mesa.' }, 400);
      }

      if (!data.esExcepcion) {
        const hoy = todayIsoDate();
        const ventanaOk = await isWindowOpen(c.env.DB, 'FINAL', mesa.plan_id, hoy);
        if (!ventanaOk) {
          return c.json(
            { error: 'No hay una ventana de inscripción a mesas de final abierta para este plan.' },
            409,
          );
        }
        // Verificar plazo límite de inscripción previo a la fecha de la mesa (días antes)
        const plazosRow = await c.env.DB.prepare(
          `SELECT COALESCE(mf.dias_limite_inscripcion, p.dias_limite_inscripcion_final, 2) AS dias_insc
           FROM mesas_final mf
           JOIN planes_estudio p ON p.id = mf.plan_id
           WHERE mf.id = ? LIMIT 1`,
        )
          .bind(mesa.id)
          .first<{ dias_insc: number }>()
          .catch(() => ({ dias_insc: 2 }));
        const diasInsc = Number(plazosRow?.dias_insc ?? 2);
        const fParts = mesa.fecha.split('-').map((x) => Number.parseInt(x, 10));
        if (fParts.length === 3 && !fParts.some((x) => Number.isNaN(x))) {
          const limDt = new Date(Date.UTC(fParts[0], fParts[1] - 1, fParts[2]));
          limDt.setUTCDate(limDt.getUTCDate() - Math.max(0, diasInsc));
          const limiteInsc = limDt.toISOString().slice(0, 10);
          if (hoy > limiteInsc) {
            return c.json(
              {
                error: `El plazo para inscribirse a esta mesa venció el ${limiteInsc} (${diasInsc} día(s) antes de la fecha del final).`,
              },
              409,
            );
          }
        }
      }

      const bundle = await loadPlanBundleByIdOrCodigo(c.env.DB, { id: mesa.plan_id });
      if (!bundle) return c.json({ error: 'Plan no encontrado.' }, 404);

      const calRes = await c.env.DB.prepare(
        `SELECT c.*, m.numero AS materia_numero, m.nombre AS materia_nombre
         FROM calificaciones c
         JOIN materias m ON m.id = c.materia_id
         WHERE c.estudiante_id = ? AND c.plan_id = ?`,
      )
        .bind(estudianteId, mesa.plan_id)
        .all<DbCalificacionJoinRow>();

      const evalResult = evaluarCorrelatividades(
        bundle.domainPlan,
        (calRes.results ?? []).map(dbCalToDomain),
        mesa.materia_numero,
        'FINAL',
      );

      if (!evalResult.habilitada && !data.esExcepcion) {
        return c.json(
          {
            error: `Correlatividades no cumplidas para rendir final de ${mesa.materia_nombre}.`,
            faltantes: evalResult.faltantes,
          },
          409,
        );
      }

      const existente = await c.env.DB.prepare(
        `SELECT id, estado FROM inscripciones_final WHERE estudiante_id = ? AND mesa_final_id = ? LIMIT 1`,
      )
        .bind(estudianteId, mesa.id)
        .first<{ id: number; estado: string }>();

      if (existente && existente.estado !== 'BAJA') {
        return c.json({ error: 'Ya existe una inscripción activa en esta mesa de final.' }, 409);
      }

      let id: number;
      if (existente && existente.estado === 'BAJA') {
        await c.env.DB.prepare(
          `UPDATE inscripciones_final
           SET estado = 'INSCRIPTO', condicion_mesa = ?, es_excepcion = ?, motivo_excepcion = ?, autorizada_por = ?
           WHERE id = ?`,
        )
          .bind(
            data.condicionMesa,
            data.esExcepcion ? 1 : 0,
            data.esExcepcion ? (data.motivoExcepcion ?? null) : null,
            data.esExcepcion ? user.userId : null,
            existente.id,
          )
          .run();
        id = existente.id;
      } else {
        const res = await c.env.DB.prepare(
          `INSERT INTO inscripciones_final
           (estudiante_id, inscripcion_carrera_id, mesa_final_id, materia_id, condicion_mesa, estado, es_excepcion, motivo_excepcion, autorizada_por)
           VALUES (?, ?, ?, ?, ?, 'INSCRIPTO', ?, ?, ?)`,
        )
          .bind(
            estudianteId,
            inscCarrera.id,
            mesa.id,
            mesa.materia_id,
            data.condicionMesa,
            data.esExcepcion ? 1 : 0,
            data.esExcepcion ? (data.motivoExcepcion ?? null) : null,
            data.esExcepcion ? user.userId : null,
          )
          .run();
        id = Number(res.meta.last_row_id);
      }

      await writeAudit(c, {
        accion: data.esExcepcion ? 'EXCEPCION_INSCRIPCION_FINAL' : 'INSCRIPCION_FINAL',
        entidad: 'inscripciones_final',
        entidadId: id,
        detalle: {
          estudianteId,
          mesaFinalId: mesa.id,
          materiaNumero: mesa.materia_numero,
          condicionMesa: data.condicionMesa,
          esExcepcion: data.esExcepcion,
          motivoExcepcion: data.motivoExcepcion ?? null,
          faltantesOmitidos: data.esExcepcion ? evalResult.faltantes : [],
        },
      });

      // Actualizar automáticamente el Google Calendar del alumno con la nueva mesa de final
      try {
        const estUser = await c.env.DB.prepare(`SELECT usuario_id FROM estudiantes WHERE id = ? LIMIT 1`)
          .bind(estudianteId)
          .first<{ usuario_id: number | null }>();
        if (estUser?.usuario_id) {
          await syncUserGoogleCalendar(c.env, estUser.usuario_id);
        }
      } catch {
        // ignore
      }

      return c.json(
        {
          ok: true,
          id,
          mesaFinalId: mesa.id,
          materiaNombre: mesa.materia_nombre,
          esExcepcion: data.esExcepcion,
        },
        201,
      );
    },
  );

  // Baja de inscripción a mesa de final (respetando dias_limite_baja para estudiantes)
  app.delete(
    '/api/inscripciones/final/:id',
    requireAnyPermission(['finales:inscribir', 'mesas:gestionar']),
    async (c) => {
      const user = c.get('user')!;
      const inscId = Number.parseInt(c.req.param('id'), 10);
      if (!Number.isInteger(inscId) || inscId <= 0) {
        return c.json({ error: 'ID de inscripción inválido.' }, 400);
      }

      const row = await c.env.DB.prepare(
        `SELECT inf.id, inf.estudiante_id, inf.mesa_final_id, inf.estado,
                mf.fecha, mf.estado AS mesa_estado,
                COALESCE(mf.dias_limite_baja, p.dias_limite_baja_final, 1) AS dias_baja,
                e.usuario_id AS estudiante_usuario_id
         FROM inscripciones_final inf
         JOIN mesas_final mf ON mf.id = inf.mesa_final_id
         JOIN planes_estudio p ON p.id = mf.plan_id
         JOIN estudiantes e ON e.id = inf.estudiante_id
         WHERE inf.id = ? LIMIT 1`,
      )
        .bind(inscId)
        .first<{
          id: number;
          estudiante_id: number;
          mesa_final_id: number;
          estado: string;
          fecha: string;
          mesa_estado: string;
          dias_baja: number;
          estudiante_usuario_id: number | null;
        }>();
      if (!row || row.estado === 'BAJA') {
        return c.json({ error: 'Inscripción a mesa de final no encontrada.' }, 404);
      }

      if (user.rol === 'ESTUDIANTE') {
        if (row.estudiante_usuario_id !== user.userId) {
          return c.json({ error: 'No podés dar de baja la inscripción de otro estudiante.' }, 403);
        }
        if (row.mesa_estado !== 'ABIERTA') {
          return c.json({ error: 'La mesa ya está cerrada o suspendida.' }, 409);
        }
        const hoy = todayIsoDate();
        const fParts = row.fecha.split('-').map((x) => Number.parseInt(x, 10));
        if (fParts.length === 3 && !fParts.some((x) => Number.isNaN(x))) {
          const limDt = new Date(Date.UTC(fParts[0], fParts[1] - 1, fParts[2]));
          limDt.setUTCDate(limDt.getUTCDate() - Math.max(0, Number(row.dias_baja ?? 1)));
          const limiteBaja = limDt.toISOString().slice(0, 10);
          if (hoy > limiteBaja) {
            return c.json(
              {
                error: `El plazo para darse de baja venció el ${limiteBaja} (${row.dias_baja} día(s) antes de la fecha del final).`,
              },
              409,
            );
          }
        }
      }

      await c.env.DB.prepare(`UPDATE inscripciones_final SET estado = 'BAJA' WHERE id = ?`)
        .bind(inscId)
        .run();
      await writeAudit(c, {
        accion: 'BAJA_INSCRIPCION_FINAL',
        entidad: 'inscripciones_final',
        entidadId: inscId,
        detalle: { estudianteId: row.estudiante_id, mesaFinalId: row.mesa_final_id },
      });
      if (row.estudiante_usuario_id) {
        await syncUserGoogleCalendar(c.env, row.estudiante_usuario_id).catch(() => {});
      }
      return c.json({ ok: true, id: inscId });
    },
  );

  // Baja de inscripción a cursada
  app.delete(
    '/api/inscripciones/cursada/:id',
    requireAnyPermission(['cursadas:inscribir', 'estudiantes:gestionar']),
    async (c) => {
      const user = c.get('user')!;
      const inscId = Number.parseInt(c.req.param('id'), 10);
      if (!Number.isInteger(inscId) || inscId <= 0) {
        return c.json({ error: 'ID de inscripción inválido.' }, 400);
      }

      const row = await c.env.DB.prepare(
        `SELECT ic.id, ic.estudiante_id, ic.catedra_id, ic.estado,
                e.usuario_id AS estudiante_usuario_id
         FROM inscripciones_cursada ic
         JOIN estudiantes e ON e.id = ic.estudiante_id
         WHERE ic.id = ? LIMIT 1`,
      )
        .bind(inscId)
        .first<{
          id: number;
          estudiante_id: number;
          catedra_id: number;
          estado: string;
          estudiante_usuario_id: number | null;
        }>();
      if (!row || row.estado === 'BAJA') {
        return c.json({ error: 'Inscripción a cursada no encontrada.' }, 404);
      }

      if (user.rol === 'ESTUDIANTE' && row.estudiante_usuario_id !== user.userId) {
        return c.json({ error: 'No podés dar de baja la inscripción de otro estudiante.' }, 403);
      }

      await c.env.DB.prepare(`UPDATE inscripciones_cursada SET estado = 'BAJA' WHERE id = ?`)
        .bind(inscId)
        .run();
      await writeAudit(c, {
        accion: 'BAJA_INSCRIPCION_CURSADA',
        entidad: 'inscripciones_cursada',
        entidadId: inscId,
        detalle: { estudianteId: row.estudiante_id, catedraId: row.catedra_id },
      });
      if (row.estudiante_usuario_id) {
        await syncUserGoogleCalendar(c.env, row.estudiante_usuario_id).catch(() => {});
      }
      return c.json({ ok: true, id: inscId });
    },
  );

  /* ---------------------------------------------------------------- */
  /* Portal Docente (cátedras, pareja pedagógica, privacidad, notas)  */
  /* ---------------------------------------------------------------- */
  app.get(
    '/api/docente/catedras',
    requireRoles(['DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
    async (c) => {
      await ensureCursadaParcialesSchema(c.env.DB);
      const user = c.get('user')!;
      let docentePerfil: {
        id: number;
        dni: string | null;
        apellido: string;
        nombre: string;
        titulo_habilitante: string | null;
        email_contacto: string | null;
        telefono: string | null;
        classroom_code: string | null;
        horario_consulta: string | null;
        mostrar_email: number;
        mostrar_telefono: number;
        mostrar_classroom: number;
        mostrar_horario: number;
      } | null = null;

      let catedrasRows: Array<{
        id: number;
        plan_id: number;
        plan_codigo: string;
        plan_nombre: string;
        materia_id: number;
        materia_numero: number;
        materia_nombre: string;
        anio: number;
        regimen: string;
        cantidad_docentes_plan: number;
        ciclo_lectivo: number;
        cuatrimestre: string;
        comision: string;
        horario: string | null;
        aula: string | null;
        classroom_code: string | null;
        libro_cursada: string | null;
        folio_cursada: string | null;
        fecha_cierre_cursada: string | null;
        activa: number;
      }> = [];

      if (user.rol === 'DOCENTE') {
        docentePerfil = await c.env.DB.prepare(
          `SELECT * FROM docentes_perfil WHERE usuario_id = ? LIMIT 1`,
        )
          .bind(user.userId)
          .first();

        if (!docentePerfil) {
          return c.json({ docente: null, catedras: [] });
        }

        const res = await c.env.DB.prepare(
          `SELECT cat.id, cat.plan_id, p.codigo AS plan_codigo, p.nombre AS plan_nombre,
                  cat.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre,
                  m.anio, m.regimen, m.cantidad_docentes AS cantidad_docentes_plan,
                  cat.ciclo_lectivo, cat.cuatrimestre, cat.comision, cat.horario, cat.aula,
                  cat.classroom_code, cat.libro_cursada, cat.folio_cursada, cat.fecha_cierre_cursada, cat.activa
           FROM catedra_docentes cd
           JOIN catedras cat ON cat.id = cd.catedra_id
           JOIN planes_estudio p ON p.id = cat.plan_id
           JOIN materias m ON m.id = cat.materia_id
           WHERE cd.docente_perfil_id = ?
           ORDER BY cat.ciclo_lectivo DESC, p.nombre ASC, m.numero ASC`,
        )
          .bind(docentePerfil.id)
          .all();
        catedrasRows = (res.results ?? []) as typeof catedrasRows;
      } else {
        const res = await c.env.DB.prepare(
          `SELECT cat.id, cat.plan_id, p.codigo AS plan_codigo, p.nombre AS plan_nombre,
                  cat.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre,
                  m.anio, m.regimen, m.cantidad_docentes AS cantidad_docentes_plan,
                  cat.ciclo_lectivo, cat.cuatrimestre, cat.comision, cat.horario, cat.aula,
                  cat.classroom_code, cat.libro_cursada, cat.folio_cursada, cat.fecha_cierre_cursada, cat.activa
           FROM catedras cat
           JOIN planes_estudio p ON p.id = cat.plan_id
           JOIN materias m ON m.id = cat.materia_id
           ORDER BY cat.ciclo_lectivo DESC, p.nombre ASC, m.numero ASC`,
        ).all();
        catedrasRows = (res.results ?? []) as typeof catedrasRows;
      }

      const docsByCat = new Map<number, DbDocenteCatedraRow[]>();
      if (catedrasRows.length > 0) {
        const ids = catedrasRows.map((x) => x.id);
        const placeholders = ids.map(() => '?').join(',');
        const dRes = await c.env.DB.prepare(
          `SELECT cd.catedra_id, cd.docente_perfil_id, cd.rol_en_catedra,
                  dp.apellido, dp.nombre, dp.titulo_habilitante,
                  dp.email_contacto, dp.telefono, dp.classroom_code, dp.horario_consulta,
                  dp.mostrar_email, dp.mostrar_telefono, dp.mostrar_classroom, dp.mostrar_horario
           FROM catedra_docentes cd
           JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
           WHERE cd.catedra_id IN (${placeholders})
           ORDER BY dp.apellido ASC, dp.nombre ASC`,
        )
          .bind(...ids)
          .all<DbDocenteCatedraRow>();

        for (const d of dRes.results ?? []) {
          const arr = docsByCat.get(d.catedra_id);
          if (arr) arr.push(d);
          else docsByCat.set(d.catedra_id, [d]);
        }
      }

      return c.json({
        docente: docentePerfil
          ? {
              id: docentePerfil.id,
              dni: docentePerfil.dni ?? null,
              apellido: docentePerfil.apellido,
              nombre: docentePerfil.nombre,
              tituloHabilitante: docentePerfil.titulo_habilitante,
              emailContacto: docentePerfil.email_contacto,
              telefono: docentePerfil.telefono,
              classroomCode: docentePerfil.classroom_code,
              horarioConsulta: docentePerfil.horario_consulta,
              mostrarEmail: docentePerfil.mostrar_email === 1,
              mostrarTelefono: docentePerfil.mostrar_telefono === 1,
              mostrarClassroom: docentePerfil.mostrar_classroom === 1,
              mostrarHorario: docentePerfil.mostrar_horario === 1,
            }
          : null,
        catedras: catedrasRows.map((cat) => {
          const equipo = docsByCat.get(cat.id) ?? [];
          return {
            id: cat.id,
            planId: cat.plan_id,
            planCodigo: cat.plan_codigo,
            planNombre: cat.plan_nombre,
            materiaId: cat.materia_id,
            materiaNumero: cat.materia_numero,
            materiaNombre: cat.materia_nombre,
            anio: cat.anio,
            regimen: cat.regimen,
            cicloLectivo: cat.ciclo_lectivo,
            cuatrimestre: cat.cuatrimestre,
            comision: cat.comision,
            horario: cat.horario,
            aula: cat.aula,
            classroomCode: cat.classroom_code,
            libroCursada: cat.libro_cursada ?? null,
            folioCursada: cat.folio_cursada ?? null,
            fechaCierreCursada: cat.fecha_cierre_cursada ?? null,
            activa: cat.activa === 1,
            parejaPedagogica: equipo.length > 1 || cat.cantidad_docentes_plan > 1,
            docentes: equipo.map((d) => ({
              id: d.docente_perfil_id,
              apellido: d.apellido,
              nombre: d.nombre,
              nombreCompleto: `${d.apellido}, ${d.nombre}`,
              rolEnCatedra: d.rol_en_catedra,
              email: d.email_contacto,
            })),
          };
        }),
      });
    },
  );

  app.get(
    '/api/docente/catedras/:id/alumnos',
    requireRoles(['DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
    async (c) => {
      await ensureCursadaParcialesSchema(c.env.DB);
      const user = c.get('user')!;
      const catedraId = Number(c.req.param('id'));
      if (!Number.isInteger(catedraId) || catedraId <= 0) {
        return c.json({ error: 'ID de cátedra inválido.' }, 400);
      }

      const catedra = await c.env.DB.prepare(
        `SELECT cat.*, p.codigo AS plan_codigo, p.nombre AS plan_nombre,
                m.numero AS materia_numero, m.nombre AS materia_nombre
         FROM catedras cat
         JOIN planes_estudio p ON p.id = cat.plan_id
         JOIN materias m ON m.id = cat.materia_id
         WHERE cat.id = ? LIMIT 1`,
      )
        .bind(catedraId)
        .first<{
          id: number;
          plan_id: number;
          materia_id: number;
          ciclo_lectivo: number;
          plan_codigo: string;
          plan_nombre: string;
          materia_numero: number;
          materia_nombre: string;
        }>();

      if (!catedra) return c.json({ error: 'Cátedra no encontrada.' }, 404);

      if (user.rol === 'DOCENTE') {
        const belongs = await c.env.DB.prepare(
          `SELECT cd.id FROM catedra_docentes cd
           JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
           WHERE cd.catedra_id = ? AND dp.usuario_id = ? LIMIT 1`,
        )
          .bind(catedraId, user.userId)
          .first<{ id: number }>();

        if (!belongs) {
          return c.json({ error: 'No estás asignado a esta cátedra.' }, 403);
        }
      }

      // Alumnos inscriptos en la cátedra + estudiantes activos del plan (para carga de notas sobre cohortes migradas)
      const estRes = await c.env.DB.prepare(
        `SELECT e.id, e.dni, e.apellido, e.nombre, ic.cohorte, ic.estado AS estado_carrera,
                CASE WHEN cur.id IS NOT NULL AND cur.estado != 'BAJA' THEN 1 ELSE 0 END AS inscripto_catedra,
                cur.estado AS estado_cursada, cur.es_excepcion
         FROM inscripciones_carrera ic
         JOIN estudiantes e ON e.id = ic.estudiante_id
         LEFT JOIN inscripciones_cursada cur
           ON cur.estudiante_id = e.id AND cur.catedra_id = ?
         WHERE ic.plan_id = ?
         ORDER BY inscripto_catedra DESC, e.apellido ASC, e.nombre ASC
         LIMIT 500`,
      )
        .bind(catedraId, catedra.plan_id)
        .all<{
          id: number;
          dni: string;
          apellido: string;
          nombre: string;
          cohorte: number;
          estado_carrera: string;
          inscripto_catedra: number;
          estado_cursada: string | null;
          es_excepcion: number | null;
        }>();

      const [calRes, parcRes] = await Promise.all([
        c.env.DB.prepare(
          `SELECT c.*, m.numero AS materia_numero, m.nombre AS materia_nombre
           FROM calificaciones c
           JOIN materias m ON m.id = c.materia_id
           WHERE c.plan_id = ? AND c.materia_id = ?
           ORDER BY COALESCE(c.fecha, '') ASC, c.id ASC`,
        )
          .bind(catedra.plan_id, catedra.materia_id)
          .all<DbCalificacionJoinRow>(),
        c.env.DB.prepare(
          `SELECT estudiante_id, parcial1, recup1, parcial2, recup2, nota_final, condicion_final, observaciones
           FROM cursada_parciales
           WHERE catedra_id = ?`,
        )
          .bind(catedraId)
          .all<{
            estudiante_id: number;
            parcial1: string | null;
            recup1: string | null;
            parcial2: string | null;
            recup2: string | null;
            nota_final: string | null;
            condicion_final: string | null;
            observaciones: string | null;
          }>(),
      ]);

      const parcByEst = new Map<
        number,
        {
          parcial1: string | null;
          recup1: string | null;
          parcial2: string | null;
          recup2: string | null;
          notaFinal: string | null;
          condicionFinal: string | null;
          observaciones: string | null;
        }
      >();
      for (const p of parcRes.results ?? []) {
        parcByEst.set(p.estudiante_id, {
          parcial1: p.parcial1,
          recup1: p.recup1,
          parcial2: p.parcial2,
          recup2: p.recup2,
          notaFinal: p.nota_final,
          condicionFinal: p.condicion_final,
          observaciones: p.observaciones,
        });
      }

      const histByEst = new Map<number, DbCalificacionJoinRow[]>();
      for (const row of calRes.results ?? []) {
        const arr = histByEst.get(row.estudiante_id);
        if (arr) arr.push(row);
        else histByEst.set(row.estudiante_id, [row]);
      }

      const alumnos = (estRes.results ?? []).map((e) => {
        const rawHist = histByEst.get(e.id) ?? [];
        const ordered = ordenarCalificaciones(rawHist.map(dbCalToDomain));
        const ultima = ordered.length > 0 ? ordered[ordered.length - 1] : null;
        const estadoDerivado = (() => {
          if (ultima) {
            if (
              ultima.condicion === 'Promocionada' ||
              ultima.condicion === 'Final' ||
              ultima.condicion === 'Libre' ||
              ultima.condicion === 'Equivalencia'
            ) {
              return 'APROBADA';
            }
            if (ultima.condicion === 'Cursada') return 'REGULAR';
            if (ultima.condicion === 'Desaprobada' || ultima.condicion === 'Ausente') return 'DESAPROBADA';
          }
          if (e.inscripto_catedra === 1) return 'CURSANDO';
          return 'PENDIENTE';
        })();
        return {
          estudianteId: e.id,
          dni: e.dni,
          apellido: e.apellido,
          nombre: e.nombre,
          nombreCompleto: `${e.apellido}, ${e.nombre}`,
          cohorte: e.cohorte,
          estado: estadoDerivado,
          notaFinal: ultima?.nota ?? null,
          estadoCarrera: e.estado_carrera,
          inscriptoCatedra: e.inscripto_catedra === 1,
          estadoCursada: e.estado_cursada,
          esExcepcion: e.es_excepcion === 1,
          parciales: parcByEst.get(e.id) ?? {
            parcial1: null,
            recup1: null,
            parcial2: null,
            recup2: null,
            notaFinal: ultima?.ausente ? 'Aus.' : ultima?.nota !== undefined && ultima?.nota !== null ? String(ultima.nota) : null,
            condicionFinal: ultima?.condicion ?? null,
            observaciones: ultima?.observaciones ?? null,
          },
          ultimaCalificacion: ultima,
          historial: rawHist.map((h) => ({
            id: h.id,
            instancia: h.instancia,
            condicion: h.condicion,
            nota: h.nota,
            ausente: h.ausente === 1,
            fecha: h.fecha,
            libroFolio: h.libro_folio,
            resolucionEquivalencia: h.resolucion_equivalencia,
            observaciones: h.observaciones,
            origen: h.origen,
            createdAt: h.created_at,
          })),
        };
      });

      return c.json({
        catedra: {
          id: catedra.id,
          planId: catedra.plan_id,
          planCodigo: catedra.plan_codigo,
          planNombre: catedra.plan_nombre,
          materiaId: catedra.materia_id,
          materiaNumero: catedra.materia_numero,
          materiaNombre: catedra.materia_nombre,
          cicloLectivo: catedra.ciclo_lectivo,
        },
        alumnos,
      });
    },
  );

  // Guardar Libro/Folio/Fecha de cierre y parciales/recuperatorios de cursada (Planilla Final ISET 820)
  app.put(
    '/api/docente/catedras/:id/parciales',
    requirePermission('calificaciones:cargar'),
    async (c) => {
      await ensureCursadaParcialesSchema(c.env.DB);
      const user = c.get('user')!;
      const catedraId = Number(c.req.param('id'));
      if (!Number.isInteger(catedraId) || catedraId <= 0) {
        return c.json({ error: 'ID de cátedra inválido.' }, 400);
      }

      if (user.rol === 'DOCENTE') {
        const belongs = await c.env.DB.prepare(
          `SELECT cd.id FROM catedra_docentes cd
           JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
           WHERE cd.catedra_id = ? AND dp.usuario_id = ? LIMIT 1`,
        )
          .bind(catedraId, user.userId)
          .first<{ id: number }>();
        if (!belongs) {
          return c.json({ error: 'No estás asignado a esta cátedra.' }, 403);
        }
      }

      const body = (await c.req.json().catch(() => null)) as {
        libroCursada?: string | null;
        folioCursada?: string | null;
        fechaCierreCursada?: string | null;
        items?: Array<{
          estudianteId: number;
          parcial1?: string | null;
          recup1?: string | null;
          parcial2?: string | null;
          recup2?: string | null;
          notaFinal?: string | null;
          condicionFinal?: string | null;
          observaciones?: string | null;
        }>;
      } | null;
      if (!body) {
        return c.json({ error: 'Cuerpo inválido.' }, 400);
      }

      const catedraMeta = await c.env.DB.prepare(
        `SELECT id, plan_id, materia_id, libro_cursada, folio_cursada, fecha_cierre_cursada
         FROM catedras WHERE id = ?`,
      )
        .bind(catedraId)
        .first<{
          id: number;
          plan_id: number;
          materia_id: number;
          libro_cursada: string | null;
          folio_cursada: string | null;
          fecha_cierre_cursada: string | null;
        }>();
      if (!catedraMeta) return c.json({ error: 'Cátedra no encontrada.' }, 404);

      const nextLibro =
        body.libroCursada !== undefined
          ? body.libroCursada?.trim() || null
          : catedraMeta.libro_cursada;
      const nextFolio =
        body.folioCursada !== undefined
          ? body.folioCursada?.trim() || null
          : catedraMeta.folio_cursada;
      const nextFechaCierre =
        body.fechaCierreCursada !== undefined
          ? body.fechaCierreCursada?.trim() || null
          : catedraMeta.fecha_cierre_cursada;

      if (
        body.libroCursada !== undefined ||
        body.folioCursada !== undefined ||
        body.fechaCierreCursada !== undefined
      ) {
        await c.env.DB.prepare(
          `UPDATE catedras
           SET libro_cursada = ?, folio_cursada = ?, fecha_cierre_cursada = ?
           WHERE id = ?`,
        )
          .bind(nextLibro, nextFolio, nextFechaCierre, catedraId)
          .run();
      }

      const normVal = (v: string | null | undefined): string | null => {
        if (v === null || v === undefined) return null;
        const s = String(v).trim();
        return s.length > 0 ? s.slice(0, 20) : null;
      };

      const libroFolioLabel =
        nextLibro || nextFolio
          ? `L:${nextLibro ?? '-'} F:${nextFolio ?? '-'}`
          : null;
      const fechaRam =
        nextFechaCierre && isValidIsoDate(nextFechaCierre) ? nextFechaCierre : todayIsoDate();

      let savedCount = 0;
      let ramSyncedCount = 0;
      const ramErrors: string[] = [];

      for (const item of (body.items ?? []).slice(0, 500)) {
        const estId = Number(item.estudianteId);
        if (!Number.isInteger(estId) || estId <= 0) continue;
        const notaFinalStr = normVal(item.notaFinal);
        let condFinalStr = normVal(item.condicionFinal);

        // Si se ingresó Nota Final y no vino condición explícita, inferir según RAM Chubut
        if (notaFinalStr && !condFinalStr) {
          if (/^aus/i.test(notaFinalStr)) {
            condFinalStr = 'Ausente';
          } else {
            const num = Number(notaFinalStr);
            if (Number.isInteger(num) && num >= 7 && num <= 10) condFinalStr = 'Promocionada';
            else if (Number.isInteger(num) && num >= 4 && num <= 6) condFinalStr = 'Cursada';
            else if (Number.isInteger(num) && num >= 1 && num <= 3) condFinalStr = 'Desaprobada';
          }
        }

        await c.env.DB.prepare(
          `INSERT INTO cursada_parciales
             (catedra_id, estudiante_id, parcial1, recup1, parcial2, recup2, nota_final, condicion_final, observaciones, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
           ON CONFLICT(catedra_id, estudiante_id) DO UPDATE SET
             parcial1 = excluded.parcial1,
             recup1 = excluded.recup1,
             parcial2 = excluded.parcial2,
             recup2 = excluded.recup2,
             nota_final = excluded.nota_final,
             condicion_final = excluded.condicion_final,
             observaciones = excluded.observaciones,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`,
        )
          .bind(
            catedraId,
            estId,
            normVal(item.parcial1),
            normVal(item.recup1),
            normVal(item.parcial2),
            normVal(item.recup2),
            notaFinalStr,
            condFinalStr,
            item.observaciones ? String(item.observaciones).trim().slice(0, 250) : null,
            user.userId,
          )
          .run();
        savedCount++;

        // Sincronizar la Nota Final de la planilla como calificación RAM oficial (append-only, sin duplicar si no cambió)
        if (notaFinalStr || condFinalStr) {
          const isAusente =
            condFinalStr === 'Ausente' || (notaFinalStr ? /^aus/i.test(notaFinalStr) : false);
          const parsedNota =
            isAusente || !notaFinalStr ? null : Number(notaFinalStr);
          const notaFinalNum =
            parsedNota !== null && Number.isInteger(parsedNota) ? parsedNota : null;
          const condicionRam = condFinalStr || (isAusente ? 'Ausente' : 'Cursada');
          const instancia =
            condicionRam === 'Equivalencia'
              ? 'EQUIVALENCIA'
              : condicionRam === 'Libre'
                ? 'LIBRE'
                : condicionRam === 'Final'
                  ? 'FINAL'
                  : 'CURSADA';

          const validacion = validarCalificacionRAM({
            condicion: condicionRam as Parameters<typeof validarCalificacionRAM>[0]['condicion'],
            nota: notaFinalNum,
            ausente: isAusente,
            instancia,
            resolucionEquivalencia: null,
            fecha: fechaRam,
          });

          if (!validacion.valido || !validacion.normalizado) {
            ramErrors.push(
              `Est. #${estId}: ${validacion.errores[0] ?? 'Nota/condición RAM inválida'}`,
            );
            continue;
          }

          const norm = validacion.normalizado;
          const lastCal = await c.env.DB.prepare(
            `SELECT condicion, nota, ausente
             FROM calificaciones
             WHERE estudiante_id = ? AND plan_id = ? AND materia_id = ?
             ORDER BY fecha DESC, id DESC LIMIT 1`,
          )
            .bind(estId, catedraMeta.plan_id, catedraMeta.materia_id)
            .first<{ condicion: string; nota: number | null; ausente: number }>();

          const unchanged =
            lastCal &&
            lastCal.condicion === norm.condicion &&
            (lastCal.nota ?? null) === (norm.nota ?? null) &&
            Boolean(lastCal.ausente) === Boolean(norm.ausente);

          if (!unchanged) {
            const inscCarrera = await c.env.DB.prepare(
              `SELECT id FROM inscripciones_carrera WHERE estudiante_id = ? AND plan_id = ? LIMIT 1`,
            )
              .bind(estId, catedraMeta.plan_id)
              .first<{ id: number }>();

            if (inscCarrera) {
              const ramSnap = buildRamSnapshotForCondicion(norm.condicion);
              const ins = await c.env.DB.prepare(
                `INSERT INTO calificaciones
                 (estudiante_id, inscripcion_carrera_id, plan_id, materia_id, instancia, condicion,
                  nota, ausente, fecha, libro_folio, resolucion_equivalencia, observaciones, origen, cargada_por,
                  ram_normativa, ram_nota_min_aprobacion, ram_acredita_aprobacion)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'SISTEMA', ?, ?, ?, ?)`,
              )
                .bind(
                  estId,
                  inscCarrera.id,
                  catedraMeta.plan_id,
                  catedraMeta.materia_id,
                  norm.instancia,
                  norm.condicion,
                  norm.nota,
                  norm.ausente ? 1 : 0,
                  fechaRam,
                  libroFolioLabel,
                  item.observaciones ? String(item.observaciones).trim().slice(0, 250) : null,
                  user.userId,
                  ramSnap.ramNormativa,
                  ramSnap.ramNotaMinAprobacion,
                  ramSnap.ramAcreditaAprobacion ? 1 : 0,
                )
                .run();
              ramSyncedCount++;
              await writeAudit(c, {
                accion: 'CARGA_CALIFICACION',
                entidad: 'calificaciones',
                entidadId: Number(ins.meta.last_row_id),
                detalle: {
                  origen: 'planilla_cursada',
                  catedraId,
                  estudianteId: estId,
                  condicion: norm.condicion,
                  nota: norm.nota,
                },
              });
            }
          }
        }
      }

      return c.json({ ok: true, savedCount, ramSyncedCount, ramErrors });
    },
  );

  app.put(
    '/api/docente/perfil-privacidad',
    requirePermission('docente_privacidad:editar'),
    async (c) => {
      const user = c.get('user')!;
      const body = await c.req.json().catch(() => null);
      const parsed = privacidadDocenteSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de privacidad inválidos.', detalles: parsed.error.flatten() }, 400);
      }

      const perfil = await c.env.DB.prepare(
        `SELECT * FROM docentes_perfil WHERE usuario_id = ? LIMIT 1`,
      )
        .bind(user.userId)
        .first<{
          id: number;
          email_contacto: string | null;
          telefono: string | null;
          classroom_code: string | null;
          horario_consulta: string | null;
          mostrar_email: number;
          mostrar_telefono: number;
          mostrar_classroom: number;
          mostrar_horario: number;
        }>();

      if (!perfil) {
        return c.json({ error: 'Perfil docente no encontrado para este usuario.' }, 404);
      }

      const d = parsed.data;
      const nextEmail = d.emailContacto !== undefined ? d.emailContacto : perfil.email_contacto;
      const nextTel = d.telefono !== undefined ? d.telefono : perfil.telefono;
      const nextClassroom =
        d.classroomCode !== undefined ? d.classroomCode : perfil.classroom_code;
      const nextHorario =
        d.horarioConsulta !== undefined ? d.horarioConsulta : perfil.horario_consulta;

      const mostrarEmail =
        d.mostrarEmail ?? d.mostrar_email ?? (perfil.mostrar_email === 1);
      const mostrarTelefono =
        d.mostrarTelefono ?? d.mostrar_telefono ?? (perfil.mostrar_telefono === 1);
      const mostrarClassroom =
        d.mostrarClassroom ?? d.mostrar_classroom ?? (perfil.mostrar_classroom === 1);
      const mostrarHorario =
        d.mostrarHorario ?? d.mostrar_horario ?? (perfil.mostrar_horario === 1);

      await c.env.DB.prepare(
        `UPDATE docentes_perfil
         SET email_contacto = ?, telefono = ?, classroom_code = ?, horario_consulta = ?,
             mostrar_email = ?, mostrar_telefono = ?, mostrar_classroom = ?, mostrar_horario = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(
          nextEmail,
          nextTel,
          nextClassroom,
          nextHorario,
          mostrarEmail ? 1 : 0,
          mostrarTelefono ? 1 : 0,
          mostrarClassroom ? 1 : 0,
          mostrarHorario ? 1 : 0,
          perfil.id,
        )
        .run();

      await writeAudit(c, {
        accion: 'ACTUALIZAR_PRIVACIDAD_DOCENTE',
        entidad: 'docentes_perfil',
        entidadId: perfil.id,
        detalle: { mostrarEmail, mostrarTelefono, mostrarClassroom, mostrarHorario },
      });

      return c.json({
        ok: true,
        perfil: {
          id: perfil.id,
          emailContacto: nextEmail,
          telefono: nextTel,
          classroomCode: nextClassroom,
          horarioConsulta: nextHorario,
          mostrarEmail,
          mostrarTelefono,
          mostrarClassroom,
          mostrarHorario,
        },
      });
    },
  );

  // Carga de calificación inmutable (append-only) con validación RAM
  app.post(
    '/api/calificaciones',
    requirePermission('calificaciones:cargar'),
    async (c) => {
      const user = c.get('user')!;
      const body = await c.req.json().catch(() => null);
      const parsed = crearCalificacionSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de calificación inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;

      // Resolver planId y materiaId
      let planId = d.planId;
      let materiaId = d.materiaId;

      if (d.catedraId) {
        const cat = await c.env.DB.prepare(
          `SELECT id, plan_id, materia_id FROM catedras WHERE id = ? LIMIT 1`,
        )
          .bind(d.catedraId)
          .first<{ id: number; plan_id: number; materia_id: number }>();
        if (!cat) return c.json({ error: 'Cátedra no encontrada.' }, 404);
        planId = planId ?? cat.plan_id;
        materiaId = materiaId ?? cat.materia_id;
      }

      if (!planId && d.planCodigo) {
        const pl = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
          .bind(d.planCodigo)
          .first<{ id: number }>();
        if (!pl) return c.json({ error: `Plan "${d.planCodigo}" no encontrado.` }, 404);
        planId = pl.id;
      }

      if (materiaId && !planId) {
        const mat = await c.env.DB.prepare(`SELECT id, plan_id FROM materias WHERE id = ? LIMIT 1`)
          .bind(materiaId)
          .first<{ id: number; plan_id: number }>();
        if (!mat) return c.json({ error: 'Materia no encontrada.' }, 404);
        planId = mat.plan_id;
      }

      if (!materiaId && planId && d.materiaNumero) {
        const mat = await c.env.DB.prepare(
          `SELECT id FROM materias WHERE plan_id = ? AND numero = ? LIMIT 1`,
        )
          .bind(planId, d.materiaNumero)
          .first<{ id: number }>();
        if (!mat) {
          return c.json({ error: `Materia N° ${d.materiaNumero} no encontrada en el plan.` }, 404);
        }
        materiaId = mat.id;
      }

      if (!planId || !materiaId) {
        return c.json(
          { error: 'Debés especificar catedraId, o bien (planId/planCodigo + materiaId/materiaNumero).' },
          400,
        );
      }

      // Verificar pertenencia del DOCENTE a una cátedra de esa materia
      if (user.rol === 'DOCENTE') {
        const allowed = await c.env.DB.prepare(
          `SELECT cd.id
           FROM catedra_docentes cd
           JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
           JOIN catedras cat ON cat.id = cd.catedra_id
           WHERE dp.usuario_id = ?
             AND cat.materia_id = ?
             ${d.catedraId ? 'AND cat.id = ?' : ''}
           LIMIT 1`,
        )
          .bind(...(d.catedraId ? [user.userId, materiaId, d.catedraId] : [user.userId, materiaId]))
          .first<{ id: number }>();

        if (!allowed) {
          return c.json(
            { error: 'No tenés autorización para cargar notas en esta unidad curricular.' },
            403,
          );
        }
      }

      // Validación estricta RAM (Res. MECH 640/14)
      const validacion = validarCalificacionRAM({
        condicion: d.condicion,
        nota: d.nota ?? null,
        ausente: d.ausente,
        instancia: d.instancia,
        resolucionEquivalencia: d.resolucionEquivalencia ?? null,
        fecha: d.fecha,
      });

      if (!validacion.valido || !validacion.normalizado) {
        return c.json(
          { error: validacion.errores[0] ?? 'Calificación inválida según RAM.', errores: validacion.errores },
          400,
        );
      }

      // Verificar estudiante e inscripción a carrera
      const inscCarrera = await c.env.DB.prepare(
        `SELECT id FROM inscripciones_carrera WHERE estudiante_id = ? AND plan_id = ? LIMIT 1`,
      )
        .bind(d.estudianteId, planId)
        .first<{ id: number }>();

      if (!inscCarrera) {
        return c.json(
          { error: 'El estudiante no posee una inscripción activa en el plan indicado.' },
          404,
        );
      }

      const norm = validacion.normalizado;
      const ramSnap = buildRamSnapshotForCondicion(norm.condicion);
      const fechaFinal = d.fecha && isValidIsoDate(d.fecha) ? d.fecha : todayIsoDate();

      const ins = await c.env.DB.prepare(
        `INSERT INTO calificaciones
         (estudiante_id, inscripcion_carrera_id, plan_id, materia_id, instancia, condicion,
          nota, ausente, fecha, libro_folio, resolucion_equivalencia, observaciones, origen, cargada_por,
          ram_normativa, ram_nota_min_aprobacion, ram_acredita_aprobacion)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SISTEMA', ?, ?, ?, ?)`,
      )
        .bind(
          d.estudianteId,
          inscCarrera.id,
          planId,
          materiaId,
          norm.instancia,
          norm.condicion,
          norm.nota,
          norm.ausente ? 1 : 0,
          fechaFinal,
          d.libroFolio ?? null,
          norm.resolucionEquivalencia,
          d.observaciones ?? null,
          user.userId,
          ramSnap.ramNormativa,
          ramSnap.ramNotaMinAprobacion,
          ramSnap.ramAcreditaAprobacion ? 1 : 0,
        )
        .run();

      const newId = Number(ins.meta.last_row_id);

      await writeAudit(c, {
        accion: 'CARGA_CALIFICACION',
        entidad: 'calificaciones',
        entidadId: newId,
        detalle: {
          estudianteId: d.estudianteId,
          planId,
          materiaId,
          instancia: norm.instancia,
          condicion: norm.condicion,
          nota: norm.nota,
          ausente: norm.ausente,
          fecha: fechaFinal,
        },
      });

      return c.json(
        {
          ok: true,
          id: newId,
          calificacion: {
            id: newId,
            estudianteId: d.estudianteId,
            planId,
            materiaId,
            instancia: norm.instancia,
            condicion: norm.condicion,
            nota: norm.nota,
            ausente: norm.ausente,
            fecha: fechaFinal,
            resolucionEquivalencia: norm.resolucionEquivalencia,
            observaciones: d.observaciones ?? null,
          },
        },
        201,
      );
    },
  );

  /* ---------------------------------------------------------------- */
  /* Secretaría: Padrón paginado, ventanas, mesas, constancias, stats */
  /* ---------------------------------------------------------------- */
  app.get(
    '/api/secretaria/estudiantes',
    requireAnyPermission([
      'estadisticas:ver',
      'estudiantes:gestionar',
      'bedelia:inscribir_carrera',
      'trayectoria:ver_todos',
    ]),
    async (c) => {
      const q = (c.req.query('q') ?? '').trim();
      const planCodigo = (c.req.query('plan') ?? '').trim();
      const cohorteRaw = (c.req.query('cohorte') ?? '').trim();
      const page = Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1);
      const limit = Math.min(200, Math.max(1, Number.parseInt(c.req.query('limit') ?? '25', 10) || 25));
      const offset = (page - 1) * limit;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (q) {
        const like = `%${q}%`;
        const digitsOnly = normalizeDni(q);
        if (digitsOnly) {
          conditions.push(
            `(e.apellido LIKE ? OR e.nombre LIKE ? OR e.dni LIKE ? OR e.dni LIKE ? OR COALESCE(e.email_contacto, '') LIKE ?)`,
          );
          params.push(like, like, like, `%${digitsOnly}%`, like);
        } else {
          conditions.push(
            `(e.apellido LIKE ? OR e.nombre LIKE ? OR e.dni LIKE ? OR COALESCE(e.email_contacto, '') LIKE ?)`,
          );
          params.push(like, like, like, like);
        }
      }

      if (planCodigo) {
        conditions.push(
          `EXISTS (
            SELECT 1 FROM inscripciones_carrera icf
            JOIN planes_estudio pf ON pf.id = icf.plan_id
            WHERE icf.estudiante_id = e.id AND pf.codigo = ?
          )`,
        );
        params.push(planCodigo);
      }

      if (cohorteRaw) {
        const cohorte = Number.parseInt(cohorteRaw, 10);
        if (Number.isInteger(cohorte)) {
          conditions.push(
            `EXISTS (
              SELECT 1 FROM inscripciones_carrera icc
              WHERE icc.estudiante_id = e.id AND icc.cohorte = ?
            )`,
          );
          params.push(cohorte);
        }
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const countRow = await c.env.DB.prepare(
        `SELECT COUNT(*) AS total FROM estudiantes e ${whereSql}`,
      )
        .bind(...params)
        .first<{ total: number }>();

      const total = countRow?.total ?? 0;

      const rowsRes = await c.env.DB.prepare(
        `SELECT e.id, e.dni, e.apellido, e.nombre, e.email_contacto, e.telefono,
                e.condicion_ingreso, e.trayecto_introductorio, e.created_at
         FROM estudiantes e
         ${whereSql}
         ORDER BY e.apellido ASC, e.nombre ASC
         LIMIT ? OFFSET ?`,
      )
        .bind(...params, limit, offset)
        .all<{
          id: number;
          dni: string;
          apellido: string;
          nombre: string;
          email_contacto: string | null;
          telefono: string | null;
          condicion_ingreso: string;
          trayecto_introductorio: number;
          created_at: string;
        }>();

      const estudiantesRows = rowsRes.results ?? [];
      const carrerasByEst = new Map<
        number,
        Array<{ planCodigo: string; planNombre: string; cohorte: number; estado: string }>
      >();

      if (estudiantesRows.length > 0) {
        const ids = estudiantesRows.map((x) => x.id);
        const placeholders = ids.map(() => '?').join(',');
        const icRes = await c.env.DB.prepare(
          `SELECT ic.estudiante_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                  ic.cohorte, ic.estado
           FROM inscripciones_carrera ic
           JOIN planes_estudio p ON p.id = ic.plan_id
           WHERE ic.estudiante_id IN (${placeholders})
           ORDER BY ic.cohorte DESC`,
        )
          .bind(...ids)
          .all<{
            estudiante_id: number;
            plan_codigo: string;
            plan_nombre: string;
            cohorte: number;
            estado: string;
          }>();

        for (const r of icRes.results ?? []) {
          const item = {
            planCodigo: r.plan_codigo,
            planNombre: r.plan_nombre,
            cohorte: r.cohorte,
            estado: r.estado,
          };
          const arr = carrerasByEst.get(r.estudiante_id);
          if (arr) arr.push(item);
          else carrerasByEst.set(r.estudiante_id, [item]);
        }
      }

      return c.json({
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        estudiantes: estudiantesRows.map((e) => ({
          id: e.id,
          dni: e.dni,
          apellido: e.apellido,
          nombre: e.nombre,
          nombreCompleto: `${e.apellido}, ${e.nombre}`,
          emailContacto: e.email_contacto,
          telefono: e.telefono,
          condicionIngreso: e.condicion_ingreso,
          trayectoIntroductorio: e.trayecto_introductorio === 1,
          carreras: carrerasByEst.get(e.id) ?? [],
        })),
      });
    },
  );

  app.post(
    '/api/secretaria/estudiantes',
    requireAnyPermission(['estudiantes:gestionar', 'bedelia:inscribir_carrera']),
    async (c) => {
      const body = await c.req.json().catch(() => null);
      const parsed = crearEstudianteSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos del estudiante inválidos.', detalles: parsed.error.flatten() }, 400);
      }

      const d = parsed.data;
      const dni = normalizeDni(d.dni);
      if (dni.length < 6) {
        return c.json({ error: 'El DNI debe contener al menos 6 dígitos.' }, 400);
      }

      const existing = await c.env.DB.prepare(`SELECT id FROM estudiantes WHERE dni = ? LIMIT 1`)
        .bind(dni)
        .first<{ id: number }>();

      if (existing) {
        return c.json({ error: `Ya existe un estudiante registrado con DNI ${dni}.` }, 409);
      }

      // Opcional: crear o vincular cuenta institucional en usuarios
      let usuarioIdVinculado: number | null = null;
      if (d.crearUsuario && d.emailContacto) {
        const emailNorm = d.emailContacto.trim().toLowerCase();
        const existingUser = await c.env.DB.prepare(
          `SELECT id FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
        )
          .bind(emailNorm)
          .first<{ id: number }>();
        if (existingUser) {
          usuarioIdVinculado = existingUser.id;
        } else {
          const uIns = await c.env.DB.prepare(
            `INSERT INTO usuarios (email, nombre, rol, activo) VALUES (?, ?, 'ESTUDIANTE', 1)`,
          )
            .bind(emailNorm, `${d.nombre} ${d.apellido}`.trim())
            .run();
          usuarioIdVinculado = Number(uIns.meta.last_row_id);
        }
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO estudiantes
         (usuario_id, dni, apellido, nombre, email_contacto, telefono, fecha_nacimiento,
          ciudad_nacimiento, provincia_nacimiento, pais_nacimiento, condicion_ingreso, trayecto_introductorio)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          usuarioIdVinculado,
          dni,
          d.apellido,
          d.nombre,
          d.emailContacto ?? null,
          d.telefono ?? null,
          d.fechaNacimiento ?? null,
          d.ciudadNacimiento ?? null,
          d.provinciaNacimiento ?? null,
          d.paisNacimiento ?? 'Argentina',
          d.condicionIngreso,
          d.trayectoIntroductorio ? 1 : 0,
        )
        .run();

      const estudianteId = Number(ins.meta.last_row_id);

      if (d.planCodigo) {
        const plan = await c.env.DB.prepare(
          `SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`,
        )
          .bind(d.planCodigo)
          .first<{ id: number }>();
        if (plan) {
          await c.env.DB.prepare(
            `INSERT INTO inscripciones_carrera (estudiante_id, plan_id, cohorte, estado, fecha_inscripcion)
             VALUES (?, ?, ?, 'REGULAR', ?)`,
          )
            .bind(estudianteId, plan.id, d.cohorte ?? new Date().getUTCFullYear(), todayIsoDate())
            .run();
        }
      }

      await writeAudit(c, {
        accion: 'ALTA_ESTUDIANTE',
        entidad: 'estudiantes',
        entidadId: estudianteId,
        detalle: {
          dni,
          apellido: d.apellido,
          nombre: d.nombre,
          planCodigo: d.planCodigo ?? null,
          usuarioIdVinculado,
        },
      });

      return c.json({ ok: true, id: estudianteId, dni, usuarioId: usuarioIdVinculado }, 201);
    },
  );

  app.post(
    '/api/secretaria/estudiantes/:id/carreras',
    requireAnyPermission(['bedelia:inscribir_carrera', 'estudiantes:gestionar']),
    async (c) => {
      const estudianteId = Number(c.req.param('id'));
      if (!Number.isInteger(estudianteId) || estudianteId <= 0) {
        return c.json({ error: 'ID de estudiante inválido.' }, 400);
      }
      const body = await c.req.json().catch(() => null);
      const parsed = inscribirCarreraEstudianteSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de inscripción a carrera inválidos.', detalles: parsed.error.flatten() }, 400);
      }

      const est = await c.env.DB.prepare(
        `SELECT id, dni, apellido, nombre FROM estudiantes WHERE id = ? LIMIT 1`,
      )
        .bind(estudianteId)
        .first<{ id: number; dni: string; apellido: string; nombre: string }>();
      if (!est) return c.json({ error: 'Estudiante no encontrado.' }, 404);

      const plan = await c.env.DB.prepare(
        `SELECT id, codigo, nombre_corto FROM planes_estudio WHERE codigo = ? LIMIT 1`,
      )
        .bind(parsed.data.planCodigo)
        .first<{ id: number; codigo: string; nombre_corto: string }>();
      if (!plan) return c.json({ error: 'Plan de estudio no encontrado.' }, 404);

      const cohorte = parsed.data.cohorte ?? new Date().getUTCFullYear();
      const dup = await c.env.DB.prepare(
        `SELECT id FROM inscripciones_carrera WHERE estudiante_id = ? AND plan_id = ? AND cohorte = ? LIMIT 1`,
      )
        .bind(estudianteId, plan.id, cohorte)
        .first<{ id: number }>();
      if (dup) {
        return c.json(
          { error: `El estudiante ya está inscripto en ${plan.nombre_corto} (cohorte ${cohorte}).` },
          409,
        );
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO inscripciones_carrera (estudiante_id, plan_id, cohorte, estado, fecha_inscripcion)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(estudianteId, plan.id, cohorte, parsed.data.estado, todayIsoDate())
        .run();

      await writeAudit(c, {
        accion: 'INSCRIPCION_CARRERA_BEDELIA',
        entidad: 'inscripciones_carrera',
        entidadId: Number(ins.meta.last_row_id),
        detalle: {
          estudianteId,
          dni: est.dni,
          planCodigo: plan.codigo,
          cohorte,
          estado: parsed.data.estado,
        },
      });

      return c.json(
        {
          ok: true,
          inscripcionCarreraId: Number(ins.meta.last_row_id),
          planCodigo: plan.codigo,
          planNombre: plan.nombre_corto,
          cohorte,
          estado: parsed.data.estado,
        },
        201,
      );
    },
  );

  // Ventanas de inscripción
  app.get(
    '/api/secretaria/ventanas',
    requireRoles(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
    async (c) => {
      const { results } = await c.env.DB.prepare(
        `SELECT v.*, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre
         FROM ventanas_inscripcion v
         LEFT JOIN planes_estudio p ON p.id = v.plan_id
         ORDER BY v.fecha_inicio DESC, v.id DESC`,
      ).all();

      return c.json({
        ventanas: (results ?? []).map((v) => {
          const row = v as Record<string, unknown>;
          return {
            id: row.id,
            nombre: row.nombre,
            tipo: row.tipo,
            planId: row.plan_id,
            planCodigo: row.plan_codigo ?? null,
            planNombre: row.plan_nombre ?? null,
            fechaInicio: row.fecha_inicio,
            fechaFin: row.fecha_fin,
            activa: row.activa === 1,
            descripcion: row.descripcion ?? null,
            createdAt: row.created_at,
          };
        }),
      });
    },
  );

  app.post(
    '/api/secretaria/ventanas',
    requirePermission('ventanas:gestionar'),
    async (c) => {
      const user = c.get('user')!;
      const body = await c.req.json().catch(() => null);
      const parsed = crearVentanaSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de ventana inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      if (d.fechaFin < d.fechaInicio) {
        return c.json({ error: 'La fecha de cierre no puede ser anterior a la de apertura.' }, 400);
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO ventanas_inscripcion
         (nombre, tipo, plan_id, fecha_inicio, fecha_fin, activa, descripcion, creada_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.nombre,
          d.tipo,
          d.planId ?? null,
          d.fechaInicio,
          d.fechaFin,
          d.activa ? 1 : 0,
          d.descripcion ?? null,
          user.userId,
        )
        .run();

      const id = Number(ins.meta.last_row_id);
      await writeAudit(c, {
        accion: 'CREAR_VENTANA_INSCRIPCION',
        entidad: 'ventanas_inscripcion',
        entidadId: id,
        detalle: { nombre: d.nombre, tipo: d.tipo, fechaInicio: d.fechaInicio, fechaFin: d.fechaFin },
      });

      return c.json({ ok: true, id }, 201);
    },
  );

  app.patch(
    '/api/secretaria/ventanas/:id',
    requirePermission('ventanas:gestionar'),
    async (c) => {
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) {
        return c.json({ error: 'ID de ventana inválido.' }, 400);
      }
      const existing = await c.env.DB.prepare(
        `SELECT * FROM ventanas_inscripcion WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{
          id: number;
          nombre: string;
          fecha_inicio: string;
          fecha_fin: string;
          activa: number;
          descripcion: string | null;
        }>();
      if (!existing) return c.json({ error: 'Ventana no encontrada.' }, 404);

      const body = await c.req.json().catch(() => null);
      const parsed = actualizarVentanaSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      const fechaInicio = d.fechaInicio ?? existing.fecha_inicio;
      const fechaFin = d.fechaFin ?? existing.fecha_fin;
      if (fechaFin < fechaInicio) {
        return c.json({ error: 'La fecha de cierre no puede ser anterior a la de apertura.' }, 400);
      }

      await c.env.DB.prepare(
        `UPDATE ventanas_inscripcion
         SET nombre = ?, fecha_inicio = ?, fecha_fin = ?, activa = ?, descripcion = ?
         WHERE id = ?`,
      )
        .bind(
          d.nombre ?? existing.nombre,
          fechaInicio,
          fechaFin,
          d.activa !== undefined ? (d.activa ? 1 : 0) : existing.activa,
          d.descripcion !== undefined ? d.descripcion : existing.descripcion,
          id,
        )
        .run();

      await writeAudit(c, {
        accion: 'ACTUALIZAR_VENTANA_INSCRIPCION',
        entidad: 'ventanas_inscripcion',
        entidadId: id,
        detalle: { activa: d.activa, fechaInicio, fechaFin },
      });

      return c.json({ ok: true, id });
    },
  );

  // Mesas de final
  app.get(
    '/api/secretaria/mesas',
    requireRoles(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
    async (c) => {
      const planCodigo = (c.req.query('plan') ?? '').trim();
      const whereSql = planCodigo ? `WHERE p.codigo = ?` : '';
      const stmt = c.env.DB.prepare(
        `SELECT mf.*, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                m.numero AS materia_numero, m.nombre AS materia_nombre,
                (SELECT COUNT(*) FROM inscripciones_final inf WHERE inf.mesa_final_id = mf.id AND inf.estado != 'BAJA') AS inscriptos_count
         FROM mesas_final mf
         JOIN planes_estudio p ON p.id = mf.plan_id
         JOIN materias m ON m.id = mf.materia_id
         ${whereSql}
         ORDER BY mf.fecha DESC, p.nombre ASC, m.numero ASC`,
      );
      const res = planCodigo ? await stmt.bind(planCodigo).all() : await stmt.all();

      return c.json({
        mesas: (res.results ?? []).map((r) => {
          const row = r as Record<string, unknown>;
          return {
            id: row.id,
            planId: row.plan_id,
            planCodigo: row.plan_codigo,
            planNombre: row.plan_nombre,
            materiaId: row.materia_id,
            materiaNumero: row.materia_numero,
            materiaNombre: row.materia_nombre,
            cicloLectivo: row.ciclo_lectivo,
            llamado: row.llamado,
            fecha: row.fecha,
            hora: row.hora,
            aula: row.aula,
            libro: row.libro,
            folio: row.folio,
            estado: row.estado,
            inscriptosCount: row.inscriptos_count ?? 0,
          };
        }),
      });
    },
  );

  app.post(
    '/api/secretaria/mesas',
    requirePermission('mesas:gestionar'),
    async (c) => {
      const body = await c.req.json().catch(() => null);
      const parsed = crearMesaSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de mesa inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      let planId = d.planId;
      let materiaId = d.materiaId;

      if (!planId && d.planCodigo) {
        const pl = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
          .bind(d.planCodigo)
          .first<{ id: number }>();
        if (!pl) return c.json({ error: 'Plan no encontrado.' }, 404);
        planId = pl.id;
      }
      if (!materiaId && planId && d.materiaNumero) {
        const m = await c.env.DB.prepare(
          `SELECT id FROM materias WHERE plan_id = ? AND numero = ? LIMIT 1`,
        )
          .bind(planId, d.materiaNumero)
          .first<{ id: number }>();
        if (!m) return c.json({ error: 'Materia no encontrada.' }, 404);
        materiaId = m.id;
      }
      if (!planId || !materiaId) {
        return c.json({ error: 'Indicá planId/planCodigo y materiaId/materiaNumero.' }, 400);
      }

      const ciclo = d.cicloLectivo ?? Number(d.fecha.slice(0, 4));
      const ins = await c.env.DB.prepare(
        `INSERT INTO mesas_final
         (plan_id, materia_id, ciclo_lectivo, llamado, fecha, hora, aula, presidente_id, vocal1_id, vocal2_id, libro, folio, estado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          planId,
          materiaId,
          ciclo,
          d.llamado,
          d.fecha,
          d.hora ?? null,
          d.aula ?? null,
          d.presidenteId ?? null,
          d.vocal1Id ?? null,
          d.vocal2Id ?? null,
          d.libro ?? null,
          d.folio ?? null,
          d.estado,
        )
        .run();

      const id = Number(ins.meta.last_row_id);
      await writeAudit(c, {
        accion: 'CREAR_MESA_FINAL',
        entidad: 'mesas_final',
        entidadId: id,
        detalle: { planId, materiaId, llamado: d.llamado, fecha: d.fecha },
      });

      return c.json({ ok: true, id }, 201);
    },
  );

  // Constancia de Materias Aprobadas (OFICIAL para staff/auditoría, PROVISORIA para estudiante)
  app.get(
    '/api/secretaria/constancia/:estudianteId/:planCodigo',
    requirePermission('constancia:emitir'),
    async (c) => {
      const user = c.get('user')!;
      const estudianteId = Number(c.req.param('estudianteId'));
      const planCodigo = c.req.param('planCodigo');
      const incluirEquivalencias = c.req.query('incluirEquivalencias') === 'true';

      if (!Number.isInteger(estudianteId) || estudianteId <= 0) {
        return c.json({ error: 'estudianteId inválido.' }, 400);
      }

      const estudiante = await c.env.DB.prepare(
        `SELECT id, usuario_id, dni, apellido, nombre FROM estudiantes WHERE id = ? LIMIT 1`,
      )
        .bind(estudianteId)
        .first<{
          id: number;
          usuario_id: number | null;
          dni: string;
          apellido: string;
          nombre: string;
        }>();

      if (!estudiante) return c.json({ error: 'Estudiante no encontrado.' }, 404);

      if (user.rol === 'ESTUDIANTE' && estudiante.usuario_id !== user.userId) {
        return c.json({ error: 'Solo podés emitir tu propia constancia provisoria.' }, 403);
      }

      const bundle = await loadPlanBundleByIdOrCodigo(c.env.DB, { codigo: planCodigo });
      if (!bundle) return c.json({ error: 'Plan de estudios no encontrado.' }, 404);

      const insc = await c.env.DB.prepare(
        `SELECT cohorte, estado, legajo_interno FROM inscripciones_carrera WHERE estudiante_id = ? AND plan_id = ? LIMIT 1`,
      )
        .bind(estudianteId, bundle.planRow.id)
        .first<{ cohorte: number; estado: string; legajo_interno: string | null }>();

      if (!insc) {
        return c.json({ error: 'El estudiante no está inscripto en ese plan de estudios.' }, 404);
      }

      const calRes = await c.env.DB.prepare(
        `SELECT c.*, m.numero AS materia_numero, m.nombre AS materia_nombre
         FROM calificaciones c
         JOIN materias m ON m.id = c.materia_id
         WHERE c.estudiante_id = ? AND c.plan_id = ?
         ORDER BY COALESCE(c.fecha, '') ASC, c.id ASC`,
      )
        .bind(estudianteId, bundle.planRow.id)
        .all<DbCalificacionJoinRow>();

      const domainCals = (calRes.results ?? []).map(dbCalToDomain);
      const evaluacion = evaluarPlanCompleto(bundle.domainPlan, domainCals);

      const materiasAprobadas = evaluacion.materias
        .filter((m) => m.estado === 'APROBADA' && m.condicionActual !== null)
        .map((m) => {
          const rawCal = (calRes.results ?? [])
            .filter((r) => r.materia_numero === m.numero && r.resolucion_equivalencia)
            .pop();
          return {
            numero: m.numero,
            nombre: m.nombre,
            anio: m.anio,
            condicion: m.condicionActual!,
            fecha: m.fechaUltima ?? '',
            nota: m.notaFinal,
            resolucionEquivalencia: rawCal?.resolucion_equivalencia ?? null,
          };
        });

      const esProvisoria = user.rol === 'ESTUDIANTE';
      const fechaEmision = todayIsoDate();

      const textoConstancia = generarTextoConstancia({
        estudianteNombre: `${estudiante.apellido}, ${estudiante.nombre}`,
        estudianteDni: estudiante.dni,
        carreraNombreOficial: bundle.planRow.nombre,
        planNormativa: bundle.planRow.normativa,
        cohorte: insc.cohorte,
        materiasAprobadas,
        totalMateriasPlan: bundle.planRow.total_uc,
        fechaEmision,
        ciudad: 'Trelew',
        incluirEquivalenciasEnPromedio: incluirEquivalencias,
        esProvisoria,
      });

      // Firmantes institucionales según ROM Arts. 23 y 38 (Director/a + Secretario/a Administrativo/a)
      let directorFirma: { cargo: string; nombre: string | null } = {
        cargo: 'Director/a — ISET N° 820',
        nombre: null,
      };
      let secAdminFirma: { cargo: string; nombre: string | null } = {
        cargo: 'Secretario/a Administrativo/a — ISET N° 820',
        nombre: null,
      };
      try {
        const orgRes = await c.env.DB.prepare(
          `SELECT nombre_cargo, codigo_nomenclador, titular_nombre
           FROM organigrama_cargos
           WHERE activo = 1 AND (
             codigo_nomenclador IN ('9-50', '9-53')
             OR LOWER(nombre_cargo) LIKE '%dirección%'
             OR LOWER(nombre_cargo) LIKE '%director%'
             OR LOWER(nombre_cargo) LIKE '%secretaría administrativa%'
           )`,
        ).all<{ nombre_cargo: string; codigo_nomenclador: string | null; titular_nombre: string | null }>();
        for (const r of orgRes.results ?? []) {
          const nc = r.nombre_cargo.toLowerCase();
          if (r.codigo_nomenclador === '9-50' || (nc.includes('dirección') && !nc.includes('vice'))) {
            directorFirma = { cargo: r.nombre_cargo, nombre: r.titular_nombre ?? null };
          } else if (r.codigo_nomenclador === '9-53' || nc.includes('administrativa')) {
            secAdminFirma = { cargo: r.nombre_cargo, nombre: r.titular_nombre ?? null };
          }
        }
      } catch {
        // Organigrama opcional si aún no fue inicializado
      }

      return c.json({
        tipo: esProvisoria ? 'PROVISORIA' : 'OFICIAL',
        fechaEmision,
        firmantes: {
          director: directorFirma,
          secretarioAdministrativo: secAdminFirma,
        },
        estudiante: {
          id: estudiante.id,
          dni: estudiante.dni,
          apellido: estudiante.apellido,
          nombre: estudiante.nombre,
          nombreCompleto: `${estudiante.apellido}, ${estudiante.nombre}`,
        },
        plan: {
          codigo: bundle.planRow.codigo,
          nombre: bundle.planRow.nombre,
          normativa: bundle.planRow.normativa,
          totalUC: bundle.planRow.total_uc,
          cohorte: insc.cohorte,
          estado: insc.estado,
        },
        materiasAprobadas,
        promedio: textoConstancia.promedio,
        textoLegal: textoConstancia,
      });
    },
  );

  // Estadísticas institucionales
  app.get(
    '/api/secretaria/estadisticas',
    requirePermission('estadisticas:ver'),
    async (c) => {
      const [
        totEst,
        totInsc,
        totCal,
        porCarreraRes,
        porCohorteRes,
        porCondicionRes,
        docsRes,
      ] = await Promise.all([
        c.env.DB.prepare(`SELECT COUNT(*) AS total FROM estudiantes`).first<{ total: number }>(),
        c.env.DB.prepare(`SELECT COUNT(*) AS total FROM inscripciones_carrera`).first<{ total: number }>(),
        c.env.DB.prepare(`SELECT COUNT(*) AS total FROM calificaciones`).first<{ total: number }>(),
        c.env.DB.prepare(
          `SELECT p.codigo, p.nombre, p.nombre_corto, p.vigente,
                  COUNT(ic.id) AS total_inscriptos,
                  SUM(CASE WHEN ic.estado = 'EGRESADO' THEN 1 ELSE 0 END) AS egresados,
                  SUM(CASE WHEN ic.estado = 'REGULAR' THEN 1 ELSE 0 END) AS regulares
           FROM planes_estudio p
           LEFT JOIN inscripciones_carrera ic ON ic.plan_id = p.id
           GROUP BY p.id
           ORDER BY p.vigente DESC, total_inscriptos DESC, p.nombre ASC`,
        ).all(),
        c.env.DB.prepare(
          `SELECT cohorte, COUNT(*) AS cantidad
           FROM inscripciones_carrera
           GROUP BY cohorte
           ORDER BY cohorte DESC`,
        ).all(),
        c.env.DB.prepare(
          `SELECT condicion, COUNT(*) AS cantidad
           FROM calificaciones
           GROUP BY condicion
           ORDER BY cantidad DESC`,
        ).all(),
        c.env.DB.prepare(
          `SELECT estado_validacion, COUNT(*) AS cantidad
           FROM documentos_estudiante
           GROUP BY estado_validacion`,
        ).all(),
      ]);

      const docsMap: Record<string, number> = {};
      for (const row of (docsRes.results ?? []) as Array<{ estado_validacion: string; cantidad: number }>) {
        docsMap[row.estado_validacion] = Number(row.cantidad);
      }

      return c.json({
        totales: {
          estudiantes: totEst?.total ?? 0,
          inscripcionesCarrera: totInsc?.total ?? 0,
          calificaciones: totCal?.total ?? 0,
          documentosPendientes: docsMap.PENDIENTE ?? 0,
          documentosAprobados: docsMap.APROBADO ?? 0,
          documentosRechazados: docsMap.RECHAZADO ?? 0,
        },
        porCarrera: porCarreraRes.results ?? [],
        porCohorte: porCohorteRes.results ?? [],
        porCondicion: porCondicionRes.results ?? [],
        documentosPorEstado: docsMap,
      });
    },
  );

  /* ---------------------------------------------------------------- */
  /* Documentos digitales (PDF escaneados, magic-bytes, D1 / R2)      */
  /* ---------------------------------------------------------------- */
  app.get(
    '/api/documentos',
    requireAnyPermission(['documentos:subir', 'documentos:ver_todos']),
    async (c) => {
      const user = c.get('user')!;
      const estado = (c.req.query('estado') ?? '').trim();
      const estudianteIdParam = c.req.query('estudianteId');

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (user.rol === 'ESTUDIANTE') {
        const own = await c.env.DB.prepare(
          `SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
        )
          .bind(user.userId)
          .first<{ id: number }>();
        if (!own) return c.json({ documentos: [] });
        conditions.push(`d.estudiante_id = ?`);
        params.push(own.id);
      } else if (estudianteIdParam) {
        const parsedId = Number(estudianteIdParam);
        if (Number.isInteger(parsedId) && parsedId > 0) {
          conditions.push(`d.estudiante_id = ?`);
          params.push(parsedId);
        }
      }

      if (estado) {
        conditions.push(`d.estado_validacion = ?`);
        params.push(estado);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const { results } = await c.env.DB.prepare(
        `SELECT d.id, d.estudiante_id, e.dni AS estudiante_dni, e.apellido AS estudiante_apellido,
                e.nombre AS estudiante_nombre, d.tipo, d.nombre_archivo, d.mime_type,
                d.tamano_bytes, d.storage_mode, d.estado_validacion, d.observacion_secretaria,
                d.revisado_por, d.revisado_at, d.created_at
         FROM documentos_estudiante d
         JOIN estudiantes e ON e.id = d.estudiante_id
         ${whereSql}
         ORDER BY CASE d.estado_validacion WHEN 'PENDIENTE' THEN 1 ELSE 2 END, d.created_at DESC, d.id DESC`,
      )
        .bind(...params)
        .all();

      return c.json({ documentos: results ?? [] });
    },
  );

  app.post(
    '/api/documentos',
    requireRoles(['ESTUDIANTE', 'SECRETARIA', 'ADMIN']),
    async (c) => {
      const user = c.get('user')!;
      const contentType = (c.req.header('content-type') ?? '').toLowerCase();

      let tipoDocumento: (typeof TIPOS_DOC)[number] = 'OTRO';
      let nombreArchivo = 'documento.pdf';
      let pdfBytes: Uint8Array | null = null;
      let targetEstudianteId: number | undefined;
      let paginas: number | undefined;

      if (contentType.includes('multipart/form-data')) {
        const formData = await c.req.formData().catch(() => null);
        if (!formData) return c.json({ error: 'Multipart form-data inválido.' }, 400);

        const rawTipo = String(formData.get('tipoDocumento') ?? formData.get('tipo') ?? 'OTRO');
        if (!(TIPOS_DOC as readonly string[]).includes(rawTipo)) {
          return c.json({ error: `Tipo de documento inválido: ${rawTipo}` }, 400);
        }
        tipoDocumento = rawTipo as (typeof TIPOS_DOC)[number];

        const rawEstId = formData.get('estudianteId');
        if (rawEstId !== null && String(rawEstId).trim() !== '') {
          const parsedEst = Number(rawEstId);
          if (!Number.isInteger(parsedEst) || parsedEst <= 0) {
            return c.json({ error: 'estudianteId inválido.' }, 400);
          }
          targetEstudianteId = parsedEst;
        }

        const rawPaginas = formData.get('paginas');
        if (rawPaginas) paginas = Number(rawPaginas) || undefined;

        const fileEntry = formData.get('archivo') ?? formData.get('file');
        if (!fileEntry || typeof fileEntry === 'string') {
          return c.json({ error: 'Falta el archivo PDF en el formulario.' }, 400);
        }
        nombreArchivo = safeFileName(String(formData.get('nombreArchivo') ?? fileEntry.name ?? 'documento.pdf'));
        const buf = await fileEntry.arrayBuffer();
        pdfBytes = new Uint8Array(buf);
      } else {
        const body = await c.req.json().catch(() => null);
        const parsed = documentoJsonSchema.safeParse(body);
        if (!parsed.success) {
          return c.json({ error: 'Datos de documento inválidos.', detalles: parsed.error.flatten() }, 400);
        }
        tipoDocumento = parsed.data.tipoDocumento ?? parsed.data.tipo ?? 'OTRO';
        nombreArchivo = safeFileName(parsed.data.nombreArchivo);
        paginas = parsed.data.paginas;
        targetEstudianteId = parsed.data.estudianteId;
        pdfBytes = base64ToUint8Array(parsed.data.pdfBase64);
      }

      if (!pdfBytes || pdfBytes.length === 0) {
        return c.json({ error: 'El archivo PDF está vacío o codificado incorrectamente.' }, 400);
      }
      if (pdfBytes.length > MAX_PDF_BYTES) {
        return c.json({ error: 'El PDF supera el tamaño máximo permitido de 5 MB.' }, 413);
      }
      if (!hasPdfMagicBytes(pdfBytes)) {
        return c.json(
          { error: 'Archivo rechazado: el contenido no corresponde a un PDF válido (%PDF-).' },
          400,
        );
      }

      // Resolver propietario del documento
      let estudianteId: number;
      if (user.rol === 'ESTUDIANTE') {
        const own = await c.env.DB.prepare(
          `SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
        )
          .bind(user.userId)
          .first<{ id: number }>();
        if (!own) return c.json({ error: 'Tu usuario no tiene un legajo estudiantil vinculado.' }, 404);
        if (targetEstudianteId && targetEstudianteId !== own.id) {
          return c.json({ error: 'No podés subir documentos en el legajo de otro estudiante.' }, 403);
        }
        estudianteId = own.id;

        // Bloquear reenvío si el estudiante ya tiene un documento APROBADO del mismo tipo
        const alreadyApproved = await c.env.DB.prepare(
          `SELECT id FROM documentos_estudiante
           WHERE estudiante_id = ? AND tipo = ? AND estado_validacion = 'APROBADO'
           LIMIT 1`,
        )
          .bind(estudianteId, tipoDocumento)
          .first<{ id: number }>();
        if (alreadyApproved) {
          return c.json(
            {
              error:
                'Este documento ya fue aprobado por Secretaría y no puede volver a enviarse ni reemplazarse.',
            },
            409,
          );
        }
      } else {
        if (!targetEstudianteId) {
          return c.json({ error: 'Indicá estudianteId para cargar el documento.' }, 400);
        }
        const exists = await c.env.DB.prepare(`SELECT id FROM estudiantes WHERE id = ? LIMIT 1`)
          .bind(targetEstudianteId)
          .first<{ id: number }>();
        if (!exists) return c.json({ error: 'Estudiante no encontrado.' }, 404);
        estudianteId = targetEstudianteId;
      }

      const existingDocsCount = await c.env.DB.prepare(
        `SELECT COUNT(*) AS c FROM documentos_estudiante WHERE estudiante_id = ?`,
      )
        .bind(estudianteId)
        .first<{ c: number }>();
      if ((existingDocsCount?.c ?? 0) >= SECURITY_LIMITS.maxDocsPerEstudiante) {
        return c.json(
          {
            error: `Se alcanzó el límite máximo de ${SECURITY_LIMITS.maxDocsPerEstudiante} PDFs en el legajo estudiantil.`,
          },
          400,
        );
      }

      let storageMode: 'D1' | 'R2' = 'D1';
      let r2Key: string | null = null;
      let archivoBase64: string | null = null;

      if (c.env.DOCS_BUCKET) {
        storageMode = 'R2';
        r2Key = `pdfs/legajos/${estudianteId}/${Date.now()}-${nombreArchivo}`;
        await c.env.DOCS_BUCKET.put(r2Key, pdfBytes, {
          httpMetadata: { contentType: 'application/pdf' },
        });
      } else {
        storageMode = 'D1';
        archivoBase64 = uint8ArrayToBase64(pdfBytes);
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO documentos_estudiante
         (estudiante_id, tipo, nombre_archivo, mime_type, tamano_bytes, storage_mode, archivo_base64, r2_key, estado_validacion, subido_por)
         VALUES (?, ?, ?, 'application/pdf', ?, ?, ?, ?, 'PENDIENTE', ?)`,
      )
        .bind(
          estudianteId,
          tipoDocumento,
          nombreArchivo,
          pdfBytes.length,
          storageMode,
          archivoBase64,
          r2Key,
          user.userId,
        )
        .run();

      const id = Number(ins.meta.last_row_id);
      await writeAudit(c, {
        accion: 'SUBIR_DOCUMENTO',
        entidad: 'documentos_estudiante',
        entidadId: id,
        detalle: {
          estudianteId,
          tipo: tipoDocumento,
          nombreArchivo,
          tamanoBytes: pdfBytes.length,
          storageMode,
          paginas: paginas ?? null,
        },
      });

      return c.json(
        {
          ok: true,
          id,
          estudianteId,
          tipo: tipoDocumento,
          nombreArchivo,
          tamanoBytes: pdfBytes.length,
          storageMode,
          estadoValidacion: 'PENDIENTE',
        },
        201,
      );
    },
  );

  app.get(
    '/api/documentos/:id/archivo',
    requireAnyPermission(['documentos:subir', 'documentos:ver_todos']),
    async (c) => {
      const user = c.get('user')!;
      const docId = Number(c.req.param('id'));
      if (!Number.isInteger(docId) || docId <= 0) {
        return c.json({ error: 'ID de documento inválido.' }, 400);
      }

      const doc = await c.env.DB.prepare(
        `SELECT d.*, e.usuario_id AS estudiante_usuario_id
         FROM documentos_estudiante d
         JOIN estudiantes e ON e.id = d.estudiante_id
         WHERE d.id = ? LIMIT 1`,
      )
        .bind(docId)
        .first<{
          id: number;
          estudiante_id: number;
          estudiante_usuario_id: number | null;
          nombre_archivo: string;
          mime_type: string;
          storage_mode: 'D1' | 'R2';
          archivo_base64: string | null;
          r2_key: string | null;
        }>();

      if (!doc) return c.json({ error: 'Documento no encontrado.' }, 404);

      if (user.rol === 'ESTUDIANTE' && doc.estudiante_usuario_id !== user.userId) {
        return c.json({ error: 'No tenés permiso para acceder a este documento.' }, 403);
      }

      if (doc.storage_mode === 'R2' && doc.r2_key && c.env.DOCS_BUCKET) {
        const obj = await c.env.DOCS_BUCKET.get(doc.r2_key);
        if (!obj) return c.json({ error: 'Archivo no encontrado en R2.' }, 404);
        const bytes = await obj.arrayBuffer();
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${safeFileName(doc.nombre_archivo)}"`,
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'X-Frame-Options': 'SAMEORIGIN',
            'Cache-Control': 'private, max-age=300',
          },
        });
      }

      if (!doc.archivo_base64) {
        return c.json({ error: 'El documento no tiene contenido binario almacenado.' }, 404);
      }

      const bytes = base64ToUint8Array(doc.archivo_base64);
      if (!bytes) return c.json({ error: 'Error al decodificar el archivo PDF.' }, 500);

      const responseBuffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;

      return new Response(responseBuffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="${safeFileName(doc.nombre_archivo)}"`,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Frame-Options': 'SAMEORIGIN',
          'Cache-Control': 'private, max-age=300',
        },
      });
    },
  );

  app.patch(
    '/api/documentos/:id/revision',
    requirePermission('documentos:validar'),
    async (c) => {
      const user = c.get('user')!;
      const docId = Number(c.req.param('id'));
      if (!Number.isInteger(docId) || docId <= 0) {
        return c.json({ error: 'ID de documento inválido.' }, 400);
      }

      const body = await c.req.json().catch(() => null);
      const parsed = revisionDocumentoSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de revisión inválidos.', detalles: parsed.error.flatten() }, 400);
      }

      const estadoFinal = parsed.data.estado ?? parsed.data.estadoValidacion;
      if (!estadoFinal) {
        return c.json({ error: 'Debés indicar estado (APROBADO, RECHAZADO u OBSERVADO).' }, 400);
      }
      const observacion =
        parsed.data.observacion ?? parsed.data.observacionSecretaria ?? null;

      const existing = await c.env.DB.prepare(
        `SELECT id, estudiante_id FROM documentos_estudiante WHERE id = ? LIMIT 1`,
      )
        .bind(docId)
        .first<{ id: number; estudiante_id: number }>();

      if (!existing) return c.json({ error: 'Documento no encontrado.' }, 404);

      await c.env.DB.prepare(
        `UPDATE documentos_estudiante
         SET estado_validacion = ?, observacion_secretaria = ?, revisado_por = ?,
             revisado_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(estadoFinal, observacion, user.userId, docId)
        .run();

      await writeAudit(c, {
        accion: 'REVISION_DOCUMENTO',
        entidad: 'documentos_estudiante',
        entidadId: docId,
        detalle: { estudianteId: existing.estudiante_id, estadoValidacion: estadoFinal, observacion },
      });

      return c.json({
        ok: true,
        id: docId,
        estadoValidacion: estadoFinal,
        observacionSecretaria: observacion,
      });
    },
  );

  // Eliminar documento del legajo (estudiante solo propios PENDIENTE/RECHAZADO; Secretaría/Admin cualquiera)
  app.delete('/api/documentos/:id', requireAuth(), async (c) => {
    const user = c.get('user')!;
    if (user.rol === 'AUDITORIA') return c.json({ error: 'Cuenta de solo lectura.' }, 403);
    const docId = Number.parseInt(c.req.param('id'), 10);
    const doc = await c.env.DB.prepare(
      `SELECT d.id, d.estudiante_id, d.estado_validacion, d.storage_mode, d.r2_key, e.usuario_id AS est_user_id
       FROM documentos_estudiante d
       JOIN estudiantes e ON e.id = d.estudiante_id
       WHERE d.id = ? LIMIT 1`,
    )
      .bind(docId)
      .first<{
        id: number;
        estudiante_id: number;
        estado_validacion: string;
        storage_mode: string;
        r2_key: string | null;
        est_user_id: number | null;
      }>();
    if (!doc) return c.json({ error: 'Documento no encontrado.' }, 404);

    if (user.rol === 'ESTUDIANTE') {
      if (doc.est_user_id !== user.userId) {
        return c.json({ error: 'No podés eliminar documentos de otro estudiante.' }, 403);
      }
      if (doc.estado_validacion === 'APROBADO') {
        return c.json({ error: 'No podés eliminar un documento ya aprobado por Secretaría.' }, 409);
      }
    } else if (user.rol !== 'ADMIN' && user.rol !== 'SECRETARIA') {
      return c.json({ error: 'Permisos insuficientes.' }, 403);
    }

    if (doc.storage_mode === 'R2' && doc.r2_key && c.env.DOCS_BUCKET) {
      await c.env.DOCS_BUCKET.delete(doc.r2_key).catch(() => {});
    }
    await c.env.DB.prepare(`DELETE FROM documentos_estudiante WHERE id = ?`).bind(docId).run();
    await writeAudit(c, {
      accion: 'BAJA_DOCUMENTO_LEGAJO',
      entidad: 'documentos_estudiante',
      entidadId: docId,
      detalle: { estudianteId: doc.estudiante_id, estadoAnterior: doc.estado_validacion },
    });
    return c.json({ ok: true, id: docId });
  });

  /* ---------------------------------------------------------------- */
  /* Administración: usuarios, roles, cátedras, parejas pedagógicas   */
  /* ---------------------------------------------------------------- */
  app.get('/api/admin/usuarios', requirePermission('usuarios:gestionar'), async (c) => {
    await ensureUserRbacTables(c.env.DB);
    const [usersRes, extraRolesRes, userPermsRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, email, nombre, rol, activo, avatar_url, created_at, updated_at
         FROM usuarios
         ORDER BY rol ASC, nombre ASC`,
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(`SELECT usuario_id, rol FROM usuario_roles`).all<{
        usuario_id: number;
        rol: RolUsuario;
      }>(),
      c.env.DB.prepare(
        `SELECT usuario_id, COUNT(*) AS cnt FROM usuario_permisos GROUP BY usuario_id`,
      ).all<{ usuario_id: number; cnt: number }>(),
    ]);

    const rolesMap = new Map<number, RolUsuario[]>();
    for (const r of extraRolesRes.results ?? []) {
      const list = rolesMap.get(r.usuario_id) ?? [];
      list.push(r.rol);
      rolesMap.set(r.usuario_id, list);
    }
    const overridesCountMap = new Map<number, number>();
    for (const p of userPermsRes.results ?? []) {
      overridesCountMap.set(p.usuario_id, Number(p.cnt ?? 0));
    }

    const usuarios = (usersRes.results ?? []).map((u) => {
      const uid = Number(u.id);
      const primaryRol = u.rol as RolUsuario;
      const rolesExtra = (rolesMap.get(uid) ?? []).filter((r) => r !== primaryRol);
      return {
        ...u,
        rolesExtra,
        overridesCount: overridesCountMap.get(uid) ?? 0,
      };
    });

    return c.json({ usuarios });
  });

  app.get(
    '/api/admin/usuarios/:id/accesos',
    requireAnyPermission(['usuarios:gestionar', 'rbac:gestionar']),
    async (c) => {
      const targetId = Number(c.req.param('id'));
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return c.json({ error: 'ID de usuario inválido.' }, 400);
      }
      await ensureUserRbacTables(c.env.DB);
      const usuario = await c.env.DB.prepare(
        `SELECT id, email, nombre, rol, activo FROM usuarios WHERE id = ? LIMIT 1`,
      )
        .bind(targetId)
        .first<{ id: number; email: string; nombre: string; rol: RolUsuario; activo: number }>();
      if (!usuario) return c.json({ error: 'Usuario no encontrado.' }, 404);

      const [extraRolesRes, userOverridesRes, roleOverridesRes, effective] = await Promise.all([
        c.env.DB.prepare(`SELECT rol FROM usuario_roles WHERE usuario_id = ?`)
          .bind(targetId)
          .all<{ rol: RolUsuario }>(),
        c.env.DB.prepare(`SELECT permiso, habilitado FROM usuario_permisos WHERE usuario_id = ?`)
          .bind(targetId)
          .all<{ permiso: string; habilitado: number }>(),
        c.env.DB.prepare(`SELECT rol, permiso, habilitado FROM rbac_rol_permisos`).all<RbacOverrideRow>(),
        getEffectivePermissionsForUser(c.env.DB, targetId, usuario.rol),
      ]);

      const rolesExtra = (extraRolesRes.results ?? [])
        .map((r) => r.rol)
        .filter((r) => r !== usuario.rol);
      const allRoles: RolUsuario[] = [usuario.rol, ...rolesExtra];
      const matrix = mergeMatrixWithOverrides(roleOverridesRes.results ?? []);
      const permisosPorRoles: string[] = [];
      for (const code of ALL_PERMISO_CODIGOS) {
        if (allRoles.some((r) => matrix[r]?.[code])) permisosPorRoles.push(code);
      }

      const overrides: Record<string, boolean> = {};
      for (const ov of userOverridesRes.results ?? []) {
        overrides[ov.permiso] = ov.habilitado === 1;
      }

      return c.json({
        usuario: {
          id: usuario.id,
          email: usuario.email,
          nombre: usuario.nombre,
          rol: usuario.rol,
          activo: usuario.activo === 1,
        },
        rolesExtra,
        roles: effective.roles,
        permisosPorRoles,
        overrides,
        permisosEfectivos: Array.from(effective.permisos),
      });
    },
  );

  app.put(
    '/api/admin/usuarios/:id/accesos',
    requireAnyPermission(['usuarios:gestionar', 'rbac:gestionar']),
    async (c) => {
      const targetId = Number(c.req.param('id'));
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return c.json({ error: 'ID de usuario inválido.' }, 400);
      }
      const body = await c.req.json().catch(() => null);
      const parsed = actualizarAccesosUsuarioSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de accesos inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      await ensureUserRbacTables(c.env.DB);
      const usuario = await c.env.DB.prepare(
        `SELECT id, email, nombre, rol FROM usuarios WHERE id = ? LIMIT 1`,
      )
        .bind(targetId)
        .first<{ id: number; email: string; nombre: string; rol: RolUsuario }>();
      if (!usuario) return c.json({ error: 'Usuario no encontrado.' }, 404);

      const rolesExtra = Array.from(new Set(parsed.data.rolesExtra)).filter(
        (r) => r !== usuario.rol,
      );
      const validOverrides = parsed.data.overrides.filter((o) =>
        PERMISO_BY_CODIGO.has(o.permiso as PermisoCodigo),
      );

      // Reemplazar roles secundarios y overrides del usuario de forma limpia
      await c.env.DB.prepare(`DELETE FROM usuario_roles WHERE usuario_id = ?`).bind(targetId).run();
      for (const r of rolesExtra) {
        await c.env.DB.prepare(`INSERT INTO usuario_roles (usuario_id, rol) VALUES (?, ?)`)
          .bind(targetId, r)
          .run();
      }

      const actor = c.get('user');
      await c.env.DB.prepare(`DELETE FROM usuario_permisos WHERE usuario_id = ?`)
        .bind(targetId)
        .run();
      for (const ov of validOverrides) {
        await c.env.DB.prepare(
          `INSERT INTO usuario_permisos (usuario_id, permiso, habilitado, updated_by)
           VALUES (?, ?, ?, ?)`,
        )
          .bind(targetId, ov.permiso, ov.habilitado ? 1 : 0, actor?.userId ?? null)
          .run();
      }

      const effective = await getEffectivePermissionsForUser(c.env.DB, targetId, usuario.rol);

      await writeAudit(c, {
        accion: 'ACTUALIZAR_ACCESOS_USUARIO',
        entidad: 'usuarios',
        entidadId: targetId,
        detalle: {
          email: usuario.email,
          rolPrimario: usuario.rol,
          rolesExtra,
          overridesCount: validOverrides.length,
        },
      });

      return c.json({
        ok: true,
        roles: effective.roles,
        rolesExtra,
        permisosEfectivos: Array.from(effective.permisos),
      });
    },
  );

  app.patch('/api/admin/usuarios/:id/rol', requirePermission('usuarios:gestionar'), async (c) => {
    const targetId = Number(c.req.param('id'));
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return c.json({ error: 'ID de usuario inválido.' }, 400);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = actualizarRolSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Rol inválido.', detalles: parsed.error.flatten() }, 400);
    }

    const existing = await c.env.DB.prepare(
      `SELECT id, email, rol, activo FROM usuarios WHERE id = ? LIMIT 1`,
    )
      .bind(targetId)
      .first<{ id: number; email: string; rol: string; activo: number }>();

    if (!existing) return c.json({ error: 'Usuario no encontrado.' }, 404);

    const currentUser = c.get('user')!;
    const nextActivo =
      parsed.data.activo !== undefined ? (parsed.data.activo ? 1 : 0) : existing.activo;

    // Guardrail anti-lockout: no auto-degradarse ni dejar al sistema sin ningún ADMIN activo
    if (currentUser.userId === targetId && (parsed.data.rol !== 'ADMIN' || nextActivo === 0)) {
      return c.json({ error: 'No podés quitarte tu propio rol de Administrador ni desactivar tu cuenta.' }, 400);
    }
    if (existing.rol === 'ADMIN' && existing.activo === 1 && (parsed.data.rol !== 'ADMIN' || nextActivo === 0)) {
      const admCount = await c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM usuarios WHERE rol = 'ADMIN' AND activo = 1`,
      ).first<{ cnt: number }>();
      if (Number(admCount?.cnt ?? 0) <= 1) {
        return c.json({ error: 'No se puede degradar ni desactivar al último administrador activo.' }, 409);
      }
    }

    await c.env.DB.prepare(
      `UPDATE usuarios SET rol = ?, activo = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
    )
      .bind(parsed.data.rol, nextActivo, targetId)
      .run();

    await writeAudit(c, {
      accion: 'CAMBIO_ROL_USUARIO',
      entidad: 'usuarios',
      entidadId: targetId,
      detalle: { email: existing.email, rolAnterior: existing.rol, rolNuevo: parsed.data.rol, activo: nextActivo === 1 },
    });

    return c.json({ ok: true, id: targetId, rol: parsed.data.rol, activo: nextActivo === 1 });
  });

  app.get('/api/admin/catedras', requireRoles(['ADMIN', 'SECRETARIA', 'AUDITORIA']), async (c) => {
    const [catRes, docRes, perfilesRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT cat.*, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                m.numero AS materia_numero, m.nombre AS materia_nombre,
                m.cantidad_docentes AS docentes_requeridos
         FROM catedras cat
         JOIN planes_estudio p ON p.id = cat.plan_id
         JOIN materias m ON m.id = cat.materia_id
         ORDER BY cat.ciclo_lectivo DESC, p.nombre ASC, m.numero ASC`,
      ).all(),
      c.env.DB.prepare(
        `SELECT cd.catedra_id, cd.docente_perfil_id, cd.rol_en_catedra,
                dp.apellido, dp.nombre, dp.email_contacto
         FROM catedra_docentes cd
         JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
         ORDER BY dp.apellido ASC`,
      ).all(),
      c.env.DB.prepare(
        `SELECT id, usuario_id, apellido, nombre, titulo_habilitante, email_contacto
         FROM docentes_perfil
         ORDER BY apellido ASC, nombre ASC`,
      ).all(),
    ]);

    const docsByCat = new Map<number, Array<Record<string, unknown>>>();
    for (const d of (docRes.results ?? []) as Array<Record<string, unknown>>) {
      const cid = Number(d.catedra_id);
      const arr = docsByCat.get(cid);
      if (arr) arr.push(d);
      else docsByCat.set(cid, [d]);
    }

    return c.json({
      catedras: (catRes.results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        const equipo = (docsByCat.get(Number(row.id)) ?? []).map((d) => ({
          ...d,
          id: Number(d.docente_perfil_id),
          docentePerfilId: Number(d.docente_perfil_id),
          nombreCompleto: `${d.apellido ?? ''}, ${d.nombre ?? ''}`.replace(/^,\s*|,\s*$/g, ''),
          rolEnCatedra: String(d.rol_en_catedra ?? 'TITULAR'),
        }));
        return {
          ...row,
          id: Number(row.id),
          planId: Number(row.plan_id),
          planCodigo: String(row.plan_codigo ?? ''),
          planNombre: String(row.plan_nombre ?? ''),
          materiaId: Number(row.materia_id),
          materiaNumero: Number(row.materia_numero ?? 0),
          materiaNombre: String(row.materia_nombre ?? ''),
          cicloLectivo: Number(row.ciclo_lectivo ?? 0),
          cuatrimestre: String(row.cuatrimestre ?? 'ANUAL'),
          comision: String(row.comision ?? 'A'),
          horario: (row.horario as string | null) ?? null,
          aula: (row.aula as string | null) ?? null,
          classroomCode: (row.classroom_code as string | null) ?? null,
          activa: Number(row.activa ?? 1) === 1,
          parejaPedagogica: equipo.length > 1 || Number(row.docentes_requeridos ?? 1) > 1,
          docentes: equipo,
        };
      }),
      docentesDisponibles: perfilesRes.results ?? [],
    });
  });

  app.post('/api/admin/catedras', requirePermission('catedras:administrar'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = crearCatedraSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de cátedra inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    let planId = d.planId;
    let materiaId = d.materiaId;

    if (!planId && d.planCodigo) {
      const pl = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
        .bind(d.planCodigo)
        .first<{ id: number }>();
      if (!pl) return c.json({ error: 'Plan no encontrado.' }, 404);
      planId = pl.id;
    }
    if (!materiaId && planId && d.materiaNumero) {
      const m = await c.env.DB.prepare(
        `SELECT id FROM materias WHERE plan_id = ? AND numero = ? LIMIT 1`,
      )
        .bind(planId, d.materiaNumero)
        .first<{ id: number }>();
      if (!m) return c.json({ error: 'Materia no encontrada.' }, 404);
      materiaId = m.id;
    }
    if (!planId || !materiaId) {
      return c.json({ error: 'Indicá planId/planCodigo y materiaId/materiaNumero.' }, 400);
    }

    const ins = await c.env.DB.prepare(
      `INSERT INTO catedras (plan_id, materia_id, ciclo_lectivo, cuatrimestre, comision, horario, aula, classroom_code, activa)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
      .bind(
        planId,
        materiaId,
        d.cicloLectivo,
        d.cuatrimestre,
        d.comision,
        d.horario ?? null,
        d.aula ?? null,
        d.classroomCode ?? null,
      )
      .run();

    const id = Number(ins.meta.last_row_id);
    await writeAudit(c, {
      accion: 'CREAR_CATEDRA',
      entidad: 'catedras',
      entidadId: id,
      detalle: { planId, materiaId, cicloLectivo: d.cicloLectivo, comision: d.comision },
    });

    return c.json({ ok: true, id }, 201);
  });

  app.post('/api/admin/catedras/:id/docentes', requirePermission('catedras:administrar'), async (c) => {
    const catedraId = Number(c.req.param('id'));
    if (!Number.isInteger(catedraId) || catedraId <= 0) {
      return c.json({ error: 'ID de cátedra inválido.' }, 400);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = asignarDocenteCatedraSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos inválidos.', detalles: parsed.error.flatten() }, 400);
    }

    const existsCat = await c.env.DB.prepare(`SELECT id FROM catedras WHERE id = ? LIMIT 1`)
      .bind(catedraId)
      .first<{ id: number }>();
    if (!existsCat) return c.json({ error: 'Cátedra no encontrada.' }, 404);

    const existsDoc = await c.env.DB.prepare(`SELECT id FROM docentes_perfil WHERE id = ? LIMIT 1`)
      .bind(parsed.data.docentePerfilId)
      .first<{ id: number }>();
    if (!existsDoc) return c.json({ error: 'Perfil docente no encontrado.' }, 404);

    await ensureRolesCatedraTable(c.env.DB);
    const rolRow = await c.env.DB.prepare(
      `SELECT codigo FROM roles_catedra WHERE UPPER(codigo) = UPPER(?) AND activo = 1 LIMIT 1`,
    )
      .bind(parsed.data.rolEnCatedra.trim())
      .first<{ codigo: string }>();
    if (!rolRow) {
      return c.json(
        { error: `El rol de cátedra "${parsed.data.rolEnCatedra}" no existe o está inactivo.` },
        400,
      );
    }

    await c.env.DB.prepare(
      `INSERT INTO catedra_docentes (catedra_id, docente_perfil_id, rol_en_catedra)
       VALUES (?, ?, ?)
       ON CONFLICT(catedra_id, docente_perfil_id) DO UPDATE SET rol_en_catedra = excluded.rol_en_catedra`,
    )
      .bind(catedraId, parsed.data.docentePerfilId, rolRow.codigo)
      .run();

    await writeAudit(c, {
      accion: 'ASIGNAR_DOCENTE_CATEDRA',
      entidad: 'catedra_docentes',
      entidadId: catedraId,
      detalle: { docentePerfilId: parsed.data.docentePerfilId, rolEnCatedra: rolRow.codigo },
    });

    return c.json(
      { ok: true, catedraId, docentePerfilId: parsed.data.docentePerfilId, rolEnCatedra: rolRow.codigo },
      201,
    );
  });

  app.delete('/api/admin/catedras/:id/docentes/:docenteId', requirePermission('catedras:administrar'), async (c) => {
    const catedraId = Number(c.req.param('id'));
    const docenteId = Number(c.req.param('docenteId'));
    if (!Number.isInteger(catedraId) || !Number.isInteger(docenteId)) {
      return c.json({ error: 'Identificadores inválidos.' }, 400);
    }

    await c.env.DB.prepare(
      `DELETE FROM catedra_docentes WHERE catedra_id = ? AND docente_perfil_id = ?`,
    )
      .bind(catedraId, docenteId)
      .run();

    await writeAudit(c, {
      accion: 'DESVINCULAR_DOCENTE_CATEDRA',
      entidad: 'catedra_docentes',
      entidadId: catedraId,
      detalle: { docentePerfilId: docenteId },
    });

    return c.json({ ok: true });
  });

  /* ---------------------------------------------------------------- */
  /* Importador idempotente desde navegador (ADMIN ONLY)              */
  /* ---------------------------------------------------------------- */
  app.post('/api/admin/seed-import', requirePermission('sistema:seed_y_backup'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = seedImportRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Payload de importación inválido.', detalles: parsed.error.flatten() },
        400,
      );
    }

    const { mode, source, estudiantes, inscripciones, calificaciones, rbacPermisos } = parsed.data;
    const advertencias: string[] = [];

    // Validar reglas RBAC incluidas en la seed (si existen)
    let rbacPermisosOmitidos = 0;
    const validRbacPermisos: Array<{ rol: RolRBAC; permiso: PermisoCodigo; habilitado: boolean }> = [];
    for (const r of rbacPermisos) {
      const code = r.permiso as PermisoCodigo;
      if (!PERMISO_BY_CODIGO.has(code)) {
        rbacPermisosOmitidos += 1;
        advertencias.push(`Permiso RBAC desconocido omitido: "${r.permiso}" (${r.rol}).`);
        continue;
      }
      const lock = getPermissionLockState(r.rol, code);
      if (lock.locked && r.habilitado !== lock.forcedValue) {
        rbacPermisosOmitidos += 1;
        advertencias.push(
          `Permiso RBAC protegido por guardrail omitido (${r.rol} · ${code}): ${lock.reason ?? ''}`,
        );
        continue;
      }
      if (!lock.locked) {
        validRbacPermisos.push({ rol: r.rol, permiso: code, habilitado: r.habilitado });
      }
    }

    // Cargar catálogos de planes y materias en memoria para máxima velocidad en D1
    const [planesRes, materiasRes, existingEstRes] = await Promise.all([
      c.env.DB.prepare(`SELECT id, codigo FROM planes_estudio`).all<{ id: number; codigo: string }>(),
      c.env.DB.prepare(`SELECT id, plan_id, numero FROM materias`).all<{
        id: number;
        plan_id: number;
        numero: number;
      }>(),
      c.env.DB.prepare(`SELECT id, dni FROM estudiantes`).all<{ id: number; dni: string }>(),
    ]);

    const planIdByCodigo = new Map<string, number>();
    for (const p of planesRes.results ?? []) {
      planIdByCodigo.set(p.codigo, p.id);
    }

    const materiaIdByPlanAndNum = new Map<string, number>();
    for (const m of materiasRes.results ?? []) {
      materiaIdByPlanAndNum.set(`${m.plan_id}:${m.numero}`, m.id);
    }

    const estIdByDni = new Map<string, number>();
    for (const e of existingEstRes.results ?? []) {
      estIdByDni.set(normalizeDni(e.dni), e.id);
    }

    const porCarrera: Record<string, { inscripciones: number; calificaciones: number }> = {};
    const touchCarrera = (codigo: string) => {
      if (!porCarrera[codigo]) porCarrera[codigo] = { inscripciones: 0, calificaciones: 0 };
      return porCarrera[codigo];
    };

    // Validación de estudiantes
    let estudiantesNuevos = 0;
    let estudiantesExistentes = 0;
    const seenBatchDnis = new Set<string>();
    const validEstudiantes: typeof estudiantes = [];

    for (const e of estudiantes) {
      const dni = normalizeDni(e.dni);
      if (dni.length < 6) {
        advertencias.push(`DNI inválido omitido: "${e.dni}" (${e.apellido}, ${e.nombre}).`);
        continue;
      }
      if (seenBatchDnis.has(dni)) continue;
      seenBatchDnis.add(dni);
      validEstudiantes.push({ ...e, dni });
      if (estIdByDni.has(dni)) estudiantesExistentes += 1;
      else estudiantesNuevos += 1;
    }

    // Validación de inscripciones
    const validInscripciones: Array<
      (typeof inscripciones)[number] & { dniNorm: string; planId: number }
    > = [];
    for (const insc of inscripciones) {
      const dniNorm = normalizeDni(insc.dni);
      const planId = planIdByCodigo.get(insc.planCodigo);
      if (!planId) {
        advertencias.push(`Plan desconocido en inscripción: "${insc.planCodigo}" (DNI ${dniNorm}).`);
        continue;
      }
      if (dniNorm.length < 6) {
        advertencias.push(`DNI inválido en inscripción: "${insc.dni}".`);
        continue;
      }
      validInscripciones.push({ ...insc, dniNorm, planId });
      touchCarrera(insc.planCodigo).inscripciones += 1;
    }

    // Validación de calificaciones contra RAM
    let calificacionesOmitidas = 0;
    const validCalificaciones: Array<{
      dniNorm: string;
      planCodigo: string;
      planId: number;
      materiaId: number;
      materiaNumero: number;
      instancia: InstanciaCalificacion;
      condicion: CondicionCalificacion;
      nota: number | null;
      ausente: boolean;
      fecha: string | null;
      libroFolio: string | null;
      resolucionEquivalencia: string | null;
      observaciones: string | null;
    }> = [];

    for (const cal of calificaciones) {
      const dniNorm = normalizeDni(cal.dni);
      const planId = planIdByCodigo.get(cal.planCodigo);
      if (!planId) {
        calificacionesOmitidas += 1;
        advertencias.push(`Plan desconocido en calificación: "${cal.planCodigo}" (DNI ${dniNorm}).`);
        continue;
      }
      const materiaId = materiaIdByPlanAndNum.get(`${planId}:${cal.materiaNumero}`);
      if (!materiaId) {
        calificacionesOmitidas += 1;
        advertencias.push(
          `Materia N° ${cal.materiaNumero} inexistente en plan "${cal.planCodigo}" (DNI ${dniNorm}).`,
        );
        continue;
      }

      const check = validarCalificacionRAM({
        condicion: cal.condicion,
        nota: cal.nota ?? null,
        ausente: cal.ausente,
        instancia: cal.instancia,
        resolucionEquivalencia: cal.resolucionEquivalencia ?? null,
        fecha: cal.fecha ?? undefined,
      });

      if (!check.valido || !check.normalizado) {
        calificacionesOmitidas += 1;
        advertencias.push(
          `Calificación rechazada por RAM (${dniNorm}, ${cal.planCodigo} UC ${cal.materiaNumero}): ${check.errores.join(' ')}`,
        );
        continue;
      }

      const fechaNorm = cal.fecha && isValidIsoDate(cal.fecha) ? cal.fecha : null;
      if (cal.fecha && !fechaNorm) {
        advertencias.push(
          `Fecha inválida normalizada a null (${cal.fecha}) en ${dniNorm} ${cal.planCodigo} UC ${cal.materiaNumero}.`,
        );
      }

      validCalificaciones.push({
        dniNorm,
        planCodigo: cal.planCodigo,
        planId,
        materiaId,
        materiaNumero: cal.materiaNumero,
        instancia: check.normalizado.instancia,
        condicion: check.normalizado.condicion,
        nota: check.normalizado.nota,
        ausente: check.normalizado.ausente,
        fecha: fechaNorm,
        libroFolio: cal.libroFolio ?? null,
        resolucionEquivalencia: check.normalizado.resolucionEquivalencia,
        observaciones: cal.observaciones ?? null,
      });
      touchCarrera(cal.planCodigo).calificaciones += 1;
    }

    if (mode === 'dry-run') {
      const existingInscRes = await c.env.DB.prepare(
        `SELECT estudiante_id, plan_id FROM inscripciones_carrera`,
      ).all<{ estudiante_id: number; plan_id: number }>();
      const existingInscSet = new Set(
        (existingInscRes.results ?? []).map((r) => `${r.estudiante_id}:${r.plan_id}`),
      );
      let inscripcionesNuevas = 0;
      const batchInscSet = new Set<string>();
      for (const i of validInscripciones) {
        const keyEst = estIdByDni.get(i.dniNorm);
        const batchKey = `${i.dniNorm}:${i.planId}`;
        if (batchInscSet.has(batchKey)) continue;
        batchInscSet.add(batchKey);
        if (!keyEst || !existingInscSet.has(`${keyEst}:${i.planId}`)) {
          inscripcionesNuevas += 1;
        }
      }

      return c.json({
        mode: 'dry-run',
        valid: calificacionesOmitidas === 0 && rbacPermisosOmitidos === 0,
        resumen: {
          estudiantesNuevos,
          estudiantesExistentes,
          inscripcionesNuevas,
          calificacionesValidas: validCalificaciones.length,
          calificacionesOmitidas,
          rbacPermisosValidos: validRbacPermisos.length,
          rbacPermisosOmitidos,
          porCarrera,
        },
        advertencias: advertencias.slice(0, 200),
        advertenciasTotal: advertencias.length,
      });
    }

    // MODO APPLY (idempotente)
    let estudiantesInsertados = 0;
    let estudiantesActualizados = 0;
    let inscripcionesInsertadas = 0;
    let inscripcionesOmitidas = 0;
    let calificacionesInsertadas = 0;
    let calificacionesOmitidasDuplicadas = 0;

    // 1) Upsert estudiantes por DNI
    for (const e of validEstudiantes) {
      const existingId = estIdByDni.get(e.dni);
      if (existingId) {
        await c.env.DB.prepare(
          `UPDATE estudiantes
           SET apellido = ?, nombre = ?,
               fecha_nacimiento = COALESCE(?, fecha_nacimiento),
               ciudad_nacimiento = COALESCE(?, ciudad_nacimiento),
               provincia_nacimiento = COALESCE(?, provincia_nacimiento),
               pais_nacimiento = COALESCE(?, pais_nacimiento),
               email_contacto = COALESCE(?, email_contacto),
               telefono = COALESCE(?, telefono),
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE id = ?`,
        )
          .bind(
            e.apellido,
            e.nombre,
            e.fechaNacimiento ?? null,
            e.ciudadNacimiento ?? null,
            e.provinciaNacimiento ?? null,
            e.paisNacimiento ?? null,
            e.emailContacto ?? null,
            e.telefono ?? null,
            existingId,
          )
          .run();
        estudiantesActualizados += 1;
      } else {
        const res = await c.env.DB.prepare(
          `INSERT INTO estudiantes
           (dni, apellido, nombre, fecha_nacimiento, ciudad_nacimiento, provincia_nacimiento, pais_nacimiento,
            email_contacto, telefono, condicion_ingreso, trayecto_introductorio, es_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        )
          .bind(
            e.dni,
            e.apellido,
            e.nombre,
            e.fechaNacimiento ?? null,
            e.ciudadNacimiento ?? null,
            e.provinciaNacimiento ?? null,
            e.paisNacimiento ?? 'Argentina',
            e.emailContacto ?? null,
            e.telefono ?? null,
            e.condicionIngreso ?? 'SECUNDARIO_COMPLETO',
            e.trayectoIntroductorio === false ? 0 : 1,
          )
          .run();
        estIdByDni.set(e.dni, Number(res.meta.last_row_id));
        estudiantesInsertados += 1;
      }
    }

    // 2) Upsert inscripciones_carrera por (estudiante_id, plan_id)
    const inscCarreraRes = await c.env.DB.prepare(
      `SELECT id, estudiante_id, plan_id FROM inscripciones_carrera`,
    ).all<{ id: number; estudiante_id: number; plan_id: number }>();
    const inscIdByEstPlan = new Map<string, number>();
    for (const ic of inscCarreraRes.results ?? []) {
      inscIdByEstPlan.set(`${ic.estudiante_id}:${ic.plan_id}`, ic.id);
    }

    for (const i of validInscripciones) {
      const estId = estIdByDni.get(i.dniNorm);
      if (!estId) {
        inscripcionesOmitidas += 1;
        advertencias.push(`No se encontró estudiante para inscripción DNI ${i.dniNorm}.`);
        continue;
      }
      const key = `${estId}:${i.planId}`;
      if (inscIdByEstPlan.has(key)) {
        inscripcionesOmitidas += 1;
        continue;
      }
      const res = await c.env.DB.prepare(
        `INSERT INTO inscripciones_carrera (estudiante_id, plan_id, cohorte, estado, fecha_egreso, legajo_interno)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          estId,
          i.planId,
          i.cohorte,
          i.estado,
          i.fechaEgreso ?? null,
          i.legajoInterno ?? null,
        )
        .run();
      inscIdByEstPlan.set(key, Number(res.meta.last_row_id));
      inscripcionesInsertadas += 1;
    }

    // 3) Insertar calificaciones evitando duplicado exacto (estudiante_id, materia_id, instancia, condicion, nota, fecha)
    const user = c.get('user');
    for (const cal of validCalificaciones) {
      const estId = estIdByDni.get(cal.dniNorm);
      if (!estId) {
        calificacionesOmitidas += 1;
        continue;
      }
      const inscId = inscIdByEstPlan.get(`${estId}:${cal.planId}`);
      if (!inscId) {
        calificacionesOmitidas += 1;
        advertencias.push(
          `Calificación omitida: falta inscripción a ${cal.planCodigo} para DNI ${cal.dniNorm}.`,
        );
        continue;
      }

      const dup = await c.env.DB.prepare(
        `SELECT id FROM calificaciones
         WHERE estudiante_id = ?
           AND materia_id = ?
           AND instancia = ?
           AND condicion = ?
           AND (nota IS ? OR nota = ?)
           AND (fecha IS ? OR fecha = ?)
         LIMIT 1`,
      )
        .bind(
          estId,
          cal.materiaId,
          cal.instancia,
          cal.condicion,
          cal.nota,
          cal.nota,
          cal.fecha,
          cal.fecha,
        )
        .first<{ id: number }>();

      if (dup) {
        calificacionesOmitidasDuplicadas += 1;
        continue;
      }

      await c.env.DB.prepare(
        `INSERT INTO calificaciones
         (estudiante_id, inscripcion_carrera_id, plan_id, materia_id, instancia, condicion,
          nota, ausente, fecha, libro_folio, resolucion_equivalencia, observaciones, origen, cargada_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IMPORTACION_EXCEL', ?)`,
      )
        .bind(
          estId,
          inscId,
          cal.planId,
          cal.materiaId,
          cal.instancia,
          cal.condicion,
          cal.nota,
          cal.ausente ? 1 : 0,
          cal.fecha,
          cal.libroFolio,
          cal.resolucionEquivalencia,
          cal.observaciones,
          user?.userId ?? null,
        )
        .run();
      calificacionesInsertadas += 1;
    }

    let rbacPermisosAplicados = 0;
    if (validRbacPermisos.length > 0) {
      await ensureRbacTable(c.env.DB);
      for (const r of validRbacPermisos) {
        await c.env.DB.prepare(
          `INSERT INTO rbac_rol_permisos (rol, permiso, habilitado, updated_by, updated_at)
           VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
           ON CONFLICT(rol, permiso) DO UPDATE SET
             habilitado = excluded.habilitado,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`,
        )
          .bind(r.rol, r.permiso, r.habilitado ? 1 : 0, user?.userId ?? null)
          .run();
        rbacPermisosAplicados += 1;
      }
    }

    await writeAudit(c, {
      accion: 'IMPORTACION_SEED_DATA',
      entidad: 'sistema',
      entidadId: source ?? 'seed-import',
      detalle: {
        source: source ?? 'upload',
        estudiantesInsertados,
        estudiantesActualizados,
        inscripcionesInsertadas,
        inscripcionesOmitidas,
        calificacionesInsertadas,
        calificacionesOmitidasDuplicadas,
        calificacionesOmitidasInvalidas: calificacionesOmitidas,
        rbacPermisosAplicados,
        rbacPermisosOmitidos,
      },
    });

    return c.json({
      mode: 'apply',
      ok: true,
      estudiantesInsertados,
      estudiantesActualizados,
      inscripcionesInsertadas,
      inscripcionesOmitidas,
      calificacionesInsertadas,
      calificacionesOmitidasDuplicadas,
      calificacionesOmitidasInvalidas: calificacionesOmitidas,
      rbacPermisosAplicados,
      rbacPermisosOmitidos,
      porCarrera,
      advertencias: advertencias.slice(0, 200),
      advertenciasTotal: advertencias.length,
    });
  });

  /* ---------------------------------------------------------------- */
  /* Backup JSON completo de las 16 tablas (ADMIN ONLY)               */
  /* ---------------------------------------------------------------- */
  app.get('/api/admin/backup', requirePermission('sistema:seed_y_backup'), async (c) => {
    const includeFiles = c.req.query('includeFiles') !== 'false';
    const tablas: Record<string, unknown[]> = {};

    for (const table of ALL_TABLES) {
      if (table === 'documentos_estudiante' && !includeFiles) {
        const res = await c.env.DB.prepare(
          `SELECT id, estudiante_id, tipo, nombre_archivo, mime_type, tamano_bytes,
                  storage_mode, r2_key, estado_validacion, observacion_secretaria,
                  subido_por, revisado_por, revisado_at, created_at
           FROM documentos_estudiante`,
        ).all();
        tablas[table] = res.results ?? [];
      } else if (table === 'actas_final' && !includeFiles) {
        const res = await c.env.DB.prepare(
          `SELECT id, mesa_final_id, numero_acta, libro, folio, nombre_archivo,
                  mime_type, tamano_bytes, storage_mode, r2_key, observaciones, subido_por, created_at
           FROM actas_final`,
        ).all();
        tablas[table] = res.results ?? [];
      } else if (
        (table === 'programas_materia' ||
          table === 'catedra_documentos' ||
          table === 'documentos_portal') &&
        !includeFiles
      ) {
        const res = await c.env.DB.prepare(`SELECT * FROM ${table}`).all();
        tablas[table] = ((res.results ?? []) as Array<Record<string, unknown>>).map((row) => {
          const copy = { ...row };
          delete copy.archivo_base64;
          return copy;
        });
      } else if (table === 'google_calendar_sync') {
        // Nunca exportar refresh_token de Google OAuth en backups JSON
        const res = await c.env.DB.prepare(
          `SELECT usuario_id, google_email, calendar_id, calendar_name, alarma_minutos,
                  mode, last_synced_at, last_sync_count, updated_at
           FROM google_calendar_sync`,
        ).all();
        tablas[table] = res.results ?? [];
      } else if (table === 'calendario_feeds') {
        // Nunca exportar tokens secretos de suscripción .ics en backups JSON
        const res = await c.env.DB.prepare(
          `SELECT id, usuario_id, tipo, plan_id, alarma_minutos, created_at, updated_at
           FROM calendario_feeds`,
        ).all();
        tablas[table] = res.results ?? [];
      } else {
        const res = await c.env.DB.prepare(`SELECT * FROM ${table}`).all();
        tablas[table] = res.results ?? [];
      }
    }

    const fecha = todayIsoDate();
    await writeAudit(c, {
      accion: 'BACKUP_DESCARGADO',
      entidad: 'sistema',
      entidadId: fecha,
      detalle: { includeFiles, totalTablas: ALL_TABLES.length },
    });
    const payload = {
      app: 'SIGA 820',
      version: '1.0',
      exportedAt: new Date().toISOString(),
      includeFiles,
      tablas,
      conteos: Object.fromEntries(Object.entries(tablas).map(([k, v]) => [k, v.length])),
    };

    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="siga820-backup-${fecha}.json"`,
      },
    });
  });

  /* ---------------------------------------------------------------- */
  /* Seguridad RBAC — Matriz dinámica Rol × Permiso                   */
  /* ---------------------------------------------------------------- */
  app.get('/api/admin/rbac', requirePermission('rbac:gestionar'), async (c) => {
    await ensureRbacTable(c.env.DB);
    const [overridesRes, countsRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT rol, permiso, habilitado FROM rbac_rol_permisos`,
      ).all<RbacOverrideRow>(),
      c.env.DB.prepare(
        `SELECT rol, COUNT(*) AS cantidad FROM usuarios WHERE activo = 1 GROUP BY rol`,
      ).all<{ rol: RolRBAC; cantidad: number }>(),
    ]);

    const usuariosPorRol: Record<RolRBAC, number> = {
      ESTUDIANTE: 0,
      DOCENTE: 0,
      SECRETARIA: 0,
      ADMIN: 0,
      AUDITORIA: 0,
    };
    for (const r of countsRes.results ?? []) {
      if (r.rol in usuariosPorRol) usuariosPorRol[r.rol] = Number(r.cantidad);
    }

    const matriz = mergeMatrixWithOverrides(overridesRes.results ?? []);
    return c.json({
      categorias: RBAC_CATEGORIAS,
      permisos: RBAC_PERMISOS,
      roles: RBAC_ROLES_META,
      rolesOrder: RBAC_ROLES_ORDER,
      usuariosPorRol,
      matriz,
      locks: buildLockMap(),
      personalizaciones: (overridesRes.results ?? []).length,
    });
  });

  const rbacToggleSchema = z.object({
    rol: z.enum(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
    permiso: z.string().min(3).max(80),
    habilitado: z.boolean(),
  });

  app.put('/api/admin/rbac/toggle', requirePermission('rbac:gestionar'), async (c) => {
    await ensureRbacTable(c.env.DB);
    const body = await c.req.json().catch(() => null);
    const parsed = rbacToggleSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de permiso inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const { rol, permiso, habilitado } = parsed.data;
    const permCode = permiso as PermisoCodigo;
    if (!PERMISO_BY_CODIGO.has(permCode)) {
      return c.json({ error: `El permiso "${permiso}" no existe en el catálogo.` }, 400);
    }

    const lock = getPermissionLockState(rol, permCode);
    if (lock.locked) {
      return c.json({ error: lock.reason ?? 'Permiso protegido por guardrail de seguridad.' }, 400);
    }

    const user = c.get('user')!;
    await c.env.DB.prepare(
      `INSERT INTO rbac_rol_permisos (rol, permiso, habilitado, updated_by, updated_at)
       VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
       ON CONFLICT(rol, permiso) DO UPDATE SET
         habilitado = excluded.habilitado,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
      .bind(rol, permCode, habilitado ? 1 : 0, user.userId)
      .run();

    await writeAudit(c, {
      accion: 'RBAC_PERMISO_ACTUALIZADO',
      entidad: 'rbac_rol_permisos',
      entidadId: `${rol}:${permCode}`,
      detalle: { rol, permiso: permCode, habilitado },
    });

    return c.json({ ok: true, rol, permiso: permCode, habilitado });
  });

  app.post('/api/admin/rbac/reset', requirePermission('rbac:gestionar'), async (c) => {
    await ensureRbacTable(c.env.DB);
    await c.env.DB.prepare(`DELETE FROM rbac_rol_permisos`).run();

    await writeAudit(c, {
      accion: 'RBAC_RESET_DEFAULTS',
      entidad: 'rbac_rol_permisos',
      entidadId: 'ALL',
      detalle: { totalPermisos: ALL_PERMISO_CODIGOS.length },
    });

    return c.json({
      ok: true,
      matriz: mergeMatrixWithOverrides([]),
      personalizaciones: 0,
    });
  });

  /* ---------------------------------------------------------------- */
  /* Auditoría inmutable (ADMIN, SECRETARIA, AUDITORIA)               */
  /* ---------------------------------------------------------------- */
  app.get(
    '/api/auditoria',
    requirePermission('auditoria:ver'),
    async (c) => {
      const accion = (c.req.query('accion') ?? '').trim();
      const entidad = (c.req.query('entidad') ?? '').trim();
      const limit = Math.min(500, Math.max(1, Number.parseInt(c.req.query('limit') ?? '100', 10) || 100));

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (accion) {
        conditions.push(`a.accion = ?`);
        params.push(accion);
      }
      if (entidad) {
        conditions.push(`a.entidad = ?`);
        params.push(entidad);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const { results } = await c.env.DB.prepare(
        `SELECT a.id, a.usuario_id, u.email AS usuario_email, u.nombre AS usuario_nombre, u.rol AS usuario_rol,
                a.accion, a.entidad, a.entidad_id, a.detalle_json, a.ip_o_origen, a.created_at
         FROM auditoria a
         LEFT JOIN usuarios u ON u.id = a.usuario_id
         ${whereSql}
         ORDER BY a.id DESC
         LIMIT ?`,
      )
        .bind(...params, limit)
        .all();

      return c.json({
        registros: (results ?? []).map((r) => {
          const row = r as Record<string, unknown>;
          let detalle: unknown = null;
          if (typeof row.detalle_json === 'string') {
            try {
              detalle = JSON.parse(row.detalle_json);
            } catch {
              detalle = row.detalle_json;
            }
          }
          return {
            id: row.id,
            usuarioId: row.usuario_id,
            usuarioEmail: row.usuario_email ?? null,
            usuarioNombre: row.usuario_nombre ?? null,
            usuarioRol: row.usuario_rol ?? null,
            accion: row.accion,
            entidad: row.entidad,
            entidadId: row.entidad_id,
            detalle,
            ipOOrigen: row.ip_o_origen,
            createdAt: row.created_at,
          };
        }),
      });
    },
  );

  /* ---------------------------------------------------------------- */
  /* Programas, Documentación Institucional/Académica/Cátedra y Cal.  */
  /* ---------------------------------------------------------------- */
  registerDocsCalendarRoutes(app);

  /* ---------------------------------------------------------------- */
  /* Instalación, FUSE Drive, Limpieza Temporarios y Logs del Sistema */
  /* ---------------------------------------------------------------- */
  registerSetupRoutes(app);

  /* ---------------------------------------------------------------- */
  /* ABM completo: Planes DCI, Materias, Correlatividades, Usuarios,  */
  /* Cátedras, Estudiantes, Ventanas y Mesas de Final                 */
  /* ---------------------------------------------------------------- */
  registerAbmRoutes(app);

  /* ---------------------------------------------------------------- */
  /* Calendario Maestro por Capas, Ficha de Materia y Feed .ICS vivo  */
  /* ---------------------------------------------------------------- */
  registerCalendarAdvancedRoutes(app);

  /* ---------------------------------------------------------------- */
  /* Servidor MCP Streamable HTTP (/api/mcp) + Tokens efímeros (12h)  */
  /* ---------------------------------------------------------------- */
  registerMcpRoutes(app);

  /* ---------------------------------------------------------------- */
  /* Coordinadores de Carrera, Mesas de Final, Resultados y Actas PDF */
  /* ---------------------------------------------------------------- */
  registerMesasActasRoutes(app);
  registerOrganigramaRoutes(app);
  registerResumableUploadRoutes(app);
  registerAsistenteRoutes(app);
  registerRomRoutes(app);
  registerRateLimitRoutes(app);

  return app;
}

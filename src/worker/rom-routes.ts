import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { getEffectivePermissionsForUser, requireAuth, requirePermission } from './auth';
import type { AppVars, Env } from './env';

type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

let romSchemaReady = false;

async function ensureColumn(db: D1Database, table: string, column: string, definition: string): Promise<void> {
  const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  const exists = (info.results ?? []).some((c) => c.name === column);
  if (!exists) {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  }
}

export async function ensureRomSchema(db: D1Database): Promise<void> {
  if (romSchemaReady) return;
  try {
    await ensureColumn(db, 'organigrama_cargos', 'codigo_nomenclador', 'TEXT');
    await ensureColumn(db, 'organigrama_cargos', 'carga_horaria', 'TEXT');
    await ensureColumn(db, 'organigrama_cargos', 'situacion_revista', 'TEXT');
    await ensureColumn(db, 'organigrama_cargos', 'fecha_inicio_mandato', 'TEXT');
    await ensureColumn(db, 'organigrama_cargos', 'fecha_fin_mandato', 'TEXT');
    await ensureColumn(db, 'organigrama_cargos', 'suplente_nombre', 'TEXT');
    await ensureColumn(db, 'organigrama_cargos', 'suplente_email', 'TEXT');
  } catch {
    // organigrama_cargos puede no existir aún hasta que se llame a /api/organigrama
  }
  try {
    await ensureColumn(db, 'docentes_perfil', 'situacion_revista', "TEXT DEFAULT 'INTERINO'");
    await ensureColumn(db, 'docentes_perfil', 'fecha_ingreso_ies', 'TEXT');
    await ensureColumn(db, 'docentes_perfil', 'antiguedad_nivel_superior', 'INTEGER DEFAULT 0');
    await ensureColumn(db, 'docentes_perfil', 'estado_carga_horaria', 'TEXT');
    await ensureColumn(db, 'catedra_docentes', 'situacion_revista', "TEXT DEFAULT 'INTERINO'");
    await ensureColumn(db, 'catedra_docentes', 'secuencia_mec', 'TEXT');
    await ensureColumn(db, 'planes_estudio', 'codigo_ministerial', 'TEXT');
    await ensureColumn(db, 'materias', 'codigo_materia', 'TEXT');
    await ensureColumn(db, 'catedras', 'sede', "TEXT DEFAULT 'Trelew'");
    await ensureColumn(db, 'catedras', 'puesto_sae', 'TEXT');
    await ensureColumn(db, 'catedras', 'estado_cobertura', 'TEXT');
    await ensureColumn(db, 'catedras', 'situacion_mec', 'TEXT');
    await ensureColumn(db, 'catedras', 'situacion_sae', 'TEXT');
  } catch {
    // ignore
  }
  try {
    await ensureColumn(db, 'edificios', 'tipo_sede', "TEXT DEFAULT 'SEDE_CENTRAL'");
  } catch {
    // ignore
  }
  try {
    await ensureColumn(db, 'documentos_portal', 'contenido_texto', 'TEXT');
  } catch {
    // ignore
  }

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS consejo_institucional_miembros (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        estamento TEXT NOT NULL CHECK (estamento IN ('EQUIPO_DIRECTIVO', 'DOCENTE', 'ESTUDIANTE', 'GRADUADO', 'ADMIN_OPERATIVO')),
        caracter TEXT NOT NULL DEFAULT 'TITULAR' CHECK (caracter IN ('TITULAR', 'SUPLENTE')),
        usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        nombre_completo TEXT NOT NULL,
        email TEXT,
        plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
        fecha_inicio TEXT NOT NULL,
        fecha_fin TEXT NOT NULL,
        reemplaza_a TEXT,
        activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS consejo_institucional_sesiones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fecha TEXT NOT NULL,
        tipo TEXT NOT NULL DEFAULT 'ORDINARIA' CHECK (tipo IN ('ORDINARIA', 'EXTRAORDINARIA')),
        numero_acta TEXT,
        publica INTEGER NOT NULL DEFAULT 1 CHECK (publica IN (0, 1)),
        quorum_alcanzado INTEGER NOT NULL DEFAULT 1 CHECK (quorum_alcanzado IN (0, 1)),
        orden_dia TEXT NOT NULL,
        resoluciones TEXT,
        asistentes_ids_json TEXT NOT NULL DEFAULT '[]',
        ausentes_injustificados_ids_json TEXT NOT NULL DEFAULT '[]',
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS evaluaciones_docentes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        docente_perfil_id INTEGER NOT NULL REFERENCES docentes_perfil(id) ON DELETE CASCADE,
        materia_id INTEGER REFERENCES materias(id) ON DELETE SET NULL,
        periodo_bienio TEXT NOT NULL,
        dim_pedagogica REAL NOT NULL CHECK (dim_pedagogica BETWEEN 0 AND 100),
        dim_institucional REAL NOT NULL CHECK (dim_institucional BETWEEN 0 AND 100),
        dim_administrativa REAL NOT NULL CHECK (dim_administrativa BETWEEN 0 AND 100),
        dim_actualizacion REAL NOT NULL CHECK (dim_actualizacion BETWEEN 0 AND 100),
        puntaje_total REAL NOT NULL,
        resultado TEXT NOT NULL CHECK (resultado IN ('SATISFACTORIO', 'POCO_SATISFACTORIO')),
        incluye_consulta_estudiantes INTEGER NOT NULL DEFAULT 1 CHECK (incluye_consulta_estudiantes IN (0, 1)),
        observaciones TEXT,
        descargo_docente TEXT,
        fecha_evaluacion TEXT NOT NULL,
        evaluado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS concursos_docentes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tipo TEXT NOT NULL CHECK (tipo IN ('HORAS_CATEDRA', 'CARGO_GESTION', 'INCREMENTO_HORAS', 'INTERINATO_SUPLENCIA')),
        titulo TEXT NOT NULL,
        plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
        materia_id INTEGER REFERENCES materias(id) ON DELETE SET NULL,
        fecha_convocatoria TEXT NOT NULL,
        fecha_cierre_inscripcion TEXT NOT NULL,
        plazo_horas INTEGER NOT NULL DEFAULT 72,
        estado TEXT NOT NULL DEFAULT 'CONVOCADO' CHECK (estado IN ('CONVOCADO', 'EN_EVALUACION', 'DICTAMEN_EMITIDO', 'DESIGNADO', 'DESIERTO', 'IMPUGNADO')),
        jurado_json TEXT NOT NULL DEFAULT '[]',
        orden_merito_json TEXT NOT NULL DEFAULT '[]',
        fecha_toma_posesion TEXT,
        vencimiento_orden_merito TEXT,
        observaciones TEXT,
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS convenios_institucionales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contraparte TEXT NOT NULL,
        tipo_contraparte TEXT NOT NULL DEFAULT 'ORGANISMO_COMUNITARIO' CHECK (
          tipo_contraparte IN ('INSTITUCION_EDUCATIVA', 'EMPRESA_PRODUCTIVA', 'ORGANISMO_PUBLICO', 'ORGANISMO_COMUNITARIO')
        ),
        objeto TEXT NOT NULL,
        plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
        fecha_firma TEXT NOT NULL,
        fecha_vencimiento TEXT,
        estado TEXT NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('VIGENTE', 'EN_TRAMITE', 'VENCIDO', 'RESCINDIDO')),
        aprobado_dges INTEGER NOT NULL DEFAULT 0 CHECK (aprobado_dges IN (0, 1)),
        observaciones TEXT,
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS libro_entradas_salidas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tipo TEXT NOT NULL CHECK (tipo IN ('ENTRADA', 'SALIDA')),
        numero_registro TEXT NOT NULL,
        fecha TEXT NOT NULL,
        remitente_destinatario TEXT NOT NULL,
        asunto TEXT NOT NULL,
        area_responsable TEXT,
        estado TEXT NOT NULL DEFAULT 'REGISTRADO' CHECK (estado IN ('REGISTRADO', 'EN_TRAMITE', 'RESUELTO', 'ARCHIVADO')),
        observaciones TEXT,
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  romSchemaReady = true;
}

export function resetRomSchemaCache(): void {
  romSchemaReady = false;
}

async function writeAudit(
  c: AppContext,
  params: { accion: string; entidad: string; entidadId?: string | number | null; detalle?: Record<string, unknown> },
): Promise<void> {
  const user = c.get('user');
  const ip =
    c.req.header('cf-connecting-ip') ??
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
    'local';
  await c.env.DB.prepare(
    `INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle_json, ip_o_origen)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      user?.userId ?? null,
      params.accion,
      params.entidad,
      params.entidadId !== undefined && params.entidadId !== null ? String(params.entidadId) : null,
      params.detalle ? JSON.stringify(params.detalle) : null,
      ip,
    )
    .run();
}

function addTwoYears(isoDate: string | null | undefined): string | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const year = Number(isoDate.slice(0, 4)) + 2;
  return `${year}${isoDate.slice(4)}`;
}

const miembroConsejoSchema = z.object({
  estamento: z.enum(['EQUIPO_DIRECTIVO', 'DOCENTE', 'ESTUDIANTE', 'GRADUADO', 'ADMIN_OPERATIVO']),
  caracter: z.enum(['TITULAR', 'SUPLENTE']).default('TITULAR'),
  usuarioId: z.coerce.number().int().positive().nullable().optional(),
  nombreCompleto: z.string().trim().min(2).max(140),
  email: z.string().trim().max(160).nullable().optional(),
  planId: z.coerce.number().int().positive().nullable().optional(),
  fechaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fechaFin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reemplazaA: z.string().trim().max(140).nullable().optional(),
});

const sesionConsejoSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tipo: z.enum(['ORDINARIA', 'EXTRAORDINARIA']).default('ORDINARIA'),
  numeroActa: z.string().trim().max(40).nullable().optional(),
  publica: z.boolean().default(true),
  quorumAlcanzado: z.boolean().default(true),
  ordenDia: z.string().trim().min(3).max(2000),
  resoluciones: z.string().trim().max(4000).nullable().optional(),
  asistentesIds: z.array(z.coerce.number().int().positive()).default([]),
  ausentesInjustificadosIds: z.array(z.coerce.number().int().positive()).default([]),
});

const evaluacionDocenteSchema = z.object({
  docentePerfilId: z.coerce.number().int().positive(),
  materiaId: z.coerce.number().int().positive().nullable().optional(),
  periodoBienio: z.string().trim().min(4).max(40),
  dimPedagogica: z.coerce.number().min(0).max(100),
  dimInstitucional: z.coerce.number().min(0).max(100),
  dimAdministrativa: z.coerce.number().min(0).max(100),
  dimActualizacion: z.coerce.number().min(0).max(100),
  incluyeConsultaEstudiantes: z.boolean().default(true),
  observaciones: z.string().trim().max(2000).nullable().optional(),
  descargoDocente: z.string().trim().max(2000).nullable().optional(),
  fechaEvaluacion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const concursoSchema = z.object({
  tipo: z.enum(['HORAS_CATEDRA', 'CARGO_GESTION', 'INCREMENTO_HORAS', 'INTERINATO_SUPLENCIA']),
  titulo: z.string().trim().min(3).max(200),
  planId: z.coerce.number().int().positive().nullable().optional(),
  materiaId: z.coerce.number().int().positive().nullable().optional(),
  fechaConvocatoria: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fechaCierreInscripcion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  plazoHoras: z.coerce.number().int().min(72).max(2400).default(72),
  estado: z
    .enum(['CONVOCADO', 'EN_EVALUACION', 'DICTAMEN_EMITIDO', 'DESIGNADO', 'DESIERTO', 'IMPUGNADO'])
    .default('CONVOCADO'),
  jurado: z
    .array(
      z.object({
        nombre: z.string().trim().min(1),
        estamento: z.string().trim().min(1),
        caracter: z.string().trim().default('TITULAR'),
        externo: z.boolean().optional(),
      }),
    )
    .default([]),
  ordenMerito: z
    .array(
      z.object({
        posicion: z.coerce.number().int().min(1),
        postulante: z.string().trim().min(1),
        puntaje: z.coerce.number().min(0).max(100).optional(),
        seudonimo: z.string().trim().optional(),
      }),
    )
    .default([]),
  fechaTomaPosesion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  observaciones: z.string().trim().max(2000).nullable().optional(),
});

const convenioSchema = z.object({
  contraparte: z.string().trim().min(2).max(200),
  tipoContraparte: z
    .enum(['INSTITUCION_EDUCATIVA', 'EMPRESA_PRODUCTIVA', 'ORGANISMO_PUBLICO', 'ORGANISMO_COMUNITARIO'])
    .default('EMPRESA_PRODUCTIVA'),
  objeto: z.string().trim().min(3).max(1000),
  planId: z.coerce.number().int().positive().nullable().optional(),
  fechaFirma: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fechaVencimiento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  estado: z.enum(['VIGENTE', 'EN_TRAMITE', 'VENCIDO', 'RESCINDIDO']).default('VIGENTE'),
  aprobadoDges: z.boolean().default(false),
  observaciones: z.string().trim().max(1000).nullable().optional(),
});

const libroEsSchema = z.object({
  tipo: z.enum(['ENTRADA', 'SALIDA']),
  numeroRegistro: z.string().trim().min(1).max(40),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  remitenteDestinatario: z.string().trim().min(2).max(200),
  asunto: z.string().trim().min(3).max(500),
  areaResponsable: z.string().trim().max(120).nullable().optional(),
  estado: z.enum(['REGISTRADO', 'EN_TRAMITE', 'RESUELTO', 'ARCHIVADO']).default('REGISTRADO'),
  observaciones: z.string().trim().max(1000).nullable().optional(),
});

export function registerRomRoutes(app: Hono<{ Bindings: Env; Variables: AppVars }>): void {
  // 0. Planta Funcional Docente Consolidada (MEC / SAE / Secuencias / Carga Horaria)
  app.get('/api/rom/planta-funcional', requireAuth(), async (c) => {
    await ensureRomSchema(c.env.DB);
    const [plantaRes, docHcRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT cat.id AS catedra_id, cat.ciclo_lectivo, cat.comision, cat.cuatrimestre,
                COALESCE(cat.sede, CASE WHEN cat.comision = 'RW' THEN 'Rawson' ELSE 'Trelew' END) AS sede,
                cat.puesto_sae, cat.estado_cobertura, cat.situacion_mec, cat.situacion_sae,
                p.codigo AS plan_codigo, p.nombre_corto AS carrera, p.codigo_ministerial,
                m.numero AS materia_numero, m.anio, m.codigo_materia, m.nombre AS materia_nombre,
                m.regimen, m.hc_semanales,
                (SELECT dp.apellido || ', ' || dp.nombre FROM catedra_docentes cd JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id WHERE cd.catedra_id = cat.id AND cd.rol_en_catedra = 'TITULAR' LIMIT 1) AS titular_nombre,
                (SELECT cd.secuencia_mec FROM catedra_docentes cd WHERE cd.catedra_id = cat.id AND cd.rol_en_catedra = 'TITULAR' LIMIT 1) AS titular_secuencia_mec,
                (SELECT dp.apellido || ', ' || dp.nombre FROM catedra_docentes cd JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id WHERE cd.catedra_id = cat.id AND cd.rol_en_catedra = 'SUPLENTE' LIMIT 1) AS suplente_nombre,
                (SELECT cd.secuencia_mec FROM catedra_docentes cd WHERE cd.catedra_id = cat.id AND cd.rol_en_catedra = 'SUPLENTE' LIMIT 1) AS suplente_secuencia_mec
         FROM catedras cat
         JOIN planes_estudio p ON p.id = cat.plan_id
         JOIN materias m ON m.id = cat.materia_id
         WHERE cat.activa = 1
         ORDER BY p.nombre_corto ASC, sede ASC, m.anio ASC, m.numero ASC`,
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT dp.id, dp.dni, dp.apellido, dp.nombre, dp.email_contacto, dp.telefono,
                dp.situacion_revista, dp.estado_carga_horaria,
                COUNT(DISTINCT CASE WHEN cd.rol_en_catedra = 'TITULAR' THEN cd.catedra_id END) AS mat_titular,
                COUNT(DISTINCT CASE WHEN cd.rol_en_catedra = 'SUPLENTE' THEN cd.catedra_id END) AS mat_suplente,
                COALESCE(SUM(CASE WHEN cd.rol_en_catedra = 'TITULAR' THEN m.hc_semanales ELSE 0 END), 0) AS hc_titular,
                COALESCE(SUM(CASE WHEN cd.rol_en_catedra = 'SUPLENTE' THEN m.hc_semanales ELSE 0 END), 0) AS hc_suplente
         FROM docentes_perfil dp
         LEFT JOIN catedra_docentes cd ON cd.docente_perfil_id = dp.id
         LEFT JOIN catedras cat ON cat.id = cd.catedra_id AND cat.activa = 1
         LEFT JOIN materias m ON m.id = cat.materia_id
         GROUP BY dp.id
         ORDER BY dp.apellido ASC, dp.nombre ASC`,
      ).all<Record<string, unknown>>(),
    ]);

    const planta = (plantaRes.results ?? []).map((r) => ({
      catedraId: Number(r.catedra_id),
      cicloLectivo: Number(r.ciclo_lectivo),
      comision: String(r.comision),
      sede: String(r.sede ?? 'Trelew'),
      planCodigo: String(r.plan_codigo),
      carrera: String(r.carrera),
      codigoMinisterial: r.codigo_ministerial ? String(r.codigo_ministerial) : null,
      anio: Number(r.anio),
      materiaNumero: Number(r.materia_numero),
      codigoMateria: r.codigo_materia ? String(r.codigo_materia) : null,
      materiaNombre: String(r.materia_nombre),
      regimen: String(r.regimen),
      hcSemanales: Number(r.hc_semanales ?? 0),
      titularNombre: r.titular_nombre ? String(r.titular_nombre) : null,
      titularSecuenciaMec: r.titular_secuencia_mec ? String(r.titular_secuencia_mec) : null,
      suplenteNombre: r.suplente_nombre ? String(r.suplente_nombre) : null,
      suplenteSecuenciaMec: r.suplente_secuencia_mec ? String(r.suplente_secuencia_mec) : null,
      puestoSae: r.puesto_sae ? String(r.puesto_sae) : null,
      estadoCobertura: r.estado_cobertura ? String(r.estado_cobertura) : null,
      situacionMec: r.situacion_mec ? String(r.situacion_mec) : null,
      situacionSae: r.situacion_sae ? String(r.situacion_sae) : null,
    }));

    const docentesCarga = (docHcRes.results ?? []).map((d) => ({
      id: Number(d.id),
      dni: d.dni ? String(d.dni) : null,
      nombreCompleto: `${d.apellido}, ${d.nombre}`,
      email: d.email_contacto ? String(d.email_contacto) : null,
      situacionRevista: String(d.situacion_revista ?? 'INTERINO'),
      estadoCargaHoraria: d.estado_carga_horaria ? String(d.estado_carga_horaria) : null,
      matTitular: Number(d.mat_titular ?? 0),
      matSuplente: Number(d.mat_suplente ?? 0),
      hcTitular: Number(d.hc_titular ?? 0),
      hcSuplente: Number(d.hc_suplente ?? 0),
      totalHc: Number(d.hc_titular ?? 0) + Number(d.hc_suplente ?? 0),
    }));

    return c.json({
      resumen: {
        totalCatedras: planta.length,
        cubiertas: planta.filter((p) => p.titularNombre || p.suplenteNombre).length,
        vacantes: planta.filter((p) => !p.titularNombre && !p.suplenteNombre).length,
        conPuestoSae: planta.filter((p) => Boolean(p.puestoSae)).length,
        totalDocentes: docentesCarga.length,
      },
      planta,
      docentesCarga,
    });
  });

  // 1. Padrones Electorales Oficiales (ROM Anexo Régimen Electoral Art. 9 + Arts. 38 y 40)
  app.get('/api/rom/padrones', requireAuth(), async (c) => {
    await ensureRomSchema(c.env.DB);
    const currentYear = new Date().getUTCFullYear();

    const [docRes, estRes, admRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT dp.id, dp.usuario_id, dp.dni, dp.apellido, dp.nombre, dp.situacion_revista,
                dp.fecha_ingreso_ies, dp.antiguedad_nivel_superior, u.email, u.activo
         FROM docentes_perfil dp
         JOIN usuarios u ON u.id = dp.usuario_id
         WHERE u.activo = 1
         ORDER BY dp.apellido ASC, dp.nombre ASC`,
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT e.id, e.usuario_id, e.dni, e.apellido, e.nombre, e.email_contacto,
                u.email AS user_email,
                MIN(ic.cohorte) AS cohorte_min,
                GROUP_CONCAT(DISTINCT ic.estado) AS estados,
                GROUP_CONCAT(DISTINCT p.nombre_corto) AS carreras,
                (SELECT COUNT(DISTINCT ca.materia_id) FROM calificaciones ca WHERE ca.estudiante_id = e.id AND (ca.condicion IN ('Promocionada','Final','Equivalencia','Libre') OR ca.ram_acredita_aprobacion = 1)) AS aprobadas,
                (SELECT COUNT(DISTINCT im.materia_id) FROM inscripciones_materias im WHERE im.estudiante_id = e.id AND im.estado != 'BAJA') AS cursadas_activas
         FROM estudiantes e
         LEFT JOIN usuarios u ON u.id = e.usuario_id
         LEFT JOIN inscripciones_carrera ic ON ic.estudiante_id = e.id
         LEFT JOIN planes_estudio p ON p.id = ic.plan_id
         GROUP BY e.id
         ORDER BY e.apellido ASC, e.nombre ASC`,
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT u.id, u.nombre, u.email, u.rol
         FROM usuarios u
         WHERE u.activo = 1 AND u.rol IN ('SECRETARIA', 'ADMIN')
         ORDER BY u.nombre ASC`,
      ).all<Record<string, unknown>>(),
    ]);

    const docenteEmails = new Set<string>();
    const docentes = (docRes.results ?? []).map((r) => {
      const email = String(r.email ?? '').toLowerCase();
      if (email) docenteEmails.add(email);
      const fechaIng = r.fecha_ingreso_ies ? String(r.fecha_ingreso_ies) : null;
      const aniosByFecha =
        fechaIng && /^\d{4}/.test(fechaIng) ? currentYear - Number(fechaIng.slice(0, 4)) : null;
      const antiguedad = Math.max(Number(r.antiguedad_nivel_superior ?? 0), aniosByFecha ?? 0);
      const habilitadoVotar = antiguedad >= 1 || !fechaIng; // si aún no se cargó fecha, se marca revisable
      return {
        id: Number(r.id),
        usuarioId: Number(r.usuario_id),
        dni: r.dni ? String(r.dni) : null,
        nombreCompleto: `${r.apellido}, ${r.nombre}`,
        email: r.email ? String(r.email) : null,
        situacionRevista: String(r.situacion_revista ?? 'INTERINO'),
        antiguedadAnios: antiguedad,
        fechaIngresoIes: fechaIng,
        habilitadoVotar,
        habilitadoConsejo: antiguedad >= 1,
        habilitadoJurado: antiguedad >= 3 && String(r.situacion_revista ?? '') === 'TITULAR',
        habilitadoDirectivo: antiguedad >= 5 && String(r.situacion_revista ?? '') === 'TITULAR',
      };
    });

    const estudiantes: Array<Record<string, unknown>> = [];
    const graduados: Array<Record<string, unknown>> = [];
    const dobleEstamentoNotas: Array<{ nombre: string; estamentoAsignado: string; motivo: string }> = [];

    for (const r of estRes.results ?? []) {
      const email = String(r.user_email ?? r.email_contacto ?? '').toLowerCase();
      const nombreCompleto = `${r.apellido}, ${r.nombre}`;
      const estadosStr = String(r.estados ?? '');
      const esEgresado = estadosStr.includes('EGRESADO');
      const esRegular = estadosStr.includes('REGULAR');
      const cohorteMin = Number(r.cohorte_min ?? currentYear);
      const aniosReg = currentYear - cohorteMin;
      const aprobadas = Number(r.aprobadas ?? 0);
      const cursadas = Number(r.cursadas_activas ?? 0);

      // Regla Art. 9 Electoral: doble estamento -> mayor ponderación (Docente 53% > Estudiante 40% > Graduado 5%)
      if (email && docenteEmails.has(email)) {
        dobleEstamentoNotas.push({
          nombre: nombreCompleto,
          estamentoAsignado: 'DOCENTE (53%)',
          motivo: 'Doble estamento: figura en planta docente y padrón estudiantil/graduados (ROM Art. 9).',
        });
        continue;
      }

      if (esEgresado && !esRegular) {
        graduados.push({
          id: Number(r.id),
          dni: String(r.dni ?? ''),
          nombreCompleto,
          email: email || null,
          carreras: r.carreras ? String(r.carreras) : '—',
          habilitadoVotar: true,
          habilitadoConsejo: true,
        });
      } else if (esRegular) {
        const habilitadoVotar = aniosReg >= 1 && aprobadas >= 1 && (cursadas >= 3 || aprobadas >= 3);
        const habilitadoConsejo = aniosReg >= 1 && (cursadas >= 4 || aprobadas >= 4);
        estudiantes.push({
          id: Number(r.id),
          dni: String(r.dni ?? ''),
          nombreCompleto,
          email: email || null,
          carreras: r.carreras ? String(r.carreras) : '—',
          cohorte: cohorteMin,
          aprobadas,
          cursadasActivas: cursadas,
          habilitadoVotar,
          habilitadoConsejo,
        });
      }
    }

    const adminOperativo = (admRes.results ?? [])
      .filter((r) => !docenteEmails.has(String(r.email ?? '').toLowerCase()))
      .map((r) => ({
        id: Number(r.id),
        nombreCompleto: String(r.nombre ?? ''),
        email: String(r.email ?? ''),
        rol: String(r.rol ?? ''),
        habilitadoVotar: true,
      }));

    return c.json({
      ponderaciones: {
        DOCENTE: 53,
        ESTUDIANTE: 40,
        GRADUADO: 5,
        ADMIN_OPERATIVO: 2,
      },
      resumen: {
        docentesTotal: docentes.length,
        docentesHabilitados: docentes.filter((d) => d.habilitadoVotar).length,
        estudiantesTotal: estudiantes.length,
        estudiantesHabilitados: estudiantes.filter((e) => Boolean(e.habilitadoVotar)).length,
        graduadosTotal: graduados.length,
        adminOperativoTotal: adminOperativo.length,
      },
      docentes,
      estudiantes,
      graduados,
      adminOperativo,
      dobleEstamentoNotas,
    });
  });

  // 2. Consejo Institucional (ROM Arts. 27-34)
  app.get('/api/rom/consejo', requireAuth(), async (c) => {
    await ensureRomSchema(c.env.DB);
    const user = c.get('user')!;
    const { roles, permisos } = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
    const canManage =
      !(roles.length === 1 && roles[0] === 'AUDITORIA') &&
      (permisos.has('organigrama:editar') || permisos.has('doc_institucional:gestionar'));

    const [miembrosRes, sesionesRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT cm.*, p.nombre_corto AS plan_nombre
         FROM consejo_institucional_miembros cm
         LEFT JOIN planes_estudio p ON p.id = cm.plan_id
         WHERE cm.activo = 1
         ORDER BY cm.estamento ASC, cm.caracter ASC, cm.nombre_completo ASC`,
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT * FROM consejo_institucional_sesiones ORDER BY fecha DESC, id DESC LIMIT 100`,
      ).all<Record<string, unknown>>(),
    ]);

    const sesiones = (sesionesRes.results ?? []).map((s) => ({
      id: Number(s.id),
      fecha: String(s.fecha),
      tipo: String(s.tipo),
      numeroActa: s.numero_acta ? String(s.numero_acta) : null,
      publica: Number(s.publica) === 1,
      quorumAlcanzado: Number(s.quorum_alcanzado) === 1,
      ordenDia: String(s.orden_dia),
      resoluciones: s.resoluciones ? String(s.resoluciones) : null,
      asistentesIds: JSON.parse(String(s.asistentes_ids_json || '[]')) as number[],
      ausentesInjustificadosIds: JSON.parse(String(s.ausentes_injustificados_ids_json || '[]')) as number[],
    }));

    // Calcular faltas injustificadas (Art. 34: 3 consecutivas o 5 alternadas en el año)
    const currentYear = String(new Date().getUTCFullYear());
    const sesionesAnio = sesiones
      .filter((s) => s.fecha.startsWith(currentYear))
      .slice()
      .reverse();

    const miembros = (miembrosRes.results ?? []).map((m) => {
      const id = Number(m.id);
      let alternadas = 0;
      let maxConsecutivas = 0;
      let curConsec = 0;
      for (const s of sesionesAnio) {
        if (s.ausentesInjustificadosIds.includes(id)) {
          alternadas++;
          curConsec++;
          if (curConsec > maxConsecutivas) maxConsecutivas = curConsec;
        } else {
          curConsec = 0;
        }
      }
      return {
        id,
        estamento: String(m.estamento),
        caracter: String(m.caracter),
        usuarioId: m.usuario_id ? Number(m.usuario_id) : null,
        nombreCompleto: String(m.nombre_completo),
        email: m.email ? String(m.email) : null,
        planId: m.plan_id ? Number(m.plan_id) : null,
        planNombre: m.plan_nombre ? String(m.plan_nombre) : null,
        fechaInicio: String(m.fecha_inicio),
        fechaFin: String(m.fecha_fin),
        reemplazaA: m.reemplaza_a ? String(m.reemplaza_a) : null,
        faltasInjustificadasAnio: alternadas,
        maxFaltasConsecutivas: maxConsecutivas,
        alertaRemocionArt34: maxConsecutivas >= 3 || alternadas >= 5,
      };
    });

    const titulares = miembros.filter((m) => m.caracter === 'TITULAR');
    const docentesTitulares = titulares.filter(
      (m) => m.estamento === 'DOCENTE' || m.estamento === 'EQUIPO_DIRECTIVO',
    ).length;

    const validacionArt28 = {
      totalTitulares: titulares.length,
      excedeMaximo15: titulares.length > 15,
      esImpar: titulares.length === 0 || titulares.length % 2 === 1,
      mayoriaDocente: titulares.length === 0 || docentesTitulares > titulares.length / 2,
      sesionesEsteAnio: sesionesAnio.length,
      cumpleMinimo4Sesiones: sesionesAnio.length >= 4,
    };

    return c.json({ canManage, validacionArt28, miembros, sesiones });
  });

  app.post(
    '/api/rom/consejo/miembros',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const parsed = miembroConsejoSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json({ error: 'Datos de consejero inválidos.', issues: parsed.error.issues }, 400);
      }
      const d = parsed.data;
      const ins = await c.env.DB.prepare(
        `INSERT INTO consejo_institucional_miembros
         (estamento, caracter, usuario_id, nombre_completo, email, plan_id, fecha_inicio, fecha_fin, reemplaza_a)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.estamento,
          d.caracter,
          d.usuarioId ?? null,
          d.nombreCompleto,
          d.email ?? null,
          d.planId ?? null,
          d.fechaInicio,
          d.fechaFin,
          d.reemplazaA ?? null,
        )
        .run();
      await writeAudit(c, {
        accion: 'CREAR_CONSEJERO_CI',
        entidad: 'consejo_institucional_miembros',
        entidadId: Number(ins.meta.last_row_id),
        detalle: { nombreCompleto: d.nombreCompleto, estamento: d.estamento },
      });
      return c.json({ ok: true, id: Number(ins.meta.last_row_id) }, 201);
    },
  );

  app.delete(
    '/api/rom/consejo/miembros/:id',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const id = Number(c.req.param('id'));
      await c.env.DB.prepare(`UPDATE consejo_institucional_miembros SET activo = 0 WHERE id = ?`)
        .bind(id)
        .run();
      return c.json({ ok: true });
    },
  );

  app.post(
    '/api/rom/consejo/sesiones',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const user = c.get('user')!;
      const parsed = sesionConsejoSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json({ error: 'Datos de sesión inválidos.', issues: parsed.error.issues }, 400);
      }
      const d = parsed.data;
      const ins = await c.env.DB.prepare(
        `INSERT INTO consejo_institucional_sesiones
         (fecha, tipo, numero_acta, publica, quorum_alcanzado, orden_dia, resoluciones, asistentes_ids_json, ausentes_injustificados_ids_json, creado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.fecha,
          d.tipo,
          d.numeroActa ?? null,
          d.publica ? 1 : 0,
          d.quorumAlcanzado ? 1 : 0,
          d.ordenDia,
          d.resoluciones ?? null,
          JSON.stringify(d.asistentesIds),
          JSON.stringify(d.ausentesInjustificadosIds),
          user.userId,
        )
        .run();
      await writeAudit(c, {
        accion: 'CREAR_SESION_CI',
        entidad: 'consejo_institucional_sesiones',
        entidadId: Number(ins.meta.last_row_id),
        detalle: { fecha: d.fecha, tipo: d.tipo },
      });
      return c.json({ ok: true, id: Number(ins.meta.last_row_id) }, 201);
    },
  );

  app.delete(
    '/api/rom/consejo/sesiones/:id',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const id = Number(c.req.param('id'));
      await c.env.DB.prepare(`DELETE FROM consejo_institucional_sesiones WHERE id = ?`).bind(id).run();
      return c.json({ ok: true });
    },
  );

  // 3. Evaluación Docente Bianual (ROM Art. 75: 40/25/15/20%)
  app.get('/api/rom/evaluaciones', requireAuth(), async (c) => {
    await ensureRomSchema(c.env.DB);
    const user = c.get('user')!;
    const { roles, permisos } = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
    const canManage =
      !(roles.length === 1 && roles[0] === 'AUDITORIA') &&
      (permisos.has('organigrama:editar') || permisos.has('doc_institucional:gestionar'));

    // Si es solo DOCENTE, solo ve sus propias evaluaciones (derecho Art. 75)
    const isOnlyDocente = !canManage && roles.includes('DOCENTE') && !roles.includes('AUDITORIA');

    const rowsRes = isOnlyDocente
      ? await c.env.DB.prepare(
          `SELECT ev.*, dp.apellido, dp.nombre, m.nombre AS materia_nombre
           FROM evaluaciones_docentes ev
           JOIN docentes_perfil dp ON dp.id = ev.docente_perfil_id
           LEFT JOIN materias m ON m.id = ev.materia_id
           WHERE dp.usuario_id = ?
           ORDER BY ev.fecha_evaluacion DESC, ev.id DESC`,
        )
          .bind(user.userId)
          .all<Record<string, unknown>>()
      : await c.env.DB.prepare(
          `SELECT ev.*, dp.apellido, dp.nombre, m.nombre AS materia_nombre
           FROM evaluaciones_docentes ev
           JOIN docentes_perfil dp ON dp.id = ev.docente_perfil_id
           LEFT JOIN materias m ON m.id = ev.materia_id
           ORDER BY ev.fecha_evaluacion DESC, ev.id DESC`,
        ).all<Record<string, unknown>>();

    const docentesRes = canManage
      ? await c.env.DB.prepare(
          `SELECT id, apellido, nombre, situacion_revista, antiguedad_nivel_superior
           FROM docentes_perfil ORDER BY apellido ASC, nombre ASC`,
        ).all<Record<string, unknown>>()
      : { results: [] };

    return c.json({
      canManage,
      ponderaciones: {
        pedagogica: 40,
        institucional: 25,
        administrativa: 15,
        actualizacion: 20,
      },
      evaluaciones: (rowsRes.results ?? []).map((r) => ({
        id: Number(r.id),
        docentePerfilId: Number(r.docente_perfil_id),
        docenteNombre: `${r.apellido}, ${r.nombre}`,
        materiaId: r.materia_id ? Number(r.materia_id) : null,
        materiaNombre: r.materia_nombre ? String(r.materia_nombre) : null,
        periodoBienio: String(r.periodo_bienio),
        dimPedagogica: Number(r.dim_pedagogica),
        dimInstitucional: Number(r.dim_institucional),
        dimAdministrativa: Number(r.dim_administrativa),
        dimActualizacion: Number(r.dim_actualizacion),
        puntajeTotal: Number(r.puntaje_total),
        resultado: String(r.resultado),
        incluyeConsultaEstudiantes: Number(r.incluye_consulta_estudiantes) === 1,
        observaciones: r.observaciones ? String(r.observaciones) : null,
        descargoDocente: r.descargo_docente ? String(r.descargo_docente) : null,
        fechaEvaluacion: String(r.fecha_evaluacion),
      })),
      docentes: (docentesRes.results ?? []).map((d) => ({
        id: Number(d.id),
        nombreCompleto: `${d.apellido}, ${d.nombre}`,
        situacionRevista: String(d.situacion_revista ?? 'INTERINO'),
        antiguedadAnios: Number(d.antiguedad_nivel_superior ?? 0),
      })),
    });
  });

  app.post(
    '/api/rom/evaluaciones',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const user = c.get('user')!;
      const parsed = evaluacionDocenteSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json({ error: 'Datos de evaluación docente inválidos.', issues: parsed.error.issues }, 400);
      }
      const d = parsed.data;
      const puntajeTotal = Number(
        (
          d.dimPedagogica * 0.4 +
          d.dimInstitucional * 0.25 +
          d.dimAdministrativa * 0.15 +
          d.dimActualizacion * 0.2
        ).toFixed(2),
      );
      const resultado = puntajeTotal >= 60 ? 'SATISFACTORIO' : 'POCO_SATISFACTORIO';
      const ins = await c.env.DB.prepare(
        `INSERT INTO evaluaciones_docentes
         (docente_perfil_id, materia_id, periodo_bienio, dim_pedagogica, dim_institucional,
          dim_administrativa, dim_actualizacion, puntaje_total, resultado,
          incluye_consulta_estudiantes, observaciones, descargo_docente, fecha_evaluacion, evaluado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.docentePerfilId,
          d.materiaId ?? null,
          d.periodoBienio,
          d.dimPedagogica,
          d.dimInstitucional,
          d.dimAdministrativa,
          d.dimActualizacion,
          puntajeTotal,
          resultado,
          d.incluyeConsultaEstudiantes ? 1 : 0,
          d.observaciones ?? null,
          d.descargoDocente ?? null,
          d.fechaEvaluacion,
          user.userId,
        )
        .run();
      await writeAudit(c, {
        accion: 'EVALUACION_DOCENTE_ART75',
        entidad: 'evaluaciones_docentes',
        entidadId: Number(ins.meta.last_row_id),
        detalle: { docentePerfilId: d.docentePerfilId, puntajeTotal, resultado },
      });
      return c.json({ ok: true, id: Number(ins.meta.last_row_id), puntajeTotal, resultado }, 201);
    },
  );

  app.delete(
    '/api/rom/evaluaciones/:id',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      await c.env.DB.prepare(`DELETE FROM evaluaciones_docentes WHERE id = ?`)
        .bind(Number(c.req.param('id')))
        .run();
      return c.json({ ok: true });
    },
  );

  // 4. Concursos Docentes y Órdenes de Mérito (ROM Anexo Concursos)
  app.get('/api/rom/concursos', requireAuth(), async (c) => {
    await ensureRomSchema(c.env.DB);
    const user = c.get('user')!;
    const { roles, permisos } = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
    const canManage =
      !(roles.length === 1 && roles[0] === 'AUDITORIA') &&
      (permisos.has('organigrama:editar') || permisos.has('doc_institucional:gestionar'));

    const res = await c.env.DB.prepare(
      `SELECT cd.*, p.nombre_corto AS plan_nombre, m.nombre AS materia_nombre
       FROM concursos_docentes cd
       LEFT JOIN planes_estudio p ON p.id = cd.plan_id
       LEFT JOIN materias m ON m.id = cd.materia_id
       ORDER BY cd.fecha_convocatoria DESC, cd.id DESC`,
    ).all<Record<string, unknown>>();

    return c.json({
      canManage,
      concursos: (res.results ?? []).map((r) => ({
        id: Number(r.id),
        tipo: String(r.tipo),
        titulo: String(r.titulo),
        planId: r.plan_id ? Number(r.plan_id) : null,
        planNombre: r.plan_nombre ? String(r.plan_nombre) : null,
        materiaId: r.materia_id ? Number(r.materia_id) : null,
        materiaNombre: r.materia_nombre ? String(r.materia_nombre) : null,
        fechaConvocatoria: String(r.fecha_convocatoria),
        fechaCierreInscripcion: String(r.fecha_cierre_inscripcion),
        plazoHoras: Number(r.plazo_horas ?? 72),
        estado: String(r.estado),
        jurado: JSON.parse(String(r.jurado_json || '[]')),
        ordenMerito: JSON.parse(String(r.orden_merito_json || '[]')),
        fechaTomaPosesion: r.fecha_toma_posesion ? String(r.fecha_toma_posesion) : null,
        vencimientoOrdenMerito: r.vencimiento_orden_merito ? String(r.vencimiento_orden_merito) : null,
        observaciones: r.observaciones ? String(r.observaciones) : null,
      })),
    });
  });

  app.post(
    '/api/rom/concursos',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const user = c.get('user')!;
      const parsed = concursoSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json({ error: 'Datos de concurso inválidos (plazo mínimo 72hs).', issues: parsed.error.issues }, 400);
      }
      const d = parsed.data;
      const vencimiento = addTwoYears(d.fechaTomaPosesion);
      const ins = await c.env.DB.prepare(
        `INSERT INTO concursos_docentes
         (tipo, titulo, plan_id, materia_id, fecha_convocatoria, fecha_cierre_inscripcion,
          plazo_horas, estado, jurado_json, orden_merito_json, fecha_toma_posesion, vencimiento_orden_merito,
          observaciones, creado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.tipo,
          d.titulo,
          d.planId ?? null,
          d.materiaId ?? null,
          d.fechaConvocatoria,
          d.fechaCierreInscripcion,
          d.plazoHoras,
          d.estado,
          JSON.stringify(d.jurado),
          JSON.stringify(d.ordenMerito),
          d.fechaTomaPosesion ?? null,
          vencimiento,
          d.observaciones ?? null,
          user.userId,
        )
        .run();
      await writeAudit(c, {
        accion: 'CREAR_CONCURSO_ROM',
        entidad: 'concursos_docentes',
        entidadId: Number(ins.meta.last_row_id),
        detalle: { titulo: d.titulo, tipo: d.tipo },
      });
      return c.json({ ok: true, id: Number(ins.meta.last_row_id), vencimientoOrdenMerito: vencimiento }, 201);
    },
  );

  app.delete(
    '/api/rom/concursos/:id',
    requirePermission('organigrama:editar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      await c.env.DB.prepare(`DELETE FROM concursos_docentes WHERE id = ?`)
        .bind(Number(c.req.param('id')))
        .run();
      return c.json({ ok: true });
    },
  );

  // 5. Convenios Institucionales (ROM Arts. 89-92)
  app.get('/api/rom/convenios', requireAuth(), async (c) => {
    await ensureRomSchema(c.env.DB);
    const user = c.get('user')!;
    const { roles, permisos } = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
    const canManage =
      !(roles.length === 1 && roles[0] === 'AUDITORIA') &&
      (permisos.has('organigrama:editar') || permisos.has('doc_institucional:gestionar'));

    const res = await c.env.DB.prepare(
      `SELECT ci.*, p.nombre_corto AS plan_nombre
       FROM convenios_institucionales ci
       LEFT JOIN planes_estudio p ON p.id = ci.plan_id
       ORDER BY ci.fecha_firma DESC, ci.id DESC`,
    ).all<Record<string, unknown>>();

    return c.json({
      canManage,
      convenios: (res.results ?? []).map((r) => ({
        id: Number(r.id),
        contraparte: String(r.contraparte),
        tipoContraparte: String(r.tipo_contraparte),
        objeto: String(r.objeto),
        planId: r.plan_id ? Number(r.plan_id) : null,
        planNombre: r.plan_nombre ? String(r.plan_nombre) : null,
        fechaFirma: String(r.fecha_firma),
        fechaVencimiento: r.fecha_vencimiento ? String(r.fecha_vencimiento) : null,
        estado: String(r.estado),
        aprobadoDges: Number(r.aprobado_dges) === 1,
        observaciones: r.observaciones ? String(r.observaciones) : null,
      })),
    });
  });

  app.post(
    '/api/rom/convenios',
    requirePermission('doc_institucional:gestionar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const user = c.get('user')!;
      const parsed = convenioSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json({ error: 'Datos de convenio inválidos.', issues: parsed.error.issues }, 400);
      }
      const d = parsed.data;
      const ins = await c.env.DB.prepare(
        `INSERT INTO convenios_institucionales
         (contraparte, tipo_contraparte, objeto, plan_id, fecha_firma, fecha_vencimiento, estado, aprobado_dges, observaciones, creado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.contraparte,
          d.tipoContraparte,
          d.objeto,
          d.planId ?? null,
          d.fechaFirma,
          d.fechaVencimiento ?? null,
          d.estado,
          d.aprobadoDges ? 1 : 0,
          d.observaciones ?? null,
          user.userId,
        )
        .run();
      return c.json({ ok: true, id: Number(ins.meta.last_row_id) }, 201);
    },
  );

  app.delete(
    '/api/rom/convenios/:id',
    requirePermission('doc_institucional:gestionar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      await c.env.DB.prepare(`DELETE FROM convenios_institucionales WHERE id = ?`)
        .bind(Number(c.req.param('id')))
        .run();
      return c.json({ ok: true });
    },
  );

  // 6. Libro de Entradas y Salidas (ROM Art. 38)
  app.get('/api/rom/libro-entradas', requireAuth(), async (c) => {
    await ensureRomSchema(c.env.DB);
    const user = c.get('user')!;
    const { roles, permisos } = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
    const canManage =
      !(roles.length === 1 && roles[0] === 'AUDITORIA') &&
      (permisos.has('doc_institucional:gestionar') || permisos.has('organigrama:editar'));

    const res = await c.env.DB.prepare(
      `SELECT * FROM libro_entradas_salidas ORDER BY fecha DESC, id DESC LIMIT 300`,
    ).all<Record<string, unknown>>();

    return c.json({
      canManage,
      registros: (res.results ?? []).map((r) => ({
        id: Number(r.id),
        tipo: String(r.tipo),
        numeroRegistro: String(r.numero_registro),
        fecha: String(r.fecha),
        remitenteDestinatario: String(r.remitente_destinatario),
        asunto: String(r.asunto),
        areaResponsable: r.area_responsable ? String(r.area_responsable) : null,
        estado: String(r.estado),
        observaciones: r.observaciones ? String(r.observaciones) : null,
      })),
    });
  });

  app.post(
    '/api/rom/libro-entradas',
    requirePermission('doc_institucional:gestionar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      const user = c.get('user')!;
      const parsed = libroEsSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json({ error: 'Datos de registro inválidos.', issues: parsed.error.issues }, 400);
      }
      const d = parsed.data;
      const ins = await c.env.DB.prepare(
        `INSERT INTO libro_entradas_salidas
         (tipo, numero_registro, fecha, remitente_destinatario, asunto, area_responsable, estado, observaciones, creado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.tipo,
          d.numeroRegistro,
          d.fecha,
          d.remitenteDestinatario,
          d.asunto,
          d.areaResponsable ?? null,
          d.estado,
          d.observaciones ?? null,
          user.userId,
        )
        .run();
      return c.json({ ok: true, id: Number(ins.meta.last_row_id) }, 201);
    },
  );

  app.delete(
    '/api/rom/libro-entradas/:id',
    requirePermission('doc_institucional:gestionar'),
    async (c) => {
      await ensureRomSchema(c.env.DB);
      await c.env.DB.prepare(`DELETE FROM libro_entradas_salidas WHERE id = ?`)
        .bind(Number(c.req.param('id')))
        .run();
      return c.json({ ok: true });
    },
  );
}

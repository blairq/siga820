import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { requireAnyPermission, requireAuth, requirePermission } from './auth';
import type { AppVars, Env } from './env';

type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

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

const planCreateSchema = z.object({
  codigo: z.string().trim().min(2).max(60),
  nombre: z.string().trim().min(3).max(220),
  nombreCorto: z.string().trim().min(2).max(120),
  normativa: z.string().trim().min(2).max(200),
  anioInicio: z.coerce.number().int().min(1990).max(2100),
  vigente: z.boolean().optional().default(true),
  totalUC: z.coerce.number().int().min(0).max(200).optional().default(0),
  totalHC: z.coerce.number().int().min(0).max(10000).nullable().optional(),
  totalHR: z.coerce.number().int().min(0).max(10000).nullable().optional(),
  tieneParejaPedagogica: z.boolean().optional().default(false),
  tieneTripleEje: z.boolean().optional().default(false),
  notaInstitucional: z.string().trim().max(600).nullable().optional(),
});

const planUpdateSchema = planCreateSchema.partial();

const materiaCreateSchema = z.object({
  numero: z.coerce.number().int().min(1).max(200),
  anio: z.coerce.number().int().min(1).max(3),
  regimen: z.enum(['ANUAL', '1C', '2C', '3C', '4C', '5C', '6C']).default('ANUAL'),
  campo: z.enum(['FG', 'FF', 'FE', 'PP']).default('FE'),
  nombre: z.string().trim().min(2).max(220),
  hcSemanales: z.coerce.number().int().min(1).max(40).default(4),
  hcTotales: z.coerce.number().int().min(1).max(1000).default(64),
  cantidadDocentes: z.coerce.number().int().min(1).max(5).default(1),
  notaAuditoria: z.string().trim().max(500).nullable().optional(),
});

const materiaUpdateSchema = materiaCreateSchema.partial();

const correlCreateSchema = z.object({
  tipo: z.enum([
    'REQUIERE_REGULAR',
    'REQUIERE_APROBADA_CURSAR',
    'REQUIERE_APROBADA_FINAL',
    'ANIO_COMPLETO_REGULAR',
    'ANIO_COMPLETO_APROBADO',
    'ANIO_COMPLETO_APROBADO_FINAL',
  ]),
  requiereMateriaId: z.coerce.number().int().positive().nullable().optional(),
  requiereAnio: z.coerce.number().int().min(1).max(3).nullable().optional(),
});

const usuarioCreateSchema = z.object({
  email: z.string().trim().email().max(180),
  nombre: z.string().trim().min(2).max(160),
  rol: z.enum(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']),
  activo: z.boolean().optional().default(true),
});

const usuarioUpdateSchema = z.object({
  email: z.string().trim().email().max(180).optional(),
  nombre: z.string().trim().min(2).max(160).optional(),
  rol: z.enum(['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA']).optional(),
  activo: z.boolean().optional(),
});

const catedraUpdateSchema = z.object({
  cicloLectivo: z.coerce.number().int().min(2000).max(2100).optional(),
  cuatrimestre: z.string().trim().min(1).max(20).optional(),
  comision: z.string().trim().min(1).max(20).optional(),
  horario: z.string().trim().max(200).nullable().optional(),
  aula: z.string().trim().max(80).nullable().optional(),
  classroomCode: z.string().trim().max(60).nullable().optional(),
  activa: z.boolean().optional(),
});

const estudianteUpdateSchema = z.object({
  dni: z.string().trim().min(6).max(20).optional(),
  apellido: z.string().trim().min(1).max(120).optional(),
  nombre: z.string().trim().min(1).max(120).optional(),
  emailContacto: z.string().trim().email().max(180).nullable().optional(),
  telefono: z.string().trim().max(60).nullable().optional(),
  condicionIngreso: z
    .enum(['SECUNDARIO_COMPLETO', 'ADEUDA_MATERIAS', 'ARTICULO_7', 'PASE', 'EXTRANJERO'])
    .optional(),
  trayectoIntroductorio: z.boolean().optional(),
});

const mesaUpdateSchema = z.object({
  llamado: z.string().trim().min(2).max(80).optional(),
  fecha: z.string().trim().min(10).max(20).optional(),
  hora: z.string().trim().max(20).nullable().optional(),
  aula: z.string().trim().max(80).nullable().optional(),
  estado: z.enum(['ABIERTA', 'CERRADA', 'SUSPENDIDA']).optional(),
});

export async function ensureRolesCatedraTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS roles_catedra (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        codigo TEXT NOT NULL UNIQUE,
        nombre TEXT NOT NULL,
        descripcion TEXT,
        orden INTEGER NOT NULL DEFAULT 10,
        activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  // Migración idempotente para bases existentes que aún tengan CHECK rígido en catedra_docentes
  const tableDef = await db
    .prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'catedra_docentes' LIMIT 1`,
    )
    .first<{ sql: string | null }>()
    .catch(() => null);
  if (tableDef?.sql && /CHECK\s*\(/i.test(tableDef.sql)) {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS catedra_docentes_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
          docente_perfil_id INTEGER NOT NULL REFERENCES docentes_perfil(id) ON DELETE CASCADE,
          rol_en_catedra TEXT NOT NULL DEFAULT 'TITULAR',
          UNIQUE (catedra_id, docente_perfil_id)
        )`,
      )
      .run();
    await db
      .prepare(
        `INSERT OR IGNORE INTO catedra_docentes_new (id, catedra_id, docente_perfil_id, rol_en_catedra)
         SELECT id, catedra_id, docente_perfil_id, rol_en_catedra FROM catedra_docentes`,
      )
      .run();
    await db.prepare(`DROP TABLE catedra_docentes`).run();
    await db.prepare(`ALTER TABLE catedra_docentes_new RENAME TO catedra_docentes`).run();
  }

  const cnt = await db.prepare(`SELECT COUNT(*) AS c FROM roles_catedra`).first<{ c: number }>();
  if (Number(cnt?.c ?? 0) > 0) return;

  const defaults = [
    ['TITULAR', 'Titular', 'Docente titular responsable de la cátedra', 10],
    ['PAREJA_PEDAGOGICA', 'Pareja Pedagógica', 'Docente en co-dictado o pareja pedagógica', 20],
    ['INTERINO', 'Interino', 'Docente interino a cargo de la cátedra', 30],
    ['SUPLENTE', 'Suplente', 'Docente suplente en reemplazo temporal', 40],
    ['AYUDANTE', 'Ayudante de Cátedra', 'Ayudante de cátedra o auxiliar docente', 50],
    ['JTP', 'Jefe de Trabajos Prácticos', 'Responsable de trabajos prácticos y laboratorio', 60],
    ['TUTOR', 'Tutor / Acompañante', 'Tutor académico o acompañante de trayectorias', 70],
  ] as const;

  for (const [codigo, nombre, descripcion, orden] of defaults) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO roles_catedra (codigo, nombre, descripcion, orden, activo)
         VALUES (?, ?, ?, ?, 1)`,
      )
      .bind(codigo, nombre, descripcion, orden)
      .run();
  }
}

export function registerAbmRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  const requirePlanManage = requireAnyPermission(['catedras:administrar', 'usuarios:gestionar']);

  /* ================================================================ */
  /* 1. ABM DE PLANES DE ESTUDIO DCI                                  */
  /* ================================================================ */
  app.post('/api/admin/planes', requirePlanManage, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = planCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de plan inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const exists = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
      .bind(d.codigo)
      .first<{ id: number }>();
    if (exists) {
      return c.json({ error: `Ya existe un plan con el código "${d.codigo}".` }, 409);
    }

    const res = await c.env.DB.prepare(
      `INSERT INTO planes_estudio (
         codigo, nombre, nombre_corto, normativa, anio_inicio, vigente, estado,
         total_uc, total_hc, total_hr, tiene_pareja_pedagogica, tiene_triple_eje, nota_institucional
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        d.codigo,
        d.nombre,
        d.nombreCorto,
        d.normativa,
        d.anioInicio,
        d.vigente ? 1 : 0,
        d.vigente ? 'VIGENTE' : 'HISTORICO',
        d.totalUC,
        d.totalHC ?? null,
        d.totalHR ?? null,
        d.tieneParejaPedagogica ? 1 : 0,
        d.tieneTripleEje ? 1 : 0,
        d.notaInstitucional ?? null,
      )
      .run();

    const newId = Number(res.meta.last_row_id);
    await writeAudit(c, {
      accion: 'ALTA_PLAN_ESTUDIO',
      entidad: 'planes_estudio',
      entidadId: newId,
      detalle: { codigo: d.codigo, nombre: d.nombre },
    });

    return c.json({ ok: true, id: newId, codigo: d.codigo }, 201);
  });

  app.put('/api/admin/planes/:id', requirePlanManage, async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM planes_estudio WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Plan de estudios no encontrado.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = planUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const vigente = d.vigente !== undefined ? (d.vigente ? 1 : 0) : Number(existing.vigente);

    await c.env.DB.prepare(
      `UPDATE planes_estudio
       SET codigo = ?, nombre = ?, nombre_corto = ?, normativa = ?, anio_inicio = ?,
           vigente = ?, estado = ?, total_uc = ?, total_hc = ?, total_hr = ?,
           tiene_pareja_pedagogica = ?, tiene_triple_eje = ?, nota_institucional = ?
       WHERE id = ?`,
    )
      .bind(
        d.codigo ?? existing.codigo,
        d.nombre ?? existing.nombre,
        d.nombreCorto ?? existing.nombre_corto,
        d.normativa ?? existing.normativa,
        d.anioInicio ?? existing.anio_inicio,
        vigente,
        vigente === 1 ? 'VIGENTE' : 'HISTORICO',
        d.totalUC ?? existing.total_uc,
        d.totalHC !== undefined ? d.totalHC : existing.total_hc,
        d.totalHR !== undefined ? d.totalHR : existing.total_hr,
        d.tieneParejaPedagogica !== undefined
          ? d.tieneParejaPedagogica
            ? 1
            : 0
          : existing.tiene_pareja_pedagogica,
        d.tieneTripleEje !== undefined ? (d.tieneTripleEje ? 1 : 0) : existing.tiene_triple_eje,
        d.notaInstitucional !== undefined ? d.notaInstitucional : existing.nota_institucional,
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_PLAN_ESTUDIO',
      entidad: 'planes_estudio',
      entidadId: id,
      detalle: { codigo: d.codigo ?? existing.codigo, vigente: vigente === 1 },
    });

    return c.json({ ok: true, id });
  });

  app.delete('/api/admin/planes/:id', requirePlanManage, async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(
      `SELECT id, codigo, nombre FROM planes_estudio WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{ id: number; codigo: string; nombre: string }>();
    if (!existing) return c.json({ error: 'Plan de estudios no encontrado.' }, 404);

    const [insc, cals] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS c FROM inscripciones_carrera WHERE plan_id = ?`)
        .bind(id)
        .first<{ c: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS c FROM calificaciones WHERE plan_id = ?`)
        .bind(id)
        .first<{ c: number }>(),
    ]);
    if ((insc?.c ?? 0) > 0 || (cals?.c ?? 0) > 0) {
      return c.json(
        {
          error:
            'No se puede eliminar un plan que tiene estudiantes inscriptos o calificaciones históricas. Podés pasarlo a estado Histórico (vigente = false).',
        },
        409,
      );
    }

    await c.env.DB.prepare(`DELETE FROM planes_estudio WHERE id = ?`).bind(id).run();
    await writeAudit(c, {
      accion: 'BAJA_PLAN_ESTUDIO',
      entidad: 'planes_estudio',
      entidadId: id,
      detalle: { codigo: existing.codigo, nombre: existing.nombre },
    });

    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* 2. ABM DE MATERIAS Y CORRELATIVIDADES                            */
  /* ================================================================ */
  app.post('/api/admin/planes/:planId/materias', requirePlanManage, async (c) => {
    const planId = Number.parseInt(c.req.param('planId'), 10);
    const plan = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE id = ? LIMIT 1`)
      .bind(planId)
      .first<{ id: number }>();
    if (!plan) return c.json({ error: 'Plan no encontrado.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = materiaCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de materia inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const dup = await c.env.DB.prepare(
      `SELECT id FROM materias WHERE plan_id = ? AND numero = ? LIMIT 1`,
    )
      .bind(planId, d.numero)
      .first<{ id: number }>();
    if (dup) {
      return c.json({ error: `Ya existe la materia N° ${d.numero} en este plan.` }, 409);
    }

    const res = await c.env.DB.prepare(
      `INSERT INTO materias (
         plan_id, numero, anio, regimen, campo, nombre,
         hc_semanales, hc_totales, cantidad_docentes, nota_auditoria
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        planId,
        d.numero,
        d.anio,
        d.regimen,
        d.campo,
        d.nombre,
        d.hcSemanales,
        d.hcTotales,
        d.cantidadDocentes,
        d.notaAuditoria ?? null,
      )
      .run();

    await c.env.DB.prepare(
      `UPDATE planes_estudio SET total_uc = (SELECT COUNT(*) FROM materias WHERE plan_id = ?) WHERE id = ?`,
    )
      .bind(planId, planId)
      .run();

    const newId = Number(res.meta.last_row_id);
    await writeAudit(c, {
      accion: 'ALTA_MATERIA',
      entidad: 'materias',
      entidadId: newId,
      detalle: { planId, numero: d.numero, nombre: d.nombre },
    });

    return c.json({ ok: true, id: newId }, 201);
  });

  app.put('/api/admin/materias/:id', requirePlanManage, async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM materias WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Materia no encontrada.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = materiaUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;

    await c.env.DB.prepare(
      `UPDATE materias
       SET numero = ?, anio = ?, regimen = ?, campo = ?, nombre = ?,
           hc_semanales = ?, hc_totales = ?, cantidad_docentes = ?, nota_auditoria = ?
       WHERE id = ?`,
    )
      .bind(
        d.numero ?? existing.numero,
        d.anio ?? existing.anio,
        d.regimen ?? existing.regimen,
        d.campo ?? existing.campo,
        d.nombre ?? existing.nombre,
        d.hcSemanales ?? existing.hc_semanales,
        d.hcTotales ?? existing.hc_totales,
        d.cantidadDocentes ?? existing.cantidad_docentes,
        d.notaAuditoria !== undefined ? d.notaAuditoria : existing.nota_auditoria,
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_MATERIA',
      entidad: 'materias',
      entidadId: id,
      detalle: { nombre: d.nombre ?? existing.nombre },
    });

    return c.json({ ok: true, id });
  });

  app.delete('/api/admin/materias/:id', requirePlanManage, async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(
      `SELECT id, plan_id, nombre FROM materias WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{ id: number; plan_id: number; nombre: string }>();
    if (!existing) return c.json({ error: 'Materia no encontrada.' }, 404);

    const cals = await c.env.DB.prepare(`SELECT COUNT(*) AS c FROM calificaciones WHERE materia_id = ?`)
      .bind(id)
      .first<{ c: number }>();
    if ((cals?.c ?? 0) > 0) {
      return c.json(
        { error: 'No se puede eliminar una materia que tiene calificaciones registradas.' },
        409,
      );
    }

    await c.env.DB.prepare(`DELETE FROM materias WHERE id = ?`).bind(id).run();
    await c.env.DB.prepare(
      `UPDATE planes_estudio SET total_uc = (SELECT COUNT(*) FROM materias WHERE plan_id = ?) WHERE id = ?`,
    )
      .bind(existing.plan_id, existing.plan_id)
      .run();

    await writeAudit(c, {
      accion: 'BAJA_MATERIA',
      entidad: 'materias',
      entidadId: id,
      detalle: { planId: existing.plan_id, nombre: existing.nombre },
    });

    return c.json({ ok: true });
  });

  app.post('/api/admin/materias/:materiaId/correlatividades', requirePlanManage, async (c) => {
    const materiaId = Number.parseInt(c.req.param('materiaId'), 10);
    const mat = await c.env.DB.prepare(`SELECT id, plan_id FROM materias WHERE id = ? LIMIT 1`)
      .bind(materiaId)
      .first<{ id: number; plan_id: number }>();
    if (!mat) return c.json({ error: 'Materia no encontrada.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = correlCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Regla de correlatividad inválida.' }, 400);
    }
    const d = parsed.data;
    const isAnioRule = d.tipo.startsWith('ANIO_COMPLETO');
    if (isAnioRule && !d.requiereAnio) {
      return c.json({ error: 'Indicá el año requerido (1, 2 o 3).' }, 400);
    }
    if (!isAnioRule && !d.requiereMateriaId) {
      return c.json({ error: 'Indicá la materia correlativa requerida.' }, 400);
    }
    if (!isAnioRule && d.requiereMateriaId === materiaId) {
      return c.json({ error: 'Una materia no puede ser correlativa de sí misma.' }, 400);
    }

    const res = await c.env.DB.prepare(
      `INSERT INTO correlatividades (plan_id, materia_id, tipo, requiere_materia_id, requiere_anio)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(
        mat.plan_id,
        materiaId,
        d.tipo,
        isAnioRule ? null : d.requiereMateriaId ?? null,
        isAnioRule ? d.requiereAnio ?? null : null,
      )
      .run();

    const newId = Number(res.meta.last_row_id);
    await writeAudit(c, {
      accion: 'ALTA_CORRELATIVIDAD',
      entidad: 'correlatividades',
      entidadId: newId,
      detalle: { materiaId, tipo: d.tipo },
    });

    return c.json({ ok: true, id: newId }, 201);
  });

  app.delete('/api/admin/correlatividades/:id', requirePlanManage, async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    await c.env.DB.prepare(`DELETE FROM correlatividades WHERE id = ?`).bind(id).run();
    await writeAudit(c, {
      accion: 'BAJA_CORRELATIVIDAD',
      entidad: 'correlatividades',
      entidadId: id,
    });
    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* 3. ABM COMPLETO DE USUARIOS                                      */
  /* ================================================================ */
  app.post('/api/admin/usuarios', requirePermission('usuarios:gestionar'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = usuarioCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de usuario inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const email = d.email.toLowerCase();
    const dup = await c.env.DB.prepare(`SELECT id FROM usuarios WHERE LOWER(email) = ? LIMIT 1`)
      .bind(email)
      .first<{ id: number }>();
    if (dup) return c.json({ error: `Ya existe un usuario con el correo "${email}".` }, 409);

    const res = await c.env.DB.prepare(
      `INSERT INTO usuarios (email, nombre, rol, activo) VALUES (?, ?, ?, ?)`,
    )
      .bind(email, d.nombre, d.rol, d.activo ? 1 : 0)
      .run();
    const newId = Number(res.meta.last_row_id);

    if (d.rol === 'DOCENTE') {
      const parts = d.nombre.trim().split(/\s+/);
      const apellido = parts.length > 1 ? parts[parts.length - 1] : d.nombre;
      const nombre = parts.length > 1 ? parts.slice(0, -1).join(' ') : d.nombre;
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO docentes_perfil (usuario_id, apellido, nombre, email_contacto)
         VALUES (?, ?, ?, ?)`,
      )
        .bind(newId, apellido, nombre, email)
        .run();
    }

    await writeAudit(c, {
      accion: 'ALTA_USUARIO',
      entidad: 'usuarios',
      entidadId: newId,
      detalle: { email, rol: d.rol },
    });

    return c.json({ ok: true, id: newId }, 201);
  });

  app.put('/api/admin/usuarios/:id', requirePermission('usuarios:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM usuarios WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Usuario no encontrado.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = usuarioUpdateSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Datos inválidos.' }, 400);
    const d = parsed.data;

    const currentUser = c.get('user')!;
    if (currentUser.userId === id && d.activo === false) {
      return c.json({ error: 'No podés desactivar tu propia cuenta de administrador.' }, 400);
    }

    await c.env.DB.prepare(
      `UPDATE usuarios
       SET email = ?, nombre = ?, rol = ?, activo = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
    )
      .bind(
        (d.email ?? String(existing.email)).toLowerCase(),
        d.nombre ?? existing.nombre,
        d.rol ?? existing.rol,
        d.activo !== undefined ? (d.activo ? 1 : 0) : existing.activo,
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_USUARIO',
      entidad: 'usuarios',
      entidadId: id,
      detalle: { rol: d.rol ?? existing.rol },
    });

    return c.json({ ok: true, id });
  });

  app.delete('/api/admin/usuarios/:id', requirePermission('usuarios:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const currentUser = c.get('user')!;
    if (currentUser.userId === id) {
      return c.json({ error: 'No podés eliminar tu propia cuenta.' }, 400);
    }
    const existing = await c.env.DB.prepare(`SELECT id, email, rol, activo FROM usuarios WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<{ id: number; email: string; rol: string; activo: number }>();
    if (!existing) return c.json({ error: 'Usuario no encontrado.' }, 404);

    if (existing.rol === 'ADMIN' && existing.activo === 1) {
      const admCount = await c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM usuarios WHERE rol = 'ADMIN' AND activo = 1`,
      ).first<{ cnt: number }>();
      if (Number(admCount?.cnt ?? 0) <= 1) {
        return c.json({ error: 'No se puede eliminar al último administrador activo del sistema.' }, 409);
      }
    }

    await c.env.DB.prepare(`DELETE FROM usuarios WHERE id = ?`).bind(id).run();
    await writeAudit(c, {
      accion: 'BAJA_USUARIO',
      entidad: 'usuarios',
      entidadId: id,
      detalle: { email: existing.email },
    });

    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* 4. ABM COMPLETO DE CÁTEDRAS + LISTADO DE DOCENTES                */
  /* ================================================================ */
  app.get(
    '/api/admin/docentes',
    requireAnyPermission(['catedras:administrar', 'mesas:gestionar', 'catedras:ver']),
    async (c) => {
      const { results } = await c.env.DB.prepare(
        `SELECT dp.id, dp.usuario_id, dp.apellido, dp.nombre, dp.titulo_habilitante, u.email
         FROM docentes_perfil dp
         JOIN usuarios u ON u.id = dp.usuario_id
         WHERE u.activo = 1
         ORDER BY dp.apellido ASC, dp.nombre ASC`,
      ).all();
      return c.json({
        docentes: (results ?? []).map((r) => {
          const row = r as Record<string, unknown>;
          return {
            id: row.id,
            usuarioId: row.usuario_id,
            apellido: row.apellido,
            nombre: row.nombre,
            nombreCompleto: `${row.apellido}, ${row.nombre}`,
            tituloHabilitante: row.titulo_habilitante ?? null,
            email: row.email,
          };
        }),
      });
    },
  );

  app.put('/api/admin/catedras/:id', requirePermission('catedras:administrar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM catedras WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Cátedra no encontrada.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = catedraUpdateSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Datos de cátedra inválidos.' }, 400);
    const d = parsed.data;

    await c.env.DB.prepare(
      `UPDATE catedras
       SET ciclo_lectivo = ?, cuatrimestre = ?, comision = ?,
           horario = ?, aula = ?, classroom_code = ?, activa = ?
       WHERE id = ?`,
    )
      .bind(
        d.cicloLectivo ?? existing.ciclo_lectivo,
        d.cuatrimestre ?? existing.cuatrimestre,
        d.comision ?? existing.comision,
        d.horario !== undefined ? d.horario : existing.horario,
        d.aula !== undefined ? d.aula : existing.aula,
        d.classroomCode !== undefined ? d.classroomCode : existing.classroom_code,
        d.activa !== undefined ? (d.activa ? 1 : 0) : existing.activa,
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_CATEDRA',
      entidad: 'catedras',
      entidadId: id,
    });

    return c.json({ ok: true, id });
  });

  app.delete('/api/admin/catedras/:id', requirePermission('catedras:administrar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT id FROM catedras WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<{ id: number }>();
    if (!existing) return c.json({ error: 'Cátedra no encontrada.' }, 404);

    await c.env.DB.prepare(`DELETE FROM catedras WHERE id = ?`).bind(id).run();
    await writeAudit(c, {
      accion: 'BAJA_CATEDRA',
      entidad: 'catedras',
      entidadId: id,
    });

    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* 5. COMPLETAR ABM DE ESTUDIANTES, VENTANAS Y MESAS                */
  /* ================================================================ */
  app.put('/api/secretaria/estudiantes/:id', requirePermission('estudiantes:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM estudiantes WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Estudiante no encontrado.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = estudianteUpdateSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Datos de estudiante inválidos.' }, 400);
    const d = parsed.data;

    await c.env.DB.prepare(
      `UPDATE estudiantes
       SET dni = ?, apellido = ?, nombre = ?, email_contacto = ?, telefono = ?,
           condicion_ingreso = ?, trayecto_introductorio = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
    )
      .bind(
        d.dni ? d.dni.replace(/\D/g, '') : existing.dni,
        d.apellido ?? existing.apellido,
        d.nombre ?? existing.nombre,
        d.emailContacto !== undefined ? d.emailContacto : existing.email_contacto,
        d.telefono !== undefined ? d.telefono : existing.telefono,
        d.condicionIngreso ?? existing.condicion_ingreso,
        d.trayectoIntroductorio !== undefined
          ? d.trayectoIntroductorio
            ? 1
            : 0
          : existing.trayecto_introductorio,
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_ESTUDIANTE',
      entidad: 'estudiantes',
      entidadId: id,
    });

    return c.json({ ok: true, id });
  });

  app.delete(
    '/api/secretaria/estudiantes/:id',
    requirePermission('estudiantes:gestionar'),
    async (c) => {
      const id = Number.parseInt(c.req.param('id'), 10);
      const existing = await c.env.DB.prepare(
        `SELECT id, dni, apellido, nombre FROM estudiantes WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: number; dni: string; apellido: string; nombre: string }>();
      if (!existing) return c.json({ error: 'Estudiante no encontrado.' }, 404);

      // Si tiene historial académico o legajo, realizar baja lógica para preservar integridad append-only
      const [calCnt, docCnt, inscCnt] = await Promise.all([
        c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM calificaciones WHERE estudiante_id = ?`).bind(id).first<{ cnt: number }>(),
        c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM documentos_estudiante WHERE estudiante_id = ?`).bind(id).first<{ cnt: number }>(),
        c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM inscripciones_carrera WHERE estudiante_id = ?`).bind(id).first<{ cnt: number }>(),
      ]);
      const hasHistory =
        Number(calCnt?.cnt ?? 0) > 0 ||
        Number(docCnt?.cnt ?? 0) > 0 ||
        Number(inscCnt?.cnt ?? 0) > 0;

      if (hasHistory) {
        await c.env.DB.prepare(`UPDATE estudiantes SET activo = 0 WHERE id = ?`).bind(id).run().catch(() => {});
        await c.env.DB.prepare(
          `UPDATE inscripciones_carrera SET estado = 'INACTIVO' WHERE estudiante_id = ? AND estado = 'REGULAR'`,
        )
          .bind(id)
          .run();
        await writeAudit(c, {
          accion: 'BAJA_LOGICA_ESTUDIANTE',
          entidad: 'estudiantes',
          entidadId: id,
          detalle: {
            dni: existing.dni,
            nombre: `${existing.apellido}, ${existing.nombre}`,
            motivo: 'Historial académico preservado (baja lógica)',
          },
        });
        return c.json({ ok: true, softDeleted: true });
      }

      await c.env.DB.prepare(`DELETE FROM estudiantes WHERE id = ?`).bind(id).run();
      await writeAudit(c, {
        accion: 'BAJA_ESTUDIANTE',
        entidad: 'estudiantes',
        entidadId: id,
        detalle: { dni: existing.dni, nombre: `${existing.apellido}, ${existing.nombre}` },
      });

      return c.json({ ok: true, softDeleted: false });
    },
  );

  app.delete('/api/secretaria/ventanas/:id', requirePermission('ventanas:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    await c.env.DB.prepare(`DELETE FROM ventanas_inscripcion WHERE id = ?`).bind(id).run();
    await writeAudit(c, {
      accion: 'BAJA_VENTANA_INSCRIPCION',
      entidad: 'ventanas_inscripcion',
      entidadId: id,
    });
    return c.json({ ok: true });
  });

  app.put('/api/secretaria/mesas/:id', requirePermission('mesas:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM mesas_final WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Mesa de final no encontrada.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = mesaUpdateSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Datos de mesa inválidos.' }, 400);
    const d = parsed.data;

    await c.env.DB.prepare(
      `UPDATE mesas_final SET llamado = ?, fecha = ?, hora = ?, aula = ?, estado = ? WHERE id = ?`,
    )
      .bind(
        d.llamado ?? existing.llamado,
        d.fecha ?? existing.fecha,
        d.hora !== undefined ? d.hora : existing.hora,
        d.aula !== undefined ? d.aula : existing.aula,
        d.estado ?? existing.estado,
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_MESA_FINAL',
      entidad: 'mesas_final',
      entidadId: id,
    });
    return c.json({ ok: true, id });
  });

  app.delete('/api/secretaria/mesas/:id', requirePermission('mesas:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const [actasCnt, resCnt] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM actas_final WHERE mesa_final_id = ?`).bind(id).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
      c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM mesa_final_resultados WHERE mesa_final_id = ?`).bind(id).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    ]);
    if (Number(actasCnt?.cnt ?? 0) > 0 || Number(resCnt?.cnt ?? 0) > 0) {
      return c.json(
        { error: 'No se puede eliminar una mesa que ya tiene actas escaneadas o resultados registrados.' },
        409,
      );
    }
    await c.env.DB.prepare(`DELETE FROM mesas_final WHERE id = ?`).bind(id).run();
    await writeAudit(c, {
      accion: 'BAJA_MESA_FINAL',
      entidad: 'mesas_final',
      entidadId: id,
    });
    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* ABM DE AULAS, EDIFICIOS Y PISOS                                  */
  /* ================================================================ */
  const edificioSchema = z.object({
    codigo: z.string().trim().min(1).max(30),
    nombre: z.string().trim().min(2).max(120),
    direccion: z.string().trim().max(200).nullable().optional(),
    tipoSede: z.enum(['SEDE_CENTRAL', 'ANEXO', 'EXTENSION_AULICA']).optional().default('SEDE_CENTRAL'),
    pisos: z.coerce.number().int().min(1).max(20).optional().default(3),
    observaciones: z.string().trim().max(400).nullable().optional(),
    activo: z.boolean().optional().default(true),
  });

  const aulaSchema = z.object({
    codigo: z.string().trim().min(1).max(40),
    nombre: z.string().trim().min(2).max(120),
    edificio: z.string().trim().min(1).max(120).default('Sede Central'),
    piso: z.string().trim().min(1).max(60).default('Planta Baja'),
    tipo: z.enum(['AULA', 'LABORATORIO', 'TALLER', 'AUDITORIO', 'VIRTUAL', 'ACCESO', 'OTRO']).default('AULA'),
    capacidad: z.coerce.number().int().min(1).max(2000).nullable().optional(),
    equipamiento: z.string().trim().max(300).nullable().optional(),
    observaciones: z.string().trim().max(400).nullable().optional(),
    activa: z.boolean().optional().default(true),
    color: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .nullable()
      .optional(),
    esDummy: z.boolean().optional().default(false),
    calleAcceso: z.string().trim().max(200).nullable().optional(),
    gridX: z.coerce.number().int().min(0).max(50).optional().default(0),
    gridY: z.coerce.number().int().min(0).max(20).optional().default(0),
    gridZ: z.coerce.number().int().min(0).max(50).optional().default(0),
    spanX: z.coerce.number().int().min(1).max(6).optional().default(1),
    spanZ: z.coerce.number().int().min(1).max(6).optional().default(1),
  });

  const aulaPosicionSchema = z.object({
    gridX: z.coerce.number().int().min(0).max(50),
    gridY: z.coerce.number().int().min(0).max(20),
    gridZ: z.coerce.number().int().min(0).max(50),
    spanX: z.coerce.number().int().min(1).max(6).optional(),
    spanZ: z.coerce.number().int().min(1).max(6).optional(),
    piso: z.string().trim().min(1).max(60).optional(),
    color: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .nullable()
      .optional(),
  });

  async function ensureEdificiosTableAndSeed(db: D1Database): Promise<void> {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS edificios (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          codigo TEXT NOT NULL UNIQUE,
          nombre TEXT NOT NULL UNIQUE,
          direccion TEXT,
          pisos INTEGER NOT NULL DEFAULT 3,
          observaciones TEXT,
          activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        )`,
      )
      .run();

    try {
      await db.prepare(`ALTER TABLE edificios ADD COLUMN tipo_sede TEXT DEFAULT 'SEDE_CENTRAL'`).run();
    } catch {
      // Ya existe tipo_sede
    }

    const cnt = await db.prepare(`SELECT COUNT(*) AS c FROM edificios`).first<{ c: number }>();
    if (Number(cnt?.c ?? 0) > 0) return;

    const defaults = [
      ['SEDE-CENTRAL', 'Sede Central', 'Trelew, Chubut', 3, 'Edificio principal del ISET N° 820'],
      ['CAMPUS-VIRTUAL', 'Campus Virtual', 'Google Workspace for Education', 1, 'Aulas virtuales sincrónicas'],
    ] as const;
    for (const [codigo, nombre, direccion, pisos, observaciones] of defaults) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO edificios (codigo, nombre, direccion, pisos, observaciones, activo)
           VALUES (?, ?, ?, ?, ?, 1)`,
        )
        .bind(codigo, nombre, direccion, pisos, observaciones)
        .run();
    }
  }

  async function ensureAulasTableAndSeed(db: D1Database): Promise<void> {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS aulas (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          codigo TEXT NOT NULL UNIQUE,
          nombre TEXT NOT NULL,
          edificio TEXT NOT NULL DEFAULT 'Sede Central',
          piso TEXT NOT NULL DEFAULT 'Planta Baja',
          tipo TEXT NOT NULL DEFAULT 'AULA' CHECK (
            tipo IN ('AULA', 'LABORATORIO', 'TALLER', 'AUDITORIO', 'VIRTUAL', 'ACCESO', 'OTRO')
          ),
          capacidad INTEGER,
          equipamiento TEXT,
          observaciones TEXT,
          activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
          grid_x INTEGER NOT NULL DEFAULT 0,
          grid_y INTEGER NOT NULL DEFAULT 0,
          grid_z INTEGER NOT NULL DEFAULT 0,
          span_x INTEGER NOT NULL DEFAULT 1,
          span_z INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        )`,
      )
      .run();

    // Idempotente para bases existentes creadas antes de 0012/0013
    for (const col of [
      'ALTER TABLE aulas ADD COLUMN grid_x INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE aulas ADD COLUMN grid_y INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE aulas ADD COLUMN grid_z INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE aulas ADD COLUMN span_x INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE aulas ADD COLUMN span_z INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE aulas ADD COLUMN color TEXT',
      'ALTER TABLE aulas ADD COLUMN es_dummy INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE aulas ADD COLUMN calle_acceso TEXT',
    ]) {
      await db.prepare(col).run().catch(() => {});
    }

    // Si la tabla aulas heredó el CHECK viejo sin 'ACCESO', migrarla limpiamente preservando filas
    try {
      const schemaRow = await db
        .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'aulas'`)
        .first<{ sql: string | null }>();
      if (schemaRow?.sql && !schemaRow.sql.includes("'ACCESO'")) {
        await db.prepare(`PRAGMA foreign_keys = OFF`).run();
        await db
          .prepare(
            `CREATE TABLE aulas_mig (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              codigo TEXT NOT NULL UNIQUE,
              nombre TEXT NOT NULL,
              edificio TEXT NOT NULL DEFAULT 'Sede Central',
              piso TEXT NOT NULL DEFAULT 'Planta Baja',
              tipo TEXT NOT NULL DEFAULT 'AULA' CHECK (
                tipo IN ('AULA', 'LABORATORIO', 'TALLER', 'AUDITORIO', 'VIRTUAL', 'ACCESO', 'OTRO')
              ),
              capacidad INTEGER,
              equipamiento TEXT,
              observaciones TEXT,
              activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
              grid_x INTEGER NOT NULL DEFAULT 0,
              grid_y INTEGER NOT NULL DEFAULT 0,
              grid_z INTEGER NOT NULL DEFAULT 0,
              span_x INTEGER NOT NULL DEFAULT 1,
              span_z INTEGER NOT NULL DEFAULT 1,
              color TEXT,
              es_dummy INTEGER NOT NULL DEFAULT 0 CHECK (es_dummy IN (0, 1)),
              calle_acceso TEXT,
              created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
              updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            )`,
          )
          .run();
        await db
          .prepare(
            `INSERT INTO aulas_mig
             (id, codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, observaciones, activa,
              grid_x, grid_y, grid_z, span_x, span_z, color, es_dummy, calle_acceso, created_at, updated_at)
             SELECT id, codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, observaciones, activa,
              grid_x, grid_y, grid_z, span_x, span_z, color, es_dummy, calle_acceso, created_at, updated_at
             FROM aulas`,
          )
          .run();
        await db.prepare(`DROP TABLE aulas`).run();
        await db.prepare(`ALTER TABLE aulas_mig RENAME TO aulas`).run();
        await db.prepare(`PRAGMA foreign_keys = ON`).run();
      }
    } catch {
      // ignore if already migrated
    }

    const cnt = await db.prepare(`SELECT COUNT(*) AS c FROM aulas`).first<{ c: number }>();
    if (Number(cnt?.c ?? 0) > 0) return;

    const defaults = [
      ['A-101', 'Aula 101', 'Sede Central', 'Planta Baja', 'AULA', 35, 'Pizarra blanca, proyector', 0, 0, 0, 1, 1],
      ['A-102', 'Aula 102', 'Sede Central', 'Planta Baja', 'AULA', 35, 'Pizarra blanca, TV 55"', 2, 0, 0, 1, 1],
      ['TAL-CONF', 'Taller de Indumentaria', 'Sede Central', 'Planta Baja', 'TALLER', 22, 'Máquinas industriales, mesas de corte', 0, 0, 2, 2, 1],
      ['LAB-INF', 'Laboratorio de Informática', 'Sede Central', '1° Piso', 'LABORATORIO', 28, '28 PCs, proyector, red LAN', 0, 1, 0, 2, 1],
      ['TAL-MM', 'Taller de Multimedios', 'Sede Central', '1° Piso', 'TALLER', 24, 'Islas de edición, consola de audio', 2, 1, 1, 1, 2],
      ['A-VIRTUAL', 'Aula Virtual Institucional', 'Campus Virtual', 'Online', 'VIRTUAL', 100, 'Google Meet / Classroom', 3, 2, 0, 1, 1],
    ] as const;

    for (const [codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, gx, gy, gz, sx, sz] of defaults) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO aulas
           (codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, activa, grid_x, grid_y, grid_z, span_x, span_z)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
        )
        .bind(codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, gx, gy, gz, sx, sz)
        .run();
    }
  }

  app.get('/api/edificios', requireAuth(), async (c) => {
    await ensureEdificiosTableAndSeed(c.env.DB);
    const { results } = await c.env.DB.prepare(
      `SELECT id, codigo, nombre, direccion, tipo_sede, pisos, observaciones, activo
       FROM edificios
       ORDER BY activo DESC, nombre ASC`,
    ).all();
    return c.json({
      edificios: ((results ?? []) as Array<Record<string, unknown>>).map((r) => ({
        id: Number(r.id),
        codigo: String(r.codigo),
        nombre: String(r.nombre),
        direccion: r.direccion ? String(r.direccion) : null,
        tipoSede: String(r.tipo_sede ?? 'SEDE_CENTRAL'),
        pisos: Number(r.pisos ?? 3),
        observaciones: r.observaciones ? String(r.observaciones) : null,
        activo: r.activo === 1,
      })),
    });
  });

  app.post(
    '/api/edificios',
    requireAnyPermission(['catedras:administrar', 'calendario_academico:gestionar']),
    async (c) => {
      await ensureEdificiosTableAndSeed(c.env.DB);
      const body = await c.req.json().catch(() => null);
      const parsed = edificioSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de edificio inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      const dup = await c.env.DB.prepare(
        `SELECT id FROM edificios WHERE UPPER(codigo) = UPPER(?) OR LOWER(nombre) = LOWER(?) LIMIT 1`,
      )
        .bind(d.codigo, d.nombre)
        .first<{ id: number }>();
      if (dup) return c.json({ error: `Ya existe un edificio con ese código o nombre.` }, 409);

      const ins = await c.env.DB.prepare(
        `INSERT INTO edificios (codigo, nombre, direccion, tipo_sede, pisos, observaciones, activo)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.codigo,
          d.nombre,
          d.direccion ?? null,
          d.tipoSede,
          d.pisos,
          d.observaciones ?? null,
          d.activo ? 1 : 0,
        )
        .run();
      const newId = Number(ins.meta.last_row_id);
      await writeAudit(c, {
        accion: 'ALTA_EDIFICIO',
        entidad: 'edificios',
        entidadId: newId,
        detalle: { codigo: d.codigo, nombre: d.nombre, tipoSede: d.tipoSede, pisos: d.pisos },
      });
      return c.json({ ok: true, id: newId }, 201);
    },
  );

  app.put(
    '/api/edificios/:id',
    requireAnyPermission(['catedras:administrar', 'calendario_academico:gestionar']),
    async (c) => {
      await ensureEdificiosTableAndSeed(c.env.DB);
      const id = Number.parseInt(c.req.param('id'), 10);
      const body = await c.req.json().catch(() => null);
      const parsed = edificioSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de edificio inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      const prev = await c.env.DB.prepare(`SELECT nombre FROM edificios WHERE id = ? LIMIT 1`)
        .bind(id)
        .first<{ nombre: string }>();
      await c.env.DB.prepare(
        `UPDATE edificios
         SET codigo = ?, nombre = ?, direccion = ?, tipo_sede = ?, pisos = ?, observaciones = ?, activo = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(
          d.codigo,
          d.nombre,
          d.direccion ?? null,
          d.tipoSede,
          d.pisos,
          d.observaciones ?? null,
          d.activo ? 1 : 0,
          id,
        )
        .run();
      // Si renombró el edificio, sincronizar nombre en aulas vinculadas
      if (prev && prev.nombre !== d.nombre) {
        await c.env.DB.prepare(`UPDATE aulas SET edificio = ? WHERE edificio = ?`)
          .bind(d.nombre, prev.nombre)
          .run()
          .catch(() => {});
      }
      await writeAudit(c, {
        accion: 'MODIFICACION_EDIFICIO',
        entidad: 'edificios',
        entidadId: id,
        detalle: { codigo: d.codigo, nombre: d.nombre, pisos: d.pisos },
      });
      return c.json({ ok: true, id });
    },
  );

  app.delete(
    '/api/edificios/:id',
    requireAnyPermission(['catedras:administrar', 'calendario_academico:gestionar']),
    async (c) => {
      await ensureEdificiosTableAndSeed(c.env.DB);
      const id = Number.parseInt(c.req.param('id'), 10);
      await c.env.DB.prepare(`DELETE FROM edificios WHERE id = ?`).bind(id).run();
      await writeAudit(c, {
        accion: 'BAJA_EDIFICIO',
        entidad: 'edificios',
        entidadId: id,
      });
      return c.json({ ok: true });
    },
  );

  app.get('/api/aulas', requireAuth(), async (c) => {
    await ensureEdificiosTableAndSeed(c.env.DB);
    await ensureAulasTableAndSeed(c.env.DB);
    const { results } = await c.env.DB.prepare(
      `SELECT id, codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, observaciones, activa,
              grid_x, grid_y, grid_z, span_x, span_z, color, es_dummy, calle_acceso
       FROM aulas
       ORDER BY activa DESC, es_dummy ASC, edificio ASC, grid_y ASC, piso ASC, nombre ASC`,
    ).all();

    return c.json({
      aulas: ((results ?? []) as Array<Record<string, unknown>>).map((r) => ({
        id: Number(r.id),
        codigo: String(r.codigo),
        nombre: String(r.nombre),
        edificio: String(r.edificio),
        piso: String(r.piso),
        tipo: String(r.tipo),
        capacidad: r.capacidad !== null ? Number(r.capacidad) : null,
        equipamiento: r.equipamiento ? String(r.equipamiento) : null,
        observaciones: r.observaciones ? String(r.observaciones) : null,
        activa: r.activa === 1,
        color: r.color ? String(r.color) : null,
        esDummy: r.es_dummy === 1,
        calleAcceso: r.calle_acceso ? String(r.calle_acceso) : null,
        gridX: Number(r.grid_x ?? 0),
        gridY: Number(r.grid_y ?? 0),
        gridZ: Number(r.grid_z ?? 0),
        spanX: Number(r.span_x ?? 1),
        spanZ: Number(r.span_z ?? 1),
        etiqueta: `${r.nombre} · ${r.edificio} (${r.piso})`,
      })),
    });
  });

  app.post(
    '/api/aulas',
    requireAnyPermission(['catedras:administrar', 'calendario_academico:gestionar']),
    async (c) => {
      await ensureAulasTableAndSeed(c.env.DB);
      const body = await c.req.json().catch(() => null);
      const parsed = aulaSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de aula inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      const dup = await c.env.DB.prepare(`SELECT id FROM aulas WHERE UPPER(codigo) = UPPER(?) LIMIT 1`)
        .bind(d.codigo)
        .first<{ id: number }>();
      if (dup) return c.json({ error: `Ya existe un aula con código "${d.codigo}".` }, 409);

      const ins = await c.env.DB.prepare(
        `INSERT INTO aulas (codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, observaciones, activa, color, es_dummy, calle_acceso, grid_x, grid_y, grid_z, span_x, span_z)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.codigo,
          d.nombre,
          d.edificio,
          d.piso,
          d.esDummy ? 'OTRO' : d.tipo,
          d.esDummy || d.tipo === 'ACCESO' ? null : (d.capacidad ?? null),
          d.equipamiento ?? null,
          d.observaciones ?? null,
          d.activa ? 1 : 0,
          d.color ?? (d.esDummy ? '#94A3B8' : d.tipo === 'ACCESO' ? '#10B981' : null),
          d.esDummy ? 1 : 0,
          d.tipo === 'ACCESO' ? (d.calleAcceso ?? null) : null,
          d.gridX,
          d.gridY,
          d.gridZ,
          d.spanX,
          d.spanZ,
        )
        .run();
      const newId = Number(ins.meta.last_row_id);
      await writeAudit(c, {
        accion: 'ALTA_AULA',
        entidad: 'aulas',
        entidadId: newId,
        detalle: { codigo: d.codigo, nombre: d.nombre, edificio: d.edificio, piso: d.piso, esDummy: d.esDummy },
      });
      return c.json({ ok: true, id: newId }, 201);
    },
  );

  app.put(
    '/api/aulas/:id',
    requireAnyPermission(['catedras:administrar', 'calendario_academico:gestionar']),
    async (c) => {
      await ensureAulasTableAndSeed(c.env.DB);
      const id = Number.parseInt(c.req.param('id'), 10);
      const body = await c.req.json().catch(() => null);
      const parsed = aulaSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de aula inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      await c.env.DB.prepare(
        `UPDATE aulas
         SET codigo = ?, nombre = ?, edificio = ?, piso = ?, tipo = ?, capacidad = ?,
             equipamiento = ?, observaciones = ?, activa = ?, color = ?, es_dummy = ?, calle_acceso = ?,
             grid_x = ?, grid_y = ?, grid_z = ?, span_x = ?, span_z = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(
          d.codigo,
          d.nombre,
          d.edificio,
          d.piso,
          d.esDummy ? 'OTRO' : d.tipo,
          d.esDummy || d.tipo === 'ACCESO' ? null : (d.capacidad ?? null),
          d.equipamiento ?? null,
          d.observaciones ?? null,
          d.activa ? 1 : 0,
          d.color ?? (d.esDummy ? '#94A3B8' : d.tipo === 'ACCESO' ? '#10B981' : null),
          d.esDummy ? 1 : 0,
          d.tipo === 'ACCESO' ? (d.calleAcceso ?? null) : null,
          d.gridX,
          d.gridY,
          d.gridZ,
          d.spanX,
          d.spanZ,
          id,
        )
        .run();
      await writeAudit(c, {
        accion: 'MODIFICACION_AULA',
        entidad: 'aulas',
        entidadId: id,
        detalle: { codigo: d.codigo, nombre: d.nombre, edificio: d.edificio, piso: d.piso, color: d.color ?? null, esDummy: d.esDummy },
      });
      return c.json({ ok: true, id });
    },
  );

  app.patch(
    '/api/aulas/:id/posicion',
    requireAnyPermission(['catedras:administrar', 'calendario_academico:gestionar']),
    async (c) => {
      await ensureAulasTableAndSeed(c.env.DB);
      const id = Number.parseInt(c.req.param('id'), 10);
      const body = await c.req.json().catch(() => null);
      const parsed = aulaPosicionSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Coordenadas 3D inválidas.', detalles: parsed.error.flatten() }, 400);
      }
      const existing = await c.env.DB.prepare(
        `SELECT id, edificio, span_x, span_z, color FROM aulas WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: number; edificio: string; span_x: number; span_z: number; color: string | null }>();
      if (!existing) return c.json({ error: 'Aula no encontrada.' }, 404);

      const d = parsed.data;
      const sx = d.spanX ?? existing.span_x ?? 1;
      const sz = d.spanZ ?? existing.span_z ?? 1;
      const nextColor = d.color !== undefined ? d.color : existing.color;
      const pisoLabel =
        d.piso ?? (d.gridY === 0 ? 'Planta Baja' : `${d.gridY}° Piso`);

      await c.env.DB.prepare(
        `UPDATE aulas
         SET grid_x = ?, grid_y = ?, grid_z = ?, span_x = ?, span_z = ?, piso = ?, color = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(d.gridX, d.gridY, d.gridZ, sx, sz, pisoLabel, nextColor, id)
        .run();

      await writeAudit(c, {
        accion: 'MOVER_AULA_VOXEL_3D',
        entidad: 'aulas',
        entidadId: id,
        detalle: { gridX: d.gridX, gridY: d.gridY, gridZ: d.gridZ, spanX: sx, spanZ: sz, piso: pisoLabel, color: nextColor },
      });

      return c.json({ ok: true, id, gridX: d.gridX, gridY: d.gridY, gridZ: d.gridZ, spanX: sx, spanZ: sz, piso: pisoLabel, color: nextColor });
    },
  );

  app.delete(
    '/api/aulas/:id',
    requireAnyPermission(['catedras:administrar', 'calendario_academico:gestionar']),
    async (c) => {
      await ensureAulasTableAndSeed(c.env.DB);
      const id = Number.parseInt(c.req.param('id'), 10);
      await c.env.DB.prepare(`DELETE FROM aulas WHERE id = ?`).bind(id).run();
      await writeAudit(c, {
        accion: 'BAJA_AULA',
        entidad: 'aulas',
        entidadId: id,
      });
      return c.json({ ok: true });
    },
  );

  /* ================================================================ */
  /* ABM DE ROLES DE CÁTEDRA                                          */
  /* ================================================================ */
  const rolCatedraSchema = z.object({
    codigo: z
      .string()
      .trim()
      .min(2)
      .max(50)
      .regex(/^[A-Za-z0-9_\-\s]+$/, 'El código solo puede contener letras, números, guiones o guion bajo.'),
    nombre: z.string().trim().min(2).max(120),
    descripcion: z.string().trim().max(300).nullable().optional(),
    orden: z.coerce.number().int().min(0).max(9999).optional().default(100),
    activo: z.boolean().optional().default(true),
  });

  function normalizeRolCatedraCodigo(raw: string): string {
    return raw
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_')
      .replace(/_+/g, '_');
  }

  app.get('/api/roles-catedra', requireAuth(), async (c) => {
    await ensureRolesCatedraTable(c.env.DB);
    const { results } = await c.env.DB.prepare(
      `SELECT id, codigo, nombre, descripcion, orden, activo, created_at, updated_at
       FROM roles_catedra
       ORDER BY activo DESC, orden ASC, nombre ASC`,
    ).all();

    return c.json({
      roles: ((results ?? []) as Array<Record<string, unknown>>).map((r) => ({
        id: Number(r.id),
        codigo: String(r.codigo),
        nombre: String(r.nombre),
        descripcion: r.descripcion ? String(r.descripcion) : null,
        orden: Number(r.orden ?? 100),
        activo: r.activo === 1,
        createdAt: r.created_at ? String(r.created_at) : null,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
      })),
    });
  });

  app.post(
    '/api/roles-catedra',
    requireAnyPermission(['catedras:administrar', 'rbac:gestionar']),
    async (c) => {
      await ensureRolesCatedraTable(c.env.DB);
      const body = await c.req.json().catch(() => null);
      const parsed = rolCatedraSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de rol de cátedra inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      const codigo = normalizeRolCatedraCodigo(d.codigo);
      const dup = await c.env.DB.prepare(
        `SELECT id FROM roles_catedra WHERE UPPER(codigo) = UPPER(?) LIMIT 1`,
      )
        .bind(codigo)
        .first<{ id: number }>();
      if (dup) {
        return c.json({ error: `Ya existe un rol de cátedra con código "${codigo}".` }, 409);
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO roles_catedra (codigo, nombre, descripcion, orden, activo)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(codigo, d.nombre, d.descripcion ?? null, d.orden, d.activo ? 1 : 0)
        .run();
      const newId = Number(ins.meta.last_row_id);

      await writeAudit(c, {
        accion: 'ALTA_ROL_CATEDRA',
        entidad: 'roles_catedra',
        entidadId: newId,
        detalle: { codigo, nombre: d.nombre, orden: d.orden, activo: d.activo },
      });

      return c.json({ ok: true, id: newId, codigo }, 201);
    },
  );

  app.put(
    '/api/roles-catedra/:id',
    requireAnyPermission(['catedras:administrar', 'rbac:gestionar']),
    async (c) => {
      await ensureRolesCatedraTable(c.env.DB);
      const id = Number.parseInt(c.req.param('id'), 10);
      if (!Number.isInteger(id) || id <= 0) {
        return c.json({ error: 'ID de rol inválido.' }, 400);
      }
      const prev = await c.env.DB.prepare(
        `SELECT id, codigo FROM roles_catedra WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: number; codigo: string }>();
      if (!prev) return c.json({ error: 'Rol de cátedra no encontrado.' }, 404);

      const body = await c.req.json().catch(() => null);
      const parsed = rolCatedraSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Datos de rol de cátedra inválidos.', detalles: parsed.error.flatten() }, 400);
      }
      const d = parsed.data;
      const codigo = normalizeRolCatedraCodigo(d.codigo);

      const dup = await c.env.DB.prepare(
        `SELECT id FROM roles_catedra WHERE UPPER(codigo) = UPPER(?) AND id != ? LIMIT 1`,
      )
        .bind(codigo, id)
        .first<{ id: number }>();
      if (dup) {
        return c.json({ error: `Ya existe otro rol de cátedra con código "${codigo}".` }, 409);
      }

      await c.env.DB.prepare(
        `UPDATE roles_catedra
         SET codigo = ?, nombre = ?, descripcion = ?, orden = ?, activo = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(codigo, d.nombre, d.descripcion ?? null, d.orden, d.activo ? 1 : 0, id)
        .run();

      // Si cambió el código, mantener consistencia en catedra_docentes
      if (prev.codigo !== codigo) {
        await c.env.DB.prepare(
          `UPDATE catedra_docentes SET rol_en_catedra = ? WHERE rol_en_catedra = ?`,
        )
          .bind(codigo, prev.codigo)
          .run();
      }

      await writeAudit(c, {
        accion: 'MODIFICACION_ROL_CATEDRA',
        entidad: 'roles_catedra',
        entidadId: id,
        detalle: { codigoAnterior: prev.codigo, codigo, nombre: d.nombre, orden: d.orden, activo: d.activo },
      });

      return c.json({ ok: true, id, codigo });
    },
  );

  app.delete(
    '/api/roles-catedra/:id',
    requireAnyPermission(['catedras:administrar', 'rbac:gestionar']),
    async (c) => {
      await ensureRolesCatedraTable(c.env.DB);
      const id = Number.parseInt(c.req.param('id'), 10);
      if (!Number.isInteger(id) || id <= 0) {
        return c.json({ error: 'ID de rol inválido.' }, 400);
      }
      const existing = await c.env.DB.prepare(
        `SELECT id, codigo, nombre FROM roles_catedra WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: number; codigo: string; nombre: string }>();
      if (!existing) return c.json({ error: 'Rol de cátedra no encontrado.' }, 404);

      const used = await c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM catedra_docentes WHERE UPPER(rol_en_catedra) = UPPER(?)`,
      )
        .bind(existing.codigo)
        .first<{ cnt: number }>();
      if (Number(used?.cnt ?? 0) > 0) {
        return c.json(
          {
            error: `No se puede eliminar el rol "${existing.nombre}" porque está asignado a ${used?.cnt} docente(s) en cátedras. Podés desactivarlo.`,
          },
          409,
        );
      }

      await c.env.DB.prepare(`DELETE FROM roles_catedra WHERE id = ?`).bind(id).run();
      await writeAudit(c, {
        accion: 'BAJA_ROL_CATEDRA',
        entidad: 'roles_catedra',
        entidadId: id,
        detalle: { codigo: existing.codigo, nombre: existing.nombre },
      });
      return c.json({ ok: true });
    },
  );
}

import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  buildRamSnapshotForCondicion,
  validarCalificacionRAM,
  type CondicionCalificacion,
} from '../domain';
import {
  getEffectivePermissionsForUser,
  requireAuth,
  requirePermission,
} from './auth';
import type { AppVars, Env } from './env';
import { buildSecureFileHeaders, validateUploadedBinary } from './file-security';
import { triggerAutoSyncForAllConnected } from './gcal-sync';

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
      getClientIp(c),
    )
    .run();
}

function base64ToUint8Array(rawB64: string): Uint8Array | null {
  try {
    const cleaned = rawB64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    if (!cleaned) return null;
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function ensureMesasActasTables(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS coordinadores_carrera (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE CASCADE,
        activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (usuario_id, plan_id)
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS actas_final (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mesa_final_id INTEGER NOT NULL REFERENCES mesas_final(id) ON DELETE CASCADE,
        numero_acta TEXT,
        libro TEXT,
        folio TEXT,
        nombre_archivo TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        tamano_bytes INTEGER NOT NULL DEFAULT 0,
        storage_mode TEXT NOT NULL DEFAULT 'D1' CHECK (storage_mode IN ('D1', 'R2')),
        archivo_base64 TEXT,
        r2_key TEXT,
        observaciones TEXT,
        subido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS mesa_final_resultados (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mesa_final_id INTEGER NOT NULL REFERENCES mesas_final(id) ON DELETE CASCADE,
        estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
        inscripcion_final_id INTEGER REFERENCES inscripciones_final(id) ON DELETE SET NULL,
        calificacion_id INTEGER REFERENCES calificaciones(id) ON DELETE SET NULL,
        asistencia TEXT NOT NULL DEFAULT 'PRESENTE' CHECK (asistencia IN ('PRESENTE', 'AUSENTE')),
        nota REAL CHECK (nota IS NULL OR (nota >= 1 AND nota <= 10)),
        condicion TEXT NOT NULL CHECK (condicion IN ('Final', 'Libre', 'Desaprobada', 'Ausente')),
        observaciones TEXT,
        cargado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (mesa_final_id, estudiante_id)
      )`,
    )
    .run();
}

async function getUserCoordinatedPlanIds(db: D1Database, userId: number): Promise<Set<number>> {
  await ensureMesasActasTables(db);
  const { results } = await db
    .prepare(`SELECT plan_id FROM coordinadores_carrera WHERE usuario_id = ? AND activo = 1`)
    .bind(userId)
    .all<{ plan_id: number }>();
  return new Set((results ?? []).map((r) => r.plan_id));
}

async function canManageMesaForPlan(
  db: D1Database,
  user: { userId: number; rol: 'ESTUDIANTE' | 'DOCENTE' | 'SECRETARIA' | 'ADMIN' | 'AUDITORIA' },
  planId: number,
): Promise<boolean> {
  const { roles, permisos: perms } = await getEffectivePermissionsForUser(db, user.userId, user.rol);
  if (roles.length === 1 && roles[0] === 'AUDITORIA') return false;
  if (perms.has('mesas:gestionar')) return true;
  const coordPlans = await getUserCoordinatedPlanIds(db, user.userId);
  return coordPlans.has(planId);
}

const coordinadorCreateSchema = z.object({
  usuarioId: z.coerce.number().int().positive(),
  planId: z.coerce.number().int().positive(),
});

function computeDeadlineDate(fechaYmd: string, diasAntes: number): string {
  const parts = fechaYmd.split('-').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return fechaYmd;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  dt.setUTCDate(dt.getUTCDate() - Math.max(0, diasAntes));
  return dt.toISOString().slice(0, 10);
}

async function validateMesaConflicts(
  db: D1Database,
  params: {
    excludeMesaId?: number;
    fecha: string;
    hora: string | null;
    aula: string | null;
    presidenteId: number | null;
    vocal1Id: number | null;
    vocal2Id: number | null;
  },
): Promise<string | null> {
  const tribunalIds = [params.presidenteId, params.vocal1Id, params.vocal2Id].filter(
    (x): x is number => typeof x === 'number' && x > 0,
  );
  if (new Set(tribunalIds).size !== tribunalIds.length) {
    return 'Un mismo docente no puede ocupar dos cargos en el tribunal de la misma mesa.';
  }

  const sameSlot = await db
    .prepare(
      `SELECT mf.id, mf.hora, mf.aula, mf.presidente_id, mf.vocal1_id, mf.vocal2_id, m.nombre AS materia_nombre
       FROM mesas_final mf
       JOIN materias m ON m.id = mf.materia_id
       WHERE mf.fecha = ? AND mf.estado != 'SUSPENDIDA' ${params.excludeMesaId ? 'AND mf.id != ?' : ''}`,
    )
    .bind(...(params.excludeMesaId ? [params.fecha, params.excludeMesaId] : [params.fecha]))
    .all();

  const normHora = (params.hora ?? '').trim();
  const normAula = (params.aula ?? '').trim().toLowerCase();

  for (const row of (sameSlot.results ?? []) as Array<Record<string, unknown>>) {
    const otherHora = String(row.hora ?? '').trim();
    const sameTime = !normHora || !otherHora || normHora === otherHora;
    if (!sameTime) continue;

    if (normAula && String(row.aula ?? '').trim().toLowerCase() === normAula) {
      return `Choque de aula: "${params.aula}" ya está asignada a la mesa de "${row.materia_nombre}" el ${params.fecha}${otherHora ? ` a las ${otherHora}` : ''}.`;
    }

    const otherTribunal = new Set(
      [row.presidente_id, row.vocal1_id, row.vocal2_id]
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v) && v > 0),
    );
    for (const docId of tribunalIds) {
      if (otherTribunal.has(docId)) {
        return `Choque de tribunal: uno de los docentes ya integra la mesa de "${row.materia_nombre}" el ${params.fecha}${otherHora ? ` a las ${otherHora}` : ''}.`;
      }
    }
  }
  return null;
}

const mesaCreateSchema = z.object({
  planId: z.coerce.number().int().positive().optional(),
  planCodigo: z.string().trim().min(2).max(60).optional(),
  materiaId: z.coerce.number().int().positive(),
  cicloLectivo: z.coerce.number().int().min(2000).max(2100).optional(),
  llamado: z.string().trim().min(2).max(100),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha YYYY-MM-DD requerida'),
  hora: z.string().trim().max(20).nullable().optional(),
  aula: z.string().trim().max(80).nullable().optional(),
  presidenteId: z.coerce.number().int().positive().nullable().optional(),
  vocal1Id: z.coerce.number().int().positive().nullable().optional(),
  vocal2Id: z.coerce.number().int().positive().nullable().optional(),
  libro: z.string().trim().max(40).nullable().optional(),
  folio: z.string().trim().max(40).nullable().optional(),
  diasLimiteInscripcion: z.coerce.number().int().min(0).max(60).optional(),
  diasLimiteBaja: z.coerce.number().int().min(0).max(60).optional(),
  estado: z.enum(['ABIERTA', 'CERRADA', 'SUSPENDIDA']).optional().default('ABIERTA'),
});

const mesaUpdateSchema = z.object({
  llamado: z.string().trim().min(2).max(100).optional(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  hora: z.string().trim().max(20).nullable().optional(),
  aula: z.string().trim().max(80).nullable().optional(),
  presidenteId: z.coerce.number().int().positive().nullable().optional(),
  vocal1Id: z.coerce.number().int().positive().nullable().optional(),
  vocal2Id: z.coerce.number().int().positive().nullable().optional(),
  libro: z.string().trim().max(40).nullable().optional(),
  folio: z.string().trim().max(40).nullable().optional(),
  diasLimiteInscripcion: z.coerce.number().int().min(0).max(60).optional(),
  diasLimiteBaja: z.coerce.number().int().min(0).max(60).optional(),
  estado: z.enum(['ABIERTA', 'CERRADA', 'SUSPENDIDA']).optional(),
});

const resultadoMesaSchema = z.object({
  estudianteId: z.coerce.number().int().positive(),
  asistencia: z.enum(['PRESENTE', 'AUSENTE']).default('PRESENTE'),
  condicion: z.enum(['Final', 'Libre', 'Desaprobada', 'Ausente']),
  nota: z.number().nullable().optional(),
  observaciones: z.string().trim().max(400).nullable().optional(),
});

export function registerMesasActasRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  /* ================================================================ */
  /* 1. COORDINADORES DE CARRERA                                      */
  /* ================================================================ */
  app.get('/api/coordinadores', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;

    const { results } = await c.env.DB.prepare(
      `SELECT cc.id, cc.usuario_id, u.nombre AS usuario_nombre, u.email AS usuario_email, u.rol AS usuario_rol,
              cc.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre, cc.created_at
       FROM coordinadores_carrera cc
       JOIN usuarios u ON u.id = cc.usuario_id
       JOIN planes_estudio p ON p.id = cc.plan_id
       WHERE cc.activo = 1
       ORDER BY p.nombre_corto ASC, u.nombre ASC`,
    ).all();

    const list = ((results ?? []) as Record<string, unknown>[]).map((r) => ({
      id: r.id,
      usuarioId: Number(r.usuario_id),
      usuarioNombre: r.usuario_nombre,
      usuarioEmail: r.usuario_email,
      usuarioRol: r.usuario_rol,
      planId: Number(r.plan_id),
      planCodigo: r.plan_codigo,
      planNombre: r.plan_nombre,
      createdAt: r.created_at,
    }));

    const misPlanesCoordinados = list
      .filter((x) => x.usuarioId === user.userId)
      .map((x) => ({ planId: x.planId, planCodigo: x.planCodigo, planNombre: x.planNombre }));

    return c.json({ coordinadores: list, misPlanesCoordinados });
  });

  app.post('/api/admin/coordinadores', requirePermission('usuarios:gestionar'), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const body = await c.req.json().catch(() => null);
    const parsed = coordinadorCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de coordinador inválidos.' }, 400);
    }

    const res = await c.env.DB.prepare(
      `INSERT INTO coordinadores_carrera (usuario_id, plan_id, activo)
       VALUES (?, ?, 1)
       ON CONFLICT(usuario_id, plan_id) DO UPDATE SET activo = 1`,
    )
      .bind(parsed.data.usuarioId, parsed.data.planId)
      .run();

    const id = Number(res.meta.last_row_id);
    await writeAudit(c, {
      accion: 'ASIGNAR_COORDINADOR_CARRERA',
      entidad: 'coordinadores_carrera',
      entidadId: id,
      detalle: parsed.data,
    });
    return c.json({ ok: true, id }, 201);
  });

  app.delete('/api/admin/coordinadores/:id', requirePermission('usuarios:gestionar'), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const id = Number.parseInt(c.req.param('id'), 10);
    await c.env.DB.prepare(`DELETE FROM coordinadores_carrera WHERE id = ?`).bind(id).run();
    await writeAudit(c, {
      accion: 'QUITAR_COORDINADOR_CARRERA',
      entidad: 'coordinadores_carrera',
      entidadId: id,
    });
    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* 2. MESAS DE FINAL (HISTORIAL POR MATERIA + HABILITACIÓN)         */
  /* ================================================================ */
  app.get('/api/mesas-final', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const planIdQ = c.req.query('planId');
    const materiaIdQ = c.req.query('materiaId');
    const estadoQ = c.req.query('estado')?.trim().toUpperCase();

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (planIdQ) {
      conditions.push('mf.plan_id = ?');
      params.push(Number(planIdQ));
    }
    if (materiaIdQ) {
      conditions.push('mf.materia_id = ?');
      params.push(Number(materiaIdQ));
    }
    if (estadoQ && ['ABIERTA', 'CERRADA', 'SUSPENDIDA'].includes(estadoQ)) {
      conditions.push('mf.estado = ?');
      params.push(estadoQ);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [mesasRes, perms, coordPlans, docentePerfil, myMateriasRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT mf.id, mf.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                mf.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio,
                mf.ciclo_lectivo, mf.llamado, mf.fecha, mf.hora, mf.aula,
                mf.presidente_id, mf.vocal1_id, mf.vocal2_id,
                (dp0.apellido || ', ' || dp0.nombre) AS presidente_nombre,
                (dp1.apellido || ', ' || dp1.nombre) AS vocal1_nombre,
                (dp2.apellido || ', ' || dp2.nombre) AS vocal2_nombre,
                mf.libro, mf.folio, mf.estado, mf.created_at,
                COALESCE(mf.dias_limite_inscripcion, p.dias_limite_inscripcion_final, 2) AS dias_limite_inscripcion,
                COALESCE(mf.dias_limite_baja, p.dias_limite_baja_final, 1) AS dias_limite_baja,
                (SELECT COUNT(*) FROM inscripciones_final inf WHERE inf.mesa_final_id = mf.id AND inf.estado != 'BAJA') AS inscriptos_count,
                (SELECT COUNT(*) FROM mesa_final_resultados mfr WHERE mfr.mesa_final_id = mf.id) AS rindieron_count,
                (SELECT COUNT(*) FROM actas_final af WHERE af.mesa_final_id = mf.id) AS actas_count
         FROM mesas_final mf
         JOIN planes_estudio p ON p.id = mf.plan_id
         JOIN materias m ON m.id = mf.materia_id
         LEFT JOIN docentes_perfil dp0 ON dp0.id = mf.presidente_id
         LEFT JOIN docentes_perfil dp1 ON dp1.id = mf.vocal1_id
         LEFT JOIN docentes_perfil dp2 ON dp2.id = mf.vocal2_id
         ${whereSql}
         ORDER BY CASE WHEN mf.fecha >= date('now') THEN 0 ELSE 1 END ASC,
                  CASE WHEN mf.fecha >= date('now') THEN mf.fecha END ASC,
                  mf.fecha DESC, mf.id DESC`,
      )
        .bind(...params)
        .all(),
      getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol).then((r) => r.permisos),
      getUserCoordinatedPlanIds(c.env.DB, user.userId),
      c.env.DB.prepare(`SELECT id FROM docentes_perfil WHERE usuario_id = ? LIMIT 1`)
        .bind(user.userId)
        .first<{ id: number }>()
        .catch(() => null),
      c.env.DB.prepare(
        `SELECT DISTINCT cat.materia_id
         FROM catedra_docentes cd
         JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
         JOIN catedras cat ON cat.id = cd.catedra_id
         WHERE dp.usuario_id = ?`,
      )
        .bind(user.userId)
        .all()
        .catch(() => ({ results: [] })),
    ]);

    const myDocentePerfilId = docentePerfil?.id ?? null;
    const myMateriaIds = new Set(
      ((myMateriasRes.results ?? []) as Array<{ materia_id: number }>).map((r) => Number(r.materia_id)),
    );
    const hoyYmd = new Date().toISOString().slice(0, 10);

    const hasMesasGlobal = user.rol !== 'AUDITORIA' && perms.has('mesas:gestionar');
    const hasPlazosGlobal = user.rol !== 'AUDITORIA' && perms.has('mesas:configurar_plazos');
    const hasActasGlobal = user.rol !== 'AUDITORIA' && perms.has('actas_final:cargar');

    return c.json({
      misPlanesCoordinados: Array.from(coordPlans),
      mesas: ((mesasRes.results ?? []) as Record<string, unknown>[]).map((r) => {
        const planId = Number(r.plan_id);
        const fecha = String(r.fecha);
        const diasInsc = Number(r.dias_limite_inscripcion ?? 2);
        const diasBaja = Number(r.dias_limite_baja ?? 1);
        const fechaLimiteInscripcion = computeDeadlineDate(fecha, diasInsc);
        const fechaLimiteBaja = computeDeadlineDate(fecha, diasBaja);
        const esTribunal =
          myDocentePerfilId !== null &&
          (Number(r.presidente_id) === myDocentePerfilId ||
            Number(r.vocal1_id) === myDocentePerfilId ||
            Number(r.vocal2_id) === myDocentePerfilId);
        const esMiMesa = esTribunal || myMateriaIds.has(Number(r.materia_id)) || coordPlans.has(planId);
        return {
          id: r.id,
          planId,
          planCodigo: r.plan_codigo,
          planNombre: r.plan_nombre,
          materiaId: r.materia_id,
          materiaNumero: r.materia_numero,
          materiaNombre: r.materia_nombre,
          materiaAnio: r.materia_anio,
          cicloLectivo: r.ciclo_lectivo,
          llamado: r.llamado,
          fecha,
          hora: r.hora ?? null,
          aula: r.aula ?? null,
          presidenteId: r.presidente_id ?? null,
          vocal1Id: r.vocal1_id ?? null,
          vocal2Id: r.vocal2_id ?? null,
          presidenteNombre: r.presidente_nombre ?? null,
          vocal1Nombre: r.vocal1_nombre ?? null,
          vocal2Nombre: r.vocal2_nombre ?? null,
          libro: r.libro ?? null,
          folio: r.folio ?? null,
          estado: r.estado,
          diasLimiteInscripcion: diasInsc,
          diasLimiteBaja: diasBaja,
          fechaLimiteInscripcion,
          fechaLimiteBaja,
          inscripcionAbiertaPorPlazo: r.estado === 'ABIERTA' && hoyYmd <= fechaLimiteInscripcion,
          bajaAbiertaPorPlazo: r.estado === 'ABIERTA' && hoyYmd <= fechaLimiteBaja,
          esMiMesa,
          esTribunal,
          inscriptosCount: Number(r.inscriptos_count ?? 0),
          rindieronCount: Number(r.rindieron_count ?? 0),
          actasCount: Number(r.actas_count ?? 0),
          puedeGestionar: hasMesasGlobal || coordPlans.has(planId),
          puedeConfigurarPlazos: hasPlazosGlobal || hasMesasGlobal || coordPlans.has(planId),
          puedeCargarActa: hasActasGlobal || coordPlans.has(planId),
          createdAt: r.created_at,
        };
      }),
    });
  });

  app.post('/api/mesas-final', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = mesaCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de mesa de final inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;

    const materia = await c.env.DB.prepare(`SELECT id, plan_id, nombre FROM materias WHERE id = ? LIMIT 1`)
      .bind(d.materiaId)
      .first<{ id: number; plan_id: number; nombre: string }>();
    if (!materia) return c.json({ error: 'Materia no encontrada.' }, 404);

    const allowed = await canManageMesaForPlan(c.env.DB, user, materia.plan_id);
    if (!allowed) {
      return c.json(
        { error: 'Solo Coordinadores de esta carrera, Secretaría o Admin pueden habilitar mesas de final.' },
        403,
      );
    }

    const conflictErr = await validateMesaConflicts(c.env.DB, {
      fecha: d.fecha,
      hora: d.hora ?? null,
      aula: d.aula ?? null,
      presidenteId: d.presidenteId ?? null,
      vocal1Id: d.vocal1Id ?? null,
      vocal2Id: d.vocal2Id ?? null,
    });
    if (conflictErr) return c.json({ error: conflictErr }, 409);

    const planDefaults = await c.env.DB.prepare(
      `SELECT COALESCE(dias_limite_inscripcion_final, 2) AS di, COALESCE(dias_limite_baja_final, 1) AS db
       FROM planes_estudio WHERE id = ? LIMIT 1`,
    )
      .bind(materia.plan_id)
      .first<{ di: number; db: number }>()
      .catch(() => ({ di: 2, db: 1 }));

    const diasInsc = d.diasLimiteInscripcion ?? Number(planDefaults?.di ?? 2);
    const diasBaja = d.diasLimiteBaja ?? Number(planDefaults?.db ?? 1);

    const ciclo = d.cicloLectivo ?? Number(d.fecha.slice(0, 4));
    const ins = await c.env.DB.prepare(
      `INSERT INTO mesas_final (
         plan_id, materia_id, ciclo_lectivo, llamado, fecha, hora, aula,
         presidente_id, vocal1_id, vocal2_id, libro, folio, estado,
         dias_limite_inscripcion, dias_limite_baja
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        materia.plan_id,
        materia.id,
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
        diasInsc,
        diasBaja,
      )
      .run();

    const newId = Number(ins.meta.last_row_id);
    await writeAudit(c, {
      accion: 'ALTA_MESA_FINAL',
      entidad: 'mesas_final',
      entidadId: newId,
      detalle: { materiaId: materia.id, fecha: d.fecha, llamado: d.llamado, estado: d.estado },
    });
    await triggerAutoSyncForAllConnected(c.env);

    return c.json({ ok: true, id: newId }, 201);
  });

  app.put('/api/mesas-final/:id', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM mesas_final WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Mesa de final no encontrada.' }, 404);

    const allowed = await canManageMesaForPlan(c.env.DB, user, Number(existing.plan_id));
    if (!allowed) {
      return c.json({ error: 'Permisos insuficientes para modificar esta mesa de final.' }, 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = mesaUpdateSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Datos inválidos.' }, 400);
    const d = parsed.data;

    const nextFecha = d.fecha ?? String(existing.fecha);
    const nextHora = d.hora !== undefined ? d.hora : ((existing.hora as string | null) ?? null);
    const nextAula = d.aula !== undefined ? d.aula : ((existing.aula as string | null) ?? null);
    const nextPres = d.presidenteId !== undefined ? d.presidenteId : (existing.presidente_id ? Number(existing.presidente_id) : null);
    const nextVoc1 = d.vocal1Id !== undefined ? d.vocal1Id : (existing.vocal1_id ? Number(existing.vocal1_id) : null);
    const nextVoc2 = d.vocal2Id !== undefined ? d.vocal2Id : (existing.vocal2_id ? Number(existing.vocal2_id) : null);

    if ((d.estado ?? existing.estado) !== 'SUSPENDIDA') {
      const conflictErr = await validateMesaConflicts(c.env.DB, {
        excludeMesaId: id,
        fecha: nextFecha,
        hora: nextHora,
        aula: nextAula,
        presidenteId: nextPres,
        vocal1Id: nextVoc1,
        vocal2Id: nextVoc2,
      });
      if (conflictErr) return c.json({ error: conflictErr }, 409);
    }

    await c.env.DB.prepare(
      `UPDATE mesas_final
       SET llamado = ?, fecha = ?, hora = ?, aula = ?,
           presidente_id = ?, vocal1_id = ?, vocal2_id = ?,
           libro = ?, folio = ?, estado = ?,
           dias_limite_inscripcion = ?, dias_limite_baja = ?
       WHERE id = ?`,
    )
      .bind(
        d.llamado ?? existing.llamado,
        nextFecha,
        nextHora,
        nextAula,
        nextPres,
        nextVoc1,
        nextVoc2,
        d.libro !== undefined ? d.libro : existing.libro,
        d.folio !== undefined ? d.folio : existing.folio,
        d.estado ?? existing.estado,
        d.diasLimiteInscripcion ?? Number(existing.dias_limite_inscripcion ?? 2),
        d.diasLimiteBaja ?? Number(existing.dias_limite_baja ?? 1),
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_MESA_FINAL',
      entidad: 'mesas_final',
      entidadId: id,
      detalle: { estado: d.estado ?? existing.estado, fecha: d.fecha ?? existing.fecha },
    });
    await triggerAutoSyncForAllConnected(c.env);

    return c.json({ ok: true, id });
  });

  app.delete('/api/mesas-final/:id', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT id, plan_id FROM mesas_final WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<{ id: number; plan_id: number }>();
    if (!existing) return c.json({ error: 'Mesa de final no encontrada.' }, 404);

    const allowed = await canManageMesaForPlan(c.env.DB, user, existing.plan_id);
    if (!allowed) return c.json({ error: 'Permisos insuficientes.' }, 403);

    const [resCount, actasCount] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) AS c FROM mesa_final_resultados WHERE mesa_final_id = ?`)
        .bind(id)
        .first<{ c: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS c FROM actas_final WHERE mesa_final_id = ?`)
        .bind(id)
        .first<{ c: number }>(),
    ]);
    if ((resCount?.c ?? 0) > 0 || (actasCount?.c ?? 0) > 0) {
      return c.json(
        {
          error:
            'No se puede eliminar una mesa que ya tiene actas escaneadas o alumnos examinados. Cambiá su estado a CERRADA.',
        },
        409,
      );
    }

    await c.env.DB.prepare(`DELETE FROM mesas_final WHERE id = ?`).bind(id).run();
    await writeAudit(c, { accion: 'BAJA_MESA_FINAL', entidad: 'mesas_final', entidadId: id });
    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* 3. DETALLE DE FECHA DE FINAL: ALUMNOS + RESULTADOS + ACTAS       */
  /* ================================================================ */
  app.get('/api/mesas-final/:id/detalle', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const id = Number.parseInt(c.req.param('id'), 10);

    const mesa = await c.env.DB.prepare(
      `SELECT mf.*, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
              m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio,
              (dp0.apellido || ', ' || dp0.nombre) AS presidente_nombre,
              (dp1.apellido || ', ' || dp1.nombre) AS vocal1_nombre,
              (dp2.apellido || ', ' || dp2.nombre) AS vocal2_nombre
       FROM mesas_final mf
       JOIN planes_estudio p ON p.id = mf.plan_id
       JOIN materias m ON m.id = mf.materia_id
       LEFT JOIN docentes_perfil dp0 ON dp0.id = mf.presidente_id
       LEFT JOIN docentes_perfil dp1 ON dp1.id = mf.vocal1_id
       LEFT JOIN docentes_perfil dp2 ON dp2.id = mf.vocal2_id
       WHERE mf.id = ? LIMIT 1`,
    )
      .bind(id)
      .first<Record<string, unknown>>();

    if (!mesa) return c.json({ error: 'Mesa de final no encontrada.' }, 404);

    const [inscRes, resOnlyRes, actasRes, perms, coordPlans] = await Promise.all([
      c.env.DB.prepare(
        `SELECT inf.id AS inscripcion_id, inf.estudiante_id, inf.condicion_mesa, inf.estado AS estado_inscripcion,
                e.dni, e.apellido, e.nombre,
                mfr.id AS resultado_id, mfr.asistencia, mfr.nota, mfr.condicion AS condicion_resultado,
                mfr.calificacion_id, mfr.observaciones, mfr.updated_at AS resultado_updated_at
         FROM inscripciones_final inf
         JOIN estudiantes e ON e.id = inf.estudiante_id
         LEFT JOIN mesa_final_resultados mfr
           ON mfr.mesa_final_id = inf.mesa_final_id AND mfr.estudiante_id = inf.estudiante_id
         WHERE inf.mesa_final_id = ? AND inf.estado != 'BAJA'
         ORDER BY e.apellido ASC, e.nombre ASC`,
      )
        .bind(id)
        .all(),
      c.env.DB.prepare(
        `SELECT mfr.id AS resultado_id, mfr.estudiante_id, mfr.asistencia, mfr.nota,
                mfr.condicion AS condicion_resultado, mfr.calificacion_id, mfr.observaciones,
                mfr.updated_at AS resultado_updated_at, e.dni, e.apellido, e.nombre
         FROM mesa_final_resultados mfr
         JOIN estudiantes e ON e.id = mfr.estudiante_id
         WHERE mfr.mesa_final_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM inscripciones_final inf
             WHERE inf.mesa_final_id = mfr.mesa_final_id AND inf.estudiante_id = mfr.estudiante_id AND inf.estado != 'BAJA'
           )
         ORDER BY e.apellido ASC, e.nombre ASC`,
      )
        .bind(id)
        .all(),
      c.env.DB.prepare(
        `SELECT af.id, af.mesa_final_id, af.numero_acta, af.libro, af.folio,
                af.nombre_archivo, af.mime_type, af.tamano_bytes, af.storage_mode,
                af.observaciones, u.nombre AS subido_por_nombre, af.created_at
         FROM actas_final af
         LEFT JOIN usuarios u ON u.id = af.subido_por
         WHERE af.mesa_final_id = ?
         ORDER BY af.created_at DESC`,
      )
        .bind(id)
        .all(),
      getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol).then((r) => r.permisos),
      getUserCoordinatedPlanIds(c.env.DB, user.userId),
    ]);

    const alumnos = [
      ...((inscRes.results ?? []) as Record<string, unknown>[]).map((r) => ({
        inscripcionId: r.inscripcion_id,
        estudianteId: Number(r.estudiante_id),
        dni: r.dni,
        apellido: r.apellido,
        nombre: r.nombre,
        nombreCompleto: `${r.apellido}, ${r.nombre}`,
        condicionMesa: r.condicion_mesa,
        estadoInscripcion: r.estado_inscripcion,
        resultadoId: r.resultado_id ?? null,
        asistencia: r.asistencia ?? null,
        nota: r.nota !== null && r.nota !== undefined ? Number(r.nota) : null,
        condicionResultado: r.condicion_resultado ?? null,
        calificacionId: r.calificacion_id ?? null,
        observaciones: r.observaciones ?? null,
      })),
      ...((resOnlyRes.results ?? []) as Record<string, unknown>[]).map((r) => ({
        inscripcionId: null,
        estudianteId: Number(r.estudiante_id),
        dni: r.dni,
        apellido: r.apellido,
        nombre: r.nombre,
        nombreCompleto: `${r.apellido}, ${r.nombre}`,
        condicionMesa: 'REGULAR',
        estadoInscripcion: r.asistencia ?? 'PRESENTE',
        resultadoId: r.resultado_id,
        asistencia: r.asistencia,
        nota: r.nota !== null && r.nota !== undefined ? Number(r.nota) : null,
        condicionResultado: r.condicion_resultado,
        calificacionId: r.calificacion_id ?? null,
        observaciones: r.observaciones ?? null,
      })),
    ];

    const planId = Number(mesa.plan_id);
    const puedeGestionar =
      user.rol !== 'AUDITORIA' && (perms.has('mesas:gestionar') || coordPlans.has(planId));
    const puedeCargarActa =
      user.rol !== 'AUDITORIA' && (perms.has('actas_final:cargar') || coordPlans.has(planId));
    const puedeCargarNotas =
      user.rol !== 'AUDITORIA' && (perms.has('calificaciones:cargar') || coordPlans.has(planId));

    return c.json({
      mesa: {
        id: mesa.id,
        planId,
        planCodigo: mesa.plan_codigo,
        planNombre: mesa.plan_nombre,
        materiaId: mesa.materia_id,
        materiaNumero: mesa.materia_numero,
        materiaNombre: mesa.materia_nombre,
        materiaAnio: mesa.materia_anio,
        cicloLectivo: mesa.ciclo_lectivo,
        llamado: mesa.llamado,
        fecha: mesa.fecha,
        hora: mesa.hora ?? null,
        aula: mesa.aula ?? null,
        presidenteNombre: mesa.presidente_nombre ?? null,
        vocal1Nombre: mesa.vocal1_nombre ?? null,
        vocal2Nombre: mesa.vocal2_nombre ?? null,
        libro: mesa.libro ?? null,
        folio: mesa.folio ?? null,
        estado: mesa.estado,
      },
      permisos: { puedeGestionar, puedeCargarActa, puedeCargarNotas },
      alumnos,
      actas: ((actasRes.results ?? []) as Record<string, unknown>[]).map((a) => ({
        id: a.id,
        mesaFinalId: a.mesa_final_id,
        numeroActa: a.numero_acta ?? null,
        libro: a.libro ?? null,
        folio: a.folio ?? null,
        nombreArchivo: a.nombre_archivo,
        mimeType: a.mime_type,
        tamanoBytes: Number(a.tamano_bytes ?? 0),
        storageMode: a.storage_mode,
        observaciones: a.observaciones ?? null,
        subidoPorNombre: a.subido_por_nombre ?? null,
        archivoUrl: `/api/actas-final/${a.id}/archivo`,
        createdAt: a.created_at,
      })),
    });
  });

  /* ================================================================ */
  /* 4. REGISTRAR RESULTADO DE ALUMNO EN UNA FECHA DE FINAL           */
  /* ================================================================ */
  app.post('/api/mesas-final/:id/resultados', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const mesaId = Number.parseInt(c.req.param('id'), 10);

    const mesa = await c.env.DB.prepare(
      `SELECT id, plan_id, materia_id, fecha, libro, folio FROM mesas_final WHERE id = ? LIMIT 1`,
    )
      .bind(mesaId)
      .first<{
        id: number;
        plan_id: number;
        materia_id: number;
        fecha: string;
        libro: string | null;
        folio: string | null;
      }>();
    if (!mesa) return c.json({ error: 'Mesa de final no encontrada.' }, 404);

    const { permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    const coordPlans = await getUserCoordinatedPlanIds(c.env.DB, user.userId);
    if (user.rol === 'AUDITORIA' || (!perms.has('calificaciones:cargar') && !coordPlans.has(mesa.plan_id))) {
      return c.json({ error: 'Permisos insuficientes para registrar resultados en esta mesa.' }, 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = resultadoMesaSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de resultado inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;

    const ramCheck = validarCalificacionRAM({
      condicion: d.condicion as CondicionCalificacion,
      nota: d.asistencia === 'AUSENTE' ? null : (d.nota ?? null),
      ausente: d.asistencia === 'AUSENTE' || d.condicion === 'Ausente',
      instancia: d.condicion === 'Libre' ? 'LIBRE' : 'FINAL',
      fecha: mesa.fecha,
    });
    if (!ramCheck.valido || !ramCheck.normalizado) {
      return c.json({ error: ramCheck.errores.join(' ') }, 400);
    }

    const ic = await c.env.DB.prepare(
      `SELECT id FROM inscripciones_carrera WHERE estudiante_id = ? AND plan_id = ? LIMIT 1`,
    )
      .bind(d.estudianteId, mesa.plan_id)
      .first<{ id: number }>();
    if (!ic) {
      return c.json({ error: 'El estudiante no está inscripto en el plan de esta mesa.' }, 400);
    }

    const libroFolio =
      mesa.libro || mesa.folio ? `L:${mesa.libro ?? '-'} F:${mesa.folio ?? '-'}` : null;

    // Snapshot inmutable de la condición RAM vigente al momento del examen
    const ramSnap = buildRamSnapshotForCondicion(ramCheck.normalizado.condicion);

    // 1. Insertar calificación inmutable (append-only) con snapshot RAM congelado
    const calIns = await c.env.DB.prepare(
      `INSERT INTO calificaciones (
         estudiante_id, inscripcion_carrera_id, plan_id, materia_id,
         instancia, condicion, nota, ausente, fecha, libro_folio, observaciones, origen, cargada_por,
         ram_normativa, ram_nota_min_aprobacion, ram_acredita_aprobacion
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SISTEMA', ?, ?, ?, ?)`,
    )
      .bind(
        d.estudianteId,
        ic.id,
        mesa.plan_id,
        mesa.materia_id,
        ramCheck.normalizado.instancia,
        ramCheck.normalizado.condicion,
        ramCheck.normalizado.nota,
        ramCheck.normalizado.ausente ? 1 : 0,
        mesa.fecha,
        libroFolio,
        d.observaciones ?? null,
        user.userId,
        ramSnap.ramNormativa,
        ramSnap.ramNotaMinAprobacion,
        ramSnap.ramAcreditaAprobacion ? 1 : 0,
      )
      .run();
    const calificacionId = Number(calIns.meta.last_row_id);

    // 2. Vincular con inscripciones_final si existe y actualizar estado (PRESENTE/AUSENTE)
    const insc = await c.env.DB.prepare(
      `SELECT id FROM inscripciones_final WHERE mesa_final_id = ? AND estudiante_id = ? LIMIT 1`,
    )
      .bind(mesaId, d.estudianteId)
      .first<{ id: number }>();

    if (insc) {
      await c.env.DB.prepare(`UPDATE inscripciones_final SET estado = ? WHERE id = ?`)
        .bind(d.asistencia, insc.id)
        .run();
    }

    // 3. Guardar vínculo directo mesa_final_resultados (congelando también el snapshot RAM)
    await c.env.DB.prepare(
      `INSERT INTO mesa_final_resultados (
         mesa_final_id, estudiante_id, inscripcion_final_id, calificacion_id,
         asistencia, nota, condicion, observaciones, cargado_por,
         ram_normativa, ram_nota_min_aprobacion, ram_acredita_aprobacion, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
       ON CONFLICT(mesa_final_id, estudiante_id) DO UPDATE SET
         calificacion_id = excluded.calificacion_id,
         asistencia = excluded.asistencia,
         nota = excluded.nota,
         condicion = excluded.condicion,
         observaciones = excluded.observaciones,
         cargado_por = excluded.cargado_por,
         ram_normativa = excluded.ram_normativa,
         ram_nota_min_aprobacion = excluded.ram_nota_min_aprobacion,
         ram_acredita_aprobacion = excluded.ram_acredita_aprobacion,
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
    )
      .bind(
        mesaId,
        d.estudianteId,
        insc?.id ?? null,
        calificacionId,
        d.asistencia,
        ramCheck.normalizado.nota,
        ramCheck.normalizado.condicion,
        d.observaciones ?? null,
        user.userId,
        ramSnap.ramNormativa,
        ramSnap.ramNotaMinAprobacion,
        ramSnap.ramAcreditaAprobacion ? 1 : 0,
      )
      .run();

    await writeAudit(c, {
      accion: 'RESULTADO_MESA_FINAL',
      entidad: 'mesa_final_resultados',
      entidadId: `${mesaId}:${d.estudianteId}`,
      detalle: {
        mesaId,
        estudianteId: d.estudianteId,
        calificacionId,
        asistencia: d.asistencia,
        condicion: ramCheck.normalizado.condicion,
        nota: ramCheck.normalizado.nota,
      },
    });

    return c.json({ ok: true, calificacionId }, 201);
  });

  /* ================================================================ */
  /* 5. SUBIR / ESCANEAR ACTA DE FINAL (PDF / IMAGEN SEGURA)          */
  /* ================================================================ */
  app.post('/api/mesas-final/:id/actas', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const mesaId = Number.parseInt(c.req.param('id'), 10);

    const mesa = await c.env.DB.prepare(`SELECT id, plan_id, libro, folio FROM mesas_final WHERE id = ? LIMIT 1`)
      .bind(mesaId)
      .first<{ id: number; plan_id: number; libro: string | null; folio: string | null }>();
    if (!mesa) return c.json({ error: 'Mesa de final no encontrada.' }, 404);

    const { permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    const coordPlans = await getUserCoordinatedPlanIds(c.env.DB, user.userId);
    if (user.rol === 'AUDITORIA' || (!perms.has('actas_final:cargar') && !coordPlans.has(mesa.plan_id))) {
      return c.json({ error: 'Permiso insuficiente (actas_final:cargar) para subir actas.' }, 403);
    }

    const ct = (c.req.header('content-type') ?? '').toLowerCase();
    let fileBytes: Uint8Array | null = null;
    let rawName = 'acta-final.pdf';
    let declaredMime = 'application/pdf';
    let numeroActa: string | null = null;
    let libro: string | null = mesa.libro;
    let folio: string | null = mesa.folio;
    let observaciones: string | null = null;

    if (ct.includes('multipart/form-data')) {
      const fd = await c.req.formData();
      numeroActa = String(fd.get('numeroActa') ?? '').trim() || null;
      libro = String(fd.get('libro') ?? '').trim() || mesa.libro;
      folio = String(fd.get('folio') ?? '').trim() || mesa.folio;
      observaciones = String(fd.get('observaciones') ?? '').trim() || null;
      const f = fd.get('archivo');
      if (f && typeof f === 'object' && 'arrayBuffer' in f) {
        const fileObj = f as File;
        fileBytes = new Uint8Array(await fileObj.arrayBuffer());
        rawName = fileObj.name || rawName;
        declaredMime = fileObj.type || declaredMime;
      }
    } else {
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      if (body) {
        numeroActa = typeof body.numeroActa === 'string' ? body.numeroActa.trim() || null : null;
        libro = typeof body.libro === 'string' ? body.libro.trim() || mesa.libro : mesa.libro;
        folio = typeof body.folio === 'string' ? body.folio.trim() || mesa.folio : mesa.folio;
        observaciones =
          typeof body.observaciones === 'string' ? body.observaciones.trim() || null : null;
        rawName = typeof body.nombreArchivo === 'string' && body.nombreArchivo.trim() ? body.nombreArchivo : rawName;
        declaredMime = typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType : declaredMime;
        const b64 =
          typeof body.archivoBase64 === 'string'
            ? body.archivoBase64
            : typeof body.pdfBase64 === 'string'
              ? body.pdfBase64
              : null;
        if (b64) fileBytes = base64ToUint8Array(b64);
      }
    }

    if (!fileBytes) {
      return c.json({ error: 'Adjuntá o escaneá el archivo del acta (PDF o imagen).' }, 400);
    }

    const validated = validateUploadedBinary(fileBytes, rawName, declaredMime);
    if (!validated.ok) {
      return c.json({ error: validated.error }, validated.status);
    }

    let storageMode: 'D1' | 'R2' = 'D1';
    let r2Key: string | null = null;
    let archivoBase64: string | null = null;

    if (c.env.DOCS_BUCKET) {
      storageMode = 'R2';
      const rootDir = validated.kind === 'PDF' ? 'pdfs' : 'imagenes';
      r2Key = `${rootDir}/actas/mesa-${mesaId}/${Date.now()}-${crypto.randomUUID()}-${validated.safeFileName}`;
      await c.env.DOCS_BUCKET.put(r2Key, fileBytes, {
        httpMetadata: { contentType: validated.mimeType },
      });
    } else {
      archivoBase64 = uint8ArrayToBase64(fileBytes);
    }

    const ins = await c.env.DB.prepare(
      `INSERT INTO actas_final (
         mesa_final_id, numero_acta, libro, folio, nombre_archivo, mime_type,
         tamano_bytes, storage_mode, archivo_base64, r2_key, observaciones, subido_por
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        mesaId,
        numeroActa,
        libro,
        folio,
        validated.safeFileName,
        validated.mimeType,
        validated.sizeBytes,
        storageMode,
        archivoBase64,
        r2Key,
        observaciones,
        user.userId,
      )
      .run();

    const actaId = Number(ins.meta.last_row_id);
    await writeAudit(c, {
      accion: 'CARGA_ACTA_FINAL',
      entidad: 'actas_final',
      entidadId: actaId,
      detalle: { mesaId, numeroActa, libro, folio, storageMode, tamanoBytes: validated.sizeBytes },
    });

    return c.json({ ok: true, id: actaId, storageMode, archivoUrl: `/api/actas-final/${actaId}/archivo` }, 201);
  });

  app.get('/api/actas-final/:actaId/archivo', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const actaId = Number.parseInt(c.req.param('actaId'), 10);
    const row = await c.env.DB.prepare(
      `SELECT af.nombre_archivo, af.mime_type, af.storage_mode, af.archivo_base64, af.r2_key, mf.plan_id
       FROM actas_final af
       JOIN mesas_final mf ON mf.id = af.mesa_final_id
       WHERE af.id = ? LIMIT 1`,
    )
      .bind(actaId)
      .first<{
        nombre_archivo: string;
        mime_type: string;
        storage_mode: string;
        archivo_base64: string | null;
        r2_key: string | null;
        plan_id: number;
      }>();
    if (!row) return c.json({ error: 'Acta no encontrada.' }, 404);

    // P0 Seguridad: impedir que estudiantes u otros roles sin permiso accedan a actas firmadas con PII de terceros
    const [perms, coordPlans] = await Promise.all([
      getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol).then((r) => r.permisos),
      getUserCoordinatedPlanIds(c.env.DB, user.userId),
    ]);
    const canViewActa =
      perms.has('actas_final:cargar') ||
      perms.has('mesas:gestionar') ||
      perms.has('auditoria:ver') ||
      coordPlans.has(row.plan_id);
    if (!canViewActa) {
      return c.json({ error: 'No tenés permisos para visualizar actas de examen.' }, 403);
    }

    let bytes: Uint8Array | null = null;
    if (row.storage_mode === 'R2' && row.r2_key && c.env.DOCS_BUCKET) {
      const obj = await c.env.DOCS_BUCKET.get(row.r2_key);
      if (obj) bytes = new Uint8Array(await obj.arrayBuffer());
    } else if (row.archivo_base64) {
      bytes = base64ToUint8Array(row.archivo_base64);
    }
    if (!bytes) return c.json({ error: 'Contenido del acta no disponible.' }, 404);

    return new Response(bytes.slice().buffer, {
      status: 200,
      headers: buildSecureFileHeaders({
        mimeType: row.mime_type,
        fileName: row.nombre_archivo,
        contentLength: bytes.byteLength,
        forceDownload: c.req.query('download') === '1',
      }),
    });
  });

  app.delete('/api/actas-final/:actaId', requireAuth(), async (c) => {
    await ensureMesasActasTables(c.env.DB);
    const user = c.get('user')!;
    const actaId = Number.parseInt(c.req.param('actaId'), 10);
    const row = await c.env.DB.prepare(
      `SELECT af.id, af.mesa_final_id, af.numero_acta, af.libro, af.folio, af.storage_mode, af.r2_key,
              mf.plan_id, mf.estado AS mesa_estado
       FROM actas_final af
       JOIN mesas_final mf ON mf.id = af.mesa_final_id
       WHERE af.id = ? LIMIT 1`,
    )
      .bind(actaId)
      .first<{
        id: number;
        mesa_final_id: number;
        numero_acta: string | null;
        libro: string | null;
        folio: string | null;
        storage_mode: string;
        r2_key: string | null;
        plan_id: number;
        mesa_estado: string;
      }>();
    if (!row) return c.json({ error: 'Acta no encontrada.' }, 404);

    const { permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    const coordPlans = await getUserCoordinatedPlanIds(c.env.DB, user.userId);
    if (user.rol === 'AUDITORIA' || (!perms.has('actas_final:cargar') && !coordPlans.has(row.plan_id))) {
      return c.json({ error: 'Permisos insuficientes.' }, 403);
    }
    if (row.mesa_estado === 'CERRADA' && user.rol !== 'ADMIN' && user.rol !== 'SECRETARIA') {
      return c.json({ error: 'No se pueden eliminar actas de una mesa ya CERRADA.' }, 409);
    }

    if (row.storage_mode === 'R2' && row.r2_key && c.env.DOCS_BUCKET) {
      await c.env.DOCS_BUCKET.delete(row.r2_key).catch(() => {});
    }
    await c.env.DB.prepare(`DELETE FROM actas_final WHERE id = ?`).bind(actaId).run();
    await writeAudit(c, {
      accion: 'BAJA_ACTA_FINAL',
      entidad: 'actas_final',
      entidadId: actaId,
      detalle: {
        mesaFinalId: row.mesa_final_id,
        numeroActa: row.numero_acta,
        libro: row.libro,
        folio: row.folio,
      },
    });
    return c.json({ ok: true });
  });
}

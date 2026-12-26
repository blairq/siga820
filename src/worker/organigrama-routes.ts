import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { getEffectivePermissionsForUser, requireAuth, requirePermission } from './auth';
import type { AppVars, Env } from './env';
import { ensureRomSchema } from './rom-routes';

type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

const CATEGORIAS_ORGANIGRAMA = [
  'GOBIERNO',
  'DIRECCION',
  'SECRETARIA',
  'JEFATURA',
  'COORDINACION',
  'BEDELIA',
  'SOPORTE',
] as const;

const cargoSchema = z.object({
  parentId: z.coerce.number().int().positive().nullable().optional(),
  nombreCargo: z.string().trim().min(2).max(120),
  categoria: z.enum(CATEGORIAS_ORGANIGRAMA).default('COORDINACION'),
  planId: z.coerce.number().int().positive().nullable().optional(),
  usuarioId: z.coerce.number().int().positive().nullable().optional(),
  titularNombre: z.string().trim().max(120).nullable().optional(),
  titularEmail: z.string().trim().max(160).nullable().optional(),
  codigoNomenclador: z.string().trim().max(20).nullable().optional(),
  cargaHoraria: z.string().trim().max(40).nullable().optional(),
  situacionRevista: z
    .enum(['TITULAR', 'INTERINO', 'INTERINO_A_TERMINO', 'SUPLENTE'])
    .nullable()
    .optional(),
  fechaInicioMandato: z.string().trim().max(20).nullable().optional(),
  fechaFinMandato: z.string().trim().max(20).nullable().optional(),
  suplenteNombre: z.string().trim().max(120).nullable().optional(),
  suplenteEmail: z.string().trim().max(160).nullable().optional(),
  descripcion: z.string().trim().max(500).nullable().optional(),
  orden: z.coerce.number().int().min(0).max(999).optional().default(10),
  sincronizarCoordinador: z.boolean().optional().default(false),
});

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

async function ensureOrganigramaTableAndSeed(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS organigrama_cargos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        parent_id INTEGER REFERENCES organigrama_cargos(id) ON DELETE SET NULL,
        nombre_cargo TEXT NOT NULL,
        categoria TEXT NOT NULL DEFAULT 'COORDINACION' CHECK (
          categoria IN ('GOBIERNO', 'DIRECCION', 'SECRETARIA', 'JEFATURA', 'COORDINACION', 'BEDELIA', 'SOPORTE')
        ),
        plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
        usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        titular_nombre TEXT,
        titular_email TEXT,
        descripcion TEXT,
        orden INTEGER NOT NULL DEFAULT 10,
        activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();

  const cnt = await db
    .prepare(`SELECT COUNT(*) AS c FROM organigrama_cargos`)
    .first<{ c: number }>();
  await ensureRomSchema(db);
  if (Number(cnt?.c ?? 0) > 0) {
    // Asegurar códigos del Nomenclador ROM (pág. 44) y áreas faltantes del Art. 17 en bases ya inicializadas
    const nomencladorDefaults: Array<[string, string, string, string]> = [
      ['Dirección', '9-50', '30 hs reloj', 'INTERINO_A_TERMINO'],
      ['Vicedirección', '9-51', '25 hs reloj', 'INTERINO_A_TERMINO'],
      ['Secretaría Académica', '9-52', '25 hs reloj', 'INTERINO_A_TERMINO'],
      ['Secretaría Administrativa', '9-53', '25 hs reloj', 'TITULAR'],
      ['Bedelía / Preceptoría', '9-55', '25 hs reloj', 'TITULAR'],
      ['Coordinación de Políticas Estudiantiles', '9-56', '20 hs reloj', 'INTERINO_A_TERMINO'],
    ];
    for (const [nombre, cod, ch, rev] of nomencladorDefaults) {
      await db
        .prepare(
          `UPDATE organigrama_cargos
           SET codigo_nomenclador = COALESCE(codigo_nomenclador, ?),
               carga_horaria = COALESCE(carga_horaria, ?),
               situacion_revista = COALESCE(situacion_revista, ?)
           WHERE nombre_cargo = ?`,
        )
        .bind(cod, ch, rev, nombre)
        .run();
    }
    const dirRow = await db
      .prepare(`SELECT id FROM organigrama_cargos WHERE nombre_cargo = 'Dirección' LIMIT 1`)
      .first<{ id: number }>();
    const secAcadRow = await db
      .prepare(`SELECT id FROM organigrama_cargos WHERE nombre_cargo = 'Secretaría Académica' LIMIT 1`)
      .first<{ id: number }>();
    const ensureArea = async (
      nombre: string,
      parentId: number | null,
      categoria: (typeof CATEGORIAS_ORGANIGRAMA)[number],
      cod: string,
      ch: string,
      rev: string,
      desc: string,
      orden: number,
    ) => {
      const exists = await db
        .prepare(`SELECT id FROM organigrama_cargos WHERE codigo_nomenclador = ? OR nombre_cargo = ? LIMIT 1`)
        .bind(cod, nombre)
        .first<{ id: number }>();
      if (!exists) {
        await db
          .prepare(
            `INSERT INTO organigrama_cargos
             (parent_id, nombre_cargo, categoria, codigo_nomenclador, carga_horaria, situacion_revista, descripcion, orden)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(parentId, nombre, categoria, cod, ch, rev, desc, orden)
          .run();
      }
    };
    if (dirRow) {
      await ensureArea(
        'Centro de Información y Documentación (CID)',
        dirRow.id,
        'SOPORTE',
        '9-54',
        '25 hs reloj',
        'TITULAR',
        'Organización, conservación y acceso a bibliografía y documentación académica (ROM Art. 63-67).',
        145,
      );
      await ensureArea(
        'Centro de Recursos de Apoyo Tecnológico (CRT)',
        dirRow.id,
        'SOPORTE',
        '9-59',
        '20 hs reloj',
        'TITULAR',
        'Gestión de recursos TIC, nodo web/campus virtual y materiales didácticos (ROM Art. 68-72).',
        155,
      );
    }
    if (secAcadRow) {
      await ensureArea(
        'Coordinación de Línea — Desarrollo Profesional e Investigación',
        secAcadRow.id,
        'COORDINACION',
        '9-57',
        '12 hs reloj',
        'INTERINO_A_TERMINO',
        'Formación continua, acompañamiento pedagógico a escuelas e investigación (ROM Art. 45-52).',
        125,
      );
    }
    return;
  }

  // Seed inicial basado en ROM (Res. ST N° 138/14 — Provincia del Chubut) para ISET N° 820
  const [secUser, adminUser, docUser, planesRes] = await Promise.all([
    db.prepare(`SELECT id, nombre, email FROM usuarios WHERE rol = 'SECRETARIA' AND activo = 1 LIMIT 1`).first<{ id: number; nombre: string; email: string }>(),
    db.prepare(`SELECT id, nombre, email FROM usuarios WHERE rol = 'ADMIN' AND activo = 1 LIMIT 1`).first<{ id: number; nombre: string; email: string }>(),
    db.prepare(`SELECT id, nombre, email FROM usuarios WHERE rol = 'DOCENTE' AND activo = 1 LIMIT 1`).first<{ id: number; nombre: string; email: string }>(),
    db.prepare(`SELECT id, codigo, nombre_corto FROM planes_estudio WHERE vigente = 1 ORDER BY nombre_corto ASC`).all<{ id: number; codigo: string; nombre_corto: string }>(),
  ]);

  const insertCargo = async (row: {
    parentId: number | null;
    nombreCargo: string;
    categoria: (typeof CATEGORIAS_ORGANIGRAMA)[number];
    planId?: number | null;
    usuarioId?: number | null;
    titularNombre?: string | null;
    titularEmail?: string | null;
    descripcion?: string | null;
    orden: number;
  }): Promise<number> => {
    const res = await db
      .prepare(
        `INSERT INTO organigrama_cargos
         (parent_id, nombre_cargo, categoria, plan_id, usuario_id, titular_nombre, titular_email, descripcion, orden)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        row.parentId,
        row.nombreCargo,
        row.categoria,
        row.planId ?? null,
        row.usuarioId ?? null,
        row.titularNombre ?? null,
        row.titularEmail ?? null,
        row.descripcion ?? null,
        row.orden,
      )
      .run();
    return Number(res.meta.last_row_id);
  };

  // Nivel 1: Órgano Colegiado de Gobierno
  const consejoId = await insertCargo({
    parentId: null,
    nombreCargo: 'Consejo Institucional',
    categoria: 'GOBIERNO',
    descripcion: 'Órgano colegiado de gobierno con representación de claustros docente, estudiantil, graduados y personal auxiliar (ROM Res. ST N° 138/14).',
    orden: 1,
  });

  // Nivel 2: Conducción Superior
  const direccionId = await insertCargo({
    parentId: consejoId,
    nombreCargo: 'Dirección',
    categoria: 'DIRECCION',
    descripcion: 'Máxima autoridad ejecutiva y legal del ISET N° 820. Articulación con DGES y proyecto institucional.',
    orden: 10,
  });

  await insertCargo({
    parentId: direccionId,
    nombreCargo: 'Vicedirección',
    categoria: 'DIRECCION',
    descripcion: 'Conducción superior y acompañamiento pedagógico-institucional.',
    orden: 20,
  });

  const secAcadId = await insertCargo({
    parentId: direccionId,
    nombreCargo: 'Secretaría Académica',
    categoria: 'SECRETARIA',
    usuarioId: secUser?.id ?? null,
    titularNombre: secUser?.nombre ?? null,
    titularEmail: secUser?.email ?? null,
    descripcion: 'Gestión de planes de estudio, mesas de examen, actas, equivalencias, legajos y constancias oficiales.',
    orden: 30,
  });

  const secAdminId = await insertCargo({
    parentId: direccionId,
    nombreCargo: 'Secretaría Administrativa',
    categoria: 'SECRETARIA',
    descripcion: 'Administración de personal, concursos ROM Art. 14, recursos y documentación institucional.',
    orden: 40,
  });

  // Nivel 3: Coordinaciones de Carrera (una por cada Tecnicatura vigente)
  const vigentes = planesRes.results ?? [];
  let ord = 50;
  for (const plan of vigentes) {
    const isLog = plan.codigo === 'Logística2023';
    await insertCargo({
      parentId: secAcadId,
      nombreCargo: `Coordinador/a de Carrera — ${plan.nombre_corto}`,
      categoria: 'COORDINACION',
      planId: plan.id,
      usuarioId: isLog ? (docUser?.id ?? null) : null,
      titularNombre: isLog ? (docUser?.nombre ?? null) : null,
      titularEmail: isLog ? (docUser?.email ?? null) : null,
      descripcion: `Coordinación curricular, seguimiento de trayectorias, horarios, prácticas profesionalizantes y mesas de examen de ${plan.nombre_corto}.`,
      orden: ord,
    });
    ord += 10;
  }

  // Jefaturas y áreas transversales
  await insertCargo({
    parentId: secAcadId,
    nombreCargo: 'Jefatura de Departamento / Prácticas Profesionalizantes',
    categoria: 'JEFATURA',
    descripcion: 'Coordinación de campos formativos y articulación de prácticas profesionalizantes (Res. CFE N° 229/14 y 295/16).',
    orden: 120,
  });

  await insertCargo({
    parentId: direccionId,
    nombreCargo: 'Coordinación de Políticas Estudiantiles',
    categoria: 'COORDINACION',
    descripcion: 'Acompañamiento de trayectorias estudiantiles, becas, permanencia y convivencia institucional (ROM Art. 14).',
    orden: 130,
  });

  await insertCargo({
    parentId: secAcadId,
    nombreCargo: 'Bedelía / Preceptoría',
    categoria: 'BEDELIA',
    descripcion: 'Atención en ventanilla a estudiantes, control de legajos, asistencia, padrones y actas volantes.',
    orden: 140,
  });

  await insertCargo({
    parentId: secAdminId,
    nombreCargo: 'Referente Técnico / Administración SIGA 820',
    categoria: 'SOPORTE',
    usuarioId: adminUser?.id ?? null,
    titularNombre: adminUser?.nombre ?? null,
    titularEmail: adminUser?.email ?? null,
    descripcion: 'Soporte de infraestructura, Google Workspace institucional, seguridad RBAC y respaldos.',
    orden: 150,
  });
}

export function registerOrganigramaRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  app.get('/api/organigrama', requireAuth(), async (c) => {
    await ensureOrganigramaTableAndSeed(c.env.DB);
    const user = c.get('user')!;
    const { roles, permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    const isOnlyAuditoria = roles.length === 1 && roles[0] === 'AUDITORIA';
    const canEdit = !isOnlyAuditoria && perms.has('organigrama:editar');

    const [cargosRes, planesRes, usuariosRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT oc.*, u.nombre AS usuario_nombre, u.email AS usuario_email, u.rol AS usuario_rol,
                p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre
         FROM organigrama_cargos oc
         LEFT JOIN usuarios u ON u.id = oc.usuario_id
         LEFT JOIN planes_estudio p ON p.id = oc.plan_id
         WHERE oc.activo = 1
         ORDER BY oc.orden ASC, oc.id ASC`,
      ).all(),
      c.env.DB.prepare(
        `SELECT id, codigo, nombre_corto FROM planes_estudio ORDER BY vigente DESC, nombre_corto ASC`,
      ).all(),
      canEdit
        ? c.env.DB.prepare(
            `SELECT id, nombre, email, rol FROM usuarios WHERE activo = 1 ORDER BY nombre ASC`,
          ).all()
        : Promise.resolve({ results: [] }),
    ]);

    const cargos = ((cargosRes.results ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      parentId: r.parent_id !== null && r.parent_id !== undefined ? Number(r.parent_id) : null,
      nombreCargo: String(r.nombre_cargo),
      categoria: String(r.categoria),
      planId: r.plan_id !== null && r.plan_id !== undefined ? Number(r.plan_id) : null,
      planCodigo: (r.plan_codigo as string | null) ?? null,
      planNombre: (r.plan_nombre as string | null) ?? null,
      usuarioId: r.usuario_id !== null && r.usuario_id !== undefined ? Number(r.usuario_id) : null,
      usuarioRol: (r.usuario_rol as string | null) ?? null,
      titularNombre: (r.titular_nombre as string | null) || (r.usuario_nombre as string | null) || null,
      titularEmail: (r.titular_email as string | null) || (r.usuario_email as string | null) || null,
      codigoNomenclador: (r.codigo_nomenclador as string | null) ?? null,
      cargaHoraria: (r.carga_horaria as string | null) ?? null,
      situacionRevista: (r.situacion_revista as string | null) ?? null,
      fechaInicioMandato: (r.fecha_inicio_mandato as string | null) ?? null,
      fechaFinMandato: (r.fecha_fin_mandato as string | null) ?? null,
      suplenteNombre: (r.suplente_nombre as string | null) ?? null,
      suplenteEmail: (r.suplente_email as string | null) ?? null,
      descripcion: (r.descripcion as string | null) ?? null,
      orden: Number(r.orden ?? 10),
      updatedAt: r.updated_at,
    }));

    return c.json({
      canEdit,
      normativa: 'ROM Res. ST N° 138/14 (Chubut) — Reglamento Orgánico Marco',
      cargos,
      planes: ((planesRes.results ?? []) as Array<Record<string, unknown>>).map((p) => ({
        id: Number(p.id),
        codigo: String(p.codigo),
        nombreCorto: String(p.nombre_corto),
      })),
      usuariosDisponibles: ((usuariosRes.results ?? []) as Array<Record<string, unknown>>).map((u) => ({
        id: Number(u.id),
        nombre: String(u.nombre),
        email: String(u.email),
        rol: String(u.rol),
      })),
    });
  });

  app.post('/api/organigrama/cargos', requirePermission('organigrama:editar'), async (c) => {
    await ensureOrganigramaTableAndSeed(c.env.DB);
    const body = await c.req.json().catch(() => null);
    const parsed = cargoSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos del cargo inválidos.', detalles: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;

    let titularNombre = d.titularNombre || null;
    let titularEmail = d.titularEmail ? d.titularEmail.toLowerCase() : null;
    if (d.usuarioId) {
      const u = await c.env.DB.prepare(`SELECT nombre, email FROM usuarios WHERE id = ? LIMIT 1`)
        .bind(d.usuarioId)
        .first<{ nombre: string; email: string }>();
      if (u) {
        if (!titularNombre) titularNombre = u.nombre;
        if (!titularEmail) titularEmail = u.email;
      }
    }

    const res = await c.env.DB.prepare(
      `INSERT INTO organigrama_cargos
       (parent_id, nombre_cargo, categoria, plan_id, usuario_id, titular_nombre, titular_email,
        codigo_nomenclador, carga_horaria, situacion_revista, fecha_inicio_mandato, fecha_fin_mandato,
        suplente_nombre, suplente_email, descripcion, orden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        d.parentId ?? null,
        d.nombreCargo,
        d.categoria,
        d.planId ?? null,
        d.usuarioId ?? null,
        titularNombre,
        titularEmail,
        d.codigoNomenclador ?? null,
        d.cargaHoraria ?? null,
        d.situacionRevista ?? null,
        d.fechaInicioMandato ?? null,
        d.fechaFinMandato ?? null,
        d.suplenteNombre ?? null,
        d.suplenteEmail ? d.suplenteEmail.toLowerCase() : null,
        d.descripcion ?? null,
        d.orden,
      )
      .run();

    const newId = Number(res.meta.last_row_id);

    if (d.sincronizarCoordinador && d.usuarioId && d.planId) {
      await c.env.DB.prepare(
        `INSERT INTO coordinadores_carrera (usuario_id, plan_id, activo)
         VALUES (?, ?, 1)
         ON CONFLICT(usuario_id, plan_id) DO UPDATE SET activo = 1`,
      )
        .bind(d.usuarioId, d.planId)
        .run()
        .catch(() => {});
    }

    await writeAudit(c, {
      accion: 'ALTA_CARGO_ORGANIGRAMA',
      entidad: 'organigrama_cargos',
      entidadId: newId,
      detalle: {
        nombreCargo: d.nombreCargo,
        categoria: d.categoria,
        usuarioId: d.usuarioId ?? null,
        titularEmail,
        planId: d.planId ?? null,
      },
    });

    return c.json({ ok: true, id: newId }, 201);
  });

  app.put('/api/organigrama/cargos/:id', requirePermission('organigrama:editar'), async (c) => {
    await ensureOrganigramaTableAndSeed(c.env.DB);
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT * FROM organigrama_cargos WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) return c.json({ error: 'Cargo no encontrado.' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = cargoSchema.partial().safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Datos de actualización inválidos.' }, 400);
    }
    const d = parsed.data;
    if (d.parentId === id) {
      return c.json({ error: 'Un cargo no puede depender de sí mismo.' }, 400);
    }

    const nextUsuarioId =
      d.usuarioId !== undefined ? d.usuarioId : (existing.usuario_id ? Number(existing.usuario_id) : null);
    let nextNombre =
      d.titularNombre !== undefined ? d.titularNombre : ((existing.titular_nombre as string | null) ?? null);
    let nextEmail =
      d.titularEmail !== undefined
        ? (d.titularEmail ? d.titularEmail.toLowerCase() : null)
        : ((existing.titular_email as string | null) ?? null);

    if (d.usuarioId && (!d.titularNombre || !d.titularEmail)) {
      const u = await c.env.DB.prepare(`SELECT nombre, email FROM usuarios WHERE id = ? LIMIT 1`)
        .bind(d.usuarioId)
        .first<{ nombre: string; email: string }>();
      if (u) {
        if (!nextNombre) nextNombre = u.nombre;
        if (!nextEmail) nextEmail = u.email;
      }
    }

    const nextPlanId =
      d.planId !== undefined ? d.planId : (existing.plan_id ? Number(existing.plan_id) : null);

    await c.env.DB.prepare(
      `UPDATE organigrama_cargos
       SET parent_id = ?, nombre_cargo = ?, categoria = ?, plan_id = ?,
           usuario_id = ?, titular_nombre = ?, titular_email = ?,
           codigo_nomenclador = ?, carga_horaria = ?, situacion_revista = ?,
           fecha_inicio_mandato = ?, fecha_fin_mandato = ?,
           suplente_nombre = ?, suplente_email = ?,
           descripcion = ?, orden = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
    )
      .bind(
        d.parentId !== undefined ? d.parentId : existing.parent_id,
        d.nombreCargo ?? existing.nombre_cargo,
        d.categoria ?? existing.categoria,
        nextPlanId,
        nextUsuarioId,
        nextNombre,
        nextEmail,
        d.codigoNomenclador !== undefined ? d.codigoNomenclador : (existing.codigo_nomenclador ?? null),
        d.cargaHoraria !== undefined ? d.cargaHoraria : (existing.carga_horaria ?? null),
        d.situacionRevista !== undefined ? d.situacionRevista : (existing.situacion_revista ?? null),
        d.fechaInicioMandato !== undefined ? d.fechaInicioMandato : (existing.fecha_inicio_mandato ?? null),
        d.fechaFinMandato !== undefined ? d.fechaFinMandato : (existing.fecha_fin_mandato ?? null),
        d.suplenteNombre !== undefined ? d.suplenteNombre : (existing.suplente_nombre ?? null),
        d.suplenteEmail !== undefined
          ? (d.suplenteEmail ? d.suplenteEmail.toLowerCase() : null)
          : (existing.suplente_email ?? null),
        d.descripcion !== undefined ? d.descripcion : existing.descripcion,
        d.orden ?? existing.orden,
        id,
      )
      .run();

    if (d.sincronizarCoordinador && nextUsuarioId && nextPlanId) {
      await c.env.DB.prepare(
        `INSERT INTO coordinadores_carrera (usuario_id, plan_id, activo)
         VALUES (?, ?, 1)
         ON CONFLICT(usuario_id, plan_id) DO UPDATE SET activo = 1`,
      )
        .bind(nextUsuarioId, nextPlanId)
        .run()
        .catch(() => {});
    }

    await writeAudit(c, {
      accion: 'MODIFICACION_CARGO_ORGANIGRAMA',
      entidad: 'organigrama_cargos',
      entidadId: id,
      detalle: {
        nombreCargo: d.nombreCargo ?? existing.nombre_cargo,
        usuarioId: nextUsuarioId,
        titularEmail: nextEmail,
        planId: nextPlanId,
      },
    });

    return c.json({ ok: true, id });
  });

  app.delete('/api/organigrama/cargos/:id', requirePermission('organigrama:editar'), async (c) => {
    await ensureOrganigramaTableAndSeed(c.env.DB);
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(
      `SELECT id, parent_id, nombre_cargo FROM organigrama_cargos WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{ id: number; parent_id: number | null; nombre_cargo: string }>();
    if (!existing) return c.json({ error: 'Cargo no encontrado.' }, 404);

    // Re-parentear hijos al cargo superior para no romper el árbol
    await c.env.DB.prepare(`UPDATE organigrama_cargos SET parent_id = ? WHERE parent_id = ?`)
      .bind(existing.parent_id ?? null, id)
      .run();

    await c.env.DB.prepare(`DELETE FROM organigrama_cargos WHERE id = ?`).bind(id).run();

    await writeAudit(c, {
      accion: 'BAJA_CARGO_ORGANIGRAMA',
      entidad: 'organigrama_cargos',
      entidadId: id,
      detalle: { nombreCargo: existing.nombre_cargo },
    });

    return c.json({ ok: true });
  });
}

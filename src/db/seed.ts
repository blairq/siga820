import type { D1Database } from '@cloudflare/workers-types';
import {
  ALL_PERMISO_CODIGOS,
  buildDefaultMatrix,
  getPermissionLockState,
  PERMISO_BY_CODIGO,
  RBAC_ROLES_ORDER,
  type PermisoCodigo,
} from '../domain/rbac';
import {
  TODOS_LOS_PLANES,
  expandCorrelatividades,
} from '../planes/index';
import {
  DEMO_CALIFICACIONES,
  DEMO_CATEDRAS,
  DEMO_DOCENTES,
  DEMO_DOCUMENTOS,
  DEMO_ESTUDIANTES,
  DEMO_INSCRIPCIONES_CARRERA,
  DEMO_MESAS_FINAL,
  DEMO_USUARIOS,
  DEMO_VENTANAS,
  encodeDemoPdf,
} from './demo-seed';
import type {
  SeedDemoSummary,
  SeedImportPayload,
  SeedImportRbacPermiso,
  SeedImportResult,
  SeedPlanesSummary,
} from './types';

export async function seedRbacPermisos(
  db: D1Database,
  customPermisos?: readonly SeedImportRbacPermiso[],
  actorUserId: number | null = null
): Promise<number> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS rbac_rol_permisos (
        rol TEXT NOT NULL CHECK (rol IN ('ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA')),
        permiso TEXT NOT NULL,
        habilitado INTEGER NOT NULL CHECK (habilitado IN (0, 1)),
        updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        PRIMARY KEY (rol, permiso)
      )`
    )
    .run();

  const entries: SeedImportRbacPermiso[] = [];
  if (customPermisos && customPermisos.length > 0) {
    for (const item of customPermisos) {
      const code = item.permiso as PermisoCodigo;
      if (!PERMISO_BY_CODIGO.has(code)) continue;
      const lock = getPermissionLockState(item.rol, code);
      if (lock.locked) continue;
      entries.push({ rol: item.rol, permiso: code, habilitado: Boolean(item.habilitado) });
    }
  } else {
    const matrix = buildDefaultMatrix();
    for (const rol of RBAC_ROLES_ORDER) {
      for (const permiso of ALL_PERMISO_CODIGOS) {
        entries.push({ rol, permiso, habilitado: Boolean(matrix[rol][permiso]) });
      }
    }
  }

  if (entries.length === 0) return 0;

  const stmts = entries.map((e) =>
    db
      .prepare(
        `INSERT INTO rbac_rol_permisos (rol, permiso, habilitado, updated_by, updated_at)
         VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
         ON CONFLICT(rol, permiso) DO UPDATE SET
           habilitado = excluded.habilitado,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .bind(e.rol, e.permiso, e.habilitado ? 1 : 0, actorUserId)
  );
  await runInBatches(db, stmts);
  return entries.length;
}

const BATCH_SIZE = 50;

async function runInBatches(
  db: D1Database,
  statements: ReturnType<D1Database['prepare']>[]
): Promise<void> {
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    const chunk = statements.slice(i, i + BATCH_SIZE);
    await db.batch(chunk);
  }
}

export async function seedPlanesEstudio(
  db: D1Database
): Promise<SeedPlanesSummary> {
  let materiasCount = 0;
  let correlatividadesCount = 0;

  for (const plan of TODOS_LOS_PLANES) {
    await db
      .prepare(
        `INSERT INTO planes_estudio (
          codigo, nombre, nombre_corto, normativa, anio_inicio, vigente, estado,
          total_uc, total_hc, total_hr, tiene_pareja_pedagogica, tiene_triple_eje,
          imagen_portada, nota_institucional
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(codigo) DO UPDATE SET
          nombre = excluded.nombre,
          nombre_corto = excluded.nombre_corto,
          normativa = excluded.normativa,
          anio_inicio = excluded.anio_inicio,
          vigente = excluded.vigente,
          estado = excluded.estado,
          total_uc = excluded.total_uc,
          total_hc = excluded.total_hc,
          total_hr = excluded.total_hr,
          tiene_pareja_pedagogica = excluded.tiene_pareja_pedagogica,
          tiene_triple_eje = excluded.tiene_triple_eje,
          imagen_portada = excluded.imagen_portada,
          nota_institucional = excluded.nota_institucional`
      )
      .bind(
        plan.codigo,
        plan.nombre,
        plan.nombreCorto,
        plan.normativa,
        plan.anioInicio,
        plan.vigente ? 1 : 0,
        plan.estado,
        plan.totalUC,
        plan.totalHC,
        plan.totalHR,
        plan.tieneParejaPedagogica ? 1 : 0,
        plan.tieneTripleEje ? 1 : 0,
        plan.imagenPortada,
        plan.notaInstitucional ?? null
      )
      .run();

    const planRow = await db
      .prepare('SELECT id FROM planes_estudio WHERE codigo = ?')
      .bind(plan.codigo)
      .first<{ id: number }>();
    if (!planRow) {
      throw new Error(`No se pudo resolver plan_id para ${plan.codigo}`);
    }
    const planId = planRow.id;

    if (plan.materias.length > 0) {
      const matStmts = plan.materias.map((m) =>
        db
          .prepare(
            `INSERT INTO materias (
              plan_id, numero, anio, regimen, campo, nombre,
              hc_semanales, hc_totales, cantidad_docentes, nota_auditoria
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(plan_id, numero) DO UPDATE SET
              anio = excluded.anio,
              regimen = excluded.regimen,
              campo = excluded.campo,
              nombre = excluded.nombre,
              hc_semanales = excluded.hc_semanales,
              hc_totales = excluded.hc_totales,
              cantidad_docentes = excluded.cantidad_docentes,
              nota_auditoria = excluded.nota_auditoria`
          )
          .bind(
            planId,
            m.numero,
            m.anio,
            m.regimen,
            m.campo,
            m.nombre,
            m.hcSemanales,
            m.hcTotales,
            m.cantidadDocentes ?? 1,
            m.notaAuditoria ?? null
          )
      );
      await runInBatches(db, matStmts);
      materiasCount += plan.materias.length;

      const matRows = await db
        .prepare('SELECT id, numero FROM materias WHERE plan_id = ?')
        .bind(planId)
        .all<{ id: number; numero: number }>();
      const numToId = new Map<number, number>();
      for (const r of matRows.results) {
        numToId.set(r.numero, r.id);
      }

      // Reconstruir correlatividades de forma idempotente para este plan
      await db
        .prepare('DELETE FROM correlatividades WHERE plan_id = ?')
        .bind(planId)
        .run();

      const corrs = expandCorrelatividades(plan);
      const corrStmts = corrs.map((c) => {
        const materiaId = numToId.get(c.materiaNumero);
        if (!materiaId) {
          throw new Error(
            `Materia ${c.materiaNumero} no encontrada en ${plan.codigo}`
          );
        }
        const reqMatId =
          c.requiereMateriaNumero !== null
            ? numToId.get(c.requiereMateriaNumero) ?? null
            : null;
        if (c.requiereMateriaNumero !== null && reqMatId === null) {
          throw new Error(
            `Correlativa ${c.requiereMateriaNumero} no encontrada en ${plan.codigo}`
          );
        }
        return db
          .prepare(
            `INSERT INTO correlatividades (
              plan_id, materia_id, tipo, requiere_materia_id, requiere_anio
            ) VALUES (?, ?, ?, ?, ?)`
          )
          .bind(planId, materiaId, c.tipo, reqMatId, c.requiereAnio);
      });
      await runInBatches(db, corrStmts);
      correlatividadesCount += corrs.length;
    }
  }

  return {
    planes: TODOS_LOS_PLANES.length,
    materias: materiasCount,
    correlatividades: correlatividadesCount,
  };
}

export async function seedDemoData(db: D1Database): Promise<SeedDemoSummary> {
  const planesSummary = await seedPlanesEstudio(db);

  // Mapas de planes y materias
  const planRows = await db
    .prepare('SELECT id, codigo FROM planes_estudio')
    .all<{ id: number; codigo: string }>();
  const planIdByCodigo = new Map<string, number>();
  for (const p of planRows.results) {
    planIdByCodigo.set(p.codigo, p.id);
  }

  const matRows = await db
    .prepare('SELECT id, plan_id, numero FROM materias')
    .all<{ id: number; plan_id: number; numero: number }>();
  const matIdByKey = new Map<string, number>();
  for (const m of matRows.results) {
    matIdByKey.set(`${m.plan_id}:${m.numero}`, m.id);
  }

  // 1. Usuarios demo base (5 roles)
  for (const u of DEMO_USUARIOS) {
    await db
      .prepare(
        `INSERT INTO usuarios (email, nombre, rol, activo)
         VALUES (?, ?, ?, 1)
         ON CONFLICT(email) DO UPDATE SET nombre = excluded.nombre, rol = excluded.rol, activo = 1`
      )
      .bind(u.email, u.nombre, u.rol)
      .run();
  }

  // 2. Docentes demo (asegura usuario DOCENTE + perfil)
  for (const d of DEMO_DOCENTES) {
    await db
      .prepare(
        `INSERT INTO usuarios (email, nombre, rol, activo)
         VALUES (?, ?, 'DOCENTE', 1)
         ON CONFLICT(email) DO NOTHING`
      )
      .bind(d.email, d.usuarioNombre)
      .run();

    const uRow = await db
      .prepare('SELECT id FROM usuarios WHERE email = ?')
      .bind(d.email)
      .first<{ id: number }>();
    if (!uRow) continue;

    await db
      .prepare(
        `INSERT INTO docentes_perfil (
          usuario_id, dni, apellido, nombre, titulo_habilitante,
          email_contacto, telefono, classroom_code, horario_consulta,
          mostrar_email, mostrar_telefono, mostrar_classroom, mostrar_horario, es_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(usuario_id) DO UPDATE SET
          apellido = excluded.apellido,
          nombre = excluded.nombre,
          titulo_habilitante = excluded.titulo_habilitante,
          email_contacto = excluded.email_contacto,
          telefono = excluded.telefono,
          classroom_code = excluded.classroom_code,
          horario_consulta = excluded.horario_consulta,
          mostrar_email = excluded.mostrar_email,
          mostrar_telefono = excluded.mostrar_telefono,
          mostrar_classroom = excluded.mostrar_classroom,
          mostrar_horario = excluded.mostrar_horario,
          es_demo = 1`
      )
      .bind(
        uRow.id,
        d.dni,
        d.apellido,
        d.nombre,
        d.tituloHabilitante,
        d.emailContacto,
        d.telefono,
        d.classroomCode,
        d.horarioConsulta,
        d.mostrarEmail ? 1 : 0,
        d.mostrarTelefono ? 1 : 0,
        d.mostrarClassroom ? 1 : 0,
        d.mostrarHorario ? 1 : 0
      )
      .run();
  }

  const userRows = await db
    .prepare('SELECT id, email FROM usuarios')
    .all<{ id: number; email: string }>();
  const userIdByEmail = new Map<string, number>();
  for (const u of userRows.results) {
    userIdByEmail.set(u.email.toLowerCase(), u.id);
  }

  const docRows = await db
    .prepare(
      `SELECT dp.id, u.email
       FROM docentes_perfil dp
       JOIN usuarios u ON u.id = dp.usuario_id`
    )
    .all<{ id: number; email: string }>();
  const docenteIdByEmail = new Map<string, number>();
  for (const d of docRows.results) {
    docenteIdByEmail.set(d.email.toLowerCase(), d.id);
  }

  const secretariaUserId =
    userIdByEmail.get('secretaria.demo@isettrelew.edu.ar') ?? null;
  const adminUserId = userIdByEmail.get('admin.demo@isettrelew.edu.ar') ?? null;

  // 3. Estudiantes ficticios
  for (const e of DEMO_ESTUDIANTES) {
    const usuarioId = e.emailUsuario
      ? userIdByEmail.get(e.emailUsuario.toLowerCase()) ?? null
      : null;
    await db
      .prepare(
        `INSERT INTO estudiantes (
          usuario_id, dni, apellido, nombre, email_contacto, telefono,
          fecha_nacimiento, ciudad_nacimiento, provincia_nacimiento, pais_nacimiento,
          condicion_ingreso, trayecto_introductorio, es_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(dni) DO UPDATE SET
          usuario_id = COALESCE(excluded.usuario_id, estudiantes.usuario_id),
          apellido = excluded.apellido,
          nombre = excluded.nombre,
          email_contacto = excluded.email_contacto,
          telefono = excluded.telefono,
          fecha_nacimiento = excluded.fecha_nacimiento,
          ciudad_nacimiento = excluded.ciudad_nacimiento,
          provincia_nacimiento = excluded.provincia_nacimiento,
          pais_nacimiento = excluded.pais_nacimiento,
          condicion_ingreso = excluded.condicion_ingreso,
          trayecto_introductorio = excluded.trayecto_introductorio,
          es_demo = 1`
      )
      .bind(
        usuarioId,
        e.dni,
        e.apellido,
        e.nombre,
        e.emailContacto,
        e.telefono,
        e.fechaNacimiento,
        e.ciudadNacimiento,
        e.provinciaNacimiento,
        e.paisNacimiento,
        e.condicionIngreso,
        e.trayectoIntroductorio ? 1 : 0
      )
      .run();
  }

  const estRows = await db
    .prepare('SELECT id, dni FROM estudiantes')
    .all<{ id: number; dni: string }>();
  const estIdByDni = new Map<string, number>();
  for (const e of estRows.results) {
    estIdByDni.set(e.dni, e.id);
  }

  // 4. Inscripciones a carrera
  for (const ic of DEMO_INSCRIPCIONES_CARRERA) {
    const estId = estIdByDni.get(ic.dni);
    const planId = planIdByCodigo.get(ic.planCodigo);
    if (!estId || !planId) continue;

    await db
      .prepare(
        `INSERT INTO inscripciones_carrera (
          estudiante_id, plan_id, cohorte, estado, fecha_inscripcion, fecha_egreso, legajo_interno
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(estudiante_id, plan_id) DO UPDATE SET
          cohorte = excluded.cohorte,
          estado = excluded.estado,
          fecha_inscripcion = excluded.fecha_inscripcion,
          fecha_egreso = excluded.fecha_egreso,
          legajo_interno = excluded.legajo_interno`
      )
      .bind(
        estId,
        planId,
        ic.cohorte,
        ic.estado,
        ic.fechaInscripcion,
        ic.fechaEgreso,
        ic.legajoInterno
      )
      .run();
  }

  const icRows = await db
    .prepare('SELECT id, estudiante_id, plan_id FROM inscripciones_carrera')
    .all<{ id: number; estudiante_id: number; plan_id: number }>();
  const icIdByKey = new Map<string, number>();
  for (const r of icRows.results) {
    icIdByKey.set(`${r.estudiante_id}:${r.plan_id}`, r.id);
  }

  // 5. Cátedras y parejas pedagógicas
  let catedraDocentesCount = 0;
  for (const cat of DEMO_CATEDRAS) {
    const planId = planIdByCodigo.get(cat.planCodigo);
    if (!planId) continue;
    const matId = matIdByKey.get(`${planId}:${cat.materiaNumero}`);
    if (!matId) continue;

    await db
      .prepare(
        `INSERT INTO catedras (
          plan_id, materia_id, ciclo_lectivo, cuatrimestre, comision,
          horario, aula, classroom_code, activa
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(materia_id, ciclo_lectivo, comision) DO UPDATE SET
          horario = excluded.horario,
          aula = excluded.aula,
          classroom_code = excluded.classroom_code,
          activa = 1`
      )
      .bind(
        planId,
        matId,
        cat.cicloLectivo,
        cat.cuatrimestre,
        cat.comision,
        cat.horario,
        cat.aula,
        cat.classroomCode
      )
      .run();

    const cRow = await db
      .prepare(
        'SELECT id FROM catedras WHERE materia_id = ? AND ciclo_lectivo = ? AND comision = ?'
      )
      .bind(matId, cat.cicloLectivo, cat.comision)
      .first<{ id: number }>();
    if (!cRow) continue;

    for (const d of cat.docentes) {
      const dpId = docenteIdByEmail.get(d.email.toLowerCase());
      if (!dpId) continue;
      await db
        .prepare(
          `INSERT INTO catedra_docentes (catedra_id, docente_perfil_id, rol_en_catedra)
           VALUES (?, ?, ?)
           ON CONFLICT(catedra_id, docente_perfil_id) DO UPDATE SET rol_en_catedra = excluded.rol_en_catedra`
        )
        .bind(cRow.id, dpId, d.rol)
        .run();
      catedraDocentesCount++;
    }
  }

  // 6. Ventanas de inscripción (idempotentes por nombre)
  for (const v of DEMO_VENTANAS) {
    const existing = await db
      .prepare('SELECT id FROM ventanas_inscripcion WHERE nombre = ?')
      .bind(v.nombre)
      .first<{ id: number }>();
    if (existing) continue;
    const planId = v.planCodigo ? planIdByCodigo.get(v.planCodigo) ?? null : null;
    await db
      .prepare(
        `INSERT INTO ventanas_inscripcion (
          nombre, tipo, plan_id, fecha_inicio, fecha_fin, activa, descripcion, creada_por
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        v.nombre,
        v.tipo,
        planId,
        v.fechaInicio,
        v.fechaFin,
        v.activa ? 1 : 0,
        v.descripcion,
        secretariaUserId
      )
      .run();
  }

  // 7. Mesas de examen final (idempotentes por materia_id + fecha + llamado)
  for (const m of DEMO_MESAS_FINAL) {
    const planId = planIdByCodigo.get(m.planCodigo);
    if (!planId) continue;
    const matId = matIdByKey.get(`${planId}:${m.materiaNumero}`);
    if (!matId) continue;
    const existing = await db
      .prepare(
        'SELECT id FROM mesas_final WHERE materia_id = ? AND fecha = ? AND llamado = ?'
      )
      .bind(matId, m.fecha, m.llamado)
      .first<{ id: number }>();
    if (existing) continue;

    await db
      .prepare(
        `INSERT INTO mesas_final (
          plan_id, materia_id, ciclo_lectivo, llamado, fecha, hora, aula,
          presidente_id, vocal1_id, vocal2_id, libro, folio, estado
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        planId,
        matId,
        m.cicloLectivo,
        m.llamado,
        m.fecha,
        m.hora,
        m.aula,
        docenteIdByEmail.get(m.presidenteEmail.toLowerCase()) ?? null,
        m.vocal1Email ? docenteIdByEmail.get(m.vocal1Email.toLowerCase()) ?? null : null,
        m.vocal2Email ? docenteIdByEmail.get(m.vocal2Email.toLowerCase()) ?? null : null,
        m.libro,
        m.folio,
        m.estado
      )
      .run();
  }

  // 8. Calificaciones demo (append-only, evitando duplicar en re-ejecuciones de seed)
  let calificacionesInsertadas = 0;
  for (const c of DEMO_CALIFICACIONES) {
    const estId = estIdByDni.get(c.dni);
    const planId = planIdByCodigo.get(c.planCodigo);
    if (!estId || !planId) continue;
    const icId = icIdByKey.get(`${estId}:${planId}`);
    const matId = matIdByKey.get(`${planId}:${c.materiaNumero}`);
    if (!icId || !matId) continue;

    const existing = await db
      .prepare(
        `SELECT id FROM calificaciones
         WHERE estudiante_id = ? AND materia_id = ? AND instancia = ?
           AND condicion = ? AND COALESCE(fecha, '') = COALESCE(?, '')
           AND COALESCE(nota, -1) = COALESCE(?, -1) AND origen = 'DEMO'`
      )
      .bind(estId, matId, c.instancia, c.condicion, c.fecha, c.nota)
      .first<{ id: number }>();
    if (existing) continue;

    await db
      .prepare(
        `INSERT INTO calificaciones (
          estudiante_id, inscripcion_carrera_id, plan_id, materia_id,
          instancia, condicion, nota, ausente, fecha,
          libro_folio, resolucion_equivalencia, observaciones, origen, cargada_por
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DEMO', ?)`
      )
      .bind(
        estId,
        icId,
        planId,
        matId,
        c.instancia,
        c.condicion,
        c.nota,
        c.ausente ? 1 : 0,
        c.fecha,
        c.libroFolio,
        c.resolucionEquivalencia,
        c.observaciones,
        secretariaUserId
      )
      .run();
    calificacionesInsertadas++;
  }

  // 9. Documentos de muestra (2 PDFs mínimos válidos en D1 base64)
  let documentosInsertados = 0;
  for (const doc of DEMO_DOCUMENTOS) {
    const estId = estIdByDni.get(doc.dni);
    if (!estId) continue;
    const existing = await db
      .prepare(
        'SELECT id FROM documentos_estudiante WHERE estudiante_id = ? AND nombre_archivo = ?'
      )
      .bind(estId, doc.nombreArchivo)
      .first<{ id: number }>();
    if (existing) continue;

    const pdf = encodeDemoPdf(doc.tipo.replace(/_/g, ' '), doc.archivoText);
    await db
      .prepare(
        `INSERT INTO documentos_estudiante (
          estudiante_id, tipo, nombre_archivo, mime_type, tamano_bytes,
          storage_mode, archivo_base64, r2_key, estado_validacion,
          observacion_secretaria, subido_por, revisado_por, revisado_at
        ) VALUES (?, ?, ?, ?, ?, 'D1', ?, NULL, ?, ?, ?, ?, ?)`
      )
      .bind(
        estId,
        doc.tipo,
        doc.nombreArchivo,
        doc.mimeType,
        pdf.byteLength,
        pdf.base64,
        doc.estadoValidacion,
        doc.observacionSecretaria,
        secretariaUserId,
        doc.estadoValidacion === 'APROBADO' ? secretariaUserId : null,
        doc.estadoValidacion === 'APROBADO' ? '2026-11-10T14:00:00Z' : null
      )
      .run();
    documentosInsertados++;
  }

  // 10. Matriz RBAC por defecto (5 roles × 28 permisos = 140 reglas)
  const rbacPermisos = await seedRbacPermisos(db, undefined, adminUserId);

  // 10b. Datos demo de Programas, Documentación (Institucional, Académica y Cátedra),
  //      Horarios estructurados y Calendario Académico (si existe migración 0002)
  const hasPortalTable = await db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documentos_portal'")
    .first<{ name: string }>();

  if (hasPortalTable) {
    const docenteDemoUserId =
      userIdByEmail.get('docente.demo@isettrelew.edu.ar') ?? adminUserId;
    const planLogId = planIdByCodigo.get('Logística2023');
    const estDemoId = estIdByDni.get('99000101');

    // Horarios estructurados para cátedras demo de Logística2023
    const demoHorarios: Array<{
      planCodigo: string;
      materiaNumero: number;
      bloques: Array<{ dia: number; inicio: string; fin: string; aula: string; obs?: string }>;
    }> = [
      {
        planCodigo: 'Logística2023',
        materiaNumero: 7,
        bloques: [{ dia: 1, inicio: '18:30', fin: '21:30', aula: 'Aula 1' }],
      },
      {
        planCodigo: 'Logística2023',
        materiaNumero: 11,
        bloques: [{ dia: 3, inicio: '18:30', fin: '21:30', aula: 'Aula 2' }],
      },
      {
        planCodigo: 'Logística2023',
        materiaNumero: 18,
        bloques: [{ dia: 5, inicio: '18:30', fin: '20:30', aula: 'Aula 2' }],
      },
      {
        planCodigo: 'Logística2023',
        materiaNumero: 24,
        bloques: [
          { dia: 4, inicio: '18:30', fin: '20:30', aula: 'Laboratorio Logístico' },
          { dia: 6, inicio: '09:00', fin: '11:30', aula: 'Práctica de Campo', obs: 'Práctica profesionalizante' },
        ],
      },
    ];

    const catedraIdByPlanMat = new Map<string, number>();
    for (const dh of demoHorarios) {
      const pId = planIdByCodigo.get(dh.planCodigo);
      if (!pId) continue;
      const mId = matIdByKey.get(`${pId}:${dh.materiaNumero}`);
      if (!mId) continue;
      const cRow = await db
        .prepare('SELECT id FROM catedras WHERE materia_id = ? AND ciclo_lectivo = 2026 AND comision = ?')
        .bind(mId, 'A')
        .first<{ id: number }>();
      if (!cRow) continue;
      catedraIdByPlanMat.set(`${dh.planCodigo}:${dh.materiaNumero}`, cRow.id);

      const existingHor = await db
        .prepare('SELECT COUNT(*) AS c FROM catedra_horarios WHERE catedra_id = ?')
        .bind(cRow.id)
        .first<{ c: number }>();
      if ((existingHor?.c ?? 0) === 0) {
        for (const b of dh.bloques) {
          await db
            .prepare(
              `INSERT INTO catedra_horarios (catedra_id, dia_semana, hora_inicio, hora_fin, aula, observacion)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
            .bind(cRow.id, b.dia, b.inicio, b.fin, b.aula, b.obs ?? null)
            .run();
        }
      }
    }

    // Inscribir al estudiante demo (99000101) en 2 cátedras activas (UC 11 y UC 18) para que
    // su tab de Documentación y Calendario Unificado muestren contenido real al instante
    if (estDemoId && planLogId) {
      const icDemoId = icIdByKey.get(`${estDemoId}:${planLogId}`);
      if (icDemoId) {
        for (const matNum of [11, 18]) {
          const mId = matIdByKey.get(`${planLogId}:${matNum}`);
          const catId = catedraIdByPlanMat.get(`Logística2023:${matNum}`);
          if (!mId || !catId) continue;
          await db
            .prepare(
              `INSERT INTO inscripciones_cursada (
                 estudiante_id, inscripcion_carrera_id, catedra_id, materia_id, ciclo_lectivo, estado
               ) VALUES (?, ?, ?, ?, 2026, 'INSCRIPTO')
               ON CONFLICT(estudiante_id, catedra_id) DO NOTHING`
            )
            .bind(estDemoId, icDemoId, catId, mId)
            .run();
        }
      }
    }

    // Programas de materias demo
    if (planLogId) {
      const demoProgramas = [
        {
          matNum: 11,
          ciclo: 2026,
          titulo: 'Programa Oficial 2026 — Logística II',
          desc: 'Contenidos mínimos, unidades, bibliografía y criterios de evaluación RAM.',
          fileName: 'programa-logistica-2-2026.pdf',
        },
        {
          matNum: 18,
          ciclo: 2026,
          titulo: 'Programa Oficial 2026 — Administración de Operaciones Logísticas',
          desc: 'Planificación anual, trabajos prácticos integradores y régimen de promoción.',
          fileName: 'programa-admin-operaciones-2026.pdf',
        },
      ];
      for (const pr of demoProgramas) {
        const mId = matIdByKey.get(`${planLogId}:${pr.matNum}`);
        if (!mId) continue;
        const exists = await db
          .prepare('SELECT id FROM programas_materia WHERE materia_id = ? AND ciclo_lectivo = ? LIMIT 1')
          .bind(mId, pr.ciclo)
          .first<{ id: number }>();
        if (exists) continue;
        const pdf = encodeDemoPdf(pr.titulo, pr.desc);
        await db
          .prepare(
            `INSERT INTO programas_materia (
               plan_id, materia_id, ciclo_lectivo, titulo, descripcion, vigente,
               tipo_recurso, nombre_archivo, mime_type, tamano_bytes,
               storage_mode, archivo_base64, subido_por
             ) VALUES (?, ?, ?, ?, ?, 1, 'ARCHIVO', ?, 'application/pdf', ?, 'D1', ?, ?)`
          )
          .bind(
            planLogId,
            mId,
            pr.ciclo,
            pr.titulo,
            pr.desc,
            pr.fileName,
            pdf.byteLength,
            pdf.base64,
            secretariaUserId
          )
          .run();
      }
    }

    // Documentación de cátedra demo (PDF + YouTube + Enlace)
    const catLog11 = catedraIdByPlanMat.get('Logística2023:11');
    if (catLog11) {
      const existingCatDocs = await db
        .prepare('SELECT COUNT(*) AS c FROM catedra_documentos WHERE catedra_id = ?')
        .bind(catLog11)
        .first<{ c: number }>();
      if ((existingCatDocs?.c ?? 0) === 0) {
        const apuntePdf = encodeDemoPdf(
          'Unidad 1 - Gestion de Stock e Inventarios',
          'Apunte teorico-practico de catedra Logistica II (ISET 820).'
        );
        await db
          .prepare(
            `INSERT INTO catedra_documentos (
               catedra_id, titulo, descripcion, unidad_tema, tipo_recurso,
               nombre_archivo, mime_type, tamano_bytes, storage_mode, archivo_base64, orden, visible, subido_por
             ) VALUES (?, ?, ?, ?, 'PDF', ?, 'application/pdf', ?, 'D1', ?, 1, 1, ?)`
          )
          .bind(
            catLog11,
            'Apunte Unidad 1: Gestión de Stock e Inventarios',
            'Material de lectura obligatoria con ejercicios resueltos de punto de pedido y lote óptimo.',
            'Unidad 1',
            'unidad1-gestion-stock.pdf',
            apuntePdf.byteLength,
            apuntePdf.base64,
            docenteDemoUserId
          )
          .run();

        await db
          .prepare(
            `INSERT INTO catedra_documentos (
               catedra_id, titulo, descripcion, unidad_tema, tipo_recurso,
               storage_mode, url_externa, orden, visible, subido_por
             ) VALUES (?, ?, ?, ?, 'YOUTUBE', 'URL', ?, 2, 1, ?)`
          )
          .bind(
            catLog11,
            'Clase Grabada: Cadena de Suministro y Logística Portuaria',
            'Video explicativo complementario sobre flujo logístico y optimización de almacenes.',
            'Unidad 1',
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            docenteDemoUserId
          )
          .run();
      }
    }

    // Documentación Institucional y Académica demo
    const existingPortal = await db
      .prepare('SELECT COUNT(*) AS c FROM documentos_portal')
      .first<{ c: number }>();
    if ((existingPortal?.c ?? 0) === 0) {
      const portalSamples: Array<{
        ambito: 'INSTITUCIONAL' | 'ACADEMICA';
        categoria: string;
        titulo: string;
        descripcion: string;
        planId: number | null;
        fileName: string;
        destacado: number;
      }> = [
        {
          ambito: 'INSTITUCIONAL',
          categoria: 'Normativa Provincial',
          titulo: 'RAM — Reglamento Académico Marco (Res. MECH N° 640/14)',
          descripcion: 'Régimen de cursadas, promoción, exámenes finales, equivalencias y legajo Art. 12.',
          planId: null,
          fileName: 'RAM-Res-MECH-640-14.pdf',
          destacado: 1,
        },
        {
          ambito: 'INSTITUCIONAL',
          categoria: 'Reglamentos',
          titulo: 'Acuerdo Institucional de Convivencia — ISET N° 820',
          descripcion: 'Pautas de convivencia, uso de laboratorios, talleres y canales oficiales de comunicación.',
          planId: null,
          fileName: 'reglamento-convivencia-iset820.pdf',
          destacado: 0,
        },
        {
          ambito: 'ACADEMICA',
          categoria: 'Guías Académicas',
          titulo: 'Guía de Correlatividades y Mesas de Examen Final',
          descripcion: 'Instructivo paso a paso para inscripción a cursadas, finales regulares y libres.',
          planId: null,
          fileName: 'guia-correlatividades-y-finales.pdf',
          destacado: 1,
        },
        {
          ambito: 'ACADEMICA',
          categoria: 'Prácticas Profesionalizantes',
          titulo: 'Reglamento de Prácticas Profesionalizantes — Logística',
          descripcion: 'Requisitos de seguro, planilla de horas y evaluación de prácticas en empresas.',
          planId: planLogId ?? null,
          fileName: 'reglamento-pp-logistica.pdf',
          destacado: 0,
        },
      ];

      for (const s of portalSamples) {
        const pdf = encodeDemoPdf(s.titulo, s.descripcion);
        await db
          .prepare(
            `INSERT INTO documentos_portal (
               ambito, categoria, titulo, descripcion, plan_id,
               tipo_recurso, nombre_archivo, mime_type, tamano_bytes,
               storage_mode, archivo_base64, destacado, visible, subido_por
             ) VALUES (?, ?, ?, ?, ?, 'PDF', ?, 'application/pdf', ?, 'D1', ?, ?, 1, ?)`
          )
          .bind(
            s.ambito,
            s.categoria,
            s.titulo,
            s.descripcion,
            s.planId,
            s.fileName,
            pdf.byteLength,
            pdf.base64,
            s.destacado,
            secretariaUserId
          )
          .run();
      }
    }

    // Eventos de Calendario Académico demo
    const existingCal = await db
      .prepare('SELECT COUNT(*) AS c FROM calendario_academico')
      .first<{ c: number }>();
    if ((existingCal?.c ?? 0) === 0) {
      const demoEventos = [
        {
          titulo: 'Inicio de Clases — 1° Cuatrimestre 2027',
          descripcion: 'Comienzo formal de cursadas para todas las tecnicaturas del ISET N° 820.',
          tipo: 'INICIO_FIN',
          inicio: '2027-03-16',
          fin: '2027-03-16',
        },
        {
          titulo: 'Día Nacional de la Memoria por la Verdad y la Justicia',
          descripcion: 'Feriado nacional inamovible — sin actividad áulica.',
          tipo: 'FERIADO',
          inicio: '2027-03-24',
          fin: '2027-03-24',
        },
        {
          titulo: 'Turno Ordinario de Exámenes Finales (Febrero/Marzo)',
          descripcion: 'Mesas examinadoras de 1° y 2° llamado en Sede Trelew.',
          tipo: 'EXAMEN',
          inicio: '2027-02-15',
          fin: '2027-03-05',
        },
        {
          titulo: 'Receso Invernal Institucional',
          descripcion: 'Período de receso de invierno según Calendario Escolar Chubut.',
          tipo: 'RECESO',
          inicio: '2027-07-12',
          fin: '2027-07-23',
        },
        {
          titulo: 'Jornada Institucional de Articulación y Prácticas',
          descripcion: 'Encuentro con referentes del sector productivo del VIRCh.',
          tipo: 'INSTITUCIONAL',
          inicio: '2027-05-14',
          fin: '2027-05-14',
        },
      ];
      for (const ev of demoEventos) {
        await db
          .prepare(
            `INSERT INTO calendario_academico (
               titulo, descripcion, tipo, fecha_inicio, fecha_fin, todo_el_dia, visible, creado_por
             ) VALUES (?, ?, ?, ?, ?, 1, 1, ?)`
          )
          .bind(ev.titulo, ev.descripcion, ev.tipo, ev.inicio, ev.fin, secretariaUserId)
          .run();
      }
    }

    // Coordinador de Carrera demo: Prof. Laura Ferreyra (docente.demo) coordina Logística2023
    const hasCoordTable = await db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='coordinadores_carrera'")
      .first<{ name: string }>();
    if (hasCoordTable && docenteDemoUserId && planLogId) {
      await db
        .prepare(
          `INSERT INTO coordinadores_carrera (usuario_id, plan_id, activo)
           VALUES (?, ?, 1)
           ON CONFLICT(usuario_id, plan_id) DO NOTHING`
        )
        .bind(docenteDemoUserId, planLogId)
        .run();
    }
  }

  // 11. Registro inicial de auditoría
  const existingAudit = await db
    .prepare(
      "SELECT id FROM auditoria WHERE accion = 'SEED_DEMO_INICIAL' LIMIT 1"
    )
    .first<{ id: number }>();
  if (!existingAudit) {
    await db
      .prepare(
        `INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle_json, ip_o_origen)
         VALUES (?, 'SEED_DEMO_INICIAL', 'sistema', 'siga820', ?, 'seed.ts')`
      )
      .bind(
        adminUserId,
        JSON.stringify({
          planes: planesSummary.planes,
          estudiantesDemo: DEMO_ESTUDIANTES.length,
          docentesDemo: DEMO_DOCENTES.length,
          rbacPermisos,
        })
      )
      .run();
  }

  return {
    planes: planesSummary,
    usuarios: userRows.results.length,
    docentes: DEMO_DOCENTES.length,
    estudiantes: DEMO_ESTUDIANTES.length,
    inscripcionesCarrera: DEMO_INSCRIPCIONES_CARRERA.length,
    catedras: DEMO_CATEDRAS.length,
    catedraDocentes: catedraDocentesCount,
    ventanas: DEMO_VENTANAS.length,
    mesasFinal: DEMO_MESAS_FINAL.length,
    calificaciones: calificacionesInsertadas,
    documentos: documentosInsertados,
    rbacPermisos,
  };
}

/**
 * Importador reutilizable (Web Standards puro) usado tanto por scripts/db-cli.ts
 * como por POST /api/admin/seed-import en producción/Cloudflare Workers.
 */
export async function importRealSeedPayload(
  db: D1Database,
  payload: SeedImportPayload,
  actorUserId: number | null = null
): Promise<SeedImportResult> {
  await seedPlanesEstudio(db);

  const result: SeedImportResult = {
    estudiantesInsertados: 0,
    estudiantesActualizados: 0,
    inscripcionesInsertadas: 0,
    inscripcionesOmitidas: 0,
    calificacionesInsertadas: 0,
    calificacionesOmitidasDuplicadas: 0,
    rbacPermisosAplicados: 0,
    errores: [],
  };

  const planRows = await db
    .prepare('SELECT id, codigo FROM planes_estudio')
    .all<{ id: number; codigo: string }>();
  const planIdByCodigo = new Map<string, number>();
  for (const p of planRows.results) {
    planIdByCodigo.set(p.codigo, p.id);
  }

  const matRows = await db
    .prepare('SELECT id, plan_id, numero FROM materias')
    .all<{ id: number; plan_id: number; numero: number }>();
  const matIdByKey = new Map<string, number>();
  for (const m of matRows.results) {
    matIdByKey.set(`${m.plan_id}:${m.numero}`, m.id);
  }

  // 1. Estudiantes (upsert por DNI normalizado)
  const existingEstRows = await db
    .prepare('SELECT id, dni FROM estudiantes')
    .all<{ id: number; dni: string }>();
  const existingDnis = new Set<string>(existingEstRows.results.map((r) => r.dni));

  const estStmts: ReturnType<D1Database['prepare']>[] = [];
  for (const e of payload.estudiantes) {
    const dni = String(e.dni ?? '').replace(/\D+/g, '');
    if (!dni) {
      result.errores.push('Estudiante omitido por DNI vacío.');
      continue;
    }
    const isUpdate = existingDnis.has(dni);
    estStmts.push(
      db
        .prepare(
          `INSERT INTO estudiantes (
            dni, apellido, nombre, email_contacto, telefono,
            fecha_nacimiento, ciudad_nacimiento, provincia_nacimiento, pais_nacimiento,
            condicion_ingreso, trayecto_introductorio, es_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
          ON CONFLICT(dni) DO UPDATE SET
            apellido = excluded.apellido,
            nombre = excluded.nombre,
            fecha_nacimiento = COALESCE(excluded.fecha_nacimiento, estudiantes.fecha_nacimiento),
            ciudad_nacimiento = COALESCE(excluded.ciudad_nacimiento, estudiantes.ciudad_nacimiento),
            provincia_nacimiento = COALESCE(excluded.provincia_nacimiento, estudiantes.provincia_nacimiento),
            pais_nacimiento = COALESCE(excluded.pais_nacimiento, estudiantes.pais_nacimiento),
            es_demo = 0,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
        )
        .bind(
          dni,
          e.apellido.trim(),
          e.nombre.trim(),
          e.emailContacto ?? null,
          e.telefono ?? null,
          e.fechaNacimiento ?? null,
          e.ciudadNacimiento ?? null,
          e.provinciaNacimiento ?? null,
          e.paisNacimiento ?? 'Argentina',
          e.condicionIngreso ?? 'SECUNDARIO_COMPLETO',
          e.trayectoIntroductorio === false ? 0 : 1
        )
    );
    if (isUpdate) result.estudiantesActualizados++;
    else result.estudiantesInsertados++;
    existingDnis.add(dni);
  }
  await runInBatches(db, estStmts);

  const estRows = await db
    .prepare('SELECT id, dni FROM estudiantes')
    .all<{ id: number; dni: string }>();
  const estIdByDni = new Map<string, number>();
  for (const r of estRows.results) {
    estIdByDni.set(r.dni, r.id);
  }

  // 2. Inscripciones a carrera
  const icStmts: ReturnType<D1Database['prepare']>[] = [];
  for (const ic of payload.inscripciones) {
    const dni = String(ic.dni ?? '').replace(/\D+/g, '');
    const estId = estIdByDni.get(dni);
    const planId = planIdByCodigo.get(ic.planCodigo);
    if (!estId || !planId) {
      result.inscripcionesOmitidas++;
      result.errores.push(
        `Inscripción omitida (plan=${ic.planCodigo}, dni encontrado=${Boolean(estId)})`
      );
      continue;
    }
    icStmts.push(
      db
        .prepare(
          `INSERT INTO inscripciones_carrera (
            estudiante_id, plan_id, cohorte, estado, fecha_egreso, legajo_interno
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(estudiante_id, plan_id) DO UPDATE SET
            cohorte = excluded.cohorte,
            estado = excluded.estado,
            fecha_egreso = COALESCE(excluded.fecha_egreso, inscripciones_carrera.fecha_egreso)`
        )
        .bind(
          estId,
          planId,
          ic.cohorte,
          ic.estado,
          ic.fechaEgreso ?? null,
          ic.legajoInterno ?? null
        )
    );
    result.inscripcionesInsertadas++;
  }
  await runInBatches(db, icStmts);

  const icRows = await db
    .prepare('SELECT id, estudiante_id, plan_id FROM inscripciones_carrera')
    .all<{ id: number; estudiante_id: number; plan_id: number }>();
  const icIdByKey = new Map<string, number>();
  for (const r of icRows.results) {
    icIdByKey.set(`${r.estudiante_id}:${r.plan_id}`, r.id);
  }

  // 3. Calificaciones (deduplicadas por estudiante+materia+instancia+condicion+fecha+nota)
  const existingCalRows = await db
    .prepare(
      `SELECT estudiante_id, materia_id, instancia, condicion, fecha, nota
       FROM calificaciones WHERE origen = 'IMPORTACION_EXCEL'`
    )
    .all<{
      estudiante_id: number;
      materia_id: number;
      instancia: string;
      condicion: string;
      fecha: string | null;
      nota: number | null;
    }>();
  const calKeySet = new Set<string>(
    existingCalRows.results.map(
      (r) =>
        `${r.estudiante_id}|${r.materia_id}|${r.instancia}|${r.condicion}|${r.fecha ?? ''}|${r.nota ?? ''}`
    )
  );

  const calStmts: ReturnType<D1Database['prepare']>[] = [];
  for (const c of payload.calificaciones) {
    const dni = String(c.dni ?? '').replace(/\D+/g, '');
    const estId = estIdByDni.get(dni);
    const planId = planIdByCodigo.get(c.planCodigo);
    if (!estId || !planId) {
      result.errores.push(
        `Calificación omitida por estudiante/plan inválido (${c.planCodigo} UC ${c.materiaNumero})`
      );
      continue;
    }
    const icId = icIdByKey.get(`${estId}:${planId}`);
    const matId = matIdByKey.get(`${planId}:${c.materiaNumero}`);
    if (!icId || !matId) {
      result.errores.push(
        `Calificación omitida por inscripción/materia inexistente (${c.planCodigo} UC ${c.materiaNumero})`
      );
      continue;
    }

    const dedupeKey = `${estId}|${matId}|${c.instancia}|${c.condicion}|${c.fecha ?? ''}|${c.nota ?? ''}`;
    if (calKeySet.has(dedupeKey)) {
      result.calificacionesOmitidasDuplicadas++;
      continue;
    }
    calKeySet.add(dedupeKey);

    calStmts.push(
      db
        .prepare(
          `INSERT INTO calificaciones (
            estudiante_id, inscripcion_carrera_id, plan_id, materia_id,
            instancia, condicion, nota, ausente, fecha,
            libro_folio, resolucion_equivalencia, observaciones, origen, cargada_por
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IMPORTACION_EXCEL', ?)`
        )
        .bind(
          estId,
          icId,
          planId,
          matId,
          c.instancia,
          c.condicion,
          c.nota,
          c.ausente ? 1 : 0,
          c.fecha,
          c.libroFolio ?? null,
          c.resolucionEquivalencia ?? null,
          c.observaciones ?? null,
          actorUserId
        )
    );
    result.calificacionesInsertadas++;
  }
  await runInBatches(db, calStmts);

  if (payload.rbacPermisos && payload.rbacPermisos.length > 0) {
    result.rbacPermisosAplicados = await seedRbacPermisos(
      db,
      payload.rbacPermisos,
      actorUserId
    );
  }

  await db
    .prepare(
      `INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle_json, ip_o_origen)
       VALUES (?, 'IMPORTACION_SEED_REAL', 'calificaciones', ?, ?, 'importRealSeedPayload')`
    )
    .bind(
      actorUserId,
      payload.source,
      JSON.stringify({
        estudiantesInsertados: result.estudiantesInsertados,
        estudiantesActualizados: result.estudiantesActualizados,
        inscripcionesInsertadas: result.inscripcionesInsertadas,
        calificacionesInsertadas: result.calificacionesInsertadas,
        calificacionesOmitidasDuplicadas: result.calificacionesOmitidasDuplicadas,
        rbacPermisosAplicados: result.rbacPermisosAplicados,
      })
    )
    .run();

  return result;
}

import type { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { generateRandomState, requireAnyPermission, requireAuth } from './auth';
import { getAuthMode, type AppVars, type Env } from './env';
import { extractYouTubeVideoId } from './docs-calendar-routes';
import {
  ensureGoogleCalendarSyncTable,
  syncUserGoogleCalendar,
  triggerAutoSyncForCatedra,
  type GoogleCalendarSyncRow,
} from './gcal-sync';
import { encryptSecretToken, timingSafeEqualStrings } from './token-crypto';

const GCAL_OAUTH_STATE_COOKIE = 'siga820_gcal_oauth_state';

const DIAS_NOMBRE: Record<number, string> = {
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado',
  7: 'Domingo',
};

const ICS_BYDAY: Record<number, string> = {
  1: 'MO',
  2: 'TU',
  3: 'WE',
  4: 'TH',
  5: 'FR',
  6: 'SA',
  7: 'SU',
};

function parseLegacyHorario(
  horario: string | null | undefined,
  aulaFallback: string | null | undefined,
): Array<{ diaSemana: number; horaInicio: string; horaFin: string; aula: string | null; observacion: string | null }> {
  if (!horario || !horario.trim()) return [];
  const text = horario.trim();
  const dayPatterns: Array<{ dia: number; regex: RegExp }> = [
    { dia: 1, regex: /\blunes\b/i },
    { dia: 2, regex: /\bmartes\b/i },
    { dia: 3, regex: /\bmi[eé]rcoles\b/i },
    { dia: 4, regex: /\bjueves\b/i },
    { dia: 5, regex: /\bviernes\b/i },
    { dia: 6, regex: /\bs[aá]bado\b/i },
    { dia: 7, regex: /\bdomingo\b/i },
  ];
  const days = dayPatterns.filter((d) => d.regex.test(text)).map((d) => d.dia);
  const timeMatch = /(\d{1,2}:\d{2})\s*(?:[-–—]|a)\s*(\d{1,2}:\d{2})/i.exec(text);
  if (days.length === 0 || !timeMatch) return [];
  const pad = (t: string) => {
    const [h, m] = t.split(':');
    return `${h.padStart(2, '0')}:${m}`;
  };
  const extraMatch = /\+\s*(.+)$/.exec(text);
  return days.map((diaSemana) => ({
    diaSemana,
    horaInicio: pad(timeMatch[1]),
    horaFin: pad(timeMatch[2]),
    aula: aulaFallback ?? null,
    observacion: extraMatch ? extraMatch[1].trim() : null,
  }));
}

function escapeIcsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function buildIcsCalendar(params: {
  calName: string;
  alarmaMinutos: number;
  horarios: Array<{
    catedraId: number;
    materiaNombre: string;
    planNombre: string;
    comision: string;
    diaSemana: number;
    horaInicio: string;
    horaFin: string;
    aula: string | null;
    docentes: string | null;
    comentarios: string | null;
  }>;
  eventos: Array<{
    id: number;
    titulo: string;
    tipo: string;
    fechaInicio: string;
    fechaFin: string;
    descripcion: string | null;
  }>;
  mesas: Array<{
    id: number;
    materiaNombre: string;
    llamado: string;
    fecha: string;
    hora: string | null;
    aula: string | null;
  }>;
}): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ISET N 820//SIGA 820 Calendario//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(params.calName)}`,
    'X-WR-TIMEZONE:America/Argentina/Buenos_Aires',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];

  const today = new Date();
  const pushAlarm = (summary: string) => {
    if (params.alarmaMinutos > 0) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `TRIGGER:-PT${params.alarmaMinutos}M`,
        `DESCRIPTION:${escapeIcsText(`Recordatorio: ${summary}`)}`,
        'END:VALARM',
      );
    }
  };

  for (const h of params.horarios) {
    const targetDow = h.diaSemana % 7;
    const next = new Date(today);
    const diff = (targetDow - next.getDay() + 7) % 7;
    next.setDate(next.getDate() + diff);
    const ymd = next.toISOString().slice(0, 10).replace(/-/g, '');
    const startT = `${h.horaInicio.replace(':', '')}00`;
    const endT = `${h.horaFin.replace(':', '')}00`;
    const summary = `${h.materiaNombre} (${h.planNombre} · Com. ${h.comision})`;
    const descParts = [
      h.docentes ? `Docente: ${h.docentes}` : null,
      h.comentarios ? `Comentarios: ${h.comentarios}` : null,
    ].filter(Boolean);

    lines.push(
      'BEGIN:VEVENT',
      `UID:siga820-cat-${h.catedraId}-d${h.diaSemana}-${startT}@isettrelew.edu.ar`,
      `DTSTART:${ymd}T${startT}`,
      `DTEND:${ymd}T${endT}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${ICS_BYDAY[h.diaSemana] ?? 'MO'};COUNT=32`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `LOCATION:${escapeIcsText(h.aula ?? 'ISET N° 820 - Trelew')}`,
      `DESCRIPTION:${escapeIcsText(descParts.join(' | '))}`,
    );
    pushAlarm(summary);
    lines.push('END:VEVENT');
  }

  for (const ev of params.eventos) {
    const start = ev.fechaInicio.replace(/-/g, '');
    const end = ev.fechaFin.replace(/-/g, '');
    const summary = `[${ev.tipo}] ${ev.titulo}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:siga820-ev-${ev.id}@isettrelew.edu.ar`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(ev.descripcion ?? '')}`,
      'END:VEVENT',
    );
  }

  for (const m of params.mesas) {
    const d = m.fecha.replace(/-/g, '');
    const summary = `Final: ${m.materiaNombre} (${m.llamado})`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:siga820-mesa-${m.id}@isettrelew.edu.ar`,
      `DTSTART;VALUE=DATE:${d}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `LOCATION:${escapeIcsText(m.aula ?? 'ISET N° 820 - Trelew')}`,
    );
    pushAlarm(summary);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

async function ensureAdvancedTables(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS catedra_notas (
        catedra_id INTEGER PRIMARY KEY REFERENCES catedras(id) ON DELETE CASCADE,
        comentarios TEXT,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS calendario_feeds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token TEXT NOT NULL UNIQUE,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL CHECK (tipo IN ('ESTUDIANTE', 'MAESTRO')),
        plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
        alarma_minutos INTEGER NOT NULL DEFAULT 30,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE (usuario_id, tipo)
      )`,
    )
    .run();
}

const comentariosSchema = z.object({
  comentarios: z.string().trim().max(2000).nullable(),
});

const feedConfigSchema = z.object({
  tipo: z.enum(['ESTUDIANTE', 'MAESTRO']).default('ESTUDIANTE'),
  planId: z.coerce.number().int().positive().nullable().optional(),
  alarmaMinutos: z.coerce.number().int().min(0).max(10080).optional().default(30),
  regenerarToken: z.boolean().optional().default(false),
});

export function registerCalendarAdvancedRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  /* ================================================================ */
  /* 1. COMENTARIOS SEPARADOS POR CÁTEDRA                             */
  /* ================================================================ */
  app.put(
    '/api/catedras/:catedraId/comentarios',
    requireAnyPermission([
      'catedras:administrar',
      'calendario_academico:gestionar',
      'catedra_docs:gestionar',
    ]),
    async (c) => {
      await ensureAdvancedTables(c.env.DB);
      const user = c.get('user')!;
      const catedraId = Number.parseInt(c.req.param('catedraId'), 10);
      if (user.rol === 'DOCENTE') {
        const assigned = await c.env.DB.prepare(
          `SELECT 1 FROM catedra_docentes cd
           JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
           WHERE cd.catedra_id = ? AND dp.usuario_id = ? LIMIT 1`,
        )
          .bind(catedraId, user.userId)
          .first();
        if (!assigned) {
          return c.json({ error: 'Solo los docentes asignados a esta cátedra pueden editar sus comentarios.' }, 403);
        }
      }
      const body = await c.req.json().catch(() => null);
      const parsed = comentariosSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Comentarios inválidos.' }, 400);
      }

      await c.env.DB.prepare(
        `INSERT INTO catedra_notas (catedra_id, comentarios, updated_at)
         VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
         ON CONFLICT(catedra_id) DO UPDATE SET
           comentarios = excluded.comentarios,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
      )
        .bind(catedraId, parsed.data.comentarios)
        .run();

      await triggerAutoSyncForCatedra(c.env, catedraId);
      return c.json({ ok: true, catedraId, comentarios: parsed.data.comentarios });
    },
  );

  /* ================================================================ */
  /* 2. CALENDARIO MAESTRO DE TODAS LAS CÁTEDRAS POR CAPAS            */
  /* ================================================================ */
  app.get('/api/calendario/maestro', requireAuth(), async (c) => {
    await ensureAdvancedTables(c.env.DB);
    const planIdFilter = c.req.query('planId') ? Number(c.req.query('planId')) : null;

    const catSql = planIdFilter
      ? `SELECT c.id, c.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                c.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio,
                c.ciclo_lectivo, c.cuatrimestre, c.comision, c.horario, c.aula, c.classroom_code,
                cn.comentarios
         FROM catedras c
         JOIN planes_estudio p ON p.id = c.plan_id
         JOIN materias m ON m.id = c.materia_id
         LEFT JOIN catedra_notas cn ON cn.catedra_id = c.id
         WHERE c.activa = 1 AND c.plan_id = ?
         ORDER BY p.nombre_corto ASC, m.anio ASC, m.numero ASC`
      : `SELECT c.id, c.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                c.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio,
                c.ciclo_lectivo, c.cuatrimestre, c.comision, c.horario, c.aula, c.classroom_code,
                cn.comentarios
         FROM catedras c
         JOIN planes_estudio p ON p.id = c.plan_id
         JOIN materias m ON m.id = c.materia_id
         LEFT JOIN catedra_notas cn ON cn.catedra_id = c.id
         WHERE c.activa = 1
         ORDER BY p.nombre_corto ASC, m.anio ASC, m.numero ASC`;

    const catRes = planIdFilter
      ? await c.env.DB.prepare(catSql).bind(planIdFilter).all()
      : await c.env.DB.prepare(catSql).all();

    const bloques: Array<Record<string, unknown>> = [];
    for (const cat of (catRes.results ?? []) as Record<string, unknown>[]) {
      const [horRes, docRes] = await Promise.all([
        c.env.DB.prepare(
          `SELECT id, dia_semana, hora_inicio, hora_fin, aula, observacion
           FROM catedra_horarios WHERE catedra_id = ?
           ORDER BY dia_semana ASC, hora_inicio ASC`,
        )
          .bind(cat.id)
          .all(),
        c.env.DB.prepare(
          `SELECT dp.apellido, dp.nombre, cd.rol_en_catedra
           FROM catedra_docentes cd
           JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
           WHERE cd.catedra_id = ?`,
        )
          .bind(cat.id)
          .all<{ apellido: string; nombre: string; rol_en_catedra: string }>(),
      ]);

      const docentesStr = (docRes.results ?? [])
        .map((d) => `${d.apellido}, ${d.nombre}`)
        .join(' / ');

      const structured = (horRes.results ?? []) as Record<string, unknown>[];
      const list =
        structured.length > 0
          ? structured.map((h) => ({
              diaSemana: Number(h.dia_semana),
              horaInicio: String(h.hora_inicio),
              horaFin: String(h.hora_fin),
              aula: (h.aula as string | null) ?? (cat.aula as string | null) ?? null,
              observacion: (h.observacion as string | null) ?? null,
            }))
          : parseLegacyHorario(cat.horario as string | null, cat.aula as string | null);

      for (const b of list) {
        bloques.push({
          catedraId: cat.id,
          planId: cat.plan_id,
          planCodigo: cat.plan_codigo,
          planNombre: cat.plan_nombre,
          materiaId: cat.materia_id,
          materiaNumero: cat.materia_numero,
          materiaNombre: cat.materia_nombre,
          materiaAnio: cat.materia_anio,
          cicloLectivo: cat.ciclo_lectivo,
          cuatrimestre: cat.cuatrimestre,
          comision: cat.comision,
          diaSemana: b.diaSemana,
          diaNombre: DIAS_NOMBRE[b.diaSemana] ?? '',
          horaInicio: b.horaInicio,
          horaFin: b.horaFin,
          aula: b.aula,
          observacion: b.observacion,
          comentarios: (cat.comentarios as string | null) ?? null,
          docentes: docentesStr || null,
        });
      }
    }

    const [evRes, plRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, titulo, descripcion, tipo, fecha_inicio, fecha_fin, plan_id
         FROM calendario_academico WHERE visible = 1 ORDER BY fecha_inicio ASC`,
      ).all(),
      c.env.DB.prepare(
        `SELECT id, codigo, nombre_corto FROM planes_estudio WHERE vigente = 1 ORDER BY nombre_corto ASC`,
      ).all(),
    ]);

    return c.json({
      bloques,
      eventosAcademicos: (evRes.results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: row.id,
          titulo: row.titulo,
          descripcion: row.descripcion ?? null,
          tipo: row.tipo,
          fechaInicio: row.fecha_inicio,
          fechaFin: row.fecha_fin,
          planId: row.plan_id ?? null,
        };
      }),
      planes: (plRes.results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        return { id: row.id, codigo: row.codigo, nombreCorto: row.nombre_corto };
      }),
    });
  });

  /* ================================================================ */
  /* 3. FICHA COMPLETA DE MATERIA AL TOCAR EN EL CALENDARIO           */
  /* ================================================================ */
  app.get('/api/estudiante/catedra/:catedraId/ficha', requireAuth(), async (c) => {
    await ensureAdvancedTables(c.env.DB);
    const user = c.get('user')!;
    const catedraId = Number.parseInt(c.req.param('catedraId'), 10);

    const cat = await c.env.DB.prepare(
      `SELECT c.id, c.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
              c.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio,
              m.regimen, m.hc_semanales, m.hc_totales,
              c.ciclo_lectivo, c.cuatrimestre, c.comision, c.horario, c.aula, c.classroom_code,
              cn.comentarios
       FROM catedras c
       JOIN planes_estudio p ON p.id = c.plan_id
       JOIN materias m ON m.id = c.materia_id
       LEFT JOIN catedra_notas cn ON cn.catedra_id = c.id
       WHERE c.id = ? LIMIT 1`,
    )
      .bind(catedraId)
      .first<Record<string, unknown>>();

    if (!cat) return c.json({ error: 'Cátedra no encontrada.' }, 404);

    const [horRes, docRes, docsRes, progRes] = await Promise.all([
      c.env.DB.prepare(
        `SELECT dia_semana, hora_inicio, hora_fin, aula, observacion
         FROM catedra_horarios WHERE catedra_id = ?
         ORDER BY dia_semana ASC, hora_inicio ASC`,
      )
        .bind(catedraId)
        .all(),
      c.env.DB.prepare(
        `SELECT dp.id, dp.apellido, dp.nombre, dp.titulo_habilitante, cd.rol_en_catedra,
                dp.email_contacto, dp.telefono, dp.classroom_code, dp.horario_consulta,
                dp.mostrar_email, dp.mostrar_telefono, dp.mostrar_classroom, dp.mostrar_horario
         FROM catedra_docentes cd
         JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
         WHERE cd.catedra_id = ?`,
      )
        .bind(catedraId)
        .all(),
      c.env.DB.prepare(
        `SELECT id, titulo, descripcion, unidad_tema, tipo_recurso, nombre_archivo,
                mime_type, tamano_bytes, storage_mode, url_externa, created_at
         FROM catedra_documentos
         WHERE catedra_id = ? AND visible = 1
         ORDER BY orden ASC, created_at DESC`,
      )
        .bind(catedraId)
        .all(),
      c.env.DB.prepare(
        `SELECT id, ciclo_lectivo, titulo, descripcion, storage_mode, url_externa, nombre_archivo, tamano_bytes
         FROM programas_materia
         WHERE materia_id = ? AND vigente = 1
         ORDER BY ciclo_lectivo DESC LIMIT 1`,
      )
        .bind(cat.materia_id)
        .first<Record<string, unknown>>(),
    ]);

    const canSeeAllContact =
      user.rol === 'ADMIN' || user.rol === 'SECRETARIA' || user.rol === 'AUDITORIA';

    const docentes = ((docRes.results ?? []) as Record<string, unknown>[]).map((d) => ({
      id: d.id,
      nombreCompleto: `${d.apellido}, ${d.nombre}`,
      tituloHabilitante: d.titulo_habilitante ?? null,
      rolEnCatedra: d.rol_en_catedra,
      email: canSeeAllContact || d.mostrar_email === 1 ? (d.email_contacto ?? null) : null,
      telefono: canSeeAllContact || d.mostrar_telefono === 1 ? (d.telefono ?? null) : null,
      classroomCode:
        canSeeAllContact || d.mostrar_classroom === 1
          ? (d.classroom_code ?? cat.classroom_code ?? null)
          : null,
      horarioConsulta:
        canSeeAllContact || d.mostrar_horario === 1 ? (d.horario_consulta ?? null) : null,
    }));

    const structuredHor = (horRes.results ?? []) as Record<string, unknown>[];
    const horarios =
      structuredHor.length > 0
        ? structuredHor.map((h) => ({
            diaSemana: Number(h.dia_semana),
            diaNombre: DIAS_NOMBRE[Number(h.dia_semana)] ?? '',
            horaInicio: h.hora_inicio,
            horaFin: h.hora_fin,
            aula: h.aula ?? cat.aula ?? null,
            observacion: h.observacion ?? null,
          }))
        : parseLegacyHorario(cat.horario as string | null, cat.aula as string | null).map((h) => ({
            ...h,
            diaNombre: DIAS_NOMBRE[h.diaSemana] ?? '',
          }));

    const documentos = ((docsRes.results ?? []) as Record<string, unknown>[]).map((d) => {
      const urlExterna = (d.url_externa as string | null) ?? null;
      return {
        id: d.id,
        titulo: d.titulo,
        descripcion: d.descripcion ?? null,
        unidadTema: d.unidad_tema ?? null,
        tipoRecurso: d.tipo_recurso,
        nombreArchivo: d.nombre_archivo ?? null,
        tamanoBytes: Number(d.tamano_bytes ?? 0),
        storageMode: d.storage_mode,
        urlExterna,
        youtubeId: urlExterna ? extractYouTubeVideoId(urlExterna) : null,
        archivoUrl:
          d.storage_mode === 'URL' ? urlExterna : `/api/catedra-documentos/${d.id}/archivo`,
        createdAt: d.created_at,
      };
    });

    return c.json({
      catedra: {
        id: cat.id,
        planCodigo: cat.plan_codigo,
        planNombre: cat.plan_nombre,
        materiaNumero: cat.materia_numero,
        materiaNombre: cat.materia_nombre,
        materiaAnio: cat.materia_anio,
        regimen: cat.regimen,
        hcSemanales: cat.hc_semanales,
        hcTotales: cat.hc_totales,
        cicloLectivo: cat.ciclo_lectivo,
        cuatrimestre: cat.cuatrimestre,
        comision: cat.comision,
        aula: cat.aula ?? null,
        classroomCode: cat.classroom_code ?? null,
        comentarios: cat.comentarios ?? null,
      },
      horarios,
      docentes,
      documentos,
      programa: progRes
        ? {
            id: progRes.id,
            cicloLectivo: progRes.ciclo_lectivo,
            titulo: progRes.titulo,
            descripcion: progRes.descripcion ?? null,
            storageMode: progRes.storage_mode,
            archivoUrl:
              progRes.storage_mode === 'URL'
                ? progRes.url_externa
                : `/api/programas/${progRes.id}/archivo`,
          }
        : null,
    });
  });

  /* ================================================================ */
  /* 4. SUSCRIPCIÓN AUTO-ACTUALIZABLE (.ics / GOOGLE CALENDAR)        */
  /* ================================================================ */
  app.post('/api/calendario/suscripcion', requireAuth(), async (c) => {
    await ensureAdvancedTables(c.env.DB);
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => ({}));
    const parsed = feedConfigSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Parámetros de suscripción inválidos.' }, 400);
    }

    const { tipo, planId, alarmaMinutos, regenerarToken } = parsed.data;
    const existing = await c.env.DB.prepare(
      `SELECT token FROM calendario_feeds WHERE usuario_id = ? AND tipo = ? LIMIT 1`,
    )
      .bind(user.userId, tipo)
      .first<{ token: string }>();

    const token =
      !existing || regenerarToken
        ? `${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
        : existing.token;

    await c.env.DB.prepare(
      `INSERT INTO calendario_feeds (token, usuario_id, tipo, plan_id, alarma_minutos, updated_at)
       VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
       ON CONFLICT(usuario_id, tipo) DO UPDATE SET
         token = excluded.token,
         plan_id = excluded.plan_id,
         alarma_minutos = excluded.alarma_minutos,
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
    )
      .bind(token, user.userId, tipo, planId ?? null, alarmaMinutos)
      .run();

    const origin = new URL(c.req.url).origin;
    const feedUrl = `${origin}/api/calendario/feed/${token}.ics`;
    const webcalUrl = feedUrl.replace(/^https?:\/\//i, 'webcal://');
    const googleCalendarUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`;

    return c.json({
      ok: true,
      token,
      tipo,
      alarmaMinutos,
      feedUrl,
      webcalUrl,
      googleCalendarUrl,
    });
  });

  // Feed público por token secreto (Google Calendar / Apple Calendar / Outlook lo re-consultan solos!)
  app.get('/api/calendario/feed/:tokenFile', async (c) => {
    await ensureAdvancedTables(c.env.DB);
    const raw = c.req.param('tokenFile');
    const token = raw.replace(/\.ics$/i, '').trim();
    if (!token) return c.text('Token inválido', 400);

    const feed = await c.env.DB.prepare(
      `SELECT token, usuario_id, tipo, plan_id, alarma_minutos
       FROM calendario_feeds WHERE token = ? LIMIT 1`,
    )
      .bind(token)
      .first<{
        token: string;
        usuario_id: number;
        tipo: 'ESTUDIANTE' | 'MAESTRO';
        plan_id: number | null;
        alarma_minutos: number;
      }>();

    if (!feed) return c.text('Suscripción de calendario no encontrada', 404);

    const horarios: Array<{
      catedraId: number;
      materiaNombre: string;
      planNombre: string;
      comision: string;
      diaSemana: number;
      horaInicio: string;
      horaFin: string;
      aula: string | null;
      docentes: string | null;
      comentarios: string | null;
    }> = [];
    const mesas: Array<{
      id: number;
      materiaNombre: string;
      llamado: string;
      fecha: string;
      hora: string | null;
      aula: string | null;
    }> = [];

    if (feed.tipo === 'ESTUDIANTE') {
      const est = await c.env.DB.prepare(`SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`)
        .bind(feed.usuario_id)
        .first<{ id: number }>();

      if (est) {
        const catRes = await c.env.DB.prepare(
          `SELECT ic.catedra_id, c.comision, c.horario, c.aula,
                  p.nombre_corto AS plan_nombre, m.nombre AS materia_nombre, cn.comentarios
           FROM inscripciones_cursada ic
           JOIN catedras c ON c.id = ic.catedra_id
           JOIN planes_estudio p ON p.id = c.plan_id
           JOIN materias m ON m.id = c.materia_id
           LEFT JOIN catedra_notas cn ON cn.catedra_id = c.id
           WHERE ic.estudiante_id = ? AND ic.estado IN ('INSCRIPTO', 'REGULAR')`,
        )
          .bind(est.id)
          .all();

        for (const cat of (catRes.results ?? []) as Record<string, unknown>[]) {
          const horRes = await c.env.DB.prepare(
            `SELECT dia_semana, hora_inicio, hora_fin, aula FROM catedra_horarios WHERE catedra_id = ?`,
          )
            .bind(cat.catedra_id)
            .all();
          const structured = (horRes.results ?? []) as Record<string, unknown>[];
          const list =
            structured.length > 0
              ? structured.map((h) => ({
                  diaSemana: Number(h.dia_semana),
                  horaInicio: String(h.hora_inicio),
                  horaFin: String(h.hora_fin),
                  aula: (h.aula as string | null) ?? (cat.aula as string | null) ?? null,
                }))
              : parseLegacyHorario(cat.horario as string | null, cat.aula as string | null);

          for (const b of list) {
            horarios.push({
              catedraId: Number(cat.catedra_id),
              materiaNombre: String(cat.materia_nombre),
              planNombre: String(cat.plan_nombre),
              comision: String(cat.comision),
              diaSemana: b.diaSemana,
              horaInicio: b.horaInicio,
              horaFin: b.horaFin,
              aula: b.aula,
              docentes: null,
              comentarios: (cat.comentarios as string | null) ?? null,
            });
          }
        }

        const mesasRes = await c.env.DB.prepare(
          `SELECT mf.id, mf.llamado, mf.fecha, mf.hora, mf.aula, m.nombre AS materia_nombre
           FROM inscripciones_final inf
           JOIN mesas_final mf ON mf.id = inf.mesa_final_id
           JOIN materias m ON m.id = mf.materia_id
           WHERE inf.estudiante_id = ? AND inf.estado != 'BAJA'`,
        )
          .bind(est.id)
          .all();
        for (const m of (mesasRes.results ?? []) as Record<string, unknown>[]) {
          mesas.push({
            id: Number(m.id),
            materiaNombre: String(m.materia_nombre),
            llamado: String(m.llamado),
            fecha: String(m.fecha),
            hora: (m.hora as string | null) ?? null,
            aula: (m.aula as string | null) ?? null,
          });
        }
      }
    } else {
      const catSql = feed.plan_id
        ? `SELECT c.id, c.comision, c.horario, c.aula, p.nombre_corto AS plan_nombre,
                  m.nombre AS materia_nombre, cn.comentarios
           FROM catedras c
           JOIN planes_estudio p ON p.id = c.plan_id
           JOIN materias m ON m.id = c.materia_id
           LEFT JOIN catedra_notas cn ON cn.catedra_id = c.id
           WHERE c.activa = 1 AND c.plan_id = ?`
        : `SELECT c.id, c.comision, c.horario, c.aula, p.nombre_corto AS plan_nombre,
                  m.nombre AS materia_nombre, cn.comentarios
           FROM catedras c
           JOIN planes_estudio p ON p.id = c.plan_id
           JOIN materias m ON m.id = c.materia_id
           LEFT JOIN catedra_notas cn ON cn.catedra_id = c.id
           WHERE c.activa = 1`;

      const catRes = feed.plan_id
        ? await c.env.DB.prepare(catSql).bind(feed.plan_id).all()
        : await c.env.DB.prepare(catSql).all();

      for (const cat of (catRes.results ?? []) as Record<string, unknown>[]) {
        const horRes = await c.env.DB.prepare(
          `SELECT dia_semana, hora_inicio, hora_fin, aula FROM catedra_horarios WHERE catedra_id = ?`,
        )
          .bind(cat.id)
          .all();
        const structured = (horRes.results ?? []) as Record<string, unknown>[];
        const list =
          structured.length > 0
            ? structured.map((h) => ({
                diaSemana: Number(h.dia_semana),
                horaInicio: String(h.hora_inicio),
                horaFin: String(h.hora_fin),
                aula: (h.aula as string | null) ?? (cat.aula as string | null) ?? null,
              }))
            : parseLegacyHorario(cat.horario as string | null, cat.aula as string | null);

        for (const b of list) {
          horarios.push({
            catedraId: Number(cat.id),
            materiaNombre: String(cat.materia_nombre),
            planNombre: String(cat.plan_nombre),
            comision: String(cat.comision),
            diaSemana: b.diaSemana,
            horaInicio: b.horaInicio,
            horaFin: b.horaFin,
            aula: b.aula,
            docentes: null,
            comentarios: (cat.comentarios as string | null) ?? null,
          });
        }
      }
    }

    const evRes = await c.env.DB.prepare(
      `SELECT id, titulo, tipo, fecha_inicio, fecha_fin, descripcion
       FROM calendario_academico WHERE visible = 1 ORDER BY fecha_inicio ASC`,
    ).all();

    const ics = buildIcsCalendar({
      calName:
        feed.tipo === 'MAESTRO'
          ? 'SIGA 820 — Calendario Maestro de Cátedras'
          : 'SIGA 820 — Mis Clases y Exámenes',
      alarmaMinutos: feed.alarma_minutos,
      horarios,
      eventos: ((evRes.results ?? []) as Record<string, unknown>[]).map((e) => ({
        id: Number(e.id),
        titulo: String(e.titulo),
        tipo: String(e.tipo),
        fechaInicio: String(e.fecha_inicio),
        fechaFin: String(e.fecha_fin),
        descripcion: (e.descripcion as string | null) ?? null,
      })),
      mesas,
    });

    return new Response(ics, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="siga820-${feed.tipo.toLowerCase()}.ics"`,
        'Cache-Control': 'public, max-age=300',
      },
    });
  });

  /* ================================================================ */
  /* 5. INTEGRACIÓN DIRECTA CON GOOGLE CALENDAR DEL USUARIO           */
  /* ================================================================ */
  app.get('/api/calendario/google/status', requireAuth(), async (c) => {
    await ensureGoogleCalendarSyncTable(c.env.DB);
    const user = c.get('user')!;
    const row = await c.env.DB.prepare(
      `SELECT google_email, calendar_id, calendar_name, alarma_minutos, mode,
              last_synced_at, last_sync_count, last_error
       FROM google_calendar_sync WHERE usuario_id = ? LIMIT 1`,
    )
      .bind(user.userId)
      .first<GoogleCalendarSyncRow>();

    const configuredOAuth = Boolean(
      c.env.GOOGLE_CLIENT_ID?.trim() && c.env.GOOGLE_CLIENT_SECRET?.trim(),
    );

    return c.json({
      connected: Boolean(row),
      configuredOAuth,
      authMode: getAuthMode(c.env),
      googleEmail: row?.google_email ?? null,
      calendarId: row?.calendar_id ?? null,
      calendarName: row?.calendar_name ?? 'SIGA 820 — ISET N° 820',
      alarmaMinutos: row?.alarma_minutos ?? 30,
      mode: row?.mode ?? null,
      lastSyncedAt: row?.last_synced_at ?? null,
      lastSyncCount: row?.last_sync_count ?? 0,
      lastError: row?.last_error ?? null,
    });
  });

  app.get('/api/calendario/google/start', requireAuth(), (c) => {
    const user = c.get('user')!;
    const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return c.redirect('/#/estudiante/calendario/semanal', 302);
    }

    const state = generateRandomState();
    const origin = new URL(c.req.url).origin;
    setCookie(c, GCAL_OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: origin.startsWith('https://'),
      path: '/',
      maxAge: 600,
    });

    const redirectUri = `${origin}/api/calendario/google/callback`;
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile https://www.googleapis.com/auth/calendar.app.created',
      state,
      access_type: 'offline',
      prompt: 'select_account consent',
      login_hint: user.email,
      include_granted_scopes: 'true',
    });

    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
  });

  app.get('/api/calendario/google/callback', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const code = c.req.query('code');
    const state = c.req.query('state');
    const stored = getCookie(c, GCAL_OAUTH_STATE_COOKIE);
    deleteCookie(c, GCAL_OAUTH_STATE_COOKIE, { path: '/' });

    if (!code || !state || !stored || !timingSafeEqualStrings(state, stored)) {
      return c.redirect('/#/estudiante/calendario/semanal', 302);
    }

    const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return c.redirect('/#/estudiante/calendario/semanal', 302);
    }

    const origin = new URL(c.req.url).origin;
    const redirectUri = `${origin}/api/calendario/google/callback`;

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }).toString(),
      });
      if (!tokenRes.ok) throw new Error(`OAuth token error ${tokenRes.status}`);
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
      };
      if (!tokenData.access_token) throw new Error('Sin access_token');

      const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = (await infoRes.json().catch(() => ({}))) as { email?: string };
      const googleEmail = profile.email ?? user.email;

      await ensureGoogleCalendarSyncTable(c.env.DB);
      const prev = await c.env.DB.prepare(
        `SELECT refresh_token, calendar_id, alarma_minutos FROM google_calendar_sync WHERE usuario_id = ? LIMIT 1`,
      )
        .bind(user.userId)
        .first<{ refresh_token: string | null; calendar_id: string | null; alarma_minutos: number }>();

      const encryptedRefresh = tokenData.refresh_token
        ? await encryptSecretToken(tokenData.refresh_token, c.env)
        : null;

      await c.env.DB.prepare(
        `INSERT INTO google_calendar_sync (
           usuario_id, google_email, refresh_token, calendar_id, alarma_minutos, mode, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'google', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
         ON CONFLICT(usuario_id) DO UPDATE SET
           google_email = excluded.google_email,
           refresh_token = COALESCE(excluded.refresh_token, google_calendar_sync.refresh_token),
           mode = 'google',
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
      )
        .bind(
          user.userId,
          googleEmail,
          encryptedRefresh ?? prev?.refresh_token ?? null,
          prev?.calendar_id ?? null,
          prev?.alarma_minutos ?? 30,
        )
        .run();

      await syncUserGoogleCalendar(c.env, user.userId, tokenData.access_token);
      return c.redirect('/#/estudiante/calendario/semanal', 302);
    } catch {
      return c.redirect('/#/estudiante/calendario/semanal', 302);
    }
  });

  app.post('/api/calendario/google/demo-connect', requireAuth(), async (c) => {
    if (getAuthMode(c.env) !== 'demo') {
      return c.json({ error: 'Solo disponible en modo demo.' }, 403);
    }
    const user = c.get('user')!;
    const body = (await c.req.json().catch(() => ({}))) as { alarmaMinutos?: number };
    const alarmaMin = Number.isFinite(Number(body?.alarmaMinutos)) ? Number(body.alarmaMinutos) : 30;

    await ensureGoogleCalendarSyncTable(c.env.DB);
    await c.env.DB.prepare(
      `INSERT INTO google_calendar_sync (
         usuario_id, google_email, calendar_id, alarma_minutos, mode, updated_at
       ) VALUES (?, ?, 'demo-gcal-siga820', ?, 'demo', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
       ON CONFLICT(usuario_id) DO UPDATE SET
         google_email = excluded.google_email,
         alarma_minutos = excluded.alarma_minutos,
         mode = 'demo',
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
    )
      .bind(user.userId, user.email, alarmaMin)
      .run();

    const syncRes = await syncUserGoogleCalendar(c.env, user.userId);
    return c.json(syncRes);
  });

  app.post('/api/calendario/google/sync', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const body = (await c.req.json().catch(() => ({}))) as { alarmaMinutos?: number };
    if (body?.alarmaMinutos !== undefined) {
      await ensureGoogleCalendarSyncTable(c.env.DB);
      await c.env.DB.prepare(
        `UPDATE google_calendar_sync SET alarma_minutos = ? WHERE usuario_id = ?`,
      )
        .bind(Math.max(0, Math.min(10080, Number(body.alarmaMinutos) || 0)), user.userId)
        .run();
    }
    const res = await syncUserGoogleCalendar(c.env, user.userId);
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post('/api/calendario/google/disconnect', requireAuth(), async (c) => {
    await ensureGoogleCalendarSyncTable(c.env.DB);
    const user = c.get('user')!;
    await c.env.DB.prepare(`DELETE FROM google_calendar_sync WHERE usuario_id = ?`)
      .bind(user.userId)
      .run();
    return c.json({ ok: true });
  });
}

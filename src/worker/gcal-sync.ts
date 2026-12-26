/**
 * Integración directa con Google Calendar API v3 (100% Web Standards `fetch()`).
 * Crea un calendario secundario propio ("SIGA 820 — ISET N° 820") dentro de la
 * cuenta Google Workspace del usuario y sincroniza automáticamente clases,
 * mesas de final, eventos académicos y alarmas nativas cada vez que hay cambios.
 */

import type { Env } from './env';
import { refreshGoogleAccessToken } from './gdrive-client';
import { decryptSecretToken } from './token-crypto';

const CALENDAR_TIMEZONE = 'America/Argentina/Buenos_Aires';
const DEFAULT_CALENDAR_NAME = 'SIGA 820 — ISET N° 820';

const BYDAY_MAP: Record<number, string> = {
  1: 'MO',
  2: 'TU',
  3: 'WE',
  4: 'TH',
  5: 'FR',
  6: 'SA',
  7: 'SU',
};

export interface GoogleCalendarSyncRow {
  usuario_id: number;
  google_email: string | null;
  refresh_token: string | null;
  calendar_id: string | null;
  calendar_name: string;
  alarma_minutos: number;
  mode: 'google' | 'demo';
  last_synced_at: string | null;
  last_sync_count: number;
  last_error: string | null;
}

export async function ensureGoogleCalendarSyncTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS google_calendar_sync (
        usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
        google_email TEXT,
        refresh_token TEXT,
        calendar_id TEXT,
        calendar_name TEXT NOT NULL DEFAULT 'SIGA 820 — ISET N° 820',
        alarma_minutos INTEGER NOT NULL DEFAULT 30,
        mode TEXT NOT NULL DEFAULT 'google' CHECK (mode IN ('google', 'demo')),
        last_synced_at TEXT,
        last_sync_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
}

interface DesiredGCalEvent {
  sigaKey: string;
  summary: string;
  location?: string;
  description?: string;
  start: { dateTime: string; timeZone: string } | { date: string };
  end: { dateTime: string; timeZone: string } | { date: string };
  recurrence?: string[];
  alarmaMinutos: number;
}

function nextIsoDateForDow(diaSemana: number): string {
  const today = new Date();
  const targetDow = diaSemana % 7;
  const diff = (targetDow - today.getDay() + 7) % 7;
  today.setDate(today.getDate() + diff);
  return today.toISOString().slice(0, 10);
}

function addOneDayIso(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function collectDesiredEventsForUser(
  db: D1Database,
  userId: number,
  alarmaMinutos: number,
): Promise<DesiredGCalEvent[]> {
  const desired: DesiredGCalEvent[] = [];

  const est = await db
    .prepare(`SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`)
    .bind(userId)
    .first<{ id: number }>();

  const planIds = new Set<number>();

  if (est) {
    const pRes = await db
      .prepare(`SELECT plan_id FROM inscripciones_carrera WHERE estudiante_id = ?`)
      .bind(est.id)
      .all<{ plan_id: number }>();
    for (const r of pRes.results ?? []) planIds.add(r.plan_id);

    const catRes = await db
      .prepare(
        `SELECT ic.catedra_id, c.comision, c.aula,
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
      const horRes = await db
        .prepare(
          `SELECT dia_semana, hora_inicio, hora_fin, aula FROM catedra_horarios WHERE catedra_id = ?`,
        )
        .bind(cat.catedra_id)
        .all();

      for (const h of (horRes.results ?? []) as Record<string, unknown>[]) {
        const dia = Number(h.dia_semana);
        const ymd = nextIsoDateForDow(dia);
        const startT = `${String(h.hora_inicio)}:00`;
        const endT = `${String(h.hora_fin)}:00`;
        const summary = `${cat.materia_nombre} (Com. ${cat.comision})`;
        const desc = [
          `Carrera: ${cat.plan_nombre}`,
          cat.comentarios ? `Comentarios: ${cat.comentarios}` : null,
          'Sincronizado automáticamente por SIGA 820 (ISET N° 820).',
        ]
          .filter(Boolean)
          .join('\n');

        desired.push({
          sigaKey: `cat-${cat.catedra_id}-d${dia}-${String(h.hora_inicio)}`,
          summary,
          location: String(h.aula ?? cat.aula ?? 'ISET N° 820 - Trelew'),
          description: desc,
          start: { dateTime: `${ymd}T${startT}`, timeZone: CALENDAR_TIMEZONE },
          end: { dateTime: `${ymd}T${endT}`, timeZone: CALENDAR_TIMEZONE },
          recurrence: [`RRULE:FREQ=WEEKLY;BYDAY=${BYDAY_MAP[dia] ?? 'MO'};COUNT=32`],
          alarmaMinutos,
        });
      }
    }

    const mesasRes = await db
      .prepare(
        `SELECT mf.id, mf.llamado, mf.fecha, mf.aula, m.nombre AS materia_nombre
         FROM inscripciones_final inf
         JOIN mesas_final mf ON mf.id = inf.mesa_final_id
         JOIN materias m ON m.id = mf.materia_id
         WHERE inf.estudiante_id = ? AND inf.estado != 'BAJA'`,
      )
      .bind(est.id)
      .all();

    for (const m of (mesasRes.results ?? []) as Record<string, unknown>[]) {
      const f = String(m.fecha);
      desired.push({
        sigaKey: `mesa-${m.id}`,
        summary: `Final: ${m.materia_nombre} (${m.llamado})`,
        location: String(m.aula ?? 'ISET N° 820 - Trelew'),
        description: 'Mesa de examen final — SIGA 820.',
        start: { date: f },
        end: { date: addOneDayIso(f) },
        alarmaMinutos: Math.max(alarmaMinutos, 60),
      });
    }
  }

  // Eventos del calendario académico
  const evRes = await db
    .prepare(
      `SELECT id, titulo, tipo, fecha_inicio, fecha_fin, descripcion, plan_id
       FROM calendario_academico WHERE visible = 1`,
    )
    .all();

  for (const ev of (evRes.results ?? []) as Record<string, unknown>[]) {
    const pid = ev.plan_id as number | null;
    if (pid !== null && planIds.size > 0 && !planIds.has(pid)) continue;
    const fStart = String(ev.fecha_inicio);
    const fEnd = addOneDayIso(String(ev.fecha_fin || fStart));
    desired.push({
      sigaKey: `ev-${ev.id}`,
      summary: `[${ev.tipo}] ${ev.titulo}`,
      description: String(ev.descripcion ?? 'Calendario Académico ISET N° 820'),
      start: { date: fStart },
      end: { date: fEnd },
      alarmaMinutos: 0,
    });
  }

  return desired;
}

async function ensureSecondaryCalendar(
  accessToken: string,
  existingCalendarId: string | null,
): Promise<string> {
  if (existingCalendarId) {
    const check = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(existingCalendarId)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (check.ok) return existingCalendarId;
  }

  const createRes = await fetch('https://www.googleapis.com/calendar/v3/calendars', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary: DEFAULT_CALENDAR_NAME,
      description:
        'Horarios de cursada, exámenes finales y calendario académico actualizados automáticamente por SIGA 820.',
      timeZone: CALENDAR_TIMEZONE,
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`No se pudo crear el calendario en Google (${createRes.status}): ${errText.slice(0, 160)}`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function syncUserGoogleCalendar(
  env: Env,
  userId: number,
  explicitAccessToken?: string,
): Promise<{ ok: boolean; syncedCount: number; calendarId: string | null; error?: string }> {
  await ensureGoogleCalendarSyncTable(env.DB);
  const row = await env.DB.prepare(
    `SELECT * FROM google_calendar_sync WHERE usuario_id = ? LIMIT 1`,
  )
    .bind(userId)
    .first<GoogleCalendarSyncRow>();

  if (!row) {
    return { ok: false, syncedCount: 0, calendarId: null, error: 'Google Calendar no conectado.' };
  }

  const desired = await collectDesiredEventsForUser(env.DB, userId, row.alarma_minutos);

  // En modo demo (sin OAuth real), registramos la sincronización simulada con el conteo real de eventos
  if (row.mode === 'demo') {
    await env.DB.prepare(
      `UPDATE google_calendar_sync
       SET last_synced_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
           last_sync_count = ?,
           last_error = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE usuario_id = ?`,
    )
      .bind(desired.length, userId)
      .run();
    return { ok: true, syncedCount: desired.length, calendarId: row.calendar_id };
  }

  try {
    let accessToken = explicitAccessToken;
    if (!accessToken) {
      const plainRefresh = await decryptSecretToken(row.refresh_token, env);
      if (!plainRefresh || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
        throw new Error('Falta refresh_token o credenciales OAuth de Google.');
      }
      accessToken = await refreshGoogleAccessToken({
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        refreshToken: plainRefresh,
      });
    }

    const calendarId = await ensureSecondaryCalendar(accessToken, row.calendar_id);
    const calPath = encodeURIComponent(calendarId);

    // Listar eventos administrados por SIGA 820 existentes en ese calendario
    const listRes = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${calPath}/events?privateExtendedProperty=siga820Managed%3Dtrue&maxResults=250`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const existingByKey = new Map<string, string>();
    if (listRes.ok) {
      const listJson = (await listRes.json()) as {
        items?: Array<{ id: string; extendedProperties?: { private?: Record<string, string> } }>;
      };
      for (const item of listJson.items ?? []) {
        const k = item.extendedProperties?.private?.siga820Key;
        if (k) existingByKey.set(k, item.id);
      }
    }

    const desiredKeys = new Set<string>();
    for (const ev of desired) {
      desiredKeys.add(ev.sigaKey);
      const body = {
        summary: ev.summary,
        location: ev.location,
        description: ev.description,
        start: ev.start,
        end: ev.end,
        recurrence: ev.recurrence,
        reminders: {
          useDefault: false,
          overrides:
            ev.alarmaMinutos > 0 ? [{ method: 'popup', minutes: ev.alarmaMinutos }] : [],
        },
        extendedProperties: {
          private: {
            siga820Managed: 'true',
            siga820Key: ev.sigaKey,
          },
        },
      };

      const existingId = existingByKey.get(ev.sigaKey);
      if (existingId) {
        await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/${calPath}/events/${encodeURIComponent(existingId)}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          },
        );
      } else {
        await fetch(`https://www.googleapis.com/calendar/v3/calendars/${calPath}/events`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
      }
    }

    // Eliminar eventos que ya no aplican (ej. baja de cursada o cambio de día)
    for (const [k, eventId] of existingByKey.entries()) {
      if (!desiredKeys.has(k)) {
        await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/${calPath}/events/${encodeURIComponent(eventId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${accessToken}` },
          },
        );
      }
    }

    await env.DB.prepare(
      `UPDATE google_calendar_sync
       SET calendar_id = ?,
           last_synced_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
           last_sync_count = ?,
           last_error = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE usuario_id = ?`,
    )
      .bind(calendarId, desired.length, userId)
      .run();

    return { ok: true, syncedCount: desired.length, calendarId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error sincronizando Google Calendar';
    await env.DB.prepare(
      `UPDATE google_calendar_sync SET last_error = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE usuario_id = ?`,
    )
      .bind(msg.slice(0, 300), userId)
      .run();
    return { ok: false, syncedCount: 0, calendarId: row.calendar_id, error: msg };
  }
}

/**
 * Dispara re-sincronización automática para todos los estudiantes conectados
 * a una cátedra cuando cambia su horario o comentarios.
 */
export async function triggerAutoSyncForCatedra(env: Env, catedraId: number): Promise<void> {
  try {
    await ensureGoogleCalendarSyncTable(env.DB);
    const res = await env.DB.prepare(
      `SELECT DISTINCT g.usuario_id
       FROM google_calendar_sync g
       JOIN estudiantes e ON e.usuario_id = g.usuario_id
       JOIN inscripciones_cursada ic ON ic.estudiante_id = e.id
       WHERE ic.catedra_id = ? AND ic.estado IN ('INSCRIPTO', 'REGULAR')`,
    )
      .bind(catedraId)
      .all<{ usuario_id: number }>();

    for (const r of res.results ?? []) {
      await syncUserGoogleCalendar(env, r.usuario_id);
    }
  } catch {
    // Nunca interrumpir la petición principal si Google API falla temporalmente
  }
}

/**
 * Dispara re-sincronización automática para todos los usuarios conectados
 * cuando cambia el Calendario Académico institucional.
 */
export async function triggerAutoSyncForAllConnected(env: Env): Promise<void> {
  try {
    await ensureGoogleCalendarSyncTable(env.DB);
    const res = await env.DB.prepare(`SELECT usuario_id FROM google_calendar_sync`).all<{
      usuario_id: number;
    }>();
    for (const r of res.results ?? []) {
      await syncUserGoogleCalendar(env, r.usuario_id);
    }
  } catch {
    // ignore
  }
}

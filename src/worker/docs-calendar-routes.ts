import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  getEffectivePermissionsForUser,
  requireAnyPermission,
  requireAuth,
  requirePermission,
} from './auth';
import type { AppVars, Env } from './env';
import {
  buildSecureFileHeaders,
  SECURITY_LIMITS,
  validateUploadedBinary,
} from './file-security';
import { triggerAutoSyncForAllConnected, triggerAutoSyncForCatedra } from './gcal-sync';

type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

const DIAS_SEMANA_NOMBRE: Record<number, string> = {
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado',
  7: 'Domingo',
};

/* ------------------------------------------------------------------ */
/* Helpers puros (100% Web Standards)                                 */
/* ------------------------------------------------------------------ */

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

function sanitizeFileName(name: string, fallback = 'archivo.bin'): string {
  const base = name.replace(/[/\\:*?"<>|\r\n]+/g, '_').trim();
  return base.length > 0 ? base.slice(0, 160) : fallback;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(url: string): string | null {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return id && /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') {
        const v = u.searchParams.get('v');
        return v && /^[a-zA-Z0-9_-]{6,20}$/.test(v) ? v : null;
      }
      const m = /^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{6,20})/.exec(u.pathname);
      if (m) return m[1];
    }
    return null;
  } catch {
    return null;
  }
}

function inferMimeFromFileName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.ogv') || lower.endsWith('.ogg')) return 'video/ogg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function inferTipoRecursoFromFile(mimeType: string, fileName: string): 'PDF' | 'VIDEO' | 'ARCHIVO' {
  const m = mimeType.toLowerCase();
  const n = fileName.toLowerCase();
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'PDF';
  if (m.startsWith('video/') || /\.(mp4|webm|mov|ogv|mkv)$/i.test(n)) return 'VIDEO';
  return 'ARCHIVO';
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

/**
 * Parsea textos legados de `catedras.horario` como:
 * - "Lunes 18:30–21:30"
 * - "Martes y Jueves 17:30–19:30"
 * - "Jueves 18:30–20:30 + Práctica de Campo"
 * cuando aún no existen filas estructuradas en `catedra_horarios`.
 */
function parseLegacyHorarioText(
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

  const padTime = (t: string) => {
    const [h, m] = t.split(':');
    return `${h.padStart(2, '0')}:${m}`;
  };
  const horaInicio = padTime(timeMatch[1]);
  const horaFin = padTime(timeMatch[2]);
  const extraMatch = /\+\s*(.+)$/.exec(text);
  const observacion = extraMatch ? extraMatch[1].trim() : null;

  return days.map((diaSemana) => ({
    diaSemana,
    horaInicio,
    horaFin,
    aula: aulaFallback ?? null,
    observacion,
  }));
}

function formatHorariosSummary(
  bloques: Array<{ diaSemana: number; horaInicio: string; horaFin: string }>,
): string {
  if (bloques.length === 0) return '';
  return bloques
    .slice()
    .sort((a, b) => a.diaSemana - b.diaSemana || a.horaInicio.localeCompare(b.horaInicio))
    .map((b) => `${DIAS_SEMANA_NOMBRE[b.diaSemana] ?? `Día ${b.diaSemana}`} ${b.horaInicio}–${b.horaFin}`)
    .join(' · ');
}

interface ParsedUpload {
  fields: Record<string, string>;
  fileBytes: Uint8Array | null;
  fileName: string | null;
  mimeType: string | null;
}

async function parseMultipartOrJson(c: AppContext): Promise<ParsedUpload> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  if (contentType.includes('multipart/form-data')) {
    const fd = await c.req.formData();
    const fields: Record<string, string> = {};
    let fileBytes: Uint8Array | null = null;
    let fileName: string | null = null;
    let mimeType: string | null = null;

    for (const [key, val] of fd.entries()) {
      if (typeof val === 'string') {
        fields[key] = val;
      } else if (val && typeof val === 'object' && 'arrayBuffer' in val) {
        const f = val as File;
        if (f.size > 0) {
          const buf = await f.arrayBuffer();
          fileBytes = new Uint8Array(buf);
          fileName = sanitizeFileName(f.name || 'archivo');
          mimeType = f.type || inferMimeFromFileName(fileName);
        }
      }
    }
    return { fields, fileBytes, fileName, mimeType };
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(body ?? {})) {
    if (v === null || v === undefined) continue;
    if (k === 'archivoBase64' || k === 'pdfBase64') continue;
    fields[k] = typeof v === 'string' ? v : String(v);
  }

  const rawB64 =
    typeof body?.archivoBase64 === 'string'
      ? body.archivoBase64
      : typeof body?.pdfBase64 === 'string'
        ? body.pdfBase64
        : null;

  let fileBytes: Uint8Array | null = null;
  let fileName: string | null =
    typeof body?.nombreArchivo === 'string' && body.nombreArchivo.trim()
      ? sanitizeFileName(body.nombreArchivo)
      : null;
  let mimeType: string | null =
    typeof body?.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : null;

  if (rawB64) {
    fileBytes = base64ToUint8Array(rawB64);
    if (fileBytes) {
      fileName = fileName ?? 'documento.pdf';
      mimeType = mimeType ?? inferMimeFromFileName(fileName);
    }
  }

  return { fields, fileBytes, fileName, mimeType };
}

interface StoredBinaryResult {
  ok: true;
  storageMode: 'D1' | 'R2';
  archivoBase64: string | null;
  r2Key: string | null;
  nombreArchivo: string;
  mimeType: string;
  tamanoBytes: number;
}

async function storeBinaryResource(
  env: Env,
  subFolder: string,
  fileBytes: Uint8Array,
  fileName: string,
  mimeType: string,
  options?: { pdfOnly?: boolean },
): Promise<StoredBinaryResult | { ok: false; status: 400 | 413 | 415; error: string }> {
  const validated = validateUploadedBinary(fileBytes, fileName, mimeType, options);
  if (!validated.ok) {
    env.SYSTEM_OPS?.writeSystemLog('warn', 'FILE_UPLOAD_REJECTED', {
      subFolder,
      fileName,
      declaredMime: mimeType,
      sizeBytes: fileBytes.byteLength,
      reason: validated.error,
    });
    return validated;
  }

  const rootDir = validated.kind === 'PDF' ? 'pdfs' : 'imagenes';

  if (env.DOCS_BUCKET) {
    const r2Key = `${rootDir}/${subFolder}/${Date.now()}-${crypto.randomUUID()}-${validated.safeFileName}`;
    await env.DOCS_BUCKET.put(r2Key, fileBytes, {
      httpMetadata: { contentType: validated.mimeType },
    });
    env.SYSTEM_OPS?.writeSystemLog('info', 'FILE_UPLOAD_STORED', {
      storageMode: 'R2',
      r2Key,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
    });
    return {
      ok: true,
      storageMode: 'R2',
      archivoBase64: null,
      r2Key,
      nombreArchivo: validated.safeFileName,
      mimeType: validated.mimeType,
      tamanoBytes: validated.sizeBytes,
    };
  }

  return {
    ok: true,
    storageMode: 'D1',
    archivoBase64: uint8ArrayToBase64(fileBytes),
    r2Key: null,
    nombreArchivo: validated.safeFileName,
    mimeType: validated.mimeType,
    tamanoBytes: validated.sizeBytes,
  };
}

async function deleteStoredBinary(env: Env, storageMode: string, r2Key: string | null): Promise<void> {
  if (storageMode === 'R2' && r2Key && env.DOCS_BUCKET) {
    try {
      await env.DOCS_BUCKET.delete(r2Key);
    } catch {
      // ignore storage cleanup errors
    }
  }
}

async function serveStoredBinary(
  c: AppContext,
  row: {
    storage_mode: string;
    archivo_base64: string | null;
    r2_key: string | null;
    url_externa: string | null;
    nombre_archivo: string | null;
    mime_type: string | null;
  },
): Promise<Response> {
  if (row.storage_mode === 'URL' && row.url_externa) {
    return c.redirect(row.url_externa, 302);
  }

  let bytes: Uint8Array | null = null;
  if (row.storage_mode === 'R2' && row.r2_key && c.env.DOCS_BUCKET) {
    const obj = await c.env.DOCS_BUCKET.get(row.r2_key);
    if (obj) {
      bytes = new Uint8Array(await obj.arrayBuffer());
    }
  } else if (row.archivo_base64) {
    bytes = base64ToUint8Array(row.archivo_base64);
  }

  if (!bytes) {
    return c.json({ error: 'El archivo binario no está disponible en el almacenamiento.' }, 404);
  }

  const mimeType = row.mime_type || 'application/octet-stream';
  const fileName = sanitizeFileName(row.nombre_archivo || 'documento');
  const forceDownload = c.req.query('download') === '1';
  const totalSize = bytes.byteLength;

  return new Response(bytes.slice().buffer, {
    status: 200,
    headers: buildSecureFileHeaders({
      mimeType,
      fileName,
      contentLength: totalSize,
      forceDownload,
    }),
  });
}

async function isDocenteAssignedToCatedra(
  db: D1Database,
  userId: number,
  catedraId: number,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT cd.id
       FROM catedra_docentes cd
       JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
       WHERE dp.usuario_id = ? AND cd.catedra_id = ?
       LIMIT 1`,
    )
    .bind(userId, catedraId)
    .first<{ id: number }>();
  return row !== null;
}

async function isEstudianteEnrolledInCatedra(
  db: D1Database,
  userId: number,
  catedraId: number,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT ic.id
       FROM inscripciones_cursada ic
       JOIN estudiantes e ON e.id = ic.estudiante_id
       WHERE e.usuario_id = ? AND ic.catedra_id = ? AND ic.estado != 'BAJA'
       LIMIT 1`,
    )
    .bind(userId, catedraId)
    .first<{ id: number }>();
  return row !== null;
}

const calendarioEventSchema = z.object({
  titulo: z.string().trim().min(2).max(180),
  descripcion: z.string().trim().max(1000).nullable().optional(),
  tipo: z
    .enum(['FERIADO', 'INICIO_FIN', 'EXAMEN', 'INSCRIPCION', 'INSTITUCIONAL', 'ACADEMICO', 'RECESO'])
    .optional()
    .default('ACADEMICO'),
  fechaInicio: z.string().trim().min(10).max(20),
  fechaFin: z.string().trim().min(10).max(20).optional(),
  horaInicio: z.string().trim().max(10).nullable().optional(),
  horaFin: z.string().trim().max(10).nullable().optional(),
  todoElDia: z.boolean().optional().default(true),
  planId: z.coerce.number().int().positive().nullable().optional(),
  visible: z.boolean().optional().default(true),
});

const catedraHorariosSchema = z.object({
  bloques: z
    .array(
      z.object({
        diaSemana: z.coerce.number().int().min(1).max(7),
        horaInicio: z.string().regex(/^\d{2}:\d{2}$/, 'Formato HH:MM requerido'),
        horaFin: z.string().regex(/^\d{2}:\d{2}$/, 'Formato HH:MM requerido'),
        aula: z.string().trim().max(80).nullable().optional(),
        observacion: z.string().trim().max(200).nullable().optional(),
      }),
    )
    .max(20),
});

/* ------------------------------------------------------------------ */
/* Registro de rutas                                                  */
/* ------------------------------------------------------------------ */

export function registerDocsCalendarRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  /* ================================================================ */
  /* 1. PROGRAMAS DE MATERIAS (ABM con permiso programas:gestionar)   */
  /* ================================================================ */
  app.get('/api/programas', requireAuth(), async (c) => {
    const planIdQ = c.req.query('planId');
    const planCodigoQ = c.req.query('planCodigo')?.trim();
    const materiaIdQ = c.req.query('materiaId');
    const cicloQ = c.req.query('cicloLectivo');
    const soloVigentes = c.req.query('vigente') === '1';

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (planIdQ) {
      conditions.push('pm.plan_id = ?');
      params.push(Number(planIdQ));
    }
    if (planCodigoQ) {
      conditions.push('p.codigo = ?');
      params.push(planCodigoQ);
    }
    if (materiaIdQ) {
      conditions.push('pm.materia_id = ?');
      params.push(Number(materiaIdQ));
    }
    if (cicloQ) {
      conditions.push('pm.ciclo_lectivo = ?');
      params.push(Number(cicloQ));
    }
    if (soloVigentes) {
      conditions.push('pm.vigente = 1');
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const { results } = await c.env.DB.prepare(
      `SELECT pm.id, pm.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
              pm.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio,
              pm.ciclo_lectivo, pm.titulo, pm.descripcion, pm.vigente,
              pm.tipo_recurso, pm.nombre_archivo, pm.mime_type, pm.tamano_bytes,
              pm.storage_mode, pm.url_externa, pm.subido_por, u.nombre AS subido_por_nombre,
              pm.created_at, pm.updated_at
       FROM programas_materia pm
       JOIN planes_estudio p ON p.id = pm.plan_id
       JOIN materias m ON m.id = pm.materia_id
       LEFT JOIN usuarios u ON u.id = pm.subido_por
       ${whereSql}
       ORDER BY p.nombre_corto ASC, m.anio ASC, m.numero ASC, pm.ciclo_lectivo DESC, pm.id DESC`,
    )
      .bind(...params)
      .all();

    return c.json({
      programas: (results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: row.id,
          planId: row.plan_id,
          planCodigo: row.plan_codigo,
          planNombre: row.plan_nombre,
          materiaId: row.materia_id,
          materiaNumero: row.materia_numero,
          materiaNombre: row.materia_nombre,
          materiaAnio: row.materia_anio,
          cicloLectivo: row.ciclo_lectivo,
          titulo: row.titulo,
          descripcion: row.descripcion ?? null,
          vigente: row.vigente === 1,
          tipoRecurso: row.tipo_recurso,
          nombreArchivo: row.nombre_archivo ?? null,
          mimeType: row.mime_type ?? null,
          tamanoBytes: Number(row.tamano_bytes ?? 0),
          storageMode: row.storage_mode,
          urlExterna: row.url_externa ?? null,
          archivoUrl: row.storage_mode === 'URL' ? row.url_externa : `/api/programas/${row.id}/archivo`,
          subidoPorNombre: row.subido_por_nombre ?? null,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }),
    });
  });

  app.post('/api/programas', requirePermission('programas:gestionar'), async (c) => {
    const user = c.get('user')!;
    const parsed = await parseMultipartOrJson(c);
    const { fields, fileBytes, fileName, mimeType } = parsed;

    const materiaId = Number.parseInt(fields.materiaId ?? '', 10);
    const cicloLectivo =
      Number.parseInt(fields.cicloLectivo ?? '', 10) || new Date().getFullYear();
    const titulo = (fields.titulo ?? '').trim();
    const descripcion = (fields.descripcion ?? '').trim() || null;
    const vigente = fields.vigente === 'false' || fields.vigente === '0' ? 0 : 1;
    const urlExterna = (fields.urlExterna ?? '').trim() || null;

    if (!Number.isFinite(materiaId) || materiaId <= 0) {
      return c.json({ error: 'Debe seleccionar una materia válida.' }, 400);
    }

    const materia = await c.env.DB.prepare(
      `SELECT id, plan_id, nombre FROM materias WHERE id = ? LIMIT 1`,
    )
      .bind(materiaId)
      .first<{ id: number; plan_id: number; nombre: string }>();

    if (!materia) {
      return c.json({ error: 'La materia indicada no existe.' }, 404);
    }

    const progCount = await c.env.DB.prepare(
      `SELECT COUNT(*) AS c FROM programas_materia WHERE materia_id = ?`,
    )
      .bind(materia.id)
      .first<{ c: number }>();
    if ((progCount?.c ?? 0) >= SECURITY_LIMITS.maxProgramasPerMateria) {
      return c.json(
        {
          error: `Se alcanzó el límite máximo de ${SECURITY_LIMITS.maxProgramasPerMateria} programas para esta materia.`,
        },
        400,
      );
    }

    const finalTitulo = titulo || `Programa ${cicloLectivo} — ${materia.nombre}`;

    let storageMode: 'D1' | 'R2' | 'URL';
    let tipoRecurso: 'ARCHIVO' | 'URL';
    let archivoBase64: string | null = null;
    let r2Key: string | null = null;
    let finalFileName: string | null = null;
    let finalMime: string | null = null;
    let tamanoBytes = 0;

    if (fileBytes && fileName) {
      const saved = await storeBinaryResource(
        c.env,
        `programas/plan-${materia.plan_id}/mat-${materia.id}`,
        fileBytes,
        fileName,
        mimeType || 'application/pdf',
        { pdfOnly: true },
      );
      if (!saved.ok) {
        return c.json({ error: saved.error }, saved.status);
      }
      storageMode = saved.storageMode;
      tipoRecurso = 'ARCHIVO';
      archivoBase64 = saved.archivoBase64;
      r2Key = saved.r2Key;
      finalFileName = saved.nombreArchivo;
      finalMime = saved.mimeType;
      tamanoBytes = saved.tamanoBytes;
    } else if (urlExterna) {
      if (!isValidHttpUrl(urlExterna)) {
        return c.json({ error: 'La URL del programa debe comenzar con http:// o https://.' }, 400);
      }
      storageMode = 'URL';
      tipoRecurso = 'URL';
    } else {
      return c.json(
        { error: 'Debe adjuntar un archivo (PDF/documento) o indicar una URL externa.' },
        400,
      );
    }

    const res = await c.env.DB.prepare(
      `INSERT INTO programas_materia (
         plan_id, materia_id, ciclo_lectivo, titulo, descripcion, vigente,
         tipo_recurso, nombre_archivo, mime_type, tamano_bytes,
         storage_mode, archivo_base64, r2_key, url_externa, subido_por
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        materia.plan_id,
        materia.id,
        cicloLectivo,
        finalTitulo,
        descripcion,
        vigente,
        tipoRecurso,
        finalFileName,
        finalMime,
        tamanoBytes,
        storageMode,
        archivoBase64,
        r2Key,
        urlExterna,
        user.userId,
      )
      .run();

    const newId = Number(res.meta.last_row_id);
    await writeAudit(c, {
      accion: 'ALTA_PROGRAMA_MATERIA',
      entidad: 'programas_materia',
      entidadId: newId,
      detalle: { materiaId: materia.id, cicloLectivo, titulo: finalTitulo, storageMode },
    });

    return c.json({ ok: true, id: newId, storageMode }, 201);
  });

  app.put('/api/programas/:id', requirePermission('programas:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    if (!Number.isFinite(id) || id <= 0) {
      return c.json({ error: 'ID de programa inválido.' }, 400);
    }

    const existing = await c.env.DB.prepare(
      `SELECT id, plan_id, materia_id, ciclo_lectivo, titulo, descripcion, vigente,
              tipo_recurso, nombre_archivo, mime_type, tamano_bytes,
              storage_mode, archivo_base64, r2_key, url_externa
       FROM programas_materia WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<Record<string, unknown>>();

    if (!existing) {
      return c.json({ error: 'Programa no encontrado.' }, 404);
    }

    const { fields, fileBytes, fileName, mimeType } = await parseMultipartOrJson(c);
    const titulo = (fields.titulo ?? String(existing.titulo)).trim();
    const descripcion =
      fields.descripcion !== undefined
        ? fields.descripcion.trim() || null
        : (existing.descripcion as string | null);
    const cicloLectivo = fields.cicloLectivo
      ? Number.parseInt(fields.cicloLectivo, 10) || Number(existing.ciclo_lectivo)
      : Number(existing.ciclo_lectivo);
    const vigente =
      fields.vigente !== undefined
        ? fields.vigente === 'false' || fields.vigente === '0'
          ? 0
          : 1
        : Number(existing.vigente);

    let storageMode = String(existing.storage_mode);
    let tipoRecurso = String(existing.tipo_recurso);
    let archivoBase64 = existing.archivo_base64 as string | null;
    let r2Key = existing.r2_key as string | null;
    let nombreArchivo = existing.nombre_archivo as string | null;
    let finalMime = existing.mime_type as string | null;
    let tamanoBytes = Number(existing.tamano_bytes ?? 0);
    let urlExterna = existing.url_externa as string | null;

    if (fileBytes && fileName) {
      const saved = await storeBinaryResource(
        c.env,
        `programas/plan-${existing.plan_id}/mat-${existing.materia_id}`,
        fileBytes,
        fileName,
        mimeType || 'application/pdf',
      );
      if (!saved.ok) {
        return c.json({ error: saved.error }, saved.status);
      }
      await deleteStoredBinary(c.env, storageMode, r2Key);
      storageMode = saved.storageMode;
      tipoRecurso = 'ARCHIVO';
      archivoBase64 = saved.archivoBase64;
      r2Key = saved.r2Key;
      nombreArchivo = saved.nombreArchivo;
      finalMime = saved.mimeType;
      tamanoBytes = saved.tamanoBytes;
      urlExterna = null;
    } else if (fields.urlExterna !== undefined && fields.urlExterna.trim()) {
      if (!isValidHttpUrl(fields.urlExterna)) {
        return c.json({ error: 'URL inválida.' }, 400);
      }
      await deleteStoredBinary(c.env, storageMode, r2Key);
      storageMode = 'URL';
      tipoRecurso = 'URL';
      archivoBase64 = null;
      r2Key = null;
      nombreArchivo = null;
      finalMime = null;
      tamanoBytes = 0;
      urlExterna = fields.urlExterna.trim();
    }

    await c.env.DB.prepare(
      `UPDATE programas_materia
       SET ciclo_lectivo = ?, titulo = ?, descripcion = ?, vigente = ?,
           tipo_recurso = ?, nombre_archivo = ?, mime_type = ?, tamano_bytes = ?,
           storage_mode = ?, archivo_base64 = ?, r2_key = ?, url_externa = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
    )
      .bind(
        cicloLectivo,
        titulo,
        descripcion,
        vigente,
        tipoRecurso,
        nombreArchivo,
        finalMime,
        tamanoBytes,
        storageMode,
        archivoBase64,
        r2Key,
        urlExterna,
        id,
      )
      .run();

    await writeAudit(c, {
      accion: 'MODIFICACION_PROGRAMA_MATERIA',
      entidad: 'programas_materia',
      entidadId: id,
      detalle: { titulo, cicloLectivo, vigente: vigente === 1 },
    });

    return c.json({ ok: true, id });
  });

  app.delete('/api/programas/:id', requirePermission('programas:gestionar'), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    if (!Number.isFinite(id) || id <= 0) {
      return c.json({ error: 'ID inválido.' }, 400);
    }

    const row = await c.env.DB.prepare(
      `SELECT id, titulo, storage_mode, r2_key FROM programas_materia WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{ id: number; titulo: string; storage_mode: string; r2_key: string | null }>();

    if (!row) {
      return c.json({ error: 'Programa no encontrado.' }, 404);
    }

    await deleteStoredBinary(c.env, row.storage_mode, row.r2_key);
    await c.env.DB.prepare(`DELETE FROM programas_materia WHERE id = ?`).bind(id).run();

    await writeAudit(c, {
      accion: 'BAJA_PROGRAMA_MATERIA',
      entidad: 'programas_materia',
      entidadId: id,
      detalle: { titulo: row.titulo },
    });

    return c.json({ ok: true });
  });

  app.get('/api/programas/:id/archivo', requireAuth(), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const row = await c.env.DB.prepare(
      `SELECT storage_mode, archivo_base64, r2_key, url_externa, nombre_archivo, mime_type
       FROM programas_materia WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{
        storage_mode: string;
        archivo_base64: string | null;
        r2_key: string | null;
        url_externa: string | null;
        nombre_archivo: string | null;
        mime_type: string | null;
      }>();

    if (!row) return c.json({ error: 'Programa no encontrado.' }, 404);
    return serveStoredBinary(c, row);
  });

  /* ================================================================ */
  /* 2. DOCUMENTACIÓN DE CÁTEDRA (PDF, VIDEO, YOUTUBE, ENLACE)        */
  /* ================================================================ */
  app.get('/api/catedras/:catedraId/documentos', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const catedraId = Number.parseInt(c.req.param('catedraId'), 10);
    if (!Number.isFinite(catedraId) || catedraId <= 0) {
      return c.json({ error: 'ID de cátedra inválido.' }, 400);
    }

    const isPrivileged =
      user.rol === 'ADMIN' || user.rol === 'SECRETARIA' || user.rol === 'AUDITORIA';
    if (!isPrivileged) {
      const [isDoc, isEst] = await Promise.all([
        isDocenteAssignedToCatedra(c.env.DB, user.userId, catedraId),
        isEstudianteEnrolledInCatedra(c.env.DB, user.userId, catedraId),
      ]);
      if (!isDoc && !isEst) {
        return c.json({ error: 'No tenés acceso a la documentación de esta cátedra.' }, 403);
      }
    }

    const soloVisibles = user.rol === 'ESTUDIANTE';
    const { results } = await c.env.DB.prepare(
      `SELECT cd.id, cd.catedra_id, cd.titulo, cd.descripcion, cd.unidad_tema,
              cd.tipo_recurso, cd.nombre_archivo, cd.mime_type, cd.tamano_bytes,
              cd.storage_mode, cd.url_externa, cd.orden, cd.visible,
              cd.subido_por, u.nombre AS subido_por_nombre, cd.created_at, cd.updated_at
       FROM catedra_documentos cd
       LEFT JOIN usuarios u ON u.id = cd.subido_por
       WHERE cd.catedra_id = ? ${soloVisibles ? 'AND cd.visible = 1' : ''}
       ORDER BY cd.orden ASC, cd.created_at DESC`,
    )
      .bind(catedraId)
      .all();

    return c.json({
      documentos: (results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        const urlExterna = (row.url_externa as string | null) ?? null;
        return {
          id: row.id,
          catedraId: row.catedra_id,
          titulo: row.titulo,
          descripcion: row.descripcion ?? null,
          unidadTema: row.unidad_tema ?? null,
          tipoRecurso: row.tipo_recurso,
          nombreArchivo: row.nombre_archivo ?? null,
          mimeType: row.mime_type ?? null,
          tamanoBytes: Number(row.tamano_bytes ?? 0),
          storageMode: row.storage_mode,
          urlExterna,
          youtubeId: urlExterna ? extractYouTubeVideoId(urlExterna) : null,
          archivoUrl:
            row.storage_mode === 'URL' ? urlExterna : `/api/catedra-documentos/${row.id}/archivo`,
          orden: Number(row.orden ?? 0),
          visible: row.visible === 1,
          subidoPorNombre: row.subido_por_nombre ?? null,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }),
    });
  });

  app.post(
    '/api/catedras/:catedraId/documentos',
    requirePermission('catedra_docs:gestionar'),
    async (c) => {
      const user = c.get('user')!;
      const catedraId = Number.parseInt(c.req.param('catedraId'), 10);
      if (!Number.isFinite(catedraId) || catedraId <= 0) {
        return c.json({ error: 'ID de cátedra inválido.' }, 400);
      }

      const catedra = await c.env.DB.prepare(`SELECT id FROM catedras WHERE id = ? LIMIT 1`)
        .bind(catedraId)
        .first<{ id: number }>();
      if (!catedra) {
        return c.json({ error: 'Cátedra no encontrada.' }, 404);
      }

      const catDocsCount = await c.env.DB.prepare(
        `SELECT COUNT(*) AS c FROM catedra_documentos WHERE catedra_id = ?`,
      )
        .bind(catedraId)
        .first<{ c: number }>();
      if ((catDocsCount?.c ?? 0) >= SECURITY_LIMITS.maxDocsPerCatedra) {
        return c.json(
          {
            error: `Se alcanzó el límite máximo de ${SECURITY_LIMITS.maxDocsPerCatedra} documentos en esta cátedra.`,
          },
          400,
        );
      }

      if (user.rol === 'DOCENTE') {
        const assigned = await isDocenteAssignedToCatedra(c.env.DB, user.userId, catedraId);
        if (!assigned) {
          return c.json(
            { error: 'Solo podés subir documentación en las cátedras que tenés asignadas.' },
            403,
          );
        }
      }

      const { fields, fileBytes, fileName, mimeType } = await parseMultipartOrJson(c);
      const titulo = (fields.titulo ?? '').trim();
      const descripcion = (fields.descripcion ?? '').trim() || null;
      const unidadTema = (fields.unidadTema ?? '').trim() || null;
      const urlExterna = (fields.urlExterna ?? '').trim() || null;
      const orden = Number.parseInt(fields.orden ?? '0', 10) || 0;
      const visible = fields.visible === 'false' || fields.visible === '0' ? 0 : 1;

      if (!titulo) {
        return c.json({ error: 'El título del material es obligatorio.' }, 400);
      }

      let tipoRecurso: 'PDF' | 'VIDEO' | 'YOUTUBE' | 'ENLACE' | 'ARCHIVO';
      let storageMode: 'D1' | 'R2' | 'URL';
      let archivoBase64: string | null = null;
      let r2Key: string | null = null;
      let finalFileName: string | null = null;
      let finalMime: string | null = null;
      let tamanoBytes = 0;

      if (fileBytes && fileName) {
        const effectiveMime = mimeType || inferMimeFromFileName(fileName);
        const saved = await storeBinaryResource(
          c.env,
          `catedras/cat-${catedraId}`,
          fileBytes,
          fileName,
          effectiveMime,
        );
        if (!saved.ok) {
          return c.json({ error: saved.error }, saved.status);
        }
        storageMode = saved.storageMode;
        tipoRecurso = inferTipoRecursoFromFile(saved.mimeType, saved.nombreArchivo);
        archivoBase64 = saved.archivoBase64;
        r2Key = saved.r2Key;
        finalFileName = saved.nombreArchivo;
        finalMime = saved.mimeType;
        tamanoBytes = saved.tamanoBytes;
      } else if (urlExterna) {
        if (!isValidHttpUrl(urlExterna)) {
          return c.json({ error: 'La URL debe comenzar con http:// o https://.' }, 400);
        }
        storageMode = 'URL';
        const ytId = extractYouTubeVideoId(urlExterna);
        if (ytId || fields.tipoRecurso === 'YOUTUBE') {
          tipoRecurso = 'YOUTUBE';
        } else {
          tipoRecurso = 'ENLACE';
        }
      } else {
        return c.json(
          {
            error:
              'Debés subir un archivo (PDF o imagen JPG/PNG/WebP) o ingresar una URL de YouTube/enlace.',
          },
          400,
        );
      }

      const res = await c.env.DB.prepare(
        `INSERT INTO catedra_documentos (
           catedra_id, titulo, descripcion, unidad_tema, tipo_recurso,
           nombre_archivo, mime_type, tamano_bytes, storage_mode,
           archivo_base64, r2_key, url_externa, orden, visible, subido_por
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          catedraId,
          titulo,
          descripcion,
          unidadTema,
          tipoRecurso,
          finalFileName,
          finalMime,
          tamanoBytes,
          storageMode,
          archivoBase64,
          r2Key,
          urlExterna,
          orden,
          visible,
          user.userId,
        )
        .run();

      const newId = Number(res.meta.last_row_id);
      await writeAudit(c, {
        accion: 'ALTA_DOC_CATEDRA',
        entidad: 'catedra_documentos',
        entidadId: newId,
        detalle: { catedraId, titulo, tipoRecurso, storageMode },
      });

      return c.json({ ok: true, id: newId, tipoRecurso, storageMode }, 201);
    },
  );

  app.put(
    '/api/catedras/:catedraId/documentos/:docId',
    requirePermission('catedra_docs:gestionar'),
    async (c) => {
      const user = c.get('user')!;
      const catedraId = Number.parseInt(c.req.param('catedraId'), 10);
      const docId = Number.parseInt(c.req.param('docId'), 10);

      if (user.rol === 'DOCENTE') {
        const assigned = await isDocenteAssignedToCatedra(c.env.DB, user.userId, catedraId);
        if (!assigned) {
          return c.json({ error: 'No estás asignado a esta cátedra.' }, 403);
        }
      }

      const existing = await c.env.DB.prepare(
        `SELECT * FROM catedra_documentos WHERE id = ? AND catedra_id = ? LIMIT 1`,
      )
        .bind(docId, catedraId)
        .first<Record<string, unknown>>();
      if (!existing) {
        return c.json({ error: 'Documento de cátedra no encontrado.' }, 404);
      }

      const { fields } = await parseMultipartOrJson(c);
      const titulo = (fields.titulo ?? String(existing.titulo)).trim();
      const descripcion =
        fields.descripcion !== undefined
          ? fields.descripcion.trim() || null
          : (existing.descripcion as string | null);
      const unidadTema =
        fields.unidadTema !== undefined
          ? fields.unidadTema.trim() || null
          : (existing.unidad_tema as string | null);
      const orden =
        fields.orden !== undefined ? Number.parseInt(fields.orden, 10) || 0 : Number(existing.orden);
      const visible =
        fields.visible !== undefined
          ? fields.visible === 'false' || fields.visible === '0'
            ? 0
            : 1
          : Number(existing.visible);

      await c.env.DB.prepare(
        `UPDATE catedra_documentos
         SET titulo = ?, descripcion = ?, unidad_tema = ?, orden = ?, visible = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND catedra_id = ?`,
      )
        .bind(titulo, descripcion, unidadTema, orden, visible, docId, catedraId)
        .run();

      await writeAudit(c, {
        accion: 'MODIFICACION_DOC_CATEDRA',
        entidad: 'catedra_documentos',
        entidadId: docId,
        detalle: { catedraId, titulo, visible: visible === 1 },
      });

      return c.json({ ok: true, id: docId });
    },
  );

  app.delete(
    '/api/catedras/:catedraId/documentos/:docId',
    requirePermission('catedra_docs:gestionar'),
    async (c) => {
      const user = c.get('user')!;
      const catedraId = Number.parseInt(c.req.param('catedraId'), 10);
      const docId = Number.parseInt(c.req.param('docId'), 10);

      if (user.rol === 'DOCENTE') {
        const assigned = await isDocenteAssignedToCatedra(c.env.DB, user.userId, catedraId);
        if (!assigned) {
          return c.json({ error: 'No estás asignado a esta cátedra.' }, 403);
        }
      }

      const row = await c.env.DB.prepare(
        `SELECT id, titulo, storage_mode, r2_key
         FROM catedra_documentos WHERE id = ? AND catedra_id = ? LIMIT 1`,
      )
        .bind(docId, catedraId)
        .first<{ id: number; titulo: string; storage_mode: string; r2_key: string | null }>();

      if (!row) {
        return c.json({ error: 'Documento de cátedra no encontrado.' }, 404);
      }

      await deleteStoredBinary(c.env, row.storage_mode, row.r2_key);
      await c.env.DB.prepare(`DELETE FROM catedra_documentos WHERE id = ?`).bind(docId).run();

      await writeAudit(c, {
        accion: 'BAJA_DOC_CATEDRA',
        entidad: 'catedra_documentos',
        entidadId: docId,
        detalle: { catedraId, titulo: row.titulo },
      });

      return c.json({ ok: true });
    },
  );

  app.get('/api/catedra-documentos/:docId/archivo', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const docId = Number.parseInt(c.req.param('docId'), 10);
    const row = await c.env.DB.prepare(
      `SELECT id, catedra_id, visible, storage_mode, archivo_base64, r2_key, url_externa, nombre_archivo, mime_type
       FROM catedra_documentos WHERE id = ? LIMIT 1`,
    )
      .bind(docId)
      .first<{
        id: number;
        catedra_id: number;
        visible: number;
        storage_mode: string;
        archivo_base64: string | null;
        r2_key: string | null;
        url_externa: string | null;
        nombre_archivo: string | null;
        mime_type: string | null;
      }>();

    if (!row) return c.json({ error: 'Archivo no encontrado.' }, 404);

    const isPrivileged =
      user.rol === 'ADMIN' || user.rol === 'SECRETARIA' || user.rol === 'AUDITORIA';
    if (!isPrivileged) {
      const [isDoc, isEst] = await Promise.all([
        isDocenteAssignedToCatedra(c.env.DB, user.userId, row.catedra_id),
        isEstudianteEnrolledInCatedra(c.env.DB, user.userId, row.catedra_id),
      ]);
      if (!isDoc && (!isEst || row.visible !== 1)) {
        return c.json({ error: 'No tenés acceso a este documento de cátedra.' }, 403);
      }
    }

    return serveStoredBinary(c, row);
  });

  /* ================================================================ */
  /* 3. DOCUMENTACIÓN INSTITUCIONAL Y ACADÉMICA (documentos_portal)   */
  /* ================================================================ */
  app.get('/api/documentos-portal', requireAuth(), async (c) => {
    const ambito = c.req.query('ambito')?.trim().toUpperCase();
    const planIdQ = c.req.query('planId');
    const categoriaQ = c.req.query('categoria')?.trim();
    const user = c.get('user')!;
    const incluirOcultos =
      c.req.query('incluirOcultos') === '1' && user.rol !== 'ESTUDIANTE';

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (ambito === 'INSTITUCIONAL' || ambito === 'ACADEMICA') {
      conditions.push('dp.ambito = ?');
      params.push(ambito);
    }
    if (planIdQ) {
      conditions.push('(dp.plan_id IS NULL OR dp.plan_id = ?)');
      params.push(Number(planIdQ));
    }
    if (categoriaQ) {
      conditions.push('dp.categoria = ?');
      params.push(categoriaQ);
    }
    if (!incluirOcultos) {
      conditions.push('dp.visible = 1');
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const { results } = await c.env.DB.prepare(
      `SELECT dp.id, dp.ambito, dp.categoria, dp.titulo, dp.descripcion,
              dp.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
              dp.tipo_recurso, dp.nombre_archivo, dp.mime_type, dp.tamano_bytes,
              dp.storage_mode, dp.url_externa, dp.destacado, dp.visible,
              u.nombre AS subido_por_nombre, dp.created_at, dp.updated_at
       FROM documentos_portal dp
       LEFT JOIN planes_estudio p ON p.id = dp.plan_id
       LEFT JOIN usuarios u ON u.id = dp.subido_por
       ${whereSql}
       ORDER BY dp.destacado DESC, dp.categoria ASC, dp.created_at DESC`,
    )
      .bind(...params)
      .all();

    return c.json({
      documentos: (results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        const urlExterna = (row.url_externa as string | null) ?? null;
        return {
          id: row.id,
          ambito: row.ambito,
          categoria: row.categoria,
          titulo: row.titulo,
          descripcion: row.descripcion ?? null,
          planId: row.plan_id ?? null,
          planCodigo: row.plan_codigo ?? null,
          planNombre: row.plan_nombre ?? null,
          tipoRecurso: row.tipo_recurso,
          nombreArchivo: row.nombre_archivo ?? null,
          mimeType: row.mime_type ?? null,
          tamanoBytes: Number(row.tamano_bytes ?? 0),
          storageMode: row.storage_mode,
          urlExterna,
          youtubeId: urlExterna ? extractYouTubeVideoId(urlExterna) : null,
          archivoUrl:
            row.storage_mode === 'URL' ? urlExterna : `/api/documentos-portal/${row.id}/archivo`,
          destacado: row.destacado === 1,
          visible: row.visible === 1,
          subidoPorNombre: row.subido_por_nombre ?? null,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }),
    });
  });

  app.post('/api/documentos-portal', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const { fields, fileBytes, fileName, mimeType } = await parseMultipartOrJson(c);

    const ambito = (fields.ambito ?? '').trim().toUpperCase();
    if (ambito !== 'INSTITUCIONAL' && ambito !== 'ACADEMICA') {
      return c.json({ error: 'Ámbito inválido. Debe ser INSTITUCIONAL o ACADEMICA.' }, 400);
    }

    const requiredPerm =
      ambito === 'INSTITUCIONAL' ? 'doc_institucional:gestionar' : 'doc_academica:gestionar';
    const { permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    if (!perms.has(requiredPerm)) {
      return c.json(
        {
          error: `Permiso insuficiente (${requiredPerm}).`,
          permisoRequerido: requiredPerm,
        },
        403,
      );
    }

    const titulo = (fields.titulo ?? '').trim();
    const categoria = (fields.categoria ?? 'General').trim() || 'General';
    const descripcion = (fields.descripcion ?? '').trim() || null;
    const planId = fields.planId ? Number.parseInt(fields.planId, 10) || null : null;
    const destacado = fields.destacado === 'true' || fields.destacado === '1' ? 1 : 0;
    const visible = fields.visible === 'false' || fields.visible === '0' ? 0 : 1;
    const urlExterna = (fields.urlExterna ?? '').trim() || null;

    if (!titulo) {
      return c.json({ error: 'El título es obligatorio.' }, 400);
    }

    const portalCount = await c.env.DB.prepare(`SELECT COUNT(*) AS c FROM documentos_portal`).first<{
      c: number;
    }>();
    if ((portalCount?.c ?? 0) >= SECURITY_LIMITS.maxPortalDocs) {
      return c.json(
        {
          error: `Se alcanzó el límite máximo de ${SECURITY_LIMITS.maxPortalDocs} documentos publicados en el portal.`,
        },
        400,
      );
    }

    let tipoRecurso: 'PDF' | 'VIDEO' | 'YOUTUBE' | 'ENLACE' | 'ARCHIVO';
    let storageMode: 'D1' | 'R2' | 'URL';
    let archivoBase64: string | null = null;
    let r2Key: string | null = null;
    let finalFileName: string | null = null;
    let finalMime: string | null = null;
    let tamanoBytes = 0;

    if (fileBytes && fileName) {
      const effectiveMime = mimeType || inferMimeFromFileName(fileName);
      const saved = await storeBinaryResource(
        c.env,
        `portal/${ambito.toLowerCase()}`,
        fileBytes,
        fileName,
        effectiveMime,
      );
      if (!saved.ok) {
        return c.json({ error: saved.error }, saved.status);
      }
      storageMode = saved.storageMode;
      tipoRecurso = inferTipoRecursoFromFile(saved.mimeType, saved.nombreArchivo);
      archivoBase64 = saved.archivoBase64;
      r2Key = saved.r2Key;
      finalFileName = saved.nombreArchivo;
      finalMime = saved.mimeType;
      tamanoBytes = saved.tamanoBytes;
    } else if (urlExterna) {
      if (!isValidHttpUrl(urlExterna)) {
        return c.json({ error: 'La URL debe comenzar con http:// o https://.' }, 400);
      }
      storageMode = 'URL';
      tipoRecurso = extractYouTubeVideoId(urlExterna) ? 'YOUTUBE' : 'ENLACE';
    } else {
      return c.json({ error: 'Debés subir un archivo o indicar una URL externa.' }, 400);
    }

    const res = await c.env.DB.prepare(
      `INSERT INTO documentos_portal (
         ambito, categoria, titulo, descripcion, plan_id,
         tipo_recurso, nombre_archivo, mime_type, tamano_bytes,
         storage_mode, archivo_base64, r2_key, url_externa,
         destacado, visible, subido_por
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        ambito,
        categoria,
        titulo,
        descripcion,
        planId,
        tipoRecurso,
        finalFileName,
        finalMime,
        tamanoBytes,
        storageMode,
        archivoBase64,
        r2Key,
        urlExterna,
        destacado,
        visible,
        user.userId,
      )
      .run();

    const newId = Number(res.meta.last_row_id);
    await writeAudit(c, {
      accion: ambito === 'INSTITUCIONAL' ? 'ALTA_DOC_INSTITUCIONAL' : 'ALTA_DOC_ACADEMICA',
      entidad: 'documentos_portal',
      entidadId: newId,
      detalle: { ambito, categoria, titulo, storageMode },
    });

    return c.json({ ok: true, id: newId, storageMode }, 201);
  });

  app.put('/api/documentos-portal/:id', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(
      `SELECT * FROM documentos_portal WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existing) {
      return c.json({ error: 'Documento no encontrado.' }, 404);
    }

    const ambito = String(existing.ambito);
    const requiredPerm =
      ambito === 'INSTITUCIONAL' ? 'doc_institucional:gestionar' : 'doc_academica:gestionar';
    const { permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    if (!perms.has(requiredPerm)) {
      return c.json({ error: `Permiso insuficiente (${requiredPerm}).` }, 403);
    }

    const { fields } = await parseMultipartOrJson(c);
    const titulo = (fields.titulo ?? String(existing.titulo)).trim();
    const categoria = (fields.categoria ?? String(existing.categoria)).trim() || 'General';
    const descripcion =
      fields.descripcion !== undefined
        ? fields.descripcion.trim() || null
        : (existing.descripcion as string | null);
    const destacado =
      fields.destacado !== undefined
        ? fields.destacado === 'true' || fields.destacado === '1'
          ? 1
          : 0
        : Number(existing.destacado);
    const visible =
      fields.visible !== undefined
        ? fields.visible === 'false' || fields.visible === '0'
          ? 0
          : 1
        : Number(existing.visible);

    await c.env.DB.prepare(
      `UPDATE documentos_portal
       SET titulo = ?, categoria = ?, descripcion = ?, destacado = ?, visible = ?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?`,
    )
      .bind(titulo, categoria, descripcion, destacado, visible, id)
      .run();

    await writeAudit(c, {
      accion: ambito === 'INSTITUCIONAL' ? 'MODIFICACION_DOC_INSTITUCIONAL' : 'MODIFICACION_DOC_ACADEMICA',
      entidad: 'documentos_portal',
      entidadId: id,
      detalle: { ambito, titulo, visible: visible === 1 },
    });

    return c.json({ ok: true, id });
  });

  app.delete('/api/documentos-portal/:id', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const id = Number.parseInt(c.req.param('id'), 10);
    const row = await c.env.DB.prepare(
      `SELECT id, ambito, titulo, storage_mode, r2_key FROM documentos_portal WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{ id: number; ambito: string; titulo: string; storage_mode: string; r2_key: string | null }>();
    if (!row) {
      return c.json({ error: 'Documento no encontrado.' }, 404);
    }

    const requiredPerm =
      row.ambito === 'INSTITUCIONAL' ? 'doc_institucional:gestionar' : 'doc_academica:gestionar';
    const { permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    if (!perms.has(requiredPerm)) {
      return c.json({ error: `Permiso insuficiente (${requiredPerm}).` }, 403);
    }

    await deleteStoredBinary(c.env, row.storage_mode, row.r2_key);
    await c.env.DB.prepare(`DELETE FROM documentos_portal WHERE id = ?`).bind(id).run();

    await writeAudit(c, {
      accion: row.ambito === 'INSTITUCIONAL' ? 'BAJA_DOC_INSTITUCIONAL' : 'BAJA_DOC_ACADEMICA',
      entidad: 'documentos_portal',
      entidadId: id,
      detalle: { ambito: row.ambito, titulo: row.titulo },
    });

    return c.json({ ok: true });
  });

  app.get('/api/documentos-portal/:id/archivo', requireAuth(), async (c) => {
    const id = Number.parseInt(c.req.param('id'), 10);
    const row = await c.env.DB.prepare(
      `SELECT storage_mode, archivo_base64, r2_key, url_externa, nombre_archivo, mime_type
       FROM documentos_portal WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{
        storage_mode: string;
        archivo_base64: string | null;
        r2_key: string | null;
        url_externa: string | null;
        nombre_archivo: string | null;
        mime_type: string | null;
      }>();

    if (!row) return c.json({ error: 'Documento no encontrado.' }, 404);
    return serveStoredBinary(c, row);
  });

  /* ================================================================ */
  /* 4. CALENDARIO ACADÉMICO (calendario_academico:gestionar)         */
  /* ================================================================ */
  app.get('/api/calendario-academico', requireAuth(), async (c) => {
    const desde = c.req.query('desde')?.trim();
    const hasta = c.req.query('hasta')?.trim();
    const tipo = c.req.query('tipo')?.trim().toUpperCase();
    const planIdQ = c.req.query('planId');

    const conditions: string[] = ['ca.visible = 1'];
    const params: unknown[] = [];

    if (desde && isValidIsoDate(desde)) {
      conditions.push('ca.fecha_fin >= ?');
      params.push(desde);
    }
    if (hasta && isValidIsoDate(hasta)) {
      conditions.push('ca.fecha_inicio <= ?');
      params.push(hasta);
    }
    if (tipo) {
      conditions.push('ca.tipo = ?');
      params.push(tipo);
    }
    if (planIdQ) {
      conditions.push('(ca.plan_id IS NULL OR ca.plan_id = ?)');
      params.push(Number(planIdQ));
    }

    const { results } = await c.env.DB.prepare(
      `SELECT ca.id, ca.titulo, ca.descripcion, ca.tipo, ca.fecha_inicio, ca.fecha_fin,
              ca.hora_inicio, ca.hora_fin, ca.todo_el_dia, ca.plan_id,
              p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
              ca.visible, u.nombre AS creado_por_nombre, ca.created_at
       FROM calendario_academico ca
       LEFT JOIN planes_estudio p ON p.id = ca.plan_id
       LEFT JOIN usuarios u ON u.id = ca.creado_por
       WHERE ${conditions.join(' AND ')}
       ORDER BY ca.fecha_inicio ASC, ca.id ASC`,
    )
      .bind(...params)
      .all();

    return c.json({
      eventos: (results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: row.id,
          titulo: row.titulo,
          descripcion: row.descripcion ?? null,
          tipo: row.tipo,
          fechaInicio: row.fecha_inicio,
          fechaFin: row.fecha_fin,
          horaInicio: row.hora_inicio ?? null,
          horaFin: row.hora_fin ?? null,
          todoElDia: row.todo_el_dia === 1,
          planId: row.plan_id ?? null,
          planCodigo: row.plan_codigo ?? null,
          planNombre: row.plan_nombre ?? null,
          visible: row.visible === 1,
          creadoPorNombre: row.creado_por_nombre ?? null,
          createdAt: row.created_at,
        };
      }),
    });
  });

  app.post(
    '/api/calendario-academico',
    requirePermission('calendario_academico:gestionar'),
    async (c) => {
      const user = c.get('user')!;
      const body = await c.req.json().catch(() => null);
      const parsed = calendarioEventSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: 'Datos de evento inválidos.', detalles: parsed.error.flatten() },
          400,
        );
      }

      const d = parsed.data;
      const fechaFin = d.fechaFin || d.fechaInicio;
      if (!isValidIsoDate(d.fechaInicio) || !isValidIsoDate(fechaFin)) {
        return c.json({ error: 'Formato de fecha inválido (use YYYY-MM-DD).' }, 400);
      }
      if (fechaFin < d.fechaInicio) {
        return c.json({ error: 'La fecha de fin no puede ser anterior a la fecha de inicio.' }, 400);
      }

      const res = await c.env.DB.prepare(
        `INSERT INTO calendario_academico (
           titulo, descripcion, tipo, fecha_inicio, fecha_fin,
           hora_inicio, hora_fin, todo_el_dia, plan_id, visible, creado_por
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          d.titulo,
          d.descripcion ?? null,
          d.tipo,
          d.fechaInicio,
          fechaFin,
          d.horaInicio ?? null,
          d.horaFin ?? null,
          d.todoElDia ? 1 : 0,
          d.planId ?? null,
          d.visible ? 1 : 0,
          user.userId,
        )
        .run();

      const newId = Number(res.meta.last_row_id);
      await writeAudit(c, {
        accion: 'ALTA_EVENTO_CALENDARIO',
        entidad: 'calendario_academico',
        entidadId: newId,
        detalle: { titulo: d.titulo, tipo: d.tipo, fechaInicio: d.fechaInicio, fechaFin },
      });
      await triggerAutoSyncForAllConnected(c.env);

      return c.json({ ok: true, id: newId }, 201);
    },
  );

  app.put(
    '/api/calendario-academico/:id',
    requirePermission('calendario_academico:gestionar'),
    async (c) => {
      const id = Number.parseInt(c.req.param('id'), 10);
      const existing = await c.env.DB.prepare(
        `SELECT id FROM calendario_academico WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: number }>();
      if (!existing) {
        return c.json({ error: 'Evento no encontrado.' }, 404);
      }

      const body = await c.req.json().catch(() => null);
      const parsed = calendarioEventSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: 'Datos de evento inválidos.', detalles: parsed.error.flatten() },
          400,
        );
      }

      const d = parsed.data;
      const fechaFin = d.fechaFin || d.fechaInicio;
      if (!isValidIsoDate(d.fechaInicio) || !isValidIsoDate(fechaFin) || fechaFin < d.fechaInicio) {
        return c.json({ error: 'Rango de fechas inválido.' }, 400);
      }

      await c.env.DB.prepare(
        `UPDATE calendario_academico
         SET titulo = ?, descripcion = ?, tipo = ?, fecha_inicio = ?, fecha_fin = ?,
             hora_inicio = ?, hora_fin = ?, todo_el_dia = ?, plan_id = ?, visible = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(
          d.titulo,
          d.descripcion ?? null,
          d.tipo,
          d.fechaInicio,
          fechaFin,
          d.horaInicio ?? null,
          d.horaFin ?? null,
          d.todoElDia ? 1 : 0,
          d.planId ?? null,
          d.visible ? 1 : 0,
          id,
        )
        .run();

      await writeAudit(c, {
        accion: 'MODIFICACION_EVENTO_CALENDARIO',
        entidad: 'calendario_academico',
        entidadId: id,
        detalle: { titulo: d.titulo, fechaInicio: d.fechaInicio, fechaFin },
      });
      await triggerAutoSyncForAllConnected(c.env);

      return c.json({ ok: true, id });
    },
  );

  app.delete(
    '/api/calendario-academico/:id',
    requirePermission('calendario_academico:gestionar'),
    async (c) => {
      const id = Number.parseInt(c.req.param('id'), 10);
      const row = await c.env.DB.prepare(
        `SELECT id, titulo FROM calendario_academico WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: number; titulo: string }>();
      if (!row) {
        return c.json({ error: 'Evento no encontrado.' }, 404);
      }

      await c.env.DB.prepare(`DELETE FROM calendario_academico WHERE id = ?`).bind(id).run();
      await writeAudit(c, {
        accion: 'BAJA_EVENTO_CALENDARIO',
        entidad: 'calendario_academico',
        entidadId: id,
        detalle: { titulo: row.titulo },
      });
      await triggerAutoSyncForAllConnected(c.env);

      return c.json({ ok: true });
    },
  );

  /* ================================================================ */
  /* 5. HORARIOS ESTRUCTURADOS DE CÁTEDRA                             */
  /* ================================================================ */
  app.get('/api/catedras/:catedraId/horarios', requireAuth(), async (c) => {
    const catedraId = Number.parseInt(c.req.param('catedraId'), 10);
    const { results } = await c.env.DB.prepare(
      `SELECT id, catedra_id, dia_semana, hora_inicio, hora_fin, aula, observacion
       FROM catedra_horarios
       WHERE catedra_id = ?
       ORDER BY dia_semana ASC, hora_inicio ASC`,
    )
      .bind(catedraId)
      .all();

    return c.json({
      bloques: (results ?? []).map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: row.id,
          catedraId: row.catedra_id,
          diaSemana: Number(row.dia_semana),
          diaNombre: DIAS_SEMANA_NOMBRE[Number(row.dia_semana)] ?? '',
          horaInicio: row.hora_inicio,
          horaFin: row.hora_fin,
          aula: row.aula ?? null,
          observacion: row.observacion ?? null,
        };
      }),
    });
  });

  app.put(
    '/api/catedras/:catedraId/horarios',
    requireAnyPermission([
      'catedras:administrar',
      'calendario_academico:gestionar',
      'catedra_docs:gestionar',
    ]),
    async (c) => {
      const user = c.get('user')!;
      const catedraId = Number.parseInt(c.req.param('catedraId'), 10);
      if (user.rol === 'DOCENTE') {
        const assigned = await isDocenteAssignedToCatedra(c.env.DB, user.userId, catedraId);
        if (!assigned) {
          return c.json({ error: 'Solo podés editar horarios de tus cátedras asignadas.' }, 403);
        }
      }

      const body = await c.req.json().catch(() => null);
      const parsed = catedraHorariosSchema.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: 'Bloques horarios inválidos.', detalles: parsed.error.flatten() }, 400);
      }

      await c.env.DB.prepare(`DELETE FROM catedra_horarios WHERE catedra_id = ?`)
        .bind(catedraId)
        .run();

      for (const b of parsed.data.bloques) {
        await c.env.DB.prepare(
          `INSERT INTO catedra_horarios (catedra_id, dia_semana, hora_inicio, hora_fin, aula, observacion)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            catedraId,
            b.diaSemana,
            b.horaInicio,
            b.horaFin,
            b.aula ?? null,
            b.observacion ?? null,
          )
          .run();
      }

      const summary = formatHorariosSummary(parsed.data.bloques);
      if (summary) {
        await c.env.DB.prepare(`UPDATE catedras SET horario = ? WHERE id = ?`)
          .bind(summary, catedraId)
          .run();
      }

      await writeAudit(c, {
        accion: 'ACTUALIZACION_HORARIOS_CATEDRA',
        entidad: 'catedra_horarios',
        entidadId: catedraId,
        detalle: { bloques: parsed.data.bloques.length, resumen: summary },
      });
      await triggerAutoSyncForCatedra(c.env, catedraId);

      return c.json({ ok: true, resumen: summary });
    },
  );

  /* ================================================================ */
  /* 6. VISTAS UNIFICADAS PARA EL ESTUDIANTE                          */
  /* ================================================================ */
  app.get('/api/estudiante/documentacion', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const est = await c.env.DB.prepare(
      `SELECT id, dni, apellido, nombre FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
    )
      .bind(user.userId)
      .first<{ id: number; dni: string; apellido: string; nombre: string }>();

    // Planes del estudiante
    let planIds: number[] = [];
    if (est) {
      const plansRes = await c.env.DB.prepare(
        `SELECT plan_id FROM inscripciones_carrera WHERE estudiante_id = ?`,
      )
        .bind(est.id)
        .all<{ plan_id: number }>();
      planIds = (plansRes.results ?? []).map((r) => r.plan_id);
    }

    // 1. Documentación Institucional (visible)
    const instRes = await c.env.DB.prepare(
      `SELECT dp.id, dp.categoria, dp.titulo, dp.descripcion, dp.tipo_recurso,
              dp.nombre_archivo, dp.mime_type, dp.tamano_bytes, dp.storage_mode,
              dp.url_externa, dp.destacado, dp.created_at
       FROM documentos_portal dp
       WHERE dp.ambito = 'INSTITUCIONAL' AND dp.visible = 1
       ORDER BY dp.destacado DESC, dp.categoria ASC, dp.created_at DESC`,
    ).all();

    // 2. Documentación Académica (general + de sus carreras)
    const acadRes = await c.env.DB.prepare(
      `SELECT dp.id, dp.categoria, dp.titulo, dp.descripcion, dp.plan_id,
              p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
              dp.tipo_recurso, dp.nombre_archivo, dp.mime_type, dp.tamano_bytes,
              dp.storage_mode, dp.url_externa, dp.destacado, dp.created_at
       FROM documentos_portal dp
       LEFT JOIN planes_estudio p ON p.id = dp.plan_id
       WHERE dp.ambito = 'ACADEMICA' AND dp.visible = 1
       ORDER BY dp.destacado DESC, dp.categoria ASC, dp.created_at DESC`,
    ).all();

    const planIdSet = new Set(planIds);
    const academicaFiltered = (acadRes.results ?? []).filter((r) => {
      const pid = (r as Record<string, unknown>).plan_id as number | null;
      return pid === null || planIdSet.size === 0 || planIdSet.has(pid);
    });

    // 3. Programas vigentes de las materias de sus carreras
    let programasRows: Record<string, unknown>[] = [];
    if (planIds.length > 0) {
      const placeholders = planIds.map(() => '?').join(',');
      const progRes = await c.env.DB.prepare(
        `SELECT pm.id, pm.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                pm.materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio,
                pm.ciclo_lectivo, pm.titulo, pm.descripcion, pm.tipo_recurso,
                pm.nombre_archivo, pm.mime_type, pm.tamano_bytes, pm.storage_mode, pm.url_externa, pm.created_at
         FROM programas_materia pm
         JOIN planes_estudio p ON p.id = pm.plan_id
         JOIN materias m ON m.id = pm.materia_id
         WHERE pm.vigente = 1 AND pm.plan_id IN (${placeholders})
         ORDER BY p.nombre_corto ASC, m.anio ASC, m.numero ASC, pm.ciclo_lectivo DESC`,
      )
        .bind(...planIds)
        .all();
      programasRows = (progRes.results ?? []) as Record<string, unknown>[];
    }

    // 4. Cátedras en las que el estudiante está anotado + su documentación
    const catedrasList: Array<Record<string, unknown>> = [];
    if (est) {
      const catRes = await c.env.DB.prepare(
        `SELECT ic.catedra_id, ic.estado AS estado_cursada,
                c.ciclo_lectivo, c.comision, c.horario, c.aula,
                p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                m.id AS materia_id, m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio
         FROM inscripciones_cursada ic
         JOIN catedras c ON c.id = ic.catedra_id
         JOIN planes_estudio p ON p.id = c.plan_id
         JOIN materias m ON m.id = c.materia_id
         WHERE ic.estudiante_id = ? AND ic.estado != 'BAJA'
         ORDER BY c.ciclo_lectivo DESC, m.anio ASC, m.numero ASC`,
      )
        .bind(est.id)
        .all();

      for (const cat of (catRes.results ?? []) as Record<string, unknown>[]) {
        const docsRes = await c.env.DB.prepare(
          `SELECT cd.id, cd.titulo, cd.descripcion, cd.unidad_tema, cd.tipo_recurso,
                  cd.nombre_archivo, cd.mime_type, cd.tamano_bytes, cd.storage_mode,
                  cd.url_externa, cd.orden, u.nombre AS subido_por_nombre, cd.created_at
           FROM catedra_documentos cd
           LEFT JOIN usuarios u ON u.id = cd.subido_por
           WHERE cd.catedra_id = ? AND cd.visible = 1
           ORDER BY cd.orden ASC, cd.created_at DESC`,
        )
          .bind(cat.catedra_id)
          .all();

        catedrasList.push({
          catedraId: cat.catedra_id,
          estadoCursada: cat.estado_cursada,
          cicloLectivo: cat.ciclo_lectivo,
          comision: cat.comision,
          horario: cat.horario ?? null,
          aula: cat.aula ?? null,
          planCodigo: cat.plan_codigo,
          planNombre: cat.plan_nombre,
          materiaId: cat.materia_id,
          materiaNumero: cat.materia_numero,
          materiaNombre: cat.materia_nombre,
          materiaAnio: cat.materia_anio,
          documentos: ((docsRes.results ?? []) as Record<string, unknown>[]).map((d) => {
            const urlExterna = (d.url_externa as string | null) ?? null;
            return {
              id: d.id,
              titulo: d.titulo,
              descripcion: d.descripcion ?? null,
              unidadTema: d.unidad_tema ?? null,
              tipoRecurso: d.tipo_recurso,
              nombreArchivo: d.nombre_archivo ?? null,
              mimeType: d.mime_type ?? null,
              tamanoBytes: Number(d.tamano_bytes ?? 0),
              storageMode: d.storage_mode,
              urlExterna,
              youtubeId: urlExterna ? extractYouTubeVideoId(urlExterna) : null,
              archivoUrl:
                d.storage_mode === 'URL'
                  ? urlExterna
                  : `/api/catedra-documentos/${d.id}/archivo`,
              subidoPorNombre: d.subido_por_nombre ?? null,
              createdAt: d.created_at,
            };
          }),
        });
      }
    }

    const mapPortalDoc = (r: Record<string, unknown>) => {
      const urlExterna = (r.url_externa as string | null) ?? null;
      return {
        id: r.id,
        categoria: r.categoria,
        titulo: r.titulo,
        descripcion: r.descripcion ?? null,
        planId: r.plan_id ?? null,
        planCodigo: r.plan_codigo ?? null,
        planNombre: r.plan_nombre ?? null,
        tipoRecurso: r.tipo_recurso,
        nombreArchivo: r.nombre_archivo ?? null,
        mimeType: r.mime_type ?? null,
        tamanoBytes: Number(r.tamano_bytes ?? 0),
        storageMode: r.storage_mode,
        urlExterna,
        youtubeId: urlExterna ? extractYouTubeVideoId(urlExterna) : null,
        archivoUrl:
          r.storage_mode === 'URL' ? urlExterna : `/api/documentos-portal/${r.id}/archivo`,
        destacado: r.destacado === 1,
        createdAt: r.created_at,
      };
    };

    return c.json({
      institucional: ((instRes.results ?? []) as Record<string, unknown>[]).map(mapPortalDoc),
      academica: (academicaFiltered as Record<string, unknown>[]).map(mapPortalDoc),
      programas: programasRows.map((p) => ({
        id: p.id,
        planId: p.plan_id,
        planCodigo: p.plan_codigo,
        planNombre: p.plan_nombre,
        materiaId: p.materia_id,
        materiaNumero: p.materia_numero,
        materiaNombre: p.materia_nombre,
        materiaAnio: p.materia_anio,
        cicloLectivo: p.ciclo_lectivo,
        titulo: p.titulo,
        descripcion: p.descripcion ?? null,
        tipoRecurso: p.tipo_recurso,
        nombreArchivo: p.nombre_archivo ?? null,
        mimeType: p.mime_type ?? null,
        tamanoBytes: Number(p.tamano_bytes ?? 0),
        storageMode: p.storage_mode,
        urlExterna: p.url_externa ?? null,
        archivoUrl:
          p.storage_mode === 'URL' ? p.url_externa : `/api/programas/${p.id}/archivo`,
        createdAt: p.created_at,
      })),
      catedras: catedrasList,
    });
  });

  app.get('/api/estudiante/calendario', requireAuth(), async (c) => {
    const user = c.get('user')!;
    const est = await c.env.DB.prepare(
      `SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
    )
      .bind(user.userId)
      .first<{ id: number }>();

    const planIds: number[] = [];
    const horariosSemanales: Array<Record<string, unknown>> = [];
    const mesasFinal: Array<Record<string, unknown>> = [];

    if (est) {
      const plansRes = await c.env.DB.prepare(
        `SELECT plan_id FROM inscripciones_carrera WHERE estudiante_id = ?`,
      )
        .bind(est.id)
        .all<{ plan_id: number }>();
      for (const r of plansRes.results ?? []) planIds.push(r.plan_id);

      // Cátedras inscriptas (activas)
      const catRes = await c.env.DB.prepare(
        `SELECT ic.catedra_id, ic.estado AS estado_cursada,
                c.ciclo_lectivo, c.comision, c.horario, c.aula,
                p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre,
                m.numero AS materia_numero, m.nombre AS materia_nombre, m.anio AS materia_anio
         FROM inscripciones_cursada ic
         JOIN catedras c ON c.id = ic.catedra_id
         JOIN planes_estudio p ON p.id = c.plan_id
         JOIN materias m ON m.id = c.materia_id
         WHERE ic.estudiante_id = ? AND ic.estado IN ('INSCRIPTO', 'REGULAR')`,
      )
        .bind(est.id)
        .all();

      for (const cat of (catRes.results ?? []) as Record<string, unknown>[]) {
        const [horRes, docRes] = await Promise.all([
          c.env.DB.prepare(
            `SELECT id, dia_semana, hora_inicio, hora_fin, aula, observacion
             FROM catedra_horarios WHERE catedra_id = ?
             ORDER BY dia_semana ASC, hora_inicio ASC`,
          )
            .bind(cat.catedra_id)
            .all(),
          c.env.DB.prepare(
            `SELECT dp.apellido, dp.nombre
             FROM catedra_docentes cd
             JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
             WHERE cd.catedra_id = ?`,
          )
            .bind(cat.catedra_id)
            .all<{ apellido: string; nombre: string }>(),
        ]);

        const docentesStr = (docRes.results ?? [])
          .map((d) => `${d.apellido}, ${d.nombre}`)
          .join(' / ');

        const structured = (horRes.results ?? []) as Record<string, unknown>[];
        if (structured.length > 0) {
          for (const h of structured) {
            horariosSemanales.push({
              catedraId: cat.catedra_id,
              materiaNumero: cat.materia_numero,
              materiaNombre: cat.materia_nombre,
              materiaAnio: cat.materia_anio,
              planCodigo: cat.plan_codigo,
              planNombre: cat.plan_nombre,
              comision: cat.comision,
              cicloLectivo: cat.ciclo_lectivo,
              diaSemana: Number(h.dia_semana),
              diaNombre: DIAS_SEMANA_NOMBRE[Number(h.dia_semana)] ?? '',
              horaInicio: h.hora_inicio,
              horaFin: h.hora_fin,
              aula: h.aula ?? cat.aula ?? null,
              observacion: h.observacion ?? null,
              docentes: docentesStr || null,
            });
          }
        } else {
          // Fallback automático desde texto legado `catedras.horario`
          const parsedLegacy = parseLegacyHorarioText(
            cat.horario as string | null,
            cat.aula as string | null,
          );
          for (const h of parsedLegacy) {
            horariosSemanales.push({
              catedraId: cat.catedra_id,
              materiaNumero: cat.materia_numero,
              materiaNombre: cat.materia_nombre,
              materiaAnio: cat.materia_anio,
              planCodigo: cat.plan_codigo,
              planNombre: cat.plan_nombre,
              comision: cat.comision,
              cicloLectivo: cat.ciclo_lectivo,
              diaSemana: h.diaSemana,
              diaNombre: DIAS_SEMANA_NOMBRE[h.diaSemana] ?? '',
              horaInicio: h.horaInicio,
              horaFin: h.horaFin,
              aula: h.aula ?? null,
              observacion: h.observacion ?? null,
              docentes: docentesStr || null,
            });
          }
        }
      }

      // Mesas de final a las que está inscripto
      const mesasRes = await c.env.DB.prepare(
        `SELECT mf.id, mf.llamado, mf.fecha, mf.hora, mf.aula, mf.estado,
                inf.condicion_mesa, inf.estado AS estado_inscripcion,
                m.numero AS materia_numero, m.nombre AS materia_nombre,
                p.nombre_corto AS plan_nombre
         FROM inscripciones_final inf
         JOIN mesas_final mf ON mf.id = inf.mesa_final_id
         JOIN materias m ON m.id = mf.materia_id
         JOIN planes_estudio p ON p.id = mf.plan_id
         WHERE inf.estudiante_id = ? AND inf.estado != 'BAJA'
         ORDER BY mf.fecha ASC`,
      )
        .bind(est.id)
        .all();

      for (const m of (mesasRes.results ?? []) as Record<string, unknown>[]) {
        mesasFinal.push({
          id: m.id,
          llamado: m.llamado,
          fecha: m.fecha,
          hora: m.hora ?? null,
          aula: m.aula ?? null,
          estado: m.estado,
          condicionMesa: m.condicion_mesa,
          materiaNumero: m.materia_numero,
          materiaNombre: m.materia_nombre,
          planNombre: m.plan_nombre,
        });
      }
    }

    horariosSemanales.sort(
      (a, b) =>
        Number(a.diaSemana) - Number(b.diaSemana) ||
        String(a.horaInicio).localeCompare(String(b.horaInicio)),
    );

    // Eventos del calendario académico (generales + planes del estudiante)
    const evRes = await c.env.DB.prepare(
      `SELECT ca.id, ca.titulo, ca.descripcion, ca.tipo, ca.fecha_inicio, ca.fecha_fin,
              ca.hora_inicio, ca.hora_fin, ca.todo_el_dia, ca.plan_id,
              p.nombre_corto AS plan_nombre
       FROM calendario_academico ca
       LEFT JOIN planes_estudio p ON p.id = ca.plan_id
       WHERE ca.visible = 1
       ORDER BY ca.fecha_inicio ASC`,
    ).all();

    const planIdSet = new Set(planIds);
    const eventosAcademicos = ((evRes.results ?? []) as Record<string, unknown>[])
      .filter((r) => {
        const pid = r.plan_id as number | null;
        return pid === null || planIdSet.size === 0 || planIdSet.has(pid);
      })
      .map((r) => ({
        id: r.id,
        titulo: r.titulo,
        descripcion: r.descripcion ?? null,
        tipo: r.tipo,
        fechaInicio: r.fecha_inicio,
        fechaFin: r.fecha_fin,
        horaInicio: r.hora_inicio ?? null,
        horaFin: r.hora_fin ?? null,
        todoElDia: r.todo_el_dia === 1,
        planNombre: r.plan_nombre ?? null,
      }));

    // Ventanas de inscripción activas
    const ventRes = await c.env.DB.prepare(
      `SELECT id, nombre, tipo, plan_id, fecha_inicio, fecha_fin, descripcion
       FROM ventanas_inscripcion
       WHERE activa = 1
       ORDER BY fecha_inicio ASC`,
    ).all();

    const ventanas = ((ventRes.results ?? []) as Record<string, unknown>[])
      .filter((r) => {
        const pid = r.plan_id as number | null;
        return pid === null || planIdSet.size === 0 || planIdSet.has(pid);
      })
      .map((r) => ({
        id: r.id,
        nombre: r.nombre,
        tipo: r.tipo,
        fechaInicio: r.fecha_inicio,
        fechaFin: r.fecha_fin,
        descripcion: r.descripcion ?? null,
      }));

    return c.json({
      horariosSemanales,
      eventosAcademicos,
      mesasFinal,
      ventanas,
    });
  });
}

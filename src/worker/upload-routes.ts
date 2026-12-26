import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { getEffectivePermissionsForUser, requireAuth } from './auth';
import type { AppVars, Env } from './env';
import { SECURITY_LIMITS, validateUploadedBinary } from './file-security';

type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

const DEFAULT_CHUNK_SIZE = 256 * 1024; // 256 KB por bloque (óptimo para 4G móvil y Cloudflare Workers)
const MIN_CHUNK_SIZE = 16 * 1024;
const MAX_CHUNK_SIZE = 1024 * 1024;
const SESSION_TTL_HOURS = 24;

const initUploadSchema = z.object({
  target: z.enum(['documento_estudiante', 'acta_final', 'catedra_documento']),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(120),
  totalBytes: z.coerce.number().int().positive().max(SECURITY_LIMITS.maxPdfBytes),
  chunkSize: z.coerce.number().int().min(MIN_CHUNK_SIZE).max(MAX_CHUNK_SIZE).optional().default(DEFAULT_CHUNK_SIZE),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/i).nullable().optional(),
  metadata: z.record(z.unknown()).optional().default({}),
});

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(rawB64: string): Uint8Array {
  const binary = atob(rawB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomUploadId(): string {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return `upl_${Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

async function ensureUploadTables(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS upload_sessions (
        id TEXT PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        target TEXT NOT NULL CHECK (target IN ('documento_estudiante', 'acta_final', 'catedra_documento')),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        total_bytes INTEGER NOT NULL,
        chunk_size INTEGER NOT NULL,
        total_chunks INTEGER NOT NULL,
        expected_sha256 TEXT,
        status TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'ABORTED', 'EXPIRED')),
        result_json TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        expires_at TEXT NOT NULL
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS upload_chunks (
        upload_id TEXT NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        byte_length INTEGER NOT NULL,
        chunk_sha256 TEXT NOT NULL,
        data_base64 TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        PRIMARY KEY (upload_id, chunk_index)
      )`,
    )
    .run();
}

async function purgeExpiredUploads(db: D1Database): Promise<void> {
  const nowIso = new Date().toISOString();
  await db
    .prepare(`DELETE FROM upload_sessions WHERE expires_at < ? AND status != 'COMPLETED'`)
    .bind(nowIso)
    .run()
    .catch(() => {});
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

export function registerResumableUploadRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  /* ================================================================ */
  /* 1. INICIAR SESIÓN DE SUBIDA REANUDABLE                           */
  /* ================================================================ */
  app.post('/api/uploads/sessions', requireAuth(), async (c) => {
    await ensureUploadTables(c.env.DB);
    await purgeExpiredUploads(c.env.DB);

    const user = c.get('user')!;
    if (user.rol === 'AUDITORIA') {
      return c.json({ error: 'Cuenta de solo lectura.' }, 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = initUploadSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Parámetros de subida inválidos o tamaño excedido (máx. 5 MB PDF / 2 MB imagen).', detalles: parsed.error.flatten() },
        400,
      );
    }
    const d = parsed.data;

    // Rechazar videos desde el inicio antes de transferir un solo byte
    if (d.mimeType.toLowerCase().startsWith('video/')) {
      return c.json(
        { error: 'No se permite subir videos binarios. Usá un enlace de YouTube.' },
        400,
      );
    }

    const { permisos: perms } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    if (d.target === 'documento_estudiante' && !perms.has('documentos:subir')) {
      return c.json({ error: 'Permiso insuficiente (documentos:subir).' }, 403);
    }
    if (d.target === 'documento_estudiante' && user.rol === 'ESTUDIANTE') {
      const tipoDoc = String(d.metadata?.tipoDocumento ?? 'OTRO');
      const ownEst = await c.env.DB.prepare(
        `SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
      )
        .bind(user.userId)
        .first<{ id: number }>();
      if (ownEst) {
        const approved = await c.env.DB.prepare(
          `SELECT id FROM documentos_estudiante
           WHERE estudiante_id = ? AND tipo = ? AND estado_validacion = 'APROBADO'
           LIMIT 1`,
        )
          .bind(ownEst.id, tipoDoc)
          .first<{ id: number }>();
        if (approved) {
          return c.json(
            {
              error:
                'Este documento ya fue aprobado por Secretaría y no puede volver a enviarse ni reemplazarse.',
            },
            409,
          );
        }
      }
    }
    if (d.target === 'catedra_documento' && !perms.has('catedra_docs:gestionar')) {
      return c.json({ error: 'Permiso insuficiente (catedra_docs:gestionar).' }, 403);
    }
    if (d.target === 'acta_final' && !perms.has('actas_final:cargar') && !perms.has('mesas:gestionar')) {
      return c.json({ error: 'Permiso insuficiente (actas_final:cargar).' }, 403);
    }

    const totalChunks = Math.ceil(d.totalBytes / d.chunkSize);
    const uploadId = randomUploadId();
    const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO upload_sessions
       (id, usuario_id, target, metadata_json, file_name, mime_type, total_bytes, chunk_size, total_chunks, expected_sha256, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_PROGRESS', ?)`,
    )
      .bind(
        uploadId,
        user.userId,
        d.target,
        JSON.stringify(d.metadata ?? {}),
        d.fileName,
        d.mimeType,
        d.totalBytes,
        d.chunkSize,
        totalChunks,
        d.expectedSha256 ? d.expectedSha256.toLowerCase() : null,
        expiresAt,
      )
      .run();

    return c.json(
      {
        uploadId,
        chunkSize: d.chunkSize,
        totalChunks,
        receivedChunks: [],
        uploadedBytes: 0,
        expiresAt,
      },
      201,
    );
  });

  /* ================================================================ */
  /* 2. CONSULTAR ESTADO PARA REANUDAR DONDE FALLÓ                    */
  /* ================================================================ */
  app.get('/api/uploads/sessions/:uploadId', requireAuth(), async (c) => {
    await ensureUploadTables(c.env.DB);
    const user = c.get('user')!;
    const uploadId = c.req.param('uploadId');

    const session = await c.env.DB.prepare(
      `SELECT * FROM upload_sessions WHERE id = ? LIMIT 1`,
    )
      .bind(uploadId)
      .first<Record<string, unknown>>();
    if (!session) return c.json({ error: 'Sesión de subida no encontrada o expirada.' }, 404);
    if (Number(session.usuario_id) !== user.userId && user.rol !== 'ADMIN') {
      return c.json({ error: 'No tenés acceso a esta sesión de subida.' }, 403);
    }

    const chunksRes = await c.env.DB.prepare(
      `SELECT chunk_index, byte_length FROM upload_chunks WHERE upload_id = ? ORDER BY chunk_index ASC`,
    )
      .bind(uploadId)
      .all<{ chunk_index: number; byte_length: number }>();

    const rows = chunksRes.results ?? [];
    const receivedChunks = rows.map((r) => Number(r.chunk_index));
    const uploadedBytes = rows.reduce((acc, r) => acc + Number(r.byte_length), 0);

    return c.json({
      uploadId,
      status: session.status,
      fileName: session.file_name,
      totalBytes: Number(session.total_bytes),
      chunkSize: Number(session.chunk_size),
      totalChunks: Number(session.total_chunks),
      receivedChunks,
      uploadedBytes,
      result: session.result_json ? JSON.parse(String(session.result_json)) : null,
      expiresAt: session.expires_at,
    });
  });

  /* ================================================================ */
  /* 3. SUBIR BLOQUE INDIVIDUAL (IDEMPOTENTE + SHA-256)               */
  /* ================================================================ */
  app.put('/api/uploads/sessions/:uploadId/chunk/:index', requireAuth(), async (c) => {
    await ensureUploadTables(c.env.DB);
    const user = c.get('user')!;
    const uploadId = c.req.param('uploadId');
    const chunkIndex = Number.parseInt(c.req.param('index'), 10);

    const session = await c.env.DB.prepare(
      `SELECT id, usuario_id, total_chunks, chunk_size, status, expires_at
       FROM upload_sessions WHERE id = ? LIMIT 1`,
    )
      .bind(uploadId)
      .first<{
        id: string;
        usuario_id: number;
        total_chunks: number;
        chunk_size: number;
        status: string;
        expires_at: string;
      }>();
    if (!session) return c.json({ error: 'Sesión de subida no encontrada.' }, 404);
    if (session.usuario_id !== user.userId) {
      return c.json({ error: 'No autorizado para escribir en esta sesión de subida.' }, 403);
    }
    if (session.status !== 'IN_PROGRESS') {
      return c.json({ error: `La sesión ya está en estado ${session.status}.` }, 409);
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.total_chunks) {
      return c.json({ error: 'Índice de bloque fuera de rango.' }, 400);
    }

    const buf = await c.req.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.byteLength === 0 || bytes.byteLength > session.chunk_size) {
      return c.json({ error: 'Tamaño de bloque inválido.' }, 400);
    }

    const actualSha = await sha256Hex(bytes);
    const expectedChunkSha = c.req.header('x-chunk-sha256')?.trim().toLowerCase();
    if (expectedChunkSha && expectedChunkSha !== actualSha) {
      return c.json(
        { error: 'Integridad del bloque fallida (SHA-256 no coincide). Reintentá este bloque.' },
        400,
      );
    }

    await c.env.DB.prepare(
      `INSERT INTO upload_chunks (upload_id, chunk_index, byte_length, chunk_sha256, data_base64)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(upload_id, chunk_index) DO UPDATE SET
         byte_length = excluded.byte_length,
         chunk_sha256 = excluded.chunk_sha256,
         data_base64 = excluded.data_base64`,
    )
      .bind(uploadId, chunkIndex, bytes.byteLength, actualSha, uint8ToBase64(bytes))
      .run();

    await c.env.DB.prepare(
      `UPDATE upload_sessions SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
    )
      .bind(uploadId)
      .run();

    return c.json({
      ok: true,
      uploadId,
      chunkIndex,
      byteLength: bytes.byteLength,
      sha256: actualSha,
    });
  });

  /* ================================================================ */
  /* 4. FINALIZAR, VERIFICAR SHA-256 + MAGIC BYTES Y PERSISTIR        */
  /* ================================================================ */
  app.post('/api/uploads/sessions/:uploadId/complete', requireAuth(), async (c) => {
    await ensureUploadTables(c.env.DB);
    const user = c.get('user')!;
    const uploadId = c.req.param('uploadId');

    const session = await c.env.DB.prepare(
      `SELECT * FROM upload_sessions WHERE id = ? LIMIT 1`,
    )
      .bind(uploadId)
      .first<Record<string, unknown>>();
    if (!session) return c.json({ error: 'Sesión de subida no encontrada.' }, 404);
    if (Number(session.usuario_id) !== user.userId) {
      return c.json({ error: 'No autorizado.' }, 403);
    }
    if (session.status === 'COMPLETED' && session.result_json) {
      return c.json(JSON.parse(String(session.result_json)), 200);
    }

    const totalChunks = Number(session.total_chunks);
    const chunksRes = await c.env.DB.prepare(
      `SELECT chunk_index, byte_length, data_base64 FROM upload_chunks
       WHERE upload_id = ? ORDER BY chunk_index ASC`,
    )
      .bind(uploadId)
      .all<{ chunk_index: number; byte_length: number; data_base64: string }>();

    const chunks = chunksRes.results ?? [];
    if (chunks.length !== totalChunks) {
      const received = chunks.map((x) => Number(x.chunk_index));
      return c.json(
        {
          error: `Faltan bloques por subir (${chunks.length}/${totalChunks}).`,
          receivedChunks: received,
        },
        409,
      );
    }

    // Reensamblar en orden
    const totalLen = chunks.reduce((acc, ch) => acc + Number(ch.byte_length), 0);
    const fullBytes = new Uint8Array(totalLen);
    let offset = 0;
    for (let i = 0; i < totalChunks; i += 1) {
      const ch = chunks[i];
      if (!ch || Number(ch.chunk_index) !== i) {
        return c.json({ error: `Falta el bloque #${i}.` }, 409);
      }
      const part = base64ToUint8(ch.data_base64);
      fullBytes.set(part, offset);
      offset += part.byteLength;
    }

    // Verificar SHA-256 total
    const fullSha = await sha256Hex(fullBytes);
    if (session.expected_sha256 && String(session.expected_sha256) !== fullSha) {
      return c.json(
        { error: 'El hash SHA-256 del archivo reensamblado no coincide con el original.' },
        400,
      );
    }

    // Validación de seguridad de archivo (magic bytes, sin videos, límites de tamaño)
    const target = String(session.target);
    const validation = validateUploadedBinary(
      fullBytes,
      String(session.file_name),
      String(session.mime_type),
      { pdfOnly: target === 'documento_estudiante' },
    );
    if (!validation.ok) {
      return c.json({ error: validation.error }, validation.status);
    }

    const meta = JSON.parse(String(session.metadata_json || '{}')) as Record<string, unknown>;
    const safeName = validation.safeFileName;
    const mimeType = validation.mimeType;
    const fullB64 = uint8ToBase64(fullBytes);

    let resultPayload: Record<string, unknown> = { ok: true, sha256: fullSha };

    if (target === 'documento_estudiante') {
      let estudianteId = Number(meta.estudianteId ?? 0);
      if (user.rol === 'ESTUDIANTE') {
        const own = await c.env.DB.prepare(`SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`)
          .bind(user.userId)
          .first<{ id: number }>();
        if (!own) return c.json({ error: 'Legajo estudiantil no encontrado.' }, 404);
        estudianteId = own.id;
      }
      if (!estudianteId) return c.json({ error: 'Falta estudianteId.' }, 400);

      const tipo = String(meta.tipoDocumento ?? 'OTRO');
      let storageMode: 'D1' | 'R2' = 'D1';
      let r2Key: string | null = null;
      let storedB64: string | null = fullB64;

      if (c.env.DOCS_BUCKET) {
        r2Key = `pdfs/legajos/est-${estudianteId}/${Date.now()}-${safeName}`;
        await c.env.DOCS_BUCKET.put(r2Key, fullBytes.slice().buffer, {
          httpMetadata: { contentType: mimeType },
        });
        storageMode = 'R2';
        storedB64 = null;
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO documentos_estudiante
         (estudiante_id, tipo, nombre_archivo, mime_type, tamano_bytes, storage_mode, archivo_base64, r2_key, estado_validacion, subido_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', ?)`,
      )
        .bind(estudianteId, tipo, safeName, mimeType, fullBytes.byteLength, storageMode, storedB64, r2Key, user.userId)
        .run();
      const docId = Number(ins.meta.last_row_id);
      await writeAudit(c, {
        accion: 'SUBIDA_DOCUMENTO_REANUDABLE',
        entidad: 'documentos_estudiante',
        entidadId: docId,
        detalle: { estudianteId, tipo, bytes: fullBytes.byteLength, sha256: fullSha },
      });
      resultPayload = {
        ok: true,
        id: docId,
        estadoValidacion: 'PENDIENTE',
        tamanoBytes: fullBytes.byteLength,
        sha256: fullSha,
      };
    } else if (target === 'acta_final') {
      const mesaId = Number(meta.mesaId ?? 0);
      if (!mesaId) return c.json({ error: 'Falta mesaId.' }, 400);
      const mesa = await c.env.DB.prepare(`SELECT id, libro, folio FROM mesas_final WHERE id = ? LIMIT 1`)
        .bind(mesaId)
        .first<{ id: number; libro: string | null; folio: string | null }>();
      if (!mesa) return c.json({ error: 'Mesa de final no encontrada.' }, 404);

      let storageMode: 'D1' | 'R2' = 'D1';
      let r2Key: string | null = null;
      let storedB64: string | null = fullB64;
      if (c.env.DOCS_BUCKET) {
        r2Key = `pdfs/actas/mesa-${mesaId}/${Date.now()}-${safeName}`;
        await c.env.DOCS_BUCKET.put(r2Key, fullBytes.slice().buffer, {
          httpMetadata: { contentType: mimeType },
        });
        storageMode = 'R2';
        storedB64 = null;
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO actas_final
         (mesa_final_id, numero_acta, libro, folio, nombre_archivo, mime_type, tamano_bytes, storage_mode, archivo_base64, r2_key, observaciones, subido_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          mesaId,
          typeof meta.numeroActa === 'string' && meta.numeroActa.trim() ? meta.numeroActa.trim() : null,
          typeof meta.libro === 'string' && meta.libro.trim() ? meta.libro.trim() : mesa.libro,
          typeof meta.folio === 'string' && meta.folio.trim() ? meta.folio.trim() : mesa.folio,
          safeName,
          mimeType,
          fullBytes.byteLength,
          storageMode,
          storedB64,
          r2Key,
          typeof meta.observaciones === 'string' && meta.observaciones.trim() ? meta.observaciones.trim() : null,
          user.userId,
        )
        .run();
      const actaId = Number(ins.meta.last_row_id);
      await writeAudit(c, {
        accion: 'CARGA_ACTA_FINAL',
        entidad: 'actas_final',
        entidadId: actaId,
        detalle: { mesaId, bytes: fullBytes.byteLength, sha256: fullSha, resumable: true },
      });
      resultPayload = {
        ok: true,
        id: actaId,
        tamanoBytes: fullBytes.byteLength,
        sha256: fullSha,
      };
    } else if (target === 'catedra_documento') {
      const catedraId = Number(meta.catedraId ?? 0);
      if (!catedraId) return c.json({ error: 'Falta catedraId.' }, 400);
      const titulo = typeof meta.titulo === 'string' && meta.titulo.trim() ? meta.titulo.trim() : safeName;
      const tipoRecurso = mimeType === 'application/pdf' ? 'PDF' : 'ARCHIVO';

      let storageMode: 'D1' | 'R2' = 'D1';
      let r2Key: string | null = null;
      let storedB64: string | null = fullB64;
      if (c.env.DOCS_BUCKET) {
        r2Key = `pdfs/catedras/cat-${catedraId}/${Date.now()}-${safeName}`;
        await c.env.DOCS_BUCKET.put(r2Key, fullBytes.slice().buffer, {
          httpMetadata: { contentType: mimeType },
        });
        storageMode = 'R2';
        storedB64 = null;
      }

      const ins = await c.env.DB.prepare(
        `INSERT INTO catedra_documentos
         (catedra_id, titulo, descripcion, tipo_recurso, unidad_tema, nombre_archivo, mime_type, tamano_bytes, storage_mode, archivo_base64, r2_key, subido_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          catedraId,
          titulo,
          typeof meta.descripcion === 'string' ? meta.descripcion.trim() || null : null,
          tipoRecurso,
          typeof meta.unidadTema === 'string' ? meta.unidadTema.trim() || null : null,
          safeName,
          mimeType,
          fullBytes.byteLength,
          storageMode,
          storedB64,
          r2Key,
          user.userId,
        )
        .run();
      const docId = Number(ins.meta.last_row_id);
      resultPayload = { ok: true, id: docId, tamanoBytes: fullBytes.byteLength, sha256: fullSha };
    }

    // Marcar sesión completada y purgar los chunks temporales
    await c.env.DB.prepare(`DELETE FROM upload_chunks WHERE upload_id = ?`).bind(uploadId).run();
    await c.env.DB.prepare(
      `UPDATE upload_sessions SET status = 'COMPLETED', result_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
    )
      .bind(JSON.stringify(resultPayload), uploadId)
      .run();

    return c.json(resultPayload, 201);
  });

  /* ================================================================ */
  /* 5. ABORTAR / LIMPIAR SESIÓN                                      */
  /* ================================================================ */
  app.delete('/api/uploads/sessions/:uploadId', requireAuth(), async (c) => {
    await ensureUploadTables(c.env.DB);
    const user = c.get('user')!;
    const uploadId = c.req.param('uploadId');
    const session = await c.env.DB.prepare(
      `SELECT usuario_id FROM upload_sessions WHERE id = ? LIMIT 1`,
    )
      .bind(uploadId)
      .first<{ usuario_id: number }>();
    if (!session) return c.json({ ok: true });
    if (session.usuario_id !== user.userId && user.rol !== 'ADMIN') {
      return c.json({ error: 'No autorizado.' }, 403);
    }
    await c.env.DB.prepare(`DELETE FROM upload_sessions WHERE id = ?`).bind(uploadId).run();
    return c.json({ ok: true });
  });
}

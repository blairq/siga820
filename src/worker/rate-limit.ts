/**
 * Motor de Rate Limiting global y del Asistente Gemini (100% Web Standards — cero node:*).
 *
 * Protege:
 * - Todo `/api/*` con un límite general configurable por IP/usuario y ventana.
 * - `/api/auth/*` contra intentos de fuerza bruta.
 * - `/api/asistente/chat` y `/api/asistente/parse-planilla` con un límite estricto por minuto
 *   y un cupo diario por usuario para resguardar la cuota de Gemini API.
 *
 * La configuración se persiste en `sistema_config` (D1/SQLite) y es editable en vivo
 * por el Administrador desde la pestaña Avanzado (`#/avanzado`).
 */

import type { Context, Hono, Next } from 'hono';
import { z } from 'zod';
import { requireRoles } from './auth';
import type { AppVars, Env } from './env';

export interface RateLimitConfig {
  enabled: boolean;
  windowSeconds: number;
  apiMaxRequests: number;
  authMaxRequests: number;
  asistenteMaxRequests: number;
  asistenteDailyLimitPerUser: number;
  assistantDebugTools?: boolean;
}

export const DEFAULT_RATE_LIMIT_CONFIG: RateLimitConfig = {
  enabled: true,
  windowSeconds: 60,
  apiMaxRequests: 240,
  authMaxRequests: 40,
  asistenteMaxRequests: 15,
  asistenteDailyLimitPerUser: 80,
  assistantDebugTools: false,
};

const rateLimitConfigSchema = z.object({
  enabled: z.boolean(),
  windowSeconds: z.coerce.number().int().min(10).max(3600),
  apiMaxRequests: z.coerce.number().int().min(10).max(10000),
  authMaxRequests: z.coerce.number().int().min(5).max(1000),
  asistenteMaxRequests: z.coerce.number().int().min(1).max(300),
  asistenteDailyLimitPerUser: z.coerce.number().int().min(1).max(5000),
  assistantDebugTools: z.boolean().optional().default(false),
});

interface BucketEntry {
  count: number;
  resetAt: number;
}

// Estado en memoria por worker/instancia (limpieza perezosa para evitar crecimiento indefinido)
const buckets = new Map<string, BucketEntry>();
let cachedConfig: { db: Env['DB']; value: RateLimitConfig; expiresAt: number } | null = null;

export function resetRateLimitBuckets(): void {
  buckets.clear();
}

export async function ensureSistemaConfigTable(db: Env['DB']): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS sistema_config (
        clave TEXT PRIMARY KEY,
        valor_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
}

export async function getRateLimitConfig(db: Env['DB']): Promise<RateLimitConfig> {
  const now = Date.now();
  if (cachedConfig && cachedConfig.db === db && cachedConfig.expiresAt > now) {
    return cachedConfig.value;
  }
  try {
    await ensureSistemaConfigTable(db);
    const row = await db
      .prepare(`SELECT valor_json FROM sistema_config WHERE clave = 'rate_limit_config'`)
      .first<{ valor_json: string }>();
    if (row?.valor_json) {
      const parsed = rateLimitConfigSchema.safeParse(JSON.parse(row.valor_json));
      if (parsed.success) {
        cachedConfig = { db, value: parsed.data, expiresAt: now + 5000 };
        return parsed.data;
      }
    }
  } catch {
    // Fallback a defaults
  }
  cachedConfig = { db, value: DEFAULT_RATE_LIMIT_CONFIG, expiresAt: now + 5000 };
  return DEFAULT_RATE_LIMIT_CONFIG;
}

export async function saveRateLimitConfig(
  db: Env['DB'],
  nextCfg: RateLimitConfig,
): Promise<RateLimitConfig> {
  await ensureSistemaConfigTable(db);
  await db
    .prepare(
      `INSERT INTO sistema_config (clave, valor_json, updated_at)
       VALUES ('rate_limit_config', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
       ON CONFLICT(clave) DO UPDATE SET
         valor_json = excluded.valor_json,
         updated_at = excluded.updated_at`,
    )
    .bind(JSON.stringify(nextCfg))
    .run();
  cachedConfig = { db, value: nextCfg, expiresAt: Date.now() + 5000 };
  return nextCfg;
}

function getClientKey(c: Context<{ Bindings: Env; Variables: AppVars }>): string {
  const user = c.get('user');
  if (user?.userId) return `u:${user.userId}`;
  const cfIp = c.req.header('cf-connecting-ip')?.trim();
  if (cfIp) return `ip:${cfIp}`;
  const xff = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return `ip:${xff}`;
  return 'ip:local';
}

function consumeBucket(
  bucketKey: string,
  limit: number,
  windowMs: number,
): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const now = Date.now();
  // Limpieza periódica si hay demasiadas claves
  if (buckets.size > 4000) {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) buckets.delete(k);
    }
  }
  const existing = buckets.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    buckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSec: 0 };
  }
  existing.count += 1;
  const remaining = Math.max(0, limit - existing.count);
  if (existing.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  return { allowed: true, remaining, retryAfterSec: 0 };
}

export async function rateLimitMiddleware(
  c: Context<{ Bindings: Env; Variables: AppVars }>,
  next: Next,
): Promise<Response | void> {
  const path = new URL(c.req.url).pathname;
  if (path === '/api/health' || c.req.method === 'OPTIONS') {
    await next();
    return;
  }

  const cfg = await getRateLimitConfig(c.env.DB);
  if (!cfg.enabled) {
    await next();
    return;
  }

  const clientKey = getClientKey(c);
  const windowMs = cfg.windowSeconds * 1000;

  let scope = 'api';
  let limit = cfg.apiMaxRequests;

  if (path.startsWith('/api/asistente/chat') || path.startsWith('/api/asistente/parse-planilla')) {
    scope = 'asistente';
    limit = cfg.asistenteMaxRequests;
  } else if (path.startsWith('/api/auth/')) {
    scope = 'auth';
    limit = cfg.authMaxRequests;
  }

  const res = consumeBucket(`${scope}:${clientKey}`, limit, windowMs);
  c.header('X-RateLimit-Limit', String(limit));
  c.header('X-RateLimit-Remaining', String(res.remaining));
  c.header('X-RateLimit-Window', String(cfg.windowSeconds));

  if (!res.allowed) {
    c.header('Retry-After', String(res.retryAfterSec));
    return c.json(
      {
        error:
          scope === 'asistente'
            ? `Demasiadas consultas al Asistente Gemini. Esperá ${res.retryAfterSec} segundos antes de volver a enviar.`
            : `Demasiadas solicitudes al servidor (rate limit: ${limit} cada ${cfg.windowSeconds}s). Esperá ${res.retryAfterSec} segundos.`,
        retryAfterSeconds: res.retryAfterSec,
      },
      429,
    );
  }

  await next();
}

export async function checkAsistenteDailyQuota(
  db: Env['DB'],
  userId: number,
): Promise<{ allowed: boolean; usedToday: number; dailyLimit: number }> {
  const cfg = await getRateLimitConfig(db);
  if (!cfg.enabled) {
    return { allowed: true, usedToday: 0, dailyLimit: cfg.asistenteDailyLimitPerUser };
  }
  try {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS n
         FROM asistente_uso_log
         WHERE usuario_id = ? AND origen = 'chat' AND date(created_at) = date('now')`,
      )
      .bind(userId)
      .first<{ n: number }>();
    const usedToday = Number(row?.n ?? 0);
    return {
      allowed: usedToday < cfg.asistenteDailyLimitPerUser,
      usedToday,
      dailyLimit: cfg.asistenteDailyLimitPerUser,
    };
  } catch {
    return { allowed: true, usedToday: 0, dailyLimit: cfg.asistenteDailyLimitPerUser };
  }
}

export function registerRateLimitRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  app.get('/api/admin/advanced/rate-limit', requireRoles(['ADMIN']), async (c) => {
    const config = await getRateLimitConfig(c.env.DB);
    return c.json({
      config,
      defaults: DEFAULT_RATE_LIMIT_CONFIG,
      activeBuckets: buckets.size,
    });
  });

  app.put('/api/admin/advanced/rate-limit', requireRoles(['ADMIN']), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = rateLimitConfigSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Configuración de rate limit inválida.', detalles: parsed.error.flatten() },
        400,
      );
    }
    const saved = await saveRateLimitConfig(c.env.DB, parsed.data);
    return c.json({ ok: true, config: saved });
  });

  app.post('/api/admin/advanced/rate-limit/reset', requireRoles(['ADMIN']), async (c) => {
    resetRateLimitBuckets();
    return c.json({ ok: true, activeBuckets: 0 });
  });
}

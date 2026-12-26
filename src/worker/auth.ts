import type { Context, Hono, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  ADMIN_LOCKED_PERMISSIONS,
  ALL_PERMISO_CODIGOS,
  PERMISO_BY_CODIGO,
  mergeMatrixWithOverrides,
  type PermisoCodigo,
  type RbacOverrideRow,
} from '../domain/rbac';
import {
  getAuthMode,
  getSessionSecret,
  type AppVars,
  type Env,
  type RolUsuario,
  type SessionPayload,
} from './env';
import { ensureGoogleCalendarSyncTable, syncUserGoogleCalendar } from './gcal-sync';
import { encryptSecretToken } from './token-crypto';

export const SESSION_COOKIE_NAME = 'siga820_session';
export const OAUTH_STATE_COOKIE_NAME = 'siga820_oauth_state';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 días
const OAUTH_STATE_TTL_SECONDS = 60 * 10; // 10 minutos

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signHmacBase64Url(data: string, secret: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(data));
  return bytesToBase64Url(new Uint8Array(sig));
}

export function generateRandomState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function parseCsvSet(raw: string | undefined, fallback: string): Set<string> {
  const source = (raw ?? fallback).trim();
  const out = new Set<string>();
  for (const part of source.split(',')) {
    const item = part.trim().toLowerCase().replace(/^@/, '');
    if (item) out.add(item);
  }
  return out;
}

/**
 * Valida estrictamente un correo electrónico verificado contra:
 * - ALLOWED_DOMAINS (coincidencia exacta del dominio luego de '@')
 * - ALLOWED_EMAILS (coincidencia exacta case-insensitive)
 * Rechaza cuentas personales como @gmail.com o subdominios no autorizados.
 */
export function isEmailAllowed(email: string, env: Env): boolean {
  const normalized = String(email ?? '').trim().toLowerCase();
  if (!normalized) return false;

  const atIndex = normalized.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === normalized.length - 1) return false;
  if (normalized.indexOf('@') !== atIndex) return false; // Múltiples '@' inválidos

  const domain = normalized.slice(atIndex + 1);
  const allowedEmails = parseCsvSet(env.ALLOWED_EMAILS, 'isfd820@chubut.edu.ar');
  if (allowedEmails.has(normalized)) return true;

  const allowedDomains = parseCsvSet(env.ALLOWED_DOMAINS, 'isettrelew.edu.ar');
  return allowedDomains.has(domain);
}

export async function signSessionToken(
  payload: Omit<SessionPayload, 'exp'> & { exp?: number },
  secret: string,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: SessionPayload = {
    userId: payload.userId,
    email: payload.email,
    rol: payload.rol,
    nombre: payload.nombre,
    exp: payload.exp ?? nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify(fullPayload)));
  const sigB64 = await signHmacBase64Url(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  token: string | undefined,
  secret: string,
): Promise<SessionPayload | null> {
  if (!token) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;
  if (token.indexOf('.', dotIdx + 1) !== -1) return null;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);

  const providedSig = base64UrlToBytes(sigB64);
  if (!providedSig) return null;

  const expectedSigB64 = await signHmacBase64Url(payloadB64, secret);
  const expectedSig = base64UrlToBytes(expectedSigB64);
  if (!expectedSig || !timingSafeEqual(providedSig, expectedSig)) {
    return null;
  }

  const payloadBytes = base64UrlToBytes(payloadB64);
  if (!payloadBytes) return null;

  try {
    const parsed = JSON.parse(textDecoder.decode(payloadBytes)) as Partial<SessionPayload>;
    if (
      typeof parsed.userId !== 'number' ||
      typeof parsed.email !== 'string' ||
      typeof parsed.rol !== 'string' ||
      typeof parsed.nombre !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) return null;

    const validRoles: RolUsuario[] = ['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA'];
    if (!validRoles.includes(parsed.rol as RolUsuario)) return null;

    return {
      userId: parsed.userId,
      email: parsed.email,
      rol: parsed.rol as RolUsuario,
      nombre: parsed.nombre,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function isHttpsRequest(c: Context<{ Bindings: Env; Variables: AppVars }>): boolean {
  const forwarded = c.req.header('x-forwarded-proto');
  if (forwarded) return forwarded.split(',')[0].trim().toLowerCase() === 'https';
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export async function issueSessionCookie(
  c: Context<{ Bindings: Env; Variables: AppVars }>,
  payload: Omit<SessionPayload, 'exp'>,
): Promise<string> {
  const secret = getSessionSecret(c.env);
  const token = await signSessionToken(payload, secret);
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
  return token;
}

export function clearSessionCookie(c: Context<{ Bindings: Env; Variables: AppVars }>): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
  });
}

export const sessionMiddleware: MiddlewareHandler<{ Bindings: Env; Variables: AppVars }> = async (
  c,
  next,
) => {
  const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawCookie) {
    c.set('user', null);
    await next();
    return;
  }
  try {
    const secret = getSessionSecret(c.env);
    const payload = await verifySessionToken(rawCookie, secret);
    if (!payload) {
      c.set('user', null);
      await next();
      return;
    }

    // Revocación en tiempo real: verificar si el usuario sigue activo y sincronizar su rol actual
    if (payload.userId > 0) {
      try {
        const dbUser = await c.env.DB.prepare(
          `SELECT rol, activo FROM usuarios WHERE id = ? LIMIT 1`,
        )
          .bind(payload.userId)
          .first<{ rol: RolUsuario; activo: number }>();

        if (!dbUser || dbUser.activo !== 1) {
          clearSessionCookie(c);
          c.set('user', null);
          await next();
          return;
        }
        payload.rol = dbUser.rol;
      } catch {
        // Si la tabla usuarios aún no existe (instalación inicial), permitimos sesión ADMIN local
        if (payload.rol !== 'ADMIN') {
          c.set('user', null);
          await next();
          return;
        }
      }
    }

    c.set('user', payload);
  } catch {
    c.set('user', null);
  }
  await next();
};

export function requireAuth(): MiddlewareHandler<{ Bindings: Env; Variables: AppVars }> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'No autenticado. Iniciá sesión para continuar.' }, 401);
    }
    await next();
  };
}

export function requireRoles(
  roles: RolUsuario[],
): MiddlewareHandler<{ Bindings: Env; Variables: AppVars }> {
  const allowed = new Set(roles);
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'No autenticado. Iniciá sesión para continuar.' }, 401);
    }
    const userRoles = await getUserRoles(c.env.DB, user.userId, user.rol);
    const isOnlyAuditoria = userRoles.length === 1 && userRoles[0] === 'AUDITORIA';
    if (isOnlyAuditoria && c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      return c.json(
        { error: 'El rol AUDITORIA es estrictamente de solo lectura.' },
        403,
      );
    }
    if (!userRoles.some((r) => allowed.has(r))) {
      return c.json(
        { error: 'Permisos insuficientes para realizar esta operación.' },
        403,
      );
    }
    await next();
  };
}

export async function ensureRbacTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS rbac_rol_permisos (
        rol TEXT NOT NULL CHECK (rol IN ('ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA')),
        permiso TEXT NOT NULL,
        habilitado INTEGER NOT NULL CHECK (habilitado IN (0, 1)),
        updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        PRIMARY KEY (rol, permiso)
      )`,
    )
    .run();
}

export async function ensureUserRbacTables(db: D1Database): Promise<void> {
  await ensureRbacTable(db);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS usuario_roles (
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        rol TEXT NOT NULL CHECK (rol IN ('ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        PRIMARY KEY (usuario_id, rol)
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS usuario_permisos (
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        permiso TEXT NOT NULL,
        habilitado INTEGER NOT NULL CHECK (habilitado IN (0, 1)),
        updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        PRIMARY KEY (usuario_id, permiso)
      )`,
    )
    .run();
}

export async function getUserRoles(
  db: D1Database,
  userId: number,
  primaryRole: RolUsuario,
): Promise<RolUsuario[]> {
  const roles = new Set<RolUsuario>([primaryRole]);
  if (userId > 0) {
    try {
      await ensureUserRbacTables(db);
      const { results } = await db
        .prepare(`SELECT rol FROM usuario_roles WHERE usuario_id = ?`)
        .bind(userId)
        .all<{ rol: RolUsuario }>();
      for (const row of results ?? []) {
        if (row.rol) roles.add(row.rol);
      }
    } catch {
      // Fallback al rol primario si la BD aún no fue inicializada
    }
  }
  return Array.from(roles);
}

export async function getEffectivePermissionsForRole(
  db: D1Database,
  rol: RolUsuario,
): Promise<Set<PermisoCodigo>> {
  await ensureRbacTable(db);
  const { results } = await db
    .prepare(`SELECT rol, permiso, habilitado FROM rbac_rol_permisos WHERE rol = ?`)
    .bind(rol)
    .all<RbacOverrideRow>();
  const matrix = mergeMatrixWithOverrides(results ?? []);
  const granted = new Set<PermisoCodigo>();
  const roleMap = matrix[rol];
  for (const code of ALL_PERMISO_CODIGOS) {
    if (roleMap[code]) granted.add(code);
  }
  return granted;
}

export async function getEffectivePermissionsForUser(
  db: D1Database,
  userId: number,
  primaryRole: RolUsuario,
): Promise<{ roles: RolUsuario[]; permisos: Set<PermisoCodigo> }> {
  await ensureUserRbacTables(db);
  const roles = await getUserRoles(db, userId, primaryRole);
  const { results: roleOverrides } = await db
    .prepare(`SELECT rol, permiso, habilitado FROM rbac_rol_permisos`)
    .all<RbacOverrideRow>();
  const matrix = mergeMatrixWithOverrides(roleOverrides ?? []);

  // Unión de permisos de todos los roles asignados al usuario
  const granted = new Set<PermisoCodigo>();
  for (const r of roles) {
    const roleMap = matrix[r];
    if (!roleMap) continue;
    for (const code of ALL_PERMISO_CODIGOS) {
      if (roleMap[code]) granted.add(code);
    }
  }

  // Overrides individuales por usuario (habilitado=1 otorga, habilitado=0 revoca)
  if (userId > 0) {
    const { results: userOverrides } = await db
      .prepare(`SELECT permiso, habilitado FROM usuario_permisos WHERE usuario_id = ?`)
      .bind(userId)
      .all<{ permiso: string; habilitado: number }>();
    for (const ov of userOverrides ?? []) {
      const perm = ov.permiso as PermisoCodigo;
      if (!PERMISO_BY_CODIGO.has(perm)) continue;
      if (ov.habilitado === 1) granted.add(perm);
      else granted.delete(perm);
    }
  }

  // Guardrails invariables:
  // 1) Si el usuario posee rol ADMIN, no puede perder permisos anti-lockout
  if (roles.includes('ADMIN')) {
    for (const locked of ADMIN_LOCKED_PERMISSIONS) {
      granted.add(locked);
    }
  }
  // 2) Si el usuario es exclusivamente AUDITORIA, jamás puede ejecutar mutaciones
  if (roles.length === 1 && roles[0] === 'AUDITORIA') {
    for (const code of ALL_PERMISO_CODIGOS) {
      const def = PERMISO_BY_CODIGO.get(code);
      if (def?.esMutacion) granted.delete(code);
    }
  }

  return { roles, permisos: granted };
}

export function requirePermission(
  permiso: PermisoCodigo,
): MiddlewareHandler<{ Bindings: Env; Variables: AppVars }> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'No autenticado. Iniciá sesión para continuar.' }, 401);
    }
    const { permisos: effective } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    if (!effective.has(permiso)) {
      return c.json(
        {
          error: `Permiso insuficiente (${permiso}). Consultá la matriz RBAC o permisos individuales con Administración.`,
          permisoRequerido: permiso,
        },
        403,
      );
    }
    await next();
  };
}

export function requireAnyPermission(
  permisos: PermisoCodigo[],
): MiddlewareHandler<{ Bindings: Env; Variables: AppVars }> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'No autenticado. Iniciá sesión para continuar.' }, 401);
    }
    const { permisos: effective } = await getEffectivePermissionsForUser(
      c.env.DB,
      user.userId,
      user.rol,
    );
    if (!permisos.some((p) => effective.has(p))) {
      return c.json(
        {
          error: 'Permisos insuficientes para realizar esta operación.',
          permisosRequeridos: permisos,
        },
        403,
      );
    }
    await next();
  };
}

export const rejectAuditoriaMutations: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVars;
}> = async (c, next) => {
  const user = c.get('user');
  const method = c.req.method.toUpperCase();
  if (
    user?.rol === 'AUDITORIA' &&
    method !== 'GET' &&
    method !== 'HEAD' &&
    method !== 'OPTIONS' &&
    c.req.path !== '/api/auth/logout' &&
    c.req.path !== '/api/auth/demo-login'
  ) {
    const roles = await getUserRoles(c.env.DB, user.userId, user.rol);
    if (roles.length === 1 && roles[0] === 'AUDITORIA') {
      return c.json(
        { error: 'Acceso denegado: la cuenta de AUDITORIA es estrictamente de solo lectura.' },
        403,
      );
    }
  }
  await next();
};

interface DbUsuarioRow {
  id: number;
  email: string;
  nombre: string;
  rol: RolUsuario;
  activo: number;
}

const demoLoginSchema = z.object({
  email: z.string().email().max(180),
});

function resolveGoogleRedirectUri(c: Context<{ Bindings: Env; Variables: AppVars }>): string {
  const configured = c.env.GOOGLE_REDIRECT_URI?.trim();
  if (configured) return configured;
  const origin = new URL(c.req.url).origin;
  return `${origin}/api/auth/google/callback`;
}

const localAdminLoginSchema = z.object({
  email: z.string().trim().min(3).max(180),
  password: z.string().min(4).max(200),
});

const LOCAL_ADMIN_DEFAULT_EMAIL = 'admin.local@isettrelew.edu.ar';
const LOCAL_ADMIN_BOOTSTRAP_PASS = 'siga820-admin';
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_FAILURES = 5;
const failedAdminLogins = new Map<string, { count: number; resetAt: number }>();

async function verifyPbkdf2Hash(password: string, encoded: string): Promise<boolean> {
  // Formato: pbkdf2:<iterations>:<saltHex>:<hashHex>
  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 10000) return false;
  const fromHex = (hex: string): Uint8Array | null => {
    if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  };
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!salt || !expected) return false;
  const keyMat = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: salt.slice().buffer, iterations, hash: 'SHA-256' },
      keyMat,
      expected.byteLength * 8,
    ),
  );
  return timingSafeEqual(derived, expected);
}

async function verifyLocalAdminCredentials(
  email: string,
  password: string,
  env: Env,
): Promise<{ valid: boolean; usingDefaultPassword: boolean; adminEmail: string }> {
  const adminEmail = (env.LOCAL_ADMIN_EMAIL?.trim() || LOCAL_ADMIN_DEFAULT_EMAIL).toLowerCase();
  if (email.trim().toLowerCase() !== adminEmail) {
    return { valid: false, usingDefaultPassword: false, adminEmail };
  }

  const configuredHash = env.LOCAL_ADMIN_PASSWORD_HASH?.trim();
  if (configuredHash) {
    const ok = await verifyPbkdf2Hash(password, configuredHash);
    return { valid: ok, usingDefaultPassword: false, adminEmail };
  }

  const configuredPass = env.LOCAL_ADMIN_PASSWORD?.trim();
  const expectedPass = configuredPass || LOCAL_ADMIN_BOOTSTRAP_PASS;
  const usingDefaultPassword = !configuredPass;
  const a = await crypto.subtle.digest('SHA-256', textEncoder.encode(password));
  const b = await crypto.subtle.digest('SHA-256', textEncoder.encode(expectedPass));
  const valid = timingSafeEqual(new Uint8Array(a), new Uint8Array(b));
  return { valid, usingDefaultPassword, adminEmail };
}

export function registerAuthRoutes(app: Hono<{ Bindings: Env; Variables: AppVars }>): void {
  // GET /api/auth/me
  app.get('/api/auth/me', async (c) => {
    const user = c.get('user');
    const authMode = getAuthMode(c.env);
    if (!user) {
      return c.json({ authenticated: false, authMode, user: null }, 200);
    }
    let permisos: string[];
    let roles: RolUsuario[] = [user.rol];
    try {
      const eff = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
      roles = eff.roles;
      permisos = Array.from(eff.permisos);
    } catch {
      permisos = user.rol === 'ADMIN' ? [...ALL_PERMISO_CODIGOS] : [];
    }
    let planesCoordinados: Array<{ planId: number; planCodigo: string; planNombre: string }> = [];
    if (user.userId > 0) {
      try {
        const coordRes = await c.env.DB.prepare(
          `SELECT cc.plan_id, p.codigo AS plan_codigo, p.nombre_corto AS plan_nombre
           FROM coordinadores_carrera cc
           JOIN planes_estudio p ON p.id = cc.plan_id
           WHERE cc.usuario_id = ? AND cc.activo = 1
           ORDER BY p.nombre_corto ASC`,
        )
          .bind(user.userId)
          .all();
        planesCoordinados = ((coordRes.results ?? []) as Array<Record<string, unknown>>).map((r) => ({
          planId: Number(r.plan_id),
          planCodigo: String(r.plan_codigo),
          planNombre: String(r.plan_nombre),
        }));
      } catch {
        planesCoordinados = [];
      }
    }
    return c.json({
      authenticated: true,
      authMode,
      user: {
        id: user.userId,
        userId: user.userId,
        email: user.email,
        rol: user.rol,
        roles,
        nombre: user.nombre,
        readOnly: roles.length === 1 && roles[0] === 'AUDITORIA',
        permisos,
        planesCoordinados,
      },
    });
  });

  // POST /api/auth/admin-local-login (acceso local de administrador independiente de Google SSO)
  app.post('/api/auth/admin-local-login', async (c) => {
    const ip =
      c.req.header('cf-connecting-ip') ??
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
      'local';
    const now = Date.now();
    const rate = failedAdminLogins.get(ip);
    if (rate && rate.resetAt > now && rate.count >= RATE_LIMIT_MAX_FAILURES) {
      c.env.SYSTEM_OPS?.writeSystemLog('warn', 'LOCAL_ADMIN_RATE_LIMITED', { ip });
      return c.json(
        { error: 'Demasiados intentos fallidos. Esperá 15 minutos antes de reintentar.' },
        429,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = localAdminLoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Ingresá usuario/correo y contraseña válidos.' }, 400);
    }

    const check = await verifyLocalAdminCredentials(
      parsed.data.email,
      parsed.data.password,
      c.env,
    );
    if (!check.valid) {
      const nextCount = rate && rate.resetAt > now ? rate.count + 1 : 1;
      failedAdminLogins.set(ip, { count: nextCount, resetAt: now + RATE_LIMIT_WINDOW_MS });
      c.env.SYSTEM_OPS?.writeSystemLog('warn', 'LOCAL_ADMIN_LOGIN_FAILED', {
        ip,
        email: parsed.data.email,
        attempts: nextCount,
      });
      return c.json({ error: 'Credenciales de administrador local inválidas.' }, 401);
    }

    failedAdminLogins.delete(ip);

    // Resolver o registrar usuario en DB (si la DB ya está creada)
    let userId = 0;
    const nombre = 'Administrador Local (SIGA 820)';
    let permisos: string[] = [...ALL_PERMISO_CODIGOS];

    try {
      const existing = await c.env.DB.prepare(
        `SELECT id, nombre, rol, activo FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
      )
        .bind(check.adminEmail)
        .first<DbUsuarioRow>();

      if (existing) {
        userId = existing.id;
      } else {
        const ins = await c.env.DB.prepare(
          `INSERT INTO usuarios (email, nombre, rol, activo) VALUES (?, ?, 'ADMIN', 1)`,
        )
          .bind(check.adminEmail, nombre)
          .run();
        userId = Number(ins.meta.last_row_id);
      }
      permisos = Array.from(await getEffectivePermissionsForRole(c.env.DB, 'ADMIN'));
      await c.env.DB.prepare(
        `INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle_json, ip_o_origen)
         VALUES (?, 'LOGIN_ADMIN_LOCAL', 'usuarios', ?, ?, ?)`,
      )
        .bind(
          userId || null,
          String(userId),
          JSON.stringify({ email: check.adminEmail, usingDefaultPassword: check.usingDefaultPassword }),
          ip,
        )
        .run();
    } catch {
      // La DB puede no estar inicializada aún: permitimos ingresar al asistente de instalación
      userId = 0;
    }

    await issueSessionCookie(c, {
      userId,
      email: check.adminEmail,
      rol: 'ADMIN',
      nombre,
    });

    c.env.SYSTEM_OPS?.writeSystemLog('info', 'LOCAL_ADMIN_LOGIN_OK', {
      ip,
      email: check.adminEmail,
      usingDefaultPassword: check.usingDefaultPassword,
    });

    return c.json({
      ok: true,
      usingDefaultPassword: check.usingDefaultPassword,
      user: {
        id: userId,
        userId,
        email: check.adminEmail,
        rol: 'ADMIN' as RolUsuario,
        nombre,
        readOnly: false,
        permisos,
      },
    });
  });

  // POST /api/auth/logout
  app.post('/api/auth/logout', (c) => {
    clearSessionCookie(c);
    return c.json({ ok: true });
  });

  // GET /api/auth/demo-users (solo AUTH_MODE === 'demo')
  app.get('/api/auth/demo-users', async (c) => {
    if (getAuthMode(c.env) !== 'demo') {
      return c.json({ error: 'Modo demo deshabilitado en este entorno.' }, 404);
    }
    const { results } = await c.env.DB.prepare(
      `SELECT id, email, nombre, rol
       FROM usuarios
       WHERE activo = 1
       ORDER BY CASE rol
         WHEN 'ADMIN' THEN 1
         WHEN 'SECRETARIA' THEN 2
         WHEN 'DOCENTE' THEN 3
         WHEN 'ESTUDIANTE' THEN 4
         WHEN 'AUDITORIA' THEN 5
         ELSE 6
       END, id ASC`,
    ).all<Pick<DbUsuarioRow, 'id' | 'email' | 'nombre' | 'rol'>>();

    // Prioriza mostrar al menos un representante de cada rol (y conserva adicionales si existen)
    const users = results ?? [];
    return c.json({ authMode: 'demo', users });
  });

  // POST /api/auth/demo-login (solo AUTH_MODE === 'demo')
  app.post('/api/auth/demo-login', async (c) => {
    if (getAuthMode(c.env) !== 'demo') {
      return c.json({ error: 'Modo demo deshabilitado en este entorno.' }, 404);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = demoLoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Correo electrónico inválido.' }, 400);
    }
    const email = parsed.data.email.trim().toLowerCase();

    const row = await c.env.DB.prepare(
      `SELECT id, email, nombre, rol, activo FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
    )
      .bind(email)
      .first<DbUsuarioRow>();

    if (!row || !row.activo) {
      return c.json({ error: 'Usuario demo no encontrado o inactivo.' }, 404);
    }

    if (!isEmailAllowed(row.email, c.env)) {
      return c.json(
        { error: 'El dominio o correo electrónico no está autorizado por la política institucional.' },
        403,
      );
    }

    await issueSessionCookie(c, {
      userId: row.id,
      email: row.email,
      rol: row.rol,
      nombre: row.nombre,
    });

    const eff = await getEffectivePermissionsForUser(c.env.DB, row.id, row.rol);
    const permisos = Array.from(eff.permisos);

    return c.json({
      ok: true,
      user: {
        id: row.id,
        userId: row.id,
        email: row.email,
        rol: row.rol,
        roles: eff.roles,
        nombre: row.nombre,
        readOnly: eff.roles.length === 1 && eff.roles[0] === 'AUDITORIA',
        permisos,
      },
    });
  });

  // GET /api/auth/google/start
  app.get('/api/auth/google/start', (c) => {
    const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
      return c.json(
        {
          error:
            'Google OAuth no está configurado (falta GOOGLE_CLIENT_ID). Usá modo demo o configurá las credenciales.',
        },
        503,
      );
    }

    const state = generateRandomState();
    setCookie(c, OAUTH_STATE_COOKIE_NAME, state, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c),
      path: '/',
      maxAge: OAUTH_STATE_TTL_SECONDS,
    });

    const redirectUri = resolveGoogleRedirectUri(c);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile https://www.googleapis.com/auth/calendar.app.created',
      state,
      // Obliga a Chrome/Android a mostrar selector de cuentas (evita conflicto con @gmail.com personal)
      prompt: 'select_account',
      access_type: 'offline',
      include_granted_scopes: 'true',
    });

    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
  });

  // GET /api/auth/google/callback
  app.get('/api/auth/google/callback', async (c) => {
    const errorParam = c.req.query('error');
    if (errorParam) {
      return c.redirect(`/?authError=${encodeURIComponent(errorParam)}`, 302);
    }

    const code = c.req.query('code');
    const state = c.req.query('state');
    const storedState = getCookie(c, OAUTH_STATE_COOKIE_NAME);

    deleteCookie(c, OAUTH_STATE_COOKIE_NAME, { path: '/' });

    if (!code || !state || !storedState) {
      return c.json({ error: 'Estado OAuth inválido o ausente.' }, 400);
    }

    const stateBytes = textEncoder.encode(state);
    const storedBytes = textEncoder.encode(storedState);
    if (!timingSafeEqual(stateBytes, storedBytes)) {
      return c.json({ error: 'Verificación CSRF de OAuth fallida.' }, 403);
    }

    const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return c.json({ error: 'Credenciales de Google OAuth no configuradas.' }, 503);
    }

    const redirectUri = resolveGoogleRedirectUri(c);

    // 1) Intercambiar code por access_token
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

    if (!tokenRes.ok) {
      return c.json({ error: 'No se pudo completar el intercambio OAuth con Google.' }, 502);
    }

    const tokenData = (await tokenRes.json().catch(() => null)) as {
      access_token?: string;
      refresh_token?: string;
    } | null;

    if (!tokenData?.access_token) {
      return c.json({ error: 'Respuesta de token OAuth sin access_token.' }, 502);
    }

    // 2) Leer userinfo verificado de Google
    const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!userInfoRes.ok) {
      return c.json({ error: 'No se pudo obtener el perfil de usuario desde Google.' }, 502);
    }

    const profile = (await userInfoRes.json().catch(() => null)) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
    } | null;

    if (!profile?.email || !profile.email_verified) {
      return c.json(
        { error: 'La cuenta de Google no posee un correo electrónico verificado.' },
        403,
      );
    }

    const email = profile.email.trim().toLowerCase();
    if (!isEmailAllowed(email, c.env)) {
      return c.json(
        {
          error:
            'Cuenta no autorizada. Ingresá con tu correo institucional @isettrelew.edu.ar o una cuenta habilitada.',
        },
        403,
      );
    }

    // 3) Cargar o registrar usuario en D1
    let user = await c.env.DB.prepare(
      `SELECT id, email, nombre, rol, activo FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
    )
      .bind(email)
      .first<DbUsuarioRow>();

    if (!user) {
      const displayName = (profile.name?.trim() || email.split('@')[0]).slice(0, 120);
      const defaultRole: RolUsuario =
        email === 'isfd820@chubut.edu.ar' ? 'AUDITORIA' : 'ESTUDIANTE';

      const insertRes = await c.env.DB.prepare(
        `INSERT INTO usuarios (email, nombre, rol, activo) VALUES (?, ?, ?, 1)`,
      )
        .bind(email, displayName, defaultRole)
        .run();

      const insertedId = Number(insertRes.meta.last_row_id);
      user = {
        id: insertedId,
        email,
        nombre: displayName,
        rol: defaultRole,
        activo: 1,
      };
    }

    if (!user.activo) {
      return c.json({ error: 'Tu usuario se encuentra deshabilitado. Contactá a Secretaría.' }, 403);
    }

    await issueSessionCookie(c, {
      userId: user.id,
      email: user.email,
      rol: user.rol,
      nombre: user.nombre,
    });

    // Integración automática en 1 clic con Google Calendar del usuario Workspace:
    // crea "SIGA 820 — ISET N° 820" y sincroniza clases/exámenes/alertas directo a su celular.
    if (user.rol !== 'AUDITORIA' && tokenData.access_token) {
      try {
        await ensureGoogleCalendarSyncTable(c.env.DB);
        const prevSync = await c.env.DB.prepare(
          `SELECT refresh_token, calendar_id, alarma_minutos FROM google_calendar_sync WHERE usuario_id = ? LIMIT 1`,
        )
          .bind(user.id)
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
            user.id,
            user.email,
            encryptedRefresh ?? prevSync?.refresh_token ?? null,
            prevSync?.calendar_id ?? null,
            prevSync?.alarma_minutos ?? 30,
          )
          .run();

        await syncUserGoogleCalendar(c.env, user.id, tokenData.access_token);
      } catch {
        // No bloquear el login si la API de Calendar aún no fue habilitada en Google Cloud
      }
    }

    return c.redirect('/', 302);
  });
}

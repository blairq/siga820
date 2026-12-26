import type { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { generateRandomState, requireRoles } from './auth';
import { getAuthMode, type AppVars, type Env } from './env';
import { SECURITY_LIMITS } from './file-security';
import {
  DRIVE_SUBFOLDERS,
  ensureDriveFolder,
  ensureDriveFolderTree,
  refreshGoogleAccessToken,
  type GoogleDriveConnection,
} from './gdrive-client';
import {
  decryptSecretToken,
  encryptSecretToken,
  timingSafeEqualStrings,
} from './token-crypto';

const DRIVE_OAUTH_STATE_COOKIE = 'siga820_drive_oauth_state';
const DRIVE_CONFIG_KEY = 'google_drive_connection';
const DEFAULT_HOME_FOLDER_NAME = 'SIGA 820 - Home';

const fuseConfigSchema = z.object({
  path: z.string().trim().min(1).max(500),
});

const initSystemSchema = z.object({
  seedDemo: z.boolean().optional().default(true),
});

const googleOAuthConfigSchema = z.object({
  clientId: z.string().trim().min(10).max(240),
  clientSecret: z.string().trim().min(6).max(240),
});

const REQUIRED_CORE_TABLES = [
  'usuarios',
  'planes_estudio',
  'materias',
  'estudiantes',
  'programas_materia',
  'catedra_documentos',
  'documentos_portal',
  'calendario_academico',
  'catedra_horarios',
  'rbac_rol_permisos',
] as const;

async function ensureConfigTable(db: D1Database): Promise<void> {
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

async function loadDriveConnection(db: D1Database): Promise<GoogleDriveConnection> {
  const empty: GoogleDriveConnection = {
    connected: false,
    mode: 'none',
    email: null,
    refreshToken: null,
    rootFolderId: null,
    rootFolderName: DEFAULT_HOME_FOLDER_NAME,
    webViewLink: null,
    connectedAt: null,
  };
  try {
    await ensureConfigTable(db);
    const row = await db
      .prepare(`SELECT valor_json FROM sistema_config WHERE clave = ? LIMIT 1`)
      .bind(DRIVE_CONFIG_KEY)
      .first<{ valor_json: string }>();
    if (!row) return empty;
    const parsed = JSON.parse(row.valor_json) as Partial<GoogleDriveConnection>;
    return {
      ...empty,
      ...parsed,
    };
  } catch {
    return empty;
  }
}

async function saveDriveConnection(db: D1Database, conn: GoogleDriveConnection): Promise<void> {
  await ensureConfigTable(db);
  await db
    .prepare(
      `INSERT INTO sistema_config (clave, valor_json, updated_at)
       VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
       ON CONFLICT(clave) DO UPDATE SET
         valor_json = excluded.valor_json,
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
    )
    .bind(DRIVE_CONFIG_KEY, JSON.stringify(conn))
    .run();
}

async function inspectDbStatus(db: D1Database): Promise<{
  dbReady: boolean;
  missingTables: string[];
  planesCount: number;
  usuariosCount: number;
}> {
  try {
    const res = await db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all<{ name: string }>();
    const existing = new Set((res.results ?? []).map((r) => r.name));
    const missingTables = REQUIRED_CORE_TABLES.filter((t) => !existing.has(t));

    let planesCount = 0;
    let usuariosCount = 0;
    if (existing.has('planes_estudio')) {
      const p = await db.prepare(`SELECT COUNT(*) AS c FROM planes_estudio`).first<{ c: number }>();
      planesCount = p?.c ?? 0;
    }
    if (existing.has('usuarios')) {
      const u = await db.prepare(`SELECT COUNT(*) AS c FROM usuarios`).first<{ c: number }>();
      usuariosCount = u?.c ?? 0;
    }

    return {
      dbReady: missingTables.length === 0 && planesCount > 0,
      missingTables,
      planesCount,
      usuariosCount,
    };
  } catch {
    return {
      dbReady: false,
      missingTables: [...REQUIRED_CORE_TABLES],
      planesCount: 0,
      usuariosCount: 0,
    };
  }
}

export function registerSetupRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  // GET /api/admin/setup/status
  app.get('/api/admin/setup/status', requireRoles(['ADMIN']), async (c) => {
    const [dbStatus, driveConn] = await Promise.all([
      inspectDbStatus(c.env.DB),
      loadDriveConnection(c.env.DB),
    ]);
    const sys = c.env.SYSTEM_OPS;
    const usingDefaultAdminPassword =
      !c.env.LOCAL_ADMIN_PASSWORD?.trim() && !c.env.LOCAL_ADMIN_PASSWORD_HASH?.trim();
    const configuredOAuth = Boolean(
      c.env.GOOGLE_CLIENT_ID?.trim() && c.env.GOOGLE_CLIENT_SECRET?.trim(),
    );

    const googleDrivePublic = {
      configuredOAuth,
      authMode: getAuthMode(c.env),
      connected: driveConn.connected,
      mode: driveConn.mode,
      email: driveConn.email,
      rootFolderId: driveConn.rootFolderId,
      rootFolderName: driveConn.rootFolderName,
      webViewLink: driveConn.webViewLink,
      connectedAt: driveConn.connectedAt,
      requiredDirs: [...DRIVE_SUBFOLDERS],
    };

    if (!sys) {
      const storageReady = driveConn.connected || Boolean(c.env.DOCS_BUCKET);
      return c.json({
        runtime: 'cloudflare-worker',
        installed: dbStatus.dbReady && storageReady,
        usingDefaultAdminPassword,
        db: dbStatus,
        googleDrive: googleDrivePublic,
        fuse: {
          configuredPath: null,
          exists: Boolean(c.env.DOCS_BUCKET),
          writable: Boolean(c.env.DOCS_BUCKET),
          isFuseOrCloudMount: Boolean(c.env.DOCS_BUCKET),
          dirsReady: Boolean(c.env.DOCS_BUCKET),
          missingDirs: [],
          requiredDirs: [...DRIVE_SUBFOLDERS],
          tmpFilesCount: 0,
          error: null,
        },
        securityLimits: SECURITY_LIMITS,
      });
    }

    const fuse = await sys.getFuseStatus();
    const storageReady = driveConn.connected || (fuse.writable && fuse.dirsReady);
    const installed = dbStatus.dbReady && storageReady;

    return c.json({
      runtime: sys.runtime,
      installed,
      usingDefaultAdminPassword,
      db: dbStatus,
      googleDrive: googleDrivePublic,
      fuse,
      securityLimits: SECURITY_LIMITS,
    });
  });

  // POST /api/admin/setup/google-oauth-config (guardar Client ID/Secret desde la GUI)
  app.post('/api/admin/setup/google-oauth-config', requireRoles(['ADMIN']), async (c) => {
    if (!c.env.SYSTEM_OPS?.saveGoogleOAuthCredentials) {
      return c.json(
        { error: 'Configurá GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET mediante `wrangler secret put`.' },
        400,
      );
    }
    const body = await c.req.json().catch(() => null);
    const parsed = googleOAuthConfigSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Client ID o Client Secret de Google inválidos.' }, 400);
    }
    await c.env.SYSTEM_OPS.saveGoogleOAuthCredentials(
      parsed.data.clientId,
      parsed.data.clientSecret,
    );
    return c.json({ ok: true });
  });

  // GET /api/admin/setup/google-drive/start (abre ventana de Google para conectar Drive)
  app.get('/api/admin/setup/google-drive/start', requireRoles(['ADMIN']), (c) => {
    const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return c.redirect('/?setup=missing_oauth', 302);
    }

    const state = generateRandomState();
    const origin = new URL(c.req.url).origin;
    const isHttps = origin.startsWith('https://');
    setCookie(c, DRIVE_OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps,
      path: '/',
      maxAge: 600,
    });

    const redirectUri = `${origin}/api/admin/setup/google-drive/callback`;
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile https://www.googleapis.com/auth/drive.file',
      state,
      access_type: 'offline',
      prompt: 'select_account consent',
      include_granted_scopes: 'true',
    });

    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
  });

  // GET /api/admin/setup/google-drive/callback (autoconfigura carpeta Home en Drive y guarda link)
  app.get('/api/admin/setup/google-drive/callback', requireRoles(['ADMIN']), async (c) => {
    const errorParam = c.req.query('error');
    if (errorParam) {
      return c.redirect(`/?setup=drive_error&msg=${encodeURIComponent(errorParam)}`, 302);
    }

    const code = c.req.query('code');
    const state = c.req.query('state');
    const storedState = getCookie(c, DRIVE_OAUTH_STATE_COOKIE);
    deleteCookie(c, DRIVE_OAUTH_STATE_COOKIE, { path: '/' });

    if (!code || !state || !storedState || !timingSafeEqualStrings(state, storedState)) {
      return c.redirect('/?setup=drive_error&msg=Estado+OAuth+invalido', 302);
    }

    const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return c.redirect('/?setup=missing_oauth', 302);
    }

    const origin = new URL(c.req.url).origin;
    const redirectUri = `${origin}/api/admin/setup/google-drive/callback`;

    try {
      // 1. Intercambiar code por tokens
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
        throw new Error(`Error OAuth token (${tokenRes.status})`);
      }
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
      };
      if (!tokenData.access_token) {
        throw new Error('Google no devolvió access_token.');
      }

      // 2. Obtener email de la cuenta conectada
      const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = (await infoRes.json().catch(() => ({}))) as { email?: string };
      const email = profile.email ?? c.get('user')?.email ?? 'google-drive@isettrelew.edu.ar';

      // 3. Autoconfigurar carpeta Home ("SIGA 820 - Home") y subcarpetas en Google Drive
      const homeFolder = await ensureDriveFolder(
        tokenData.access_token,
        DEFAULT_HOME_FOLDER_NAME,
        null,
      );
      await ensureDriveFolderTree(tokenData.access_token, homeFolder.id);

      const prev = await loadDriveConnection(c.env.DB);
      const encryptedRefresh = tokenData.refresh_token
        ? await encryptSecretToken(tokenData.refresh_token, c.env)
        : prev.refreshToken ?? null;
      await saveDriveConnection(c.env.DB, {
        connected: true,
        mode: 'google-drive',
        email,
        refreshToken: encryptedRefresh,
        rootFolderId: homeFolder.id,
        rootFolderName: homeFolder.name,
        webViewLink: homeFolder.webViewLink,
        connectedAt: new Date().toISOString(),
      });

      c.env.SYSTEM_OPS?.writeSystemLog('info', 'GOOGLE_DRIVE_AUTOCONFIGURED', {
        email,
        rootFolderId: homeFolder.id,
        webViewLink: homeFolder.webViewLink,
      });

      return c.redirect('/?setup=drive_connected', 302);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error conectando Google Drive';
      c.env.SYSTEM_OPS?.writeSystemLog('error', 'GOOGLE_DRIVE_CONNECT_ERROR', { error: msg });
      return c.redirect(`/?setup=drive_error&msg=${encodeURIComponent(msg)}`, 302);
    }
  });

  // POST /api/admin/setup/google-drive/demo-connect (simula conexión en modo demo)
  app.post('/api/admin/setup/google-drive/demo-connect', requireRoles(['ADMIN']), async (c) => {
    if (getAuthMode(c.env) !== 'demo') {
      return c.json({ error: 'Disponible solo en modo demo.' }, 403);
    }
    const user = c.get('user')!;
    const demoLink = 'https://drive.google.com/drive/my-drive';
    const conn: GoogleDriveConnection = {
      connected: true,
      mode: 'demo-drive',
      email: user.email,
      refreshToken: null,
      rootFolderId: 'demo-siga820-home',
      rootFolderName: DEFAULT_HOME_FOLDER_NAME,
      webViewLink: demoLink,
      connectedAt: new Date().toISOString(),
    };
    await saveDriveConnection(c.env.DB, conn);
    c.env.SYSTEM_OPS?.writeSystemLog('info', 'GOOGLE_DRIVE_DEMO_CONNECTED', {
      email: conn.email,
      webViewLink: demoLink,
    });
    return c.json({ ok: true, googleDrive: conn });
  });

  // POST /api/admin/setup/google-drive/disconnect
  app.post('/api/admin/setup/google-drive/disconnect', requireRoles(['ADMIN']), async (c) => {
    await saveDriveConnection(c.env.DB, {
      connected: false,
      mode: 'none',
      email: null,
      refreshToken: null,
      rootFolderId: null,
      rootFolderName: DEFAULT_HOME_FOLDER_NAME,
      webViewLink: null,
      connectedAt: null,
    });
    c.env.SYSTEM_OPS?.writeSystemLog('info', 'GOOGLE_DRIVE_DISCONNECTED', {});
    return c.json({ ok: true });
  });

  // GET /api/admin/setup/detect-drives
  app.get('/api/admin/setup/detect-drives', requireRoles(['ADMIN']), async (c) => {
    if (!c.env.SYSTEM_OPS) {
      return c.json({ drives: [], runtime: 'cloudflare-worker' });
    }
    const drives = await c.env.SYSTEM_OPS.detectMountedDrives();
    return c.json({ drives, runtime: c.env.SYSTEM_OPS.runtime });
  });

  // POST /api/admin/setup/fuse
  app.post('/api/admin/setup/fuse', requireRoles(['ADMIN']), async (c) => {
    if (!c.env.SYSTEM_OPS) {
      return c.json(
        { error: 'La configuración FUSE solo está disponible en el entorno Workspace/Node local.' },
        400,
      );
    }
    const body = await c.req.json().catch(() => null);
    const parsed = fuseConfigSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Indicá una ruta válida para el montaje FUSE.' }, 400);
    }

    const result = await c.env.SYSTEM_OPS.configureFusePath(parsed.data.path);
    if (!result.ok) {
      return c.json({ error: result.error, fuse: result.status }, 400);
    }

    return c.json({ ok: true, fuse: result.status });
  });

  // POST /api/admin/setup/initialize
  app.post('/api/admin/setup/initialize', requireRoles(['ADMIN']), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = initSystemSchema.safeParse(body);
    const seedDemo = parsed.success ? parsed.data.seedDemo : true;

    const driveConn = await loadDriveConnection(c.env.DB);
    let driveFoldersCreated: string[] = [];

    // Si Google Drive real está conectado, aseguramos el árbol de subcarpetas en la nube
    if (
      driveConn.connected &&
      driveConn.mode === 'google-drive' &&
      driveConn.refreshToken &&
      driveConn.rootFolderId &&
      c.env.GOOGLE_CLIENT_ID &&
      c.env.GOOGLE_CLIENT_SECRET
    ) {
      const plainRefresh = await decryptSecretToken(driveConn.refreshToken, c.env);
      if (plainRefresh) {
        const accessToken = await refreshGoogleAccessToken({
          clientId: c.env.GOOGLE_CLIENT_ID,
          clientSecret: c.env.GOOGLE_CLIENT_SECRET,
          refreshToken: plainRefresh,
        });
        driveFoldersCreated = await ensureDriveFolderTree(accessToken, driveConn.rootFolderId);
      }
    }

    if (!c.env.SYSTEM_OPS) {
      const dbStatus = await inspectDbStatus(c.env.DB);
      return c.json({
        ok: true,
        createdDirs: driveFoldersCreated,
        migrationsApplied: [],
        seededPlanes: dbStatus.planesCount,
        seededDemo: false,
        db: dbStatus,
        installed: dbStatus.dbReady && driveConn.connected,
      });
    }

    const result = await c.env.SYSTEM_OPS.initializeDatabaseAndDirs({ seedDemo });
    if (!result.ok && !driveConn.connected) {
      return c.json({ error: result.error }, 400);
    }

    const [dbStatus, fuse] = await Promise.all([
      inspectDbStatus(c.env.DB),
      c.env.SYSTEM_OPS.getFuseStatus(),
    ]);

    return c.json({
      ...result,
      ok: true,
      createdDirs:
        driveFoldersCreated.length > 0 ? driveFoldersCreated : result.createdDirs,
      db: dbStatus,
      fuse,
      installed: dbStatus.dbReady && (driveConn.connected || (fuse.writable && fuse.dirsReady)),
    });
  });

  // POST /api/admin/setup/cleanup-tmp
  app.post('/api/admin/setup/cleanup-tmp', requireRoles(['ADMIN']), async (c) => {
    if (!c.env.SYSTEM_OPS) {
      return c.json({ ok: true, removedFiles: 0, freedBytes: 0 });
    }
    const result = await c.env.SYSTEM_OPS.cleanupTempFiles();
    return c.json({ ok: true, ...result });
  });

  // GET /api/admin/setup/logs
  app.get('/api/admin/setup/logs', requireRoles(['ADMIN']), async (c) => {
    const limit = Math.min(200, Math.max(10, Number.parseInt(c.req.query('limit') ?? '80', 10) || 80));
    const systemLogs = c.env.SYSTEM_OPS ? await c.env.SYSTEM_OPS.readSystemLogs(limit) : [];
    return c.json({ logs: systemLogs });
  });
}

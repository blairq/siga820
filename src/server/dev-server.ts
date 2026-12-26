import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createNodeD1Database } from '../db/node-d1-adapter';
import { seedDemoData } from '../db/seed';
import { createApp } from '../worker/app';
import type { Env } from '../worker/env';
import { createFsR2Bucket } from './fs-r2-adapter';
import { createNodeSystemOps, REQUIRED_DRIVE_DIRS } from './system-ops';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, '.data');
const DB_PATH = path.join(DATA_DIR, 'siga820.sqlite');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'src/db/migrations');
const DIST_CLIENT_DIR = path.join(ROOT_DIR, 'dist/client');

const isPreview = process.argv.includes('--preview');
const port = Number.parseInt(process.env.PORT ?? '8787', 10) || 8787;
const httpsPort = Number.parseInt(process.env.HTTPS_PORT ?? '8443', 10) || 8443;

function getLanIpv4Addresses(): string[] {
  const ips: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) ips.push(info.address);
    }
  }
  return ips;
}

function ensureSelfSignedLanCert(): { key: string; cert: string; ips: string[] } | null {
  try {
    const certDir = path.join(DATA_DIR, 'certs');
    fs.mkdirSync(certDir, { recursive: true });
    const keyPath = path.join(certDir, 'siga820-lan.key');
    const certPath = path.join(certDir, 'siga820-lan.crt');
    const ips = getLanIpv4Addresses();
    const sanEntries = ['DNS:localhost', 'IP:127.0.0.1', ...ips.map((ip) => `IP:${ip}`)].join(',');

    if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-sha256',
          '-days',
          '365',
          '-nodes',
          '-keyout',
          keyPath,
          '-out',
          certPath,
          '-subj',
          '/CN=SIGA 820 Local LAN/O=ISET 820 Trelew',
          '-addext',
          `subjectAltName=${sanEntries}`,
        ],
        { stdio: 'ignore' },
      );
    }
    return {
      key: fs.readFileSync(keyPath, 'utf-8'),
      cert: fs.readFileSync(certPath, 'utf-8'),
      ips,
    };
  } catch {
    return null;
  }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function loadLocalDevVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  // Carga primero .dev.vars y luego .env (así .env tiene prioridad sobre .dev.vars)
  for (const filename of ['.dev.vars', '.env']) {
    const varsPath = path.join(ROOT_DIR, filename);
    if (!fs.existsSync(varsPath)) continue;
    const content = fs.readFileSync(varsPath, 'utf-8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (val !== '') vars[key] = val;
    }
  }
  return vars;
}

function createStaticAssetFetcher(distDir: string): Fetcher {
  const resolvedBase = path.resolve(distDir);
  return {
    async fetch(input: RequestInfo | URL): Promise<Response> {
      const reqUrl = typeof input === 'string' ? new URL(input) : input instanceof URL ? input : new URL(input.url);
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === '/' || relPath === '') relPath = '/index.html';

      const candidate = path.resolve(resolvedBase, `.${relPath}`);
      if (
        candidate.startsWith(resolvedBase) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
      ) {
        const body = fs.readFileSync(candidate);
        return new Response(body, {
          status: 200,
          headers: {
            'Content-Type': getMimeType(candidate),
            'Cache-Control': relPath.startsWith('/assets/')
              ? 'public, max-age=31536000, immutable'
              : 'no-cache',
          },
        });
      }

      // SPA fallback para rutas de React
      const indexFile = path.join(resolvedBase, 'index.html');
      if (fs.existsSync(indexFile)) {
        const body = fs.readFileSync(indexFile);
        return new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
          },
        });
      }

      return new Response('Frontend no compilado. Ejecutá `npm run build` primero.', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    },
  } as unknown as Fetcher;
}

async function bootstrapDatabase() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const adapter = createNodeD1Database(DB_PATH);

  const migrationFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    const migrationSql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
    try {
      await adapter.db.exec(migrationSql);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/duplicate column name/i.test(msg)) throw err;
      for (const stmt of migrationSql.split(';').map((s) => s.trim()).filter(Boolean)) {
        try {
          await adapter.db.exec(`${stmt};`);
        } catch (subErr) {
          const subMsg = subErr instanceof Error ? subErr.message : String(subErr);
          if (!/duplicate column name/i.test(subMsg)) throw subErr;
        }
      }
    }
  }

  const [planesCount, usuariosCount] = await Promise.all([
    adapter.db.prepare(`SELECT COUNT(*) AS c FROM planes_estudio`).first<{ c: number }>(),
    adapter.db.prepare(`SELECT COUNT(*) AS c FROM usuarios`).first<{ c: number }>(),
  ]);

  if ((planesCount?.c ?? 0) === 0 || (usuariosCount?.c ?? 0) === 0) {
    console.log('[SIGA 820] Base de datos vacía detectada — ejecutando seed demo inicial...');
    const summary = await seedDemoData(adapter.db);
    console.log(
      `[SIGA 820] Seed listo: ${summary.planes.planes} planes, ${summary.usuarios} usuarios, ${summary.estudiantes} estudiantes, ${summary.calificaciones} calificaciones.`,
    );
  }

  return adapter;
}

async function main() {
  const adapter = await bootstrapDatabase();
  const localVars = loadLocalDevVars();
  const app = createApp();
  const assetsFetcher = isPreview ? createStaticAssetFetcher(DIST_CLIENT_DIR) : undefined;

  const authMode = (process.env.AUTH_MODE ?? localVars.AUTH_MODE ?? 'demo').trim().toLowerCase();
  const explicitDriveDir = process.env.DOCS_DRIVE_DIR ?? localVars.DOCS_DRIVE_DIR ?? null;

  // En modo demo arrancamos con todo preconfigurado y operativo (DB + directorios + almacenamiento local).
  // En modo google/producción, si no hay DOCS_DRIVE_DIR configurado, queda pendiente para el asistente FUSE.
  let configuredDriveDir: string | null = explicitDriveDir;
  if (!configuredDriveDir && authMode === 'demo') {
    configuredDriveDir = path.join(DATA_DIR, 'drive-docs');
    fs.mkdirSync(configuredDriveDir, { recursive: true });
    for (const sub of REQUIRED_DRIVE_DIRS) {
      fs.mkdirSync(path.join(configuredDriveDir, sub), { recursive: true });
    }
  }

  let currentBucket: R2Bucket | undefined = configuredDriveDir
    ? createFsR2Bucket(configuredDriveDir)
    : undefined;

  let currentGoogleClientId = process.env.GOOGLE_CLIENT_ID ?? localVars.GOOGLE_CLIENT_ID;
  let currentGoogleClientSecret =
    process.env.GOOGLE_CLIENT_SECRET ?? localVars.GOOGLE_CLIENT_SECRET;
  let currentGeminiApiKey = process.env.GEMINI_API_KEY ?? localVars.GEMINI_API_KEY;
  let currentGeminiModel = process.env.GEMINI_MODEL ?? localVars.GEMINI_MODEL;

  const systemOps = createNodeSystemOps({
    rootDir: ROOT_DIR,
    dataDir: DATA_DIR,
    migrationsDir: MIGRATIONS_DIR,
    db: adapter.db,
    initialFusePath: configuredDriveDir,
    onBucketUpdated: (b) => {
      currentBucket = b;
    },
    onGoogleOAuthUpdated: (cid, csec) => {
      currentGoogleClientId = cid;
      currentGoogleClientSecret = csec;
    },
    onGeminiApiKeyUpdated: (key) => {
      currentGeminiApiKey = key;
    },
    onGeminiModelUpdated: (model) => {
      currentGeminiModel = model;
    },
  });

  // Limpieza automática de archivos temporarios al arrancar
  const bootCleanup = await systemOps.cleanupTempFiles();
  if (bootCleanup.removedFiles > 0) {
    console.log(
      `[SIGA 820] Limpieza de arranque: ${bootCleanup.removedFiles} archivos temporarios eliminados (${bootCleanup.freedBytes} bytes).`,
    );
  }
  systemOps.writeSystemLog('info', 'SERVER_START', {
    port,
    isPreview,
    fuseConfigured: Boolean(configuredDriveDir),
  });

  // Si el sistema no está completamente instalado (ej. modo google sin FUSE) o si se pide
  // MCP_BOOTSTRAP=1, emitimos un token efímero de instalación (12h) para instalar todo vía Antigravity MCP
  const fuseBootStatus = await systemOps.getFuseStatus();
  const shouldBootstrapMcp =
    process.env.MCP_BOOTSTRAP === '1' ||
    localVars.MCP_BOOTSTRAP === '1' ||
    !fuseBootStatus.writable ||
    !fuseBootStatus.dirsReady;

  let bootstrapMcpToken: string | undefined = process.env.MCP_BOOTSTRAP_TOKEN;
  if (shouldBootstrapMcp && !bootstrapMcpToken) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const rand = Buffer.from(bytes).toString('base64url');
    bootstrapMcpToken = `siga820_mcp_${rand}`;
    console.log('');
    console.log('========================================================================');
    console.log('[SIGA 820] MCP Admin de Instalación listo (vencimiento: 12 horas)');
    console.log(`  Endpoint: http://localhost:${port}/api/mcp`);
    console.log(`  Bearer:   ${bootstrapMcpToken}`);
    console.log('  Tip: Al terminar, pedile a Antigravity que llame siga_revoke_self_token');
    console.log('========================================================================');
    console.log('');
  }

  const env: Env = {
    DB: adapter.db,
    get DOCS_BUCKET() {
      return currentBucket;
    },
    SYSTEM_OPS: systemOps,
    AUTH_MODE: process.env.AUTH_MODE ?? localVars.AUTH_MODE ?? 'demo',
    ALLOWED_DOMAINS: process.env.ALLOWED_DOMAINS ?? localVars.ALLOWED_DOMAINS ?? 'isettrelew.edu.ar',
    ALLOWED_EMAILS: process.env.ALLOWED_EMAILS ?? localVars.ALLOWED_EMAILS ?? 'isfd820@chubut.edu.ar',
    SESSION_SECRET: process.env.SESSION_SECRET ?? localVars.SESSION_SECRET,
    get GOOGLE_CLIENT_ID() {
      return currentGoogleClientId;
    },
    get GOOGLE_CLIENT_SECRET() {
      return currentGoogleClientSecret;
    },
    get GEMINI_API_KEY() {
      return currentGeminiApiKey;
    },
    get GEMINI_MODEL() {
      return currentGeminiModel;
    },
    GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI ?? localVars.GOOGLE_REDIRECT_URI,
    LOCAL_ADMIN_EMAIL: process.env.LOCAL_ADMIN_EMAIL ?? localVars.LOCAL_ADMIN_EMAIL,
    LOCAL_ADMIN_PASSWORD: process.env.LOCAL_ADMIN_PASSWORD ?? localVars.LOCAL_ADMIN_PASSWORD,
    LOCAL_ADMIN_PASSWORD_HASH:
      process.env.LOCAL_ADMIN_PASSWORD_HASH ?? localVars.LOCAL_ADMIN_PASSWORD_HASH,
    get MCP_BOOTSTRAP_TOKEN() {
      return bootstrapMcpToken;
    },
    set MCP_BOOTSTRAP_TOKEN(val: string | undefined) {
      bootstrapMcpToken = val;
    },
    APP_NAME: 'SIGA 820',
    INSTITUTION_NAME: 'Instituto Superior de Educación Tecnológica N° 820',
    INSTITUTION_CITY: 'Trelew, Chubut',
    ASSETS: assetsFetcher,
  };

  const fetchHandler = async (request: Request) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/') && assetsFetcher) {
      return assetsFetcher.fetch(request);
    }
    return app.fetch(request, env);
  };

  serve(
    {
      fetch: fetchHandler,
      port,
      hostname: '0.0.0.0',
    },
    (info) => {
      console.log(
        `[SIGA 820] ${isPreview ? 'Preview (API + SPA)' : 'Dev API'} HTTP en http://localhost:${info.port}`,
      );
      console.log(`[SIGA 820] SQLite local: ${DB_PATH} | AUTH_MODE=${env.AUTH_MODE}`);
    },
  );

  // Levantar también HTTPS en LAN (:8443) para habilitar cámara (getUserMedia) en celulares y navegadores
  const tls = ensureSelfSignedLanCert();
  if (tls) {
    serve(
      {
        fetch: fetchHandler,
        port: httpsPort,
        hostname: '0.0.0.0',
        createServer: https.createServer,
        serverOptions: { key: tls.key, cert: tls.cert },
      },
      (info) => {
        const lanUrls = tls.ips.map((ip) => `https://${ip}:${info.port}`).join(' | ');
        console.log(
          `[SIGA 820] HTTPS (Cámara habilitada) en https://localhost:${info.port}${lanUrls ? ` | ${lanUrls}` : ''}`,
        );
      },
    );
  }

  const shutdown = () => {
    try {
      adapter.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[SIGA 820] Error fatal iniciando servidor:', err);
  process.exit(1);
});

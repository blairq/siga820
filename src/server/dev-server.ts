import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createNodeD1Database } from '../db/node-d1-adapter';
import { seedDemoData } from '../db/seed';
import { createApp } from '../worker/app';
import type { Env } from '../worker/env';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, '.data');
const DB_PATH = path.join(DATA_DIR, 'siga820.sqlite');
const MIGRATION_PATH = path.join(ROOT_DIR, 'src/db/migrations/0001_initial.sql');
const DIST_CLIENT_DIR = path.join(ROOT_DIR, 'dist/client');

const isPreview = process.argv.includes('--preview');
const port = Number.parseInt(process.env.PORT ?? '8787', 10) || 8787;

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
  const varsPath = path.join(ROOT_DIR, '.dev.vars');
  const vars: Record<string, string> = {};
  if (!fs.existsSync(varsPath)) return vars;
  const content = fs.readFileSync(varsPath, 'utf-8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    vars[key] = val;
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

  const migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
  await adapter.db.exec(migrationSql);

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

  const env: Env = {
    DB: adapter.db,
    AUTH_MODE: process.env.AUTH_MODE ?? localVars.AUTH_MODE ?? 'demo',
    ALLOWED_DOMAINS: process.env.ALLOWED_DOMAINS ?? localVars.ALLOWED_DOMAINS ?? 'isettrelew.edu.ar',
    ALLOWED_EMAILS: process.env.ALLOWED_EMAILS ?? localVars.ALLOWED_EMAILS ?? 'isfd820@chubut.edu.ar',
    SESSION_SECRET: process.env.SESSION_SECRET ?? localVars.SESSION_SECRET,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? localVars.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ?? localVars.GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI ?? localVars.GOOGLE_REDIRECT_URI,
    APP_NAME: 'SIGA 820',
    INSTITUTION_NAME: 'Instituto Superior de Educación Tecnológica N° 820',
    INSTITUTION_CITY: 'Trelew, Chubut',
    ASSETS: assetsFetcher,
  };

  serve(
    {
      fetch: async (request) => {
        const url = new URL(request.url);
        if (!url.pathname.startsWith('/api/') && assetsFetcher) {
          return assetsFetcher.fetch(request);
        }
        return app.fetch(request, env);
      },
      port,
      hostname: '0.0.0.0',
    },
    (info) => {
      console.log(
        `[SIGA 820] ${isPreview ? 'Preview (API + SPA)' : 'Dev API'} escuchando en http://localhost:${info.port}`,
      );
      console.log(`[SIGA 820] SQLite local: ${DB_PATH} | AUTH_MODE=${env.AUTH_MODE}`);
    },
  );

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

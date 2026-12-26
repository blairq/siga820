import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DetectedDriveMount,
  FuseStatusInfo,
  SystemLogEntry,
  SystemOpsAdapter,
} from '../worker/env';
import { seedDemoData, seedPlanesEstudio, seedRbacPermisos } from '../db/seed';
import { createFsR2Bucket } from './fs-r2-adapter';

export const REQUIRED_DRIVE_DIRS = [
  'imagenes',
  'pdfs',
  'pdfs/legajos',
  'pdfs/programas',
  'pdfs/catedras',
  'pdfs/institucional',
  'pdfs/academica',
  'tmp',
  'logs',
  'backups',
] as const;

interface NodeSystemOpsConfig {
  rootDir: string;
  dataDir: string;
  migrationsDir: string;
  db: D1Database;
  initialFusePath: string | null;
  onBucketUpdated: (bucket: R2Bucket | undefined) => void;
  onGoogleOAuthUpdated?: (clientId: string, clientSecret: string) => void;
  onGeminiApiKeyUpdated?: (apiKey: string) => void;
  onGeminiModelUpdated?: (model: string) => void;
}

function testDirWritable(dirPath: string): { exists: boolean; writable: boolean; error?: string } {
  try {
    if (!fs.existsSync(dirPath)) {
      return { exists: false, writable: false, error: 'El directorio no existe.' };
    }
    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) {
      return { exists: false, writable: false, error: 'La ruta indicada no es un directorio.' };
    }
    const probe = path.join(dirPath, `.siga820-probe-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`);
    fs.writeFileSync(probe, 'ok', 'utf-8');
    fs.unlinkSync(probe);
    return { exists: true, writable: true };
  } catch (err) {
    return {
      exists: fs.existsSync(dirPath),
      writable: false,
      error: err instanceof Error ? err.message : 'Sin permisos de escritura en el directorio.',
    };
  }
}

function looksLikeFuseOrCloudMount(targetPath: string): boolean {
  const lower = targetPath.toLowerCase();
  return (
    lower.includes('googledrive') ||
    lower.includes('google drive') ||
    lower.includes('cloudstorage') ||
    lower.includes('gdrive') ||
    lower.includes('rclone') ||
    lower.includes('fuse') ||
    lower.startsWith('/volumes/') ||
    lower.startsWith('/mnt/') ||
    lower.startsWith('/media/')
  );
}

function upsertEnvFileKey(
  rootDir: string,
  filename: string,
  key: string,
  value: string,
): void {
  const varsPath = path.join(rootDir, filename);
  if (!value && !fs.existsSync(varsPath)) return;
  const lines = fs.existsSync(varsPath)
    ? fs.readFileSync(varsPath, 'utf-8').split(/\r?\n/)
    : ['# Variables locales de SIGA 820 (ignorado por git)'];

  let replaced = false;
  const nextLines = lines.map((line) => {
    if (line.trim().startsWith(`${key}=`)) {
      replaced = true;
      return value ? `${key}="${value.replace(/"/g, '\\"')}"` : `${key}=`;
    }
    return line;
  });
  if (!replaced && value) {
    nextLines.push(`${key}="${value.replace(/"/g, '\\"')}"`);
  }
  fs.writeFileSync(
    varsPath,
    `${nextLines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n')}\n`,
    'utf-8',
  );
}

function upsertDevVarsKey(rootDir: string, key: string, value: string): void {
  upsertEnvFileKey(rootDir, '.dev.vars', key, value);
}

function countAndOptionallyCleanTmp(
  baseDirs: string[],
  deleteFiles: boolean,
): { removedFiles: number; freedBytes: number } {
  let removedFiles = 0;
  let freedBytes = 0;

  const visit = (dir: string, insideTmpDir: boolean, depth: number) => {
    if (depth > 4 || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        visit(full, insideTmpDir || ent.name === 'tmp', depth + 1);
      } else if (ent.isFile()) {
        const isTmpFile =
          insideTmpDir ||
          ent.name.endsWith('.tmp') ||
          ent.name.endsWith('.part') ||
          ent.name.startsWith('.siga820-probe-');
        if (isTmpFile) {
          try {
            const st = fs.statSync(full);
            removedFiles += 1;
            freedBytes += st.size;
            if (deleteFiles) {
              fs.unlinkSync(full);
            }
          } catch {
            // ignore race conditions
          }
        }
      }
    }
  };

  for (const d of baseDirs) {
    visit(d, false, 0);
  }
  return { removedFiles, freedBytes };
}

export function createNodeSystemOps(config: NodeSystemOpsConfig): SystemOpsAdapter {
  let configuredFusePath: string | null = config.initialFusePath
    ? path.resolve(config.initialFusePath)
    : null;

  function getLogDirectory(): string {
    if (configuredFusePath && fs.existsSync(path.join(configuredFusePath, 'logs'))) {
      return path.join(configuredFusePath, 'logs');
    }
    const fallback = path.join(config.dataDir, 'logs');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }

  function writeSystemLog(
    level: 'info' | 'warn' | 'error',
    event: string,
    details?: Record<string, unknown>,
  ): void {
    try {
      const logDir = getLogDirectory();
      fs.mkdirSync(logDir, { recursive: true });
      const dateStr = new Date().toISOString().slice(0, 10);
      const logFile = path.join(logDir, `siga820-${dateStr}.log`);
      const entry: SystemLogEntry = {
        ts: new Date().toISOString(),
        level,
        event,
        details,
      };
      fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`, 'utf-8');
    } catch {
      // Never crash request handling on log write errors
    }
  }

  async function getFuseStatus(): Promise<FuseStatusInfo> {
    if (!configuredFusePath) {
      return {
        configuredPath: null,
        exists: false,
        writable: false,
        isFuseOrCloudMount: false,
        dirsReady: false,
        missingDirs: [...REQUIRED_DRIVE_DIRS],
        requiredDirs: [...REQUIRED_DRIVE_DIRS],
        tmpFilesCount: countAndOptionallyCleanTmp([config.dataDir], false).removedFiles,
        error: 'Todavía no se configuró la ruta del Drive montado vía FUSE.',
      };
    }

    const check = testDirWritable(configuredFusePath);
    const missingDirs = REQUIRED_DRIVE_DIRS.filter(
      (sub) => !fs.existsSync(path.join(configuredFusePath!, sub)),
    );
    const tmpScan = countAndOptionallyCleanTmp([configuredFusePath, config.dataDir], false);

    return {
      configuredPath: configuredFusePath,
      exists: check.exists,
      writable: check.writable,
      isFuseOrCloudMount: looksLikeFuseOrCloudMount(configuredFusePath),
      dirsReady: check.writable && missingDirs.length === 0,
      missingDirs,
      requiredDirs: [...REQUIRED_DRIVE_DIRS],
      tmpFilesCount: tmpScan.removedFiles,
      error: check.error ?? null,
    };
  }

  async function detectMountedDrives(): Promise<DetectedDriveMount[]> {
    const candidates: Array<{ path: string; label: string }> = [];
    const home = os.homedir();

    // macOS Google Drive Desktop (CloudStorage)
    const cloudStorage = path.join(home, 'Library', 'CloudStorage');
    if (fs.existsSync(cloudStorage)) {
      try {
        for (const ent of fs.readdirSync(cloudStorage, { withFileTypes: true })) {
          if (ent.isDirectory() && ent.name.toLowerCase().includes('googledrive')) {
            const full = path.join(cloudStorage, ent.name);
            const myDrive = path.join(full, 'Mi unidad');
            const myDriveEn = path.join(full, 'My Drive');
            const target = fs.existsSync(myDrive)
              ? myDrive
              : fs.existsSync(myDriveEn)
                ? myDriveEn
                : full;
            candidates.push({ path: target, label: `Google Drive (${ent.name})` });
          }
        }
      } catch {
        // ignore
      }
    }

    // macOS /Volumes & Linux /mnt, /media, ~/gdrive
    for (const root of ['/Volumes', '/mnt', '/media', path.join(home, 'gdrive')]) {
      if (!fs.existsSync(root)) continue;
      if (root === path.join(home, 'gdrive')) {
        candidates.push({ path: root, label: 'FUSE rclone (~/gdrive)' });
        continue;
      }
      try {
        for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          if (ent.name === 'Macintosh HD') continue;
          candidates.push({ path: path.join(root, ent.name), label: `Volumen montado (${ent.name})` });
        }
      } catch {
        // ignore
      }
    }

    // Carpeta local de respaldo como alternativa para pruebas locales
    const localDefault = path.join(config.dataDir, 'drive-docs');
    candidates.push({ path: localDefault, label: 'Directorio local de prueba (.data/drive-docs)' });

    const out: DetectedDriveMount[] = [];
    const seen = new Set<string>();
    for (const c of candidates) {
      const resolved = path.resolve(c.path);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      const st = testDirWritable(resolved);
      out.push({ path: resolved, label: c.label, writable: st.writable });
    }
    return out;
  }

  async function configureFusePath(
    targetPath: string,
  ): Promise<{ ok: boolean; error?: string; status: FuseStatusInfo }> {
    const trimmed = targetPath.trim();
    if (!trimmed) {
      return { ok: false, error: 'Indicá una ruta de montaje válida.', status: await getFuseStatus() };
    }
    const resolved = path.resolve(trimmed);

    // Si es un subdirectorio nuevo dentro de un mount existente y escribible, intentamos crearlo
    if (!fs.existsSync(resolved)) {
      const parent = path.dirname(resolved);
      const parentCheck = testDirWritable(parent);
      if (!parentCheck.writable) {
        writeSystemLog('warn', 'FUSE_CONFIG_FAILED', { targetPath: resolved, reason: parentCheck.error });
        return {
          ok: false,
          error: `La ruta "${resolved}" no existe y el directorio padre no tiene permisos de escritura (${parentCheck.error ?? 'error'}). Verificá que el Drive FUSE esté montado.`,
          status: await getFuseStatus(),
        };
      }
      fs.mkdirSync(resolved, { recursive: true });
    }

    const check = testDirWritable(resolved);
    if (!check.writable) {
      writeSystemLog('warn', 'FUSE_CONFIG_FAILED', { targetPath: resolved, reason: check.error });
      return {
        ok: false,
        error: `No se pudo escribir en "${resolved}": ${check.error ?? 'permiso denegado'}.`,
        status: await getFuseStatus(),
      };
    }

    configuredFusePath = resolved;
    upsertDevVarsKey(config.rootDir, 'DOCS_DRIVE_DIR', resolved);
    config.onBucketUpdated(createFsR2Bucket(resolved));
    writeSystemLog('info', 'FUSE_CONFIGURED', { targetPath: resolved });

    return { ok: true, status: await getFuseStatus() };
  }

  async function initializeDatabaseAndDirs(opts?: { seedDemo?: boolean }) {
    const fuse = await getFuseStatus();
    if (!fuse.configuredPath || !fuse.writable) {
      return {
        ok: false,
        error:
          'Primero configurá y verificá el montaje FUSE a Drive con permisos de escritura antes de generar la DB y directorios.',
        createdDirs: [],
        migrationsApplied: [],
        seededPlanes: 0,
        seededDemo: false,
      };
    }

    const createdDirs: string[] = [];
    for (const sub of REQUIRED_DRIVE_DIRS) {
      const full = path.join(fuse.configuredPath, sub);
      if (!fs.existsSync(full)) {
        fs.mkdirSync(full, { recursive: true });
        createdDirs.push(sub);
      }
    }

    // Aplicar todas las migraciones SQL
    const migrationsApplied: string[] = [];
    const migrationFiles = fs
      .readdirSync(config.migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of migrationFiles) {
      const sql = fs.readFileSync(path.join(config.migrationsDir, file), 'utf-8');
      try {
        await config.db.exec(sql);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/duplicate column name/i.test(msg)) throw err;
        // Ejecutar sentencia por sentencia ignorando columnas ya agregadas
        for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
          try {
            await config.db.exec(`${stmt};`);
          } catch (subErr) {
            const subMsg = subErr instanceof Error ? subErr.message : String(subErr);
            if (!/duplicate column name/i.test(subMsg)) throw subErr;
          }
        }
      }
      migrationsApplied.push(file);
    }

    let seededPlanes = 0;
    let seededDemo = false;
    if (opts?.seedDemo) {
      const demo = await seedDemoData(config.db);
      seededPlanes = demo.planes.planes;
      seededDemo = true;
    } else {
      const pl = await seedPlanesEstudio(config.db);
      seededPlanes = pl.planes;
      await seedRbacPermisos(config.db, undefined, null);
    }

    config.onBucketUpdated(createFsR2Bucket(fuse.configuredPath));
    writeSystemLog('info', 'SYSTEM_INITIALIZED', {
      fusePath: fuse.configuredPath,
      createdDirs,
      migrationsApplied,
      seededPlanes,
      seededDemo,
    });

    return {
      ok: true,
      createdDirs,
      migrationsApplied,
      seededPlanes,
      seededDemo,
    };
  }

  async function cleanupTempFiles() {
    const targets = configuredFusePath ? [configuredFusePath, config.dataDir] : [config.dataDir];
    const result = countAndOptionallyCleanTmp(targets, true);
    writeSystemLog('info', 'TMP_CLEANUP', result);
    return result;
  }

  async function readSystemLogs(limit = 100): Promise<SystemLogEntry[]> {
    const logDir = getLogDirectory();
    if (!fs.existsSync(logDir)) return [];
    const files = fs
      .readdirSync(logDir)
      .filter((f) => f.startsWith('siga820-') && f.endsWith('.log'))
      .sort()
      .reverse();

    const entries: SystemLogEntry[] = [];
    for (const file of files) {
      if (entries.length >= limit) break;
      const lines = fs
        .readFileSync(path.join(logDir, file), 'utf-8')
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0)
        .reverse();
      for (const line of lines) {
        if (entries.length >= limit) break;
        try {
          entries.push(JSON.parse(line) as SystemLogEntry);
        } catch {
          // ignore malformed line
        }
      }
    }
    return entries;
  }

  async function saveGoogleOAuthCredentials(clientId: string, clientSecret: string) {
    upsertDevVarsKey(config.rootDir, 'GOOGLE_CLIENT_ID', clientId.trim());
    upsertDevVarsKey(config.rootDir, 'GOOGLE_CLIENT_SECRET', clientSecret.trim());
    config.onGoogleOAuthUpdated?.(clientId.trim(), clientSecret.trim());
    writeSystemLog('info', 'GOOGLE_OAUTH_CREDENTIALS_SAVED', {
      clientIdPrefix: clientId.trim().slice(0, 12),
    });
    return { ok: true };
  }

  async function saveGeminiApiKey(apiKey: string) {
    const cleaned = apiKey.trim();
    upsertEnvFileKey(config.rootDir, '.env', 'GEMINI_API_KEY', cleaned);
    if (!cleaned) {
      // Si se quita el token, limpiarlo también de .dev.vars para que no reaparezca
      upsertEnvFileKey(config.rootDir, '.dev.vars', 'GEMINI_API_KEY', '');
    }
    config.onGeminiApiKeyUpdated?.(cleaned);
    writeSystemLog('info', cleaned ? 'GEMINI_API_KEY_SAVED' : 'GEMINI_API_KEY_CLEARED', {
      keyPrefix: cleaned ? cleaned.slice(0, 8) : '',
      file: '.env',
    });
    return { ok: true };
  }

  async function saveGeminiModel(model: string) {
    const cleaned = model.trim();
    upsertEnvFileKey(config.rootDir, '.env', 'GEMINI_MODEL', cleaned);
    config.onGeminiModelUpdated?.(cleaned);
    writeSystemLog('info', 'GEMINI_MODEL_SAVED', { model: cleaned, file: '.env' });
    return { ok: true };
  }

  return {
    runtime: 'node-workspace',
    getFuseStatus,
    detectMountedDrives,
    configureFusePath,
    initializeDatabaseAndDirs,
    cleanupTempFiles,
    saveGoogleOAuthCredentials,
    saveGeminiApiKey,
    saveGeminiModel,
    writeSystemLog,
    readSystemLogs,
  };
}

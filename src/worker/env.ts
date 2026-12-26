export type RolUsuario =
  | 'ESTUDIANTE'
  | 'DOCENTE'
  | 'SECRETARIA'
  | 'ADMIN'
  | 'AUDITORIA';

export type AuthMode = 'demo' | 'google';

export interface FuseStatusInfo {
  configuredPath: string | null;
  exists: boolean;
  writable: boolean;
  isFuseOrCloudMount: boolean;
  dirsReady: boolean;
  missingDirs: string[];
  requiredDirs: string[];
  tmpFilesCount: number;
  error?: string | null;
}

export interface DetectedDriveMount {
  path: string;
  label: string;
  writable: boolean;
}

export interface SystemLogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  details?: Record<string, unknown>;
}

export interface SystemOpsAdapter {
  runtime: 'node-workspace';
  getFuseStatus(): Promise<FuseStatusInfo>;
  detectMountedDrives(): Promise<DetectedDriveMount[]>;
  configureFusePath(targetPath: string): Promise<{ ok: boolean; error?: string; status: FuseStatusInfo }>;
  initializeDatabaseAndDirs(opts?: { seedDemo?: boolean }): Promise<{
    ok: boolean;
    error?: string;
    createdDirs: string[];
    migrationsApplied: string[];
    seededPlanes: number;
    seededDemo: boolean;
  }>;
  cleanupTempFiles(): Promise<{ removedFiles: number; freedBytes: number }>;
  saveGoogleOAuthCredentials?(clientId: string, clientSecret: string): Promise<{ ok: boolean }>;
  saveGeminiApiKey?(apiKey: string): Promise<{ ok: boolean }>;
  saveGeminiModel?(model: string): Promise<{ ok: boolean }>;
  writeSystemLog(level: 'info' | 'warn' | 'error', event: string, details?: Record<string, unknown>): void;
  readSystemLogs(limit?: number): Promise<SystemLogEntry[]>;
}

export interface Env {
  DB: D1Database;
  AUTH_MODE?: AuthMode | string;
  ALLOWED_DOMAINS?: string;
  ALLOWED_EMAILS?: string;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  LOCAL_ADMIN_EMAIL?: string;
  LOCAL_ADMIN_PASSWORD?: string;
  LOCAL_ADMIN_PASSWORD_HASH?: string;
  MCP_BOOTSTRAP_TOKEN?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  APP_NAME?: string;
  INSTITUTION_NAME?: string;
  INSTITUTION_CITY?: string;
  DOCS_BUCKET?: R2Bucket;
  SYSTEM_OPS?: SystemOpsAdapter;
  ASSETS?: Fetcher;
}

export interface SessionPayload {
  userId: number;
  email: string;
  rol: RolUsuario;
  nombre: string;
  exp: number;
}

export interface AppVars {
  user: SessionPayload | null;
}

export function getAuthMode(env: Env): AuthMode {
  return String(env.AUTH_MODE ?? 'demo').trim().toLowerCase() === 'google'
    ? 'google'
    : 'demo';
}

export function getSessionSecret(env: Env): string {
  const secret = env.SESSION_SECRET?.trim();
  if (secret && secret.length >= 16) return secret;
  // Solo en modo demo local permitimos un secreto derivado por defecto para pruebas inmediatas.
  if (getAuthMode(env) === 'demo') {
    return 'siga820-demo-local-secret-change-in-production';
  }
  throw new Error('SESSION_SECRET no configurado (mínimo 16 caracteres requeridos en modo google).');
}

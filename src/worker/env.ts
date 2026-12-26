export type RolUsuario =
  | 'ESTUDIANTE'
  | 'DOCENTE'
  | 'SECRETARIA'
  | 'ADMIN'
  | 'AUDITORIA';

export type AuthMode = 'demo' | 'google';

export interface Env {
  DB: D1Database;
  AUTH_MODE?: AuthMode | string;
  ALLOWED_DOMAINS?: string;
  ALLOWED_EMAILS?: string;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  APP_NAME?: string;
  INSTITUTION_NAME?: string;
  INSTITUTION_CITY?: string;
  DOCS_BUCKET?: R2Bucket;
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

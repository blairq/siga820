-- SIGA 820 — Migración 0003: Comentarios separados por cátedra y suscripciones
-- auto-actualizables de calendario (RFC 5545 .ics / Google Calendar).

PRAGMA foreign_keys = ON;

-- 23. catedra_notas (comentarios separados del horario estructurado)
CREATE TABLE IF NOT EXISTS catedra_notas (
  catedra_id INTEGER PRIMARY KEY REFERENCES catedras(id) ON DELETE CASCADE,
  comentarios TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 24. calendario_feeds (tokens de suscripción viva .ics para Google Calendar / Apple / Outlook)
CREATE TABLE IF NOT EXISTS calendario_feeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('ESTUDIANTE', 'MAESTRO')),
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  alarma_minutos INTEGER NOT NULL DEFAULT 30 CHECK (alarma_minutos >= 0 AND alarma_minutos <= 10080),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (usuario_id, tipo)
);
CREATE INDEX IF NOT EXISTS idx_calendario_feeds_token ON calendario_feeds(token);

-- 25. google_calendar_sync (integración directa con Google Calendar API v3 por usuario)
CREATE TABLE IF NOT EXISTS google_calendar_sync (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  google_email TEXT,
  refresh_token TEXT,
  calendar_id TEXT,
  calendar_name TEXT NOT NULL DEFAULT 'SIGA 820 — ISET N° 820',
  alarma_minutos INTEGER NOT NULL DEFAULT 30 CHECK (alarma_minutos >= 0 AND alarma_minutos <= 10080),
  mode TEXT NOT NULL DEFAULT 'google' CHECK (mode IN ('google', 'demo')),
  last_synced_at TEXT,
  last_sync_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

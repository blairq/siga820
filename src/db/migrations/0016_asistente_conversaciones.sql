-- ============================================================================
-- SIGA 820 — Migración 0016: Historial persistente de Conversaciones Gemini
-- Cada usuario conserva sus propias conversaciones con el Asistente Gemini
-- (con títulos, modelo usado y trazas de acciones MCP ejecutadas).
-- ============================================================================

CREATE TABLE IF NOT EXISTS asistente_conversaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  modelo TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_asist_conv_user ON asistente_conversaciones(usuario_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS asistente_mensajes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversacion_id INTEGER NOT NULL REFERENCES asistente_conversaciones(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'model')),
  text TEXT NOT NULL,
  trace_json TEXT,
  model TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_asist_msg_conv ON asistente_mensajes(conversacion_id, id ASC);

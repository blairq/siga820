-- SIGA 820 — Migración 0004: Tokens MCP efímeros (vencimiento por defecto 12 horas)
-- para conectar Antigravity / agentes externos con auditoría y auto-revocación.

PRAGMA foreign_keys = ON;

-- 26. mcp_tokens (almacena únicamente hash SHA-256 del token, nunca el secreto en claro)
CREATE TABLE IF NOT EXISTS mcp_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  rol TEXT NOT NULL CHECK (rol IN ('SECRETARIA', 'ADMIN', 'AUDITORIA')),
  scopes_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT,
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_hash ON mcp_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_exp ON mcp_tokens(expires_at);

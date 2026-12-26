-- ============================================================================
-- SIGA 820 — Migración 0008: Subidas Reanudables por Chunks (Resumable Uploads)
-- Permite progreso byte-a-byte, pausa/reanudación y recuperación ante cortes
-- de red sin volver a escanear ni reseleccionar el PDF/imagen.
-- ============================================================================

CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  target TEXT NOT NULL CHECK (
    target IN ('documento_estudiante', 'acta_final', 'catedra_documento')
  ),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  total_bytes INTEGER NOT NULL,
  chunk_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  expected_sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK (
    status IN ('IN_PROGRESS', 'COMPLETED', 'ABORTED', 'EXPIRED')
  ),
  result_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS upload_chunks (
  upload_id TEXT NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  byte_length INTEGER NOT NULL,
  chunk_sha256 TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (upload_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_user ON upload_sessions(usuario_id, status);
CREATE INDEX IF NOT EXISTS idx_upload_sessions_exp ON upload_sessions(expires_at);

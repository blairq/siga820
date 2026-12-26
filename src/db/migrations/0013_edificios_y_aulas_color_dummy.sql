-- ============================================================================
-- SIGA 820 — Migración 0013: ABM de Edificios + Color y Bloques Dummy en Aulas
-- ============================================================================

CREATE TABLE IF NOT EXISTS edificios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL UNIQUE,
  direccion TEXT,
  pisos INTEGER NOT NULL DEFAULT 3,
  observaciones TEXT,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

ALTER TABLE aulas ADD COLUMN color TEXT;
ALTER TABLE aulas ADD COLUMN es_dummy INTEGER NOT NULL DEFAULT 0 CHECK (es_dummy IN (0, 1));

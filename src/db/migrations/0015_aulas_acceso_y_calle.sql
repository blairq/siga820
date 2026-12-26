-- ============================================================================
-- SIGA 820 — Migración 0015: Bloque especial ACCESO en diseño 3D de edificios
-- Agrega tipo 'ACCESO' y columna calle_acceso para identificar entradas
-- principales, laterales, rampas y accesos sobre calles específicas.
-- ============================================================================

PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS aulas_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  edificio TEXT NOT NULL DEFAULT 'Sede Central',
  piso TEXT NOT NULL DEFAULT 'Planta Baja',
  tipo TEXT NOT NULL DEFAULT 'AULA' CHECK (
    tipo IN ('AULA', 'LABORATORIO', 'TALLER', 'AUDITORIO', 'VIRTUAL', 'ACCESO', 'OTRO')
  ),
  capacidad INTEGER,
  equipamiento TEXT,
  observaciones TEXT,
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
  grid_x INTEGER NOT NULL DEFAULT 0,
  grid_y INTEGER NOT NULL DEFAULT 0,
  grid_z INTEGER NOT NULL DEFAULT 0,
  span_x INTEGER NOT NULL DEFAULT 1,
  span_z INTEGER NOT NULL DEFAULT 1,
  color TEXT,
  es_dummy INTEGER NOT NULL DEFAULT 0 CHECK (es_dummy IN (0, 1)),
  calle_acceso TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

INSERT INTO aulas_new
  (id, codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, observaciones, activa,
   grid_x, grid_y, grid_z, span_x, span_z, color, es_dummy, calle_acceso, created_at, updated_at)
SELECT
  id, codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, observaciones, activa,
  grid_x, grid_y, grid_z, span_x, span_z, color, es_dummy, NULL, created_at, updated_at
FROM aulas;

DROP TABLE aulas;
ALTER TABLE aulas_new RENAME TO aulas;

CREATE INDEX IF NOT EXISTS idx_aulas_edificio_piso ON aulas(edificio, piso, nombre);

PRAGMA foreign_keys = ON;

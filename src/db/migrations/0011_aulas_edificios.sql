-- ============================================================================
-- SIGA 820 — Migración 0011: Catálogo de Aulas, Edificios y Pisos
-- Permite administrar la infraestructura física (edificio, piso, tipo,
-- capacidad, equipamiento) y vincularla a los horarios de cátedras y mesas.
-- ============================================================================

CREATE TABLE IF NOT EXISTS aulas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  edificio TEXT NOT NULL DEFAULT 'Sede Central',
  piso TEXT NOT NULL DEFAULT 'Planta Baja',
  tipo TEXT NOT NULL DEFAULT 'AULA' CHECK (
    tipo IN ('AULA', 'LABORATORIO', 'TALLER', 'AUDITORIO', 'VIRTUAL', 'OTRO')
  ),
  capacidad INTEGER,
  equipamiento TEXT,
  observaciones TEXT,
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_aulas_edificio_piso ON aulas(edificio, piso, nombre);

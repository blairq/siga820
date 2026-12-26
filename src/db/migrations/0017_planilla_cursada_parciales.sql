-- ============================================================================
-- SIGA 820 — Migración 0017: Planilla Oficial de Finalización de Cursada
-- Agrega:
-- 1. Libro, Folio y Fecha de cierre de cursada en `catedras`
-- 2. Tabla `cursada_parciales` (1er Parcial, Recup. 1, 2do Parcial, Recup. 2,
--    Nota Final y Condición) por (catedra_id, estudiante_id).
-- ============================================================================

ALTER TABLE catedras ADD COLUMN libro_cursada TEXT;
ALTER TABLE catedras ADD COLUMN folio_cursada TEXT;
ALTER TABLE catedras ADD COLUMN fecha_cierre_cursada TEXT;

CREATE TABLE IF NOT EXISTS cursada_parciales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  parcial1 TEXT,
  recup1 TEXT,
  parcial2 TEXT,
  recup2 TEXT,
  nota_final TEXT,
  condicion_final TEXT,
  observaciones TEXT,
  updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (catedra_id, estudiante_id)
);

CREATE INDEX IF NOT EXISTS idx_cursada_parciales_cat ON cursada_parciales(catedra_id);

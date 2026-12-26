-- ============================================================================
-- SIGA 820 — Migración 0007: Organigrama Institucional (ROM Res. ST N° 138/14)
-- Cargos jerárquicos editables con vinculación a usuarios (email) y carreras
-- ============================================================================

CREATE TABLE IF NOT EXISTS organigrama_cargos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES organigrama_cargos(id) ON DELETE SET NULL,
  nombre_cargo TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'COORDINACION' CHECK (
    categoria IN ('GOBIERNO', 'DIRECCION', 'SECRETARIA', 'JEFATURA', 'COORDINACION', 'BEDELIA', 'SOPORTE')
  ),
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  titular_nombre TEXT,
  titular_email TEXT,
  descripcion TEXT,
  orden INTEGER NOT NULL DEFAULT 10,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_organigrama_parent ON organigrama_cargos(parent_id, orden);
CREATE INDEX IF NOT EXISTS idx_organigrama_usuario ON organigrama_cargos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_organigrama_plan ON organigrama_cargos(plan_id);

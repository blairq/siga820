-- ============================================================================
-- SIGA 820 — Migración 0014: ABM de Roles de Cátedra + eliminación de CHECK rígido
-- ============================================================================

CREATE TABLE IF NOT EXISTS roles_catedra (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  orden INTEGER NOT NULL DEFAULT 10,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Migración segura e idempotente para remover el CHECK rígido de catedra_docentes.rol_en_catedra
-- preservando 100% de los datos, IDs y claves foráneas.
CREATE TABLE IF NOT EXISTS catedra_docentes_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
  docente_perfil_id INTEGER NOT NULL REFERENCES docentes_perfil(id) ON DELETE CASCADE,
  rol_en_catedra TEXT NOT NULL DEFAULT 'TITULAR',
  UNIQUE (catedra_id, docente_perfil_id)
);

INSERT OR IGNORE INTO catedra_docentes_new (id, catedra_id, docente_perfil_id, rol_en_catedra)
SELECT id, catedra_id, docente_perfil_id, rol_en_catedra FROM catedra_docentes;

DROP TABLE catedra_docentes;

ALTER TABLE catedra_docentes_new RENAME TO catedra_docentes;

-- ============================================================================
-- SIGA 820 — Migración 0010: Múltiples roles por usuario y permisos por persona
-- Permite:
--  1. Asignar más de un rol a un mismo usuario (ej. Docente + Secretaría/Bedelía
--     ante licencias o cargos compartidos).
--  2. Otorgar o revocar permisos RBAC puntuales a una persona específica
--     (ej. bedelia:inscribir_carrera a un Bedel sin darle todo el rol Secretaría).
-- ============================================================================

CREATE TABLE IF NOT EXISTS usuario_roles (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  rol TEXT NOT NULL CHECK (rol IN ('ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (usuario_id, rol)
);

CREATE TABLE IF NOT EXISTS usuario_permisos (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  permiso TEXT NOT NULL,
  habilitado INTEGER NOT NULL CHECK (habilitado IN (0, 1)),
  updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (usuario_id, permiso)
);

CREATE INDEX IF NOT EXISTS idx_usuario_roles_user ON usuario_roles(usuario_id);
CREATE INDEX IF NOT EXISTS idx_usuario_permisos_user ON usuario_permisos(usuario_id);

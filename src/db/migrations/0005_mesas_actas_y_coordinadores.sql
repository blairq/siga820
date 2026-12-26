-- SIGA 820 — Migración 0005: Coordinadores de Carrera, Actas Escaneadas de Final
-- y Relación Fecha de Final ↔ Alumno ↔ Calificación.

PRAGMA foreign_keys = ON;

-- 27. coordinadores_carrera (usuarios designados como coordinadores de uno o más planes)
CREATE TABLE IF NOT EXISTS coordinadores_carrera (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE CASCADE,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (usuario_id, plan_id)
);
CREATE INDEX IF NOT EXISTS idx_coordinadores_usuario ON coordinadores_carrera(usuario_id, activo);
CREATE INDEX IF NOT EXISTS idx_coordinadores_plan ON coordinadores_carrera(plan_id, activo);

-- 28. actas_final (actas escaneadas o subidas por docentes para una fecha de final)
CREATE TABLE IF NOT EXISTS actas_final (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mesa_final_id INTEGER NOT NULL REFERENCES mesas_final(id) ON DELETE CASCADE,
  numero_acta TEXT,
  libro TEXT,
  folio TEXT,
  nombre_archivo TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  tamano_bytes INTEGER NOT NULL DEFAULT 0 CHECK (tamano_bytes >= 0),
  storage_mode TEXT NOT NULL DEFAULT 'D1' CHECK (storage_mode IN ('D1', 'R2')),
  archivo_base64 TEXT,
  r2_key TEXT,
  observaciones TEXT,
  subido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (storage_mode = 'D1' AND archivo_base64 IS NOT NULL) OR
    (storage_mode = 'R2' AND r2_key IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_actas_final_mesa ON actas_final(mesa_final_id, created_at DESC);

-- 29. mesa_final_resultados (relación directa fecha de final ↔ alumno ↔ calificación)
CREATE TABLE IF NOT EXISTS mesa_final_resultados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mesa_final_id INTEGER NOT NULL REFERENCES mesas_final(id) ON DELETE CASCADE,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  inscripcion_final_id INTEGER REFERENCES inscripciones_final(id) ON DELETE SET NULL,
  calificacion_id INTEGER REFERENCES calificaciones(id) ON DELETE SET NULL,
  asistencia TEXT NOT NULL DEFAULT 'PRESENTE' CHECK (asistencia IN ('PRESENTE', 'AUSENTE')),
  nota REAL CHECK (nota IS NULL OR (nota >= 1 AND nota <= 10)),
  condicion TEXT NOT NULL CHECK (
    condicion IN ('Final', 'Libre', 'Desaprobada', 'Ausente')
  ),
  observaciones TEXT,
  cargado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (mesa_final_id, estudiante_id)
);
CREATE INDEX IF NOT EXISTS idx_mesa_final_resultados_mesa ON mesa_final_resultados(mesa_final_id);
CREATE INDEX IF NOT EXISTS idx_mesa_final_resultados_est ON mesa_final_resultados(estudiante_id);

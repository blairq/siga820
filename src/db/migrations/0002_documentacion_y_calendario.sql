-- SIGA 820 — Migración 0002: Programas de materias, Documentación de cátedra,
-- Documentación institucional/académica, Calendario académico y Horarios estructurados.
-- Compatible con Cloudflare D1 / SQLite y almacenamiento dual D1 / R2 (o Drive FUSE).

PRAGMA foreign_keys = ON;

-- 18. programas_materia (ABM de programas oficiales por materia y ciclo lectivo)
CREATE TABLE IF NOT EXISTS programas_materia (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE CASCADE,
  materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
  ciclo_lectivo INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  descripcion TEXT,
  vigente INTEGER NOT NULL DEFAULT 1 CHECK (vigente IN (0, 1)),
  tipo_recurso TEXT NOT NULL DEFAULT 'ARCHIVO' CHECK (tipo_recurso IN ('ARCHIVO', 'URL')),
  nombre_archivo TEXT,
  mime_type TEXT,
  tamano_bytes INTEGER NOT NULL DEFAULT 0 CHECK (tamano_bytes >= 0),
  storage_mode TEXT NOT NULL DEFAULT 'D1' CHECK (storage_mode IN ('D1', 'R2', 'URL')),
  archivo_base64 TEXT,
  r2_key TEXT,
  url_externa TEXT,
  subido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (storage_mode = 'D1' AND archivo_base64 IS NOT NULL) OR
    (storage_mode = 'R2' AND r2_key IS NOT NULL) OR
    (storage_mode = 'URL' AND url_externa IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_programas_plan_materia ON programas_materia(plan_id, materia_id, ciclo_lectivo DESC);

-- 19. catedra_documentos (material subido por docentes: PDF, archivos, video, YouTube, enlaces)
CREATE TABLE IF NOT EXISTS catedra_documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  descripcion TEXT,
  unidad_tema TEXT,
  tipo_recurso TEXT NOT NULL CHECK (tipo_recurso IN ('PDF', 'VIDEO', 'YOUTUBE', 'ENLACE', 'ARCHIVO')),
  nombre_archivo TEXT,
  mime_type TEXT,
  tamano_bytes INTEGER NOT NULL DEFAULT 0 CHECK (tamano_bytes >= 0),
  storage_mode TEXT NOT NULL DEFAULT 'D1' CHECK (storage_mode IN ('D1', 'R2', 'URL')),
  archivo_base64 TEXT,
  r2_key TEXT,
  url_externa TEXT,
  orden INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  subido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (storage_mode = 'D1' AND archivo_base64 IS NOT NULL) OR
    (storage_mode = 'R2' AND r2_key IS NOT NULL) OR
    (storage_mode = 'URL' AND url_externa IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_catedra_documentos_cat ON catedra_documentos(catedra_id, orden, created_at DESC);

-- 20. documentos_portal (Documentación Institucional y Documentación Académica)
CREATE TABLE IF NOT EXISTS documentos_portal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ambito TEXT NOT NULL CHECK (ambito IN ('INSTITUCIONAL', 'ACADEMICA')),
  categoria TEXT NOT NULL DEFAULT 'General',
  titulo TEXT NOT NULL,
  descripcion TEXT,
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  tipo_recurso TEXT NOT NULL DEFAULT 'PDF' CHECK (tipo_recurso IN ('PDF', 'VIDEO', 'YOUTUBE', 'ENLACE', 'ARCHIVO')),
  nombre_archivo TEXT,
  mime_type TEXT,
  tamano_bytes INTEGER NOT NULL DEFAULT 0 CHECK (tamano_bytes >= 0),
  storage_mode TEXT NOT NULL DEFAULT 'D1' CHECK (storage_mode IN ('D1', 'R2', 'URL')),
  archivo_base64 TEXT,
  r2_key TEXT,
  url_externa TEXT,
  destacado INTEGER NOT NULL DEFAULT 0 CHECK (destacado IN (0, 1)),
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  subido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (storage_mode = 'D1' AND archivo_base64 IS NOT NULL) OR
    (storage_mode = 'R2' AND r2_key IS NOT NULL) OR
    (storage_mode = 'URL' AND url_externa IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_documentos_portal_ambito ON documentos_portal(ambito, visible, destacado DESC, created_at DESC);

-- 21. calendario_academico (feriados, inicios/fines, mesas, jornadas, actos)
CREATE TABLE IF NOT EXISTS calendario_academico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL,
  descripcion TEXT,
  tipo TEXT NOT NULL DEFAULT 'ACADEMICO' CHECK (
    tipo IN ('FERIADO', 'INICIO_FIN', 'EXAMEN', 'INSCRIPCION', 'INSTITUCIONAL', 'ACADEMICO', 'RECESO')
  ),
  fecha_inicio TEXT NOT NULL,
  fecha_fin TEXT NOT NULL,
  hora_inicio TEXT,
  hora_fin TEXT,
  todo_el_dia INTEGER NOT NULL DEFAULT 1 CHECK (todo_el_dia IN (0, 1)),
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_calendario_academico_fechas ON calendario_academico(fecha_inicio, fecha_fin);

-- 22. catedra_horarios (bloques horarios estructurados por día para el calendario unificado)
CREATE TABLE IF NOT EXISTS catedra_horarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
  dia_semana INTEGER NOT NULL CHECK (dia_semana BETWEEN 1 AND 7), -- 1=Lunes ... 7=Domingo
  hora_inicio TEXT NOT NULL, -- HH:MM
  hora_fin TEXT NOT NULL,    -- HH:MM
  aula TEXT,
  observacion TEXT
);
CREATE INDEX IF NOT EXISTS idx_catedra_horarios_cat ON catedra_horarios(catedra_id, dia_semana, hora_inicio);

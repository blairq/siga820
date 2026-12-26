-- ============================================================================
-- SIGA 820 — Migración 0018: Adecuación integral al Reglamento Orgánico Marco (ROM)
-- Educación Superior de la Provincia del Chubut + Nomenclador 9-50 a 9-59
-- ============================================================================

-- 1. Enriquecimiento de organigrama_cargos (Nomenclador ROM, carga horaria, mandatos y suplentes)
ALTER TABLE organigrama_cargos ADD COLUMN codigo_nomenclador TEXT;
ALTER TABLE organigrama_cargos ADD COLUMN carga_horaria TEXT;
ALTER TABLE organigrama_cargos ADD COLUMN situacion_revista TEXT;
ALTER TABLE organigrama_cargos ADD COLUMN fecha_inicio_mandato TEXT;
ALTER TABLE organigrama_cargos ADD COLUMN fecha_fin_mandato TEXT;
ALTER TABLE organigrama_cargos ADD COLUMN suplente_nombre TEXT;
ALTER TABLE organigrama_cargos ADD COLUMN suplente_email TEXT;

-- 2. Situación de revista y antigüedad docente (ROM Arts. 73, 76, 77)
ALTER TABLE docentes_perfil ADD COLUMN situacion_revista TEXT DEFAULT 'INTERINO';
ALTER TABLE docentes_perfil ADD COLUMN fecha_ingreso_ies TEXT;
ALTER TABLE docentes_perfil ADD COLUMN antiguedad_nivel_superior INTEGER DEFAULT 0;
ALTER TABLE catedra_docentes ADD COLUMN situacion_revista TEXT DEFAULT 'INTERINO';

-- 3. Tipo de sede en edificios (ROM Art. 18: Sede Central, Anexo, Extensión Áulica)
ALTER TABLE edificios ADD COLUMN tipo_sede TEXT DEFAULT 'SEDE_CENTRAL';

-- 4. Texto indexado para lectura y búsqueda por el Asistente AI en Documentación Institucional
ALTER TABLE documentos_portal ADD COLUMN contenido_texto TEXT;

-- 5. Consejo Institucional: Miembros (ROM Arts. 27-33)
CREATE TABLE IF NOT EXISTS consejo_institucional_miembros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  estamento TEXT NOT NULL CHECK (estamento IN ('EQUIPO_DIRECTIVO', 'DOCENTE', 'ESTUDIANTE', 'GRADUADO', 'ADMIN_OPERATIVO')),
  caracter TEXT NOT NULL DEFAULT 'TITULAR' CHECK (caracter IN ('TITULAR', 'SUPLENTE')),
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  nombre_completo TEXT NOT NULL,
  email TEXT,
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  fecha_inicio TEXT NOT NULL,
  fecha_fin TEXT NOT NULL,
  reemplaza_a TEXT,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 6. Consejo Institucional: Sesiones, Actas y Asistencia (ROM Art. 34)
CREATE TABLE IF NOT EXISTS consejo_institucional_sesiones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'ORDINARIA' CHECK (tipo IN ('ORDINARIA', 'EXTRAORDINARIA')),
  numero_acta TEXT,
  publica INTEGER NOT NULL DEFAULT 1 CHECK (publica IN (0, 1)),
  quorum_alcanzado INTEGER NOT NULL DEFAULT 1 CHECK (quorum_alcanzado IN (0, 1)),
  orden_dia TEXT NOT NULL,
  resoluciones TEXT,
  asistentes_ids_json TEXT NOT NULL DEFAULT '[]',
  ausentes_injustificados_ids_json TEXT NOT NULL DEFAULT '[]',
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 7. Evaluación Docente Bianual (ROM Art. 75: 40% Pedagógica, 25% Institucional, 15% Admin, 20% Actualización)
CREATE TABLE IF NOT EXISTS evaluaciones_docentes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  docente_perfil_id INTEGER NOT NULL REFERENCES docentes_perfil(id) ON DELETE CASCADE,
  materia_id INTEGER REFERENCES materias(id) ON DELETE SET NULL,
  periodo_bienio TEXT NOT NULL,
  dim_pedagogica REAL NOT NULL CHECK (dim_pedagogica BETWEEN 0 AND 100),
  dim_institucional REAL NOT NULL CHECK (dim_institucional BETWEEN 0 AND 100),
  dim_administrativa REAL NOT NULL CHECK (dim_administrativa BETWEEN 0 AND 100),
  dim_actualizacion REAL NOT NULL CHECK (dim_actualizacion BETWEEN 0 AND 100),
  puntaje_total REAL NOT NULL,
  resultado TEXT NOT NULL CHECK (resultado IN ('SATISFACTORIO', 'POCO_SATISFACTORIO')),
  incluye_consulta_estudiantes INTEGER NOT NULL DEFAULT 1 CHECK (incluye_consulta_estudiantes IN (0, 1)),
  observaciones TEXT,
  descargo_docente TEXT,
  fecha_evaluacion TEXT NOT NULL,
  evaluado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_eval_docente ON evaluaciones_docentes(docente_perfil_id, fecha_evaluacion DESC);

-- 8. Concursos Docentes y Órdenes de Mérito (ROM Anexo Concursos, vigencia 2 años)
CREATE TABLE IF NOT EXISTS concursos_docentes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL CHECK (tipo IN ('HORAS_CATEDRA', 'CARGO_GESTION', 'INCREMENTO_HORAS', 'INTERINATO_SUPLENCIA')),
  titulo TEXT NOT NULL,
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  materia_id INTEGER REFERENCES materias(id) ON DELETE SET NULL,
  fecha_convocatoria TEXT NOT NULL,
  fecha_cierre_inscripcion TEXT NOT NULL,
  plazo_horas INTEGER NOT NULL DEFAULT 72,
  estado TEXT NOT NULL DEFAULT 'CONVOCADO' CHECK (estado IN ('CONVOCADO', 'EN_EVALUACION', 'DICTAMEN_EMITIDO', 'DESIGNADO', 'DESIERTO', 'IMPUGNADO')),
  jurado_json TEXT NOT NULL DEFAULT '[]',
  orden_merito_json TEXT NOT NULL DEFAULT '[]',
  fecha_toma_posesion TEXT,
  vencimiento_orden_merito TEXT,
  observaciones TEXT,
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 9. Convenios y Acuerdos Institucionales (ROM Arts. 89-92: Prácticas Profesionalizantes, extensión, talleres)
CREATE TABLE IF NOT EXISTS convenios_institucionales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contraparte TEXT NOT NULL,
  tipo_contraparte TEXT NOT NULL DEFAULT 'ORGANISMO_COMUNITARIO' CHECK (
    tipo_contraparte IN ('INSTITUCION_EDUCATIVA', 'EMPRESA_PRODUCTIVA', 'ORGANISMO_PUBLICO', 'ORGANISMO_COMUNITARIO')
  ),
  objeto TEXT NOT NULL,
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  fecha_firma TEXT NOT NULL,
  fecha_vencimiento TEXT,
  estado TEXT NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('VIGENTE', 'EN_TRAMITE', 'VENCIDO', 'RESCINDIDO')),
  aprobado_dges INTEGER NOT NULL DEFAULT 0 CHECK (aprobado_dges IN (0, 1)),
  observaciones TEXT,
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 10. Libro de Entradas y Salidas (ROM Art. 38: Secretaría Administrativa)
CREATE TABLE IF NOT EXISTS libro_entradas_salidas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL CHECK (tipo IN ('ENTRADA', 'SALIDA')),
  numero_registro TEXT NOT NULL,
  fecha TEXT NOT NULL,
  remitente_destinatario TEXT NOT NULL,
  asunto TEXT NOT NULL,
  area_responsable TEXT,
  estado TEXT NOT NULL DEFAULT 'REGISTRADO' CHECK (estado IN ('REGISTRADO', 'EN_TRAMITE', 'RESUELTO', 'ARCHIVADO')),
  observaciones TEXT,
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_libro_es_fecha ON libro_entradas_salidas(fecha DESC, id DESC);

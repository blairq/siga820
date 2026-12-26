-- SIGA 820 — Esquema relacional inicial (Cloudflare D1 / SQLite)
-- 16 tablas normalizadas. Cero ORM, SQL directo puro.

PRAGMA foreign_keys = ON;

-- 1. usuarios
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA')),
  avatar_url TEXT,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 2. auditoria (log inmutable)
CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  accion TEXT NOT NULL,
  entidad TEXT NOT NULL,
  entidad_id TEXT,
  detalle_json TEXT,
  ip_o_origen TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_auditoria_entidad ON auditoria(entidad, entidad_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha ON auditoria(created_at DESC);

-- 3. planes_estudio
CREATE TABLE IF NOT EXISTS planes_estudio (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  nombre_corto TEXT NOT NULL,
  normativa TEXT NOT NULL,
  anio_inicio INTEGER NOT NULL,
  vigente INTEGER NOT NULL DEFAULT 1 CHECK (vigente IN (0, 1)),
  estado TEXT NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('VIGENTE', 'HISTORICO')),
  total_uc INTEGER NOT NULL,
  total_hc INTEGER,
  total_hr INTEGER,
  tiene_pareja_pedagogica INTEGER NOT NULL DEFAULT 0 CHECK (tiene_pareja_pedagogica IN (0, 1)),
  tiene_triple_eje INTEGER NOT NULL DEFAULT 0 CHECK (tiene_triple_eje IN (0, 1)),
  imagen_portada TEXT,
  nota_institucional TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 4. materias
CREATE TABLE IF NOT EXISTS materias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  anio INTEGER NOT NULL CHECK (anio IN (1, 2, 3)),
  regimen TEXT NOT NULL CHECK (regimen IN ('ANUAL', '1C', '2C', '3C', '4C', '5C', '6C')),
  campo TEXT NOT NULL CHECK (campo IN ('FG', 'FF', 'FE', 'PP')),
  nombre TEXT NOT NULL,
  hc_semanales INTEGER NOT NULL,
  hc_totales INTEGER NOT NULL,
  cantidad_docentes INTEGER NOT NULL DEFAULT 1 CHECK (cantidad_docentes >= 1),
  nota_auditoria TEXT,
  UNIQUE (plan_id, numero)
);
CREATE INDEX IF NOT EXISTS idx_materias_plan_anio ON materias(plan_id, anio, numero);

-- 5. correlatividades (soporta los 6 tipos normativos de Chubut)
CREATE TABLE IF NOT EXISTS correlatividades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE CASCADE,
  materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN (
    'REQUIERE_REGULAR',
    'REQUIERE_APROBADA_CURSAR',
    'REQUIERE_APROBADA_FINAL',
    'ANIO_COMPLETO_REGULAR',
    'ANIO_COMPLETO_APROBADO',
    'ANIO_COMPLETO_APROBADO_FINAL'
  )),
  requiere_materia_id INTEGER REFERENCES materias(id) ON DELETE CASCADE,
  requiere_anio INTEGER CHECK (requiere_anio IS NULL OR requiere_anio IN (1, 2, 3)),
  CHECK (
    (requiere_materia_id IS NOT NULL AND requiere_anio IS NULL) OR
    (requiere_materia_id IS NULL AND requiere_anio IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_correlatividades_materia ON correlatividades(materia_id);
CREATE INDEX IF NOT EXISTS idx_correlatividades_plan ON correlatividades(plan_id);

-- 6. estudiantes
CREATE TABLE IF NOT EXISTS estudiantes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER UNIQUE REFERENCES usuarios(id) ON DELETE SET NULL,
  dni TEXT NOT NULL UNIQUE,
  apellido TEXT NOT NULL,
  nombre TEXT NOT NULL,
  email_contacto TEXT,
  telefono TEXT,
  fecha_nacimiento TEXT,
  ciudad_nacimiento TEXT,
  provincia_nacimiento TEXT,
  pais_nacimiento TEXT DEFAULT 'Argentina',
  condicion_ingreso TEXT NOT NULL DEFAULT 'SECUNDARIO_COMPLETO' CHECK (
    condicion_ingreso IN ('SECUNDARIO_COMPLETO', 'ADEUDA_MATERIAS', 'ARTICULO_7', 'PASE', 'EXTRANJERO')
  ),
  trayecto_introductorio INTEGER NOT NULL DEFAULT 1 CHECK (trayecto_introductorio IN (0, 1)),
  es_demo INTEGER NOT NULL DEFAULT 0 CHECK (es_demo IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_estudiantes_apellido ON estudiantes(apellido, nombre);

-- 7. inscripciones_carrera (permite estudiantes multi-carrera)
CREATE TABLE IF NOT EXISTS inscripciones_carrera (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE RESTRICT,
  cohorte INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'REGULAR' CHECK (
    estado IN ('REGULAR', 'EGRESADO', 'INACTIVO', 'PASE', 'ABANDONO')
  ),
  fecha_inscripcion TEXT,
  fecha_egreso TEXT,
  legajo_interno TEXT,
  UNIQUE (estudiante_id, plan_id)
);
CREATE INDEX IF NOT EXISTS idx_inscripciones_carrera_plan ON inscripciones_carrera(plan_id, cohorte);

-- 8. docentes_perfil (con flags opt-in de privacidad filtrados en backend)
CREATE TABLE IF NOT EXISTS docentes_perfil (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
  dni TEXT UNIQUE,
  apellido TEXT NOT NULL,
  nombre TEXT NOT NULL,
  titulo_habilitante TEXT,
  email_contacto TEXT,
  telefono TEXT,
  classroom_code TEXT,
  horario_consulta TEXT,
  mostrar_email INTEGER NOT NULL DEFAULT 0 CHECK (mostrar_email IN (0, 1)),
  mostrar_telefono INTEGER NOT NULL DEFAULT 0 CHECK (mostrar_telefono IN (0, 1)),
  mostrar_classroom INTEGER NOT NULL DEFAULT 1 CHECK (mostrar_classroom IN (0, 1)),
  mostrar_horario INTEGER NOT NULL DEFAULT 1 CHECK (mostrar_horario IN (0, 1)),
  es_demo INTEGER NOT NULL DEFAULT 0 CHECK (es_demo IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 9. catedras
CREATE TABLE IF NOT EXISTS catedras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE CASCADE,
  materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
  ciclo_lectivo INTEGER NOT NULL,
  cuatrimestre TEXT NOT NULL DEFAULT 'ANUAL',
  comision TEXT NOT NULL DEFAULT 'A',
  horario TEXT,
  aula TEXT,
  classroom_code TEXT,
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
  UNIQUE (materia_id, ciclo_lectivo, comision)
);
CREATE INDEX IF NOT EXISTS idx_catedras_plan_ciclo ON catedras(plan_id, ciclo_lectivo);

-- 10. catedra_docentes (N:M para parejas pedagógicas)
CREATE TABLE IF NOT EXISTS catedra_docentes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
  docente_perfil_id INTEGER NOT NULL REFERENCES docentes_perfil(id) ON DELETE CASCADE,
  rol_en_catedra TEXT NOT NULL DEFAULT 'TITULAR' CHECK (
    rol_en_catedra IN ('TITULAR', 'PAREJA_PEDAGOGICA', 'SUPLENTE', 'AYUDANTE')
  ),
  UNIQUE (catedra_id, docente_perfil_id)
);

-- 11. ventanas_inscripcion
CREATE TABLE IF NOT EXISTS ventanas_inscripcion (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('CURSADA', 'FINAL', 'INGRESO')),
  plan_id INTEGER REFERENCES planes_estudio(id) ON DELETE SET NULL,
  fecha_inicio TEXT NOT NULL,
  fecha_fin TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
  descripcion TEXT,
  creada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 12. inscripciones_cursada
CREATE TABLE IF NOT EXISTS inscripciones_cursada (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  inscripcion_carrera_id INTEGER NOT NULL REFERENCES inscripciones_carrera(id) ON DELETE CASCADE,
  catedra_id INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
  materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
  ciclo_lectivo INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'INSCRIPTO' CHECK (
    estado IN ('INSCRIPTO', 'BAJA', 'REGULAR', 'PROMOCIONADO', 'DESAPROBADO')
  ),
  es_excepcion INTEGER NOT NULL DEFAULT 0 CHECK (es_excepcion IN (0, 1)),
  motivo_excepcion TEXT,
  autorizada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (estudiante_id, catedra_id)
);
CREATE INDEX IF NOT EXISTS idx_inscripciones_cursada_est ON inscripciones_cursada(estudiante_id, ciclo_lectivo);

-- 13. mesas_final
CREATE TABLE IF NOT EXISTS mesas_final (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE CASCADE,
  materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
  ciclo_lectivo INTEGER NOT NULL,
  llamado TEXT NOT NULL,
  fecha TEXT NOT NULL,
  hora TEXT,
  aula TEXT,
  presidente_id INTEGER REFERENCES docentes_perfil(id) ON DELETE SET NULL,
  vocal1_id INTEGER REFERENCES docentes_perfil(id) ON DELETE SET NULL,
  vocal2_id INTEGER REFERENCES docentes_perfil(id) ON DELETE SET NULL,
  libro TEXT,
  folio TEXT,
  estado TEXT NOT NULL DEFAULT 'ABIERTA' CHECK (estado IN ('ABIERTA', 'CERRADA', 'SUSPENDIDA')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_mesas_final_plan_fecha ON mesas_final(plan_id, fecha);

-- 14. inscripciones_final
CREATE TABLE IF NOT EXISTS inscripciones_final (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  inscripcion_carrera_id INTEGER NOT NULL REFERENCES inscripciones_carrera(id) ON DELETE CASCADE,
  mesa_final_id INTEGER NOT NULL REFERENCES mesas_final(id) ON DELETE CASCADE,
  materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
  condicion_mesa TEXT NOT NULL DEFAULT 'REGULAR' CHECK (condicion_mesa IN ('REGULAR', 'LIBRE')),
  estado TEXT NOT NULL DEFAULT 'INSCRIPTO' CHECK (estado IN ('INSCRIPTO', 'BAJA', 'PRESENTE', 'AUSENTE')),
  es_excepcion INTEGER NOT NULL DEFAULT 0 CHECK (es_excepcion IN (0, 1)),
  motivo_excepcion TEXT,
  autorizada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (estudiante_id, mesa_final_id)
);
CREATE INDEX IF NOT EXISTS idx_inscripciones_final_mesa ON inscripciones_final(mesa_final_id);

-- 15. calificaciones (inmutable / append-only)
CREATE TABLE IF NOT EXISTS calificaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  inscripcion_carrera_id INTEGER NOT NULL REFERENCES inscripciones_carrera(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES planes_estudio(id) ON DELETE RESTRICT,
  materia_id INTEGER NOT NULL REFERENCES materias(id) ON DELETE RESTRICT,
  instancia TEXT NOT NULL CHECK (instancia IN ('CURSADA', 'FINAL', 'LIBRE', 'EQUIVALENCIA')),
  condicion TEXT NOT NULL CHECK (
    condicion IN ('Promocionada', 'Cursada', 'Final', 'Libre', 'Equivalencia', 'Desaprobada', 'Ausente')
  ),
  nota REAL CHECK (nota IS NULL OR (nota >= 1 AND nota <= 10)),
  ausente INTEGER NOT NULL DEFAULT 0 CHECK (ausente IN (0, 1)),
  fecha TEXT,
  libro_folio TEXT,
  resolucion_equivalencia TEXT,
  observaciones TEXT,
  origen TEXT NOT NULL DEFAULT 'SISTEMA' CHECK (origen IN ('SISTEMA', 'IMPORTACION_EXCEL', 'DEMO')),
  cargada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_calificaciones_est_mat ON calificaciones(estudiante_id, materia_id, fecha, id);
CREATE INDEX IF NOT EXISTS idx_calificaciones_plan ON calificaciones(plan_id, estudiante_id);

-- 16. documentos_estudiante (soporte dual D1 base64 / R2)
CREATE TABLE IF NOT EXISTS documentos_estudiante (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN (
    'DNI_FRENTE',
    'DNI_DORSO',
    'TITULO_SECUNDARIO',
    'CONSTANCIA_ADEUDO',
    'PARTIDA_NACIMIENTO',
    'CERTIFICADO_MEDICO',
    'ARTICULO_7',
    'PASE',
    'OTRO'
  )),
  nombre_archivo TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  tamano_bytes INTEGER NOT NULL CHECK (tamano_bytes >= 0),
  storage_mode TEXT NOT NULL DEFAULT 'D1' CHECK (storage_mode IN ('D1', 'R2')),
  archivo_base64 TEXT,
  r2_key TEXT,
  estado_validacion TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (
    estado_validacion IN ('PENDIENTE', 'APROBADO', 'RECHAZADO', 'OBSERVADO')
  ),
  observacion_secretaria TEXT,
  subido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  revisado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  revisado_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (storage_mode = 'D1' AND archivo_base64 IS NOT NULL) OR
    (storage_mode = 'R2' AND r2_key IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_documentos_estudiante_est ON documentos_estudiante(estudiante_id, estado_validacion);

-- 17. rbac_rol_permisos (matriz dinámica RBAC configurable desde Admin)
CREATE TABLE IF NOT EXISTS rbac_rol_permisos (
  rol TEXT NOT NULL CHECK (rol IN ('ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA')),
  permiso TEXT NOT NULL,
  habilitado INTEGER NOT NULL CHECK (habilitado IN (0, 1)),
  updated_by INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (rol, permiso)
);

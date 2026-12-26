import type { D1Database, Fetcher, R2Bucket } from '@cloudflare/workers-types';

export type RolUsuario =
  | 'ESTUDIANTE'
  | 'DOCENTE'
  | 'SECRETARIA'
  | 'ADMIN'
  | 'AUDITORIA';

export type CondicionIngreso =
  | 'SECUNDARIO_COMPLETO'
  | 'ADEUDA_MATERIAS'
  | 'ARTICULO_7'
  | 'PASE'
  | 'EXTRANJERO';

export type EstadoInscripcionCarrera =
  | 'REGULAR'
  | 'EGRESADO'
  | 'INACTIVO'
  | 'PASE'
  | 'ABANDONO';

export type RolCatedra =
  | 'TITULAR'
  | 'PAREJA_PEDAGOGICA'
  | 'INTERINO'
  | 'SUPLENTE'
  | 'AYUDANTE'
  | 'JTP'
  | 'TUTOR'
  | (string & {});

export type TipoVentana = 'CURSADA' | 'FINAL' | 'INGRESO';

export type EstadoInscripcionCursada =
  | 'INSCRIPTO'
  | 'BAJA'
  | 'REGULAR'
  | 'PROMOCIONADO'
  | 'DESAPROBADO';

export type EstadoMesaFinal = 'ABIERTA' | 'CERRADA' | 'SUSPENDIDA';

export type CondicionMesaFinal = 'REGULAR' | 'LIBRE';

export type EstadoInscripcionFinal =
  | 'INSCRIPTO'
  | 'BAJA'
  | 'PRESENTE'
  | 'AUSENTE';

export type InstanciaCalificacion =
  | 'CURSADA'
  | 'FINAL'
  | 'LIBRE'
  | 'EQUIVALENCIA';

export type CondicionCalificacion =
  | 'Promocionada'
  | 'Cursada'
  | 'Final'
  | 'Libre'
  | 'Equivalencia'
  | 'Desaprobada'
  | 'Ausente';

export type OrigenCalificacion = 'SISTEMA' | 'IMPORTACION_EXCEL' | 'DEMO';

export type TipoDocumentoEstudiante =
  | 'DNI_FRENTE'
  | 'DNI_DORSO'
  | 'TITULO_SECUNDARIO'
  | 'CONSTANCIA_ADEUDO'
  | 'PARTIDA_NACIMIENTO'
  | 'CERTIFICADO_MEDICO'
  | 'ARTICULO_7'
  | 'PASE'
  | 'OTRO';

export type StorageMode = 'D1' | 'R2';

export type EstadoValidacionDocumento =
  | 'PENDIENTE'
  | 'APROBADO'
  | 'RECHAZADO'
  | 'OBSERVADO';

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  DOCS_BUCKET?: R2Bucket;
  AUTH_MODE?: 'demo' | 'google';
  ALLOWED_DOMAINS?: string;
  ALLOWED_EMAILS?: string;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  APP_NAME?: string;
  INSTITUTION_NAME?: string;
  INSTITUTION_CITY?: string;
}

export interface UsuarioRow {
  id: number;
  email: string;
  nombre: string;
  rol: RolUsuario;
  avatar_url: string | null;
  activo: number;
  created_at: string;
  updated_at: string;
}

export interface AuditoriaRow {
  id: number;
  usuario_id: number | null;
  accion: string;
  entidad: string;
  entidad_id: string | null;
  detalle_json: string | null;
  ip_o_origen: string | null;
  created_at: string;
}

export interface PlanEstudioRow {
  id: number;
  codigo: string;
  nombre: string;
  nombre_corto: string;
  normativa: string;
  anio_inicio: number;
  vigente: number;
  estado: 'VIGENTE' | 'HISTORICO';
  total_uc: number;
  total_hc: number | null;
  total_hr: number | null;
  tiene_pareja_pedagogica: number;
  tiene_triple_eje: number;
  imagen_portada: string | null;
  nota_institucional: string | null;
  created_at: string;
}

export interface MateriaRow {
  id: number;
  plan_id: number;
  numero: number;
  anio: number;
  regimen: string;
  campo: string;
  nombre: string;
  hc_semanales: number;
  hc_totales: number;
  cantidad_docentes: number;
  nota_auditoria: string | null;
}

export interface CorrelatividadRow {
  id: number;
  plan_id: number;
  materia_id: number;
  tipo: string;
  requiere_materia_id: number | null;
  requiere_anio: number | null;
}

export interface EstudianteRow {
  id: number;
  usuario_id: number | null;
  dni: string;
  apellido: string;
  nombre: string;
  email_contacto: string | null;
  telefono: string | null;
  fecha_nacimiento: string | null;
  ciudad_nacimiento: string | null;
  provincia_nacimiento: string | null;
  pais_nacimiento: string | null;
  condicion_ingreso: CondicionIngreso;
  trayecto_introductorio: number;
  es_demo: number;
  created_at: string;
  updated_at: string;
}

export interface InscripcionCarreraRow {
  id: number;
  estudiante_id: number;
  plan_id: number;
  cohorte: number;
  estado: EstadoInscripcionCarrera;
  fecha_inscripcion: string | null;
  fecha_egreso: string | null;
  legajo_interno: string | null;
}

export interface DocentePerfilRow {
  id: number;
  usuario_id: number;
  dni: string | null;
  apellido: string;
  nombre: string;
  titulo_habilitante: string | null;
  email_contacto: string | null;
  telefono: string | null;
  classroom_code: string | null;
  horario_consulta: string | null;
  mostrar_email: number;
  mostrar_telefono: number;
  mostrar_classroom: number;
  mostrar_horario: number;
  es_demo: number;
  updated_at: string;
}

export interface CatedraRow {
  id: number;
  plan_id: number;
  materia_id: number;
  ciclo_lectivo: number;
  cuatrimestre: string;
  comision: string;
  horario: string | null;
  aula: string | null;
  classroom_code: string | null;
  activa: number;
}

export interface CatedraDocenteRow {
  id: number;
  catedra_id: number;
  docente_perfil_id: number;
  rol_en_catedra: RolCatedra;
}

export interface VentanaInscripcionRow {
  id: number;
  nombre: string;
  tipo: TipoVentana;
  plan_id: number | null;
  fecha_inicio: string;
  fecha_fin: string;
  activa: number;
  descripcion: string | null;
  creada_por: number | null;
  created_at: string;
}

export interface InscripcionCursadaRow {
  id: number;
  estudiante_id: number;
  inscripcion_carrera_id: number;
  catedra_id: number;
  materia_id: number;
  ciclo_lectivo: number;
  estado: EstadoInscripcionCursada;
  es_excepcion: number;
  motivo_excepcion: string | null;
  autorizada_por: number | null;
  created_at: string;
}

export interface MesaFinalRow {
  id: number;
  plan_id: number;
  materia_id: number;
  ciclo_lectivo: number;
  llamado: string;
  fecha: string;
  hora: string | null;
  aula: string | null;
  presidente_id: number | null;
  vocal1_id: number | null;
  vocal2_id: number | null;
  libro: string | null;
  folio: string | null;
  estado: EstadoMesaFinal;
  created_at: string;
}

export interface InscripcionFinalRow {
  id: number;
  estudiante_id: number;
  inscripcion_carrera_id: number;
  mesa_final_id: number;
  materia_id: number;
  condicion_mesa: CondicionMesaFinal;
  estado: EstadoInscripcionFinal;
  es_excepcion: number;
  motivo_excepcion: string | null;
  autorizada_por: number | null;
  created_at: string;
}

export interface CalificacionRow {
  id: number;
  estudiante_id: number;
  inscripcion_carrera_id: number;
  plan_id: number;
  materia_id: number;
  instancia: InstanciaCalificacion;
  condicion: CondicionCalificacion;
  nota: number | null;
  ausente: number;
  fecha: string | null;
  libro_folio: string | null;
  resolucion_equivalencia: string | null;
  observaciones: string | null;
  origen: OrigenCalificacion;
  cargada_por: number | null;
  created_at: string;
}

export interface DocumentoEstudianteRow {
  id: number;
  estudiante_id: number;
  tipo: TipoDocumentoEstudiante;
  nombre_archivo: string;
  mime_type: string;
  tamano_bytes: number;
  storage_mode: StorageMode;
  archivo_base64: string | null;
  r2_key: string | null;
  estado_validacion: EstadoValidacionDocumento;
  observacion_secretaria: string | null;
  subido_por: number | null;
  revisado_por: number | null;
  revisado_at: string | null;
  created_at: string;
}

/* ------------------------------------------------------------------ */
/* Contrato compartido de importación (generate_seed_from_zip.py <->  */
/* POST /api/admin/seed-import <-> src/db/seed.ts)                    */
/* ------------------------------------------------------------------ */

export interface SeedImportEstudiante {
  dni: string;
  apellido: string;
  nombre: string;
  fechaNacimiento: string | null;
  ciudadNacimiento: string | null;
  provinciaNacimiento: string | null;
  paisNacimiento: string | null;
  emailContacto?: string | null;
  telefono?: string | null;
  condicionIngreso?: CondicionIngreso;
  trayectoIntroductorio?: boolean;
}

export interface SeedImportInscripcion {
  dni: string;
  planCodigo: string;
  cohorte: number;
  estado: EstadoInscripcionCarrera;
  fechaEgreso: string | null;
  legajoInterno?: string | null;
}

export interface SeedImportCalificacion {
  dni: string;
  planCodigo: string;
  materiaNumero: number;
  instancia: InstanciaCalificacion;
  condicion: CondicionCalificacion;
  nota: number | null;
  ausente: boolean;
  fecha: string | null;
  libroFolio?: string | null;
  resolucionEquivalencia?: string | null;
  observaciones?: string | null;
}

export interface SeedImportRbacPermiso {
  rol: RolUsuario;
  permiso: string;
  habilitado: boolean;
}

export interface SeedImportStats {
  totalFilasLeidas: number;
  estudiantesUnicos: number;
  estudiantesMultiCarrera: number;
  inscripcionesValidas: number;
  calificacionesValidas: number;
  rbacPermisos?: number;
  erroresDetectados: number;
  erroresPorTipo: Record<string, number>;
  porCarrera: Record<
    string,
    {
      filas: number;
      inscripciones: number;
      calificaciones: number;
      egresados: number;
      duplicadosIntraCarrera: number;
      errores: number;
    }
  >;
  anonimizado: boolean;
}

export interface SeedImportPayload {
  version: '1.0';
  source: string;
  generatedAt: string;
  stats: SeedImportStats;
  estudiantes: SeedImportEstudiante[];
  inscripciones: SeedImportInscripcion[];
  calificaciones: SeedImportCalificacion[];
  rbacPermisos?: SeedImportRbacPermiso[];
}

export interface SeedPlanesSummary {
  planes: number;
  materias: number;
  correlatividades: number;
}

export interface SeedDemoSummary {
  planes: SeedPlanesSummary;
  usuarios: number;
  docentes: number;
  estudiantes: number;
  inscripcionesCarrera: number;
  catedras: number;
  catedraDocentes: number;
  ventanas: number;
  mesasFinal: number;
  calificaciones: number;
  documentos: number;
  rbacPermisos: number;
}

export interface SeedImportResult {
  estudiantesInsertados: number;
  estudiantesActualizados: number;
  inscripcionesInsertadas: number;
  inscripcionesOmitidas: number;
  calificacionesInsertadas: number;
  calificacionesOmitidasDuplicadas: number;
  rbacPermisosAplicados: number;
  errores: string[];
}

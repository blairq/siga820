/**
 * Tipos del dominio académico de SIGA 820 (ISET N° 820, Trelew, Chubut).
 * Módulo 100% puro TypeScript: sin imports de Node.js ni dependencias externas.
 */

export type RegimenMateria =
  | 'ANUAL'
  | 'CUATRIMESTRAL_1'
  | 'CUATRIMESTRAL_2'
  | 'CUATRIMESTRAL_3'
  | 'CUATRIMESTRAL_4'
  | 'CUATRIMESTRAL_5'
  | 'CUATRIMESTRAL_6';

export type TipoReglaCorrelatividad =
  | 'REQUIERE_REGULAR'
  | 'REQUIERE_APROBADA_CURSAR'
  | 'REQUIERE_APROBADA_FINAL'
  | 'ANIO_COMPLETO_REGULAR'
  | 'ANIO_COMPLETO_APROBADO'
  | 'ANIO_COMPLETO_APROBADO_FINAL';

export interface CorrelatividadRegla {
  tipo: TipoReglaCorrelatividad;
  /** Número de unidad curricular requerida (para reglas individuales). */
  materiaRequerida?: number;
  /** Año académico completo requerido (1, 2 o 3; para reglas ANIO_COMPLETO_*). */
  anioRequerido?: number;
}

export interface MateriaPlan {
  numero: number;
  nombre: string;
  anio: 1 | 2 | 3;
  regimen: RegimenMateria;
  horasCatedra: number;
  parejaPedagogica?: boolean;
  docentesCount?: number;
  notas?: string;
  correlatividades: CorrelatividadRegla[];
}

export interface PlanEstudio {
  codigo: string;
  nombreOficial: string;
  nombreCorto?: string;
  normativa: string;
  anioPlan?: number;
  vigente: boolean;
  totalMaterias: number;
  cargaHorariaCatedra?: number;
  cargaHorariaReloj?: number;
  notasValidacion?: string;
  materias: MateriaPlan[];
}

export type InstanciaCalificacion = 'CURSADA' | 'FINAL' | 'LIBRE' | 'EQUIVALENCIA';

export type CondicionCalificacion =
  | 'Promocionada'
  | 'Final'
  | 'Libre'
  | 'Equivalencia'
  | 'Cursada'
  | 'Desaprobada'
  | 'Ausente';

export interface Calificacion {
  id?: number | string;
  materiaNumero: number;
  instancia: InstanciaCalificacion;
  condicion: CondicionCalificacion;
  nota: number | null;
  ausente: boolean;
  fecha: string;
  createdAt?: string;
  /** Secuencia opcional para desempatar registros con la misma fecha. */
  seq?: number;
  resolucionEquivalencia?: string | null;
  observaciones?: string | null;
  /** Snapshot inmutable de la normativa RAM vigente al momento de calificar. */
  ramNormativa?: string | null;
  ramNotaMinAprobacion?: number | null;
  /** Veredicto histórico congelado (true = acreditó aprobación bajo el RAM de esa época). */
  ramAcreditaAprobacion?: boolean | null;
}

export type EstadoMateria = 'APROBADA' | 'REGULAR' | 'DESAPROBADA' | 'PENDIENTE';

export type ContextoEvaluacion = 'CURSAR' | 'FINAL';

export interface FaltanteCorrelatividad {
  tipo: TipoReglaCorrelatividad;
  materiaNumero?: number;
  materiaNombre?: string;
  anio?: number;
  motivo: string;
}

export interface ResultadoCorrelatividad {
  habilitada: boolean;
  faltantes: FaltanteCorrelatividad[];
}

export interface DetalleEstadoMateria {
  estado: EstadoMateria;
  ultimaCalificacion: Calificacion | null;
  aprobacion: Calificacion | null;
  cursada: Calificacion | null;
  intentosCount: number;
}

export interface EstadoMateriaEvaluado {
  numero: number;
  nombre: string;
  anio: 1 | 2 | 3;
  regimen: RegimenMateria;
  estado: EstadoMateria;
  notaFinal: number | null;
  condicionActual: CondicionCalificacion | null;
  fechaUltima: string | null;
  cursar: ResultadoCorrelatividad;
  final: ResultadoCorrelatividad;
  intentosCount: number;
}

export interface ResumenPlanEvaluado {
  totalMaterias: number;
  aprobadas: number;
  regulares: number;
  pendientes: number;
  desaprobadas: number;
  disponiblesCursar: number;
  disponiblesFinal: number;
  porcentajeAvance: number;
}

export interface ResultadoPlanCompleto {
  planCodigo: string;
  planNombre: string;
  materias: EstadoMateriaEvaluado[];
  resumen: ResumenPlanEvaluado;
}

export interface MateriaDesbloqueada {
  numero: number;
  nombre: string;
  anio: 1 | 2 | 3;
}

export interface SimulacionAvanceResultado {
  aprobacionesHipoteticas: number[];
  antesDisponiblesCursar: number[];
  despuesDisponiblesCursar: number[];
  desbloqueadasCursar: MateriaDesbloqueada[];
  desbloqueadasFinal: MateriaDesbloqueada[];
  porcentajeAvanceAntes: number;
  porcentajeAvanceDespues: number;
}

export interface CalificacionInput {
  condicion: CondicionCalificacion;
  nota: number | null | undefined;
  ausente?: boolean;
  instancia?: InstanciaCalificacion;
  resolucionEquivalencia?: string | null;
  fecha?: string;
}

export interface CalificacionNormalizada {
  condicion: CondicionCalificacion;
  nota: number | null;
  ausente: boolean;
  instancia: InstanciaCalificacion;
  resolucionEquivalencia: string | null;
}

export interface ResultadoValidacionRAM {
  valido: boolean;
  errores: string[];
  normalizado?: CalificacionNormalizada;
}

export interface OpcionesPromedio {
  incluirEquivalencias?: boolean;
}

export interface ResultadoPromedio {
  promedio: number | null;
  promedioTexto: string;
  promedioEnLetras: string | null;
  materiasAprobadas: number;
  materiasConNota: number;
  equivalencias: number;
  incluirEquivalencias: boolean;
}

export interface MateriaConstancia {
  numero: number;
  nombre: string;
  condicion: CondicionCalificacion;
  fecha: string;
  nota: number | null;
  resolucionEquivalencia?: string | null;
}

export interface DatosConstancia {
  estudianteNombre: string;
  estudianteDni: string;
  carreraNombreOficial: string;
  planNormativa?: string;
  cohorte?: number | string;
  materiasAprobadas: MateriaConstancia[];
  totalMateriasPlan: number;
  fechaEmision: string;
  ciudad?: string;
  incluirEquivalenciasEnPromedio?: boolean;
  esProvisoria?: boolean;
  autoridadNombre?: string;
  autoridadCargo?: string;
}

export interface TextoConstancia {
  titulo: string;
  encabezadoInstitucional: string;
  cuerpoLegal: string;
  pieDePagina: string;
  promedio: ResultadoPromedio;
  fechaEmisionTexto: string;
}

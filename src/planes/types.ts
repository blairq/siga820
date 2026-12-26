export type CampoFormativo = 'FG' | 'FF' | 'FE' | 'PP';

export type RegimenCursado = 'ANUAL' | '1C' | '2C' | '3C' | '4C' | '5C' | '6C';

export type TipoCorrelatividad =
  | 'REQUIERE_REGULAR'
  | 'REQUIERE_APROBADA_CURSAR'
  | 'REQUIERE_APROBADA_FINAL'
  | 'ANIO_COMPLETO_REGULAR'
  | 'ANIO_COMPLETO_APROBADO'
  | 'ANIO_COMPLETO_APROBADO_FINAL';

export interface CorrelatividadesMateria {
  reg?: number[];
  aprobCursar?: number[];
  aprobFinal?: number[];
  anioCompletoRegular?: number[];
  anioCompletoAprobado?: number[];
  anioCompletoAprobadoFinal?: number[];
}

export interface MateriaPlan {
  numero: number;
  anio: 1 | 2 | 3;
  regimen: RegimenCursado;
  campo: CampoFormativo;
  nombre: string;
  hcSemanales: number;
  hcTotales: number;
  cantidadDocentes?: number;
  notaAuditoria?: string;
  correlativas: CorrelatividadesMateria;
}

export interface PlanEstudioJSON {
  codigo: string;
  nombre: string;
  nombreCorto: string;
  normativa: string;
  anioInicio: number;
  vigente: true;
  estado: 'VIGENTE';
  totalUC: number;
  totalHC: number;
  totalHR: number;
  tieneParejaPedagogica: boolean;
  tieneTripleEje: boolean;
  imagenPortada: string;
  notaInstitucional?: string;
  materias: MateriaPlan[];
}

export interface PlanHistoricoJSON {
  codigo: string;
  nombre: string;
  nombreCorto: string;
  normativa: string;
  anioInicio: number;
  vigente: false;
  estado: 'HISTORICO';
  totalUC: number;
  totalHC: number | null;
  totalHR: number | null;
  tieneParejaPedagogica: boolean;
  tieneTripleEje: boolean;
  imagenPortada: string | null;
  notaInstitucional: string;
  materias: MateriaPlan[];
}

export interface CorrelatividadPlana {
  materiaNumero: number;
  tipo: TipoCorrelatividad;
  requiereMateriaNumero: number | null;
  requiereAnio: number | null;
}

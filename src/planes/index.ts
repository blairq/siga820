import confeccion2020 from './confeccion-2020.json';
import gestionAdministrativa2019 from './gestion-administrativa-2019.json';
import logistica2023 from './logistica-2023.json';
import multimedios2022 from './multimedios-2022.json';
import calidad2017 from './calidad-2017.json';
import historicos from './historicos.json';
import type {
  CampoFormativo,
  CorrelatividadPlana,
  PlanEstudioJSON,
  PlanHistoricoJSON,
  RegimenCursado,
} from './types';

export * from './types';

export const PLANES_VIGENTES: readonly PlanEstudioJSON[] = [
  confeccion2020 as PlanEstudioJSON,
  gestionAdministrativa2019 as PlanEstudioJSON,
  logistica2023 as PlanEstudioJSON,
  multimedios2022 as PlanEstudioJSON,
  calidad2017 as PlanEstudioJSON,
];

export const PLANES_HISTORICOS: readonly PlanHistoricoJSON[] =
  historicos as PlanHistoricoJSON[];

export const TODOS_LOS_PLANES: readonly (PlanEstudioJSON | PlanHistoricoJSON)[] = [
  ...PLANES_VIGENTES,
  ...PLANES_HISTORICOS,
];

export const CAMPO_LABELS: Record<CampoFormativo, string> = {
  FG: 'Formación General',
  FF: 'Formación de Fundamento',
  FE: 'Formación Específica',
  PP: 'Práctica Profesionalizante',
};

export const REGIMEN_LABELS: Record<RegimenCursado, string> = {
  ANUAL: 'Anual',
  '1C': '1° Cuatrimestre',
  '2C': '2° Cuatrimestre',
  '3C': '3° Cuatrimestre',
  '4C': '4° Cuatrimestre',
  '5C': '5° Cuatrimestre',
  '6C': '6° Cuatrimestre',
};

export function getPlanByCodigo(
  codigo: string
): PlanEstudioJSON | PlanHistoricoJSON | undefined {
  return TODOS_LOS_PLANES.find((p) => p.codigo === codigo);
}

export function expandCorrelatividades(
  plan: PlanEstudioJSON | PlanHistoricoJSON
): CorrelatividadPlana[] {
  const out: CorrelatividadPlana[] = [];
  for (const materia of plan.materias) {
    const c = materia.correlativas;
    for (const req of c.reg ?? []) {
      out.push({
        materiaNumero: materia.numero,
        tipo: 'REQUIERE_REGULAR',
        requiereMateriaNumero: req,
        requiereAnio: null,
      });
    }
    for (const req of c.aprobCursar ?? []) {
      out.push({
        materiaNumero: materia.numero,
        tipo: 'REQUIERE_APROBADA_CURSAR',
        requiereMateriaNumero: req,
        requiereAnio: null,
      });
    }
    for (const req of c.aprobFinal ?? []) {
      out.push({
        materiaNumero: materia.numero,
        tipo: 'REQUIERE_APROBADA_FINAL',
        requiereMateriaNumero: req,
        requiereAnio: null,
      });
    }
    for (const anio of c.anioCompletoRegular ?? []) {
      out.push({
        materiaNumero: materia.numero,
        tipo: 'ANIO_COMPLETO_REGULAR',
        requiereMateriaNumero: null,
        requiereAnio: anio,
      });
    }
    for (const anio of c.anioCompletoAprobado ?? []) {
      out.push({
        materiaNumero: materia.numero,
        tipo: 'ANIO_COMPLETO_APROBADO',
        requiereMateriaNumero: null,
        requiereAnio: anio,
      });
    }
    for (const anio of c.anioCompletoAprobadoFinal ?? []) {
      out.push({
        materiaNumero: materia.numero,
        tipo: 'ANIO_COMPLETO_APROBADO_FINAL',
        requiereMateriaNumero: null,
        requiereAnio: anio,
      });
    }
  }
  return out;
}

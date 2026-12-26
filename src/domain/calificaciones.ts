/**
 * Validación de calificaciones según el Régimen Académico Marco (RAM)
 * Res. MECH N° 640/14 de la Provincia del Chubut — ISET N° 820, Trelew.
 *
 * Módulo 100% puro TypeScript: sin imports de Node.js ni dependencias externas.
 */

import type {
  CalificacionInput,
  CondicionCalificacion,
  InstanciaCalificacion,
  ResultadoValidacionRAM,
} from './types';

const CONDICIONES_VALIDAS = new Set<CondicionCalificacion>([
  'Promocionada',
  'Final',
  'Libre',
  'Equivalencia',
  'Cursada',
  'Desaprobada',
  'Ausente',
]);

const INSTANCIAS_VALIDAS = new Set<InstanciaCalificacion>([
  'CURSADA',
  'FINAL',
  'LIBRE',
  'EQUIVALENCIA',
]);

function esEnteroValido(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isFinite(valor) && Number.isInteger(valor);
}

function instanciaPorDefecto(condicion: CondicionCalificacion): InstanciaCalificacion {
  switch (condicion) {
    case 'Promocionada':
    case 'Cursada':
      return 'CURSADA';
    case 'Libre':
      return 'LIBRE';
    case 'Equivalencia':
      return 'EQUIVALENCIA';
    case 'Final':
    case 'Desaprobada':
    case 'Ausente':
    default:
      return 'FINAL';
  }
}

export const RAM_NORMATIVA_VIGENTE = 'RAM Res. MECH 640/14';

export function buildRamSnapshotForCondicion(condicion: CondicionCalificacion): {
  ramNormativa: string;
  ramNotaMinAprobacion: number | null;
  ramAcreditaAprobacion: boolean;
} {
  switch (condicion) {
    case 'Promocionada':
      return { ramNormativa: RAM_NORMATIVA_VIGENTE, ramNotaMinAprobacion: 7, ramAcreditaAprobacion: true };
    case 'Final':
    case 'Libre':
      return { ramNormativa: RAM_NORMATIVA_VIGENTE, ramNotaMinAprobacion: 4, ramAcreditaAprobacion: true };
    case 'Equivalencia':
      return { ramNormativa: RAM_NORMATIVA_VIGENTE, ramNotaMinAprobacion: 4, ramAcreditaAprobacion: true };
    case 'Cursada':
      return { ramNormativa: RAM_NORMATIVA_VIGENTE, ramNotaMinAprobacion: 4, ramAcreditaAprobacion: false };
    case 'Desaprobada':
    case 'Ausente':
    default:
      return { ramNormativa: RAM_NORMATIVA_VIGENTE, ramNotaMinAprobacion: 4, ramAcreditaAprobacion: false };
  }
}

/**
 * Valida una calificación contra las reglas RAM (Res. MECH 640/14).
 * Devuelve errores claros en español ante cualquier combinación contradictoria o fuera de rango.
 */
export function validarCalificacionRAM(input: CalificacionInput): ResultadoValidacionRAM {
  const errores: string[] = [];

  if (!CONDICIONES_VALIDAS.has(input.condicion)) {
    return {
      valido: false,
      errores: [`La condición "${String(input.condicion)}" no es válida según el RAM.`],
    };
  }

  const ausente = input.ausente ?? input.condicion === 'Ausente';
  const notaRaw = input.nota === undefined ? null : input.nota;
  const instancia = input.instancia ?? instanciaPorDefecto(input.condicion);
  const resolucionEquivalencia =
    input.resolucionEquivalencia !== undefined && input.resolucionEquivalencia !== null
      ? input.resolucionEquivalencia.trim() || null
      : null;

  if (!INSTANCIAS_VALIDAS.has(instancia)) {
    errores.push(`La instancia "${String(instancia)}" no es válida.`);
  }

  if (notaRaw !== null && !esEnteroValido(notaRaw)) {
    errores.push('La nota debe ser un número entero (sin decimales) o estar vacía cuando corresponda.');
  }

  switch (input.condicion) {
    case 'Promocionada': {
      if (ausente) {
        errores.push('Una materia Promocionada no puede marcarse como Ausente.');
      }
      if (notaRaw === null) {
        errores.push('La condición Promocionada exige una nota entera entre 7 y 10.');
      } else if (esEnteroValido(notaRaw) && (notaRaw < 7 || notaRaw > 10)) {
        errores.push('Según el RAM, la condición Promocionada requiere una nota entera entre 7 y 10.');
      }
      break;
    }

    case 'Final': {
      if (ausente) {
        errores.push('Un Final aprobado no puede marcarse como Ausente.');
      }
      if (notaRaw === null) {
        errores.push('La condición Final exige una nota entera entre 4 y 10.');
      } else if (esEnteroValido(notaRaw) && (notaRaw < 4 || notaRaw > 10)) {
        errores.push('Según el RAM, la condición Final requiere una nota entera entre 4 y 10.');
      }
      break;
    }

    case 'Libre': {
      if (ausente) {
        errores.push('Un examen Libre aprobado no puede marcarse como Ausente.');
      }
      if (notaRaw === null) {
        errores.push('La condición Libre exige una nota entera entre 4 y 10.');
      } else if (esEnteroValido(notaRaw) && (notaRaw < 4 || notaRaw > 10)) {
        errores.push('Según el RAM, la condición Libre requiere una nota entera entre 4 y 10.');
      }
      break;
    }

    case 'Equivalencia': {
      if (ausente) {
        errores.push('Una Equivalencia no puede marcarse como Ausente.');
      }
      if (notaRaw !== null && esEnteroValido(notaRaw) && (notaRaw < 4 || notaRaw > 10)) {
        errores.push('Si se registra nota en una Equivalencia, debe ser un entero entre 4 y 10.');
      }
      break;
    }

    case 'Cursada': {
      if (ausente) {
        errores.push('Una Cursada aprobada no puede marcarse como Ausente.');
      }
      if (notaRaw !== null && esEnteroValido(notaRaw) && (notaRaw < 4 || notaRaw > 10)) {
        errores.push('Si se registra nota en una Cursada aprobada, debe ser un entero entre 4 y 10.');
      }
      break;
    }

    case 'Desaprobada': {
      if (ausente) {
        errores.push('Para inasistencia a mesa utilice la condición Ausente (no Desaprobada).');
      }
      if (notaRaw !== null && esEnteroValido(notaRaw) && (notaRaw < 1 || notaRaw > 3)) {
        errores.push('La condición Desaprobada solo admite notas enteras entre 1 y 3 (o sin nota).');
      }
      break;
    }

    case 'Ausente': {
      if (!ausente) {
        errores.push('La condición Ausente exige que el indicador ausente sea verdadero.');
      }
      if (notaRaw !== null) {
        errores.push('La condición Ausente no debe llevar nota numérica (debe ser nula).');
      }
      break;
    }
  }

  if (errores.length > 0) {
    return { valido: false, errores };
  }

  return {
    valido: true,
    errores: [],
    normalizado: {
      condicion: input.condicion,
      nota: notaRaw,
      ausente,
      instancia,
      resolucionEquivalencia,
    },
  };
}

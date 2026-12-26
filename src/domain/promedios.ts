/**
 * Cálculo de promedios, conversión a letras (estilo institucional Excel Parámetros)
 * y generación de texto legal para Constancia de Materias Aprobadas — ISET N° 820.
 *
 * Módulo 100% puro TypeScript: sin imports de Node.js ni dependencias externas.
 */

import { agruparHistorialPorMateria, obtenerDetalleMateria } from './correlatividades';
import type {
  Calificacion,
  DatosConstancia,
  OpcionesPromedio,
  ResultadoPromedio,
  TextoConstancia,
} from './types';

const UNIDADES_MIN = [
  'cero',
  'uno',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
  'diez',
  'once',
  'doce',
  'trece',
  'catorce',
  'quince',
  'dieciséis',
  'diecisiete',
  'dieciocho',
  'diecinueve',
  'veinte',
  'veintiuno',
  'veintidós',
  'veintitrés',
  'veinticuatro',
  'veinticinco',
  'veintiséis',
  'veintisiete',
  'veintiocho',
  'veintinueve',
];

const DECENAS = [
  '',
  '',
  'veinte',
  'treinta',
  'cuarenta',
  'cincuenta',
  'sesenta',
  'setenta',
  'ochenta',
  'noventa',
];

const MESES_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const NOMBRES_CARRERA_CORRUPTOS = new Set(['f', 'flores', 'n/a', 'na', '-', 'null', 'undefined']);

function capitalizar(texto: string): string {
  if (!texto) return texto;
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/**
 * Convierte una nota entera (0 a 10) a letras con mayúscula inicial.
 * Ejemplo: 8 -> "Ocho", 1 -> "Uno".
 */
export function notaALetras(nota: number): string {
  if (typeof nota !== 'number' || !Number.isFinite(nota) || !Number.isInteger(nota)) {
    throw new RangeError('La nota debe ser un número entero entre 0 y 10.');
  }
  if (nota < 0 || nota > 10) {
    throw new RangeError('La nota debe estar comprendida entre 0 y 10.');
  }
  return capitalizar(UNIDADES_MIN[nota]);
}

function dosDigitosALetras(centesimas: number): string {
  if (centesimas === 0) return 'cero cero';
  if (centesimas < 10) return `cero ${UNIDADES_MIN[centesimas]}`;
  if (centesimas < 30) return UNIDADES_MIN[centesimas];
  const d = Math.floor(centesimas / 10);
  const u = centesimas % 10;
  return u === 0 ? DECENAS[d] : `${DECENAS[d]} y ${UNIDADES_MIN[u]}`;
}

/**
 * Convierte un promedio numérico (0.00 a 10.00) al formato institucional en letras
 * de la hoja Parámetros del ISET N° 820: entero + "con" + décimas/centésimas.
 * Ejemplos:
 *  - 8.45  -> "ocho con cuarenta y cinco"
 *  - 7.05  -> "siete con cero cinco"
 *  - 10.00 -> "diez con cero cero"
 */
export function numeroALetrasPromedio(valor: number): string {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) {
    throw new RangeError('El promedio debe ser un número finito entre 0 y 10.');
  }
  if (valor < 0 || valor > 10) {
    throw new RangeError('El promedio debe estar comprendido entre 0 y 10.');
  }

  const totalCentesimas = Math.round(valor * 100);
  const entero = Math.floor(totalCentesimas / 100);
  const centesimas = totalCentesimas % 100;

  return `${UNIDADES_MIN[entero]} con ${dosDigitosALetras(centesimas)}`;
}

/**
 * Calcula el promedio académico sobre las unidades curriculares aprobadas únicas
 * derivadas del historial append-only.
 * Por defecto excluye las Equivalencias (criterio oficial histórico del libro de notas).
 */
export function calcularPromedio(
  calificaciones: readonly Calificacion[],
  opciones: OpcionesPromedio = {},
): ResultadoPromedio {
  const incluirEquivalencias = opciones.incluirEquivalencias ?? false;
  const agrupado = agruparHistorialPorMateria(calificaciones);

  let materiasAprobadas = 0;
  let equivalencias = 0;
  let suma = 0;
  let materiasConNota = 0;

  for (const [, registros] of agrupado) {
    const detalle = obtenerDetalleMateria(registros);
    if (detalle.estado !== 'APROBADA' || detalle.aprobacion === null) continue;

    materiasAprobadas++;
    const aprobacion = detalle.aprobacion;

    if (aprobacion.condicion === 'Equivalencia') {
      equivalencias++;
      if (!incluirEquivalencias) continue;
    }

    if (aprobacion.nota !== null && typeof aprobacion.nota === 'number') {
      suma += aprobacion.nota;
      materiasConNota++;
    }
  }

  if (materiasConNota === 0) {
    return {
      promedio: null,
      promedioTexto: '—',
      promedioEnLetras: null,
      materiasAprobadas,
      materiasConNota: 0,
      equivalencias,
      incluirEquivalencias,
    };
  }

  const promedio = Math.round((suma / materiasConNota) * 100) / 100;
  return {
    promedio,
    promedioTexto: promedio.toFixed(2).replace('.', ','),
    promedioEnLetras: numeroALetrasPromedio(promedio),
    materiasAprobadas,
    materiasConNota,
    equivalencias,
    incluirEquivalencias,
  };
}

function formatearDni(dni: string): string {
  const digitos = dni.replace(/\D/g, '');
  if (!digitos) return dni.trim();
  return digitos.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatearFechaLarga(fechaIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(fechaIso.trim());
  if (!match) return fechaIso.trim();
  const anio = Number(match[1]);
  const mes = Number(match[2]);
  const dia = Number(match[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return fechaIso.trim();
  return `${dia} de ${MESES_ES[mes - 1]} de ${anio}`;
}

function sanitizarNombreCarrera(nombre: string): string {
  const limpio = nombre.trim().replace(/\s+/g, ' ');
  if (limpio.length < 4 || NOMBRES_CARRERA_CORRUPTOS.has(limpio.toLowerCase())) {
    throw new Error(
      `Nombre oficial de carrera inválido o corrupto ("${nombre}"). Verifique el plan de estudios antes de emitir la constancia.`,
    );
  }
  return limpio;
}

/**
 * Genera el texto legal institucional de la Constancia de Materias Aprobadas
 * del Instituto Superior de Educación Tecnológica N° 820 (Trelew, Chubut).
 */
export function generarTextoConstancia(datos: DatosConstancia): TextoConstancia {
  const carreraNombre = sanitizarNombreCarrera(datos.carreraNombreOficial);
  const ciudad = (datos.ciudad ?? 'Trelew').trim();
  const fechaEmisionTexto = formatearFechaLarga(datos.fechaEmision);
  const dniFormateado = formatearDni(datos.estudianteDni);
  const incluirEquivalencias = datos.incluirEquivalenciasEnPromedio ?? false;

  const calificacionesAprobadas: Calificacion[] = datos.materiasAprobadas.map((m) => ({
    materiaNumero: m.numero,
    instancia:
      m.condicion === 'Equivalencia'
        ? 'EQUIVALENCIA'
        : m.condicion === 'Libre'
          ? 'LIBRE'
          : m.condicion === 'Promocionada'
            ? 'CURSADA'
            : 'FINAL',
    condicion: m.condicion,
    nota: m.nota,
    ausente: false,
    fecha: m.fecha,
    resolucionEquivalencia: m.resolucionEquivalencia ?? null,
  }));

  const promedio = calcularPromedio(calificacionesAprobadas, { incluirEquivalencias });
  const cantAprobadas = promedio.materiasAprobadas;
  const etiquetaUnidad = cantAprobadas === 1 ? 'unidad curricular aprobada' : 'unidades curriculares aprobadas';

  let clausulaPromedio: string;
  if (promedio.promedio !== null && promedio.promedioEnLetras !== null) {
    const criterioEquiv =
      promedio.equivalencias > 0
        ? incluirEquivalencias
          ? 'incluyendo equivalencias con calificación numérica'
          : 'sin incluir equivalencias'
        : '';
    clausulaPromedio = `registrando un promedio general de ${promedio.promedioTexto} (${promedio.promedioEnLetras})${
      criterioEquiv ? `, ${criterioEquiv}` : ''
    }`;
  } else {
    clausulaPromedio = 'sin calificaciones numéricas computables para el cálculo de promedio general a la fecha';
  }

  const normTrim = datos.planNormativa?.trim() ?? '';
  const mencionNormativa = normTrim
    ? normTrim.includes('(')
      ? ` — ${normTrim}`
      : ` (${normTrim})`
    : '';
  const mencionCohorte = datos.cohorte ? `, cohorte ${datos.cohorte}` : '';
  const autoridad = datos.autoridadNombre?.trim()
    ? `${datos.autoridadNombre.trim()}${datos.autoridadCargo?.trim() ? `, ${datos.autoridadCargo.trim()}` : ''}`
    : 'la autoridad competente';

  const encabezadoInstitucional =
    'Ministerio de Educación de la Provincia del Chubut — Instituto Superior de Educación Tecnológica N° 820 (Trelew, Chubut)';

  const titulo = datos.esProvisoria
    ? 'CONSTANCIA PROVISORIA DE MATERIAS APROBADAS'
    : 'CONSTANCIA DE MATERIAS APROBADAS';

  const cuerpoLegal =
    `Quien suscribe, en representación de ${autoridad} del Instituto Superior de Educación Tecnológica N° 820 de la ciudad de ${ciudad}, Provincia del Chubut, hace constar que ${datos.estudianteNombre.trim()}, D.N.I. N° ${dniFormateado}, es estudiante de la carrera ${carreraNombre}${mencionNormativa}${mencionCohorte} que se dicta en este Instituto Superior, y posee a la fecha un total de ${cantAprobadas} ${etiquetaUnidad} sobre ${datos.totalMateriasPlan} del plan de estudios vigente, ${clausulaPromedio}, según el detalle que se consigna a continuación.`;

  const pieDePagina = datos.esProvisoria
    ? `Documento emitido con carácter provisorio a través del sistema SIGA 820 en la ciudad de ${ciudad}, Provincia del Chubut, a los ${fechaEmisionTexto}. No reemplaza la constancia oficial firmada por Secretaría.`
    : `Se extiende la presente constancia, a pedido de la parte interesada y para ser presentada ante quien corresponda, en la ciudad de ${ciudad}, Provincia del Chubut, a los ${fechaEmisionTexto}.`;

  return {
    titulo,
    encabezadoInstitucional,
    cuerpoLegal,
    pieDePagina,
    promedio,
    fechaEmisionTexto,
  };
}

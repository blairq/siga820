/**
 * Motor de correlatividades de SIGA 820 (ISET N° 820, Trelew, Chubut).
 *
 * Soporta los 6 tipos de reglas curriculares de los 5 DCI vigentes:
 *  - REQUIERE_REGULAR (para cursar y para final)
 *  - REQUIERE_APROBADA_CURSAR (para cursar y para final)
 *  - REQUIERE_APROBADA_FINAL (exclusivamente para rendir/aprobar final — triple eje Logística 2023)
 *  - ANIO_COMPLETO_REGULAR (para cursar y para final)
 *  - ANIO_COMPLETO_APROBADO (para cursar y para final)
 *  - ANIO_COMPLETO_APROBADO_FINAL (exclusivamente para rendir/aprobar final)
 *
 * Módulo 100% puro TypeScript: sin imports de Node.js ni dependencias externas.
 */

import type {
  Calificacion,
  ContextoEvaluacion,
  CorrelatividadRegla,
  DetalleEstadoMateria,
  EstadoMateria,
  EstadoMateriaEvaluado,
  FaltanteCorrelatividad,
  MateriaDesbloqueada,
  MateriaPlan,
  PlanEstudio,
  RegimenMateria,
  ResultadoCorrelatividad,
  ResultadoPlanCompleto,
  SimulacionAvanceResultado,
} from './types';

interface CorrelativasJSONShape {
  reg?: number[];
  aprobCursar?: number[];
  aprobFinal?: number[];
  anioCompletoRegular?: number[];
  anioCompletoAprobado?: number[];
  anioCompletoAprobadoFinal?: number[];
}

export interface PlanJSONShape {
  codigo: string;
  nombre: string;
  nombreCorto?: string;
  normativa: string;
  anioInicio?: number;
  vigente: boolean;
  totalUC: number;
  totalHC?: number | null;
  totalHR?: number | null;
  notaInstitucional?: string;
  materias: Array<{
    numero: number;
    nombre: string;
    anio: 1 | 2 | 3;
    regimen: string;
    hcTotales: number;
    cantidadDocentes?: number;
    notaAuditoria?: string;
    correlativas: CorrelativasJSONShape;
  }>;
}

const REGIMEN_JSON_MAP: Record<string, RegimenMateria> = {
  ANUAL: 'ANUAL',
  '1C': 'CUATRIMESTRAL_1',
  '2C': 'CUATRIMESTRAL_2',
  '3C': 'CUATRIMESTRAL_3',
  '4C': 'CUATRIMESTRAL_4',
  '5C': 'CUATRIMESTRAL_5',
  '6C': 'CUATRIMESTRAL_6',
};

/**
 * Convierte un plan declarativo de `src/planes/*.json` al formato `PlanEstudio`
 * del motor de correlatividades sin acoplar `src/domain` a imports externos.
 */
export function adaptarPlanJSON(planJson: PlanJSONShape): PlanEstudio {
  return {
    codigo: planJson.codigo,
    nombreOficial: planJson.nombre,
    nombreCorto: planJson.nombreCorto,
    normativa: planJson.normativa,
    anioPlan: planJson.anioInicio,
    vigente: planJson.vigente,
    totalMaterias: planJson.totalUC,
    cargaHorariaCatedra: planJson.totalHC ?? undefined,
    cargaHorariaReloj: planJson.totalHR ?? undefined,
    notasValidacion: planJson.notaInstitucional,
    materias: planJson.materias.map((m) => {
      const correlatividades: CorrelatividadRegla[] = [];
      const c = m.correlativas ?? {};
      for (const req of c.reg ?? []) {
        correlatividades.push({ tipo: 'REQUIERE_REGULAR', materiaRequerida: req });
      }
      for (const req of c.aprobCursar ?? []) {
        correlatividades.push({ tipo: 'REQUIERE_APROBADA_CURSAR', materiaRequerida: req });
      }
      for (const req of c.aprobFinal ?? []) {
        correlatividades.push({ tipo: 'REQUIERE_APROBADA_FINAL', materiaRequerida: req });
      }
      for (const anio of c.anioCompletoRegular ?? []) {
        correlatividades.push({ tipo: 'ANIO_COMPLETO_REGULAR', anioRequerido: anio });
      }
      for (const anio of c.anioCompletoAprobado ?? []) {
        correlatividades.push({ tipo: 'ANIO_COMPLETO_APROBADO', anioRequerido: anio });
      }
      for (const anio of c.anioCompletoAprobadoFinal ?? []) {
        correlatividades.push({ tipo: 'ANIO_COMPLETO_APROBADO_FINAL', anioRequerido: anio });
      }
      return {
        numero: m.numero,
        nombre: m.nombre,
        anio: m.anio,
        regimen: REGIMEN_JSON_MAP[m.regimen] ?? 'ANUAL',
        horasCatedra: m.hcTotales,
        parejaPedagogica: (m.cantidadDocentes ?? 1) > 1,
        docentesCount: m.cantidadDocentes ?? 1,
        notas: m.notaAuditoria,
        correlatividades,
      };
    }),
  };
}

const CONDICIONES_APROBATORIAS = new Set(['Promocionada', 'Final', 'Libre']);

/**
 * Ordena cronológicamente un historial append-only de calificaciones.
 * Mantiene estabilidad por índice original en caso de empate.
 */
export function ordenarCalificaciones(calificaciones: readonly Calificacion[]): Calificacion[] {
  return calificaciones
    .map((cal, index) => ({ cal, index }))
    .sort((a, b) => {
      const fa = a.cal.fecha || '';
      const fb = b.cal.fecha || '';
      if (fa !== fb) return fa < fb ? -1 : 1;

      const ca = a.cal.createdAt || '';
      const cb = b.cal.createdAt || '';
      if (ca !== cb) return ca < cb ? -1 : 1;

      const sa = a.cal.seq ?? 0;
      const sb = b.cal.seq ?? 0;
      if (sa !== sb) return sa - sb;

      if (a.cal.id !== undefined && b.cal.id !== undefined && a.cal.id !== b.cal.id) {
        if (typeof a.cal.id === 'number' && typeof b.cal.id === 'number') {
          return a.cal.id - b.cal.id;
        }
        const ida = String(a.cal.id);
        const idb = String(b.cal.id);
        return ida < idb ? -1 : 1;
      }

      return a.index - b.index;
    })
    .map((item) => item.cal);
}

/**
 * Indica si un registro individual acredita la aprobación definitiva de la unidad curricular.
 * Si el registro guarda el snapshot histórico `ramAcreditaAprobacion` (congelado bajo el RAM
 * vigente en la fecha del examen/cursada), ese veredicto prevalece sobre cualquier cambio futuro
 * de la escala de aprobación.
 */
export function esCalificacionAprobatoria(cal: Calificacion): boolean {
  if (cal.ausente) return false;
  if (typeof cal.ramAcreditaAprobacion === 'boolean') {
    return cal.ramAcreditaAprobacion;
  }
  if (cal.condicion === 'Equivalencia') {
    return cal.nota === null || (cal.nota >= 4 && cal.nota <= 10);
  }
  if (CONDICIONES_APROBATORIAS.has(cal.condicion)) {
    const minReq =
      typeof cal.ramNotaMinAprobacion === 'number'
        ? cal.ramNotaMinAprobacion
        : cal.condicion === 'Promocionada'
          ? 7
          : 4;
    return cal.nota !== null && cal.nota >= minReq && cal.nota <= 10;
  }
  return false;
}

/**
 * Indica si un registro individual acredita la regularidad (cursada aprobada).
 */
export function esCursadaAprobada(cal: Calificacion): boolean {
  if (cal.ausente) return false;
  if (cal.condicion === 'Cursada') {
    return cal.nota === null || (cal.nota >= 4 && cal.nota <= 10);
  }
  return false;
}

/**
 * Deriva el detalle completo del estado de una unidad curricular a partir
 * de su historial inmutable (append-only) de calificaciones.
 */
export function obtenerDetalleMateria(
  calificaciones: readonly Calificacion[],
): DetalleEstadoMateria {
  if (calificaciones.length === 0) {
    return {
      estado: 'PENDIENTE',
      ultimaCalificacion: null,
      aprobacion: null,
      cursada: null,
      intentosCount: 0,
    };
  }

  const ordenadas = ordenarCalificaciones(calificaciones);
  let ultimaAprobacion: Calificacion | null = null;
  let ultimaCursada: Calificacion | null = null;

  for (const cal of ordenadas) {
    if (esCalificacionAprobatoria(cal)) {
      ultimaAprobacion = cal;
    } else if (esCursadaAprobada(cal)) {
      ultimaCursada = cal;
    }
  }

  const ultimaCalificacion = ordenadas[ordenadas.length - 1];

  if (ultimaAprobacion !== null) {
    return {
      estado: 'APROBADA',
      ultimaCalificacion,
      aprobacion: ultimaAprobacion,
      cursada: ultimaCursada,
      intentosCount: ordenadas.length,
    };
  }

  if (ultimaCursada !== null) {
    return {
      estado: 'REGULAR',
      ultimaCalificacion,
      aprobacion: null,
      cursada: ultimaCursada,
      intentosCount: ordenadas.length,
    };
  }

  return {
    estado: 'DESAPROBADA',
    ultimaCalificacion,
    aprobacion: null,
    cursada: null,
    intentosCount: ordenadas.length,
  };
}

/**
 * Deriva el estado actual de una unidad curricular desde su historial inmutable:
 *  - 'APROBADA': existe un registro válido de Promocionada/Final/Libre (nota >= 4) o Equivalencia
 *  - 'REGULAR': tiene Cursada aprobada y aún no aprobó el final
 *  - 'DESAPROBADA': solo posee intentos desaprobados o ausentes
 *  - 'PENDIENTE': sin intentos registrados
 */
export function derivarEstadoMateria(calificaciones: readonly Calificacion[]): EstadoMateria {
  return obtenerDetalleMateria(calificaciones).estado;
}

/**
 * Agrupa el historial plano por número de unidad curricular.
 */
export function agruparHistorialPorMateria(
  historial: readonly Calificacion[],
): Map<number, Calificacion[]> {
  const mapa = new Map<number, Calificacion[]>();
  for (const cal of historial) {
    const lista = mapa.get(cal.materiaNumero);
    if (lista) {
      lista.push(cal);
    } else {
      mapa.set(cal.materiaNumero, [cal]);
    }
  }
  return mapa;
}

function construirMapaEstados(
  plan: PlanEstudio,
  historial: readonly Calificacion[],
): Map<number, EstadoMateria> {
  const agrupado = agruparHistorialPorMateria(historial);
  const estados = new Map<number, EstadoMateria>();
  for (const materia of plan.materias) {
    const registros = agrupado.get(materia.numero) ?? [];
    estados.set(materia.numero, derivarEstadoMateria(registros));
  }
  return estados;
}

function evaluarDesdeMapa(
  plan: PlanEstudio,
  materiasPorNumero: Map<number, MateriaPlan>,
  estados: Map<number, EstadoMateria>,
  materiaNumero: number,
  contexto: ContextoEvaluacion,
): ResultadoCorrelatividad {
  const materia = materiasPorNumero.get(materiaNumero);
  if (!materia) {
    return {
      habilitada: false,
      faltantes: [
        {
          tipo: 'REQUIERE_APROBADA_CURSAR',
          materiaNumero,
          motivo: `La unidad curricular N° ${materiaNumero} no existe en el plan ${plan.codigo}.`,
        },
      ],
    };
  }

  const faltantes: FaltanteCorrelatividad[] = [];
  const esFinal = contexto === 'FINAL';

  for (const regla of materia.correlatividades) {
    // Las reglas *_FINAL solo se evalúan al rendir/aprobar el examen final.
    if (
      !esFinal &&
      (regla.tipo === 'REQUIERE_APROBADA_FINAL' || regla.tipo === 'ANIO_COMPLETO_APROBADO_FINAL')
    ) {
      continue;
    }

    switch (regla.tipo) {
      case 'REQUIERE_REGULAR': {
        if (regla.materiaRequerida === undefined) break;
        const req = materiasPorNumero.get(regla.materiaRequerida);
        const estadoReq = estados.get(regla.materiaRequerida) ?? 'PENDIENTE';
        if (estadoReq !== 'REGULAR' && estadoReq !== 'APROBADA') {
          faltantes.push({
            tipo: regla.tipo,
            materiaNumero: regla.materiaRequerida,
            materiaNombre: req?.nombre,
            anio: req?.anio,
            motivo: `Requiere regularizar UC ${regla.materiaRequerida}${req ? ` (${req.nombre})` : ''}.`,
          });
        }
        break;
      }

      case 'REQUIERE_APROBADA_CURSAR': {
        if (regla.materiaRequerida === undefined) break;
        const req = materiasPorNumero.get(regla.materiaRequerida);
        const estadoReq = estados.get(regla.materiaRequerida) ?? 'PENDIENTE';
        if (estadoReq !== 'APROBADA') {
          faltantes.push({
            tipo: regla.tipo,
            materiaNumero: regla.materiaRequerida,
            materiaNombre: req?.nombre,
            anio: req?.anio,
            motivo: `Requiere aprobar UC ${regla.materiaRequerida}${req ? ` (${req.nombre})` : ''} para cursar.`,
          });
        }
        break;
      }

      case 'REQUIERE_APROBADA_FINAL': {
        if (regla.materiaRequerida === undefined) break;
        const req = materiasPorNumero.get(regla.materiaRequerida);
        const estadoReq = estados.get(regla.materiaRequerida) ?? 'PENDIENTE';
        if (estadoReq !== 'APROBADA') {
          faltantes.push({
            tipo: regla.tipo,
            materiaNumero: regla.materiaRequerida,
            materiaNombre: req?.nombre,
            anio: req?.anio,
            motivo: `Requiere aprobar UC ${regla.materiaRequerida}${req ? ` (${req.nombre})` : ''} para rendir/aprobar final.`,
          });
        }
        break;
      }

      case 'ANIO_COMPLETO_REGULAR': {
        if (regla.anioRequerido === undefined) break;
        for (const req of plan.materias) {
          if (req.anio !== regla.anioRequerido || req.numero === materia.numero) continue;
          const estadoReq = estados.get(req.numero) ?? 'PENDIENTE';
          if (estadoReq !== 'REGULAR' && estadoReq !== 'APROBADA') {
            faltantes.push({
              tipo: regla.tipo,
              materiaNumero: req.numero,
              materiaNombre: req.nombre,
              anio: regla.anioRequerido,
              motivo: `Requiere ${regla.anioRequerido}° año completo regularizado: falta UC ${req.numero} (${req.nombre}).`,
            });
          }
        }
        break;
      }

      case 'ANIO_COMPLETO_APROBADO': {
        if (regla.anioRequerido === undefined) break;
        for (const req of plan.materias) {
          if (req.anio !== regla.anioRequerido || req.numero === materia.numero) continue;
          const estadoReq = estados.get(req.numero) ?? 'PENDIENTE';
          if (estadoReq !== 'APROBADA') {
            faltantes.push({
              tipo: regla.tipo,
              materiaNumero: req.numero,
              materiaNombre: req.nombre,
              anio: regla.anioRequerido,
              motivo: `Requiere ${regla.anioRequerido}° año completo aprobado: falta UC ${req.numero} (${req.nombre}).`,
            });
          }
        }
        break;
      }

      case 'ANIO_COMPLETO_APROBADO_FINAL': {
        if (regla.anioRequerido === undefined) break;
        for (const req of plan.materias) {
          if (req.anio !== regla.anioRequerido || req.numero === materia.numero) continue;
          const estadoReq = estados.get(req.numero) ?? 'PENDIENTE';
          if (estadoReq !== 'APROBADA') {
            faltantes.push({
              tipo: regla.tipo,
              materiaNumero: req.numero,
              materiaNombre: req.nombre,
              anio: regla.anioRequerido,
              motivo: `Requiere ${regla.anioRequerido}° año completo aprobado para rendir final: falta UC ${req.numero} (${req.nombre}).`,
            });
          }
        }
        break;
      }
    }
  }

  return {
    habilitada: faltantes.length === 0,
    faltantes,
  };
}

/**
 * Evalúa si un estudiante cumple las correlatividades de una unidad curricular
 * para el contexto indicado ('CURSAR' o 'FINAL').
 */
export function evaluarCorrelatividades(
  plan: PlanEstudio,
  historial: readonly Calificacion[],
  materiaNumero: number,
  contexto: ContextoEvaluacion,
): ResultadoCorrelatividad {
  const materiasPorNumero = new Map(plan.materias.map((m) => [m.numero, m]));
  const estados = construirMapaEstados(plan, historial);
  return evaluarDesdeMapa(plan, materiasPorNumero, estados, materiaNumero, contexto);
}

/**
 * Evalúa todo el plan de estudios para un estudiante, devolviendo el estado,
 * habilitación para cursar y para final, y métricas de resumen.
 */
export function evaluarPlanCompleto(
  plan: PlanEstudio,
  historial: readonly Calificacion[],
): ResultadoPlanCompleto {
  const materiasPorNumero = new Map(plan.materias.map((m) => [m.numero, m]));
  const agrupado = agruparHistorialPorMateria(historial);
  const estados = new Map<number, EstadoMateria>();
  const detalles = new Map<number, DetalleEstadoMateria>();

  for (const materia of plan.materias) {
    const detalle = obtenerDetalleMateria(agrupado.get(materia.numero) ?? []);
    detalles.set(materia.numero, detalle);
    estados.set(materia.numero, detalle.estado);
  }

  let aprobadas = 0;
  let regulares = 0;
  let pendientes = 0;
  let desaprobadas = 0;
  let disponiblesCursar = 0;
  let disponiblesFinal = 0;

  const materiasEvaluadas: EstadoMateriaEvaluado[] = plan.materias.map((materia) => {
    const detalle = detalles.get(materia.numero)!;
    const cursar = evaluarDesdeMapa(plan, materiasPorNumero, estados, materia.numero, 'CURSAR');
    const final = evaluarDesdeMapa(plan, materiasPorNumero, estados, materia.numero, 'FINAL');

    if (detalle.estado === 'APROBADA') {
      aprobadas++;
    } else {
      if (detalle.estado === 'REGULAR') regulares++;
      else if (detalle.estado === 'DESAPROBADA') desaprobadas++;
      else pendientes++;

      if (cursar.habilitada) disponiblesCursar++;
      if (final.habilitada) disponiblesFinal++;
    }

    const calReferencia = detalle.aprobacion ?? detalle.cursada ?? detalle.ultimaCalificacion;

    return {
      numero: materia.numero,
      nombre: materia.nombre,
      anio: materia.anio,
      regimen: materia.regimen,
      estado: detalle.estado,
      notaFinal: detalle.aprobacion ? detalle.aprobacion.nota : (calReferencia?.nota ?? null),
      condicionActual: calReferencia?.condicion ?? null,
      fechaUltima: calReferencia?.fecha ?? null,
      cursar,
      final,
      intentosCount: detalle.intentosCount,
    };
  });

  const totalMaterias = plan.materias.length;
  const porcentajeAvance =
    totalMaterias === 0 ? 0 : Math.round((aprobadas / totalMaterias) * 10000) / 100;

  return {
    planCodigo: plan.codigo,
    planNombre: plan.nombreOficial,
    materias: materiasEvaluadas,
    resumen: {
      totalMaterias,
      aprobadas,
      regulares,
      pendientes,
      desaprobadas,
      disponiblesCursar,
      disponiblesFinal,
      porcentajeAvance,
    },
  };
}

/**
 * Simula qué unidades curriculares se desbloquearían (para cursar y para rendir final)
 * si el estudiante aprobara hipotéticamente las materias indicadas.
 */
export function simularAvance(
  plan: PlanEstudio,
  historial: readonly Calificacion[],
  aprobacionesHipoteticas: readonly number[],
): SimulacionAvanceResultado {
  const antes = evaluarPlanCompleto(plan, historial);
  const unicas = Array.from(new Set(aprobacionesHipoteticas));
  const numerosValidos = new Set(plan.materias.map((m) => m.numero));

  const historialSimulado: Calificacion[] = [...historial];
  for (const numero of unicas) {
    if (!numerosValidos.has(numero)) continue;
    historialSimulado.push({
      materiaNumero: numero,
      instancia: 'FINAL',
      condicion: 'Final',
      nota: 7,
      ausente: false,
      fecha: '2999-12-31',
      observaciones: 'Simulación hipotética',
    });
  }

  const despues = evaluarPlanCompleto(plan, historialSimulado);

  const antesCursarSet = new Set(
    antes.materias.filter((m) => m.estado !== 'APROBADA' && m.cursar.habilitada).map((m) => m.numero),
  );
  const antesFinalSet = new Set(
    antes.materias.filter((m) => m.estado !== 'APROBADA' && m.final.habilitada).map((m) => m.numero),
  );

  const desbloqueadasCursar: MateriaDesbloqueada[] = [];
  const desbloqueadasFinal: MateriaDesbloqueada[] = [];
  const despuesDisponiblesCursar: number[] = [];

  for (const m of despues.materias) {
    if (m.estado === 'APROBADA') continue;
    if (m.cursar.habilitada) {
      despuesDisponiblesCursar.push(m.numero);
      if (!antesCursarSet.has(m.numero)) {
        desbloqueadasCursar.push({ numero: m.numero, nombre: m.nombre, anio: m.anio });
      }
    }
    if (m.final.habilitada && !antesFinalSet.has(m.numero)) {
      desbloqueadasFinal.push({ numero: m.numero, nombre: m.nombre, anio: m.anio });
    }
  }

  return {
    aprobacionesHipoteticas: unicas,
    antesDisponiblesCursar: Array.from(antesCursarSet).sort((a, b) => a - b),
    despuesDisponiblesCursar: despuesDisponiblesCursar.sort((a, b) => a - b),
    desbloqueadasCursar,
    desbloqueadasFinal,
    porcentajeAvanceAntes: antes.resumen.porcentajeAvance,
    porcentajeAvanceDespues: despues.resumen.porcentajeAvance,
  };
}

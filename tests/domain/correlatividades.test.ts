import { describe, expect, it } from 'vitest';
import {
  adaptarPlanJSON,
  derivarEstadoMateria,
  evaluarCorrelatividades,
  evaluarPlanCompleto,
  simularAvance,
} from '@/domain';
import type { Calificacion, PlanEstudio } from '@/domain';
import confeccionJson from '@/planes/confeccion-2020.json';
import gestionJson from '@/planes/gestion-administrativa-2019.json';
import logisticaJson from '@/planes/logistica-2023.json';
import multimediosJson from '@/planes/multimedios-2022.json';
import calidadJson from '@/planes/calidad-2017.json';

const confeccionPlan: PlanEstudio = adaptarPlanJSON(confeccionJson as never);
const gestionPlan: PlanEstudio = adaptarPlanJSON(gestionJson as never);
const logisticaPlan: PlanEstudio = adaptarPlanJSON(logisticaJson as never);
const multimediosPlan: PlanEstudio = adaptarPlanJSON(multimediosJson as never);
const calidadPlan: PlanEstudio = adaptarPlanJSON(calidadJson as never);

function aprobar(numeros: number[], fecha = '2025-12-01'): Calificacion[] {
  return numeros.map((materiaNumero) => ({
    materiaNumero,
    instancia: 'FINAL',
    condicion: 'Final',
    nota: 7,
    ausente: false,
    fecha,
  }));
}

function regularizar(numeros: number[], fecha = '2025-11-20'): Calificacion[] {
  return numeros.map((materiaNumero) => ({
    materiaNumero,
    instancia: 'CURSADA',
    condicion: 'Cursada',
    nota: null,
    ausente: false,
    fecha,
  }));
}

describe('derivarEstadoMateria — historial inmutable append-only', () => {
  it('devuelve PENDIENTE cuando no hay registros', () => {
    expect(derivarEstadoMateria([])).toBe('PENDIENTE');
  });

  it('devuelve DESAPROBADA cuando solo existen intentos desaprobados o ausentes', () => {
    const historial: Calificacion[] = [
      { materiaNumero: 1, instancia: 'CURSADA', condicion: 'Desaprobada', nota: 2, ausente: false, fecha: '2024-11-20' },
      { materiaNumero: 1, instancia: 'FINAL', condicion: 'Ausente', nota: null, ausente: true, fecha: '2025-02-15' },
    ];
    expect(derivarEstadoMateria(historial)).toBe('DESAPROBADA');
  });

  it('mantiene REGULAR si aprobó cursada y luego desaprobó o estuvo ausente en final', () => {
    const historial: Calificacion[] = [
      { materiaNumero: 1, instancia: 'CURSADA', condicion: 'Cursada', nota: null, ausente: false, fecha: '2024-11-20' },
      { materiaNumero: 1, instancia: 'FINAL', condicion: 'Desaprobada', nota: 3, ausente: false, fecha: '2025-02-15' },
      { materiaNumero: 1, instancia: 'FINAL', condicion: 'Ausente', nota: null, ausente: true, fecha: '2025-07-10' },
    ];
    expect(derivarEstadoMateria(historial)).toBe('REGULAR');
  });

  it('deriva APROBADA tras recursadas y múltiples intentos cuando existe Final >= 4', () => {
    const historial: Calificacion[] = [
      { materiaNumero: 4, instancia: 'CURSADA', condicion: 'Desaprobada', nota: 2, ausente: false, fecha: '2023-11-20' },
      { materiaNumero: 4, instancia: 'CURSADA', condicion: 'Cursada', nota: null, ausente: false, fecha: '2024-11-20' },
      { materiaNumero: 4, instancia: 'FINAL', condicion: 'Desaprobada', nota: 3, ausente: false, fecha: '2025-02-10' },
      { materiaNumero: 4, instancia: 'FINAL', condicion: 'Final', nota: 8, ausente: false, fecha: '2025-07-15' },
    ];
    expect(derivarEstadoMateria(historial)).toBe('APROBADA');
  });

  it('acepta Promocionada, Libre y Equivalencia sin nota como APROBADA', () => {
    expect(
      derivarEstadoMateria([
        { materiaNumero: 1, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2025-11-20' },
      ]),
    ).toBe('APROBADA');
    expect(
      derivarEstadoMateria([
        { materiaNumero: 1, instancia: 'LIBRE', condicion: 'Libre', nota: 6, ausente: false, fecha: '2025-12-01' },
      ]),
    ).toBe('APROBADA');
    expect(
      derivarEstadoMateria([
        {
          materiaNumero: 1,
          instancia: 'EQUIVALENCIA',
          condicion: 'Equivalencia',
          nota: null,
          ausente: false,
          fecha: '2025-03-10',
          resolucionEquivalencia: 'Res. 012/25',
        },
      ]),
    ).toBe('APROBADA');
  });

  it('ignora registros inválidos de Promocionada/Final con nota < 4', () => {
    const historial: Calificacion[] = [
      { materiaNumero: 1, instancia: 'FINAL', condicion: 'Final', nota: 3, ausente: false, fecha: '2025-02-10' },
    ];
    expect(derivarEstadoMateria(historial)).toBe('DESAPROBADA');
  });
});

describe('Logística 2023 — triple eje de correlatividades', () => {
  it('UC 16: permite CURSAR con UC 3 regular y UC 2,4,7 aprobadas, pero bloquea FINAL sin aprobar UC 3', () => {
    const historial = [...aprobar([2, 4, 7]), ...regularizar([3])];
    const cursar = evaluarCorrelatividades(logisticaPlan, historial, 16, 'CURSAR');
    const final = evaluarCorrelatividades(logisticaPlan, historial, 16, 'FINAL');

    expect(cursar.habilitada).toBe(true);
    expect(cursar.faltantes).toHaveLength(0);

    expect(final.habilitada).toBe(false);
    expect(final.faltantes.some((f) => f.tipo === 'REQUIERE_APROBADA_FINAL' && f.materiaNumero === 3)).toBe(true);

    const historialCompleto = [...aprobar([2, 3, 4, 7])];
    expect(evaluarCorrelatividades(logisticaPlan, historialCompleto, 16, 'FINAL').habilitada).toBe(true);
  });

  it('UC 18: exige UC 11 y 14 regulares + UC 7 y 9 aprobadas para CURSAR, y UC 11 y 14 aprobadas para FINAL (según DCI 2022)', () => {
    const historial = [...aprobar([7, 9]), ...regularizar([11, 14])];
    expect(evaluarCorrelatividades(logisticaPlan, historial, 18, 'CURSAR').habilitada).toBe(true);

    const final = evaluarCorrelatividades(logisticaPlan, historial, 18, 'FINAL');
    expect(final.habilitada).toBe(false);
    const nums = final.faltantes
      .filter((f) => f.tipo === 'REQUIERE_APROBADA_FINAL')
      .map((f) => f.materiaNumero)
      .sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(nums).toEqual([11, 14]);
  });

  it('UC 24 (Práctica Profesional Integral): valida los 3 ejes de año completo (1° aprob, 2° reg cursar, 2° aprob final)', () => {
    const primero = [1, 2, 3, 4, 5, 6, 7, 8];
    const segundo = [9, 10, 11, 12, 13, 14, 15, 16];

    // Solo 1° aprobado + 2° regularizado (falta aprobar 2° para final)
    const histCursar = [...aprobar(primero), ...regularizar(segundo)];
    expect(evaluarCorrelatividades(logisticaPlan, histCursar, 24, 'CURSAR').habilitada).toBe(true);

    const evalFinal = evaluarCorrelatividades(logisticaPlan, histCursar, 24, 'FINAL');
    expect(evalFinal.habilitada).toBe(false);
    expect(evalFinal.faltantes.some((f) => f.tipo === 'ANIO_COMPLETO_APROBADO_FINAL' && f.anio === 2)).toBe(true);
    expect(evalFinal.faltantes).toHaveLength(8);

    // Con 1° y 2° aprobados completamente
    const histCompleto = [...aprobar(primero), ...aprobar(segundo)];
    expect(evaluarCorrelatividades(logisticaPlan, histCompleto, 24, 'FINAL').habilitada).toBe(true);
  });
});

describe('Gestión Administrativa 2019 — UC 8 libre y UC 21-22 (1°+2° completos)', () => {
  it('UC 8 (Estadística) no posee correlativas y está habilitada sin historial previo', () => {
    const cursar = evaluarCorrelatividades(gestionPlan, [], 8, 'CURSAR');
    const final = evaluarCorrelatividades(gestionPlan, [], 8, 'FINAL');
    expect(cursar.habilitada).toBe(true);
    expect(final.habilitada).toBe(true);
  });

  it('UC 21 y UC 22 exigen TODAS las materias de 1° y 2° año aprobadas', () => {
    const primeroYSegundo = Array.from({ length: 14 }, (_, i) => i + 1);
    const faltanUna = primeroYSegundo.filter((n) => n !== 12);

    const res21Falta = evaluarCorrelatividades(gestionPlan, aprobar(faltanUna), 21, 'CURSAR');
    expect(res21Falta.habilitada).toBe(false);
    expect(res21Falta.faltantes).toHaveLength(1);
    expect(res21Falta.faltantes[0]).toMatchObject({
      tipo: 'ANIO_COMPLETO_APROBADO',
      materiaNumero: 12,
      anio: 2,
    });

    expect(evaluarCorrelatividades(gestionPlan, aprobar(primeroYSegundo), 21, 'CURSAR').habilitada).toBe(true);
    expect(evaluarCorrelatividades(gestionPlan, aprobar(primeroYSegundo), 22, 'CURSAR').habilitada).toBe(true);
  });
});

describe('Confección 2020 — UC 28 (regla año completo mixta)', () => {
  it('exige todo 1° aprobado y todo 2° regularizado', () => {
    const primero = Array.from({ length: 10 }, (_, i) => i + 1);
    const segundo = Array.from({ length: 9 }, (_, i) => i + 11);

    // 1° solo regularizado -> bloquea
    const res1 = evaluarCorrelatividades(confeccionPlan, [...regularizar(primero), ...regularizar(segundo)], 28, 'CURSAR');
    expect(res1.habilitada).toBe(false);
    expect(res1.faltantes.every((f) => f.tipo === 'ANIO_COMPLETO_APROBADO' && f.anio === 1)).toBe(true);
    expect(res1.faltantes).toHaveLength(10);

    // 1° aprobado + 2° regularizado salvo UC 19 -> bloquea solo por UC 19
    const res2 = evaluarCorrelatividades(
      confeccionPlan,
      [...aprobar(primero), ...regularizar(segundo.filter((n) => n !== 19))],
      28,
      'CURSAR',
    );
    expect(res2.habilitada).toBe(false);
    expect(res2.faltantes).toHaveLength(1);
    expect(res2.faltantes[0]).toMatchObject({
      tipo: 'ANIO_COMPLETO_REGULAR',
      materiaNumero: 19,
      anio: 2,
    });

    // Completo
    expect(
      evaluarCorrelatividades(confeccionPlan, [...aprobar(primero), ...regularizar(segundo)], 28, 'CURSAR').habilitada,
    ).toBe(true);
  });
});

describe('Calidad 2017 — UC 29 (matriz densa)', () => {
  it('exige UC 10,12,13,14,16 regulares y UC 1,3,4,5,6,7,8,9 aprobadas', () => {
    const aprobReq = [1, 3, 4, 5, 6, 7, 8, 9];
    const regReq = [10, 12, 13, 14, 16];

    const falta = evaluarCorrelatividades(calidadPlan, [...aprobar(aprobReq.slice(0, -1)), ...regularizar(regReq)], 29, 'CURSAR');
    expect(falta.habilitada).toBe(false);
    expect(falta.faltantes).toHaveLength(1);
    expect(falta.faltantes[0]).toMatchObject({
      tipo: 'REQUIERE_APROBADA_CURSAR',
      materiaNumero: 9,
    });

    expect(
      evaluarCorrelatividades(calidadPlan, [...aprobar(aprobReq), ...regularizar(regReq)], 29, 'CURSAR').habilitada,
    ).toBe(true);
  });
});

describe('Multimedios 2022 — exactamente 20 unidades curriculares incluyendo UC 15', () => {
  it('contiene 20 materias sin saltear la UC 15 (Gestión y Estrategias Comunicacionales)', () => {
    expect(multimediosPlan.materias).toHaveLength(20);
    expect(multimediosPlan.totalMaterias).toBe(20);
    const uc15 = multimediosPlan.materias.find((m) => m.numero === 15);
    expect(uc15).toBeDefined();
    expect(uc15?.nombre).toContain('Gestión y Estrategias Comunicacionales');

    const completo = evaluarPlanCompleto(multimediosPlan, []);
    expect(completo.resumen.totalMaterias).toBe(20);
    expect(completo.resumen.pendientes).toBe(20);
    expect(completo.resumen.porcentajeAvance).toBe(0);
    // 7 de 1° + UC 8 (Inglés Técnico) sin correlativas = 8 disponibles para cursar
    expect(completo.resumen.disponiblesCursar).toBe(8);
  });
});

describe('evaluarPlanCompleto y simularAvance', () => {
  it('simula materias recién desbloqueadas al aprobar UC 4 y UC 7 en Logística 2023', () => {
    const sim = simularAvance(logisticaPlan, [], [4, 7]);
    const cursarDesbloq = sim.desbloqueadasCursar.map((m) => m.numero).sort((a, b) => a - b);
    expect(cursarDesbloq).toContain(9); // Probabilidad y Estadística
    expect(cursarDesbloq).toContain(11); // Logística II
    expect(cursarDesbloq).toContain(12); // Proyección Presupuestaria y Costos
    expect(cursarDesbloq).toContain(14); // Gestión de Compras
    expect(cursarDesbloq).toContain(22); // Gestión de Almacenes
    expect(sim.porcentajeAvanceAntes).toBe(0);
    expect(sim.porcentajeAvanceDespues).toBeCloseTo((2 / 24) * 100, 1);
  });

  it('resume métricas exactas en evaluarPlanCompleto', () => {
    const historial: Calificacion[] = [
      ...aprobar([1, 2, 3, 4]),
      ...regularizar([5, 6]),
      { materiaNumero: 7, instancia: 'CURSADA', condicion: 'Desaprobada', nota: 2, ausente: false, fecha: '2025-11-20' },
    ];
    const evalPlan = evaluarPlanCompleto(logisticaPlan, historial);
    expect(evalPlan.resumen.aprobadas).toBe(4);
    expect(evalPlan.resumen.regulares).toBe(2);
    expect(evalPlan.resumen.desaprobadas).toBe(1);
    expect(evalPlan.resumen.pendientes).toBe(24 - 7);
    expect(evalPlan.resumen.porcentajeAvance).toBe(Math.round((4 / 24) * 10000) / 100);
  });
});

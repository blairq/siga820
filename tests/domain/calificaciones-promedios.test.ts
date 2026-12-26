import { describe, expect, it } from 'vitest';
import {
  calcularPromedio,
  generarTextoConstancia,
  notaALetras,
  numeroALetrasPromedio,
  validarCalificacionRAM,
} from '@/domain';
import type { Calificacion } from '@/domain';

describe('validarCalificacionRAM — Res. MECH 640/14', () => {
  it('acepta Promocionada solo con entero 7..10 y ausente=false', () => {
    expect(validarCalificacionRAM({ condicion: 'Promocionada', nota: 7 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Promocionada', nota: 10 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Promocionada', nota: 6 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Promocionada', nota: 8.5 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Promocionada', nota: null }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Promocionada', nota: 8, ausente: true }).valido).toBe(false);
  });

  it('acepta Final y Libre solo con entero 4..10 y ausente=false', () => {
    expect(validarCalificacionRAM({ condicion: 'Final', nota: 4 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Libre', nota: 10 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Final', nota: 3 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Libre', nota: 2 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Final', nota: null }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Final', nota: 7, ausente: true }).valido).toBe(false);
  });

  it('acepta Equivalencia con o sin nota (4..10) y resolución opcional', () => {
    const sinNota = validarCalificacionRAM({
      condicion: 'Equivalencia',
      nota: null,
      resolucionEquivalencia: '  Res. 123/25  ',
    });
    expect(sinNota.valido).toBe(true);
    expect(sinNota.normalizado?.resolucionEquivalencia).toBe('Res. 123/25');
    expect(validarCalificacionRAM({ condicion: 'Equivalencia', nota: 7 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Equivalencia', nota: 3 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Equivalencia', nota: 7, ausente: true }).valido).toBe(false);
  });

  it('acepta Cursada con o sin nota (4..10)', () => {
    expect(validarCalificacionRAM({ condicion: 'Cursada', nota: null }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Cursada', nota: 4 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Cursada', nota: 10 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Cursada', nota: 3 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Cursada', nota: 6, ausente: true }).valido).toBe(false);
  });

  it('acepta Desaprobada con nota 1..3 o null y rechaza >= 4 o ausente', () => {
    expect(validarCalificacionRAM({ condicion: 'Desaprobada', nota: 1 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Desaprobada', nota: 3 }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Desaprobada', nota: null }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Desaprobada', nota: 4 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Desaprobada', nota: 0 }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Desaprobada', nota: 2, ausente: true }).valido).toBe(false);
  });

  it('acepta Ausente solo con nota=null y ausente=true', () => {
    expect(validarCalificacionRAM({ condicion: 'Ausente', nota: null, ausente: true }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Ausente', nota: null }).valido).toBe(true);
    expect(validarCalificacionRAM({ condicion: 'Ausente', nota: 2, ausente: true }).valido).toBe(false);
    expect(validarCalificacionRAM({ condicion: 'Ausente', nota: null, ausente: false }).valido).toBe(false);
  });
});

describe('promedios y conversión a letras', () => {
  it('convierte notas enteras a letras con mayúscula inicial', () => {
    expect(notaALetras(1)).toBe('Uno');
    expect(notaALetras(8)).toBe('Ocho');
    expect(notaALetras(10)).toBe('Diez');
    expect(() => notaALetras(11)).toThrow(RangeError);
    expect(() => notaALetras(7.5)).toThrow(RangeError);
  });

  it('convierte promedios decimales al estilo institucional Parámetros', () => {
    expect(numeroALetrasPromedio(8.45)).toBe('ocho con cuarenta y cinco');
    expect(numeroALetrasPromedio(7.05)).toBe('siete con cero cinco');
    expect(numeroALetrasPromedio(10.0)).toBe('diez con cero cero');
    expect(numeroALetrasPromedio(6.16)).toBe('seis con dieciséis');
    expect(numeroALetrasPromedio(9.2)).toBe('nueve con veinte');
  });

  it('calcula promedio excluyendo equivalencias por defecto e incluyéndolas cuando se pide', () => {
    const historial: Calificacion[] = [
      // UC 1 con intento desaprobado previo y luego final aprobado 8 (no debe duplicarse)
      { materiaNumero: 1, instancia: 'FINAL', condicion: 'Desaprobada', nota: 2, ausente: false, fecha: '2024-12-01' },
      { materiaNumero: 1, instancia: 'FINAL', condicion: 'Final', nota: 8, ausente: false, fecha: '2025-02-15' },
      // UC 2 promocionada 9
      { materiaNumero: 2, instancia: 'CURSADA', condicion: 'Promocionada', nota: 9, ausente: false, fecha: '2025-11-20' },
      // UC 3 equivalencia con nota 6
      { materiaNumero: 3, instancia: 'EQUIVALENCIA', condicion: 'Equivalencia', nota: 6, ausente: false, fecha: '2025-03-10' },
      // UC 4 equivalencia sin nota
      { materiaNumero: 4, instancia: 'EQUIVALENCIA', condicion: 'Equivalencia', nota: null, ausente: false, fecha: '2025-03-10' },
    ];

    const sinEquiv = calcularPromedio(historial);
    expect(sinEquiv.materiasAprobadas).toBe(4);
    expect(sinEquiv.equivalencias).toBe(2);
    expect(sinEquiv.materiasConNota).toBe(2);
    expect(sinEquiv.promedio).toBe(8.5);
    expect(sinEquiv.promedioTexto).toBe('8,50');
    expect(sinEquiv.promedioEnLetras).toBe('ocho con cincuenta');

    const conEquiv = calcularPromedio(historial, { incluirEquivalencias: true });
    expect(conEquiv.materiasAprobadas).toBe(4);
    expect(conEquiv.equivalencias).toBe(2);
    expect(conEquiv.materiasConNota).toBe(3); // UC 4 no tiene nota numérica
    expect(conEquiv.promedio).toBe(7.67);
    expect(conEquiv.promedioTexto).toBe('7,67');
    expect(conEquiv.promedioEnLetras).toBe('siete con sesenta y siete');
  });
});

describe('generarTextoConstancia — redacción legal ISET N° 820', () => {
  it('genera texto oficial limpio con promedio numérico y en letras', () => {
    const doc = generarTextoConstancia({
      estudianteNombre: 'Pérez, Ana Lucía',
      estudianteDni: '99123456',
      carreraNombreOficial: 'Tecnicatura Superior en Logística',
      planNormativa: 'DCI 2022',
      cohorte: 2024,
      materiasAprobadas: [
        { numero: 1, nombre: 'Problemáticas Socioculturales', condicion: 'Promocionada', fecha: '2024-11-20', nota: 9 },
        { numero: 2, nombre: 'Inglés', condicion: 'Final', fecha: '2025-02-18', nota: 8 },
        { numero: 3, nombre: 'Informática', condicion: 'Equivalencia', fecha: '2024-04-02', nota: null },
      ],
      totalMateriasPlan: 24,
      fechaEmision: '2026-12-26',
    });

    expect(doc.titulo).toBe('CONSTANCIA DE MATERIAS APROBADAS');
    expect(doc.cuerpoLegal).toContain('Instituto Superior de Educación Tecnológica N° 820');
    expect(doc.cuerpoLegal).toContain('Trelew');
    expect(doc.cuerpoLegal).toContain('Tecnicatura Superior en Logística');
    expect(doc.cuerpoLegal).toContain('99.123.456');
    expect(doc.cuerpoLegal).toContain('8,50 (ocho con cincuenta)');
    expect(doc.cuerpoLegal).toContain('sin incluir equivalencias');
    expect(doc.cuerpoLegal.toLowerCase()).not.toContain('flores');
    expect(doc.pieDePagina).toContain('26 de diciembre de 2026');
  });

  it('rechaza nombres de carrera corruptos como "f" o "flores"', () => {
    expect(() =>
      generarTextoConstancia({
        estudianteNombre: 'Demo',
        estudianteDni: '99000111',
        carreraNombreOficial: 'flores',
        materiasAprobadas: [],
        totalMateriasPlan: 24,
        fechaEmision: '2026-12-26',
      }),
    ).toThrow();

    expect(() =>
      generarTextoConstancia({
        estudianteNombre: 'Demo',
        estudianteDni: '99000111',
        carreraNombreOficial: 'f',
        materiasAprobadas: [],
        totalMateriasPlan: 22,
        fechaEmision: '2026-12-26',
      }),
    ).toThrow();
  });

  it('preserves frozen historical RAM approval snapshot in promedios and reports even if scales change later', () => {
    const historialHistorico = [
      {
        materiaNumero: 1,
        instancia: 'FINAL' as const,
        condicion: 'Final' as const,
        nota: 5,
        ausente: false,
        fecha: '2024-12-10',
        ramNormativa: 'RAM Res. MECH 640/14',
        ramNotaMinAprobacion: 4,
        ramAcreditaAprobacion: true,
      },
      {
        // Nota de cursada (regularidad): habilita a rendir final pero NO computa en el promedio definitivo
        materiaNumero: 2,
        instancia: 'CURSADA' as const,
        condicion: 'Cursada' as const,
        nota: 6,
        ausente: false,
        fecha: '2025-11-20',
        ramNormativa: 'RAM Res. MECH 640/14',
        ramNotaMinAprobacion: 4,
        ramAcreditaAprobacion: false,
      },
    ];
    const prom = calcularPromedio(historialHistorico);
    expect(prom.materiasAprobadas).toBe(1);
    expect(prom.promedio).toBe(5);
  });
});

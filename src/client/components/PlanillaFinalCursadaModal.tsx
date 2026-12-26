import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { CalificacionHistorial, formatAula, formatDateAR, formatDni } from '../lib/api';

export interface PlanillaCatedraInfo {
  id: number;
  planCodigo: string;
  planNombre: string;
  materiaNumero: number;
  materiaNombre: string;
  anio: number;
  regimen: string;
  cicloLectivo: number;
  comision: string;
  horario: string | null;
  aula: string | null;
  parejaPedagogica: boolean;
  docentes?: Array<{ nombreCompleto: string; rolEnCatedra: string }>;
}

export interface PlanillaAlumnoInfo {
  estudianteId: number;
  dni: string;
  apellido: string;
  nombre: string;
  nombreCompleto: string;
  estado: string;
  notaFinal: number | null;
  inscriptoCatedra?: boolean;
  cohorte?: number;
  historial: CalificacionHistorial[];
}

interface Props {
  catedra: PlanillaCatedraInfo;
  alumnos: PlanillaAlumnoInfo[];
  docenteTitularLabel: string;
  onClose: () => void;
}

const NOTA_EN_LETRAS: Record<number, string> = {
  1: 'Uno',
  2: 'Dos',
  3: 'Tres',
  4: 'Cuatro',
  5: 'Cinco',
  6: 'Seis',
  7: 'Siete',
  8: 'Ocho',
  9: 'Nueve',
  10: 'Diez',
};

function formatNotaConLetras(nota: number | null, ausente: boolean): string {
  if (ausente) return 'Ausente';
  if (nota === null || nota === undefined || Number.isNaN(nota)) return '—';
  const rounded = Math.round(nota);
  const letras = NOTA_EN_LETRAS[rounded];
  const numTxt = Number.isInteger(nota) ? String(nota) : nota.toFixed(1).replace('.', ',');
  return letras ? `${numTxt} (${letras})` : numTxt;
}

function getUltimaCursada(a: PlanillaAlumnoInfo): {
  condicion: string;
  nota: number | null;
  ausente: boolean;
  fecha: string | null;
  observaciones: string | null;
  tieneNota: boolean;
} {
  const cursada = a.historial.find((h) => h.instancia === 'CURSADA') ?? a.historial[0];
  if (!cursada) {
    return {
      condicion: a.estado && a.estado !== 'PENDIENTE' ? a.estado : 'Sin calificar',
      nota: a.notaFinal,
      ausente: false,
      fecha: null,
      observaciones: null,
      tieneNota: a.notaFinal !== null,
    };
  }
  return {
    condicion: cursada.condicion,
    nota: cursada.nota,
    ausente: Boolean(cursada.ausente),
    fecha: cursada.fecha,
    observaciones: cursada.observaciones ?? null,
    tieneNota: true,
  };
}

export function PlanillaFinalCursadaModal({
  catedra,
  alumnos,
  docenteTitularLabel,
  onClose,
}: Props) {
  const [soloConCalificacion, setSoloConCalificacion] = useState(false);

  // Al abrir el modal, marcar body para que @media print oculte #root y solo imprima esta planilla A4
  useEffect(() => {
    document.body.classList.add('siga-printing-modal');
    return () => {
      document.body.classList.remove('siga-printing-modal');
    };
  }, []);

  const rows = useMemo(() => {
    const mapped = alumnos
      .map((a) => ({ alumno: a, def: getUltimaCursada(a) }))
      .sort((x, y) => x.alumno.nombreCompleto.localeCompare(y.alumno.nombreCompleto, 'es'));
    if (soloConCalificacion) {
      return mapped.filter((r) => r.def.tieneNota);
    }
    return mapped;
  }, [alumnos, soloConCalificacion]);

  const resumen = useMemo(() => {
    let promocionados = 0;
    let regulares = 0;
    let desaprobados = 0;
    let sinCalificar = 0;
    for (const r of rows) {
      const c = r.def.condicion.toLowerCase();
      if (c.includes('promocion') || c.includes('equivalencia') || c === 'final') {
        promocionados++;
      } else if (c.includes('cursada') || c.includes('regular')) {
        regulares++;
      } else if (c.includes('desaprob') || c.includes('libre') || c.includes('ausente')) {
        desaprobados++;
      } else {
        sinCalificar++;
      }
    }
    return { total: rows.length, promocionados, regulares, desaprobados, sinCalificar };
  }, [rows]);

  const docentesTexto =
    catedra.docentes && catedra.docentes.length > 0
      ? catedra.docentes.map((d) => `${d.nombreCompleto} (${d.rolEnCatedra})`).join(' · ')
      : docenteTitularLabel;

  const fechaEmision = new Date().toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  return createPortal(
    <div className="fixed inset-0 z-[140] flex flex-col bg-black/65 p-2 sm:p-4 print:static print:block print:bg-white print:p-0">
      {/* Barra superior de acciones (oculta al imprimir) */}
      <div className="no-print mx-auto mb-3 flex w-full max-w-4xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-[#0F2744] px-4 py-3 text-white shadow-xl">
        <div>
          <p className="font-display text-sm font-bold">
            Vista previa · Planilla Final de Cursada (A4)
          </p>
          <p className="text-[11px] text-teal-100/85">
            {catedra.materiaNumero}. {catedra.materiaNombre} · Com. {catedra.comision} · Ciclo{' '}
            {catedra.cicloLectivo}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-xs font-semibold">
            <input
              type="checkbox"
              checked={soloConCalificacion}
              onChange={(e) => setSoloConCalificacion(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#0D9488]"
            />
            Solo con nota cargada
          </label>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-4 py-2 text-xs font-bold text-white shadow hover:bg-[#0F766E]"
          >
            <Printer className="h-4 w-4" /> Imprimir / Guardar PDF
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar planilla"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-white/85 hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Hoja A4 Oficial Imprimible */}
      <div className="mx-auto min-h-0 w-full max-w-4xl flex-1 overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl sm:p-10 print:max-w-none print:overflow-visible print:rounded-none print:p-0 print:shadow-none">
        <div className="print-only-area space-y-5">
          {/* Membrete institucional */}
          <div className="flex items-center justify-between gap-4 border-b-2 border-[#0F2744] pb-3.5">
            <div className="flex items-center gap-3.5">
              <img
                src="/assets/iset820-emblem.jpg"
                alt="ISET N° 820"
                className="h-14 w-14 rounded-lg border border-slate-300 object-cover"
              />
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-600">
                  Ministerio de Educación de la Provincia del Chubut
                </p>
                <h1 className="font-display text-lg font-extrabold leading-tight text-[#0F2744]">
                  Instituto Superior de Educación Tecnológica N° 820
                </h1>
                <p className="text-xs text-slate-600">Trelew · Provincia del Chubut · Patagonia Argentina</p>
              </div>
            </div>
            <div className="text-right">
              <span className="inline-block rounded border border-[#0F2744] px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-[#0F2744]">
                Ciclo {catedra.cicloLectivo}
              </span>
              <p className="mt-1 font-mono text-[10px] text-slate-500">Emisión: {fechaEmision}</p>
            </div>
          </div>

          {/* Título del acta/planilla */}
          <div className="text-center">
            <h2 className="font-display text-base font-extrabold uppercase tracking-wide text-[#0F2744]">
              Planilla Final de Cursada — Calificaciones Definitivas
            </h2>
            <p className="text-[11px] text-slate-600">
              Régimen Académico Marco (RAM) · Res. MECH N° 640/14 · Documento Oficial de Cátedra
            </p>
          </div>

          {/* Datos de la cátedra */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg border border-slate-300 bg-slate-50/70 p-3 text-xs sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-2">
              <span className="font-bold text-slate-600">Carrera / Plan DCI: </span>
              <span className="font-semibold text-slate-900">
                {catedra.planNombre} ({catedra.planCodigo})
              </span>
            </div>
            <div>
              <span className="font-bold text-slate-600">Año / Régimen: </span>
              <span className="font-semibold text-slate-900">
                {catedra.anio}° Año · {catedra.regimen}
              </span>
            </div>
            <div className="col-span-2 sm:col-span-2">
              <span className="font-bold text-slate-600">Unidad Curricular: </span>
              <span className="font-semibold text-slate-900">
                {catedra.materiaNumero}. {catedra.materiaNombre}
              </span>
            </div>
            <div>
              <span className="font-bold text-slate-600">Comisión / Aula: </span>
              <span className="font-semibold text-slate-900">
                Com. {catedra.comision}
                {catedra.aula ? ` · ${formatAula(catedra.aula)}` : ''}
              </span>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <span className="font-bold text-slate-600">Docente(s) responsable(s): </span>
              <span className="font-semibold text-slate-900">{docentesTexto}</span>
            </div>
          </div>

          {/* Tabla formal de estudiantes y notas */}
          <table className="w-full border-collapse border border-slate-400 text-left text-[11px]">
            <thead>
              <tr className="bg-[#0F2744] text-white">
                <th className="w-8 border border-slate-400 px-2 py-1.5 text-center font-bold">N°</th>
                <th className="border border-slate-400 px-2 py-1.5 font-bold">Apellido y Nombre</th>
                <th className="w-24 border border-slate-400 px-2 py-1.5 font-bold">DNI</th>
                <th className="w-28 border border-slate-400 px-2 py-1.5 font-bold">Condición RAM</th>
                <th className="w-28 border border-slate-400 px-2 py-1.5 font-bold">Nota (N° y Letras)</th>
                <th className="w-20 border border-slate-400 px-2 py-1.5 font-bold">Fecha</th>
                <th className="border border-slate-400 px-2 py-1.5 font-bold">Observaciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="border border-slate-400 px-3 py-6 text-center text-xs text-slate-500"
                  >
                    No hay estudiantes para mostrar con el filtro seleccionado.
                  </td>
                </tr>
              ) : (
                rows.map(({ alumno, def }, idx) => (
                  <tr
                    key={alumno.estudianteId}
                    className={idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                  >
                    <td className="border border-slate-400 px-2 py-1.5 text-center font-mono">
                      {idx + 1}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-semibold text-slate-900">
                      {alumno.nombreCompleto}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-mono">
                      {formatDni(alumno.dni)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-semibold">
                      {def.condicion}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-mono font-bold">
                      {formatNotaConLetras(def.nota, def.ausente)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-mono">
                      {def.fecha ? formatDateAR(def.fecha) : '—'}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 text-slate-700">
                      {def.observaciones || ''}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {/* Resumen estadístico */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-[11px] sm:grid-cols-5">
            <div>
              <span className="text-slate-600">Total: </span>
              <strong className="font-mono text-slate-900">{resumen.total}</strong>
            </div>
            <div>
              <span className="text-slate-600">Promocionados: </span>
              <strong className="font-mono text-emerald-800">{resumen.promocionados}</strong>
            </div>
            <div>
              <span className="text-slate-600">Regulares: </span>
              <strong className="font-mono text-sky-800">{resumen.regulares}</strong>
            </div>
            <div>
              <span className="text-slate-600">Desap. / Libres: </span>
              <strong className="font-mono text-rose-800">{resumen.desaprobados}</strong>
            </div>
            <div>
              <span className="text-slate-600">Sin calificar: </span>
              <strong className="font-mono text-slate-700">{resumen.sinCalificar}</strong>
            </div>
          </div>

          {/* Bloque oficial de firmas, sellos y recepción en Bedelía */}
          <div className="break-inside-avoid pt-6">
            <div className="grid grid-cols-1 gap-8 pt-6 sm:grid-cols-3">
              <div className="text-center">
                <div className="mx-auto h-12 border-b border-slate-700" />
                <p className="mt-1.5 text-[11px] font-bold text-slate-900">
                  Firma y Aclaración Docente
                </p>
                <p className="text-[10px] text-slate-600">{docenteTitularLabel}</p>
              </div>
              <div className="text-center">
                <div className="mx-auto h-12 border-b border-slate-700" />
                <p className="mt-1.5 text-[11px] font-bold text-slate-900">
                  Pareja Pedagógica / Co-Docente
                </p>
                <p className="text-[10px] text-slate-600">(Si corresponde)</p>
              </div>
              <div className="text-center">
                <div className="mx-auto h-12 border-b border-slate-700" />
                <p className="mt-1.5 text-[11px] font-bold text-slate-900">
                  V° B° Coordinación / Secretaría
                </p>
                <p className="text-[10px] text-slate-600">Sello y firma institucional</p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-300 pt-3 text-[10px] text-slate-600">
              <span>Trelew, Chubut — ______ de ______________________ de 20____</span>
              <span>Recibido Bedelía · Libro: ________ · Folio: ________</span>
              <span className="font-mono">SIGA 820 · ISET N° 820</span>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

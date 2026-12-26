import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Edit3, Printer, Save, X } from 'lucide-react';
import { apiFetch, CalificacionHistorial, formatDni } from '../lib/api';

export interface ParcialesRow {
  parcial1: string | null;
  recup1: string | null;
  parcial2: string | null;
  recup2: string | null;
  notaFinal: string | null;
  condicionFinal: string | null;
  observaciones: string | null;
}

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
  libroCursada?: string | null;
  folioCursada?: string | null;
  fechaCierreCursada?: string | null;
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
  parciales?: ParcialesRow;
  historial: CalificacionHistorial[];
}

interface Props {
  catedra: PlanillaCatedraInfo;
  alumnos: PlanillaAlumnoInfo[];
  docenteTitularLabel: string;
  docenteDni?: string | null;
  onSaved?: () => void;
  notify?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

const NOTA_OPCIONES = ['', 'Aus.', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

function splitFecha(iso: string): [string, string, string] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return ['', '', ''];
  return [m[3], m[2], m[1]];
}

export function PlanillaFinalCursadaModal({
  catedra,
  alumnos,
  docenteTitularLabel,
  docenteDni,
  onSaved,
  notify,
  onClose,
}: Props) {
  const [soloConDatos, setSoloConDatos] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [saving, setSaving] = useState(false);

  const [libro, setLibro] = useState(catedra.libroCursada ?? '');
  const [folio, setFolio] = useState(catedra.folioCursada ?? '');
  const [fechaCierre, setFechaCierre] = useState(
    catedra.fechaCierreCursada ?? new Date().toISOString().slice(0, 10),
  );

  // Estado editable local por estudianteId
  const [drafts, setDrafts] = useState<Record<number, ParcialesRow>>(() => {
    const map: Record<number, ParcialesRow> = {};
    for (const a of alumnos) {
      const cursada = a.historial.find((h) => h.instancia === 'CURSADA') ?? a.historial[0];
      const fallbackNota = cursada?.ausente
        ? 'Aus.'
        : cursada?.nota !== undefined && cursada?.nota !== null
          ? String(cursada.nota)
          : a.notaFinal !== null
            ? String(a.notaFinal)
            : '';
      map[a.estudianteId] = {
        parcial1: a.parciales?.parcial1 ?? '',
        recup1: a.parciales?.recup1 ?? '',
        parcial2: a.parciales?.parcial2 ?? '',
        recup2: a.parciales?.recup2 ?? '',
        notaFinal: a.parciales?.notaFinal ?? fallbackNota,
        condicionFinal: a.parciales?.condicionFinal ?? cursada?.condicion ?? '',
        observaciones: a.parciales?.observaciones ?? cursada?.observaciones ?? '',
      };
    }
    return map;
  });

  useEffect(() => {
    document.body.classList.add('siga-printing-modal');
    return () => {
      document.body.classList.remove('siga-printing-modal');
    };
  }, []);

  const updateCell = (estId: number, field: keyof ParcialesRow, val: string) => {
    setDrafts((prev) => ({
      ...prev,
      [estId]: {
        ...(prev[estId] ?? {
          parcial1: '',
          recup1: '',
          parcial2: '',
          recup2: '',
          notaFinal: '',
          condicionFinal: '',
          observaciones: '',
        }),
        [field]: val,
      },
    }));
  };

  const rows = useMemo(() => {
    const sorted = [...alumnos].sort((a, b) =>
      a.nombreCompleto.localeCompare(b.nombreCompleto, 'es'),
    );
    if (!soloConDatos) return sorted;
    return sorted.filter((a) => {
      const d = drafts[a.estudianteId];
      return Boolean(
        d &&
          (d.parcial1 || d.recup1 || d.parcial2 || d.recup2 || d.notaFinal || d.condicionFinal),
      );
    });
  }, [alumnos, drafts, soloConDatos]);

  const resumen = useMemo(() => {
    let aprobados = 0;
    let desaprobados = 0;
    let ausentes = 0;
    let sinNota = 0;
    for (const a of rows) {
      const nf = (drafts[a.estudianteId]?.notaFinal ?? '').trim();
      if (!nf) {
        sinNota++;
      } else if (nf.toLowerCase().startsWith('aus')) {
        ausentes++;
      } else {
        const num = Number(nf.replace(',', '.'));
        if (!Number.isNaN(num) && num >= 4) aprobados++;
        else desaprobados++;
      }
    }
    return { total: rows.length, aprobados, desaprobados, ausentes, sinNota };
  }, [rows, drafts]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const items = Object.entries(drafts).map(([idStr, d]) => ({
        estudianteId: Number(idStr),
        parcial1: d.parcial1 || null,
        recup1: d.recup1 || null,
        parcial2: d.parcial2 || null,
        recup2: d.recup2 || null,
        notaFinal: d.notaFinal || null,
        condicionFinal: d.condicionFinal || null,
        observaciones: d.observaciones || null,
      }));
      await apiFetch(`/api/docente/catedras/${catedra.id}/parciales`, {
        method: 'PUT',
        body: JSON.stringify({
          libroCursada: libro.trim() || null,
          folioCursada: folio.trim() || null,
          fechaCierreCursada: fechaCierre.trim() || null,
          items,
        }),
      });
      setEditMode(false);
      notify?.('Planilla de finalización de cursada guardada.', 'success');
      onSaved?.();
    } catch (err) {
      notify?.(err instanceof Error ? err.message : 'Error guardando planilla', 'error');
    } finally {
      setSaving(false);
    }
  };

  const [dd, mm, yyyy] = splitFecha(fechaCierre);

  return createPortal(
    <div className="fixed inset-0 z-[140] flex flex-col bg-black/65 p-2 sm:p-4 print:static print:block print:bg-white print:p-0">
      {/* Barra superior (oculta al imprimir) */}
      <div className="no-print mx-auto mb-3 flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-[#0F2744] px-4 py-3 text-white shadow-xl">
        <div>
          <p className="font-display text-sm font-bold">
            Planilla Oficial · Finalización de Cursada (ISET N° 820)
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
              checked={soloConDatos}
              onChange={(e) => setSoloConDatos(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#0D9488]"
            />
            Solo con notas
          </label>
          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
              editMode
                ? 'bg-amber-500 text-slate-950'
                : 'bg-white/15 text-white hover:bg-white/25'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5" />
            {editMode ? 'Editando parciales' : 'Editar parciales / Libro'}
          </button>
          {editMode && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Guardar'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (editMode) setEditMode(false);
              setTimeout(() => window.print(), 60);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-4 py-2 text-xs font-bold text-white shadow hover:bg-[#0F766E]"
          >
            <Printer className="h-4 w-4" /> Imprimir / PDF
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

      {/* Hoja Oficial A4 */}
      <div className="mx-auto min-h-0 w-full max-w-5xl flex-1 overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl sm:p-10 print:max-w-none print:overflow-visible print:rounded-none print:p-0 print:shadow-none">
        <div className="print-only-area space-y-5">
          {/* Membrete institucional oficial (estilo limpio y moderno) */}
          <div className="flex items-center justify-between gap-4 border-b-2 border-[#0F2744] pb-3.5">
            <img
              src="/assets/iset820-emblem.jpg"
              alt="ISET N° 820"
              className="h-16 w-16 shrink-0 rounded-xl border border-slate-200 object-cover"
            />
            <div className="text-center">
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#0D9488]">
                Provincia del Chubut · Ministerio de Educación
              </p>
              <h1 className="font-display text-xl font-extrabold tracking-tight text-[#0F2744]">
                I.S.E.T. N° 820
              </h1>
              <p className="text-xs font-semibold text-slate-700">
                Instituto Superior de Educación Tecnológica · Trelew
              </p>
            </div>
            <div className="w-40 shrink-0 rounded-xl border-2 border-[#0F2744] bg-slate-50/70 p-2 text-[11px]">
              <div className="flex items-center justify-between border-b border-slate-300 pb-1">
                <span className="font-bold text-slate-600">Ciclo:</span>
                <span className="font-mono font-extrabold text-[#0F2744]">{catedra.cicloLectivo}</span>
              </div>
              <div className="mt-1 flex items-center justify-between border-b border-slate-300 pb-1">
                <span className="font-bold text-slate-600">Libro:</span>
                {editMode ? (
                  <input
                    type="text"
                    value={libro}
                    onChange={(e) => setLibro(e.target.value)}
                    placeholder="—"
                    className="w-16 rounded border border-slate-300 bg-white px-1 text-right font-mono text-[11px]"
                  />
                ) : (
                  <span className="font-mono font-bold text-slate-900">{libro || '______'}</span>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="font-bold text-slate-600">Folio:</span>
                {editMode ? (
                  <input
                    type="text"
                    value={folio}
                    onChange={(e) => setFolio(e.target.value)}
                    placeholder="—"
                    className="w-16 rounded border border-slate-300 bg-white px-1 text-right font-mono text-[11px]"
                  />
                ) : (
                  <span className="font-mono font-bold text-slate-900">{folio || '______'}</span>
                )}
              </div>
            </div>
          </div>

          {/* Bloque Carrera, Espacio Curricular, Docente, DNI y Fecha [DD|MM|AAAA] */}
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-300 bg-slate-50/60 p-3.5 text-xs">
            <div className="space-y-1">
              <p className="font-display text-sm font-extrabold uppercase tracking-wide text-[#0F2744]">
                {catedra.planNombre}
              </p>
              <p>
                <span className="font-bold text-slate-600">Espacio Curricular: </span>
                <span className="font-semibold text-slate-900">
                  {catedra.materiaNumero}. {catedra.materiaNombre} ({catedra.anio}° Año · Com.{' '}
                  {catedra.comision})
                </span>
              </p>
              <p>
                <span className="font-bold text-slate-600">Profesor/a: </span>
                <span className="font-semibold text-slate-900">{docenteTitularLabel}</span>
              </p>
              <p>
                <span className="font-bold text-slate-600">N° de D.N.I.: </span>
                <span className="font-mono font-semibold text-slate-900">
                  {docenteDni ? formatDni(docenteDni) : '________________'}
                </span>
              </p>
            </div>

            <div className="text-right">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Fecha
              </p>
              {editMode ? (
                <input
                  type="date"
                  value={fechaCierre}
                  onChange={(e) => setFechaCierre(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                />
              ) : (
                <div className="inline-grid grid-cols-3 divide-x divide-slate-400 rounded-lg border border-slate-400 bg-white font-mono text-xs font-bold text-[#0F2744]">
                  <span className="px-2.5 py-1">{dd || '  '}</span>
                  <span className="px-2.5 py-1">{mm || '  '}</span>
                  <span className="px-2.5 py-1">{yyyy || '    '}</span>
                </div>
              )}
            </div>
          </div>

          {/* Título central */}
          <div className="text-center">
            <h2 className="font-display text-lg font-extrabold uppercase tracking-[0.12em] text-[#0F2744]">
              FINALIZACIÓN DE CURSADA
            </h2>
          </div>

          {/* Tabla oficial con Parciales, Recuperatorios y Nota Final */}
          <table className="w-full border-collapse border border-slate-400 text-left text-[11px]">
            <thead>
              <tr className="bg-[#0F2744] text-white">
                <th className="w-8 border border-slate-400 px-1.5 py-2 text-center font-bold">N°</th>
                <th className="w-24 border border-slate-400 px-2 py-2 font-bold">N° de D.N.I.</th>
                <th className="border border-slate-400 px-2 py-2 font-bold">Alumno</th>
                <th className="w-16 border border-slate-400 px-1.5 py-2 text-center font-bold">
                  1er. Parcial
                </th>
                <th className="w-16 border border-slate-400 px-1.5 py-2 text-center font-bold">
                  Recup.
                </th>
                <th className="w-16 border border-slate-400 px-1.5 py-2 text-center font-bold">
                  2do. Parcial
                </th>
                <th className="w-16 border border-slate-400 px-1.5 py-2 text-center font-bold">
                  Recup.
                </th>
                <th className="w-20 border border-slate-400 bg-[#0D9488] px-1.5 py-2 text-center font-extrabold">
                  NOTA FINAL
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="border border-slate-400 px-3 py-6 text-center text-xs text-slate-500"
                  >
                    No hay estudiantes para mostrar con el filtro actual.
                  </td>
                </tr>
              ) : (
                rows.map((a, idx) => {
                  const d = drafts[a.estudianteId] ?? {
                    parcial1: '',
                    recup1: '',
                    parcial2: '',
                    recup2: '',
                    notaFinal: '',
                    condicionFinal: '',
                    observaciones: '',
                  };
                  const renderCell = (field: 'parcial1' | 'recup1' | 'parcial2' | 'recup2' | 'notaFinal', bold = false) => {
                    const val = d[field] ?? '';
                    if (editMode) {
                      return (
                        <select
                          value={val}
                          onChange={(e) => updateCell(a.estudianteId, field, e.target.value)}
                          className="w-full rounded border border-slate-300 bg-white px-1 py-0.5 text-center font-mono text-[11px] font-bold"
                        >
                          {NOTA_OPCIONES.map((op) => (
                            <option key={op} value={op}>
                              {op || '—'}
                            </option>
                          ))}
                        </select>
                      );
                    }
                    return (
                      <span
                        className={`font-mono ${bold ? 'font-extrabold text-[#0F2744]' : 'font-semibold'} ${
                          val === 'Aus.' ? 'text-slate-500' : ''
                        }`}
                      >
                        {val || ''}
                      </span>
                    );
                  };

                  return (
                    <tr
                      key={a.estudianteId}
                      className={idx % 2 === 1 ? 'bg-slate-50/90' : 'bg-white'}
                    >
                      <td className="border border-slate-400 px-1.5 py-1.5 text-center font-mono">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-400 px-2 py-1.5 font-mono">
                        {formatDni(a.dni)}
                      </td>
                      <td className="border border-slate-400 px-2 py-1.5 font-semibold text-slate-900">
                        <span className="uppercase">{a.apellido}</span>, {a.nombre}
                      </td>
                      <td className="border border-slate-400 px-1.5 py-1.5 text-center">
                        {renderCell('parcial1')}
                      </td>
                      <td className="border border-slate-400 px-1.5 py-1.5 text-center">
                        {renderCell('recup1')}
                      </td>
                      <td className="border border-slate-400 px-1.5 py-1.5 text-center">
                        {renderCell('parcial2')}
                      </td>
                      <td className="border border-slate-400 px-1.5 py-1.5 text-center">
                        {renderCell('recup2')}
                      </td>
                      <td className="border border-slate-400 bg-teal-50/40 px-1.5 py-1.5 text-center">
                        {renderCell('notaFinal', true)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {/* Resumen estadístico */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-[11px] sm:grid-cols-5">
            <div>
              <span className="text-slate-600">Total alumnos: </span>
              <strong className="font-mono text-slate-900">{resumen.total}</strong>
            </div>
            <div>
              <span className="text-slate-600">Aprobados (≥4): </span>
              <strong className="font-mono text-emerald-800">{resumen.aprobados}</strong>
            </div>
            <div>
              <span className="text-slate-600">Desaprobados (&lt;4): </span>
              <strong className="font-mono text-rose-800">{resumen.desaprobados}</strong>
            </div>
            <div>
              <span className="text-slate-600">Ausentes: </span>
              <strong className="font-mono text-slate-700">{resumen.ausentes}</strong>
            </div>
            <div>
              <span className="text-slate-600">Sin nota: </span>
              <strong className="font-mono text-slate-600">{resumen.sinNota}</strong>
            </div>
          </div>

          {/* Bloque oficial de firmas */}
          <div className="break-inside-avoid pt-6">
            <div className="grid grid-cols-1 gap-8 pt-6 sm:grid-cols-3">
              <div className="text-center">
                <div className="mx-auto h-12 border-b border-slate-700" />
                <p className="mt-1.5 text-[11px] font-bold text-slate-900">
                  Firma y Aclaración Profesor/a
                </p>
                <p className="text-[10px] text-slate-600">
                  {docenteTitularLabel}
                  {docenteDni ? ` · DNI ${formatDni(docenteDni)}` : ''}
                </p>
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
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

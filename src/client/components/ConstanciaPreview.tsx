import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, X, ShieldCheck, FileCheck2 } from 'lucide-react';
import { ConstanciaApiResponse, formatDateAR, formatDni } from '../lib/api';

interface Props {
  data: ConstanciaApiResponse;
  onClose?: () => void;
  onToggleEquivalencias?: (include: boolean) => void;
}

const NOTA_LETRAS = ['Cero', 'Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco', 'Seis', 'Siete', 'Ocho', 'Nueve', 'Diez'];

export function ConstanciaPreview({ data, onClose, onToggleEquivalencias }: Props) {
  const [qrUrl, setQrUrl] = useState<string>('');
  const promedio = data.promedio ?? data.textoLegal.promedio;
  const verifyCode = `S820-${data.plan.codigo.slice(0, 4).toUpperCase()}-${data.estudiante.dni.slice(-4)}-${data.materiasAprobadas.length}`;

  useEffect(() => {
    const verifyText = `SIGA820|${data.tipo}|${verifyCode}|DNI:${data.estudiante.dni}|PLAN:${data.plan.codigo}|APROB:${data.materiasAprobadas.length}|PROM:${promedio.promedioTexto ?? 'N/A'}`;
    QRCode.toDataURL(verifyText, {
      width: 140,
      margin: 1,
      color: { dark: '#0F2744', light: '#FFFFFF' },
    })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [data, verifyCode, promedio.promedioTexto]);

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          {data.tipo === 'OFICIAL' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              Constancia Oficial
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <FileCheck2 className="h-3.5 w-3.5" />
              Vista Provisoria (Sin validez legal)
            </span>
          )}
          {onToggleEquivalencias && (
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
              <input
                type="checkbox"
                checked={promedio.incluirEquivalencias}
                onChange={(e) => onToggleEquivalencias(e.target.checked)}
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
              Incluir equivalencias en promedio
            </label>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#16375E] dark:bg-[#0D9488] dark:hover:bg-[#0F766E]"
          >
            <Printer className="h-4 w-4" />
            Imprimir / Guardar PDF
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--border)] p-2 text-[var(--text-muted)] transition hover:bg-[var(--bg-subtle)]"
              aria-label="Cerrar vista previa"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* A4 printable sheet */}
      <article className="print-only-area relative mx-auto max-w-[794px] overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-lg sm:p-10">
        {data.tipo === 'PROVISORIA' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
          >
            <span className="-rotate-30 select-none text-6xl font-black tracking-[0.22em] text-amber-500/12 sm:text-8xl">
              PROVISORIA
            </span>
          </div>
        )}

        <header className="relative flex flex-wrap items-start justify-between gap-4 border-b-2 border-[#0F2744] pb-5">
          <div className="flex items-center gap-4">
            <img
              src="/assets/iset820-emblem.jpg"
              alt="Escudo ISET N° 820"
              className="h-14 w-14 rounded-xl border border-slate-200 object-cover sm:h-16 sm:w-16"
            />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)] sm:text-[11px]">
                Provincia del Chubut · Ministerio de Educación
              </p>
              <h2 className="font-display text-lg font-bold text-[#0F2744] sm:text-2xl">
                Instituto Superior de Educación Tecnológica N° 820
              </h2>
              <p className="text-xs text-slate-500">Trelew · República Argentina</p>
            </div>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-500">
            <p className="font-semibold text-[#0F2744]">CÓD. VERIFICACIÓN</p>
            <p>{verifyCode}</p>
            <p className="mt-1">Emisión: {formatDateAR(data.fechaEmision)}</p>
          </div>
        </header>

        <div className="relative my-6 text-center">
          <h3 className="font-display text-lg font-bold uppercase tracking-wide text-[#0F2744] sm:text-xl">
            {data.textoLegal.titulo}
          </h3>
          <p className="mt-1 text-xs font-medium text-slate-600">
            {data.plan.nombre} · {data.plan.normativa}
          </p>
        </div>

        <p className="relative mb-6 text-justify text-[13px] leading-relaxed text-slate-800">
          {data.textoLegal.cuerpoLegal}
        </p>

        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-y-2 border-[#0F2744] bg-slate-50 text-[11px] uppercase tracking-wider text-[#0F2744] sm:text-[11px]">
                <th className="px-2 py-2 font-semibold">N°</th>
                <th className="px-2 py-2 font-semibold">Unidad Curricular</th>
                <th className="px-2 py-2 font-semibold">Condición</th>
                <th className="px-2 py-2 text-center font-semibold">Nota</th>
                <th className="px-2 py-2 font-semibold">En Letras</th>
                <th className="px-2 py-2 text-right font-semibold">Fecha</th>
              </tr>
            </thead>
            <tbody>
              {data.materiasAprobadas.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                    No registra unidades curriculares aprobadas a la fecha.
                  </td>
                </tr>
              ) : (
                data.materiasAprobadas.map((m) => (
                  <tr key={m.numero} className="border-b border-slate-200">
                    <td className="px-2 py-2 font-mono text-slate-500">{m.numero}</td>
                    <td className="px-2 py-2 font-medium text-slate-900">{m.nombre}</td>
                    <td className="px-2 py-2 text-slate-700">{m.condicion}</td>
                    <td className="px-2 py-2 text-center font-mono font-semibold text-[#0F2744]">
                      {m.nota ?? '—'}
                    </td>
                    <td className="px-2 py-2 text-slate-700">
                      {m.nota !== null && m.nota >= 0 && m.nota <= 10 && Number.isInteger(m.nota)
                        ? NOTA_LETRAS[m.nota]
                        : '—'}
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-slate-600">
                      {formatDateAR(m.fecha)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <section className="relative mt-6 grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Materias Aprobadas
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-[#0F2744]">
              {promedio.materiasAprobadas}{' '}
              <span className="font-sans text-xs font-normal text-slate-500">
                / {data.plan.totalUC}
              </span>
            </p>
            {promedio.equivalencias > 0 && (
              <p className="text-[11px] text-slate-500">
                Incluye {promedio.equivalencias} equivalencia(s)
              </p>
            )}
          </div>
          <div className="sm:col-span-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Promedio General ({promedio.incluirEquivalencias ? 'incluye equivalencias' : 'excluye equivalencias'})
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-[var(--accent)]">
              {promedio.promedioTexto ? promedio.promedioTexto.replace('.', ',') : '—'}
              <span className="ml-2 font-sans text-sm font-medium italic text-slate-700">
                ({promedio.promedioEnLetras || 'sin notas computables'})
              </span>
            </p>
          </div>
        </section>

        <p className="relative mt-5 text-[11px] leading-relaxed text-slate-600">
          {data.textoLegal.pieDePagina}
        </p>

        <footer className="relative mt-6 flex flex-wrap items-end justify-between gap-6 border-t border-slate-200 pt-5">
          <div className="space-y-1 text-[11px] text-slate-600">
            <p className="font-semibold text-[#0F2744]">
              {data.estudiante.apellido}, {data.estudiante.nombre} · DNI {formatDni(data.estudiante.dni)}
            </p>
            <p>Cohorte {data.plan.cohorte} · Trelew, Chubut</p>
            <p className="text-[11px] text-slate-400">Generado por SIGA 820</p>
          </div>

          <div className="flex flex-wrap items-end gap-5">
            <div className="w-40 border-t border-slate-400 pt-1 text-center text-[11px] text-slate-600">
              {data.firmantes?.secretarioAdministrativo?.nombre ? (
                <>
                  <strong className="text-slate-800">{data.firmantes.secretarioAdministrativo.nombre}</strong>
                  <br />
                </>
              ) : null}
              <span>{data.firmantes?.secretarioAdministrativo?.cargo ?? 'Secretario/a Administrativo/a'}</span>
            </div>
            <div className="w-40 border-t border-slate-400 pt-1 text-center text-[11px] text-slate-600">
              {data.firmantes?.director?.nombre ? (
                <>
                  <strong className="text-slate-800">{data.firmantes.director.nombre}</strong>
                  <br />
                </>
              ) : null}
              <span>{data.firmantes?.director?.cargo ?? 'Director/a — ISET N° 820'}</span>
            </div>
            {qrUrl && (
              <div className="text-center">
                <img src={qrUrl} alt="QR de verificación" className="h-20 w-20 rounded border border-slate-200" />
                <p className="mt-0.5 font-mono text-[8px] text-slate-400">Verificar QR</p>
              </div>
            )}
          </div>
        </footer>
      </article>
    </div>
  );
}

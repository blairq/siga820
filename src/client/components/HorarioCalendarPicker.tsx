import { Calendar, Clock, Plus, Trash2 } from 'lucide-react';

export interface HorarioBloqueInput {
  diaSemana: number;
  horaInicio: string;
  horaFin: string;
  aula: string;
  observacion?: string;
}

const DIAS = [
  { num: 1, corto: 'Lun', nombre: 'Lunes' },
  { num: 2, corto: 'Mar', nombre: 'Martes' },
  { num: 3, corto: 'Mié', nombre: 'Miércoles' },
  { num: 4, corto: 'Jue', nombre: 'Jueves' },
  { num: 5, corto: 'Vie', nombre: 'Viernes' },
  { num: 6, corto: 'Sáb', nombre: 'Sábado' },
];

interface Props {
  bloques: HorarioBloqueInput[];
  onChange: (next: HorarioBloqueInput[]) => void;
  defaultAula?: string;
  comentarios?: string;
  onComentariosChange?: (next: string) => void;
}

export function HorarioCalendarPicker({
  bloques,
  onChange,
  defaultAula = '',
  comentarios,
  onComentariosChange,
}: Props) {
  const toggleDayQuick = (diaNum: number) => {
    const exists = bloques.some((b) => b.diaSemana === diaNum);
    if (exists) {
      onChange(bloques.filter((b) => b.diaSemana !== diaNum));
    } else {
      onChange([
        ...bloques,
        { diaSemana: diaNum, horaInicio: '18:30', horaFin: '21:30', aula: defaultAula },
      ]);
    }
  };

  const addBlock = () => {
    onChange([
      ...bloques,
      { diaSemana: 1, horaInicio: '18:30', horaFin: '20:30', aula: defaultAula },
    ]);
  };

  const updateBlock = (idx: number, patch: Partial<HorarioBloqueInput>) => {
    onChange(bloques.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  };

  const removeBlock = (idx: number) => {
    onChange(bloques.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold">
            <Calendar className="h-4 w-4 text-[var(--accent)]" />
            Selector de Días y Horarios
          </div>
          <button
            type="button"
            onClick={addBlock}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold hover:border-[var(--accent)]"
          >
            <Plus className="h-3 w-3" /> Agregar bloque
          </button>
        </div>

        {/* Selector visual de días de semana */}
        <div className="grid grid-cols-6 gap-1.5">
          {DIAS.map((d) => {
            const active = bloques.some((b) => b.diaSemana === d.num);
            return (
              <button
                key={d.num}
                type="button"
                onClick={() => toggleDayQuick(d.num)}
                className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                  active
                    ? 'border-[#0D9488] bg-[#0D9488] text-white shadow-sm'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:border-[var(--accent)]'
                }`}
              >
                {d.corto}
              </button>
            );
          })}
        </div>

        {/* Bloques horarios estructurados */}
        {bloques.length === 0 ? (
          <p className="py-2 text-center text-[11px] text-[var(--text-muted)]">
            Tocá uno o más días arriba para definir el horario de cursada.
          </p>
        ) : (
          <div className="space-y-2">
            {bloques.map((b, idx) => (
              <div
                key={idx}
                className="grid items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 sm:grid-cols-12"
              >
                <select
                  value={b.diaSemana}
                  onChange={(e) => updateBlock(idx, { diaSemana: Number(e.target.value) })}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs font-semibold sm:col-span-3"
                >
                  {DIAS.map((d) => (
                    <option key={d.num} value={d.num}>
                      {d.nombre}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1 sm:col-span-5">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <input
                    type="time"
                    value={b.horaInicio}
                    onChange={(e) => updateBlock(idx, { horaInicio: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs"
                  />
                  <span className="text-[11px] text-[var(--text-muted)]">a</span>
                  <input
                    type="time"
                    value={b.horaFin}
                    onChange={(e) => updateBlock(idx, { horaFin: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs"
                  />
                </div>
                <input
                  type="text"
                  value={b.aula}
                  onChange={(e) => updateBlock(idx, { aula: e.target.value })}
                  placeholder="Aula / Taller"
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs sm:col-span-3"
                />
                <button
                  type="button"
                  onClick={() => removeBlock(idx)}
                  className="flex items-center justify-center rounded-lg border border-rose-500/30 p-1.5 text-rose-600 hover:bg-rose-500/10 sm:col-span-1"
                  aria-label="Quitar bloque horario"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Campo de comentarios estrictamente separado del horario */}
      {onComentariosChange && (
        <div>
          <label className="mb-1 block text-[11px] font-semibold">
            Comentarios / Observaciones de la Cátedra (separado del horario)
          </label>
          <textarea
            rows={2}
            value={comentarios ?? ''}
            onChange={(e) => onComentariosChange(e.target.value)}
            placeholder="Ej. Incluye salidas a campo, traer calculadora o notebook los miércoles..."
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
          />
        </div>
      )}
    </div>
  );
}

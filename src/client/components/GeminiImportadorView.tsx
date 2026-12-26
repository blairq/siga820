import { useCallback, useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  FileSpreadsheet,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { apiFetch, PlanResumen } from '../lib/api';
import { navigateHash } from '../lib/hash-router';

interface ColumnMapping {
  source: 'gemini' | 'heuristic';
  explicacion: string;
  planCodigo: string | null;
  cohorteDefault: number;
  dniCol: number | null;
  apellidoCol: number | null;
  nombreCol: number | null;
  nombreCompletoCol: number | null;
  cohorteCol: number | null;
  planCol: number | null;
  materiaCol: number | null;
  notaCol: number | null;
  condicionCol: number | null;
  instanciaCol: number | null;
  fechaCol: number | null;
  materiaColumns: Array<{
    colIndex: number;
    header: string;
    materiaNumero: number;
    materiaNombre: string;
    instancia: 'CURSADA' | 'FINAL';
  }>;
}

interface GeneratedSeedPayload {
  version: string;
  source: string;
  estudiantes: Array<{ dni: string; apellido: string; nombre: string }>;
  inscripciones: Array<{ dni: string; planCodigo: string; cohorte: number; estado: string }>;
  calificaciones: Array<{
    dni: string;
    planCodigo: string;
    materiaNumero: number;
    instancia: string;
    condicion: string;
    nota: number | null;
    ausente: boolean;
    fecha: string | null;
  }>;
}

interface DryRunSummary {
  mode: 'dry-run';
  valid: boolean;
  resumen: {
    estudiantesNuevos: number;
    estudiantesExistentes: number;
    inscripcionesNuevas: number;
    calificacionesValidas: number;
    calificacionesOmitidas: number;
    porCarrera: Record<string, { inscripciones: number; calificaciones: number }>;
  };
  advertencias: string[];
  advertenciasTotal: number;
}

interface Props {
  planes: PlanResumen[];
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CHUNK_EST = 50;

function parseCellNota(raw: unknown): {
  nota: number | null;
  condicion: string;
  instancia: 'CURSADA' | 'FINAL';
  ausente: boolean;
} | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—') return null;
  const low = s.toLowerCase();

  if (low.includes('aus')) {
    return { nota: null, condicion: 'Desaprobada', instancia: 'FINAL', ausente: true };
  }
  if (low.includes('equiv')) {
    return { nota: null, condicion: 'Equivalencia', instancia: 'CURSADA', ausente: false };
  }
  if (low.includes('libre')) {
    return { nota: null, condicion: 'Libre', instancia: 'CURSADA', ausente: false };
  }

  const numMatch = s.replace(',', '.').match(/\b(10|[1-9](?:\.\d+)?)\b/);
  const nota = numMatch ? Math.round(Number(numMatch[1])) : null;

  if (low.includes('prom')) {
    return { nota: nota && nota >= 7 ? nota : 7, condicion: 'Promocionada', instancia: 'CURSADA', ausente: false };
  }
  if (low.includes('reg')) {
    return { nota, condicion: 'Regular', instancia: 'CURSADA', ausente: false };
  }
  if (low.includes('desap') || (nota !== null && nota < 4)) {
    return { nota, condicion: 'Desaprobada', instancia: 'FINAL', ausente: false };
  }
  if (low.includes('aprob') || (nota !== null && nota >= 4)) {
    return {
      nota,
      condicion: nota !== null && nota >= 7 && !low.includes('final') ? 'Promocionada' : 'Aprobada',
      instancia: nota !== null && nota >= 7 && !low.includes('final') ? 'CURSADA' : 'FINAL',
      ausente: false,
    };
  }
  return null;
}

function splitFullName(raw: string): { apellido: string; nombre: string } {
  const cleaned = raw.trim();
  if (cleaned.includes(',')) {
    const [ap, ...rest] = cleaned.split(',');
    return { apellido: ap.trim() || 'Sin Apellido', nombre: rest.join(' ').trim() || 'Sin Nombre' };
  }
  const parts = cleaned.split(/\s+/);
  if (parts.length === 1) return { apellido: parts[0], nombre: '-' };
  return { apellido: parts[0], nombre: parts.slice(1).join(' ') };
}

function applyMappingToRows(
  rows: Array<Array<string | number | null>>,
  mapping: ColumnMapping,
): GeneratedSeedPayload {
  const estMap = new Map<string, { dni: string; apellido: string; nombre: string }>();
  const inscSet = new Set<string>();
  const inscripciones: GeneratedSeedPayload['inscripciones'] = [];
  const calificaciones: GeneratedSeedPayload['calificaciones'] = [];

  for (const row of rows) {
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue;

    const rawDni = mapping.dniCol !== null ? String(row[mapping.dniCol] ?? '') : '';
    const dni = rawDni.replace(/\D/g, '').trim();
    if (dni.length < 6) continue;

    let apellido = mapping.apellidoCol !== null ? String(row[mapping.apellidoCol] ?? '').trim() : '';
    let nombre = mapping.nombreCol !== null ? String(row[mapping.nombreCol] ?? '').trim() : '';
    if ((!apellido || !nombre) && mapping.nombreCompletoCol !== null) {
      const sp = splitFullName(String(row[mapping.nombreCompletoCol] ?? ''));
      if (!apellido) apellido = sp.apellido;
      if (!nombre) nombre = sp.nombre;
    }
    if (!apellido) apellido = 'Sin Apellido';
    if (!nombre) nombre = 'Sin Nombre';

    if (!estMap.has(dni)) {
      estMap.set(dni, { dni, apellido, nombre });
    }

    const planCodigo =
      (mapping.planCol !== null && String(row[mapping.planCol] ?? '').trim()) ||
      mapping.planCodigo ||
      '';
    const rawCohorte = mapping.cohorteCol !== null ? Number(row[mapping.cohorteCol]) : NaN;
    const cohorte =
      Number.isInteger(rawCohorte) && rawCohorte >= 2000 && rawCohorte <= 2100
        ? rawCohorte
        : mapping.cohorteDefault;

    if (planCodigo) {
      const iKey = `${dni}|${planCodigo}|${cohorte}`;
      if (!inscSet.has(iKey)) {
        inscSet.add(iKey);
        inscripciones.push({ dni, planCodigo, cohorte, estado: 'REGULAR' });
      }
    }

    // Formato 1: matriz de materias por columna
    if (planCodigo && mapping.materiaColumns.length > 0) {
      for (const mc of mapping.materiaColumns) {
        const parsed = parseCellNota(row[mc.colIndex]);
        if (!parsed) continue;
        calificaciones.push({
          dni,
          planCodigo,
          materiaNumero: mc.materiaNumero,
          instancia: mc.instancia || parsed.instancia,
          condicion: parsed.condicion,
          nota: parsed.nota,
          ausente: parsed.ausente,
          fecha: null,
        });
      }
    }

    // Formato 2: una fila = una calificación
    if (planCodigo && mapping.materiaCol !== null && (mapping.notaCol !== null || mapping.condicionCol !== null)) {
      const matRaw = String(row[mapping.materiaCol] ?? '').trim();
      const matNum = Number.parseInt(matRaw.replace(/\D/g, ''), 10);
      if (Number.isInteger(matNum) && matNum > 0) {
        const notaRaw = mapping.notaCol !== null ? row[mapping.notaCol] : null;
        const condRaw = mapping.condicionCol !== null ? String(row[mapping.condicionCol] ?? '').trim() : '';
        const parsed = parseCellNota(`${condRaw} ${notaRaw ?? ''}`.trim());
        if (parsed) {
          const instRaw =
            mapping.instanciaCol !== null
              ? String(row[mapping.instanciaCol] ?? '').trim().toUpperCase()
              : '';
          const fechaRaw =
            mapping.fechaCol !== null ? String(row[mapping.fechaCol] ?? '').trim() : '';
          calificaciones.push({
            dni,
            planCodigo,
            materiaNumero: matNum,
            instancia:
              instRaw === 'CURSADA' || instRaw === 'FINAL' || instRaw === 'EQUIVALENCIA'
                ? instRaw
                : parsed.instancia,
            condicion: parsed.condicion,
            nota: parsed.nota,
            ausente: parsed.ausente,
            fecha: /^\d{4}-\d{2}-\d{2}$/.test(fechaRaw) ? fechaRaw : null,
          });
        }
      }
    }
  }

  return {
    version: '1.0',
    source: `gemini-import-${mapping.source}`,
    estudiantes: Array.from(estMap.values()),
    inscripciones,
    calificaciones,
  };
}

export default function GeminiImportadorView({ planes, notify }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [aiStatus, setAiStatus] = useState<{ configured: boolean; model: string } | null>(null);
  const [inputMode, setInputMode] = useState<'file' | 'text'>('file');

  // Estado de archivo Excel/CSV
  const [fileName, setFileName] = useState<string | null>(null);
  const [workbookRef, setWorkbookRef] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [dataRows, setDataRows] = useState<Array<Array<string | number | null>>>([]);

  // Estado de texto libre
  const [rawText, setRawText] = useState('');

  // Opciones de ayuda
  const [planSugerido, setPlanSugerido] = useState('');
  const [cohorteSugerida, setCohorteSugerida] = useState(String(new Date().getFullYear()));
  const [instrucciones, setInstrucciones] = useState('');

  // Resultados
  const [analyzing, setAnalyzing] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [mappingResult, setMappingResult] = useState<ColumnMapping | null>(null);
  const [generatedPayload, setGeneratedPayload] = useState<GeneratedSeedPayload | null>(null);
  const [dryRun, setDryRun] = useState<DryRunSummary | null>(null);
  const [importing, setImporting] = useState(false);
  const [importPct, setImportPct] = useState(0);
  const [importDone, setImportDone] = useState<{
    estudiantesInsertados: number;
    inscripcionesInsertadas: number;
    calificacionesInsertadas: number;
  } | null>(null);

  useEffect(() => {
    apiFetch<{ configured: boolean; model: string }>('/api/asistente/status')
      .then(setAiStatus)
      .catch(() => setAiStatus({ configured: false, model: 'gemini-2.5-flash' }));
  }, []);

  const loadSheetFromWorkbook = useCallback((wb: XLSX.WorkBook, name: string) => {
    const ws = wb.Sheets[name];
    if (!ws) return;
    const matrix = XLSX.utils.sheet_to_json<Array<string | number | null>>(ws, {
      header: 1,
      defval: null,
      raw: false,
    });
    const nonEmpty = matrix.filter(
      (r) => Array.isArray(r) && r.some((c) => c !== null && String(c).trim() !== ''),
    );
    if (nonEmpty.length === 0) {
      setHeaders([]);
      setDataRows([]);
      return;
    }
    const hdr = nonEmpty[0].map((c, idx) => (c !== null && String(c).trim() ? String(c).trim() : `Col_${idx + 1}`));
    setHeaders(hdr);
    setDataRows(nonEmpty.slice(1));
  }, []);

  const handleFilePick = async (file: File) => {
    setDryRun(null);
    setGeneratedPayload(null);
    setMappingResult(null);
    setImportDone(null);
    setAiExplanation(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      setWorkbookRef(wb);
      setFileName(file.name);
      setSheetNames(wb.SheetNames);
      const first = wb.SheetNames[0] ?? '';
      setSelectedSheet(first);
      if (first) loadSheetFromWorkbook(wb, first);
      notify(`Planilla "${file.name}" leída (${wb.SheetNames.length} hoja/s).`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo leer la planilla', 'error');
    }
  };

  const runDryRun = async (payload: GeneratedSeedPayload) => {
    const res = await apiFetch<DryRunSummary>('/api/admin/seed-import', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'dry-run',
        source: payload.source,
        estudiantes: payload.estudiantes,
        inscripciones: payload.inscripciones,
        calificaciones: payload.calificaciones,
      }),
    });
    setDryRun(res);
  };

  const handleAnalyzeWithGemini = async () => {
    setAnalyzing(true);
    setDryRun(null);
    setImportDone(null);
    try {
      if (inputMode === 'file') {
        if (headers.length === 0) {
          notify('Subí primero una planilla .xlsx o .csv con encabezados.', 'error');
          return;
        }
        const res = await apiFetch<{ ok: boolean; mapping: ColumnMapping }>(
          '/api/asistente/parse-planilla',
          {
            method: 'POST',
            body: JSON.stringify({
              mode: 'map',
              sheetName: selectedSheet,
              planCodigoSugerido: planSugerido || undefined,
              cohorteSugerida: Number(cohorteSugerida) || new Date().getFullYear(),
              headers,
              sampleRows: dataRows.slice(0, 8),
              instruccionesExtra: instrucciones.trim() || undefined,
            }),
          },
        );
        setMappingResult(res.mapping);
        setAiExplanation(res.mapping.explicacion);
        const payload = applyMappingToRows(dataRows, res.mapping);
        setGeneratedPayload(payload);
        await runDryRun(payload);
        notify(
          `Análisis completo (${res.mapping.source === 'gemini' ? 'Gemini IA' : 'Heurístico'}): ${payload.estudiantes.length} estudiantes, ${payload.calificaciones.length} notas detectadas.`,
          'success',
        );
      } else {
        if (!rawText.trim()) {
          notify('Pegá una tabla o listado con datos para analizar.', 'error');
          return;
        }
        const res = await apiFetch<{
          ok: boolean;
          explicacion: string;
          payload: GeneratedSeedPayload;
        }>('/api/asistente/parse-planilla', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'extract',
            planCodigoSugerido: planSugerido || undefined,
            cohorteSugerida: Number(cohorteSugerida) || new Date().getFullYear(),
            rawText,
            instruccionesExtra: instrucciones.trim() || undefined,
          }),
        });
        setAiExplanation(res.explicacion);
        setGeneratedPayload(res.payload);
        await runDryRun(res.payload);
        notify(
          `Gemini extrajo ${res.payload.estudiantes.length} estudiantes y ${res.payload.calificaciones.length} calificaciones.`,
          'success',
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error analizando la planilla', 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!generatedPayload) return;
    setImporting(true);
    setImportPct(5);
    const ests = generatedPayload.estudiantes;
    const totalChunks = Math.max(1, Math.ceil(ests.length / CHUNK_EST));
    const agg = { estudiantesInsertados: 0, inscripcionesInsertadas: 0, calificacionesInsertadas: 0 };
    try {
      for (let i = 0; i < totalChunks; i++) {
        const chunkEsts = ests.slice(i * CHUNK_EST, (i + 1) * CHUNK_EST);
        const dnis = new Set(chunkEsts.map((e) => e.dni));
        const res = await apiFetch<{
          estudiantesInsertados?: number;
          inscripcionesInsertadas?: number;
          calificacionesInsertadas?: number;
        }>('/api/admin/seed-import', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'apply',
            source: generatedPayload.source,
            estudiantes: chunkEsts,
            inscripciones: generatedPayload.inscripciones.filter((x) => dnis.has(x.dni)),
            calificaciones: generatedPayload.calificaciones.filter((x) => dnis.has(x.dni)),
          }),
        });
        agg.estudiantesInsertados += res.estudiantesInsertados ?? 0;
        agg.inscripcionesInsertadas += res.inscripcionesInsertadas ?? 0;
        agg.calificacionesInsertadas += res.calificacionesInsertadas ?? 0;
        setImportPct(Math.round(((i + 1) / totalChunks) * 100));
      }
      setImportDone(agg);
      notify(
        `¡Importado! ${agg.estudiantesInsertados} estudiantes nuevos, ${agg.inscripcionesInsertadas} inscripciones, ${agg.calificacionesInsertadas} notas.`,
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error importando a la base de datos', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Banner superior */}
      <div className="rounded-2xl border border-white/10 bg-[#0F2744] p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-teal-100">
              <Sparkles className="h-3.5 w-3.5" /> Asistente Gemini · Carga Inteligente
            </span>
            <h2 className="mt-2 font-display text-xl font-bold sm:text-2xl">
              Importador de Planillas con Gemini (.xlsx / .csv / Texto)
            </h2>
            <p className="mt-1 text-xs text-teal-50/90">
              Subí cualquier planilla con estudiantes, materias y notas (o pegá una tabla). Gemini interpreta las columnas,
              valida contra el RAM en Dry-Run y carga los datos directo en la base.
            </p>
          </div>

          <div className="flex flex-col items-end gap-1.5">
            {aiStatus?.configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/25 px-3 py-1 text-xs font-bold text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" /> {aiStatus.model} conectado
              </span>
            ) : (
              <button
                type="button"
                onClick={() => navigateHash('/setup')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Configurar GEMINI_API_KEY (gratis)
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Selector de modo + opciones */}
      <div className="siga-card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${
                inputMode === 'file'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Archivo Excel / CSV
            </button>
            <button
              type="button"
              onClick={() => setInputMode('text')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${
                inputMode === 'text'
                  ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" /> Pegar Texto / Tabla Libre
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={planSugerido}
              onChange={(e) => setPlanSugerido(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
            >
              <option value="">Detectar carrera automáticamente</option>
              {planes.map((p) => (
                <option key={p.codigo} value={p.codigo}>
                  {p.nombreCorto} ({p.codigo})
                </option>
              ))}
            </select>
            <input
              type="number"
              value={cohorteSugerida}
              onChange={(e) => setCohorteSugerida(e.target.value)}
              placeholder="Cohorte"
              className="w-24 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        {inputMode === 'file' ? (
          <div className="space-y-3">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFilePick(f);
                e.target.value = '';
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)]/40 p-5">
              <div>
                <p className="font-display text-sm font-bold">
                  {fileName ? `${fileName} (${dataRows.length} filas)` : 'Elegí una planilla .xlsx, .xls o .csv'}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  Soporta planillas con columnas por materia (libro matriz) o listado fila por nota.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {sheetNames.length > 1 && workbookRef && (
                  <select
                    value={selectedSheet}
                    onChange={(e) => {
                      setSelectedSheet(e.target.value);
                      loadSheetFromWorkbook(workbookRef, e.target.value);
                    }}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs font-semibold"
                  >
                    {sheetNames.map((s) => (
                      <option key={s} value={s}>
                        Hoja: {s}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-xs font-bold hover:bg-[var(--bg-subtle)]"
                >
                  <Upload className="h-3.5 w-3.5" /> Seleccionar planilla
                </button>
              </div>
            </div>

            {headers.length > 0 && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
                <p className="mb-1.5 text-[11px] font-bold uppercase text-[var(--text-muted)]">
                  Columnas detectadas ({headers.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {headers.slice(0, 24).map((h, i) => (
                    <span
                      key={i}
                      className="rounded-lg bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px]"
                    >
                      {i}: {h}
                    </span>
                  ))}
                  {headers.length > 24 && (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      +{headers.length - 24} más
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <label className="mb-1 block text-xs font-semibold">
              Pegá una tabla de Excel / Google Sheets o listado libre con DNIs, nombres, materias y notas:
            </label>
            <textarea
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`Ej:\nDNI 40123456 - Pérez, Juan - Logística 2023 - Introducción a la Logística: 8 (Promocionada)\nDNI 41987654 - Gómez, Ana - Logística 2023 - Matemática Aplicada: 6 (Final Aprobado)`}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-xs"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={instrucciones}
            onChange={(e) => setInstrucciones(e.target.value)}
            placeholder="Instrucción opcional para Gemini (ej. 'Todas las notas son de Examen Final de 2026')"
            className="min-w-[260px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs"
          />
          <button
            type="button"
            disabled={analyzing || (inputMode === 'file' ? headers.length === 0 : !rawText.trim())}
            onClick={() => void handleAnalyzeWithGemini()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-45 dark:bg-[#0D9488]"
          >
            {analyzing ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {analyzing ? 'Analizando con Gemini...' : '1. Analizar y Previsualizar (Dry-Run)'}
          </button>
        </div>
      </div>

      {/* Resultado de Gemini + Dry-Run */}
      {aiExplanation && (
        <div className="siga-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold">
                Interpretación {mappingResult?.source === 'heuristic' ? 'Heurística Local' : 'de Gemini'} + Dry-Run
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">{aiExplanation}</p>
            </div>
            {dryRun && (
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0F766E] disabled:opacity-45"
              >
                <Database className="h-4 w-4" />
                {importing ? `Importando ${importPct}%...` : '2. Confirmar e Importar a Base de Datos'}
              </button>
            )}
          </div>

          {dryRun && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {[
                  { label: 'Estudiantes nuevos', v: dryRun.resumen.estudiantesNuevos },
                  { label: 'Ya existentes', v: dryRun.resumen.estudiantesExistentes },
                  { label: 'Inscripciones nuevas', v: dryRun.resumen.inscripcionesNuevas },
                  { label: 'Notas válidas', v: dryRun.resumen.calificacionesValidas },
                  { label: 'Notas omitidas', v: dryRun.resumen.calificacionesOmitidas },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)]/50 p-3">
                    <p className="font-display text-xl font-bold">{m.v}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{m.label}</p>
                  </div>
                ))}
              </div>

              {dryRun.advertenciasTotal > 0 && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
                  <p className="inline-flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" /> {dryRun.advertenciasTotal} advertencia(s)
                  </p>
                  <ul className="mt-1 max-h-32 space-y-0.5 overflow-y-auto font-mono text-[11px]">
                    {dryRun.advertencias.slice(0, 10).map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {importDone && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              ✓ Importación completada: {importDone.estudiantesInsertados} estudiantes nuevos ·{' '}
              {importDone.inscripcionesInsertadas} inscripciones · {importDone.calificacionesInsertadas} calificaciones cargadas.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

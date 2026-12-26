/**
 * Rutas del Asistente Gemini para SIGA 820 (100% Web Standards — cero node:*).
 *
 * Permite:
 * 1. Guardar / verificar la clave GEMINI_API_KEY (Free Tier de Google AI Studio o Pay-as-you-go).
 * 2. Analizar cualquier planilla (.xlsx, .csv, .tsv o texto pegado) con estudiantes,
 *    materias y notas usando Gemini 2.5 Flash, generando un mapeo de columnas o
 *    extracción directa en formato SeedPayload para pasar por Dry-Run y luego importar
 *    idempotentemente en /api/admin/seed-import.
 * 3. Fallback heurístico local automático si aún no se cargó GEMINI_API_KEY.
 */

import type { Hono } from 'hono';
import { z } from 'zod';
import { requireAnyPermission, requireAuth, requireRoles } from './auth';
import type { AppVars, Env } from './env';

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

const parsePlanillaSchema = z.object({
  mode: z.enum(['map', 'extract']).default('map'),
  sheetName: z.string().max(120).optional(),
  planCodigoSugerido: z.string().max(80).optional(),
  cohorteSugerida: z.coerce.number().int().min(2000).max(2100).optional(),
  headers: z.array(z.string().max(160)).max(80).optional(),
  sampleRows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).max(20).optional(),
  rawText: z.string().max(60000).optional(),
  instruccionesExtra: z.string().max(1000).optional(),
});

const saveGeminiKeySchema = z.object({
  apiKey: z.string().trim().min(10).max(200),
});

export interface ColumnMappingResult {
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
  // Formato 1: una fila = una calificación (planilla larga)
  materiaCol: number | null;
  notaCol: number | null;
  condicionCol: number | null;
  instanciaCol: number | null;
  fechaCol: number | null;
  // Formato 2: una fila = un estudiante con múltiples columnas de materias (matriz)
  materiaColumns: Array<{
    colIndex: number;
    header: string;
    materiaNumero: number;
    materiaNombre: string;
    instancia: 'CURSADA' | 'FINAL';
  }>;
}

function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function buildHeuristicMapping(
  headers: string[],
  planesCatalog: Array<{
    codigo: string;
    nombreCorto: string;
    materias: Array<{ numero: number; nombre: string }>;
  }>,
  sheetName?: string,
  planCodigoSugerido?: string,
  cohorteSugerida?: number,
): ColumnMappingResult {
  const normHeaders = headers.map(normalizeText);
  const findCol = (patterns: RegExp[]): number | null => {
    for (const rx of patterns) {
      const idx = normHeaders.findIndex((h) => rx.test(h));
      if (idx >= 0) return idx;
    }
    return null;
  };

  let planCodigo = planCodigoSugerido || null;
  if (!planCodigo && sheetName) {
    const ns = normalizeText(sheetName);
    const match = planesCatalog.find(
      (p) =>
        ns.includes(normalizeText(p.codigo)) ||
        ns.includes(normalizeText(p.nombreCorto)),
    );
    if (match) planCodigo = match.codigo;
  }
  if (!planCodigo && planesCatalog.length > 0) {
    planCodigo = planesCatalog[0].codigo;
  }

  const dniCol = findCol([/\bdni\b/, /\bdocumento\b/, /\bdoc\b/, /\bcuil\b/]);
  const apellidoCol = findCol([/^apellido$/, /apellido/]);
  const nombreCol = findCol([/^nombre$/, /nombres?/]);
  const nombreCompletoCol =
    apellidoCol === null || nombreCol === null
      ? findCol([/apellido.*nombre/, /nombre.*apellido/, /estudiante/, /alumno/])
      : null;
  const cohorteCol = findCol([/cohorte/, /anio.*ing/, /ingreso/]);
  const planCol = findCol([/^plan$/, /carrera/, /plan.*codigo/]);
  const materiaCol = findCol([/^materia$/, /unidad.*curricular/, /^uc$/, /asignatura/]);
  const notaCol = findCol([/^nota$/, /calificacion/, /puntaje/]);
  const condicionCol = findCol([/condicion/, /estado.*mat/, /situacion/]);
  const instanciaCol = findCol([/instancia/, /examen/, /tipo.*eval/]);
  const fechaCol = findCol([/^fecha$/, /fecha.*exam/, /fecha.*nota/]);

  // Intentar mapear columnas que coincidan con materias del plan seleccionado
  const materiaColumns: ColumnMappingResult['materiaColumns'] = [];
  const targetPlan = planesCatalog.find((p) => p.codigo === planCodigo);
  if (targetPlan && notaCol === null) {
    headers.forEach((h, colIndex) => {
      if (
        colIndex === dniCol ||
        colIndex === apellidoCol ||
        colIndex === nombreCol ||
        colIndex === nombreCompletoCol ||
        colIndex === cohorteCol ||
        colIndex === planCol
      ) {
        return;
      }
      const nh = normalizeText(h);
      if (nh.length < 3) return;
      const matMatch = targetPlan.materias.find((m) => {
        const nm = normalizeText(m.nombre);
        return nm === nh || (nh.length >= 6 && nm.includes(nh)) || (nm.length >= 6 && nh.includes(nm));
      });
      if (matMatch) {
        materiaColumns.push({
          colIndex,
          header: h,
          materiaNumero: matMatch.numero,
          materiaNombre: matMatch.nombre,
          instancia: nh.includes('final') ? 'FINAL' : 'CURSADA',
        });
      }
    });
  }

  return {
    source: 'heuristic',
    explicacion:
      'Mapeo heurístico local aplicado (sin GEMINI_API_KEY). Configurá una clave gratuita de Google AI Studio en Setup para detección avanzada con IA.',
    planCodigo,
    cohorteDefault: cohorteSugerida ?? new Date().getUTCFullYear(),
    dniCol,
    apellidoCol,
    nombreCol,
    nombreCompletoCol,
    cohorteCol,
    planCol,
    materiaCol,
    notaCol,
    condicionCol,
    instanciaCol,
    fechaCol,
    materiaColumns,
  };
}

async function callGeminiJson(
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
): Promise<unknown> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  const json = (await res.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    error?: { message?: string; status?: string };
  } | null;

  if (!res.ok) {
    const msg = json?.error?.message || `Error HTTP ${res.status} al consultar Gemini API.`;
    throw new Error(msg);
  }

  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  if (!rawText.trim()) {
    throw new Error('Gemini devolvió una respuesta vacía.');
  }

  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

export function registerAsistenteRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  app.get('/api/asistente/status', requireAuth(), (c) => {
    const configured = Boolean(c.env.GEMINI_API_KEY?.trim());
    return c.json({
      configured,
      model: c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
      canConfigureInUi: Boolean(c.env.SYSTEM_OPS?.saveGeminiApiKey),
    });
  });

  app.post('/api/admin/setup/gemini-key', requireRoles(['ADMIN']), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = saveGeminiKeySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'API Key de Gemini inválida (mínimo 10 caracteres).' }, 400);
    }
    if (!c.env.SYSTEM_OPS?.saveGeminiApiKey) {
      return c.json(
        {
          error:
            'En Cloudflare Workers configurá la clave con: .venv/bin/npx wrangler secret put GEMINI_API_KEY',
        },
        400,
      );
    }
    await c.env.SYSTEM_OPS.saveGeminiApiKey(parsed.data.apiKey);
    return c.json({ ok: true, configured: true });
  });

  app.post(
    '/api/asistente/parse-planilla',
    requireAnyPermission(['sistema:seed_y_backup', 'estudiantes:gestionar', 'calificaciones:cargar']),
    async (c) => {
      const body = await c.req.json().catch(() => null);
      const parsed = parsePlanillaSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: 'Datos inválidos para analizar la planilla.', detalles: parsed.error.flatten() },
          400,
        );
      }

      const d = parsed.data;

      // Cargar catálogo oficial de planes DCI y materias desde D1
      const [planesRes, matsRes] = await Promise.all([
        c.env.DB.prepare(
          `SELECT id, codigo, nombre_corto, vigente FROM planes_estudio ORDER BY vigente DESC, nombre_corto ASC`,
        ).all<{ id: number; codigo: string; nombre_corto: string; vigente: number }>(),
        c.env.DB.prepare(
          `SELECT plan_id, numero, anio, nombre FROM materias ORDER BY plan_id ASC, numero ASC`,
        ).all<{ plan_id: number; numero: number; anio: number; nombre: string }>(),
      ]);

      const matsByPlan = new Map<number, Array<{ numero: number; anio: number; nombre: string }>>();
      for (const m of matsRes.results ?? []) {
        const arr = matsByPlan.get(m.plan_id) ?? [];
        arr.push({ numero: m.numero, anio: m.anio, nombre: m.nombre });
        matsByPlan.set(m.plan_id, arr);
      }

      const planesCatalog = (planesRes.results ?? []).map((p) => ({
        codigo: p.codigo,
        nombreCorto: p.nombre_corto,
        vigente: p.vigente === 1,
        materias: matsByPlan.get(p.id) ?? [],
      }));

      const apiKey = c.env.GEMINI_API_KEY?.trim();
      const model = c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

      if (d.mode === 'map') {
        const headers = d.headers ?? [];
        if (headers.length === 0) {
          return c.json({ error: 'Faltan los encabezados de la planilla.' }, 400);
        }

        if (!apiKey) {
          const fallback = buildHeuristicMapping(
            headers,
            planesCatalog,
            d.sheetName,
            d.planCodigoSugerido,
            d.cohorteSugerida,
          );
          return c.json({ ok: true, mode: 'map', mapping: fallback });
        }

        const systemPrompt = `Sos el asistente de importación académica de SIGA 820 (ISET N° 820, Chubut, Argentina).
Tu tarea es analizar los encabezados y filas de muestra de una planilla (Excel/CSV) y devolver ÚNICAMENTE un JSON válido que mapee las columnas a los planes DCI y unidades curriculares oficiales.

Reglas:
- Usá índices 0-based para todas las columnas (o null si no existe).
- Si la planilla tiene una columna por cada materia (formato matriz/libro matriz), llená "materiaColumns" asociando cada columna al "materiaNumero" exacto del catálogo oficial.
- Si la planilla tiene formato largo (una fila = una nota), llená "materiaCol", "notaCol", "condicionCol", "instanciaCol", "fechaCol".
- Elegí el "planCodigo" exacto del catálogo oficial que mejor corresponda.
- Respondé estrictamente con este esquema JSON:
{
  "explicacion": "string breve explicando qué detectaste",
  "planCodigo": "string | null",
  "cohorteDefault": number,
  "dniCol": number | null,
  "apellidoCol": number | null,
  "nombreCol": number | null,
  "nombreCompletoCol": number | null,
  "cohorteCol": number | null,
  "planCol": number | null,
  "materiaCol": number | null,
  "notaCol": number | null,
  "condicionCol": number | null,
  "instanciaCol": number | null,
  "fechaCol": number | null,
  "materiaColumns": [
    { "colIndex": number, "header": "string", "materiaNumero": number, "materiaNombre": "string", "instancia": "CURSADA" | "FINAL" }
  ]
}`;

        const userPrompt = JSON.stringify({
          sheetName: d.sheetName ?? null,
          planCodigoSugerido: d.planCodigoSugerido ?? null,
          cohorteSugerida: d.cohorteSugerida ?? new Date().getUTCFullYear(),
          instruccionesExtra: d.instruccionesExtra ?? null,
          headers: headers.map((h, i) => ({ colIndex: i, header: h })),
          sampleRows: (d.sampleRows ?? []).slice(0, 8),
          catalogoPlanesOficiales: planesCatalog,
        });

        try {
          const aiRaw = (await callGeminiJson(apiKey, model, systemPrompt, userPrompt)) as Partial<ColumnMappingResult>;
          const mapping: ColumnMappingResult = {
            source: 'gemini',
            explicacion: String(aiRaw.explicacion || 'Mapeo generado por Gemini.'),
            planCodigo: aiRaw.planCodigo ?? d.planCodigoSugerido ?? planesCatalog[0]?.codigo ?? null,
            cohorteDefault: Number(aiRaw.cohorteDefault || d.cohorteSugerida || new Date().getUTCFullYear()),
            dniCol: typeof aiRaw.dniCol === 'number' ? aiRaw.dniCol : null,
            apellidoCol: typeof aiRaw.apellidoCol === 'number' ? aiRaw.apellidoCol : null,
            nombreCol: typeof aiRaw.nombreCol === 'number' ? aiRaw.nombreCol : null,
            nombreCompletoCol: typeof aiRaw.nombreCompletoCol === 'number' ? aiRaw.nombreCompletoCol : null,
            cohorteCol: typeof aiRaw.cohorteCol === 'number' ? aiRaw.cohorteCol : null,
            planCol: typeof aiRaw.planCol === 'number' ? aiRaw.planCol : null,
            materiaCol: typeof aiRaw.materiaCol === 'number' ? aiRaw.materiaCol : null,
            notaCol: typeof aiRaw.notaCol === 'number' ? aiRaw.notaCol : null,
            condicionCol: typeof aiRaw.condicionCol === 'number' ? aiRaw.condicionCol : null,
            instanciaCol: typeof aiRaw.instanciaCol === 'number' ? aiRaw.instanciaCol : null,
            fechaCol: typeof aiRaw.fechaCol === 'number' ? aiRaw.fechaCol : null,
            materiaColumns: Array.isArray(aiRaw.materiaColumns) ? aiRaw.materiaColumns : [],
          };
          return c.json({ ok: true, mode: 'map', mapping });
        } catch (err) {
          return c.json(
            {
              error: `Error consultando Gemini: ${err instanceof Error ? err.message : 'desconocido'}`,
            },
            502,
          );
        }
      }

      // mode === 'extract': extracción directa con Gemini desde texto o tabla desordenada
      if (!apiKey) {
        return c.json(
          {
            error:
              'Para extracción directa de texto libre necesitás configurar GEMINI_API_KEY en Setup (gratis en Google AI Studio).',
          },
          400,
        );
      }
      const rawText = (d.rawText ?? '').trim();
      if (!rawText) {
        return c.json({ error: 'Pegá o subí contenido para extraer.' }, 400);
      }

      const systemPrompt = `Sos el asistente de carga académica de SIGA 820 (ISET N° 820, Chubut, Argentina).
Extraé del texto/tabla los estudiantes, inscripciones a carrera y calificaciones, normalizados según el RAM de Chubut y el catálogo oficial de planes DCI.

Reglas RAM Chubut:
- "instancia": "CURSADA" | "FINAL" | "EQUIVALENCIA" | "COLOQUIO"
- "condicion": "Promocionada" (nota 7..10), "Regular" (nota 4..10 o sin nota), "Aprobada" (FINAL nota 4..10), "Desaprobada" (nota 1..3), "Libre", "Equivalencia", "Cursando"
- "dni": solo dígitos (sin puntos ni espacios).
- "planCodigo": usá exactamente el código oficial del catálogo.
- "materiaNumero": usá el número oficial de la unidad curricular en ese plan.
- "fecha": formato YYYY-MM-DD si aparece, o null.

Devolvé ÚNICAMENTE este JSON:
{
  "explicacion": "resumen breve de lo extraído",
  "estudiantes": [{ "dni": "string", "apellido": "string", "nombre": "string" }],
  "inscripciones": [{ "dni": "string", "planCodigo": "string", "cohorte": number, "estado": "REGULAR" }],
  "calificaciones": [{ "dni": "string", "planCodigo": "string", "materiaNumero": number, "instancia": "CURSADA"|"FINAL", "condicion": "string", "nota": number|null, "ausente": boolean, "fecha": "YYYY-MM-DD"|null }]
}`;

      const userPrompt = JSON.stringify({
        planCodigoSugerido: d.planCodigoSugerido ?? null,
        cohorteSugerida: d.cohorteSugerida ?? new Date().getUTCFullYear(),
        instruccionesExtra: d.instruccionesExtra ?? null,
        contenido: rawText,
        catalogoPlanesOficiales: planesCatalog,
      });

      try {
        const extracted = (await callGeminiJson(apiKey, model, systemPrompt, userPrompt)) as {
          explicacion?: string;
          estudiantes?: unknown[];
          inscripciones?: unknown[];
          calificaciones?: unknown[];
        };
        return c.json({
          ok: true,
          mode: 'extract',
          explicacion: extracted.explicacion || 'Datos extraídos por Gemini.',
          payload: {
            version: '1.0',
            source: 'gemini-extract',
            estudiantes: Array.isArray(extracted.estudiantes) ? extracted.estudiantes : [],
            inscripciones: Array.isArray(extracted.inscripciones) ? extracted.inscripciones : [],
            calificaciones: Array.isArray(extracted.calificaciones) ? extracted.calificaciones : [],
          },
        });
      } catch (err) {
        return c.json(
          {
            error: `Error en extracción con Gemini: ${err instanceof Error ? err.message : 'desconocido'}`,
          },
          502,
        );
      }
    },
  );
}

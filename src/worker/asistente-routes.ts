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
import {
  getEffectivePermissionsForUser,
  requireAnyPermission,
  requirePermission,
  requireRoles,
} from './auth';
import type { AppVars, Env } from './env';
import {
  executeMcpToolForUser,
  listAllowedMcpToolsForUser,
  searchMcpToolsForUser,
} from './mcp-routes';

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export const AVAILABLE_GEMINI_MODELS = [
  {
    id: 'gemini-2.5-flash',
    nombre: 'Gemini 2.5 Flash',
    descripcion: 'Mejor equilibrio velocidad, razonamiento y uso de herramientas MCP (Recomendado).',
  },
  {
    id: 'gemini-2.5-flash-lite',
    nombre: 'Gemini 2.5 Flash-Lite',
    descripcion: 'Ultra rápido y económico; ideal para consultas frecuentes y mayor cupo diario.',
  },
  {
    id: 'gemini-2.5-pro',
    nombre: 'Gemini 2.5 Pro',
    descripcion: 'Máxima capacidad de razonamiento para consultas complejas y análisis normativos.',
  },
] as const;

const chatRequestSchema = z.object({
  conversacionId: z.coerce.number().int().positive().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        text: z.string().trim().min(1).max(8000),
      }),
    )
    .min(1)
    .max(24),
  model: z.string().trim().max(80).optional(),
  currentRoute: z.string().trim().max(120).optional(),
});

async function ensureAsistenteTables(db: Env['DB']): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS asistente_conversaciones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        titulo TEXT NOT NULL,
        modelo TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_asist_conv_user ON asistente_conversaciones(usuario_id, updated_at DESC)`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS asistente_mensajes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversacion_id INTEGER NOT NULL REFERENCES asistente_conversaciones(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'model')),
        text TEXT NOT NULL,
        trace_json TEXT,
        model TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_asist_msg_conv ON asistente_mensajes(conversacion_id, id ASC)`,
    )
    .run();
}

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
  app.get(
    '/api/asistente/status',
    requireAnyPermission(['asistente:usar', 'sistema:seed_y_backup']),
    async (c) => {
      const user = c.get('user')!;
      const configured = Boolean(c.env.GEMINI_API_KEY?.trim());
      const eff = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
      const allowedTools = listAllowedMcpToolsForUser(eff.roles, eff.permisos);
      return c.json({
        configured,
        model: c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
        availableModels: AVAILABLE_GEMINI_MODELS,
        canConfigureInUi: Boolean(c.env.SYSTEM_OPS?.saveGeminiApiKey),
        userRoles: eff.roles,
        allowedActionsCount: allowedTools.length,
        canUseChat: eff.permisos.has('asistente:usar'),
      });
    },
  );

  // GET /api/asistente/conversaciones — Lista el historial del usuario autenticado
  app.get('/api/asistente/conversaciones', requirePermission('asistente:usar'), async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const user = c.get('user')!;
    const rows = await c.env.DB.prepare(
      `SELECT c.id, c.titulo, c.modelo, c.created_at, c.updated_at,
              COUNT(m.id) AS mensajes_count
       FROM asistente_conversaciones c
       LEFT JOIN asistente_mensajes m ON m.conversacion_id = c.id
       WHERE c.usuario_id = ?
       GROUP BY c.id
       ORDER BY c.updated_at DESC, c.id DESC
       LIMIT 50`,
    )
      .bind(user.userId)
      .all<{
        id: number;
        titulo: string;
        modelo: string;
        created_at: string;
        updated_at: string;
        mensajes_count: number;
      }>();

    return c.json({
      conversaciones: (rows.results ?? []).map((r) => ({
        id: r.id,
        titulo: r.titulo,
        modelo: r.modelo,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        mensajesCount: Number(r.mensajes_count ?? 0),
      })),
    });
  });

  // GET /api/asistente/conversaciones/:id — Carga una conversación completa del usuario
  app.get('/api/asistente/conversaciones/:id', requirePermission('asistente:usar'), async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const user = c.get('user')!;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID de conversación inválido.' }, 400);
    }

    const conv = await c.env.DB.prepare(
      `SELECT id, titulo, modelo, created_at, updated_at
       FROM asistente_conversaciones
       WHERE id = ? AND usuario_id = ?`,
    )
      .bind(id, user.userId)
      .first<{
        id: number;
        titulo: string;
        modelo: string;
        created_at: string;
        updated_at: string;
      }>();
    if (!conv) {
      return c.json({ error: 'Conversación no encontrada.' }, 404);
    }

    const msgs = await c.env.DB.prepare(
      `SELECT id, role, text, trace_json, model, created_at
       FROM asistente_mensajes
       WHERE conversacion_id = ?
       ORDER BY id ASC`,
    )
      .bind(id)
      .all<{
        id: number;
        role: 'user' | 'model';
        text: string;
        trace_json: string | null;
        model: string | null;
        created_at: string;
      }>();

    return c.json({
      conversacion: {
        id: conv.id,
        titulo: conv.titulo,
        modelo: conv.modelo,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
      },
      mensajes: (msgs.results ?? []).map((m) => {
        let trace: Array<{ tool: string; summary: string; ok: boolean }> = [];
        if (m.trace_json) {
          try {
            trace = JSON.parse(m.trace_json);
          } catch {
            trace = [];
          }
        }
        return {
          id: m.id,
          role: m.role,
          text: m.text,
          trace,
          modelUsed: m.model ?? undefined,
          createdAt: m.created_at,
        };
      }),
    });
  });

  // DELETE /api/asistente/conversaciones/:id — Borra una conversación del usuario
  app.delete('/api/asistente/conversaciones/:id', requirePermission('asistente:usar'), async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const user = c.get('user')!;
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID de conversación inválido.' }, 400);
    }
    const existing = await c.env.DB.prepare(
      `SELECT id FROM asistente_conversaciones WHERE id = ? AND usuario_id = ?`,
    )
      .bind(id, user.userId)
      .first<{ id: number }>();
    if (!existing) {
      return c.json({ error: 'Conversación no encontrada.' }, 404);
    }
    await c.env.DB.prepare(`DELETE FROM asistente_mensajes WHERE conversacion_id = ?`)
      .bind(id)
      .run();
    await c.env.DB.prepare(`DELETE FROM asistente_conversaciones WHERE id = ? AND usuario_id = ?`)
      .bind(id, user.userId)
      .run();
    return c.json({ ok: true, id });
  });

  // POST /api/asistente/chat — Asistente conversacional con Tool Search sobre MCP
  // con los permisos EXACTOS del usuario autenticado (sin inflar el prompt con 38 tools).
  app.post('/api/asistente/chat', requirePermission('asistente:usar'), async (c) => {
    const apiKey = c.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return c.json(
        {
          error:
            'El asistente Gemini todavía no tiene una GEMINI_API_KEY configurada. Un Administrador puede cargarla gratis desde Setup (#/setup).',
        },
        400,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Mensaje de chat inválido.' }, 400);
    }

    await ensureAsistenteTables(c.env.DB);
    const user = c.get('user')!;
    const eff = await getEffectivePermissionsForUser(c.env.DB, user.userId, user.rol);
    const allowedCount = listAllowedMcpToolsForUser(eff.roles, eff.permisos).length;
    const isReadOnly = eff.roles.length === 1 && eff.roles[0] === 'AUDITORIA';

    const requestedModel = parsed.data.model?.trim();
    const allowedModelIds = new Set<string>(AVAILABLE_GEMINI_MODELS.map((m) => m.id));
    const model =
      requestedModel && allowedModelIds.has(requestedModel)
        ? requestedModel
        : c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

    // Resolver o crear conversación persistente para el usuario
    const lastUserMsg =
      [...parsed.data.messages].reverse().find((m) => m.role === 'user')?.text ??
      parsed.data.messages[parsed.data.messages.length - 1].text;
    let conversacionId: number | null = null;
    if (parsed.data.conversacionId) {
      const own = await c.env.DB.prepare(
        `SELECT id FROM asistente_conversaciones WHERE id = ? AND usuario_id = ?`,
      )
        .bind(parsed.data.conversacionId, user.userId)
        .first<{ id: number }>();
      if (own) conversacionId = own.id;
    }
    if (!conversacionId) {
      const titulo =
        lastUserMsg.replace(/\s+/g, ' ').trim().slice(0, 70) || 'Nueva conversación';
      const ins = await c.env.DB.prepare(
        `INSERT INTO asistente_conversaciones (usuario_id, titulo, modelo)
         VALUES (?, ?, ?)`,
      )
        .bind(user.userId, titulo, model)
        .run();
      conversacionId = Number(ins.meta?.last_row_id ?? 0) || null;
    }
    if (conversacionId) {
      await c.env.DB.prepare(
        `INSERT INTO asistente_mensajes (conversacion_id, role, text) VALUES (?, 'user', ?)`,
      )
        .bind(conversacionId, lastUserMsg)
        .run();
    }

    const systemPrompt = `Sos el Asistente Institucional oficial de SIGA 820 (ISET N° 820, Trelew, Chubut, Argentina).
Usuario actual: ${user.nombre} (${user.email}) · Roles: ${eff.roles.join(', ')}${isReadOnly ? ' (SOLO LECTURA)' : ''}.
Pantalla actual del usuario: ${parsed.data.currentRoute || 'desconocida'}.
Acciones MCP habilitadas para este usuario: ${allowedCount}.

Cómo operar con el MCP de SIGA 820:
- NO tenés todas las herramientas cargadas de antemano. Cuando necesites consultar datos reales o ejecutar una acción en SIGA 820, llamá PRIMERO a "buscar_acciones_mcp" con palabras clave (ej. "aulas", "mesas", "estudiantes", "trayectoria", "planes", "organigrama", "catedras", "usuarios").
- "buscar_acciones_mcp" SOLO te devolverá acciones para las que este usuario tiene permiso real.
- Luego llamá a "ejecutar_accion_mcp" con el nombre exacto de la herramienta encontrada y sus argumentos.
- Antes de ejecutar acciones destructivas (eliminar/revocar), pedí confirmación breve al usuario salvo que ya lo haya pedido explícitamente.
- Si una acción no aparece en "buscar_acciones_mcp", explicale amablemente que su rol/permisos actuales no incluyen esa operación.
- Respondé siempre en español rioplatense claro, conciso y práctico.`;

    const metaTools = [
      {
        functionDeclarations: [
          {
            name: 'buscar_acciones_mcp',
            description:
              'Busca acciones/herramientas disponibles en el servidor MCP de SIGA 820 filtradas por los permisos exactos del usuario actual. Usala antes de ejecutar cualquier operación.',
            parameters: {
              type: 'OBJECT',
              properties: {
                consulta: {
                  type: 'STRING',
                  description:
                    'Palabras clave de lo que buscás hacer (ej. "aulas", "planes", "estudiantes", "mesas", "trayectoria", "organigrama", "catedras", "calificaciones"). Dejá vacío para listar las principales.',
                },
              },
            },
          },
          {
            name: 'ejecutar_accion_mcp',
            description:
              'Ejecuta una acción del servidor MCP previamente encontrada con buscar_acciones_mcp, usando exactamente los permisos del usuario actual.',
            parameters: {
              type: 'OBJECT',
              properties: {
                herramienta: {
                  type: 'STRING',
                  description: 'Nombre exacto de la herramienta MCP (ej. "siga_list_aulas")',
                },
                argumentosJson: {
                  type: 'STRING',
                  description: 'Objeto JSON serializado con los argumentos requeridos por la herramienta (ej. "{}" o "{\\"codigo\\":\\"Logística2023\\"}")',
                },
              },
              required: ['herramienta'],
            },
          },
        ],
      },
    ];

    type GeminiPart =
      | { text: string }
      | { functionCall: { name: string; args?: Record<string, unknown> } }
      | { functionResponse: { name: string; response: Record<string, unknown> } };
    type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] };

    const contents: GeminiContent[] = parsed.data.messages.map((m) => ({
      role: m.role,
      parts: [{ text: m.text }],
    }));

    const trace: Array<{ tool: string; summary: string; ok: boolean }> = [];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      for (let round = 0; round < 6; round++) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            tools: metaTools,
            generationConfig: { temperature: 0.25 },
          }),
        });

        const json = (await res.json().catch(() => null)) as {
          candidates?: Array<{ content?: { role?: string; parts?: GeminiPart[] } }>;
          error?: { message?: string };
        } | null;

        if (!res.ok) {
          return c.json(
            { error: json?.error?.message || `Error HTTP ${res.status} al consultar Gemini.` },
            502,
          );
        }

        const modelParts = json?.candidates?.[0]?.content?.parts ?? [];
        const functionCalls = modelParts.filter(
          (p): p is { functionCall: { name: string; args?: Record<string, unknown> } } =>
            'functionCall' in p && Boolean(p.functionCall),
        );

        if (functionCalls.length === 0) {
          const replyText =
            modelParts
              .filter((p): p is { text: string } => 'text' in p && typeof p.text === 'string')
              .map((p) => p.text)
              .join('\n')
              .trim() || 'Listo.';
          if (conversacionId) {
            await c.env.DB.prepare(
              `INSERT INTO asistente_mensajes (conversacion_id, role, text, trace_json, model)
               VALUES (?, 'model', ?, ?, ?)`,
            )
              .bind(conversacionId, replyText, trace.length > 0 ? JSON.stringify(trace) : null, model)
              .run();
            await c.env.DB.prepare(
              `UPDATE asistente_conversaciones
               SET modelo = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
               WHERE id = ?`,
            )
              .bind(model, conversacionId)
              .run();
          }
          return c.json({
            ok: true,
            conversacionId,
            model,
            reply: replyText,
            trace,
          });
        }

        // Registrar la respuesta del modelo con sus functionCalls
        contents.push({ role: 'model', parts: modelParts });

        // Ejecutar cada meta-herramienta bajo los permisos estrictos del usuario
        const responseParts: GeminiPart[] = [];
        for (const fc of functionCalls) {
          const fnName = fc.functionCall.name;
          const fnArgs = fc.functionCall.args ?? {};

          if (fnName === 'buscar_acciones_mcp') {
            const q = String(fnArgs.consulta ?? '');
            const found = searchMcpToolsForUser(eff.roles, eff.permisos, q);
            trace.push({
              tool: 'buscar_acciones_mcp',
              summary: `"${q || '*'}" → ${found.length} acción(es)`,
              ok: true,
            });
            responseParts.push({
              functionResponse: {
                name: fnName,
                response: { accionesDisponibles: found },
              },
            });
          } else if (fnName === 'ejecutar_accion_mcp') {
            const targetTool = String(fnArgs.herramienta ?? '').trim();
            let parsedArgs: Record<string, unknown> = {};
            if (typeof fnArgs.argumentosJson === 'string' && fnArgs.argumentosJson.trim()) {
              try {
                parsedArgs = JSON.parse(fnArgs.argumentosJson) as Record<string, unknown>;
              } catch {
                parsedArgs = {};
              }
            }
            const execRes = await executeMcpToolForUser(
              c,
              user,
              eff.roles,
              eff.permisos,
              targetTool,
              parsedArgs,
            );
            trace.push({
              tool: targetTool,
              summary: execRes.ok ? 'Ejecutada' : execRes.error,
              ok: execRes.ok,
            });
            responseParts.push({
              functionResponse: {
                name: fnName,
                response: execRes.ok ? { resultado: execRes.data } : { error: execRes.error },
              },
            });
          } else {
            responseParts.push({
              functionResponse: {
                name: fnName,
                response: { error: `Función no soportada: ${fnName}` },
              },
            });
          }
        }

        contents.push({ role: 'user', parts: responseParts });
      }

      const limitReply =
        'Se alcanzó el límite de pasos del asistente. Probá con una consulta más específica.';
      if (conversacionId) {
        await c.env.DB.prepare(
          `INSERT INTO asistente_mensajes (conversacion_id, role, text, trace_json, model)
           VALUES (?, 'model', ?, ?, ?)`,
        )
          .bind(conversacionId, limitReply, trace.length > 0 ? JSON.stringify(trace) : null, model)
          .run();
        await c.env.DB.prepare(
          `UPDATE asistente_conversaciones
           SET modelo = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
           WHERE id = ?`,
        )
          .bind(model, conversacionId)
          .run();
      }
      return c.json({
        ok: true,
        conversacionId,
        model,
        reply: limitReply,
        trace,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Error ejecutando el asistente Gemini.' },
        502,
      );
    }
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

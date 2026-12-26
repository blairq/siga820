/**
 * Servidor MCP (Model Context Protocol — Streamable HTTP JSON-RPC 2.0) y gestión
 * de tokens MCP efímeros (vencimiento por defecto: 12 horas) para conectar
 * Antigravity u otros clientes MCP de forma segura y auditada.
 *
 * 100% Web Standards puro (cero node:*).
 */

import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { requireRoles } from './auth';
import type { AppVars, Env } from './env';
import { triggerAutoSyncForAllConnected } from './gcal-sync';

type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

const textEncoder = new TextEncoder();

export const MCP_DEFAULT_TTL_HOURS = 12;
export const MCP_MAX_TTL_HOURS = 24;

export const MCP_AVAILABLE_SCOPES = [
  'read:catalog',
  'write:planes',
  'write:catedras',
  'write:calendario',
  'write:documentos',
  'read:auditoria',
  'admin:setup',
] as const;

type McpScope = (typeof MCP_AVAILABLE_SCOPES)[number];

interface DbMcpTokenRow {
  id: number;
  nombre: string;
  token_prefix: string;
  token_hash: string;
  rol: 'ADMIN' | 'SECRETARIA' | 'AUDITORIA';
  scopes_json: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  creado_por: number | null;
  created_at: string;
}

async function ensureMcpTokensTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS mcp_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        rol TEXT NOT NULL CHECK (rol IN ('SECRETARIA', 'ADMIN', 'AUDITORIA')),
        scopes_json TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        last_used_at TEXT,
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateRawMcpToken(): { raw: string; prefix: string } {
  const bytes = new Uint8Array(28);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const raw = `siga820_mcp_${b64}`;
  return { raw, prefix: `${raw.slice(0, 18)}…` };
}

async function writeMcpAudit(
  db: D1Database,
  params: {
    usuarioId: number | null;
    tokenName: string;
    accion: string;
    entidad: string;
    entidadId?: string | number | null;
    detalle?: Record<string, unknown>;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle_json, ip_o_origen)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      params.usuarioId,
      params.accion,
      params.entidad,
      params.entidadId !== undefined && params.entidadId !== null ? String(params.entidadId) : null,
      params.detalle ? JSON.stringify(params.detalle) : null,
      `mcp:${params.tokenName}`,
    )
    .run();
}

const createMcpTokenSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  rol: z.enum(['ADMIN', 'SECRETARIA', 'AUDITORIA']).default('SECRETARIA'),
  expiresInHours: z.coerce
    .number()
    .min(1)
    .max(MCP_MAX_TTL_HOURS)
    .optional()
    .default(MCP_DEFAULT_TTL_HOURS),
  scopes: z.array(z.enum(MCP_AVAILABLE_SCOPES)).min(1).optional(),
});

interface McpToolDef {
  name: string;
  description: string;
  requiredScope?: McpScope;
  writeTool?: boolean;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'siga_health',
    description: 'Consulta el estado de SIGA 820 y conteos generales (planes, materias, estudiantes, cátedras).',
    requiredScope: 'read:catalog',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_list_planes',
    description: 'Lista todos los planes de estudio DCI (vigentes e históricos).',
    requiredScope: 'read:catalog',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_get_plan',
    description: 'Obtiene el detalle completo de un plan DCI con sus materias y correlatividades.',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: { codigo: { type: 'string', description: 'Código del plan, ej. Logística2023' } },
      required: ['codigo'],
    },
  },
  {
    name: 'siga_create_plan',
    description: 'Da de alta un nuevo Plan de Estudio DCI.',
    requiredScope: 'write:planes',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        codigo: { type: 'string' },
        nombre: { type: 'string' },
        nombreCorto: { type: 'string' },
        normativa: { type: 'string' },
        anioInicio: { type: 'integer' },
        vigente: { type: 'boolean' },
      },
      required: ['codigo', 'nombre', 'nombreCorto', 'normativa', 'anioInicio'],
    },
  },
  {
    name: 'siga_create_materia',
    description: 'Agrega una Unidad Curricular (materia) a un plan existente.',
    requiredScope: 'write:planes',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        planCodigo: { type: 'string' },
        numero: { type: 'integer' },
        anio: { type: 'integer', enum: [1, 2, 3] },
        regimen: { type: 'string', enum: ['ANUAL', '1C', '2C', '3C', '4C', '5C', '6C'] },
        campo: { type: 'string', enum: ['FG', 'FF', 'FE', 'PP'] },
        nombre: { type: 'string' },
        hcSemanales: { type: 'integer' },
        hcTotales: { type: 'integer' },
      },
      required: ['planCodigo', 'numero', 'anio', 'nombre'],
    },
  },
  {
    name: 'siga_create_evento_calendario',
    description: 'Crea un evento en el Calendario Académico institucional y sincroniza Google Calendar.',
    requiredScope: 'write:calendario',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        titulo: { type: 'string' },
        tipo: {
          type: 'string',
          enum: ['FERIADO', 'INICIO_FIN', 'EXAMEN', 'INSCRIPCION', 'INSTITUCIONAL', 'ACADEMICO', 'RECESO'],
        },
        fechaInicio: { type: 'string', description: 'YYYY-MM-DD' },
        fechaFin: { type: 'string', description: 'YYYY-MM-DD' },
        descripcion: { type: 'string' },
      },
      required: ['titulo', 'fechaInicio'],
    },
  },
  {
    name: 'siga_create_documento_portal',
    description: 'Publica un enlace de documentación INSTITUCIONAL o ACADEMICA en el portal.',
    requiredScope: 'write:documentos',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        ambito: { type: 'string', enum: ['INSTITUCIONAL', 'ACADEMICA'] },
        categoria: { type: 'string' },
        titulo: { type: 'string' },
        descripcion: { type: 'string' },
        urlExterna: { type: 'string' },
      },
      required: ['ambito', 'titulo', 'urlExterna'],
    },
  },
  {
    name: 'siga_list_auditoria',
    description: 'Consulta los últimos registros de la bitácora inmutable de auditoría.',
    requiredScope: 'read:auditoria',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', description: 'Máximo 100' } },
    },
  },
  {
    name: 'siga_setup_status',
    description:
      'Inspecciona el estado de instalación del sistema (FUSE Drive, Google Drive OAuth, directorios PDFs/imágenes y Base de Datos).',
    requiredScope: 'admin:setup',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_setup_detect_drives',
    description: 'Detecta automáticamente discos y carpetas de Google Drive / FUSE montados en el equipo.',
    requiredScope: 'admin:setup',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_setup_configure_fuse',
    description:
      'Configura y verifica permisos de escritura en la ruta del Drive montado vía FUSE (guarda DOCS_DRIVE_DIR en .dev.vars).',
    requiredScope: 'admin:setup',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta absoluta del montaje FUSE o carpeta Drive' },
      },
      required: ['path'],
    },
  },
  {
    name: 'siga_setup_google_oauth',
    description:
      'Configura GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en .dev.vars y devuelve el enlace directo para conectar Google Drive.',
    requiredScope: 'admin:setup',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string' },
        clientSecret: { type: 'string' },
      },
      required: ['clientId', 'clientSecret'],
    },
  },
  {
    name: 'siga_setup_initialize',
    description:
      'Genera la base de datos (migraciones SQL, 9 planes DCI y RBAC) y crea toda la estructura de directorios para imágenes, PDFs, tmp, logs y backups.',
    requiredScope: 'admin:setup',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        seedDemo: { type: 'boolean', description: 'Incluir datos demo iniciales (default: false)' },
      },
    },
  },
  {
    name: 'siga_setup_cleanup_tmp',
    description: 'Borra archivos temporarios (.tmp/.part y carpeta tmp/) y devuelve espacio liberado.',
    requiredScope: 'admin:setup',
    writeTool: true,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_setup_logs',
    description: 'Lee los últimos logs persistentes del sistema (logs/siga820-YYYY-MM-DD.log).',
    requiredScope: 'admin:setup',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', description: 'Cantidad máxima de entradas (default 50)' } },
    },
  },
  {
    name: 'siga_revoke_self_token',
    description:
      'Revoca y borra inmediatamente el token MCP actual al terminar la sesión (buena práctica de seguridad).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_delete_mcp_token',
    description: 'Borra un token MCP específico por ID (solo para tokens con rol ADMIN).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'integer', description: 'ID del token MCP a borrar' } },
      required: ['id'],
    },
  },
];

async function authenticateMcpBearer(
  c: AppContext,
): Promise<{ ok: true; tokenRow: DbMcpTokenRow; scopes: Set<string> } | { ok: false; error: string }> {
  const auth = c.req.header('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match) {
    return { ok: false, error: 'Falta header Authorization: Bearer <token_mcp>.' };
  }
  const rawToken = match[1].trim();
  if (!rawToken.startsWith('siga820_mcp_')) {
    return { ok: false, error: 'Formato de token MCP inválido.' };
  }

  // Soporte para token bootstrap de instalación inicial (antes incluso de crear tablas en DB)
  if (c.env.MCP_BOOTSTRAP_TOKEN && rawToken === c.env.MCP_BOOTSTRAP_TOKEN) {
    return {
      ok: true,
      tokenRow: {
        id: 0,
        nombre: 'bootstrap-admin-install',
        token_prefix: `${rawToken.slice(0, 18)}…`,
        token_hash: 'bootstrap',
        rol: 'ADMIN',
        scopes_json: JSON.stringify(MCP_AVAILABLE_SCOPES),
        expires_at: new Date(Date.now() + MCP_DEFAULT_TTL_HOURS * 3600 * 1000).toISOString(),
        revoked_at: null,
        last_used_at: null,
        creado_por: null,
        created_at: new Date().toISOString(),
      },
      scopes: new Set<string>(MCP_AVAILABLE_SCOPES),
    };
  }

  await ensureMcpTokensTable(c.env.DB);
  const hash = await sha256Hex(rawToken);
  const row = await c.env.DB.prepare(`SELECT * FROM mcp_tokens WHERE token_hash = ? LIMIT 1`)
    .bind(hash)
    .first<DbMcpTokenRow>();

  if (!row) {
    return { ok: false, error: 'Token MCP inválido o eliminado.' };
  }
  if (row.revoked_at) {
    return { ok: false, error: 'Token MCP revocado.' };
  }
  const nowIso = new Date().toISOString();
  if (row.expires_at <= nowIso) {
    return { ok: false, error: 'Token MCP expirado (venció su plazo de 12 horas).' };
  }

  let scopes: string[] = [];
  try {
    scopes = JSON.parse(row.scopes_json) as string[];
  } catch {
    scopes = [];
  }

  await c.env.DB.prepare(
    `UPDATE mcp_tokens SET last_used_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
  )
    .bind(row.id)
    .run();

  return { ok: true, tokenRow: row, scopes: new Set(scopes) };
}

export function registerMcpRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVars }>,
): void {
  /* ================================================================ */
  /* 1. ADMINISTRACIÓN DE TOKENS MCP (SOLO ADMIN)                     */
  /* ================================================================ */
  app.get('/api/admin/mcp-tokens', requireRoles(['ADMIN']), async (c) => {
    await ensureMcpTokensTable(c.env.DB);
    const { results } = await c.env.DB.prepare(
      `SELECT id, nombre, token_prefix, rol, scopes_json, expires_at, revoked_at, last_used_at, created_at
       FROM mcp_tokens
       ORDER BY id DESC
       LIMIT 100`,
    ).all<Omit<DbMcpTokenRow, 'token_hash' | 'creado_por'>>();

    const nowIso = new Date().toISOString();
    return c.json({
      defaultTtlHours: MCP_DEFAULT_TTL_HOURS,
      maxTtlHours: MCP_MAX_TTL_HOURS,
      availableScopes: [...MCP_AVAILABLE_SCOPES],
      tokens: (results ?? []).map((r) => {
        const expirado = r.expires_at <= nowIso;
        const revocado = Boolean(r.revoked_at);
        let scopes: string[] = [];
        try {
          scopes = JSON.parse(r.scopes_json) as string[];
        } catch {
          scopes = [];
        }
        return {
          id: r.id,
          nombre: r.nombre,
          tokenPrefix: r.token_prefix,
          rol: r.rol,
          scopes,
          expiresAt: r.expires_at,
          revokedAt: r.revoked_at,
          lastUsedAt: r.last_used_at,
          createdAt: r.created_at,
          expirado,
          revocado,
          activo: !expirado && !revocado,
        };
      }),
    });
  });

  app.post('/api/admin/mcp-tokens', requireRoles(['ADMIN']), async (c) => {
    await ensureMcpTokensTable(c.env.DB);
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = createMcpTokenSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'Datos inválidos para crear token MCP.', detalles: parsed.error.flatten() },
        400,
      );
    }

    const d = parsed.data;
    // AUDITORIA nunca puede recibir scopes de escritura
    const defaultScopes: McpScope[] =
      d.rol === 'AUDITORIA'
        ? ['read:catalog', 'read:auditoria']
        : d.rol === 'ADMIN'
          ? [...MCP_AVAILABLE_SCOPES]
          : MCP_AVAILABLE_SCOPES.filter((s) => s !== 'admin:setup');
    const requestedScopes = d.scopes ?? defaultScopes;
    const effectiveScopes =
      d.rol === 'AUDITORIA'
        ? requestedScopes.filter((s) => s.startsWith('read:'))
        : d.rol === 'ADMIN'
          ? requestedScopes
          : requestedScopes.filter((s) => s !== 'admin:setup');

    const { raw, prefix } = generateRawMcpToken();
    const hash = await sha256Hex(raw);
    const expiresAt = new Date(Date.now() + d.expiresInHours * 3600 * 1000).toISOString();

    const ins = await c.env.DB.prepare(
      `INSERT INTO mcp_tokens (nombre, token_prefix, token_hash, rol, scopes_json, expires_at, creado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        d.nombre,
        prefix,
        hash,
        d.rol,
        JSON.stringify(effectiveScopes),
        expiresAt,
        user.userId || null,
      )
      .run();

    const newId = Number(ins.meta.last_row_id);
    await writeMcpAudit(c.env.DB, {
      usuarioId: user.userId || null,
      tokenName: d.nombre,
      accion: 'ALTA_MCP_TOKEN',
      entidad: 'mcp_tokens',
      entidadId: newId,
      detalle: { rol: d.rol, expiresInHours: d.expiresInHours, scopes: effectiveScopes },
    });

    const origin = new URL(c.req.url).origin;
    return c.json(
      {
        ok: true,
        id: newId,
        nombre: d.nombre,
        token: raw, // Se muestra UNA SOLA VEZ
        tokenPrefix: prefix,
        rol: d.rol,
        scopes: effectiveScopes,
        expiresAt,
        mcpEndpoint: `${origin}/api/mcp`,
      },
      201,
    );
  });

  app.delete('/api/admin/mcp-tokens/:id', requireRoles(['ADMIN']), async (c) => {
    await ensureMcpTokensTable(c.env.DB);
    const user = c.get('user')!;
    const id = Number.parseInt(c.req.param('id'), 10);
    const existing = await c.env.DB.prepare(`SELECT id, nombre FROM mcp_tokens WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<{ id: number; nombre: string }>();
    if (!existing) return c.json({ error: 'Token MCP no encontrado.' }, 404);

    await c.env.DB.prepare(`DELETE FROM mcp_tokens WHERE id = ?`).bind(id).run();
    await writeMcpAudit(c.env.DB, {
      usuarioId: user.userId || null,
      tokenName: existing.nombre,
      accion: 'BAJA_MCP_TOKEN',
      entidad: 'mcp_tokens',
      entidadId: id,
    });

    return c.json({ ok: true });
  });

  /* ================================================================ */
  /* 2. ENDPOINT STREAMABLE HTTP MCP (POST /api/mcp)                  */
  /* ================================================================ */
  app.post('/api/mcp', async (c) => {
    const auth = await authenticateMcpBearer(c);
    if (!auth.ok) {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: auth.error },
        },
        401,
      );
    }

    const { tokenRow, scopes } = auth;
    const rpc = (await c.req.json().catch(() => null)) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    } | null;

    if (!rpc || rpc.jsonrpc !== '2.0' || !rpc.method) {
      return c.json(
        { jsonrpc: '2.0', id: rpc?.id ?? null, error: { code: -32600, message: 'JSON-RPC inválido.' } },
        400,
      );
    }

    const id = rpc.id ?? null;

    if (rpc.method === 'initialize') {
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'siga820-mcp', version: '1.0.0' },
        },
      });
    }

    if (rpc.method === 'notifications/initialized' || rpc.method === 'ping') {
      return c.json({ jsonrpc: '2.0', id, result: {} });
    }

    if (rpc.method === 'tools/list') {
      const visibleTools = MCP_TOOLS.filter((t) => {
        if (t.name === 'siga_revoke_self_token') return true;
        if (t.name === 'siga_delete_mcp_token') return tokenRow.rol === 'ADMIN';
        if (tokenRow.rol === 'AUDITORIA' && t.writeTool) return false;
        return !t.requiredScope || scopes.has(t.requiredScope);
      }).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));

      return c.json({
        jsonrpc: '2.0',
        id,
        result: { tools: visibleTools },
      });
    }

    if (rpc.method === 'tools/call') {
      const toolName = String(rpc.params?.name ?? '');
      const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;
      const toolDef = MCP_TOOLS.find((t) => t.name === toolName);

      if (!toolDef) {
        return c.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Herramienta desconocida: ${toolName}` },
        });
      }

      if (tokenRow.rol === 'AUDITORIA' && toolDef.writeTool) {
        return c.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32003, message: 'Token AUDITORIA es de solo lectura.' },
        });
      }
      if (toolDef.requiredScope && !scopes.has(toolDef.requiredScope)) {
        return c.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32003, message: `Scope insuficiente (${toolDef.requiredScope}).` },
        });
      }

      const okTool = (data: unknown) =>
        c.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          },
        });

      try {
        switch (toolName) {
          case 'siga_health': {
            const [planes, materias, estudiantes, catedras] = await Promise.all([
              c.env.DB.prepare(`SELECT COUNT(*) AS c FROM planes_estudio`).first<{ c: number }>(),
              c.env.DB.prepare(`SELECT COUNT(*) AS c FROM materias`).first<{ c: number }>(),
              c.env.DB.prepare(`SELECT COUNT(*) AS c FROM estudiantes`).first<{ c: number }>(),
              c.env.DB.prepare(`SELECT COUNT(*) AS c FROM catedras`).first<{ c: number }>(),
            ]);
            return okTool({
              status: 'ok',
              tokenName: tokenRow.nombre,
              expiresAt: tokenRow.expires_at,
              counts: {
                planes: planes?.c ?? 0,
                materias: materias?.c ?? 0,
                estudiantes: estudiantes?.c ?? 0,
                catedras: catedras?.c ?? 0,
              },
            });
          }

          case 'siga_list_planes': {
            const { results } = await c.env.DB.prepare(
              `SELECT id, codigo, nombre, nombre_corto, normativa, anio_inicio, vigente, total_uc
               FROM planes_estudio ORDER BY vigente DESC, nombre ASC`,
            ).all();
            return okTool({ planes: results ?? [] });
          }

          case 'siga_get_plan': {
            const codigo = String(args.codigo ?? '').trim();
            const plan = await c.env.DB.prepare(
              `SELECT * FROM planes_estudio WHERE codigo = ? LIMIT 1`,
            )
              .bind(codigo)
              .first<Record<string, unknown>>();
            if (!plan) return okTool({ error: `Plan "${codigo}" no encontrado.` });
            const mats = await c.env.DB.prepare(
              `SELECT id, numero, anio, regimen, campo, nombre, hc_semanales, hc_totales
               FROM materias WHERE plan_id = ? ORDER BY anio ASC, numero ASC`,
            )
              .bind(plan.id)
              .all();
            return okTool({ plan, materias: mats.results ?? [] });
          }

          case 'siga_create_plan': {
            const codigo = String(args.codigo ?? '').trim();
            const nombre = String(args.nombre ?? '').trim();
            const nombreCorto = String(args.nombreCorto ?? '').trim();
            const normativa = String(args.normativa ?? '').trim();
            const anioInicio = Number(args.anioInicio ?? new Date().getFullYear());
            const vigente = args.vigente === false ? 0 : 1;
            const res = await c.env.DB.prepare(
              `INSERT INTO planes_estudio (codigo, nombre, nombre_corto, normativa, anio_inicio, vigente, estado, total_uc)
               VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
            )
              .bind(codigo, nombre, nombreCorto, normativa, anioInicio, vigente, vigente ? 'VIGENTE' : 'HISTORICO')
              .run();
            const newId = Number(res.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_PLAN',
              entidad: 'planes_estudio',
              entidadId: newId,
              detalle: { codigo, nombre },
            });
            return okTool({ ok: true, id: newId, codigo });
          }

          case 'siga_create_materia': {
            const planCodigo = String(args.planCodigo ?? '').trim();
            const plan = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
              .bind(planCodigo)
              .first<{ id: number }>();
            if (!plan) return okTool({ error: `Plan "${planCodigo}" no encontrado.` });

            const res = await c.env.DB.prepare(
              `INSERT INTO materias (plan_id, numero, anio, regimen, campo, nombre, hc_semanales, hc_totales, cantidad_docentes)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            )
              .bind(
                plan.id,
                Number(args.numero),
                Number(args.anio),
                String(args.regimen ?? 'ANUAL'),
                String(args.campo ?? 'FE'),
                String(args.nombre ?? '').trim(),
                Number(args.hcSemanales ?? 4),
                Number(args.hcTotales ?? 128),
              )
              .run();
            await c.env.DB.prepare(
              `UPDATE planes_estudio SET total_uc = (SELECT COUNT(*) FROM materias WHERE plan_id = ?) WHERE id = ?`,
            )
              .bind(plan.id, plan.id)
              .run();
            const newId = Number(res.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_MATERIA',
              entidad: 'materias',
              entidadId: newId,
              detalle: { planCodigo, nombre: args.nombre },
            });
            return okTool({ ok: true, id: newId });
          }

          case 'siga_create_evento_calendario': {
            const titulo = String(args.titulo ?? '').trim();
            const tipo = String(args.tipo ?? 'ACADEMICO');
            const fechaInicio = String(args.fechaInicio ?? '').trim();
            const fechaFin = String(args.fechaFin ?? fechaInicio).trim();
            const descripcion = args.descripcion ? String(args.descripcion).trim() : null;
            const res = await c.env.DB.prepare(
              `INSERT INTO calendario_academico (titulo, descripcion, tipo, fecha_inicio, fecha_fin, todo_el_dia, visible, creado_por)
               VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
            )
              .bind(titulo, descripcion, tipo, fechaInicio, fechaFin, tokenRow.creado_por)
              .run();
            const newId = Number(res.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_EVENTO_CALENDARIO',
              entidad: 'calendario_academico',
              entidadId: newId,
              detalle: { titulo, fechaInicio, fechaFin },
            });
            await triggerAutoSyncForAllConnected(c.env);
            return okTool({ ok: true, id: newId });
          }

          case 'siga_create_documento_portal': {
            const ambito = String(args.ambito ?? '').toUpperCase();
            const urlExterna = String(args.urlExterna ?? '').trim();
            if (ambito !== 'INSTITUCIONAL' && ambito !== 'ACADEMICA') {
              return okTool({ error: 'ambito debe ser INSTITUCIONAL o ACADEMICA.' });
            }
            const res = await c.env.DB.prepare(
              `INSERT INTO documentos_portal (ambito, categoria, titulo, descripcion, tipo_recurso, storage_mode, url_externa, visible, subido_por)
               VALUES (?, ?, ?, ?, 'ENLACE', 'URL', ?, 1, ?)`,
            )
              .bind(
                ambito,
                String(args.categoria ?? 'General'),
                String(args.titulo ?? '').trim(),
                args.descripcion ? String(args.descripcion).trim() : null,
                urlExterna,
                tokenRow.creado_por,
              )
              .run();
            const newId = Number(res.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_DOC_PORTAL',
              entidad: 'documentos_portal',
              entidadId: newId,
              detalle: { ambito, titulo: args.titulo },
            });
            return okTool({ ok: true, id: newId });
          }

          case 'siga_list_auditoria': {
            const limit = Math.min(100, Math.max(1, Number(args.limit ?? 30) || 30));
            const { results } = await c.env.DB.prepare(
              `SELECT id, accion, entidad, entidad_id, ip_o_origen, created_at
               FROM auditoria ORDER BY id DESC LIMIT ?`,
            )
              .bind(limit)
              .all();
            return okTool({ registros: results ?? [] });
          }

          case 'siga_setup_status': {
            const fuse = c.env.SYSTEM_OPS ? await c.env.SYSTEM_OPS.getFuseStatus() : null;
            let planesCount = 0;
            try {
              const p = await c.env.DB.prepare(`SELECT COUNT(*) AS c FROM planes_estudio`).first<{ c: number }>();
              planesCount = p?.c ?? 0;
            } catch {
              planesCount = 0;
            }
            return okTool({
              runtime: c.env.SYSTEM_OPS?.runtime ?? 'cloudflare-worker',
              googleOAuthConfigured: Boolean(
                c.env.GOOGLE_CLIENT_ID?.trim() && c.env.GOOGLE_CLIENT_SECRET?.trim(),
              ),
              planesCount,
              fuse,
            });
          }

          case 'siga_setup_detect_drives': {
            if (!c.env.SYSTEM_OPS) {
              return okTool({ drives: [], note: 'Disponible en servidor Workspace/Node.' });
            }
            const drives = await c.env.SYSTEM_OPS.detectMountedDrives();
            return okTool({ drives });
          }

          case 'siga_setup_configure_fuse': {
            if (!c.env.SYSTEM_OPS) {
              return okTool({ ok: false, error: 'FUSE solo disponible en servidor Workspace/Node.' });
            }
            const res = await c.env.SYSTEM_OPS.configureFusePath(String(args.path ?? ''));
            return okTool(res);
          }

          case 'siga_setup_google_oauth': {
            if (!c.env.SYSTEM_OPS?.saveGoogleOAuthCredentials) {
              return okTool({
                ok: false,
                error: 'En Cloudflare Workers configurá los secrets con `wrangler secret put`.',
              });
            }
            const cid = String(args.clientId ?? '').trim();
            const csec = String(args.clientSecret ?? '').trim();
            if (cid.length < 10 || csec.length < 6) {
              return okTool({ ok: false, error: 'clientId o clientSecret inválidos.' });
            }
            await c.env.SYSTEM_OPS.saveGoogleOAuthCredentials(cid, csec);
            const origin = new URL(c.req.url).origin;
            return okTool({
              ok: true,
              message: 'Credenciales Google OAuth guardadas en .dev.vars.',
              googleDriveConnectUrl: `${origin}/api/admin/setup/google-drive/start`,
              redirectUris: [
                `${origin}/api/admin/setup/google-drive/callback`,
                `${origin}/api/calendario/google/callback`,
                `${origin}/api/auth/google/callback`,
              ],
            });
          }

          case 'siga_setup_initialize': {
            if (!c.env.SYSTEM_OPS) {
              return okTool({ ok: false, error: 'Inicialización local disponible en servidor Workspace/Node.' });
            }
            const res = await c.env.SYSTEM_OPS.initializeDatabaseAndDirs({
              seedDemo: Boolean(args.seedDemo),
            });
            return okTool(res);
          }

          case 'siga_setup_cleanup_tmp': {
            if (!c.env.SYSTEM_OPS) return okTool({ ok: true, removedFiles: 0, freedBytes: 0 });
            const res = await c.env.SYSTEM_OPS.cleanupTempFiles();
            return okTool({ ok: true, ...res });
          }

          case 'siga_setup_logs': {
            if (!c.env.SYSTEM_OPS) return okTool({ logs: [] });
            const limit = Math.min(200, Math.max(10, Number(args.limit ?? 50) || 50));
            const logs = await c.env.SYSTEM_OPS.readSystemLogs(limit);
            return okTool({ logs });
          }

          case 'siga_revoke_self_token': {
            if (tokenRow.id === 0) {
              c.env.MCP_BOOTSTRAP_TOKEN = undefined;
              return okTool({
                ok: true,
                message: 'Token bootstrap de instalación revocado de la memoria del servidor.',
              });
            }
            await c.env.DB.prepare(`DELETE FROM mcp_tokens WHERE id = ?`)
              .bind(tokenRow.id)
              .run();
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'BAJA_MCP_TOKEN_SELF',
              entidad: 'mcp_tokens',
              entidadId: tokenRow.id,
            });
            return okTool({
              ok: true,
              revokedTokenId: tokenRow.id,
              message: 'Token MCP eliminado y dado de baja inmediatamente.',
            });
          }

          case 'siga_delete_mcp_token': {
            if (tokenRow.rol !== 'ADMIN') {
              return c.json({
                jsonrpc: '2.0',
                id,
                error: { code: -32003, message: 'Solo un token con rol ADMIN puede borrar otros tokens.' },
              });
            }
            const targetId = Number(args.id);
            await c.env.DB.prepare(`DELETE FROM mcp_tokens WHERE id = ?`).bind(targetId).run();
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_BAJA_TOKEN',
              entidad: 'mcp_tokens',
              entidadId: targetId,
            });
            return okTool({ ok: true, deletedId: targetId });
          }

          default:
            return c.json({
              jsonrpc: '2.0',
              id,
              error: { code: -32601, message: 'Tool no implementada.' },
            });
        }
      } catch (err) {
        return c.json({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : 'Error ejecutando tool MCP.',
          },
        });
      }
    }

    return c.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Método MCP no soportado: ${rpc.method}` },
    });
  });
}

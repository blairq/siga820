/**
 * Servidor MCP (Model Context Protocol — Streamable HTTP JSON-RPC 2.0) y gestión
 * de tokens MCP efímeros (vencimiento por defecto: 12 horas) para conectar
 * Antigravity u otros clientes MCP de forma segura y auditada.
 *
 * 100% Web Standards puro (cero node:*).
 */

import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  buildRamSnapshotForCondicion,
  getPermissionLockState,
  PERMISO_BY_CODIGO,
  validarCalificacionRAM,
  type CondicionCalificacion,
  type InstanciaCalificacion,
  type PermisoCodigo,
  type RolRBAC,
} from '../domain';
import { ensureRbacTable, ensureUserRbacTables, requireRoles } from './auth';
import type { AppVars, Env, RolUsuario } from './env';
import { generateExportDocument, type ExportFormat } from './export-generator';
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
  'write:estudiantes',
  'write:mesas',
  'write:organigrama',
  'write:calificaciones',
  'write:usuarios',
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
    name: 'siga_list_estudiantes',
    description: 'Busca y lista estudiantes del padrón con sus carreras inscriptas.',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Filtro por DNI, apellido, nombre o correo' },
        planCodigo: { type: 'string', description: 'Código de plan opcional' },
        limit: { type: 'integer', description: 'Máximo 100 (default 25)' },
      },
    },
  },
  {
    name: 'siga_create_estudiante',
    description:
      'Da de alta un estudiante, opcionalmente crea/vincula su cuenta institucional y lo inscribe en una carrera inicial.',
    requiredScope: 'write:estudiantes',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        dni: { type: 'string' },
        apellido: { type: 'string' },
        nombre: { type: 'string' },
        emailContacto: { type: 'string' },
        planCodigo: { type: 'string' },
        cohorte: { type: 'integer' },
        crearUsuario: { type: 'boolean', description: 'Crear/vincular cuenta en tabla usuarios' },
      },
      required: ['dni', 'apellido', 'nombre'],
    },
  },
  {
    name: 'siga_inscribir_estudiante_carrera',
    description: 'Inscribe un estudiante existente en una carrera adicional (Bedelía / multi-carrera).',
    requiredScope: 'write:estudiantes',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        estudianteId: { type: 'integer' },
        planCodigo: { type: 'string' },
        cohorte: { type: 'integer' },
        estado: { type: 'string', enum: ['REGULAR', 'EGRESADO', 'PASE', 'BAJA', 'REINCORPORADO'] },
      },
      required: ['estudianteId', 'planCodigo'],
    },
  },
  {
    name: 'siga_list_usuarios',
    description: 'Lista usuarios institucionales con su rol principal, roles adicionales y permisos individuales.',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        rol: { type: 'string', enum: ['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA'] },
      },
    },
  },
  {
    name: 'siga_create_usuario',
    description: 'Crea un usuario institucional (solo tokens ADMIN con scope write:usuarios).',
    requiredScope: 'write:usuarios',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string' },
        nombre: { type: 'string' },
        rol: { type: 'string', enum: ['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA'] },
        activo: { type: 'boolean' },
      },
      required: ['email', 'nombre', 'rol'],
    },
  },
  {
    name: 'siga_set_usuario_accesos',
    description:
      'Asigna múltiples roles adicionales (licencias/suplencias) y permisos individuales (grant/revoke) a un usuario.',
    requiredScope: 'write:usuarios',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        usuarioId: { type: 'integer' },
        rolesExtra: {
          type: 'array',
          items: { type: 'string', enum: ['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA'] },
        },
        overrides: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              permiso: { type: 'string' },
              habilitado: { type: 'boolean' },
            },
            required: ['permiso', 'habilitado'],
          },
        },
      },
      required: ['usuarioId'],
    },
  },
  {
    name: 'siga_set_rbac_rol_permiso',
    description: 'Activa o desactiva un permiso en la matriz RBAC para un rol (respetando guardrails).',
    requiredScope: 'write:usuarios',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        rol: { type: 'string', enum: ['ESTUDIANTE', 'DOCENTE', 'SECRETARIA', 'ADMIN', 'AUDITORIA'] },
        permiso: { type: 'string' },
        habilitado: { type: 'boolean' },
      },
      required: ['rol', 'permiso', 'habilitado'],
    },
  },
  {
    name: 'siga_list_catedras',
    description: 'Lista cátedras activas con su plan, materia y ciclo lectivo.',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        planCodigo: { type: 'string' },
        cicloLectivo: { type: 'integer' },
      },
    },
  },
  {
    name: 'siga_create_catedra',
    description: 'Crea una cátedra/comisión para una materia de un plan y opcionalmente carga horarios semanales.',
    requiredScope: 'write:catedras',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        planCodigo: { type: 'string' },
        materiaNumero: { type: 'integer' },
        cicloLectivo: { type: 'integer' },
        comision: { type: 'string' },
        horarios: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              diaSemana: { type: 'integer', description: '1=Lunes .. 6=Sábado' },
              horaInicio: { type: 'string', description: 'HH:MM' },
              horaFin: { type: 'string', description: 'HH:MM' },
              aula: { type: 'string' },
            },
            required: ['diaSemana', 'horaInicio', 'horaFin'],
          },
        },
      },
      required: ['planCodigo', 'materiaNumero', 'cicloLectivo'],
    },
  },
  {
    name: 'siga_list_mesas',
    description: 'Lista mesas de examen final con fechas, plazos de inscripción/baja y cantidad de inscriptos.',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        planCodigo: { type: 'string' },
        estado: { type: 'string', enum: ['ABIERTA', 'CERRADA', 'FINALIZADA'] },
      },
    },
  },
  {
    name: 'siga_create_mesa',
    description: 'Abre una mesa de examen final con plazos configurables de inscripción y baja.',
    requiredScope: 'write:mesas',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        planCodigo: { type: 'string' },
        materiaNumero: { type: 'integer' },
        fecha: { type: 'string', description: 'YYYY-MM-DD' },
        hora: { type: 'string', description: 'HH:MM' },
        llamado: { type: 'string' },
        aula: { type: 'string' },
        diasLimiteInscripcion: { type: 'integer' },
        diasLimiteBaja: { type: 'integer' },
      },
      required: ['planCodigo', 'materiaNumero', 'fecha', 'llamado'],
    },
  },
  {
    name: 'siga_asignar_coordinador',
    description: 'Asigna o desactiva un coordinador de carrera sobre un plan de estudio.',
    requiredScope: 'write:mesas',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        usuarioId: { type: 'integer' },
        planCodigo: { type: 'string' },
        activo: { type: 'boolean' },
      },
      required: ['usuarioId', 'planCodigo'],
    },
  },
  {
    name: 'siga_get_organigrama',
    description: 'Consulta los cargos del Organigrama Institucional (ROM Res. ST N° 138/14).',
    requiredScope: 'read:catalog',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_upsert_organigrama_cargo',
    description: 'Crea o edita un cargo del Organigrama Institucional y vincula titular/correo.',
    requiredScope: 'write:organigrama',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Omitir para crear; indicar para editar' },
        parentId: { type: 'integer' },
        nombreCargo: { type: 'string' },
        categoria: { type: 'string' },
        titularNombre: { type: 'string' },
        titularEmail: { type: 'string' },
        descripcion: { type: 'string' },
      },
      required: ['nombreCargo'],
    },
  },
  {
    name: 'siga_delete_organigrama_cargo',
    description: 'Da de baja lógica un cargo del Organigrama Institucional (reasignando sus sub-cargos al padre).',
    requiredScope: 'write:organigrama',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'ID del cargo a dar de baja' },
      },
      required: ['id'],
    },
  },
  {
    name: 'siga_create_ventana',
    description: 'Crea y habilita una ventana de inscripción (CURSADA o FINAL).',
    requiredScope: 'write:calendario',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        tipo: { type: 'string', enum: ['CURSADA', 'FINAL'] },
        planCodigo: { type: 'string' },
        fechaInicio: { type: 'string', description: 'YYYY-MM-DD' },
        fechaFin: { type: 'string', description: 'YYYY-MM-DD' },
        activa: { type: 'boolean' },
      },
      required: ['nombre', 'tipo', 'fechaInicio', 'fechaFin'],
    },
  },
  {
    name: 'siga_cargar_calificacion',
    description:
      'Registra una calificación append-only validada según RAM Chubut guardando snapshot inmutable de la condición RAM.',
    requiredScope: 'write:calificaciones',
    writeTool: true,
    inputSchema: {
      type: 'object',
      properties: {
        estudianteId: { type: 'integer' },
        planCodigo: { type: 'string' },
        materiaNumero: { type: 'integer' },
        instancia: { type: 'string', enum: ['CURSADA', 'FINAL', 'EQUIVALENCIA', 'COLOQUIO'] },
        condicion: {
          type: 'string',
          enum: [
            'Promocionada',
            'Regular',
            'Aprobada',
            'Libre',
            'Libre por inasistencias',
            'Desaprobada',
            'Equivalencia',
            'Cursando',
          ],
        },
        nota: { type: 'number' },
        ausente: { type: 'boolean' },
        fecha: { type: 'string', description: 'YYYY-MM-DD' },
        observaciones: { type: 'string' },
      },
      required: ['estudianteId', 'planCodigo', 'materiaNumero', 'instancia', 'condicion'],
    },
  },
  {
    name: 'siga_cargar_calificaciones_lote',
    description:
      'Carga masivamente múltiples calificaciones (lote de estudiantes) para una materia y plan, validando cada nota según RAM Chubut y guardando snapshot normativo.',
    requiredScope: 'write:calificaciones',
    inputSchema: {
      type: 'object',
      properties: {
        planCodigo: { type: 'string', description: 'Código del plan DCI (ej. Confección2020, Logística2023)' },
        materiaNumero: { type: 'integer', description: 'Número de materia dentro del plan' },
        instancia: { type: 'string', enum: ['CURSADA', 'FINAL', 'LIBRE', 'EQUIVALENCIA'] },
        fecha: { type: 'string', description: 'Fecha YYYY-MM-DD (opcional, por defecto hoy)' },
        items: {
          type: 'array',
          description: 'Listado de calificaciones a cargar',
          items: {
            type: 'object',
            properties: {
              estudianteId: { type: 'integer' },
              condicion: {
                type: 'string',
                enum: ['Promocionada', 'Cursada', 'Final', 'Libre', 'Equivalencia', 'Desaprobada', 'Ausente'],
              },
              nota: { type: 'number' },
              ausente: { type: 'boolean' },
              observaciones: { type: 'string' },
            },
            required: ['estudianteId', 'condicion'],
          },
        },
      },
      required: ['planCodigo', 'materiaNumero', 'instancia', 'items'],
    },
  },
  {
    name: 'siga_cargar_parciales_cursada',
    description:
      'Carga o actualiza en lote las notas de parciales, recuperatorios (1er Parcial, Recup. 1, 2do Parcial, Recup. 2), Nota Final y Libro/Folio/Fecha de cierre en la planilla de cursada de una cátedra. Permite cargar parciales en curso sin exigir nota final todavía.',
    requiredScope: 'write:calificaciones',
    writeTool: true,
    inputSchema: {
      type: 'object',
      required: ['catedraId', 'items'],
      properties: {
        catedraId: { type: 'integer', description: 'ID de la cátedra (obtenido de siga_mis_catedras).' },
        libroCursada: { type: 'string', description: 'Libro de cursada (opcional).' },
        folioCursada: { type: 'string', description: 'Folio de cursada (opcional).' },
        fechaCierreCursada: { type: 'string', description: 'Fecha YYYY-MM-DD (opcional).' },
        items: {
          type: 'array',
          description: 'Lista de estudiantes con sus notas de parciales/recuperatorios/final (valores: "1"-"10", "Aus.", o null).',
          items: {
            type: 'object',
            required: ['estudianteId'],
            properties: {
              estudianteId: { type: 'integer' },
              parcial1: { type: 'string' },
              recup1: { type: 'string' },
              parcial2: { type: 'string' },
              recup2: { type: 'string' },
              notaFinal: { type: 'string' },
              condicionFinal: { type: 'string' },
              observaciones: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'siga_exportar_documento',
    description:
      'Genera un archivo descargable real en Excel (.xlsx), CSV (.csv), Word (.doc) o PDF (.pdf) a partir de listados (columnas + filas) y/o texto propio redactado. Devuelve un link de descarga directa.',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        formato: {
          type: 'string',
          enum: ['xlsx', 'csv', 'word', 'pdf'],
          description: 'Formato de salida: xlsx (Excel), csv, word (.doc) o pdf',
        },
        titulo: { type: 'string', description: 'Título principal del listado o documento' },
        subtitulo: { type: 'string', description: 'Subtítulo opcional (carrera, ciclo, filtros)' },
        columnas: {
          type: 'array',
          items: { type: 'string' },
          description: 'Encabezados de columna para listados tabulares (opcional)',
        },
        filas: {
          type: 'array',
          items: { type: 'array', items: { type: 'string' } },
          description: 'Filas de datos correspondientes a las columnas (opcional)',
        },
        contenidoTexto: {
          type: 'string',
          description: 'Texto libre / informe / nota en párrafos (ideal para Word o PDF con texto propio)',
        },
      },
      required: ['formato', 'titulo'],
    },
  },
  {
    name: 'siga_list_aulas',
    description: 'Lista todas las aulas, edificios, pisos, tipo, capacidad y bloques 3D registrados.',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        edificio: { type: 'string', description: 'Filtrar por nombre de edificio (opcional)' },
      },
    },
  },
  {
    name: 'siga_listar_documentacion_institucional',
    description:
      'Lista los documentos oficiales cargados en Documentación Institucional y Académica (incluyendo ROM, RAM, reglamentos, resoluciones y guías).',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        ambito: {
          type: 'string',
          enum: ['INSTITUCIONAL', 'ACADEMICA'],
          description: 'Filtrar por ámbito (opcional; sin filtro lista ambos).',
        },
        q: { type: 'string', description: 'Filtro opcional por título, categoría o descripción.' },
      },
    },
  },
  {
    name: 'siga_leer_documento_institucional',
    description:
      'Abre y lee o busca artículos/fragmentos dentro de un documento cargado en Documentación Institucional/Académica (por ejemplo el Reglamento Orgánico Marco ROM o el RAM).',
    requiredScope: 'read:catalog',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'ID del documento en documentos_portal (opcional si pasás query).' },
        query: {
          type: 'string',
          description:
            'Palabras clave o número de artículo a buscar dentro del texto del documento (ej: "artículo 75", "consejo institucional", "padrones", "concursos", "nomenclador").',
        },
        offset: { type: 'integer', description: 'Desplazamiento en caracteres para leer desde esa posición (default 0).' },
      },
    },
  },
  {
    name: 'siga_mi_trayectoria',
    description: 'Consulta las carreras, materias aprobadas/regulares y calificaciones del estudiante autenticado.',
    requiredScope: 'read:catalog',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_mi_calendario',
    description: 'Consulta los horarios de cursada semanales y próximos eventos académicos del estudiante autenticado.',
    requiredScope: 'read:catalog',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'siga_mis_catedras',
    description: 'Lista las cátedras asignadas al docente autenticado con sus horarios y cantidad de alumnos.',
    requiredScope: 'read:catalog',
    inputSchema: { type: 'object', properties: {} },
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
    // AUDITORIA nunca puede recibir scopes de escritura; ADMIN exclusivo para admin:setup y write:usuarios
    const adminOnlyScopes = new Set<McpScope>(['admin:setup', 'write:usuarios']);
    const defaultScopes: McpScope[] =
      d.rol === 'AUDITORIA'
        ? ['read:catalog', 'read:auditoria']
        : d.rol === 'ADMIN'
          ? [...MCP_AVAILABLE_SCOPES]
          : MCP_AVAILABLE_SCOPES.filter((s) => !adminOnlyScopes.has(s));
    const requestedScopes = d.scopes ?? defaultScopes;
    const effectiveScopes =
      d.rol === 'AUDITORIA'
        ? requestedScopes.filter((s) => s.startsWith('read:'))
        : d.rol === 'ADMIN'
          ? requestedScopes
          : requestedScopes.filter((s) => !adminOnlyScopes.has(s));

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

      const res = await runMcpToolHandler(c, tokenRow, toolName, args);
      if (!res.ok) {
        return c.json({
          jsonrpc: '2.0',
          id,
          error: { code: res.code, message: res.message },
        });
      }
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(res.data, null, 2) }],
        },
      });
    }

    return c.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Método MCP no soportado: ${rpc.method}` },
    });
  });
}

// Mapeo estricto de cada herramienta MCP a sus permisos RBAC efectivos del usuario
const MCP_TOOL_RBAC: Record<
  string,
  { anyOf?: PermisoCodigo[]; adminOnly?: boolean; hideInChat?: boolean }
> = {
  siga_health: { anyOf: ['planes:ver'] },
  siga_list_planes: { anyOf: ['planes:ver'] },
  siga_get_plan: { anyOf: ['planes:ver'] },
  siga_list_aulas: { anyOf: ['planes:ver'] },
  siga_listar_documentacion_institucional: { anyOf: ['planes:ver'] },
  siga_leer_documento_institucional: { anyOf: ['planes:ver'] },
  siga_exportar_documento: { anyOf: ['asistente:exportar_archivos'] },
  siga_get_organigrama: { anyOf: ['planes:ver'] },
  siga_list_mesas: { anyOf: ['planes:ver'] },
  siga_mi_trayectoria: { anyOf: ['trayectoria:ver_propia'] },
  siga_mi_calendario: { anyOf: ['trayectoria:ver_propia'] },
  siga_mis_catedras: { anyOf: ['catedras:ver'] },
  siga_create_plan: { anyOf: ['catedras:administrar', 'sistema:seed_y_backup'] },
  siga_create_materia: { anyOf: ['catedras:administrar', 'sistema:seed_y_backup'] },
  siga_create_evento_calendario: { anyOf: ['calendario_academico:gestionar'] },
  siga_create_documento_portal: { anyOf: ['doc_institucional:gestionar', 'doc_academica:gestionar'] },
  siga_list_estudiantes: {
    anyOf: [
      'estudiantes:gestionar',
      'bedelia:inscribir_carrera',
      'trayectoria:ver_todos',
      'calificaciones:cargar',
      'catedras:ver',
    ],
  },
  siga_create_estudiante: { anyOf: ['estudiantes:gestionar', 'bedelia:inscribir_carrera'] },
  siga_inscribir_estudiante_carrera: { anyOf: ['bedelia:inscribir_carrera', 'estudiantes:gestionar'] },
  siga_list_usuarios: { anyOf: ['usuarios:gestionar'] },
  siga_create_usuario: { anyOf: ['usuarios:gestionar'] },
  siga_set_usuario_accesos: { anyOf: ['usuarios:gestionar', 'rbac:gestionar'] },
  siga_set_rbac_rol_permiso: { anyOf: ['rbac:gestionar'] },
  siga_list_catedras: { anyOf: ['catedras:ver', 'catedras:administrar'] },
  siga_create_catedra: { anyOf: ['catedras:administrar'] },
  siga_create_mesa: { anyOf: ['mesas:gestionar'] },
  siga_asignar_coordinador: { anyOf: ['mesas:gestionar', 'usuarios:gestionar'] },
  siga_upsert_organigrama_cargo: { anyOf: ['organigrama:editar'] },
  siga_delete_organigrama_cargo: { anyOf: ['organigrama:editar'] },
  siga_create_ventana: { anyOf: ['ventanas:gestionar'] },
  siga_cargar_calificacion: { anyOf: ['calificaciones:cargar'] },
  siga_cargar_calificaciones_lote: { anyOf: ['calificaciones:cargar'] },
  siga_cargar_parciales_cursada: { anyOf: ['calificaciones:cargar'] },
  siga_list_auditoria: { anyOf: ['auditoria:ver'] },
  siga_setup_status: { adminOnly: true },
  siga_setup_detect_drives: { adminOnly: true },
  siga_setup_configure_fuse: { adminOnly: true },
  siga_setup_google_oauth: { adminOnly: true },
  siga_setup_initialize: { adminOnly: true },
  siga_setup_cleanup_tmp: { adminOnly: true },
  siga_setup_logs: { adminOnly: true },
  siga_revoke_self_token: { hideInChat: true },
  siga_delete_mcp_token: { adminOnly: true, hideInChat: true },
};

export function isMcpToolAllowedForUser(
  tool: McpToolDef,
  roles: RolUsuario[],
  perms: Set<PermisoCodigo>,
  forChat = true,
): boolean {
  const rule = MCP_TOOL_RBAC[tool.name];
  if (forChat && rule?.hideInChat) return false;
  const isOnlyAuditoria = roles.length === 1 && roles[0] === 'AUDITORIA';
  if (isOnlyAuditoria && tool.writeTool) return false;
  if (rule?.adminOnly) return roles.includes('ADMIN');
  if (rule?.anyOf && rule.anyOf.length > 0) {
    return rule.anyOf.some((p) => perms.has(p));
  }
  return false;
}

export function listAllowedMcpToolsForUser(
  roles: RolUsuario[],
  perms: Set<PermisoCodigo>,
): McpToolDef[] {
  return MCP_TOOLS.filter((t) => isMcpToolAllowedForUser(t, roles, perms, true));
}

export function searchMcpToolsForUser(
  roles: RolUsuario[],
  perms: Set<PermisoCodigo>,
  query: string,
): Array<{ name: string; description: string; writeTool: boolean; inputSchema: Record<string, unknown> }> {
  const allowed = listAllowedMcpToolsForUser(roles, perms);
  const norm = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  const tokens = norm(query).split(/\s+/).filter(Boolean);
  const matched =
    tokens.length === 0
      ? allowed
      : allowed.filter((t) => {
          const hay = norm(`${t.name} ${t.description}`);
          return tokens.some((tok) => hay.includes(tok));
        });
  return (matched.length > 0 ? matched : allowed).slice(0, 12).map((t) => ({
    name: t.name,
    description: t.description,
    writeTool: Boolean(t.writeTool),
    inputSchema: t.inputSchema,
  }));
}

async function runMcpToolHandler(
  c: AppContext,
  tokenRow: DbMcpTokenRow,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ ok: true; data: unknown } | { ok: false; code: number; message: string }> {
  const okTool = (data: unknown) => ({ ok: true as const, data });
  try {
    switch (toolName) {
      case 'siga_listar_documentacion_institucional': {
        const ambito = args.ambito ? String(args.ambito).toUpperCase() : null;
        const q = args.q ? String(args.q).trim().toLowerCase() : '';
        const res = await c.env.DB.prepare(
          `SELECT id, ambito, categoria, titulo, descripcion, tipo_recurso, nombre_archivo,
                  tamano_bytes, destacado, created_at,
                  CASE WHEN contenido_texto IS NOT NULL AND LENGTH(contenido_texto) > 0 THEN 1 ELSE 0 END AS tiene_texto
           FROM documentos_portal
           WHERE visible = 1
             ${ambito === 'INSTITUCIONAL' || ambito === 'ACADEMICA' ? `AND ambito = '${ambito}'` : ''}
           ORDER BY destacado DESC, created_at DESC`,
        ).all<Record<string, unknown>>();
        let docs = (res.results ?? []).map((r) => ({
          id: Number(r.id),
          ambito: String(r.ambito),
          categoria: String(r.categoria),
          titulo: String(r.titulo),
          descripcion: r.descripcion ? String(r.descripcion) : null,
          tipoRecurso: String(r.tipo_recurso),
          nombreArchivo: r.nombre_archivo ? String(r.nombre_archivo) : null,
          tamanoBytes: Number(r.tamano_bytes ?? 0),
          destacado: Number(r.destacado) === 1,
          tieneTextoIndexado: Number(r.tiene_texto) === 1,
          createdAt: String(r.created_at),
        }));
        if (q) {
          docs = docs.filter((d) =>
            `${d.titulo} ${d.categoria} ${d.descripcion ?? ''} ${d.nombreArchivo ?? ''}`
              .toLowerCase()
              .includes(q),
          );
        }
        return okTool({ total: docs.length, documentos: docs });
      }
      case 'siga_leer_documento_institucional': {
        const docId = args.id ? Number(args.id) : null;
        const query = args.query ? String(args.query).trim() : '';
        const offset = Math.max(0, Number(args.offset ?? 0) || 0);

        const rowsRes = docId
          ? await c.env.DB.prepare(
              `SELECT id, ambito, categoria, titulo, descripcion, nombre_archivo, contenido_texto
               FROM documentos_portal WHERE id = ? AND visible = 1 LIMIT 1`,
            )
              .bind(docId)
              .all<Record<string, unknown>>()
          : await c.env.DB.prepare(
              `SELECT id, ambito, categoria, titulo, descripcion, nombre_archivo, contenido_texto
               FROM documentos_portal
               WHERE visible = 1 AND contenido_texto IS NOT NULL AND LENGTH(contenido_texto) > 0
               ORDER BY destacado DESC, id DESC LIMIT 10`,
            ).all<Record<string, unknown>>();

        const docs = rowsRes.results ?? [];
        if (docs.length === 0) {
          return okTool({
            encontrado: false,
            mensaje: 'No se encontraron documentos institucionales con texto indexado para leer.',
          });
        }

        const normStr = (s: string) =>
          s
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();

        if (query) {
          const terms = normStr(query)
            .split(/\s+/)
            .filter((t) => t.length >= 2);
          const matches: Array<{
            documentoId: number;
            titulo: string;
            fragmentos: string[];
          }> = [];

          for (const d of docs) {
            const fullText = String(d.contenido_texto ?? '');
            if (!fullText) continue;
            const normText = normStr(fullText);
            const chunks: string[] = [];
            const seenPos: number[] = [];

            // Buscar frase exacta primero, luego términos individuales
            const phrase = normStr(query);
            let idx = normText.indexOf(phrase);
            while (idx !== -1 && chunks.length < 6) {
              const start = Math.max(0, idx - 350);
              const end = Math.min(fullText.length, idx + 1400);
              if (!seenPos.some((p) => Math.abs(p - idx) < 600)) {
                seenPos.push(idx);
                chunks.push(fullText.slice(start, end).trim());
              }
              idx = normText.indexOf(phrase, idx + 400);
            }

            if (chunks.length < 4 && terms.length > 0) {
              for (const term of terms) {
                let tIdx = normText.indexOf(term);
                while (tIdx !== -1 && chunks.length < 6) {
                  const start = Math.max(0, tIdx - 300);
                  const end = Math.min(fullText.length, tIdx + 1200);
                  if (!seenPos.some((p) => Math.abs(p - tIdx) < 600)) {
                    seenPos.push(tIdx);
                    chunks.push(fullText.slice(start, end).trim());
                  }
                  tIdx = normText.indexOf(term, tIdx + 600);
                }
              }
            }

            if (chunks.length > 0) {
              matches.push({
                documentoId: Number(d.id),
                titulo: String(d.titulo),
                fragmentos: chunks,
              });
            }
          }

          return okTool({
            encontrado: matches.length > 0,
            query,
            resultados: matches,
          });
        }

        const first = docs[0]!;
        const fullText = String(first.contenido_texto ?? '');
        const slice = fullText.slice(offset, offset + 10000);
        return okTool({
          encontrado: true,
          documentoId: Number(first.id),
          titulo: String(first.titulo),
          categoria: String(first.categoria),
          nombreArchivo: first.nombre_archivo ? String(first.nombre_archivo) : null,
          totalCaracteres: fullText.length,
          offset,
          siguienteOffset: offset + slice.length < fullText.length ? offset + slice.length : null,
          contenido: slice,
        });
      }
      case 'siga_exportar_documento': {
        const rawFmt = String(args.formato ?? '').trim().toLowerCase();
        const fmt: ExportFormat =
          rawFmt === 'excel' || rawFmt === 'xlsx'
            ? 'xlsx'
            : rawFmt === 'csv'
              ? 'csv'
              : rawFmt === 'word' || rawFmt === 'doc' || rawFmt === 'docx'
                ? 'word'
                : 'pdf';
        const titulo = String(args.titulo ?? '').trim() || 'Listado SIGA 820';
        const subtitulo = args.subtitulo ? String(args.subtitulo).trim() : undefined;
        const columnas = Array.isArray(args.columnas) ? args.columnas.map((x) => String(x ?? '')) : undefined;
        const filas = Array.isArray(args.filas)
          ? (args.filas as unknown[])
              .slice(0, 2000)
              .map((row) =>
                Array.isArray(row)
                  ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell)))
                  : [String(row ?? '')],
              )
          : undefined;
        const contenidoTexto = args.contenidoTexto ? String(args.contenidoTexto) : undefined;

        const generated = generateExportDocument({
          formato: fmt,
          titulo,
          subtitulo,
          columnas,
          filas,
          contenidoTexto,
        });

        await c.env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS asistente_archivos (
            id TEXT PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            nombre_archivo TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            formato TEXT NOT NULL,
            tamano_bytes INTEGER NOT NULL DEFAULT 0,
            contenido_base64 TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
          )`,
        ).run();

        // Políticas estrictas de espacio en asistente_archivos:
        // 1) Auto-limpieza de exportaciones mayores a 2 horas
        await c.env.DB.prepare(
          `DELETE FROM asistente_archivos WHERE created_at < datetime('now', '-2 hours')`,
        ).run();

        const archivoId = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        const ownerId = tokenRow.creado_por ?? 0;

        // 2) Tope máximo de 10 archivos simultáneos por usuario (FIFO: borra los más antiguos)
        await c.env.DB.prepare(
          `DELETE FROM asistente_archivos
           WHERE usuario_id = ?
             AND id NOT IN (
               SELECT id FROM asistente_archivos
               WHERE usuario_id = ?
               ORDER BY created_at DESC
               LIMIT 9
             )`,
        )
          .bind(ownerId, ownerId)
          .run();

        // 3) Tope global máximo de 50 archivos / 25 MB (FIFO)
        await c.env.DB.prepare(
          `DELETE FROM asistente_archivos
           WHERE id NOT IN (
             SELECT id FROM asistente_archivos
             ORDER BY created_at DESC
             LIMIT 49
           )`,
        ).run();

        await c.env.DB.prepare(
          `INSERT INTO asistente_archivos (id, usuario_id, nombre_archivo, mime_type, formato, tamano_bytes, contenido_base64)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            archivoId,
            ownerId,
            generated.nombreArchivo,
            generated.mimeType,
            fmt,
            generated.tamanoBytes,
            generated.base64,
          )
          .run();

        // Si el total global supera 25 MB, eliminar los más viejos (excepto el recién creado)
        const totalSizeRow = await c.env.DB.prepare(
          `SELECT COALESCE(SUM(tamano_bytes), 0) AS total FROM asistente_archivos`,
        ).first<{ total: number }>();
        if (Number(totalSizeRow?.total ?? 0) > 25 * 1024 * 1024) {
          await c.env.DB.prepare(
            `DELETE FROM asistente_archivos
             WHERE id != ?
               AND id IN (SELECT id FROM asistente_archivos WHERE id != ? ORDER BY created_at ASC LIMIT 10)`,
          )
            .bind(archivoId, archivoId)
            .run();
        }

        return okTool({
          archivoId,
          nombreArchivo: generated.nombreArchivo,
          formato: fmt,
          titulo,
          tamanoBytes: generated.tamanoBytes,
          filasCount: filas?.length ?? 0,
          downloadUrl: `/api/asistente/archivos/${archivoId}`,
        });
      }

      case 'siga_list_aulas': {
        const ed = args.edificio ? String(args.edificio).trim() : null;
        const { results } = ed
          ? await c.env.DB.prepare(
              `SELECT id, codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, activa, es_dummy, calle_acceso
               FROM aulas WHERE LOWER(edificio) LIKE LOWER(?) ORDER BY edificio ASC, grid_y ASC, nombre ASC`,
            )
              .bind(`%${ed}%`)
              .all()
          : await c.env.DB.prepare(
              `SELECT id, codigo, nombre, edificio, piso, tipo, capacidad, equipamiento, activa, es_dummy, calle_acceso
               FROM aulas ORDER BY edificio ASC, grid_y ASC, nombre ASC`,
            ).all();
        return okTool({ aulas: results ?? [] });
      }

      case 'siga_mi_trayectoria': {
        if (!tokenRow.creado_por) return okTool({ error: 'Usuario sin legajo estudiantil.' });
        const est = await c.env.DB.prepare(
          `SELECT id, dni, apellido, nombre FROM estudiantes WHERE usuario_id = ? LIMIT 1`,
        )
          .bind(tokenRow.creado_por)
          .first<{ id: number; dni: string; apellido: string; nombre: string }>();
        if (!est) return okTool({ error: 'No tenés un legajo de estudiante vinculado.' });
        const [carreras, cals] = await Promise.all([
          c.env.DB.prepare(
            `SELECT p.codigo, p.nombre_corto, ic.cohorte, ic.estado
             FROM inscripciones_carrera ic JOIN planes_estudio p ON p.id = ic.plan_id
             WHERE ic.estudiante_id = ?`,
          )
            .bind(est.id)
            .all(),
          c.env.DB.prepare(
            `SELECT p.codigo AS plan_codigo, m.numero, m.nombre AS materia, c.instancia, c.condicion, c.nota, c.fecha
             FROM calificaciones c
             JOIN planes_estudio p ON p.id = c.plan_id
             JOIN materias m ON m.id = c.materia_id
             WHERE c.estudiante_id = ?
             ORDER BY c.fecha DESC, c.id DESC LIMIT 60`,
          )
            .bind(est.id)
            .all(),
        ]);
        return okTool({
          estudiante: est,
          carreras: carreras.results ?? [],
          calificaciones: cals.results ?? [],
        });
      }

      case 'siga_mi_calendario': {
        if (!tokenRow.creado_por) return okTool({ error: 'Usuario sin legajo estudiantil.' });
        const est = await c.env.DB.prepare(`SELECT id FROM estudiantes WHERE usuario_id = ? LIMIT 1`)
          .bind(tokenRow.creado_por)
          .first<{ id: number }>();
        if (!est) return okTool({ error: 'No tenés un legajo de estudiante vinculado.' });
        const [horarios, eventos] = await Promise.all([
          c.env.DB.prepare(
            `SELECT ch.dia_semana, ch.hora_inicio, ch.hora_fin, COALESCE(ch.aula, cat.aula) AS aula,
                    m.nombre AS materia, p.nombre_corto AS carrera
             FROM inscripciones_cursada ic
             JOIN catedras cat ON cat.id = ic.catedra_id
             JOIN materias m ON m.id = cat.materia_id
             JOIN planes_estudio p ON p.id = cat.plan_id
             LEFT JOIN catedra_horarios ch ON ch.catedra_id = cat.id
             WHERE ic.estudiante_id = ? AND ic.estado = 'INSCRIPTO'
             ORDER BY ch.dia_semana ASC, ch.hora_inicio ASC`,
          )
            .bind(est.id)
            .all(),
          c.env.DB.prepare(
            `SELECT titulo, tipo, fecha_inicio, fecha_fin FROM calendario_academico
             WHERE visible = 1 AND fecha_fin >= date('now') ORDER BY fecha_inicio ASC LIMIT 15`,
          ).all(),
        ]);
        return okTool({ horarios: horarios.results ?? [], proximosEventos: eventos.results ?? [] });
      }

      case 'siga_cargar_parciales_cursada': {
        const catedraId = Number(args.catedraId);
        const items = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];
        if (!Number.isInteger(catedraId) || catedraId <= 0 || items.length === 0) {
          return { ok: false, code: -32602, message: 'Se requiere catedraId válido y al menos un elemento en items.' };
        }
        const cat = await c.env.DB.prepare(
          `SELECT id, plan_id, materia_id, libro_cursada, folio_cursada, fecha_cierre_cursada
           FROM catedras WHERE id = ? LIMIT 1`,
        )
          .bind(catedraId)
          .first<{
            id: number;
            plan_id: number;
            materia_id: number;
            libro_cursada: string | null;
            folio_cursada: string | null;
            fecha_cierre_cursada: string | null;
          }>();
        if (!cat) {
          return { ok: false, code: -32602, message: `Cátedra #${catedraId} no encontrada.` };
        }
        if (args.libroCursada !== undefined || args.folioCursada !== undefined || args.fechaCierreCursada !== undefined) {
          await c.env.DB.prepare(
            `UPDATE catedras SET libro_cursada = ?, folio_cursada = ?, fecha_cierre_cursada = ? WHERE id = ?`,
          )
            .bind(
              args.libroCursada !== undefined ? String(args.libroCursada || '').trim() || null : cat.libro_cursada,
              args.folioCursada !== undefined ? String(args.folioCursada || '').trim() || null : cat.folio_cursada,
              args.fechaCierreCursada !== undefined
                ? String(args.fechaCierreCursada || '').trim() || null
                : cat.fecha_cierre_cursada,
              catedraId,
            )
            .run();
        }
        const normV = (v: unknown): string | null => {
          if (v === undefined || v === null) return null;
          const s = String(v).trim();
          return s ? s.slice(0, 20) : null;
        };
        let guardados = 0;
        const detalle: Array<{ estudianteId: number; ok: boolean; error?: string }> = [];
        for (const it of items.slice(0, 200)) {
          const estId = Number(it.estudianteId);
          if (!Number.isInteger(estId) || estId <= 0) {
            detalle.push({ estudianteId: estId, ok: false, error: 'estudianteId inválido' });
            continue;
          }
          const prev = await c.env.DB.prepare(
            `SELECT parcial1, recup1, parcial2, recup2, nota_final, condicion_final, observaciones
             FROM cursada_parciales WHERE catedra_id = ? AND estudiante_id = ?`,
          )
            .bind(catedraId, estId)
            .first<Record<string, string | null>>();
          const p1 = it.parcial1 !== undefined ? normV(it.parcial1) : (prev?.parcial1 ?? null);
          const r1 = it.recup1 !== undefined ? normV(it.recup1) : (prev?.recup1 ?? null);
          const p2 = it.parcial2 !== undefined ? normV(it.parcial2) : (prev?.parcial2 ?? null);
          const r2 = it.recup2 !== undefined ? normV(it.recup2) : (prev?.recup2 ?? null);
          const nf = it.notaFinal !== undefined ? normV(it.notaFinal) : (prev?.nota_final ?? null);
          const cf = it.condicionFinal !== undefined ? normV(it.condicionFinal) : (prev?.condicion_final ?? null);
          const obs =
            it.observaciones !== undefined
              ? String(it.observaciones || '').trim().slice(0, 250) || null
              : (prev?.observaciones ?? null);
          await c.env.DB.prepare(
            `INSERT INTO cursada_parciales
               (catedra_id, estudiante_id, parcial1, recup1, parcial2, recup2, nota_final, condicion_final, observaciones, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
             ON CONFLICT(catedra_id, estudiante_id) DO UPDATE SET
               parcial1 = excluded.parcial1,
               recup1 = excluded.recup1,
               parcial2 = excluded.parcial2,
               recup2 = excluded.recup2,
               nota_final = excluded.nota_final,
               condicion_final = excluded.condicion_final,
               observaciones = excluded.observaciones,
               updated_by = excluded.updated_by,
               updated_at = excluded.updated_at`,
          )
            .bind(catedraId, estId, p1, r1, p2, r2, nf, cf, obs, tokenRow.creado_por ?? null)
            .run();
          guardados++;
          detalle.push({ estudianteId: estId, ok: true });
        }
        return okTool({
          ok: true,
          catedraId,
          guardados,
          rutaPlanilla: `/mis-catedras/catedra-${catedraId}/alumnos`,
          detalle,
        });
      }

      case 'siga_mis_catedras': {
        if (!tokenRow.creado_por) return okTool({ catedras: [] });
        const { results } = await c.env.DB.prepare(
          `SELECT cat.id, p.codigo AS plan_codigo, p.nombre_corto AS carrera, m.numero, m.nombre AS materia,
                  cat.ciclo_lectivo, cat.comision, cat.horario, cat.aula,
                  (SELECT COUNT(*) FROM inscripciones_cursada ic WHERE ic.catedra_id = cat.id AND ic.estado = 'INSCRIPTO') AS alumnos_inscriptos_comision,
                  (SELECT COUNT(*) FROM inscripciones_carrera ic2 WHERE ic2.plan_id = cat.plan_id) AS alumnos_activos_plan
           FROM catedra_docentes cd
           JOIN docentes_perfil dp ON dp.id = cd.docente_perfil_id
           JOIN catedras cat ON cat.id = cd.catedra_id
           JOIN planes_estudio p ON p.id = cat.plan_id
           JOIN materias m ON m.id = cat.materia_id
           WHERE dp.usuario_id = ? AND cat.activa = 1
           ORDER BY cat.ciclo_lectivo DESC, m.numero ASC`,
        )
          .bind(tokenRow.creado_por)
          .all();
        return okTool({ catedras: results ?? [] });
      }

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

          case 'siga_list_estudiantes': {
            const q = String(args.q ?? '').trim();
            const planCodigo = String(args.planCodigo ?? '').trim();
            const limit = Math.min(100, Math.max(1, Number(args.limit ?? 25) || 25));
            const conds: string[] = [];
            const params: unknown[] = [];
            if (q) {
              // Búsqueda por palabras separadas: "Ana Gomez" o "Gomez, Ana" matchea nombre + apellido
              const tokens = q
                .split(/[\s,;]+/)
                .map((t) => t.trim())
                .filter((t) => t.length > 0)
                .slice(0, 6);
              for (const tok of tokens) {
                const like = `%${tok}%`;
                conds.push(
                  `(LOWER(e.dni) LIKE LOWER(?) OR LOWER(e.apellido) LIKE LOWER(?) OR LOWER(e.nombre) LIKE LOWER(?) OR LOWER(COALESCE(e.email_contacto,'')) LIKE LOWER(?))`,
                );
                params.push(like, like, like, like);
              }
            }
            if (planCodigo) {
              conds.push(
                `EXISTS (SELECT 1 FROM inscripciones_carrera ic JOIN planes_estudio p ON p.id = ic.plan_id WHERE ic.estudiante_id = e.id AND LOWER(p.codigo) = LOWER(?))`,
              );
              params.push(planCodigo);
            }
            const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
            const { results } = await c.env.DB.prepare(
              `SELECT e.id, e.dni, e.apellido, e.nombre, e.email_contacto,
                      (SELECT GROUP_CONCAT(p.codigo || ':' || ic.cohorte, ', ')
                       FROM inscripciones_carrera ic JOIN planes_estudio p ON p.id = ic.plan_id
                       WHERE ic.estudiante_id = e.id) AS carreras
               FROM estudiantes e ${where} ORDER BY e.apellido ASC, e.nombre ASC LIMIT ?`,
            )
              .bind(...params, limit)
              .all();
            return okTool({ estudiantes: results ?? [] });
          }

          case 'siga_create_estudiante': {
            const dni = String(args.dni ?? '').replace(/\D/g, '').trim();
            const apellido = String(args.apellido ?? '').trim();
            const nombre = String(args.nombre ?? '').trim();
            const emailContacto = args.emailContacto ? String(args.emailContacto).trim().toLowerCase() : null;
            if (dni.length < 6 || !apellido || !nombre) {
              return okTool({ error: 'dni (>=6 dígitos), apellido y nombre son obligatorios.' });
            }
            let usuarioId: number | null = null;
            if (args.crearUsuario && emailContacto) {
              const exU = await c.env.DB.prepare(`SELECT id FROM usuarios WHERE LOWER(email) = ? LIMIT 1`)
                .bind(emailContacto)
                .first<{ id: number }>();
              if (exU) usuarioId = exU.id;
              else {
                const uIns = await c.env.DB.prepare(
                  `INSERT INTO usuarios (email, nombre, rol, activo) VALUES (?, ?, 'ESTUDIANTE', 1)`,
                )
                  .bind(emailContacto, `${nombre} ${apellido}`.trim())
                  .run();
                usuarioId = Number(uIns.meta.last_row_id);
              }
            }
            const ins = await c.env.DB.prepare(
              `INSERT INTO estudiantes (usuario_id, dni, apellido, nombre, email_contacto, condicion_ingreso, trayecto_introductorio)
               VALUES (?, ?, ?, ?, ?, 'SECUNDARIO_COMPLETO', 1)`,
            )
              .bind(usuarioId, dni, apellido, nombre, emailContacto)
              .run();
            const estId = Number(ins.meta.last_row_id);
            if (args.planCodigo) {
              const plan = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
                .bind(String(args.planCodigo).trim())
                .first<{ id: number }>();
              if (plan) {
                await c.env.DB.prepare(
                  `INSERT INTO inscripciones_carrera (estudiante_id, plan_id, cohorte, estado, fecha_inscripcion)
                   VALUES (?, ?, ?, 'REGULAR', ?)`,
                )
                  .bind(estId, plan.id, Number(args.cohorte ?? new Date().getUTCFullYear()), new Date().toISOString().slice(0, 10))
                  .run();
              }
            }
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_ESTUDIANTE',
              entidad: 'estudiantes',
              entidadId: estId,
              detalle: { dni, apellido, nombre, usuarioId },
            });
            return okTool({ ok: true, id: estId, dni, usuarioId });
          }

          case 'siga_inscribir_estudiante_carrera': {
            const estId = Number(args.estudianteId);
            const planCodigo = String(args.planCodigo ?? '').trim();
            const cohorte = Number(args.cohorte ?? new Date().getUTCFullYear());
            const estado = String(args.estado ?? 'REGULAR');
            const plan = await c.env.DB.prepare(`SELECT id, nombre_corto FROM planes_estudio WHERE codigo = ? LIMIT 1`)
              .bind(planCodigo)
              .first<{ id: number; nombre_corto: string }>();
            if (!plan) return okTool({ error: `Plan "${planCodigo}" no encontrado.` });
            const ins = await c.env.DB.prepare(
              `INSERT INTO inscripciones_carrera (estudiante_id, plan_id, cohorte, estado, fecha_inscripcion)
               VALUES (?, ?, ?, ?, ?)`,
            )
              .bind(estId, plan.id, cohorte, estado, new Date().toISOString().slice(0, 10))
              .run();
            const icId = Number(ins.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_INSCRIPCION_CARRERA',
              entidad: 'inscripciones_carrera',
              entidadId: icId,
              detalle: { estId, planCodigo, cohorte, estado },
            });
            return okTool({ ok: true, inscripcionCarreraId: icId, planCodigo, cohorte });
          }

          case 'siga_list_usuarios': {
            await ensureUserRbacTables(c.env.DB);
            const rol = args.rol ? String(args.rol) : null;
            const { results } = rol
              ? await c.env.DB.prepare(
                  `SELECT id, email, nombre, rol, activo FROM usuarios WHERE rol = ? ORDER BY nombre ASC`,
                )
                  .bind(rol)
                  .all()
              : await c.env.DB.prepare(
                  `SELECT id, email, nombre, rol, activo FROM usuarios ORDER BY rol ASC, nombre ASC`,
                ).all();
            return okTool({ usuarios: results ?? [] });
          }

          case 'siga_create_usuario': {
            const email = String(args.email ?? '').trim().toLowerCase();
            const nombre = String(args.nombre ?? '').trim();
            const rol = String(args.rol ?? 'DOCENTE');
            const activo = args.activo === false ? 0 : 1;
            const ins = await c.env.DB.prepare(
              `INSERT INTO usuarios (email, nombre, rol, activo) VALUES (?, ?, ?, ?)`,
            )
              .bind(email, nombre, rol, activo)
              .run();
            const uid = Number(ins.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_USUARIO',
              entidad: 'usuarios',
              entidadId: uid,
              detalle: { email, rol },
            });
            return okTool({ ok: true, id: uid, email, rol });
          }

          case 'siga_set_usuario_accesos': {
            await ensureUserRbacTables(c.env.DB);
            const uid = Number(args.usuarioId);
            const u = await c.env.DB.prepare(`SELECT id, rol FROM usuarios WHERE id = ? LIMIT 1`)
              .bind(uid)
              .first<{ id: number; rol: RolUsuario }>();
            if (!u) return okTool({ error: 'Usuario no encontrado.' });
            const rolesExtra = Array.isArray(args.rolesExtra)
              ? (args.rolesExtra as RolUsuario[]).filter((r) => r !== u.rol)
              : [];
            const overrides = Array.isArray(args.overrides)
              ? (args.overrides as Array<{ permiso: string; habilitado: boolean }>).filter((o) =>
                  PERMISO_BY_CODIGO.has(o.permiso as PermisoCodigo),
                )
              : [];
            await c.env.DB.prepare(`DELETE FROM usuario_roles WHERE usuario_id = ?`).bind(uid).run();
            for (const r of new Set(rolesExtra)) {
              await c.env.DB.prepare(`INSERT INTO usuario_roles (usuario_id, rol) VALUES (?, ?)`)
                .bind(uid, r)
                .run();
            }
            await c.env.DB.prepare(`DELETE FROM usuario_permisos WHERE usuario_id = ?`).bind(uid).run();
            for (const ov of overrides) {
              await c.env.DB.prepare(
                `INSERT INTO usuario_permisos (usuario_id, permiso, habilitado, updated_by) VALUES (?, ?, ?, ?)`,
              )
                .bind(uid, ov.permiso, ov.habilitado ? 1 : 0, tokenRow.creado_por)
                .run();
            }
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_SET_USUARIO_ACCESOS',
              entidad: 'usuarios',
              entidadId: uid,
              detalle: { rolesExtra, overridesCount: overrides.length },
            });
            return okTool({ ok: true, usuarioId: uid, rolesExtra, overridesCount: overrides.length });
          }

          case 'siga_set_rbac_rol_permiso': {
            await ensureRbacTable(c.env.DB);
            const rol = String(args.rol ?? '') as RolRBAC;
            const permiso = String(args.permiso ?? '') as PermisoCodigo;
            const habilitado = Boolean(args.habilitado);
            const lock = getPermissionLockState(rol, permiso);
            if (lock.locked) {
              return okTool({ ok: false, error: lock.reason ?? 'Permiso bloqueado por guardrail.' });
            }
            await c.env.DB.prepare(
              `INSERT INTO rbac_rol_permisos (rol, permiso, habilitado, updated_by)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(rol, permiso) DO UPDATE SET habilitado = excluded.habilitado, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
            )
              .bind(rol, permiso, habilitado ? 1 : 0, tokenRow.creado_por)
              .run();
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_RBAC_UPDATE',
              entidad: 'rbac_rol_permisos',
              entidadId: `${rol}:${permiso}`,
              detalle: { rol, permiso, habilitado },
            });
            return okTool({ ok: true, rol, permiso, habilitado });
          }

          case 'siga_list_catedras': {
            const conds: string[] = [];
            const params: unknown[] = [];
            if (args.planCodigo) {
              conds.push(`p.codigo = ?`);
              params.push(String(args.planCodigo).trim());
            }
            if (args.cicloLectivo) {
              conds.push(`cat.ciclo_lectivo = ?`);
              params.push(Number(args.cicloLectivo));
            }
            const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
            const { results } = await c.env.DB.prepare(
              `SELECT cat.id, p.codigo AS plan_codigo, m.numero AS materia_numero, m.nombre AS materia_nombre,
                      cat.ciclo_lectivo, cat.comision, cat.activa
               FROM catedras cat
               JOIN planes_estudio p ON p.id = cat.plan_id
               JOIN materias m ON m.id = cat.materia_id
               ${where}
               ORDER BY cat.ciclo_lectivo DESC, p.codigo ASC, m.numero ASC LIMIT 100`,
            )
              .bind(...params)
              .all();
            return okTool({ catedras: results ?? [] });
          }

          case 'siga_create_catedra': {
            const planCodigo = String(args.planCodigo ?? '').trim();
            const matNum = Number(args.materiaNumero);
            const ciclo = Number(args.cicloLectivo ?? new Date().getUTCFullYear());
            const comision = String(args.comision ?? 'Única').trim();
            const mat = await c.env.DB.prepare(
              `SELECT m.id, m.plan_id FROM materias m JOIN planes_estudio p ON p.id = m.plan_id WHERE p.codigo = ? AND m.numero = ? LIMIT 1`,
            )
              .bind(planCodigo, matNum)
              .first<{ id: number; plan_id: number }>();
            if (!mat) return okTool({ error: `Materia #${matNum} del plan "${planCodigo}" no encontrada.` });
            const ins = await c.env.DB.prepare(
              `INSERT INTO catedras (plan_id, materia_id, ciclo_lectivo, comision, activa) VALUES (?, ?, ?, ?, 1)`,
            )
              .bind(mat.plan_id, mat.id, ciclo, comision)
              .run();
            const catId = Number(ins.meta.last_row_id);
            if (Array.isArray(args.horarios)) {
              for (const h of args.horarios as Array<{ diaSemana: number; horaInicio: string; horaFin: string; aula?: string }>) {
                await c.env.DB.prepare(
                  `INSERT INTO catedra_horarios (catedra_id, dia_semana, hora_inicio, hora_fin, aula) VALUES (?, ?, ?, ?, ?)`,
                )
                  .bind(catId, Number(h.diaSemana), String(h.horaInicio), String(h.horaFin), h.aula ?? null)
                  .run();
              }
            }
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_CATEDRA',
              entidad: 'catedras',
              entidadId: catId,
              detalle: { planCodigo, materiaNumero: matNum, ciclo, comision },
            });
            return okTool({ ok: true, id: catId });
          }

          case 'siga_list_mesas': {
            const conds: string[] = [];
            const params: unknown[] = [];
            if (args.planCodigo) {
              conds.push(`p.codigo = ?`);
              params.push(String(args.planCodigo).trim());
            }
            if (args.estado) {
              conds.push(`mf.estado = ?`);
              params.push(String(args.estado));
            }
            const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
            const { results } = await c.env.DB.prepare(
              `SELECT mf.id, p.codigo AS plan_codigo, m.numero AS materia_numero, m.nombre AS materia_nombre,
                      mf.fecha, mf.hora, mf.llamado, mf.estado, mf.dias_limite_inscripcion, mf.dias_limite_baja,
                      (SELECT COUNT(*) FROM inscripciones_final inf WHERE inf.mesa_final_id = mf.id AND inf.estado != 'BAJA') AS inscriptos
               FROM mesas_final mf
               JOIN planes_estudio p ON p.id = mf.plan_id
               JOIN materias m ON m.id = mf.materia_id
               ${where}
               ORDER BY mf.fecha DESC LIMIT 100`,
            )
              .bind(...params)
              .all();
            return okTool({ mesas: results ?? [] });
          }

          case 'siga_create_mesa': {
            const planCodigo = String(args.planCodigo ?? '').trim();
            const matNum = Number(args.materiaNumero);
            const mat = await c.env.DB.prepare(
              `SELECT m.id, m.plan_id FROM materias m JOIN planes_estudio p ON p.id = m.plan_id WHERE p.codigo = ? AND m.numero = ? LIMIT 1`,
            )
              .bind(planCodigo, matNum)
              .first<{ id: number; plan_id: number }>();
            if (!mat) return okTool({ error: `Materia #${matNum} del plan "${planCodigo}" no encontrada.` });
            const ins = await c.env.DB.prepare(
              `INSERT INTO mesas_final (plan_id, materia_id, fecha, hora, llamado, aula, estado, dias_limite_inscripcion, dias_limite_baja)
               VALUES (?, ?, ?, ?, ?, ?, 'ABIERTA', ?, ?)`,
            )
              .bind(
                mat.plan_id,
                mat.id,
                String(args.fecha),
                String(args.hora ?? '18:00'),
                String(args.llamado),
                args.aula ? String(args.aula) : null,
                Number(args.diasLimiteInscripcion ?? 2),
                Number(args.diasLimiteBaja ?? 1),
              )
              .run();
            const mesaId = Number(ins.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_MESA',
              entidad: 'mesas_final',
              entidadId: mesaId,
              detalle: { planCodigo, materiaNumero: matNum, fecha: args.fecha, llamado: args.llamado },
            });
            return okTool({ ok: true, id: mesaId });
          }

          case 'siga_asignar_coordinador': {
            const uid = Number(args.usuarioId);
            const planCodigo = String(args.planCodigo ?? '').trim();
            const activo = args.activo === false ? 0 : 1;
            const plan = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
              .bind(planCodigo)
              .first<{ id: number }>();
            if (!plan) return okTool({ error: `Plan "${planCodigo}" no encontrado.` });
            await c.env.DB.prepare(
              `INSERT INTO coordinadores_carrera (usuario_id, plan_id, activo, asignado_por)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(usuario_id, plan_id) DO UPDATE SET activo = excluded.activo`,
            )
              .bind(uid, plan.id, activo, tokenRow.creado_por)
              .run();
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ASIGNAR_COORDINADOR',
              entidad: 'coordinadores_carrera',
              entidadId: `${uid}:${plan.id}`,
              detalle: { usuarioId: uid, planCodigo, activo: activo === 1 },
            });
            return okTool({ ok: true, usuarioId: uid, planCodigo, activo: activo === 1 });
          }

          case 'siga_get_organigrama': {
            const { results } = await c.env.DB.prepare(
              `SELECT id, parent_id, nombre_cargo, categoria, titular_nombre, titular_email, descripcion, orden
               FROM organigrama_cargos WHERE activo = 1 ORDER BY orden ASC, id ASC`,
            ).all();
            return okTool({ cargos: results ?? [] });
          }

          case 'siga_upsert_organigrama_cargo': {
            const nombreCargo = String(args.nombreCargo ?? '').trim();
            if (!nombreCargo) return okTool({ error: 'nombreCargo es obligatorio.' });
            if (args.id) {
              const cid = Number(args.id);
              await c.env.DB.prepare(
                `UPDATE organigrama_cargos
                 SET nombre_cargo = ?, categoria = COALESCE(?, categoria),
                     titular_nombre = ?, titular_email = ?, descripcion = ?,
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ?`,
              )
                .bind(
                  nombreCargo,
                  args.categoria ? String(args.categoria) : null,
                  args.titularNombre ? String(args.titularNombre) : null,
                  args.titularEmail ? String(args.titularEmail).trim().toLowerCase() : null,
                  args.descripcion ? String(args.descripcion) : null,
                  cid,
                )
                .run();
              return okTool({ ok: true, id: cid, updated: true });
            }
            const ins = await c.env.DB.prepare(
              `INSERT INTO organigrama_cargos (parent_id, nombre_cargo, categoria, titular_nombre, titular_email, descripcion, orden, activo)
               VALUES (?, ?, ?, ?, ?, ?, 10, 1)`,
            )
              .bind(
                args.parentId ? Number(args.parentId) : null,
                nombreCargo,
                String(args.categoria ?? 'JEFATURA'),
                args.titularNombre ? String(args.titularNombre) : null,
                args.titularEmail ? String(args.titularEmail).trim().toLowerCase() : null,
                args.descripcion ? String(args.descripcion) : null,
              )
              .run();
            const newId = Number(ins.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_ORGANIGRAMA',
              entidad: 'organigrama_cargos',
              entidadId: newId,
              detalle: { nombreCargo },
            });
            return okTool({ ok: true, id: newId });
          }

          case 'siga_delete_organigrama_cargo': {
            const cid = Number(args.id);
            const row = await c.env.DB.prepare(
              `SELECT id, parent_id, nombre_cargo FROM organigrama_cargos WHERE id = ? AND activo = 1 LIMIT 1`,
            )
              .bind(cid)
              .first<{ id: number; parent_id: number | null; nombre_cargo: string }>();
            if (!row) return okTool({ error: 'Cargo no encontrado.' });
            await c.env.DB.prepare(
              `UPDATE organigrama_cargos SET parent_id = ? WHERE parent_id = ?`,
            )
              .bind(row.parent_id, cid)
              .run();
            await c.env.DB.prepare(
              `UPDATE organigrama_cargos SET activo = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`,
            )
              .bind(cid)
              .run();
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_BAJA_ORGANIGRAMA',
              entidad: 'organigrama_cargos',
              entidadId: cid,
              detalle: { nombreCargo: row.nombre_cargo },
            });
            return okTool({ ok: true, deletedId: cid });
          }

          case 'siga_create_ventana': {
            let planId: number | null = null;
            if (args.planCodigo) {
              const p = await c.env.DB.prepare(`SELECT id FROM planes_estudio WHERE codigo = ? LIMIT 1`)
                .bind(String(args.planCodigo).trim())
                .first<{ id: number }>();
              planId = p?.id ?? null;
            }
            const ins = await c.env.DB.prepare(
              `INSERT INTO ventanas_inscripcion (nombre, tipo, plan_id, fecha_inicio, fecha_fin, activa)
               VALUES (?, ?, ?, ?, ?, ?)`,
            )
              .bind(
                String(args.nombre),
                String(args.tipo ?? 'CURSADA'),
                planId,
                String(args.fechaInicio),
                String(args.fechaFin),
                args.activa === false ? 0 : 1,
              )
              .run();
            const vid = Number(ins.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_ALTA_VENTANA',
              entidad: 'ventanas_inscripcion',
              entidadId: vid,
              detalle: { nombre: args.nombre, tipo: args.tipo },
            });
            return okTool({ ok: true, id: vid });
          }

          case 'siga_cargar_calificacion': {
            const estId = Number(args.estudianteId);
            const planCodigo = String(args.planCodigo ?? '').trim();
            const matNum = Number(args.materiaNumero);
            const instancia = String(args.instancia) as InstanciaCalificacion;
            const condicion = String(args.condicion) as CondicionCalificacion;
            const nota = args.nota !== undefined && args.nota !== null ? Number(args.nota) : null;
            const ausente = Boolean(args.ausente);

            const check = validarCalificacionRAM({ instancia, condicion, nota, ausente });
            if (!check.valido) {
              return okTool({ ok: false, error: check.errores.join(' ') });
            }

            const ic = await c.env.DB.prepare(
              `SELECT ic.id AS ic_id, p.id AS plan_id, m.id AS materia_id
               FROM inscripciones_carrera ic
               JOIN planes_estudio p ON p.id = ic.plan_id
               JOIN materias m ON m.plan_id = p.id AND m.numero = ?
               WHERE ic.estudiante_id = ? AND p.codigo = ?
               ORDER BY ic.cohorte DESC LIMIT 1`,
            )
              .bind(matNum, estId, planCodigo)
              .first<{ ic_id: number; plan_id: number; materia_id: number }>();
            if (!ic) {
              return okTool({ error: 'Inscripción a carrera o materia no encontrada para ese estudiante.' });
            }

            const snap = buildRamSnapshotForCondicion(condicion);
            const ins = await c.env.DB.prepare(
              `INSERT INTO calificaciones
               (estudiante_id, inscripcion_carrera_id, plan_id, materia_id, instancia, condicion,
                nota, ausente, fecha, observaciones, cargada_por, ram_normativa, ram_nota_min_aprobacion, ram_acredita_aprobacion)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
              .bind(
                estId,
                ic.ic_id,
                ic.plan_id,
                ic.materia_id,
                instancia,
                condicion,
                nota,
                ausente ? 1 : 0,
                args.fecha ? String(args.fecha) : new Date().toISOString().slice(0, 10),
                args.observaciones ? String(args.observaciones) : null,
                tokenRow.creado_por,
                snap.ramNormativa,
                snap.ramNotaMinAprobacion,
                snap.ramAcreditaAprobacion ? 1 : 0,
              )
              .run();
            const calId = Number(ins.meta.last_row_id);
            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_CARGA_CALIFICACION',
              entidad: 'calificaciones',
              entidadId: calId,
              detalle: { estId, planCodigo, materiaNumero: matNum, instancia, condicion, nota },
            });
            return okTool({ ok: true, id: calId, ramSnapshot: snap });
          }

          case 'siga_cargar_calificaciones_lote': {
            const planCodigo = String(args.planCodigo ?? '').trim();
            const matNum = Number(args.materiaNumero);
            const instancia = String(args.instancia) as InstanciaCalificacion;
            const fechaDefault = args.fecha ? String(args.fecha) : new Date().toISOString().slice(0, 10);
            const rawItems = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];
            if (!planCodigo || !Number.isInteger(matNum) || rawItems.length === 0) {
              return okTool({ ok: false, error: 'Faltan planCodigo, materiaNumero o items.' });
            }

            const cargadas: Array<{ estudianteId: number; calificacionId: number; condicion: string; nota: number | null }> = [];
            const errores: Array<{ estudianteId: number; error: string }> = [];

            for (const item of rawItems.slice(0, 100)) {
              const estId = Number(item.estudianteId);
              const condicion = String(item.condicion ?? '') as CondicionCalificacion;
              const nota = item.nota !== undefined && item.nota !== null ? Number(item.nota) : null;
              const ausente = Boolean(item.ausente);

              const check = validarCalificacionRAM({ instancia, condicion, nota, ausente });
              if (!check.valido) {
                errores.push({ estudianteId: estId, error: check.errores.join(' ') });
                continue;
              }

              const ic = await c.env.DB.prepare(
                `SELECT ic.id AS ic_id, p.id AS plan_id, m.id AS materia_id
                 FROM inscripciones_carrera ic
                 JOIN planes_estudio p ON p.id = ic.plan_id
                 JOIN materias m ON m.plan_id = p.id AND m.numero = ?
                 WHERE ic.estudiante_id = ? AND LOWER(p.codigo) = LOWER(?)
                 ORDER BY ic.cohorte DESC LIMIT 1`,
              )
                .bind(matNum, estId, planCodigo)
                .first<{ ic_id: number; plan_id: number; materia_id: number }>();

              if (!ic) {
                errores.push({
                  estudianteId: estId,
                  error: `No tiene inscripción en el plan ${planCodigo} o materia #${matNum} inexistente.`,
                });
                continue;
              }

              const snap = buildRamSnapshotForCondicion(condicion);
              const ins = await c.env.DB.prepare(
                `INSERT INTO calificaciones
                 (estudiante_id, inscripcion_carrera_id, plan_id, materia_id, instancia, condicion,
                  nota, ausente, fecha, observaciones, cargada_por, ram_normativa, ram_nota_min_aprobacion, ram_acredita_aprobacion)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
                .bind(
                  estId,
                  ic.ic_id,
                  ic.plan_id,
                  ic.materia_id,
                  instancia,
                  condicion,
                  nota,
                  ausente ? 1 : 0,
                  fechaDefault,
                  item.observaciones ? String(item.observaciones) : null,
                  tokenRow.creado_por,
                  snap.ramNormativa,
                  snap.ramNotaMinAprobacion,
                  snap.ramAcreditaAprobacion ? 1 : 0,
                )
                .run();
              cargadas.push({
                estudianteId: estId,
                calificacionId: Number(ins.meta.last_row_id),
                condicion,
                nota,
              });
            }

            await writeMcpAudit(c.env.DB, {
              usuarioId: tokenRow.creado_por,
              tokenName: tokenRow.nombre,
              accion: 'MCP_CARGA_CALIFICACIONES_LOTE',
              entidad: 'calificaciones',
              entidadId: matNum,
              detalle: { planCodigo, matNum, instancia, cargadas: cargadas.length, errores: errores.length },
            });

            return okTool({
              ok: errores.length === 0,
              cargadasCount: cargadas.length,
              erroresCount: errores.length,
              cargadas,
              errores,
            });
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
              return {
                ok: false,
                code: -32003,
                message: 'Solo un token con rol ADMIN puede borrar otros tokens.',
              };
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
            return { ok: false, code: -32601, message: 'Tool no implementada.' };
        }
  } catch (err) {
    return {
      ok: false,
      code: -32000,
      message: err instanceof Error ? err.message : 'Error ejecutando tool MCP.',
    };
  }
}

export async function executeMcpToolForUser(
  c: AppContext,
  user: { userId: number; email: string; rol: RolUsuario },
  roles: RolUsuario[],
  perms: Set<PermisoCodigo>,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const toolDef = MCP_TOOLS.find((t) => t.name === toolName);
  if (!toolDef) {
    return { ok: false, error: `Acción MCP desconocida: ${toolName}` };
  }
  if (!isMcpToolAllowedForUser(toolDef, roles, perms, true)) {
    return {
      ok: false,
      error: `Permiso denegado: tu cuenta (${user.email}) no tiene habilitada la acción "${toolName}".`,
    };
  }
  const virtualToken: DbMcpTokenRow = {
    id: -1,
    nombre: `gemini-chat:${user.email}`,
    token_prefix: 'gemini_session',
    token_hash: 'session',
    rol: roles.includes('ADMIN')
      ? 'ADMIN'
      : roles.includes('SECRETARIA')
        ? 'SECRETARIA'
        : 'AUDITORIA',
    scopes_json: '[]',
    expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
    revoked_at: null,
    last_used_at: null,
    creado_por: user.userId,
    created_at: new Date().toISOString(),
  };
  const res = await runMcpToolHandler(c, virtualToken, toolName, args);
  if (!res.ok) return { ok: false, error: res.message };
  return { ok: true, data: res.data };
}

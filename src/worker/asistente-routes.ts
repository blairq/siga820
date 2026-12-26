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
import { checkAsistenteDailyQuota, getRateLimitConfig } from './rate-limit';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash';

const DIA_SEMANA_NOMBRE: Record<number, string> = {
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado',
  7: 'Domingo',
};

const DOCS_LEGAJO_OBLIGATORIOS = [
  'DNI_FRENTE',
  'DNI_DORSO',
  'TITULO_SECUNDARIO',
  'PARTIDA_NACIMIENTO',
  'CERTIFICADO_MEDICO',
] as const;

export interface PersonalizedUserContext {
  contextBlock: string;
  summaryBadges: string[];
}

export async function buildPersonalizedUserContext(
  db: Env['DB'],
  user: { userId: number; nombre: string; email: string; rol: string },
  roles: string[],
): Promise<PersonalizedUserContext> {
  const sections: string[] = [];
  const summaryBadges: string[] = [];

  // Fecha y hora actual en Argentina
  const nowAr = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  sections.push(
    `=== PERFIL DEL USUARIO AUTENTICADO ===\n` +
      `Fecha y hora actual (Trelew, Chubut): ${nowAr}\n` +
      `Nombre: ${user.nombre}\n` +
      `Email: ${user.email}\n` +
      `Roles activos: ${roles.join(', ')}`,
  );

  // 1. Cargos institucionales en Organigrama
  try {
    const cargosRes = await db
      .prepare(
        `SELECT oc.nombre_cargo, oc.categoria, p.nombre_corto AS plan_nombre
         FROM organigrama_cargos oc
         LEFT JOIN planes_estudio p ON p.id = oc.plan_id
         WHERE oc.activo = 1
           AND (oc.usuario_id = ? OR LOWER(oc.titular_email) = LOWER(?))
         ORDER BY oc.orden ASC`,
      )
      .bind(user.userId, user.email)
      .all<{ nombre_cargo: string; categoria: string; plan_nombre: string | null }>();
    const cargos = cargosRes.results ?? [];
    if (cargos.length > 0) {
      const lines = cargos.map(
        (c) => `- ${c.nombre_cargo} (${c.categoria})${c.plan_nombre ? ` · Carrera: ${c.plan_nombre}` : ''}`,
      );
      sections.push(`=== CARGOS EN EL ORGANIGRAMA ===\n${lines.join('\n')}`);
      summaryBadges.push(`Cargo: ${cargos[0].nombre_cargo}`);
    }
  } catch {
    // Tabla opcional en entornos antiguos
  }

  // 2. Perfil de ESTUDIANTE (carreras, legajo, cursadas + horarios, calificaciones, mesas de final)
  try {
    const est = await db
      .prepare(
        `SELECT id, dni, apellido, nombre, email_contacto, telefono, condicion_ingreso
         FROM estudiantes
         WHERE usuario_id = ?
         LIMIT 1`,
      )
      .bind(user.userId)
      .first<{
        id: number;
        dni: string;
        apellido: string;
        nombre: string;
        email_contacto: string | null;
        telefono: string | null;
        condicion_ingreso: string;
      }>();

    if (est) {
      const [carrerasRes, docsRes, cursadasRes, califRes, finalesRes] = await Promise.all([
        db
          .prepare(
            `SELECT ic.id, ic.cohorte, ic.estado, ic.legajo_interno, p.codigo, p.nombre_corto
             FROM inscripciones_carrera ic
             JOIN planes_estudio p ON p.id = ic.plan_id
             WHERE ic.estudiante_id = ?
             ORDER BY ic.cohorte DESC`,
          )
          .bind(est.id)
          .all<{
            id: number;
            cohorte: number;
            estado: string;
            legajo_interno: string | null;
            codigo: string;
            nombre_corto: string;
          }>(),
        db
          .prepare(
            `SELECT tipo, estado_validacion AS estado, nombre_archivo, created_at
             FROM documentos_estudiante
             WHERE estudiante_id = ?
             ORDER BY created_at DESC`,
          )
          .bind(est.id)
          .all<{ tipo: string; estado: string; nombre_archivo: string; created_at: string }>(),
        db
          .prepare(
            `SELECT ic.catedra_id, ic.ciclo_lectivo, ic.estado,
                    c.comision, c.cuatrimestre, c.horario, c.aula,
                    m.numero AS mat_num, m.anio AS mat_anio, m.nombre AS mat_nombre,
                    p.nombre_corto AS plan_nombre
             FROM inscripciones_cursada ic
             JOIN catedras c ON c.id = ic.catedra_id
             JOIN materias m ON m.id = ic.materia_id
             JOIN planes_estudio p ON p.id = c.plan_id
             WHERE ic.estudiante_id = ? AND ic.estado != 'BAJA'
             ORDER BY ic.ciclo_lectivo DESC, m.anio ASC, m.numero ASC
             LIMIT 25`,
          )
          .bind(est.id)
          .all<{
            catedra_id: number;
            ciclo_lectivo: number;
            estado: string;
            comision: string;
            cuatrimestre: string;
            horario: string | null;
            aula: string | null;
            mat_num: number;
            mat_anio: number;
            mat_nombre: string;
            plan_nombre: string;
          }>(),
        db
          .prepare(
            `SELECT cal.instancia, cal.condicion, cal.nota, cal.ausente, cal.fecha,
                    m.numero AS mat_num, m.nombre AS mat_nombre, p.nombre_corto AS plan_nombre
             FROM calificaciones cal
             JOIN materias m ON m.id = cal.materia_id
             JOIN planes_estudio p ON p.id = cal.plan_id
             WHERE cal.estudiante_id = ?
             ORDER BY COALESCE(cal.fecha, cal.created_at) DESC
             LIMIT 35`,
          )
          .bind(est.id)
          .all<{
            instancia: string;
            condicion: string;
            nota: number | null;
            ausente: number;
            fecha: string | null;
            mat_num: number;
            mat_nombre: string;
            plan_nombre: string;
          }>(),
        db
          .prepare(
            `SELECT inf.condicion_mesa, inf.estado,
                    mf.llamado, mf.fecha, mf.hora, mf.aula, mf.estado AS mesa_estado,
                    m.nombre AS mat_nombre, p.nombre_corto AS plan_nombre
             FROM inscripciones_final inf
             JOIN mesas_final mf ON mf.id = inf.mesa_final_id
             JOIN materias m ON m.id = inf.materia_id
             JOIN planes_estudio p ON p.id = mf.plan_id
             WHERE inf.estudiante_id = ? AND inf.estado != 'BAJA'
             ORDER BY mf.fecha DESC
             LIMIT 15`,
          )
          .bind(est.id)
          .all<{
            condicion_mesa: string;
            estado: string;
            llamado: string;
            fecha: string;
            hora: string | null;
            aula: string | null;
            mesa_estado: string;
            mat_nombre: string;
            plan_nombre: string;
          }>(),
      ]);

      const carreras = carrerasRes.results ?? [];
      const docs = docsRes.results ?? [];
      const cursadas = cursadasRes.results ?? [];
      const califs = califRes.results ?? [];
      const finales = finalesRes.results ?? [];

      // Horarios estructurados de las cátedras que cursa
      const horariosByCatedra = new Map<number, string[]>();
      if (cursadas.length > 0) {
        try {
          const catIds = cursadas.map((c) => c.catedra_id);
          const placeholders = catIds.map(() => '?').join(',');
          const hRes = await db
            .prepare(
              `SELECT catedra_id, dia_semana, hora_inicio, hora_fin, aula
               FROM catedra_horarios
               WHERE catedra_id IN (${placeholders})
               ORDER BY dia_semana ASC, hora_inicio ASC`,
            )
            .bind(...catIds)
            .all<{
              catedra_id: number;
              dia_semana: number;
              hora_inicio: string;
              hora_fin: string;
              aula: string | null;
            }>();
          for (const h of hRes.results ?? []) {
            const arr = horariosByCatedra.get(h.catedra_id) ?? [];
            arr.push(
              `${DIA_SEMANA_NOMBRE[h.dia_semana] ?? `Día ${h.dia_semana}`} ${h.hora_inicio}-${h.hora_fin}${h.aula ? ` (${h.aula})` : ''}`,
            );
            horariosByCatedra.set(h.catedra_id, arr);
          }
        } catch {
          // catedra_horarios opcional
        }
      }

      const estLines: string[] = [
        `=== PERFIL ESTUDIANTE ===`,
        `Estudiante: ${est.apellido}, ${est.nombre} · DNI: ${est.dni} · Condición ingreso: ${est.condicion_ingreso}`,
        `Contacto cargado: email=${est.email_contacto || 'sin cargar'}, teléfono=${est.telefono || 'sin cargar'}`,
      ];

      if (carreras.length > 0) {
        estLines.push(
          `Carreras inscriptas (${carreras.length}):\n` +
            carreras
              .map(
                (c) =>
                  `- ${c.nombre_corto} (${c.codigo}) · Cohorte ${c.cohorte} · Estado: ${c.estado}${c.legajo_interno ? ` · Legajo: ${c.legajo_interno}` : ''}`,
              )
              .join('\n'),
        );
        summaryBadges.push(
          carreras.length === 1 ? carreras[0].nombre_corto : `${carreras.length} carreras`,
        );
      }

      // Estado del legajo documental
      const bestStateByType = new Map<string, string>();
      for (const d of docs) {
        const prev = bestStateByType.get(d.tipo);
        if (!prev || d.estado === 'APROBADO') bestStateByType.set(d.tipo, d.estado);
      }
      const aprobadosOblig = DOCS_LEGAJO_OBLIGATORIOS.filter(
        (t) => bestStateByType.get(t) === 'APROBADO',
      ).length;
      const faltantesOblig = DOCS_LEGAJO_OBLIGATORIOS.filter((t) => !bestStateByType.has(t));
      estLines.push(
        `Documentación del legajo (${docs.length} archivo(s) subidos; ${aprobadosOblig}/${DOCS_LEGAJO_OBLIGATORIOS.length} obligatorios aprobados):` +
          (docs.length > 0
            ? '\n' +
              Array.from(bestStateByType.entries())
                .map(([tipo, estado]) => `- ${tipo}: ${estado}`)
                .join('\n')
            : ' Ningún documento cargado todavía.') +
          (faltantesOblig.length > 0 ? `\nFaltantes obligatorios: ${faltantesOblig.join(', ')}` : ''),
      );
      summaryBadges.push(`Legajo ${aprobadosOblig}/${DOCS_LEGAJO_OBLIGATORIOS.length}`);

      if (cursadas.length > 0) {
        estLines.push(
          `Cursadas y horarios (${cursadas.length}):\n` +
            cursadas
              .map((c) => {
                const hs = horariosByCatedra.get(c.catedra_id);
                const horarioTxt = hs?.length
                  ? hs.join(' / ')
                  : c.horario || 'sin horario cargado';
                return `- [${c.plan_nombre}] ${c.mat_anio}° Año · ${c.mat_nombre} (Com. ${c.comision}, Ciclo ${c.ciclo_lectivo}, ${c.estado}) · Horario: ${horarioTxt}${c.aula ? ` · Aula: ${c.aula}` : ''}`;
              })
              .join('\n'),
        );
        summaryBadges.push(`${cursadas.length} cursada(s)`);
      }

      if (califs.length > 0) {
        const notasNum = califs
          .filter((c) => typeof c.nota === 'number' && !c.ausente)
          .map((c) => c.nota as number);
        const prom =
          notasNum.length > 0
            ? (notasNum.reduce((a, b) => a + b, 0) / notasNum.length).toFixed(2)
            : 'N/A';
        const aprobadas = califs.filter((c) =>
          ['Promocionada', 'Final', 'Equivalencia'].includes(c.condicion),
        ).length;
        estLines.push(
          `Calificaciones registradas (${califs.length} recientes · ${aprobadas} aprobadas/promocionadas · Promedio: ${prom}):\n` +
            califs
              .slice(0, 20)
              .map(
                (c) =>
                  `- ${c.mat_nombre} (${c.instancia}): ${c.condicion}${c.nota !== null ? ` · Nota ${c.nota}` : ''}${c.ausente ? ' (Ausente)' : ''}${c.fecha ? ` · ${c.fecha}` : ''}`,
              )
              .join('\n'),
        );
      }

      if (finales.length > 0) {
        estLines.push(
          `Mesas de examen final inscriptas (${finales.length}):\n` +
            finales
              .map(
                (f) =>
                  `- ${f.mat_nombre} (${f.plan_nombre}) · ${f.llamado} · Fecha: ${f.fecha}${f.hora ? ` ${f.hora}` : ''}${f.aula ? ` · Aula: ${f.aula}` : ''} · Condición: ${f.condicion_mesa} · Estado: ${f.estado}`,
              )
              .join('\n'),
        );
      }

      sections.push(estLines.join('\n'));
    }
  } catch {
    // Continuar sin bloquear el asistente
  }

  // 3. Perfil de DOCENTE (cátedras que dicta, horarios, inscriptos, mesas donde es tribunal)
  try {
    const doc = await db
      .prepare(
        `SELECT id, dni, apellido, nombre, titulo_habilitante, horario_consulta, classroom_code
         FROM docentes_perfil
         WHERE usuario_id = ?
         LIMIT 1`,
      )
      .bind(user.userId)
      .first<{
        id: number;
        dni: string | null;
        apellido: string;
        nombre: string;
        titulo_habilitante: string | null;
        horario_consulta: string | null;
        classroom_code: string | null;
      }>();

    if (doc) {
      const [catsRes, mesasRes] = await Promise.all([
        db
          .prepare(
            `SELECT c.id AS catedra_id, c.ciclo_lectivo, c.cuatrimestre, c.comision, c.horario, c.aula, c.activa,
                    cd.rol_en_catedra,
                    m.numero AS mat_num, m.anio AS mat_anio, m.nombre AS mat_nombre,
                    p.nombre_corto AS plan_nombre,
                    (SELECT COUNT(*) FROM inscripciones_cursada ic WHERE ic.catedra_id = c.id AND ic.estado != 'BAJA') AS inscriptos
             FROM catedra_docentes cd
             JOIN catedras c ON c.id = cd.catedra_id
             JOIN materias m ON m.id = c.materia_id
             JOIN planes_estudio p ON p.id = c.plan_id
             WHERE cd.docente_perfil_id = ?
             ORDER BY c.activa DESC, c.ciclo_lectivo DESC, m.anio ASC, m.numero ASC
             LIMIT 25`,
          )
          .bind(doc.id)
          .all<{
            catedra_id: number;
            ciclo_lectivo: number;
            cuatrimestre: string;
            comision: string;
            horario: string | null;
            aula: string | null;
            activa: number;
            rol_en_catedra: string;
            mat_num: number;
            mat_anio: number;
            mat_nombre: string;
            plan_nombre: string;
            inscriptos: number;
          }>(),
        db
          .prepare(
            `SELECT mf.id, mf.llamado, mf.fecha, mf.hora, mf.aula, mf.estado,
                    m.nombre AS mat_nombre, p.nombre_corto AS plan_nombre,
                    (SELECT COUNT(*) FROM inscripciones_final inf WHERE inf.mesa_final_id = mf.id AND inf.estado != 'BAJA') AS inscriptos
             FROM mesas_final mf
             JOIN materias m ON m.id = mf.materia_id
             JOIN planes_estudio p ON p.id = mf.plan_id
             WHERE mf.estado = 'ABIERTA'
               AND (
                 mf.presidente_id = ? OR mf.vocal1_id = ? OR mf.vocal2_id = ?
                 OR mf.materia_id IN (
                   SELECT c2.materia_id FROM catedra_docentes cd2 JOIN catedras c2 ON c2.id = cd2.catedra_id WHERE cd2.docente_perfil_id = ?
                 )
               )
             ORDER BY mf.fecha ASC
             LIMIT 15`,
          )
          .bind(doc.id, doc.id, doc.id, doc.id)
          .all<{
            id: number;
            llamado: string;
            fecha: string;
            hora: string | null;
            aula: string | null;
            estado: string;
            mat_nombre: string;
            plan_nombre: string;
            inscriptos: number;
          }>(),
      ]);

      const cats = catsRes.results ?? [];
      const mesas = mesasRes.results ?? [];

      const horariosByCatedra = new Map<number, string[]>();
      if (cats.length > 0) {
        try {
          const catIds = cats.map((c) => c.catedra_id);
          const placeholders = catIds.map(() => '?').join(',');
          const hRes = await db
            .prepare(
              `SELECT catedra_id, dia_semana, hora_inicio, hora_fin, aula
               FROM catedra_horarios
               WHERE catedra_id IN (${placeholders})
               ORDER BY dia_semana ASC, hora_inicio ASC`,
            )
            .bind(...catIds)
            .all<{
              catedra_id: number;
              dia_semana: number;
              hora_inicio: string;
              hora_fin: string;
              aula: string | null;
            }>();
          for (const h of hRes.results ?? []) {
            const arr = horariosByCatedra.get(h.catedra_id) ?? [];
            arr.push(
              `${DIA_SEMANA_NOMBRE[h.dia_semana] ?? `Día ${h.dia_semana}`} ${h.hora_inicio}-${h.hora_fin}${h.aula ? ` (${h.aula})` : ''}`,
            );
            horariosByCatedra.set(h.catedra_id, arr);
          }
        } catch {
          // opcional
        }
      }

      const docLines: string[] = [
        `=== PERFIL DOCENTE ===`,
        `Docente: ${doc.apellido}, ${doc.nombre}${doc.titulo_habilitante ? ` · Título: ${doc.titulo_habilitante}` : ''}${doc.horario_consulta ? ` · Horario de consulta: ${doc.horario_consulta}` : ''}`,
      ];

      if (cats.length > 0) {
        docLines.push(
          `Cátedras asignadas (${cats.length}):\n` +
            cats
              .map((c) => {
                const hs = horariosByCatedra.get(c.catedra_id);
                const horarioTxt = hs?.length
                  ? hs.join(' / ')
                  : c.horario || 'sin horario cargado';
                return `- [ID ${c.catedra_id}] ${c.mat_nombre} (${c.plan_nombre}, ${c.mat_anio}° Año, Com. ${c.comision}, Ciclo ${c.ciclo_lectivo}) · Rol: ${c.rol_en_catedra} · Inscriptos: ${c.inscriptos} · Horario: ${horarioTxt}${c.aula ? ` · Aula: ${c.aula}` : ''}`;
              })
              .join('\n'),
        );
        summaryBadges.push(`${cats.length} cátedra(s)`);
      }

      if (mesas.length > 0) {
        docLines.push(
          `Mesas de final abiertas vinculadas (${mesas.length}):\n` +
            mesas
              .map(
                (m) =>
                  `- [Mesa #${m.id}] ${m.mat_nombre} (${m.plan_nombre}) · ${m.llamado} · Fecha: ${m.fecha}${m.hora ? ` ${m.hora}` : ''}${m.aula ? ` · Aula: ${m.aula}` : ''} · Inscriptos: ${m.inscriptos}`,
              )
              .join('\n'),
        );
        summaryBadges.push(`${mesas.length} mesa(s) abierta(s)`);
      }

      sections.push(docLines.join('\n'));
    }
  } catch {
    // Continuar sin bloquear el asistente
  }

  // 4. Contexto institucional resumido para gestión (ADMIN / SECRETARIA / AUDITORIA)
  if (roles.some((r) => r === 'ADMIN' || r === 'SECRETARIA' || r === 'AUDITORIA')) {
    try {
      const [estCount, docCount, catCount, mesasCount, docsPend] = await Promise.all([
        db.prepare(`SELECT COUNT(*) AS n FROM estudiantes`).first<{ n: number }>(),
        db.prepare(`SELECT COUNT(*) AS n FROM docentes_perfil`).first<{ n: number }>(),
        db.prepare(`SELECT COUNT(*) AS n FROM catedras WHERE activa = 1`).first<{ n: number }>(),
        db.prepare(`SELECT COUNT(*) AS n FROM mesas_final WHERE estado = 'ABIERTA'`).first<{ n: number }>(),
        db.prepare(`SELECT COUNT(*) AS n FROM documentos_estudiante WHERE estado_validacion = 'PENDIENTE'`).first<{ n: number }>(),
      ]);
      sections.push(
        `=== RESUMEN INSTITUCIONAL EN VIVO ===\n` +
          `Estudiantes registrados: ${estCount?.n ?? 0} · Docentes: ${docCount?.n ?? 0} · Cátedras activas: ${catCount?.n ?? 0} · Mesas de final abiertas: ${mesasCount?.n ?? 0} · Documentos de legajo pendientes de revisión: ${docsPend?.n ?? 0}`,
      );
      if (summaryBadges.length === 0) {
        summaryBadges.push(`Contexto institucional (${estCount?.n ?? 0} est.)`);
      }
    } catch {
      // opcional
    }
  }

  return {
    contextBlock: sections.join('\n\n'),
    summaryBadges,
  };
}

export const AVAILABLE_GEMINI_MODELS = [
  {
    id: 'gemini-3.5-flash',
    nombre: 'Gemini 3.5 Flash',
    descripcion: 'Mejor equilibrio velocidad, razonamiento y uso de herramientas MCP (Recomendado).',
  },
  {
    id: 'gemini-3.5-flash-lite',
    nombre: 'Gemini 3.5 Flash-Lite',
    descripcion: 'Ultra rápido y económico; ideal para consultas frecuentes y mayor cupo diario.',
  },
  {
    id: 'gemini-pro-latest',
    nombre: 'Gemini Pro (Latest)',
    descripcion: 'Máxima capacidad de razonamiento para consultas complejas y análisis normativos.',
  },
] as const;

const imageAttachmentSchema = z.object({
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']),
  dataBase64: z.string().min(16).max(7_000_000), // ~5 MB binarios máx (imágenes o PDF escaneado)
  name: z.string().trim().max(120).optional(),
});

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
  attachments: z.array(imageAttachmentSchema).max(2).optional(),
  model: z.string().trim().max(80).optional(),
  currentRoute: z.string().trim().max(120).optional(),
});

function validateImageBase64Magic(mimeType: string, rawB64: string): { ok: boolean; error?: string } {
  const clean = rawB64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(clean)) {
    return { ok: false, error: 'Imagen en formato base64 inválido.' };
  }
  const approxBytes = Math.floor((clean.length * 3) / 4);
  const maxBytes = mimeType === 'application/pdf' ? 5 * 1024 * 1024 : 4 * 1024 * 1024;
  if (approxBytes > maxBytes) {
    return {
      ok: false,
      error: `El archivo supera el límite máximo de ${mimeType === 'application/pdf' ? '5' : '4'} MB.`,
    };
  }
  try {
    const head = atob(clean.slice(0, 24));
    const b = Array.from(head, (ch) => ch.charCodeAt(0));
    if (mimeType === 'application/pdf' && !(b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d)) {
      return { ok: false, error: 'El archivo no tiene firma binaria PDF (%PDF-) válida.' };
    }
    if (mimeType === 'image/png' && !(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) {
      return { ok: false, error: 'El archivo no tiene firma binaria PNG válida.' };
    }
    if (mimeType === 'image/jpeg' && !(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) {
      return { ok: false, error: 'El archivo no tiene firma binaria JPEG válida.' };
    }
    if (
      mimeType === 'image/webp' &&
      !(b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    ) {
      return { ok: false, error: 'El archivo no tiene firma binaria WEBP válida.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'No se pudo decodificar la imagen adjunta.' };
  }
}

function buildAccessibleRoutesHint(roles: string[], permisos: ReadonlySet<string>): string {
  const has = (p: string) => permisos.has(p);
  const routes: Array<{ ruta: string; nombre: string }> = [
    { ruta: '/organigrama', nombre: 'Organigrama Institucional' },
  ];
  if (has('trayectoria:ver_propia')) {
    routes.push(
      { ruta: '/mapa', nombre: 'Mi Mapa de Correlatividades y Trayectoria' },
      { ruta: '/inscripciones', nombre: 'Inscripción a Cursadas y Finales' },
      { ruta: '/calendario', nombre: 'Mi Calendario Unificado' },
      { ruta: '/documentacion', nombre: 'Documentación Institucional y de Cátedra' },
      { ruta: '/legajo', nombre: 'Mi Legajo Digital (Subir DNI, Título, Certificado)' },
      { ruta: '/constancia', nombre: 'Emitir Constancia de Materias Aprobadas' },
    );
  }
  if (has('catedras:ver') || roles.includes('DOCENTE')) {
    routes.push(
      { ruta: '/mis-catedras', nombre: 'Mis Cátedras, Alumnos y Carga de Notas' },
      { ruta: '/privacidad', nombre: 'Mi Perfil y Privacidad Docente' },
    );
  }
  if (has('estudiantes:gestionar') || has('trayectoria:ver_todos')) {
    routes.push({ ruta: '/estudiantes', nombre: 'Bedelía y Padrón de Estudiantes' });
  }
  if (has('documentos:validar') || has('documentos:ver_todos')) {
    routes.push({ ruta: '/validar-pdfs', nombre: 'Validación de Documentos del Legajo' });
  }
  if (has('mesas:gestionar') || has('actas_final:cargar')) {
    routes.push({ ruta: '/mesas', nombre: 'Mesas de Examen Final y Actas Escaneadas' });
  }
  if (has('planes:ver')) {
    routes.push({ ruta: '/planes', nombre: 'Planes de Estudio DCI y Organigrama de Materias' });
  }
  if (has('catedras:administrar')) {
    routes.push(
      { ruta: '/catedras', nombre: 'ABM de Cátedras y Docentes' },
      { ruta: '/catedras/calendario', nombre: 'Calendario Maestro y Conflictos de Aulas' },
      { ruta: '/catedras/aulas', nombre: 'Aulas, Edificios y Vista 3D Voxel' },
      { ruta: '/catedras/roles', nombre: 'Roles de Cátedra' },
    );
  }
  if (has('programas:gestionar')) {
    routes.push({ ruta: '/programas', nombre: 'Gestión de Programas de Materias' });
  }
  if (has('doc_institucional:gestionar')) {
    routes.push({ ruta: '/doc_institucional', nombre: 'Gestión de Documentación Institucional' });
  }
  if (has('doc_academica:gestionar')) {
    routes.push({ ruta: '/doc_academica', nombre: 'Gestión de Documentación Académica' });
  }
  if (has('calendario_academico:gestionar')) {
    routes.push({ ruta: '/calendario_academico', nombre: 'Gestión del Calendario Académico' });
  }
  if (has('estadisticas:ver')) {
    routes.push({ ruta: '/resumen', nombre: 'Resumen y Estadísticas Institucionales' });
  }
  if (has('usuarios:gestionar')) {
    routes.push({ ruta: '/usuarios', nombre: 'Usuarios, Roles Múltiples y Permisos Individuales' });
  }
  if (has('rbac:gestionar')) {
    routes.push({ ruta: '/rbac', nombre: 'Matriz de Permisos RBAC' });
  }
  if (has('sistema:seed_y_backup')) {
    routes.push(
      { ruta: '/seed', nombre: 'Carga de Seed Data e Importador Inteligente de Planillas' },
      { ruta: '/backups', nombre: 'Respaldos y Backups' },
    );
  }
  if (roles.includes('ADMIN')) {
    routes.push(
      { ruta: '/setup', nombre: 'Setup, Google Drive / FUSE y Logs' },
      { ruta: '/avanzado', nombre: 'Avanzado (Asistente Gemini, Modelos y Rate Limit)' },
      { ruta: '/mcp', nombre: 'Tokens MCP / Antigravity' },
    );
  }
  const unique = Array.from(new Map(routes.map((r) => [r.ruta, r])).values());
  return unique.map((r) => `- ${r.ruta} → ${r.nombre}`).join('\n');
}

async function ensureAsistenteTables(db: Env['DB']): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS asistente_conversaciones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        titulo TEXT NOT NULL,
        modelo TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
        procesando INTEGER NOT NULL DEFAULT 0,
        procesando_desde TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
  for (const colDef of ['procesando INTEGER NOT NULL DEFAULT 0', 'procesando_desde TEXT']) {
    try {
      await db.prepare(`ALTER TABLE asistente_conversaciones ADD COLUMN ${colDef}`).run();
    } catch {
      // Ya existe la columna
    }
  }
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
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS asistente_uso_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario_id INTEGER,
        modelo TEXT NOT NULL,
        origen TEXT NOT NULL DEFAULT 'chat',
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
  await db
    .prepare(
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
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS asistente_scan_sessions (
        token TEXT PRIMARY KEY,
        usuario_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'WAITING',
        mime_type TEXT,
        nombre_archivo TEXT,
        data_base64 TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      )`,
    )
    .run();
}

async function logAsistenteUsage(
  db: Env['DB'],
  usuarioId: number | null,
  modelo: string,
  origen: string,
  usage?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number },
): Promise<void> {
  try {
    await ensureAsistenteTables(db);
    await db
      .prepare(
        `INSERT INTO asistente_uso_log (usuario_id, modelo, origen, prompt_tokens, output_tokens, total_tokens)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        usuarioId,
        modelo,
        origen,
        Number(usage?.promptTokenCount ?? 0),
        Number(usage?.candidatesTokenCount ?? 0),
        Number(usage?.totalTokenCount ?? 0),
      )
      .run();
  } catch {
    // Telemetría best-effort
  }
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

const TEST_RED_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGO4o6ZGEmIY1TCqYfhqAAATqigQ9JeO5gAAAABJRU5ErkJggg==';

const MODEL_ID_REGEX = /^(gemini|gemma)-[a-z0-9._-]{2,64}$/i;

const saveGeminiModelSchema = z.object({
  model: z.string().trim().regex(MODEL_ID_REGEX, 'ID de modelo Gemini inválido.'),
});

const geminiTestStepSchema = z.object({
  model: z.string().trim().regex(MODEL_ID_REGEX).optional(),
  step: z.enum(['conexion', 'json_planilla', 'imagen', 'herramientas_mcp', 'contexto_ram']),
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
      const [personalized, rlCfg] = await Promise.all([
        buildPersonalizedUserContext(c.env.DB, user, eff.roles),
        getRateLimitConfig(c.env.DB),
      ]);
      return c.json({
        configured,
        model: c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
        availableModels: AVAILABLE_GEMINI_MODELS,
        canConfigureInUi: Boolean(c.env.SYSTEM_OPS?.saveGeminiApiKey),
        userRoles: eff.roles,
        allowedActionsCount: allowedTools.length,
        canUseChat: eff.permisos.has('asistente:usar'),
        canUploadImages: eff.permisos.has('asistente:subir_imagenes'),
        canExportFiles: eff.permisos.has('asistente:exportar_archivos'),
        debugTools: Boolean(rlCfg.assistantDebugTools && eff.roles.includes('ADMIN')),
        profileSummary: personalized.summaryBadges,
      });
    },
  );

  // GET /api/asistente/conversaciones — Lista el historial del usuario autenticado
  app.get('/api/asistente/conversaciones', requirePermission('asistente:usar'), async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const user = c.get('user')!;
    const rows = await c.env.DB.prepare(
      `SELECT c.id, c.titulo, c.modelo, c.procesando, c.procesando_desde, c.created_at, c.updated_at,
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
        procesando: number | null;
        procesando_desde: string | null;
        created_at: string;
        updated_at: string;
        mensajes_count: number;
      }>();

    const fiveMinAgo = Date.now() - 5 * 60 * 1000;
    return c.json({
      conversaciones: (rows.results ?? []).map((r) => {
        const procFresh =
          Number(r.procesando ?? 0) === 1 &&
          (!r.procesando_desde || Date.parse(r.procesando_desde) > fiveMinAgo);
        return {
          id: r.id,
          titulo: r.titulo,
          modelo: r.modelo,
          procesando: procFresh,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          mensajesCount: Number(r.mensajes_count ?? 0),
        };
      }),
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
      `SELECT id, titulo, modelo, procesando, procesando_desde, created_at, updated_at
       FROM asistente_conversaciones
       WHERE id = ? AND usuario_id = ?`,
    )
      .bind(id, user.userId)
      .first<{
        id: number;
        titulo: string;
        modelo: string;
        procesando: number | null;
        procesando_desde: string | null;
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

    const fiveMinAgo = Date.now() - 5 * 60 * 1000;
    const procFresh =
      Number(conv.procesando ?? 0) === 1 &&
      (!conv.procesando_desde || Date.parse(conv.procesando_desde) > fiveMinAgo);

    return c.json({
      conversacion: {
        id: conv.id,
        titulo: conv.titulo,
        modelo: conv.modelo,
        procesando: procFresh,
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

  // GET /api/asistente/archivos/:id — Descarga segura de Excel/CSV/Word/PDF generado por el Asistente
  app.get(
    '/api/asistente/archivos/:id',
    requirePermission('asistente:exportar_archivos'),
    async (c) => {
      await ensureAsistenteTables(c.env.DB);
      // Purga perezosa de archivos vencidos (> 2h)
      await c.env.DB.prepare(
        `DELETE FROM asistente_archivos WHERE created_at < datetime('now', '-2 hours')`,
      ).run();
      const user = c.get('user')!;
      const id = String(c.req.param('id') || '').trim();
      if (!/^[a-z0-9_-]{6,40}$/i.test(id)) {
        return c.json({ error: 'ID de archivo inválido.' }, 400);
      }
      const row = await c.env.DB.prepare(
        `SELECT nombre_archivo, mime_type, contenido_base64
         FROM asistente_archivos
         WHERE id = ? AND usuario_id = ?`,
      )
        .bind(id, user.userId)
        .first<{ nombre_archivo: string; mime_type: string; contenido_base64: string }>();
      if (!row) {
        return c.json({ error: 'Archivo no encontrado o vencido (disponible 2 horas).' }, 404);
      }

      const binStr = atob(row.contenido_base64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      const safeName = row.nombre_archivo.replace(/["\r\n]/g, '_');
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': row.mime_type,
          'Content-Disposition': `attachment; filename="${safeName}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        },
      });
    },
  );

  // =========================================================================
  // Puente efímero de escaneo móvil por QR (TTL 10 min, un solo uso)
  // =========================================================================
  app.post(
    '/api/asistente/scan-session',
    requirePermission('asistente:subir_imagenes'),
    async (c) => {
      await ensureAsistenteTables(c.env.DB);
      const user = c.get('user')!;
      // Limpiar sesiones vencidas o ya consumidas
      await c.env.DB.prepare(
        `DELETE FROM asistente_scan_sessions
         WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
            OR status = 'CONSUMED'`,
      ).run();

      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      const token = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');

      await c.env.DB.prepare(
        `INSERT INTO asistente_scan_sessions (token, usuario_id, status, expires_at)
         VALUES (?, ?, 'WAITING', ?)`,
      )
        .bind(token, user.userId, expiresAt)
        .run();

      return c.json({
        ok: true,
        token,
        expiresAt,
        mobileHash: `#/scan-movil/${token}`,
      });
    },
  );

  app.get(
    '/api/asistente/scan-session/:token',
    requirePermission('asistente:subir_imagenes'),
    async (c) => {
      await ensureAsistenteTables(c.env.DB);
      const user = c.get('user')!;
      const token = String(c.req.param('token') || '').trim();
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) {
        return c.json({ error: 'Token inválido.' }, 400);
      }

      const row = await c.env.DB.prepare(
        `SELECT status, mime_type, nombre_archivo, data_base64, expires_at
         FROM asistente_scan_sessions
         WHERE token = ? AND usuario_id = ?`,
      )
        .bind(token, user.userId)
        .first<{
          status: string;
          mime_type: string | null;
          nombre_archivo: string | null;
          data_base64: string | null;
          expires_at: string;
        }>();

      if (!row) {
        return c.json({ status: 'EXPIRED' });
      }
      if (row.expires_at < new Date().toISOString()) {
        await c.env.DB.prepare(`DELETE FROM asistente_scan_sessions WHERE token = ?`)
          .bind(token)
          .run();
        return c.json({ status: 'EXPIRED' });
      }

      if (row.status === 'UPLOADED' && row.data_base64 && row.mime_type) {
        // Consumir y borrar de inmediato para no acumular bytes en la BD
        await c.env.DB.prepare(`DELETE FROM asistente_scan_sessions WHERE token = ?`)
          .bind(token)
          .run();
        return c.json({
          status: 'UPLOADED',
          mimeType: row.mime_type,
          name: row.nombre_archivo || 'escaneo-movil.jpg',
          dataBase64: row.data_base64,
        });
      }

      return c.json({ status: 'WAITING', expiresAt: row.expires_at });
    },
  );

  // Público con token criptográfico de 10 minutos (para abrir desde la cámara del celular)
  app.get('/api/asistente/scan-session/:token/info', async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const token = String(c.req.param('token') || '').trim();
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) {
      return c.json({ valid: false, error: 'Enlace inválido.' }, 400);
    }
    const row = await c.env.DB.prepare(
      `SELECT status, expires_at FROM asistente_scan_sessions WHERE token = ?`,
    )
      .bind(token)
      .first<{ status: string; expires_at: string }>();

    if (!row || row.status !== 'WAITING' || row.expires_at < new Date().toISOString()) {
      return c.json({ valid: false, error: 'El código QR venció o ya fue utilizado.' }, 410);
    }
    return c.json({ valid: true, expiresAt: row.expires_at });
  });

  app.post('/api/asistente/scan-session/:token/upload', async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const token = String(c.req.param('token') || '').trim();
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) {
      return c.json({ error: 'Enlace inválido.' }, 400);
    }
    const row = await c.env.DB.prepare(
      `SELECT status, expires_at FROM asistente_scan_sessions WHERE token = ?`,
    )
      .bind(token)
      .first<{ status: string; expires_at: string }>();

    if (!row || row.status !== 'WAITING' || row.expires_at < new Date().toISOString()) {
      return c.json({ error: 'El código QR venció o ya fue utilizado. Generá uno nuevo en tu PC.' }, 410);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = imageAttachmentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Imagen inválida (solo PNG, JPEG o WEBP hasta 4 MB).' }, 400);
    }
    const cleanB64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    const magic = validateImageBase64Magic(parsed.data.mimeType, cleanB64);
    if (!magic.ok) {
      return c.json({ error: magic.error || 'Archivo de imagen inválido.' }, 400);
    }

    const fileName = parsed.data.name || `escaneo-movil-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jpg`;
    await c.env.DB.prepare(
      `UPDATE asistente_scan_sessions
       SET status = 'UPLOADED', mime_type = ?, nombre_archivo = ?, data_base64 = ?
       WHERE token = ? AND status = 'WAITING'`,
    )
      .bind(parsed.data.mimeType, fileName, cleanB64, token)
      .run();

    return c.json({ ok: true, name: fileName });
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

    // 1. Verificar permiso RBAC estricto si el usuario adjuntó imágenes
    const attachments = parsed.data.attachments ?? [];
    if (attachments.length > 0) {
      if (!eff.permisos.has('asistente:subir_imagenes')) {
        return c.json(
          {
            error:
              'Tu cuenta no tiene permiso RBAC (asistente:subir_imagenes) para subir imágenes al asistente.',
          },
          403,
        );
      }
      for (const att of attachments) {
        const check = validateImageBase64Magic(att.mimeType, att.dataBase64);
        if (!check.ok) {
          return c.json({ error: check.error || 'Imagen adjunta inválida.' }, 400);
        }
      }
    }

    // 2. Verificar cuota diaria por usuario (protege el consumo de Gemini API)
    const dailyQuota = await checkAsistenteDailyQuota(c.env.DB, user.userId);
    if (!dailyQuota.allowed) {
      return c.json(
        {
          error: `Alcanzaste el límite diario de ${dailyQuota.dailyLimit} consultas al Asistente Gemini. Se renueva mañana.`,
        },
        429,
      );
    }

    const allowedCount = listAllowedMcpToolsForUser(eff.roles, eff.permisos).length;
    const isReadOnly = eff.roles.length === 1 && eff.roles[0] === 'AUDITORIA';

    // El modelo siempre es el configurado por el Administrador en el servidor (.env / Avanzado)
    const model = c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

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
      // Tope máximo de 50 conversaciones por usuario (FIFO: borra las más antiguas)
      await c.env.DB.prepare(
        `DELETE FROM asistente_conversaciones
         WHERE usuario_id = ?
           AND id NOT IN (
             SELECT id FROM asistente_conversaciones
             WHERE usuario_id = ?
             ORDER BY updated_at DESC, id DESC
             LIMIT 49
           )`,
      )
        .bind(user.userId, user.userId)
        .run();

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
      await c.env.DB.prepare(
        `UPDATE asistente_conversaciones
         SET procesando = 1, procesando_desde = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?`,
      )
        .bind(conversacionId)
        .run();
    }

    const personalized = await buildPersonalizedUserContext(c.env.DB, user, eff.roles);
    const accessibleRoutes = buildAccessibleRoutesHint(eff.roles, eff.permisos);

    const systemPrompt = `Sos el Asistente Institucional personalizado de SIGA 820 (ISET N° 820, Trelew, Chubut, Argentina) asignado a ${user.nombre}.
Pantalla actual del usuario: ${parsed.data.currentRoute || 'desconocida'}.
Acciones MCP habilitadas para este usuario: ${allowedCount}.${isReadOnly ? ' (PERFIL DE SOLO LECTURA)' : ''}
NORMATIVA Y DOCUMENTACIÓN INSTITUCIONAL: Cuando te pregunten sobre el Reglamento Orgánico Marco (ROM), el Régimen Académico Marco (RAM), organigrama, Consejo Institucional, concursos, padrones electorales, licencias o cualquier normativa del instituto, usá las herramientas siga_listar_documentacion_institucional y siga_leer_documento_institucional para abrir y leer los documentos cargados en Documentación Institucional y respondé citando los artículos exactos.

${personalized.contextBlock}

=== PANTALLAS DE SIGA 820 ACCESIBLES PARA ESTE USUARIO ===
${accessibleRoutes}

Cómo comportarte como asistente personalizado de este usuario:
- Ya conocés el perfil real de ${user.nombre} arriba (sus carreras, materias, horarios, estado de legajo, calificaciones, cátedras que dicta, mesas y/o cargos según corresponda). Usá esa información de inmediato para responder con precisión sin pedirle datos que ya tenés cargados.
- Si el usuario pregunta por algo más detallado o actualizado (ej. buscar otro estudiante, ver correlatividades completas, cargar una nota, listar aulas, consultar programas o documentación de cátedra), llamá PRIMERO a "buscar_acciones_mcp" con palabras clave y luego a "ejecutar_accion_mcp" con el nombre exacto de la herramienta encontrada.
- "buscar_acciones_mcp" SOLO te devolverá acciones para las que este usuario tiene permiso real.
- CUADRO DE GUÍA INTERACTIVA CON LINKS: Cuando el usuario pida una guía, instructivo, "cómo hago para...", "dónde cargo..." o pasos para realizar una tarea en SIGA 820, además de tu explicación breve incluí al final un bloque exacto con este formato JSON usando SOLO rutas de la lista "PANTALLAS DE SIGA 820 ACCESIBLES" de arriba:
\`\`\`siga-guia
{"titulo":"Cómo hacer la tarea","pasos":[{"texto":"Descripción corta y clara del paso","ruta":"/ruta","label":"Ir a la pantalla"}]}
\`\`\`
- EXPORTACIÓN DE LISTADOS Y DOCUMENTOS (Excel / CSV / Word / PDF):${
      eff.permisos.has('asistente:exportar_archivos')
        ? `
  - Este usuario TIENE permiso para exportar archivos descargables (herramienta MCP "siga_exportar_documento").
  - Cuando pida un listado, reporte, planilla o documento para descargar y NO haya especificado el formato, REPREGUNTALE brevemente en qué formato lo prefiere: **Excel (.xlsx)**, **CSV**, **Word (.doc)** o **PDF** (y si lo quiere con resumen en pantalla en tabla Markdown).
  - Cuando ya indicó el formato (ej. "en Excel", "pasámelo en PDF", "armame un Word con..."), consultá los datos reales que hagan falta vía MCP, invocá "siga_exportar_documento" y devolvé SIEMPRE al final de tu respuesta este bloque JSON exacto para mostrar el botón de descarga directa:
\`\`\`siga-archivo
{"archivoId":"ID_DEVUELTO","nombreArchivo":"nombre.xlsx","formato":"xlsx","titulo":"Título","downloadUrl":"/api/asistente/archivos/ID_DEVUELTO"}
\`\`\``
        : `
  - Este usuario NO tiene permiso para exportar archivos (asistente:exportar_archivos). Si pide descargar un Excel, Word o PDF, explicale amablemente que su rol/permisos actuales no tienen habilitada la exportación de archivos desde el asistente, pero que podés mostrarle el listado prolijo en tabla Markdown acá mismo.`
    }
- BOTONES DE RESPUESTA RÁPIDA (CLICABLES): Siempre que le hagas una pregunta al usuario con opciones concretas (por ejemplo elegir formato Excel/CSV/Word/PDF, confirmar una acción, elegir Sí/No o elegir entre varias alternativas), incluí al final este bloque JSON para que pueda responder con un solo clic:
\`\`\`siga-opciones
{"opciones":[{"label":"Texto corto del botón","respuesta":"Mensaje exacto que se enviará al hacer clic"}]}
\`\`\`
- FORMATO VISUAL Y LINKS CLICABLES: Usá Markdown limpio (encabezados, negritas, listas y **tablas Markdown** con | columna | columna | cuando muestres listados de varios ítems). Siempre que menciones una pantalla de SIGA 820, escribila como enlace Markdown clicable con su ruta exacta, por ejemplo: [Mesas de Examen Final](/mesas), [Mi Legajo Digital](/legajo) o [Aulas y Edificios](/catedras/aulas).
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
      | { inlineData: { mimeType: string; data: string } }
      | { functionCall: { name: string; args?: Record<string, unknown> } }
      | { functionResponse: { name: string; response: Record<string, unknown> } };
    type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] };

    const contents: GeminiContent[] = parsed.data.messages.map((m, idx) => {
      const parts: GeminiPart[] = [{ text: m.text }];
      if (idx === parsed.data.messages.length - 1 && m.role === 'user' && attachments.length > 0) {
        for (const att of attachments) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, ''),
            },
          });
        }
      }
      return { role: m.role, parts };
    });

    const trace: Array<{ tool: string; summary: string; ok: boolean }> = [];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      for (let round = 0; round < 8; round++) {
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
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
          };
          error?: { message?: string };
        } | null;

        if (!res.ok) {
          return c.json(
            { error: json?.error?.message || `Error HTTP ${res.status} al consultar Gemini.` },
            502,
          );
        }

        if (json?.usageMetadata) {
          await logAsistenteUsage(c.env.DB, user.userId, model, 'chat', json.usageMetadata);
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
      const errText = err instanceof Error ? err.message : 'Error ejecutando el asistente Gemini.';
      if (conversacionId) {
        await c.env.DB.prepare(
          `INSERT INTO asistente_mensajes (conversacion_id, role, text, model)
           VALUES (?, 'model', ?, ?)`,
        )
          .bind(conversacionId, `⚠️ La operación no pudo completarse: ${errText}`, model)
          .run()
          .catch(() => {});
      }
      return c.json({ error: errText }, 502);
    } finally {
      if (conversacionId) {
        await c.env.DB.prepare(
          `UPDATE asistente_conversaciones SET procesando = 0, procesando_desde = NULL WHERE id = ?`,
        )
          .bind(conversacionId)
          .run()
          .catch(() => {});
      }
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

  app.delete('/api/admin/setup/gemini-key', requireRoles(['ADMIN']), async (c) => {
    if (!c.env.SYSTEM_OPS?.saveGeminiApiKey) {
      return c.json(
        {
          error:
            'En Cloudflare Workers quitá la clave con: .venv/bin/npx wrangler secret delete GEMINI_API_KEY',
        },
        400,
      );
    }
    await c.env.SYSTEM_OPS.saveGeminiApiKey('');
    return c.json({ ok: true, configured: false });
  });

  // POST /api/admin/setup/gemini-model — Permite al Administrador elegir el modelo activo en .env
  app.post('/api/admin/setup/gemini-model', requireRoles(['ADMIN']), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = saveGeminiModelSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'ID de modelo inválido.' }, 400);
    }
    if (!c.env.SYSTEM_OPS?.saveGeminiModel) {
      return c.json(
        {
          error:
            'En Cloudflare Workers configurá GEMINI_MODEL en wrangler.toml o con wrangler secret.',
        },
        400,
      );
    }
    await c.env.SYSTEM_OPS.saveGeminiModel(parsed.data.model);
    return c.json({ ok: true, model: parsed.data.model });
  });

  // GET /api/admin/advanced/storage — Auditoría de espacio ocupado en BD y archivos temporales
  app.get('/api/admin/advanced/storage', requireRoles(['ADMIN']), async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const safeStat = async (sql: string) => {
      try {
        const row = await c.env.DB.prepare(sql).first<{ n: number; bytes: number }>();
        return { count: Number(row?.n ?? 0), bytes: Number(row?.bytes ?? 0) };
      } catch {
        return { count: 0, bytes: 0 };
      }
    };

    const [
      asistArchivos,
      asistConvs,
      asistMsgs,
      asistLogs,
      docsEst,
      programas,
      catedraDocs,
      portalDocs,
      uploadSessions,
      uploadChunks,
    ] = await Promise.all([
      safeStat(`SELECT COUNT(*) AS n, COALESCE(SUM(tamano_bytes), 0) AS bytes FROM asistente_archivos`),
      safeStat(`SELECT COUNT(*) AS n, 0 AS bytes FROM asistente_conversaciones`),
      safeStat(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(text)), 0) AS bytes FROM asistente_mensajes`),
      safeStat(`SELECT COUNT(*) AS n, 0 AS bytes FROM asistente_uso_log`),
      safeStat(`SELECT COUNT(*) AS n, COALESCE(SUM(tamano_bytes), 0) AS bytes FROM documentos_estudiante`),
      safeStat(`SELECT COUNT(*) AS n, COALESCE(SUM(tamano_bytes), 0) AS bytes FROM programas_materia`),
      safeStat(`SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(tamano_bytes, 0)), 0) AS bytes FROM catedra_documentos`),
      safeStat(`SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(tamano_bytes, 0)), 0) AS bytes FROM documentos_portal`),
      safeStat(`SELECT COUNT(*) AS n, 0 AS bytes FROM upload_sessions`),
      safeStat(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(data_base64)), 0) AS bytes FROM upload_chunks`),
    ]);

    return c.json({
      policies: {
        asistenteExportTtlHours: 2,
        asistenteExportMaxPerUser: 10,
        asistenteExportMaxGlobalMb: 25,
        asistenteMaxConvsPerUser: 50,
        asistenteUsageLogRetentionDays: 90,
        imagesInChatStoredOnDisk: false,
      },
      usage: {
        asistenteArchivos: asistArchivos,
        asistenteConversaciones: asistConvs,
        asistenteMensajes: asistMsgs,
        asistenteUsoLog: asistLogs,
        documentosLegajo: docsEst,
        programas,
        catedraDocs,
        portalDocs,
        uploadSessions,
        uploadChunks,
      },
    });
  });

  // POST /api/admin/advanced/storage/cleanup — Limpieza integral de temporales, vencidos y logs antiguos
  app.post('/api/admin/advanced/storage/cleanup', requireRoles(['ADMIN']), async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const body = (await c.req.json().catch(() => ({}))) as { purgeAllExports?: boolean };

    const delExports = body.purgeAllExports
      ? await c.env.DB.prepare(`DELETE FROM asistente_archivos`).run()
      : await c.env.DB.prepare(
          `DELETE FROM asistente_archivos WHERE created_at < datetime('now', '-2 hours')`,
        ).run();

    const delUsageLogs = await c.env.DB.prepare(
      `DELETE FROM asistente_uso_log WHERE created_at < datetime('now', '-90 days')`,
    ).run();

    let removedUploads = 0;
    try {
      const delUploads = await c.env.DB.prepare(
        `DELETE FROM upload_sessions
         WHERE (status = 'COMPLETED' AND updated_at < datetime('now', '-7 days'))
            OR (status != 'COMPLETED' AND expires_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`,
      ).run();
      removedUploads = Number(delUploads.meta?.changes ?? 0);
      await c.env.DB.prepare(
        `DELETE FROM upload_chunks WHERE upload_id NOT IN (SELECT id FROM upload_sessions)`,
      ).run();
    } catch {
      // upload_sessions opcional si no se creó aún
    }

    let diskTmp = { removedFiles: 0, freedBytes: 0 };
    if (c.env.SYSTEM_OPS?.cleanupTempFiles) {
      diskTmp = await c.env.SYSTEM_OPS.cleanupTempFiles();
    }

    return c.json({
      ok: true,
      removedExports: Number(delExports.meta?.changes ?? 0),
      removedOldUsageLogs: Number(delUsageLogs.meta?.changes ?? 0),
      removedUploadSessions: removedUploads,
      diskTmpRemovedFiles: diskTmp.removedFiles,
      diskTmpFreedBytes: diskTmp.freedBytes,
    });
  });

  // GET /api/admin/setup/gemini-models — Consulta modelos en vivo disponibles para la API Key + uso local
  app.get('/api/admin/setup/gemini-models', requireRoles(['ADMIN']), async (c) => {
    await ensureAsistenteTables(c.env.DB);
    const apiKey = c.env.GEMINI_API_KEY?.trim();
    const activeModel = c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

    // Estadísticas locales reales de uso registradas por SIGA 820 (hoy y últimos 30 días)
    const [usoHoy, uso30d, usoPorModelo] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COUNT(*) AS consultas,
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                COALESCE(SUM(total_tokens), 0) AS total_tokens
         FROM asistente_uso_log
         WHERE date(created_at) = date('now')`,
      ).first<{ consultas: number; prompt_tokens: number; output_tokens: number; total_tokens: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS consultas,
                COALESCE(SUM(total_tokens), 0) AS total_tokens
         FROM asistente_uso_log
         WHERE created_at >= datetime('now', '-30 days')`,
      ).first<{ consultas: number; total_tokens: number }>(),
      c.env.DB.prepare(
        `SELECT modelo, COUNT(*) AS consultas, COALESCE(SUM(total_tokens), 0) AS total_tokens
         FROM asistente_uso_log
         WHERE created_at >= datetime('now', '-30 days')
         GROUP BY modelo
         ORDER BY consultas DESC
         LIMIT 8`,
      ).all<{ modelo: string; consultas: number; total_tokens: number }>(),
    ]);

    const usoLocal = {
      hoy: {
        consultas: Number(usoHoy?.consultas ?? 0),
        promptTokens: Number(usoHoy?.prompt_tokens ?? 0),
        outputTokens: Number(usoHoy?.output_tokens ?? 0),
        totalTokens: Number(usoHoy?.total_tokens ?? 0),
      },
      ultimos30Dias: {
        consultas: Number(uso30d?.consultas ?? 0),
        totalTokens: Number(uso30d?.total_tokens ?? 0),
      },
      porModelo: (usoPorModelo.results ?? []).map((r) => ({
        modelo: r.modelo,
        consultas: Number(r.consultas),
        totalTokens: Number(r.total_tokens),
      })),
      usageDashboardUrl: 'https://aistudio.google.com/usage',
      notaCuota:
        'Google AI Studio no expone el saldo restante por API pública; arriba ves el consumo exacto registrado por SIGA 820 y podés abrir el panel oficial de cuotas con un clic.',
    };

    if (!apiKey) {
      return c.json({
        configured: false,
        activeModel,
        models: [],
        usoLocal,
      });
    }

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      );
      const json = (await res.json().catch(() => null)) as {
        models?: Array<{
          name: string;
          displayName?: string;
          description?: string;
          inputTokenLimit?: number;
          outputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        return c.json(
          {
            configured: true,
            activeModel,
            models: [],
            usoLocal,
            error: json?.error?.message || `Error HTTP ${res.status} consultando modelos en Google.`,
          },
          502,
        );
      }

      const EXCLUDE_PATTERNS = [
        /tts/i,
        /image/i,
        /banana/i,
        /transcribe/i,
        /lyria/i,
        /robotics/i,
        /computer-use/i,
        /omni/i,
        /antigravity/i,
        /embedding/i,
        /aqa/i,
        /^gemini-2\.5-/i, // Retirados para claves nuevas de AI Studio
      ];

      const rawModels = (json?.models ?? []).filter((m) => {
        const id = m.name.replace(/^models\//, '');
        const methods = m.supportedGenerationMethods ?? [];
        if (!methods.includes('generateContent')) return false;
        if (!MODEL_ID_REGEX.test(id)) return false;
        return !EXCLUDE_PATTERNS.some((rx) => rx.test(id));
      });

      const classifyModel = (id: string) => {
        const lower = id.toLowerCase();
        const isLite = lower.includes('lite');
        const isPro = lower.includes('pro');
        const isGemma = lower.startsWith('gemma-');
        const is35Plus = /gemini-3\.[5-9]|gemini-4-|gemini-flash-latest/i.test(id);
        const recomendado =
          id === 'gemini-3.5-flash' || id === 'gemini-3.5-flash-lite' || id === 'gemini-3.8-flash';
        const gratuito = true; // Accesible bajo Free Tier de Google AI Studio (con límites RPM/RPD)
        const cupoReferencia = isGemma
          ? 'Gratis (modelo abierto · Free Tier AI Studio)'
          : isLite
            ? 'Gratis (Free Tier · mayor cupo diario y menor latencia)'
            : isPro
              ? 'Gratis limitado (Free Tier · menor cupo diario, mayor razonamiento)'
              : is35Plus
                ? 'Gratis (Free Tier AI Studio · equilibrio velocidad/calidad)'
                : 'Gratis (Free Tier AI Studio)';
        const prioridad =
          id === 'gemini-3.5-flash'
            ? 1
            : id === 'gemini-3.5-flash-lite'
              ? 2
              : id === 'gemini-3.8-flash'
                ? 3
                : id === 'gemini-3.7-flash'
                  ? 4
                  : id === 'gemini-3.6-flash'
                    ? 5
                    : id === 'gemini-pro-latest'
                      ? 6
                      : id === 'gemini-flash-latest'
                        ? 7
                        : isGemma
                          ? 20
                          : 12;
        return {
          recomendado,
          gratuito,
          cupoReferencia,
          soportaImagen: !isGemma || lower.includes('gemma-4'),
          soportaHerramientas: !isGemma,
          prioridad,
        };
      };

      const models = rawModels
        .map((m) => {
          const id = m.name.replace(/^models\//, '');
          const meta = classifyModel(id);
          return {
            id,
            nombre: m.displayName || id,
            descripcion: m.description || '',
            inputTokenLimit: m.inputTokenLimit ?? null,
            outputTokenLimit: m.outputTokenLimit ?? null,
            gratuito: meta.gratuito,
            recomendado: meta.recomendado,
            cupoReferencia: meta.cupoReferencia,
            soportaImagen: meta.soportaImagen,
            soportaHerramientas: meta.soportaHerramientas,
            _prioridad: meta.prioridad,
          };
        })
        .sort((a, b) => a._prioridad - b._prioridad || a.id.localeCompare(b.id))
        .map(({ _prioridad: _p, ...rest }) => rest);

      return c.json({
        configured: true,
        activeModel,
        models,
        usoLocal,
      });
    } catch (err) {
      return c.json(
        {
          configured: true,
          activeModel,
          models: [],
          usoLocal,
          error: err instanceof Error ? err.message : 'Error consultando modelos en Google.',
        },
        502,
      );
    }
  });

  // POST /api/admin/setup/gemini-test — Ejecuta un paso de la suite de diagnóstico del modelo
  app.post('/api/admin/setup/gemini-test', requireRoles(['ADMIN']), async (c) => {
    const apiKey = c.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return c.json({ ok: false, error: 'Falta configurar GEMINI_API_KEY.' }, 400);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = geminiTestStepSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Parámetros de test inválidos.' }, 400);
    }

    const user = c.get('user')!;
    const model = parsed.data.model?.trim() || c.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
    const step = parsed.data.step;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const t0 = Date.now();

    let payload: Record<string, unknown>;
    if (step === 'conexion') {
      payload = {
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Respondé exactamente: SIGA820_OK' }],
          },
        ],
        generationConfig: { temperature: 0 },
      };
    } else if (step === 'json_planilla') {
      payload = {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text:
                  'Analizá los encabezados de esta planilla escolar: ["DNI","Apellido y Nombre","Nota Final"]. ' +
                  'Devolvé ÚNICAMENTE JSON válido con formato {"dniCol":0,"nombreCol":1,"notaCol":2}.',
              },
            ],
          },
        ],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      };
    } else if (step === 'imagen') {
      payload = {
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: 'image/png',
                  data: TEST_RED_PNG_BASE64,
                },
              },
              {
                text: '¿De qué color sólido es esta imagen? Respondé en una sola palabra en español.',
              },
            ],
          },
        ],
        generationConfig: { temperature: 0 },
      };
    } else if (step === 'herramientas_mcp') {
      payload = {
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Buscá qué acciones MCP existen para listar las aulas del instituto.' }],
          },
        ],
        tools: [
          {
            functionDeclarations: [
              {
                name: 'buscar_acciones_mcp',
                description: 'Busca herramientas MCP disponibles en SIGA 820.',
                parameters: {
                  type: 'OBJECT',
                  properties: {
                    consulta: { type: 'STRING', description: 'Palabra clave' },
                  },
                  required: ['consulta'],
                },
              },
            ],
          },
        ],
        generationConfig: { temperature: 0 },
      };
    } else {
      // contexto_ram
      payload = {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text:
                  'Según el RAM de Chubut, una materia con nota 8 en cursada promocionable se promociona (>=7) y con nota 5 queda regular (>=4). ' +
                  'Respondé en una sola línea breve qué condición corresponde a nota 8.',
              },
            ],
          },
        ],
        generationConfig: { temperature: 0 },
      };
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const durationMs = Date.now() - t0;
      const json = (await res.json().catch(() => null)) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              functionCall?: { name: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        return c.json({
          ok: false,
          step,
          model,
          durationMs,
          tokens: 0,
          detail: json?.error?.message || `Error HTTP ${res.status}`,
        });
      }

      await logAsistenteUsage(c.env.DB, user.userId, model, `test:${step}`, json?.usageMetadata);
      const tokens = Number(json?.usageMetadata?.totalTokenCount ?? 0);
      const parts = json?.candidates?.[0]?.content?.parts ?? [];
      const textOut = parts
        .map((p) => p.text ?? '')
        .join(' ')
        .trim();
      const fnCalls = parts.filter((p) => Boolean(p.functionCall));

      if (step === 'conexion') {
        const ok = textOut.length > 0;
        return c.json({
          ok,
          step,
          model,
          durationMs,
          tokens,
          detail: ok ? `Respuesta recibida: "${textOut.slice(0, 60)}"` : 'Respuesta vacía',
        });
      }

      if (step === 'json_planilla') {
        try {
          const cleaned = textOut.replace(/^```json\s*/i, '').replace(/\s*```$/i, '').trim();
          const obj = JSON.parse(cleaned) as Record<string, unknown>;
          const ok = obj.dniCol === 0 && obj.notaCol === 2;
          return c.json({
            ok,
            step,
            model,
            durationMs,
            tokens,
            detail: ok
              ? `JSON válido detectado: dniCol=0, nombreCol=${String(obj.nombreCol)}, notaCol=2`
              : `JSON inesperado: ${cleaned.slice(0, 80)}`,
          });
        } catch {
          return c.json({
            ok: false,
            step,
            model,
            durationMs,
            tokens,
            detail: `No devolvió JSON válido: "${textOut.slice(0, 80)}"`,
          });
        }
      }

      if (step === 'imagen') {
        const norm = textOut.toLowerCase();
        const ok = /roj|carmes|colorad|red|bermell/.test(norm);
        return c.json({
          ok,
          step,
          model,
          durationMs,
          tokens,
          detail: ok
            ? `Color de imagen PNG reconocido correctamente: "${textOut.slice(0, 40)}"`
            : `Respuesta multimodal inesperada: "${textOut.slice(0, 60)}"`,
        });
      }

      if (step === 'herramientas_mcp') {
        const called = fnCalls.find((p) => p.functionCall?.name === 'buscar_acciones_mcp');
        const ok = Boolean(called);
        return c.json({
          ok,
          step,
          model,
          durationMs,
          tokens,
          detail: ok
            ? `Invocó buscar_acciones_mcp(${JSON.stringify(called?.functionCall?.args ?? {})})`
            : `No invocó la herramienta MCP (respondió texto: "${textOut.slice(0, 60)}")`,
        });
      }

      // contexto_ram
      const ok = /promocion/i.test(textOut);
      return c.json({
        ok,
        step,
        model,
        durationMs,
        tokens,
        detail: ok
          ? `Interpretación correcta: "${textOut.slice(0, 90)}"`
          : `Respuesta inesperada: "${textOut.slice(0, 90)}"`,
      });
    } catch (err) {
      return c.json({
        ok: false,
        step,
        model,
        durationMs: Date.now() - t0,
        tokens: 0,
        detail: err instanceof Error ? err.message : 'Error de red consultando Gemini.',
      });
    }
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

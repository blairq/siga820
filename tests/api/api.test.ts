import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createNodeD1Database, type NodeD1Adapter } from '../../src/db/node-d1-adapter';
import { seedDemoData } from '../../src/db/seed';
import { createApp } from '../../src/worker/app';
import {
  isEmailAllowed,
  signSessionToken,
  verifySessionToken,
} from '../../src/worker/auth';
import type { Env } from '../../src/worker/env';

const MIGRATION_PATH = path.resolve(process.cwd(), 'src/db/migrations/0001_initial.sql');
const TEST_SECRET = 'super-secret-key-for-siga820-tests-123456';

function extractCookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie');
  if (!raw) return '';
  const firstPair = raw.split(';')[0];
  return firstPair ?? '';
}

function makePdfBase64(label = 'Prueba SIGA 820'): string {
  const pdf = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${label}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf-8').toString('base64');
}

describe('SIGA 820 API Integration Tests', () => {
  let adapter: NodeD1Adapter;
  let env: Env;
  const app = createApp();

  async function api(
    method: string,
    urlPath: string,
    opts?: { cookie?: string; body?: unknown },
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (opts?.cookie) headers.Cookie = opts.cookie;
    if (opts?.body !== undefined) headers['Content-Type'] = 'application/json';
    return app.fetch(
      new Request(`http://localhost:8787${urlPath}`, {
        method,
        headers,
        body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }),
      env,
    );
  }

  async function loginAs(email: string): Promise<string> {
    const res = await api('POST', '/api/auth/demo-login', { body: { email } });
    expect(res.status).toBe(200);
    const cookie = extractCookieHeader(res);
    expect(cookie).toContain('siga820_session=');
    return cookie;
  }

  beforeAll(async () => {
    adapter = createNodeD1Database(':memory:');
    const migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
    await adapter.db.exec(migrationSql);
    await seedDemoData(adapter.db);

    env = {
      DB: adapter.db,
      AUTH_MODE: 'demo',
      ALLOWED_DOMAINS: 'isettrelew.edu.ar',
      ALLOWED_EMAILS: 'isfd820@chubut.edu.ar',
      SESSION_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'demo-client-id.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'demo-client-secret',
      GOOGLE_REDIRECT_URI: 'http://localhost:8787/api/auth/google/callback',
    };
  });

  afterAll(() => {
    adapter.close();
  });

  describe('Auth & SSO Institutional Whitelist', () => {
    it('accepts @isettrelew.edu.ar and isfd820@chubut.edu.ar, rejects personal @gmail.com and spoofs', () => {
      expect(isEmailAllowed('juan.perez@isettrelew.edu.ar', env)).toBe(true);
      expect(isEmailAllowed('DOCENTE@ISETTRELEW.EDU.AR', env)).toBe(true);
      expect(isEmailAllowed('isfd820@chubut.edu.ar', env)).toBe(true);
      expect(isEmailAllowed('ISFD820@CHUBUT.EDU.AR', env)).toBe(true);

      expect(isEmailAllowed('personal@gmail.com', env)).toBe(false);
      expect(isEmailAllowed('otro@chubut.edu.ar', env)).toBe(false);
      expect(isEmailAllowed('fake@isettrelew.edu.ar.gmail.com', env)).toBe(false);
      expect(isEmailAllowed('fake@sub.isettrelew.edu.ar', env)).toBe(false);
      expect(isEmailAllowed('a@b@isettrelew.edu.ar', env)).toBe(false);
      expect(isEmailAllowed('', env)).toBe(false);
    });

    it('signs and verifies Web Crypto HMAC-SHA256 session tokens and rejects tampering/expiration', async () => {
      const token = await signSessionToken(
        {
          userId: 1,
          email: 'admin.demo@isettrelew.edu.ar',
          rol: 'ADMIN',
          nombre: 'Admin Test',
        },
        TEST_SECRET,
      );
      const valid = await verifySessionToken(token, TEST_SECRET);
      expect(valid?.email).toBe('admin.demo@isettrelew.edu.ar');
      expect(valid?.rol).toBe('ADMIN');

      // Alterar firma
      const tampered = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
      expect(await verifySessionToken(tampered, TEST_SECRET)).toBeNull();

      // Secreto distinto
      expect(await verifySessionToken(token, 'otro-secreto-invalido-123456')).toBeNull();

      // Expirado
      const expired = await signSessionToken(
        {
          userId: 1,
          email: 'admin.demo@isettrelew.edu.ar',
          rol: 'ADMIN',
          nombre: 'Admin Test',
          exp: Math.floor(Date.now() / 1000) - 10,
        },
        TEST_SECRET,
      );
      expect(await verifySessionToken(expired, TEST_SECRET)).toBeNull();
    });

    it('redirects Google OAuth start with prompt=select_account and CSRF state cookie', async () => {
      const res = await api('GET', '/api/auth/google/start');
      expect(res.status).toBe(302);
      const loc = res.headers.get('location') ?? '';
      expect(loc).toContain('accounts.google.com/o/oauth2/v2/auth');
      expect(loc).toContain('prompt=select_account');
      expect(loc).toContain('scope=openid+email+profile');
      expect(res.headers.get('set-cookie')).toContain('siga820_oauth_state=');
    });

    it('lists demo users for all 5 roles and rejects non-allowed email', async () => {
      const res = await api('GET', '/api/auth/demo-users');
      expect(res.status).toBe(200);
      const json = (await res.json()) as { users: Array<{ rol: string }> };
      const roles = new Set(json.users.map((u) => u.rol));
      expect(roles.has('ESTUDIANTE')).toBe(true);
      expect(roles.has('DOCENTE')).toBe(true);
      expect(roles.has('SECRETARIA')).toBe(true);
      expect(roles.has('ADMIN')).toBe(true);
      expect(roles.has('AUDITORIA')).toBe(true);

      const badLogin = await api('POST', '/api/auth/demo-login', {
        body: { email: 'hacker@gmail.com' },
      });
      expect(badLogin.status).toBe(404);
    });
  });

  describe('Health & Planes Catalog', () => {
    it('returns health status and seeded planes (5 vigentes + 4 históricos)', async () => {
      const h = await api('GET', '/api/health');
      expect(h.status).toBe(200);
      const hj = (await h.json()) as { status: string; counts: { planes: number; estudiantes: number } };
      expect(hj.status).toBe('ok');
      expect(hj.counts.planes).toBe(9);
      expect(hj.counts.estudiantes).toBeGreaterThan(0);

      const p = await api('GET', '/api/planes');
      expect(p.status).toBe(200);
      const pj = (await p.json()) as { vigentes: unknown[]; historicos: unknown[] };
      expect(pj.vigentes.length).toBe(5);
      expect(pj.historicos.length).toBe(4);

      const log = await api('GET', '/api/planes/Log%C3%ADstica2023');
      expect(log.status).toBe(200);
      const logJson = (await log.json()) as { totalUC: number; materias: unknown[] };
      expect(logJson.totalUC).toBe(24);
      expect(logJson.materias.length).toBe(24);
    });
  });

  describe('Backend Docente Privacy Filtering', () => {
    it('strips docente email and telefono on backend when flags are disabled for ESTUDIANTE', async () => {
      const docenteCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');

      // El docente oculta email y teléfono, pero habilita classroom y horario
      const upd = await api('PUT', '/api/docente/perfil-privacidad', {
        cookie: docenteCookie,
        body: {
          emailContacto: 'privado.ferreyra@isettrelew.edu.ar',
          telefono: '+54 9 280 455-9999',
          classroomCode: 'CLS-LOG-2026',
          horarioConsulta: 'Martes 18:00 hs',
          mostrarEmail: false,
          mostrarTelefono: false,
          mostrarClassroom: true,
          mostrarHorario: true,
        },
      });
      expect(upd.status).toBe(200);

      // Ver como ESTUDIANTE: los campos ocultos DEBEN ser estrictamente null en el JSON del backend
      const estRes = await api('GET', '/api/estudiante/resumen', { cookie: estCookie });
      expect(estRes.status).toBe(200);
      const estData = (await estRes.json()) as {
        estudiante: { id: number };
        inscripcionesCarrera: Array<{
          materias: Array<{
            docentes: Array<{
              nombreCompleto: string;
              email: string | null;
              telefono: string | null;
              classroomCode: string | null;
              horarioConsulta: string | null;
            }>;
          }>;
        }>;
      };

      const ferreyraEst = estData.inscripcionesCarrera
        .flatMap((ic) => ic.materias)
        .flatMap((m) => m.docentes)
        .find((d) => d.nombreCompleto.includes('Ferreyra'));

      expect(ferreyraEst).toBeDefined();
      expect(ferreyraEst!.email).toBeNull();
      expect(ferreyraEst!.telefono).toBeNull();
      expect(ferreyraEst!.classroomCode).toBe('CLS-LOG-2026');
      expect(ferreyraEst!.horarioConsulta).toBe('Martes 18:00 hs');

      // Garantía adicional: el string privado no aparece en la respuesta al estudiante
      expect(JSON.stringify(estData)).not.toContain('privado.ferreyra@isettrelew.edu.ar');
      expect(JSON.stringify(estData)).not.toContain('+54 9 280 455-9999');

      // Ver como SECRETARIA: SÍ accede a todos los datos de contacto
      const secRes = await api(
        'GET',
        `/api/estudiante/resumen?estudianteId=${estData.estudiante.id}`,
        { cookie: secCookie },
      );
      expect(secRes.status).toBe(200);
      const secData = (await secRes.json()) as typeof estData;
      const ferreyraSec = secData.inscripcionesCarrera
        .flatMap((ic) => ic.materias)
        .flatMap((m) => m.docentes)
        .find((d) => d.nombreCompleto.includes('Ferreyra'));

      expect(ferreyraSec?.email).toBe('privado.ferreyra@isettrelew.edu.ar');
      expect(ferreyraSec?.telefono).toBe('+54 9 280 455-9999');
    });
  });

  describe('Correlatividades & Audited Secretaría Exception', () => {
    it('blocks unauthorized enrollment missing prerequisites and allows audited exception only for SECRETARIA/ADMIN', async () => {
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');

      // Asegurar una ventana CURSADA abierta hoy
      const hoy = new Date().toISOString().slice(0, 10);
      await api('POST', '/api/secretaria/ventanas', {
        cookie: secCookie,
        body: {
          nombre: 'Ventana Test Cursada',
          tipo: 'CURSADA',
          fechaInicio: hoy,
          fechaFin: '2099-12-31',
          activa: true,
        },
      });

      // Buscar el estudiante demo y una cátedra de su carrera cuya correlatividad NO esté cumplida
      const resEst = await api('GET', '/api/estudiante/resumen', { cookie: estCookie });
      const dataEst = (await resEst.json()) as {
        estudiante: { id: number };
        inscripcionesCarrera: Array<{
          planId: number;
          materias: Array<{
            numero: number;
            materiaId: number;
            cursar: { habilitada: boolean; faltantes: unknown[] };
            catedra: { id: number; inscripto: boolean } | null;
          }>;
        }>;
      };

      const primeraCarrera = dataEst.inscripcionesCarrera[0];
      let targetCatedraId: number | null = null;
      let targetMateriaBloqueada = primeraCarrera.materias.find((m) => !m.cursar.habilitada && m.catedra && !m.catedra.inscripto);

      if (targetMateriaBloqueada?.catedra) {
        targetCatedraId = targetMateriaBloqueada.catedra.id;
      } else {
        // Crear una cátedra para una materia bloqueada del plan del estudiante demo
        const blocked = primeraCarrera.materias.find((m) => !m.cursar.habilitada);
        expect(blocked).toBeDefined();
        const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
        const createdCat = await api('POST', '/api/admin/catedras', {
          cookie: adminCookie,
          body: {
            planId: primeraCarrera.planId,
            materiaId: blocked!.materiaId,
            cicloLectivo: 2029,
            comision: 'TEST',
          },
        });
        expect(createdCat.status).toBe(201);
        targetCatedraId = ((await createdCat.json()) as { id: number }).id;
      }

      // 1) ESTUDIANTE bloqueado por correlatividades -> 409
      const blockedRes = await api('POST', '/api/inscripciones/cursada', {
        cookie: estCookie,
        body: { catedraId: targetCatedraId },
      });
      expect(blockedRes.status).toBe(409);
      const blockedJson = (await blockedRes.json()) as { faltantes: unknown[] };
      expect(blockedJson.faltantes.length).toBeGreaterThan(0);

      // 2) ESTUDIANTE intentando excepción -> 403
      const estExc = await api('POST', '/api/inscripciones/cursada', {
        cookie: estCookie,
        body: {
          catedraId: targetCatedraId,
          esExcepcion: true,
          motivoExcepcion: 'Intento no autorizado',
        },
      });
      expect(estExc.status).toBe(403);

      // 3) SECRETARIA sin motivoExcepcion -> 400
      const noMotivo = await api('POST', '/api/inscripciones/cursada', {
        cookie: secCookie,
        body: {
          catedraId: targetCatedraId,
          estudianteId: dataEst.estudiante.id,
          esExcepcion: true,
          motivoExcepcion: '',
        },
      });
      expect(noMotivo.status).toBe(400);

      // 4) SECRETARIA con motivoExcepcion válido -> 201 + auditado
      const okExc = await api('POST', '/api/inscripciones/cursada', {
        cookie: secCookie,
        body: {
          catedraId: targetCatedraId,
          estudianteId: dataEst.estudiante.id,
          esExcepcion: true,
          motivoExcepcion: 'Disp. Dirección N° 42/2026 — simultaneidad autorizada',
        },
      });
      expect(okExc.status).toBe(201);

      const audRes = await api('GET', '/api/auditoria?accion=EXCEPCION_INSCRIPCION_CURSADA', {
        cookie: secCookie,
      });
      expect(audRes.status).toBe(200);
      const audJson = (await audRes.json()) as {
        registros: Array<{ accion: string; detalle: { motivoExcepcion: string } }>;
      };
      expect(audJson.registros.length).toBeGreaterThan(0);
      expect(audJson.registros[0].detalle.motivoExcepcion).toContain('Disp. Dirección N° 42/2026');
    });
  });

  describe('RAM Grade Validation & Append-Only History', () => {
    it('enforces RAM rules and preserves full append-only history without overwriting attempts', async () => {
      const docenteCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');

      const catsRes = await api('GET', '/api/docente/catedras', { cookie: docenteCookie });
      expect(catsRes.status).toBe(200);
      const catsJson = (await catsRes.json()) as { catedras: Array<{ id: number; planId: number; materiaId: number }> };
      expect(catsJson.catedras.length).toBeGreaterThan(0);
      const cat = catsJson.catedras[0];

      const alumnosRes = await api('GET', `/api/docente/catedras/${cat.id}/alumnos`, {
        cookie: docenteCookie,
      });
      expect(alumnosRes.status).toBe(200);
      const alumnosJson = (await alumnosRes.json()) as {
        alumnos: Array<{ estudianteId: number; historial: unknown[] }>;
      };
      expect(alumnosJson.alumnos.length).toBeGreaterThan(0);
      const target = alumnosJson.alumnos[0];
      const beforeCount = target.historial.length;

      // Promocionada con nota 5 -> inválida según RAM
      const badPromo = await api('POST', '/api/calificaciones', {
        cookie: docenteCookie,
        body: {
          estudianteId: target.estudianteId,
          catedraId: cat.id,
          condicion: 'Promocionada',
          nota: 5,
          fecha: '2026-11-10',
        },
      });
      expect(badPromo.status).toBe(400);

      // Final aprobado con nota 2 -> inválida según RAM
      const badFinal = await api('POST', '/api/calificaciones', {
        cookie: docenteCookie,
        body: {
          estudianteId: target.estudianteId,
          catedraId: cat.id,
          condicion: 'Final',
          nota: 2,
          fecha: '2026-11-12',
        },
      });
      expect(badFinal.status).toBe(400);

      // Desaprobada con nota 8 -> inválida según RAM
      const badDesap = await api('POST', '/api/calificaciones', {
        cookie: docenteCookie,
        body: {
          estudianteId: target.estudianteId,
          catedraId: cat.id,
          condicion: 'Desaprobada',
          nota: 8,
          fecha: '2026-11-12',
        },
      });
      expect(badDesap.status).toBe(400);

      // Primer intento: Desaprobada (2)
      const ok1 = await api('POST', '/api/calificaciones', {
        cookie: docenteCookie,
        body: {
          estudianteId: target.estudianteId,
          catedraId: cat.id,
          condicion: 'Desaprobada',
          nota: 2,
          fecha: '2026-11-15',
        },
      });
      expect(ok1.status).toBe(201);

      // Segundo intento: Final aprobado (8) — no debe pisar el anterior
      const ok2 = await api('POST', '/api/calificaciones', {
        cookie: docenteCookie,
        body: {
          estudianteId: target.estudianteId,
          catedraId: cat.id,
          condicion: 'Final',
          nota: 8,
          fecha: '2026-12-02',
        },
      });
      expect(ok2.status).toBe(201);

      const afterRes = await api('GET', `/api/docente/catedras/${cat.id}/alumnos`, {
        cookie: secCookie,
      });
      const afterJson = (await afterRes.json()) as {
        alumnos: Array<{ estudianteId: number; historial: Array<{ condicion: string; nota: number }> }>;
      };
      const updatedTarget = afterJson.alumnos.find((a) => a.estudianteId === target.estudianteId)!;
      expect(updatedTarget.historial.length).toBe(beforeCount + 2);
      expect(updatedTarget.historial.some((h) => h.condicion === 'Desaprobada' && h.nota === 2)).toBe(true);
      expect(updatedTarget.historial.some((h) => h.condicion === 'Final' && h.nota === 8)).toBe(true);
    });
  });

  describe('PDF Upload, Magic-Bytes Check & Secretaría Review', () => {
    it('rejects fake non-PDF uploads, accepts real PDF, streams it back, and supports review', async () => {
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');

      // Archivo falso sin %PDF-
      const fakeRes = await api('POST', '/api/documentos', {
        cookie: estCookie,
        body: {
          tipoDocumento: 'DNI_FRENTE',
          nombreArchivo: 'malicioso.pdf',
          pdfBase64: Buffer.from('NOT_A_REAL_PDF_CONTENT').toString('base64'),
        },
      });
      expect(fakeRes.status).toBe(400);

      // PDF real
      const okUpload = await api('POST', '/api/documentos', {
        cookie: estCookie,
        body: {
          tipoDocumento: 'DNI_FRENTE',
          nombreArchivo: 'dni-frente-test.pdf',
          paginas: 1,
          pdfBase64: makePdfBase64('DNI Frente Test'),
        },
      });
      expect(okUpload.status).toBe(201);
      const uploaded = (await okUpload.json()) as { id: number; estadoValidacion: string };
      expect(uploaded.estadoValidacion).toBe('PENDIENTE');

      // Descarga binaria
      const dl = await api('GET', `/api/documentos/${uploaded.id}/archivo`, { cookie: estCookie });
      expect(dl.status).toBe(200);
      expect(dl.headers.get('content-type')).toBe('application/pdf');
      const dlBytes = new Uint8Array(await dl.arrayBuffer());
      const header = Buffer.from(dlBytes.slice(0, 5)).toString('ascii');
      expect(header).toBe('%PDF-');

      // Revisión por Secretaría
      const rev = await api('PATCH', `/api/documentos/${uploaded.id}/revision`, {
        cookie: secCookie,
        body: { estado: 'APROBADO', observacion: 'Legible y vigente.' },
      });
      expect(rev.status).toBe(200);
      const revJson = (await rev.json()) as { estadoValidacion: string; observacionSecretaria: string };
      expect(revJson.estadoValidacion).toBe('APROBADO');
      expect(revJson.observacionSecretaria).toBe('Legible y vigente.');
    });
  });

  describe('AUDITORIA Read-Only Enforcement', () => {
    it('allows read operations and constancia OFICIAL, blocks EVERY mutation with 403', async () => {
      const audCookie = await loginAs('isfd820@chubut.edu.ar');

      // Lecturas permitidas
      const estList = await api('GET', '/api/secretaria/estudiantes?page=1&limit=5', { cookie: audCookie });
      expect(estList.status).toBe(200);
      const estListJson = (await estList.json()) as {
        estudiantes: Array<{ id: number; carreras: Array<{ planCodigo: string }> }>;
      };
      expect(estListJson.estudiantes.length).toBeGreaterThan(0);

      expect((await api('GET', '/api/secretaria/estadisticas', { cookie: audCookie })).status).toBe(200);
      expect((await api('GET', '/api/auditoria', { cookie: audCookie })).status).toBe(200);

      const sampleEst = estListJson.estudiantes[0];
      const constRes = await api(
        'GET',
        `/api/secretaria/constancia/${sampleEst.id}/${encodeURIComponent(sampleEst.carreras[0].planCodigo)}`,
        { cookie: audCookie },
      );
      expect(constRes.status).toBe(200);
      const constJson = (await constRes.json()) as { tipo: string };
      expect(constJson.tipo).toBe('OFICIAL');

      // TODAS las mutaciones bloqueadas con 403
      expect(
        (await api('POST', '/api/secretaria/estudiantes', { cookie: audCookie, body: { dni: '99111222', apellido: 'X', nombre: 'Y' } })).status,
      ).toBe(403);
      expect(
        (await api('POST', '/api/calificaciones', { cookie: audCookie, body: { estudianteId: sampleEst.id, condicion: 'Final', nota: 8 } })).status,
      ).toBe(403);
      expect(
        (await api('POST', '/api/documentos', { cookie: audCookie, body: { tipoDocumento: 'OTRO', nombreArchivo: 'a.pdf', pdfBase64: makePdfBase64() } })).status,
      ).toBe(403);
      expect(
        (await api('PATCH', '/api/documentos/1/revision', { cookie: audCookie, body: { estado: 'APROBADO' } })).status,
      ).toBe(403);
      expect(
        (await api('POST', '/api/admin/seed-import', { cookie: audCookie, body: { mode: 'dry-run', estudiantes: [] } })).status,
      ).toBe(403);
      expect(
        (await api('PATCH', '/api/admin/usuarios/1/rol', { cookie: audCookie, body: { rol: 'ADMIN' } })).status,
      ).toBe(403);
    });
  });

  describe('Admin Seed Import (dry-run + idempotent apply) & Full Backup', () => {
    it('restricts seed-import and backup to ADMIN and handles double-run idempotently', async () => {
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');

      const importPayload = {
        mode: 'dry-run' as const,
        source: 'test-etl.json',
        estudiantes: [
          {
            dni: '40.555.666',
            apellido: 'Patagonia',
            nombre: 'Sofía Test',
            fechaNacimiento: '1999-05-14',
            ciudadNacimiento: 'Trelew',
          },
        ],
        inscripciones: [
          {
            dni: '40555666',
            planCodigo: 'Multimedios2022',
            cohorte: 2025,
            estado: 'REGULAR' as const,
          },
        ],
        calificaciones: [
          {
            dni: '40555666',
            planCodigo: 'Multimedios2022',
            materiaNumero: 1,
            instancia: 'FINAL' as const,
            condicion: 'Final' as const,
            nota: 9,
            ausente: false,
            fecha: '2025-12-10',
          },
          {
            // Nota inválida RAM (Promocionada con 4) -> debe advertir y omitir
            dni: '40555666',
            planCodigo: 'Multimedios2022',
            materiaNumero: 2,
            instancia: 'CURSADA' as const,
            condicion: 'Promocionada' as const,
            nota: 4,
            ausente: false,
            fecha: '2025-11-20',
          },
        ],
        rbacPermisos: [
          { rol: 'DOCENTE' as const, permiso: 'estadisticas:ver', habilitado: true },
          // Violación de guardrail: AUDITORIA es solo lectura -> debe omitirse con advertencia
          { rol: 'AUDITORIA' as const, permiso: 'calificaciones:cargar', habilitado: true },
        ],
      };

      // SECRETARIA rechazada
      expect(
        (await api('POST', '/api/admin/seed-import', { cookie: secCookie, body: importPayload })).status,
      ).toBe(403);
      expect((await api('GET', '/api/admin/backup', { cookie: secCookie })).status).toBe(403);

      // Dry-run
      const dryRes = await api('POST', '/api/admin/seed-import', {
        cookie: adminCookie,
        body: importPayload,
      });
      expect(dryRes.status).toBe(200);
      const dryJson = (await dryRes.json()) as {
        mode: string;
        valid: boolean;
        resumen: {
          estudiantesNuevos: number;
          inscripcionesNuevas: number;
          calificacionesValidas: number;
          calificacionesOmitidas: number;
          rbacPermisosValidos: number;
          rbacPermisosOmitidos: number;
        };
      };
      expect(dryJson.mode).toBe('dry-run');
      expect(dryJson.valid).toBe(false);
      expect(dryJson.resumen.estudiantesNuevos).toBe(1);
      expect(dryJson.resumen.inscripcionesNuevas).toBe(1);
      expect(dryJson.resumen.calificacionesValidas).toBe(1);
      expect(dryJson.resumen.calificacionesOmitidas).toBe(1);
      expect(dryJson.resumen.rbacPermisosValidos).toBe(1);
      expect(dryJson.resumen.rbacPermisosOmitidos).toBe(1);

      // Verificar que dry-run NO mutó la BD
      const checkBefore = await api('GET', '/api/secretaria/estudiantes?q=40555666', {
        cookie: adminCookie,
      });
      expect(((await checkBefore.json()) as { total: number }).total).toBe(0);

      // Primer apply
      const apply1 = await api('POST', '/api/admin/seed-import', {
        cookie: adminCookie,
        body: { ...importPayload, mode: 'apply' },
      });
      expect(apply1.status).toBe(200);
      const a1 = (await apply1.json()) as {
        estudiantesInsertados: number;
        inscripcionesInsertadas: number;
        calificacionesInsertadas: number;
        calificacionesOmitidasInvalidas: number;
        rbacPermisosAplicados: number;
        rbacPermisosOmitidos: number;
      };
      expect(a1.estudiantesInsertados).toBe(1);
      expect(a1.inscripcionesInsertadas).toBe(1);
      expect(a1.calificacionesInsertadas).toBe(1);
      expect(a1.calificacionesOmitidasInvalidas).toBe(1);
      expect(a1.rbacPermisosAplicados).toBe(1);
      expect(a1.rbacPermisosOmitidos).toBe(1);

      // Segundo apply idempotente -> no duplica nada
      const apply2 = await api('POST', '/api/admin/seed-import', {
        cookie: adminCookie,
        body: { ...importPayload, mode: 'apply' },
      });
      expect(apply2.status).toBe(200);
      const a2 = (await apply2.json()) as {
        estudiantesInsertados: number;
        estudiantesActualizados: number;
        inscripcionesInsertadas: number;
        inscripcionesOmitidas: number;
        calificacionesInsertadas: number;
        calificacionesOmitidasDuplicadas: number;
      };
      expect(a2.estudiantesInsertados).toBe(0);
      expect(a2.estudiantesActualizados).toBe(1);
      expect(a2.inscripcionesInsertadas).toBe(0);
      expect(a2.inscripcionesOmitidas).toBe(1);
      expect(a2.calificacionesInsertadas).toBe(0);
      expect(a2.calificacionesOmitidasDuplicadas).toBe(1);

      // Backup completo de 16 tablas
      const backupRes = await api('GET', '/api/admin/backup?includeFiles=false', {
        cookie: adminCookie,
      });
      expect(backupRes.status).toBe(200);
      expect(backupRes.headers.get('content-disposition')).toMatch(
        /attachment; filename="siga820-backup-\d{4}-\d{2}-\d{2}\.json"/,
      );
      const backupJson = (await backupRes.json()) as {
        tablas: Record<string, Array<Record<string, unknown>>>;
      };
      expect(Object.keys(backupJson.tablas).length).toBe(17);
      expect(backupJson.tablas.documentos_estudiante.every((d) => !('archivo_base64' in d))).toBe(
        true,
      );
    });
  });

  describe('Dynamic RBAC Matrix & Enforcement', () => {
    it('supports live toggling, enforces permissions immediately, protects guardrails, and resets cleanly', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');

      // Non-admin blocked from reading RBAC matrix
      const denied = await api('GET', '/api/admin/rbac', { cookie: secCookie });
      expect(denied.status).toBe(403);

      // Admin reads RBAC matrix
      const resMatrix = await api('GET', '/api/admin/rbac', { cookie: adminCookie });
      expect(resMatrix.status).toBe(200);
      const body = (await resMatrix.json()) as {
        permisos: Array<{ codigo: string }>;
        matriz: Record<string, Record<string, boolean>>;
      };
      expect(body.permisos.length).toBe(23);
      expect(body.matriz.SECRETARIA['estadisticas:ver']).toBe(true);

      // Secretaria can view stats initially
      const statsBefore = await api('GET', '/api/secretaria/estadisticas', { cookie: secCookie });
      expect(statsBefore.status).toBe(200);

      // Admin revokes estadisticas:ver from SECRETARIA
      const revoke = await api('PUT', '/api/admin/rbac/toggle', {
        cookie: adminCookie,
        body: { rol: 'SECRETARIA', permiso: 'estadisticas:ver', habilitado: false },
      });
      expect(revoke.status).toBe(200);

      // Secretaria is now immediately blocked (403)
      const statsAfter = await api('GET', '/api/secretaria/estadisticas', { cookie: secCookie });
      expect(statsAfter.status).toBe(403);

      // Guardrail: cannot revoke rbac:gestionar from ADMIN
      const lockAdmin = await api('PUT', '/api/admin/rbac/toggle', {
        cookie: adminCookie,
        body: { rol: 'ADMIN', permiso: 'rbac:gestionar', habilitado: false },
      });
      expect(lockAdmin.status).toBe(400);

      // Guardrail: cannot grant mutation permission to AUDITORIA
      const lockAud = await api('PUT', '/api/admin/rbac/toggle', {
        cookie: adminCookie,
        body: { rol: 'AUDITORIA', permiso: 'calificaciones:cargar', habilitado: true },
      });
      expect(lockAud.status).toBe(400);

      // Reset restores defaults and Secretaria regains stats access
      const resetRes = await api('POST', '/api/admin/rbac/reset', { cookie: adminCookie });
      expect(resetRes.status).toBe(200);

      const statsRestored = await api('GET', '/api/secretaria/estadisticas', { cookie: secCookie });
      expect(statsRestored.status).toBe(200);
    });
  });
});

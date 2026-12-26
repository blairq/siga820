import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import { createNodeD1Database, type NodeD1Adapter } from '../../src/db/node-d1-adapter';
import { seedDemoData } from '../../src/db/seed';
import { createNodeSystemOps } from '../../src/server/system-ops';
import { createApp } from '../../src/worker/app';
import { resetRateLimitBuckets } from '../../src/worker/rate-limit';
import {
  isEmailAllowed,
  signSessionToken,
  verifySessionToken,
} from '../../src/worker/auth';
import type { Env } from '../../src/worker/env';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'src/db/migrations');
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

  beforeEach(() => {
    resetRateLimitBuckets();
  });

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
    const migrationFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of migrationFiles) {
      const migrationSql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
      await adapter.db.exec(migrationSql);
    }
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
      expect(loc).toContain('calendar.app.created');
      expect(loc).toContain('access_type=offline');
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
      expect(Object.keys(backupJson.tablas).length).toBe(36);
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
      expect(body.permisos.length).toBe(35);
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

  describe('Programas, Documentación (Institucional/Académica/Cátedra) y Calendario Unificado', () => {
    it('enforces RBAC on programas ABM and allows download', async () => {
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');
      const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');

      const mat = await adapter.db
        .prepare(`SELECT id FROM materias LIMIT 1`)
        .first<{ id: number }>();
      expect(mat).not.toBeNull();

      // DOCENTE does not have programas:gestionar by default -> 403
      const forbidden = await api('POST', '/api/programas', {
        cookie: docCookie,
        body: {
          materiaId: mat!.id,
          cicloLectivo: 2027,
          titulo: 'Programa No Autorizado',
          nombreArchivo: 'prog.pdf',
          archivoBase64: makePdfBase64('Prog'),
        },
      });
      expect(forbidden.status).toBe(403);

      // SECRETARIA creates a program -> 201
      const created = await api('POST', '/api/programas', {
        cookie: secCookie,
        body: {
          materiaId: mat!.id,
          cicloLectivo: 2027,
          titulo: 'Programa Test 2027',
          nombreArchivo: 'programa-2027.pdf',
          archivoBase64: makePdfBase64('Programa 2027'),
        },
      });
      expect(created.status).toBe(201);
      const { id } = (await created.json()) as { id: number };

      // Student can download the PDF
      const dl = await api('GET', `/api/programas/${id}/archivo`, { cookie: estCookie });
      expect(dl.status).toBe(200);
      expect(dl.headers.get('content-type')).toContain('application/pdf');

      // SECRETARIA can delete it
      const del = await api('DELETE', `/api/programas/${id}`, { cookie: secCookie });
      expect(del.status).toBe(200);
    });

    it('allows DOCENTE to upload PDF, Video, and YouTube docs to their catedra and exposes them to enrolled students', async () => {
      const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');

      const docCatsRes = await api('GET', '/api/docente/catedras', { cookie: docCookie });
      expect(docCatsRes.status).toBe(200);
      const docCats = (await docCatsRes.json()) as { catedras: Array<{ id: number; materiaNumero: number }> };
      const cat11 = docCats.catedras.find((c) => c.materiaNumero === 11);
      expect(cat11).toBeDefined();

      // Upload YouTube URL
      const ytRes = await api('POST', `/api/catedras/${cat11!.id}/documentos`, {
        cookie: docCookie,
        body: {
          titulo: 'Video Clase YouTube Test',
          unidadTema: 'Unidad 2',
          urlExterna: 'https://youtu.be/dQw4w9WgXcQ',
        },
      });
      expect(ytRes.status).toBe(201);
      const ytBody = (await ytRes.json()) as { id: number; tipoRecurso: string };
      expect(ytBody.tipoRecurso).toBe('YOUTUBE');

      // Upload PDF
      const pdfRes = await api('POST', `/api/catedras/${cat11!.id}/documentos`, {
        cookie: docCookie,
        body: {
          titulo: 'Guía TP 2',
          unidadTema: 'Unidad 2',
          nombreArchivo: 'tp2.pdf',
          archivoBase64: makePdfBase64('TP2'),
        },
      });
      expect(pdfRes.status).toBe(201);

      // Student unified documentation tab sees institutional, academic, programs, and their catedras
      const estDocsRes = await api('GET', '/api/estudiante/documentacion', { cookie: estCookie });
      expect(estDocsRes.status).toBe(200);
      const estDocs = (await estDocsRes.json()) as {
        institucional: unknown[];
        academica: unknown[];
        programas: unknown[];
        catedras: Array<{ catedraId: number; documentos: Array<{ titulo: string; youtubeId: string | null }> }>;
      };
      expect(estDocs.institucional.length).toBeGreaterThan(0);
      expect(estDocs.academica.length).toBeGreaterThan(0);
      expect(estDocs.programas.length).toBeGreaterThan(0);
      const enrolledCat = estDocs.catedras.find((c) => c.catedraId === cat11!.id);
      expect(enrolledCat).toBeDefined();
      const ytDoc = enrolledCat!.documentos.find((d) => d.titulo === 'Video Clase YouTube Test');
      expect(ytDoc?.youtubeId).toBe('dQw4w9WgXcQ');
    });

    it('separates RBAC permissions for doc_institucional, doc_academica, and calendario_academico', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');
      const audCookie = await loginAs('isfd820@chubut.edu.ar');

      // Revoke ONLY doc_institucional:gestionar from SECRETARIA
      await api('PUT', '/api/admin/rbac/toggle', {
        cookie: adminCookie,
        body: { rol: 'SECRETARIA', permiso: 'doc_institucional:gestionar', habilitado: false },
      });

      const blockedInst = await api('POST', '/api/documentos-portal', {
        cookie: secCookie,
        body: {
          ambito: 'INSTITUCIONAL',
          titulo: 'Circular Bloqueada',
          urlExterna: 'https://isettrelew.edu.ar/circular',
        },
      });
      expect(blockedInst.status).toBe(403);

      // SECRETARIA still has doc_academica:gestionar -> 201
      const okAcad = await api('POST', '/api/documentos-portal', {
        cookie: secCookie,
        body: {
          ambito: 'ACADEMICA',
          titulo: 'Guía Académica 2027',
          urlExterna: 'https://isettrelew.edu.ar/guia-2027',
        },
      });
      expect(okAcad.status).toBe(201);

      // Calendario académico ABM
      const evRes = await api('POST', '/api/calendario-academico', {
        cookie: secCookie,
        body: {
          titulo: 'Jornada de Capacitación Test',
          tipo: 'INSTITUCIONAL',
          fechaInicio: '2027-06-10',
          fechaFin: '2027-06-10',
        },
      });
      expect(evRes.status).toBe(201);

      // AUDITORIA cannot mutate calendar -> 403
      const audEv = await api('POST', '/api/calendario-academico', {
        cookie: audCookie,
        body: {
          titulo: 'Intento Auditoria',
          tipo: 'ACADEMICO',
          fechaInicio: '2027-06-11',
        },
      });
      expect(audEv.status).toBe(403);

      // Student unified calendar returns weekly class hours + academic events + windows
      const calRes = await api('GET', '/api/estudiante/calendario', { cookie: estCookie });
      expect(calRes.status).toBe(200);
      const calBody = (await calRes.json()) as {
        horariosSemanales: Array<{ diaSemana: number; horaInicio: string; horaFin: string }>;
        eventosAcademicos: Array<{ titulo: string }>;
        ventanas: unknown[];
      };
      expect(calBody.horariosSemanales.length).toBeGreaterThan(0);
      expect(calBody.eventosAcademicos.some((e) => e.titulo === 'Jornada de Capacitación Test')).toBe(true);

      // Restore RBAC defaults
      await api('POST', '/api/admin/rbac/reset', { cookie: adminCookie });
    });
  });

  describe('Local Admin Login, File Security (No Binary Videos) & FUSE Setup Wizard', () => {
    it('authenticates local admin with configured password and rejects invalid credentials', async () => {
      env.LOCAL_ADMIN_EMAIL = 'admin.local@isettrelew.edu.ar';
      env.LOCAL_ADMIN_PASSWORD = 'ClaveSeguraISET820!';

      const bad = await api('POST', '/api/auth/admin-local-login', {
        body: { email: 'admin.local@isettrelew.edu.ar', password: 'wrong-password' },
      });
      expect(bad.status).toBe(401);

      const ok = await api('POST', '/api/auth/admin-local-login', {
        body: { email: 'admin.local@isettrelew.edu.ar', password: 'ClaveSeguraISET820!' },
      });
      expect(ok.status).toBe(200);
      const cookie = extractCookieHeader(ok);
      expect(cookie).toContain('siga820_session=');
      const body = (await ok.json()) as { user: { rol: string }; usingDefaultPassword: boolean };
      expect(body.user.rol).toBe('ADMIN');
      expect(body.usingDefaultPassword).toBe(false);
    });

    it('blocks binary videos, SVG/XSS, spoofed PDFs, and oversized PDFs, while allowing valid PNG with sandbox headers', async () => {
      const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const docCatsRes = await api('GET', '/api/docente/catedras', { cookie: docCookie });
      const docCats = (await docCatsRes.json()) as { catedras: Array<{ id: number; materiaNumero: number }> };
      const cat11 = docCats.catedras.find((c) => c.materiaNumero === 11)!;

      // 1. Block binary MP4 video
      const videoRes = await api('POST', `/api/catedras/${cat11.id}/documentos`, {
        cookie: docCookie,
        body: {
          titulo: 'Video Prohibido',
          nombreArchivo: 'clase.mp4',
          mimeType: 'video/mp4',
          archivoBase64: Buffer.from('00000018667479706d703432', 'hex').toString('base64'),
        },
      });
      expect(videoRes.status).toBe(415);

      // 2. Block SVG (stored XSS vector)
      const svgRes = await api('POST', `/api/catedras/${cat11.id}/documentos`, {
        cookie: docCookie,
        body: {
          titulo: 'Imagen SVG Peligrosa',
          nombreArchivo: 'diagrama.svg',
          mimeType: 'image/svg+xml',
          archivoBase64: Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64'),
        },
      });
      expect(svgRes.status).toBe(415);

      // 3. Block spoofed PDF without %PDF- magic bytes
      const fakePdf = await api('POST', `/api/catedras/${cat11.id}/documentos`, {
        cookie: docCookie,
        body: {
          titulo: 'PDF Falso',
          nombreArchivo: 'falso.pdf',
          mimeType: 'application/pdf',
          archivoBase64: Buffer.from('not-a-pdf-at-all').toString('base64'),
        },
      });
      expect(fakePdf.status).toBe(415);

      // 4. Allow valid PNG (magic bytes) and verify nosniff + CSP sandbox headers
      const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
      const okPng = await api('POST', `/api/catedras/${cat11.id}/documentos`, {
        cookie: docCookie,
        body: {
          titulo: 'Esquema Logístico PNG',
          nombreArchivo: 'esquema.png',
          mimeType: 'image/png',
          archivoBase64: pngMagic.toString('base64'),
        },
      });
      expect(okPng.status).toBe(201);
      const { id: pngId } = (await okPng.json()) as { id: number };

      const servePng = await api('GET', `/api/catedra-documentos/${pngId}/archivo`, {
        cookie: docCookie,
      });
      expect(servePng.status).toBe(200);
      expect(servePng.headers.get('x-content-type-options')).toBe('nosniff');
      expect(servePng.headers.get('content-security-policy')).toContain('sandbox');
    });

    it('gates DB/directory generation behind verified FUSE mount, cleans temp files, and persists system logs', async () => {
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siga820-setup-test-'));
      const fuseMountDir = path.join(tmpRoot, 'GoogleDrive-FUSE');
      fs.mkdirSync(fuseMountDir, { recursive: true });

      const prevSysOps = env.SYSTEM_OPS;
      const prevBucket = env.DOCS_BUCKET;
      try {
        env.SYSTEM_OPS = createNodeSystemOps({
          rootDir: tmpRoot,
          dataDir: path.join(tmpRoot, '.data'),
          migrationsDir: MIGRATIONS_DIR,
          db: adapter.db,
          initialFusePath: null,
          onBucketUpdated: (b) => {
            env.DOCS_BUCKET = b;
          },
        });

        const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');

        // Before FUSE is configured: installed=false and initialize fails (400)
        const stBefore = await api('GET', '/api/admin/setup/status', { cookie: adminCookie });
        expect(stBefore.status).toBe(200);
        const stBeforeJson = (await stBefore.json()) as { installed: boolean; fuse: { writable: boolean } };
        expect(stBeforeJson.installed).toBe(false);
        expect(stBeforeJson.fuse.writable).toBe(false);

        const initBlocked = await api('POST', '/api/admin/setup/initialize', {
          cookie: adminCookie,
          body: { seedDemo: false },
        });
        expect(initBlocked.status).toBe(400);

        // Configure FUSE path -> succeeds and enables initialization
        const cfgFuse = await api('POST', '/api/admin/setup/fuse', {
          cookie: adminCookie,
          body: { path: fuseMountDir },
        });
        expect(cfgFuse.status).toBe(200);

        // Generate DB & directory structure (imagenes/, pdfs/*, tmp/, logs/, backups/)
        const initOk = await api('POST', '/api/admin/setup/initialize', {
          cookie: adminCookie,
          body: { seedDemo: false },
        });
        expect(initOk.status).toBe(200);
        const initBody = (await initOk.json()) as { ok: boolean; installed: boolean; createdDirs: string[] };
        expect(initBody.ok).toBe(true);
        expect(initBody.installed).toBe(true);
        expect(fs.existsSync(path.join(fuseMountDir, 'imagenes'))).toBe(true);
        expect(fs.existsSync(path.join(fuseMountDir, 'pdfs', 'programas'))).toBe(true);
        expect(fs.existsSync(path.join(fuseMountDir, 'pdfs', 'catedras'))).toBe(true);
        expect(fs.existsSync(path.join(fuseMountDir, 'logs'))).toBe(true);

        // Create a dummy temp file and verify cleanup endpoint removes it
        const dummyTmp = path.join(fuseMountDir, 'tmp', 'upload-parcial.tmp');
        fs.writeFileSync(dummyTmp, 'temp-data');
        const cleanRes = await api('POST', '/api/admin/setup/cleanup-tmp', { cookie: adminCookie });
        expect(cleanRes.status).toBe(200);
        const cleanBody = (await cleanRes.json()) as { removedFiles: number };
        expect(cleanBody.removedFiles).toBeGreaterThanOrEqual(1);
        expect(fs.existsSync(dummyTmp)).toBe(false);

        // Verify persistent system logs were recorded
        const logsRes = await api('GET', '/api/admin/setup/logs', { cookie: adminCookie });
        expect(logsRes.status).toBe(200);
        const logsBody = (await logsRes.json()) as { logs: Array<{ event: string }> };
        expect(logsBody.logs.some((l) => l.event === 'SYSTEM_INITIALIZED')).toBe(true);
        expect(logsBody.logs.some((l) => l.event === 'TMP_CLEANUP')).toBe(true);

        // Google Drive OAuth start redirects to Google with drive.file scope + account selector
        const driveStart = await api('GET', '/api/admin/setup/google-drive/start', {
          cookie: adminCookie,
        });
        expect(driveStart.status).toBe(302);
        const loc = driveStart.headers.get('location') ?? '';
        expect(loc).toContain('accounts.google.com/o/oauth2/v2/auth');
        expect(loc).toContain('drive.file');
        expect(loc).toContain('access_type=offline');

        // Demo connect returns direct link to Google Drive Home and disconnects cleanly
        const demoConn = await api('POST', '/api/admin/setup/google-drive/demo-connect', {
          cookie: adminCookie,
        });
        expect(demoConn.status).toBe(200);
        const demoConnJson = (await demoConn.json()) as {
          googleDrive: { connected: boolean; webViewLink: string };
        };
        expect(demoConnJson.googleDrive.connected).toBe(true);
        expect(demoConnJson.googleDrive.webViewLink).toContain('drive.google.com');

        const disc = await api('POST', '/api/admin/setup/google-drive/disconnect', {
          cookie: adminCookie,
        });
        expect(disc.status).toBe(200);
      } finally {
        env.SYSTEM_OPS = prevSysOps;
        env.DOCS_BUCKET = prevBucket;
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  });

  describe('ABM Completo de Planes DCI, Materias, Correlatividades, Usuarios y Cátedras', () => {
    it('supports full CRUD for Planes DCI, Materias, Correlatividades, and Usuarios', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');

      // 1. Alta Plan DCI
      const planRes = await api('POST', '/api/admin/planes', {
        cookie: adminCookie,
        body: {
          codigo: 'PlanTestABM2027',
          nombre: 'Tecnicatura Superior de Prueba ABM',
          nombreCorto: 'Prueba ABM',
          normativa: 'Res. MECH N° 999/27',
          anioInicio: 2027,
          vigente: true,
        },
      });
      expect(planRes.status).toBe(201);
      const { id: planId } = (await planRes.json()) as { id: number };

      // 2. Modificación Plan DCI
      const updPlan = await api('PUT', `/api/admin/planes/${planId}`, {
        cookie: adminCookie,
        body: { nombreCorto: 'Prueba ABM Editado' },
      });
      expect(updPlan.status).toBe(200);

      // 3. Alta 2 Materias en el Plan
      const m1Res = await api('POST', `/api/admin/planes/${planId}/materias`, {
        cookie: adminCookie,
        body: { numero: 1, anio: 1, regimen: 'ANUAL', campo: 'FG', nombre: 'Materia Uno' },
      });
      expect(m1Res.status).toBe(201);
      const { id: m1Id } = (await m1Res.json()) as { id: number };

      const m2Res = await api('POST', `/api/admin/planes/${planId}/materias`, {
        cookie: adminCookie,
        body: { numero: 2, anio: 2, regimen: 'ANUAL', campo: 'FE', nombre: 'Materia Dos' },
      });
      expect(m2Res.status).toBe(201);
      const { id: m2Id } = (await m2Res.json()) as { id: number };

      // 4. Alta y Baja Correlatividad
      const corrRes = await api('POST', `/api/admin/materias/${m2Id}/correlatividades`, {
        cookie: adminCookie,
        body: { tipo: 'REQUIERE_REGULAR', requiereMateriaId: m1Id },
      });
      expect(corrRes.status).toBe(201);
      const { id: corrId } = (await corrRes.json()) as { id: number };

      const delCorr = await api('DELETE', `/api/admin/correlatividades/${corrId}`, {
        cookie: adminCookie,
      });
      expect(delCorr.status).toBe(200);

      // 5. Modificación y Baja Materia + Baja Plan
      expect((await api('PUT', `/api/admin/materias/${m2Id}`, { cookie: adminCookie, body: { nombre: 'Materia Dos Editada' } })).status).toBe(200);
      expect((await api('DELETE', `/api/admin/materias/${m2Id}`, { cookie: adminCookie })).status).toBe(200);
      expect((await api('DELETE', `/api/admin/planes/${planId}`, { cookie: adminCookie })).status).toBe(200);

      // 6. Alta, Modificación y Baja Usuario
      const uRes = await api('POST', '/api/admin/usuarios', {
        cookie: adminCookie,
        body: { email: 'nuevo.docente@isettrelew.edu.ar', nombre: 'Prof. Nuevo', rol: 'DOCENTE' },
      });
      expect(uRes.status).toBe(201);
      const { id: uId } = (await uRes.json()) as { id: number };
      expect((await api('PUT', `/api/admin/usuarios/${uId}`, { cookie: adminCookie, body: { nombre: 'Prof. Actualizado' } })).status).toBe(200);
      expect((await api('DELETE', `/api/admin/usuarios/${uId}`, { cookie: adminCookie })).status).toBe(200);
    });

    it('serves layered master calendar, separated catedra comments, student ficha with privacy, and live auto-updating .ics feed with VALARM', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');

      // 1. Master layered calendar returns bloques + planes + eventos
      const maestroRes = await api('GET', '/api/calendario/maestro', { cookie: adminCookie });
      expect(maestroRes.status).toBe(200);
      const maestro = (await maestroRes.json()) as {
        bloques: Array<{ catedraId: number; planCodigo: string }>;
        planes: unknown[];
      };
      expect(maestro.bloques.length).toBeGreaterThan(0);
      expect(maestro.planes.length).toBeGreaterThan(0);

      const targetCatId = maestro.bloques[0].catedraId;

      // 2. Separate comments for catedra
      const comRes = await api('PUT', `/api/catedras/${targetCatId}/comentarios`, {
        cookie: adminCookie,
        body: { comentarios: 'Traer notebook los días miércoles.' },
      });
      expect(comRes.status).toBe(200);

      // 3. Student ficha returns comments, docentes (privacy filtered), docs, and programa
      const fichaRes = await api('GET', `/api/estudiante/catedra/${targetCatId}/ficha`, {
        cookie: estCookie,
      });
      expect(fichaRes.status).toBe(200);
      const ficha = (await fichaRes.json()) as {
        catedra: { comentarios: string | null };
        docentes: Array<{ telefono: string | null }>;
        horarios: unknown[];
      };
      expect(ficha.catedra.comentarios).toBe('Traer notebook los días miércoles.');
      expect(ficha.horarios.length).toBeGreaterThan(0);

      // 4. Live .ics subscription with 45 min VALARM
      const subRes = await api('POST', '/api/calendario/suscripcion', {
        cookie: estCookie,
        body: { tipo: 'ESTUDIANTE', alarmaMinutos: 45 },
      });
      expect(subRes.status).toBe(200);
      const sub = (await subRes.json()) as { token: string; feedUrl: string; googleCalendarUrl: string };
      expect(sub.googleCalendarUrl).toContain('calendar.google.com');

      const icsRes = await api('GET', `/api/calendario/feed/${sub.token}.ics`);
      expect(icsRes.status).toBe(200);
      expect(icsRes.headers.get('content-type')).toContain('text/calendar');
      const icsText = await icsRes.text();
      expect(icsText).toContain('BEGIN:VCALENDAR');
      expect(icsText).toContain('TRIGGER:-PT45M');
      expect(icsText).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H');

      // 5. Direct Google Calendar API v3 integration (OAuth start + demo-connect + auto-sync + disconnect)
      const gcalStart = await api('GET', '/api/calendario/google/start', { cookie: estCookie });
      expect(gcalStart.status).toBe(302);
      const gcalLoc = gcalStart.headers.get('location') ?? '';
      expect(gcalLoc).toContain('calendar.app.created');
      expect(gcalLoc).toContain('login_hint=estudiante.demo%40isettrelew.edu.ar');

      const gcalDemo = await api('POST', '/api/calendario/google/demo-connect', {
        cookie: estCookie,
        body: { alarmaMinutos: 20 },
      });
      expect(gcalDemo.status).toBe(200);
      const gcalDemoBody = (await gcalDemo.json()) as { ok: boolean; syncedCount: number };
      expect(gcalDemoBody.ok).toBe(true);
      expect(gcalDemoBody.syncedCount).toBeGreaterThan(0);

      const gcalStatus = await api('GET', '/api/calendario/google/status', { cookie: estCookie });
      expect(gcalStatus.status).toBe(200);
      const gcalStatusJson = (await gcalStatus.json()) as {
        connected: boolean;
        alarmaMinutos: number;
      };
      expect(gcalStatusJson.connected).toBe(true);
      expect(gcalStatusJson.alarmaMinutos).toBe(20);

      expect((await api('POST', '/api/calendario/google/disconnect', { cookie: estCookie })).status).toBe(200);
    });

    it('issues 12h MCP tokens, executes MCP tools, enforces expiry, and allows self-revocation via MCP', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');

      // 1. Create MCP token (default 12h expiration)
      const createRes = await api('POST', '/api/admin/mcp-tokens', {
        cookie: adminCookie,
        body: {
          nombre: 'Antigravity Test 12h',
          rol: 'SECRETARIA',
          scopes: ['read:catalog', 'write:calendario'],
        },
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as {
        id: number;
        token: string;
        expiresAt: string;
      };
      expect(created.token.startsWith('siga820_mcp_')).toBe(true);
      const diffHrs = (new Date(created.expiresAt).getTime() - Date.now()) / 3600000;
      expect(diffHrs).toBeGreaterThan(11.5);
      expect(diffHrs).toBeLessThanOrEqual(12.1);

      const mcpCall = async (method: string, params?: unknown) =>
        app.fetch(
          new Request('http://localhost:8787/api/mcp', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${created.token}`,
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          }),
          env,
        );

      // 2. initialize + tools/list + siga_health
      const initRes = await mcpCall('initialize');
      expect(initRes.status).toBe(200);

      const listRes = await mcpCall('tools/list');
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
      const toolNames = listJson.result.tools.map((t) => t.name);
      expect(toolNames).toContain('siga_health');
      expect(toolNames).toContain('siga_create_evento_calendario');
      expect(toolNames).toContain('siga_revoke_self_token');
      // Not in granted scopes:
      expect(toolNames).not.toContain('siga_create_plan');

      const healthRes = await mcpCall('tools/call', { name: 'siga_health', arguments: {} });
      expect(healthRes.status).toBe(200);

      // 3. Self-revoke token via MCP tool
      const revokeRes = await mcpCall('tools/call', {
        name: 'siga_revoke_self_token',
        arguments: {},
      });
      expect(revokeRes.status).toBe(200);

      // 4. Subsequent call with revoked token -> 401
      const afterRevoke = await mcpCall('tools/call', { name: 'siga_health', arguments: {} });
      expect(afterRevoke.status).toBe(401);

      // 5. Bootstrap Admin MCP token can inspect setup status and self-revoke
      env.MCP_BOOTSTRAP_TOKEN = 'siga820_mcp_bootstrap_test_token_12345';
      const bootCall = async (method: string, params?: unknown) =>
        app.fetch(
          new Request('http://localhost:8787/api/mcp', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer siga820_mcp_bootstrap_test_token_12345',
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }),
          }),
          env,
        );

      const bootStatus = await bootCall('tools/call', { name: 'siga_setup_status', arguments: {} });
      expect(bootStatus.status).toBe(200);

      const bootRevoke = await bootCall('tools/call', {
        name: 'siga_revoke_self_token',
        arguments: {},
      });
      expect(bootRevoke.status).toBe(200);
      expect(env.MCP_BOOTSTRAP_TOKEN).toBeUndefined();

      const bootAfter = await bootCall('tools/call', { name: 'siga_setup_status', arguments: {} });
      expect(bootAfter.status).toBe(401);
    });
  });

  describe('Coordinadores de Carrera, Mesas de Final, Actas Escaneadas y Relación Fecha ↔ Alumnos', () => {
    it('allows career coordinator to open final dates, student to enroll, docente to scan acta and record linked results', async () => {
      const docenteCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');

      // Asegurar ventana FINAL abierta hoy
      const hoy = new Date().toISOString().slice(0, 10);
      await api('POST', '/api/secretaria/ventanas', {
        cookie: secCookie,
        body: {
          nombre: 'Ventana Test Finales',
          tipo: 'FINAL',
          fechaInicio: hoy,
          fechaFin: '2099-12-31',
          activa: true,
        },
      });

      // Verificar que docente.demo es coordinador de Logística2023
      const coordRes = await api('GET', '/api/coordinadores', { cookie: docenteCookie });
      expect(coordRes.status).toBe(200);
      const coordJson = (await coordRes.json()) as {
        misPlanesCoordinados: Array<{ planId: number; planCodigo: string }>;
      };
      const coordLog = coordJson.misPlanesCoordinados.find((c) => c.planCodigo === 'Logística2023');
      expect(coordLog).toBeDefined();

      // 1) Coordinador de Logística2023 NO puede crear mesa en otro plan (Multimedios2022) -> 403
      const multMat = await adapter.db
        .prepare(
          `SELECT m.id, m.plan_id FROM materias m
           JOIN planes_estudio p ON p.id = m.plan_id
           WHERE p.codigo = 'Multimedios2022' LIMIT 1`,
        )
        .first<{ id: number; plan_id: number }>();
      expect(multMat).not.toBeNull();

      const forbiddenMesa = await api('POST', '/api/mesas-final', {
        cookie: docenteCookie,
        body: {
          planId: multMat!.plan_id,
          materiaId: multMat!.id,
          llamado: '2° Llamado Diciembre 2026',
          fecha: '2026-12-18',
          hora: '18:00',
          aula: 'Aula 4',
          estado: 'ABIERTA',
        },
      });
      expect(forbiddenMesa.status).toBe(403);

      // 2) Buscar una materia de Logística2023 donde el estudiante demo pueda rendir final
      const estRes = await api('GET', '/api/estudiante/resumen', { cookie: estCookie });
      expect(estRes.status).toBe(200);
      const estData = (await estRes.json()) as {
        estudiante: { id: number };
        inscripcionesCarrera: Array<{
          planId: number;
          planCodigo: string;
          materias: Array<{
            materiaId: number;
            final: { habilitada: boolean };
          }>;
        }>;
      };
      const logCarrera = estData.inscripcionesCarrera.find((c) => c.planCodigo === 'Logística2023');
      expect(logCarrera).toBeDefined();
      const targetMat = logCarrera!.materias.find((m) => m.final.habilitada);
      expect(targetMat).toBeDefined();

      // 3) Coordinador habilita nueva fecha de final en su carrera -> 201
      const createMesa = await api('POST', '/api/mesas-final', {
        cookie: docenteCookie,
        body: {
          planId: logCarrera!.planId,
          materiaId: targetMat!.materiaId,
          fecha: '2027-02-20',
          hora: '18:30',
          aula: 'Aula Magna',
          llamado: '2° Llamado Diciembre 2026',
          estado: 'ABIERTA',
        },
      });
      expect(createMesa.status).toBe(201);
      const mesaCreated = (await createMesa.json()) as { id: number };
      expect(mesaCreated.id).toBeGreaterThan(0);

      // 4) Estudiante se inscribe en la mesa habilitada
      const inscRes = await api('POST', '/api/inscripciones/final', {
        cookie: estCookie,
        body: { mesaFinalId: mesaCreated.id },
      });
      expect(inscRes.status).toBe(201);

      // 5) Docente sube el acta escaneada (PDF) de esa mesa
      const actaRes = await api('POST', `/api/mesas-final/${mesaCreated.id}/actas`, {
        cookie: docenteCookie,
        body: {
          numeroActa: 'ACTA-2026-088',
          libro: 'Libro 12',
          folio: 'Folio 45',
          observaciones: 'Escaneada desde celular con firmas del tribunal',
          nombreArchivo: 'acta-mesa-2026.pdf',
          mimeType: 'application/pdf',
          archivoBase64: makePdfBase64('Acta Final ISET 820'),
        },
      });
      expect(actaRes.status).toBe(201);
      const actaCreated = (await actaRes.json()) as { id: number };

      // 6) Docente carga el resultado del alumno vinculado a esa fecha de final
      const resResultado = await api('POST', `/api/mesas-final/${mesaCreated.id}/resultados`, {
        cookie: docenteCookie,
        body: {
          estudianteId: estData.estudiante.id,
          asistencia: 'PRESENTE',
          condicion: 'Final',
          nota: 9,
          observaciones: 'Excelente defensa oral',
        },
      });
      expect(resResultado.status).toBe(201);

      // 7) Consultar el detalle de la fecha de final: alumnos vinculados + actas escaneadas
      const detRes = await api('GET', `/api/mesas-final/${mesaCreated.id}/detalle`, {
        cookie: docenteCookie,
      });
      expect(detRes.status).toBe(200);
      const detJson = (await detRes.json()) as {
        mesa: { id: number; aula: string; llamado: string };
        alumnos: Array<{
          estudianteId: number;
          asistencia: string;
          nota: number | null;
          condicionResultado: string | null;
          calificacionId: number | null;
        }>;
        actas: Array<{ id: number; numeroActa: string; libro: string; folio: string }>;
      };
      expect(detJson.mesa.id).toBe(mesaCreated.id);
      expect(detJson.actas.length).toBe(1);
      expect(detJson.actas[0].numeroActa).toBe('ACTA-2026-088');
      const alumnoRow = detJson.alumnos.find((a) => a.estudianteId === estData.estudiante.id);
      expect(alumnoRow).toBeDefined();
      expect(alumnoRow!.asistencia).toBe('PRESENTE');
      expect(alumnoRow!.nota).toBe(9);
      expect(alumnoRow!.condicionResultado).toBe('Final');
      expect(alumnoRow!.calificacionId).toBeGreaterThan(0);

      // 8) Descargar el PDF del acta con headers de seguridad (docente ok, estudiante 403)
      const estActaForbidden = await api('GET', `/api/actas-final/${actaCreated.id}/archivo`, {
        cookie: estCookie,
      });
      expect(estActaForbidden.status).toBe(403);

      const pdfRes = await api('GET', `/api/actas-final/${actaCreated.id}/archivo`, {
        cookie: docenteCookie,
      });
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get('content-type')).toBe('application/pdf');
      expect(pdfRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(pdfRes.headers.get('content-security-policy')).toContain('sandbox');

      // 9) Plazos separados de inscripción y baja en finales
      const mesaPlazos = await api('POST', '/api/mesas-final', {
        cookie: docenteCookie,
        body: {
          planId: logCarrera!.planId,
          materiaId: targetMat!.materiaId,
          fecha: '2029-12-20',
          hora: '19:00',
          aula: 'Aula 9',
          llamado: 'Llamado Plazos Test',
          diasLimiteInscripcion: 3,
          diasLimiteBaja: 1,
          estado: 'ABIERTA',
        },
      });
      expect(mesaPlazos.status).toBe(201);
      const mpId = ((await mesaPlazos.json()) as { id: number }).id;
      const inscPlazo = await api('POST', '/api/inscripciones/final', {
        cookie: estCookie,
        body: { mesaFinalId: mpId },
      });
      expect(inscPlazo.status).toBe(201);
      const inscPlazoId = ((await inscPlazo.json()) as { id: number }).id;
      const bajaPlazo = await api('DELETE', `/api/inscripciones/final/${inscPlazoId}`, {
        cookie: estCookie,
      });
      expect(bajaPlazo.status).toBe(200);
    });
  });

  describe('Organigrama Institucional (ROM Res. ST N° 138/14) y permiso organigrama:editar', () => {
    it('seeds official ROM hierarchy, allows SECRETARIA/ADMIN to edit/link users, and blocks DOCENTE/ESTUDIANTE', async () => {
      const secCookie = await loginAs('secretaria.demo@isettrelew.edu.ar');
      const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');

      // Lectura inicial para cualquier rol (autoseed ROM)
      const getEst = await api('GET', '/api/organigrama', { cookie: estCookie });
      expect(getEst.status).toBe(200);
      const estJson = (await getEst.json()) as { canEdit: boolean; cargos: Array<{ id: number; nombreCargo: string }> };
      expect(estJson.canEdit).toBe(false);
      expect(estJson.cargos.length).toBeGreaterThanOrEqual(8);
      expect(estJson.cargos.some((c) => c.nombreCargo.includes('Consejo Institucional'))).toBe(true);
      expect(estJson.cargos.some((c) => c.nombreCargo.includes('Dirección'))).toBe(true);

      // DOCENTE sin permiso organigrama:editar -> 403
      const docCreate = await api('POST', '/api/organigrama/cargos', {
        cookie: docCookie,
        body: { nombreCargo: 'Jefe Test', categoria: 'JEFATURA' },
      });
      expect(docCreate.status).toBe(403);

      // SECRETARIA con permiso organigrama:editar -> 201, puede editar nombre y vincular email
      const secCreate = await api('POST', '/api/organigrama/cargos', {
        cookie: secCookie,
        body: {
          parentId: estJson.cargos[0].id,
          nombreCargo: 'Jefatura de Área Técnica',
          categoria: 'JEFATURA',
          titularNombre: 'Ing. Demo Chubut',
          titularEmail: 'jefatura.tecnica@isettrelew.edu.ar',
        },
      });
      expect(secCreate.status).toBe(201);
      const createdId = ((await secCreate.json()) as { id: number }).id;

      const secUpdate = await api('PUT', `/api/organigrama/cargos/${createdId}`, {
        cookie: secCookie,
        body: { nombreCargo: 'Jefatura de Departamento Técnico' },
      });
      expect(secUpdate.status).toBe(200);

      const secDel = await api('DELETE', `/api/organigrama/cargos/${createdId}`, {
        cookie: secCookie,
      });
      expect(secDel.status).toBe(200);
    });
  });

  describe('Multi-rol, Permisos Individuales por Usuario y Bedelía (Inscripción Multi-Carrera)', () => {
    it('permite otorgar bedelia:inscribir_carrera a un usuario individual y asignar roles múltiples', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
      const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');

      // 1. DOCENTE por defecto NO tiene bedelia:inscribir_carrera -> 403 al crear estudiante
      const blocked = await api('POST', '/api/secretaria/estudiantes', {
        cookie: docCookie,
        body: {
          dni: '44998877',
          apellido: 'Bedelia',
          nombre: 'Prueba',
          planCodigo: 'Multimedios2022',
          cohorte: 2026,
        },
      });
      expect(blocked.status).toBe(403);

      // 2. Obtener ID del usuario docente
      const meDocBefore = (await (await api('GET', '/api/auth/me', { cookie: docCookie })).json()) as {
        user: { id: number; roles: string[]; permisos: string[] };
      };
      const docId = meDocBefore.user.id;
      expect(meDocBefore.user.roles).toEqual(['DOCENTE']);
      expect(meDocBefore.user.permisos).not.toContain('bedelia:inscribir_carrera');

      // 3. Admin le otorga SOLO el permiso individual bedelia:inscribir_carrera (sin darle rol SECRETARIA)
      const grantRes = await api('PUT', `/api/admin/usuarios/${docId}/accesos`, {
        cookie: adminCookie,
        body: {
          rolesExtra: [],
          overrides: [{ permiso: 'bedelia:inscribir_carrera', habilitado: true }],
        },
      });
      expect(grantRes.status).toBe(200);

      // 4. Ahora DOCENTE puede dar de alta estudiante + cuenta institucional e inscribirlo en una 2da carrera
      const createdRes = await api('POST', '/api/secretaria/estudiantes', {
        cookie: docCookie,
        body: {
          dni: '44998877',
          apellido: 'Bedelia',
          nombre: 'Prueba',
          emailContacto: 'bedelia.prueba@isettrelew.edu.ar',
          planCodigo: 'Multimedios2022',
          cohorte: 2026,
          crearUsuario: true,
        },
      });
      expect(createdRes.status).toBe(201);
      const created = (await createdRes.json()) as { id: number; usuarioId: number | null };
      expect(created.usuarioId).toBeGreaterThan(0);

      const addCarreraRes = await api('POST', `/api/secretaria/estudiantes/${created.id}/carreras`, {
        cookie: docCookie,
        body: { planCodigo: 'Logística2023', cohorte: 2026, estado: 'REGULAR' },
      });
      expect(addCarreraRes.status).toBe(201);

      // 5. Admin le asigna un segundo rol (SECRETARIA por licencia) y verificamos unión en /api/auth/me
      const multiRoleRes = await api('PUT', `/api/admin/usuarios/${docId}/accesos`, {
        cookie: adminCookie,
        body: { rolesExtra: ['SECRETARIA'], overrides: [] },
      });
      expect(multiRoleRes.status).toBe(200);

      const meDocAfter = (await (await api('GET', '/api/auth/me', { cookie: docCookie })).json()) as {
        user: { roles: string[]; permisos: string[] };
      };
      expect(meDocAfter.user.roles).toContain('DOCENTE');
      expect(meDocAfter.user.roles).toContain('SECRETARIA');
      expect(meDocAfter.user.permisos).toContain('bedelia:inscribir_carrera');
      expect(meDocAfter.user.permisos).toContain('organigrama:editar');

      // Limpiar accesos del usuario demo
      await api('PUT', `/api/admin/usuarios/${docId}/accesos`, {
        cookie: adminCookie,
        body: { rolesExtra: [], overrides: [] },
      });
    });
  });

  describe('ABM de Roles de Cátedra y asignación dinámica', () => {
    it('autoseedea los 7 roles institucionales, permite ABM completo y asignar roles nuevos a cátedras', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
      const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');

      // 1. GET /api/roles-catedra autenticado autoseedea los 7 roles base
      const listRes = await api('GET', '/api/roles-catedra', { cookie: docCookie });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        roles: Array<{ id: number; codigo: string; nombre: string; activo: boolean }>;
      };
      const codigos = listJson.roles.map((r) => r.codigo);
      expect(codigos).toEqual(
        expect.arrayContaining([
          'TITULAR',
          'PAREJA_PEDAGOGICA',
          'INTERINO',
          'SUPLENTE',
          'AYUDANTE',
          'JTP',
          'TUTOR',
        ]),
      );

      // 2. Docente sin permiso no puede crear roles
      const forbiddenRes = await api('POST', '/api/roles-catedra', {
        cookie: docCookie,
        body: { codigo: 'ADSCRIPTO', nombre: 'Docente Adscripto', orden: 80 },
      });
      expect(forbiddenRes.status).toBe(403);

      // 3. Admin crea un rol nuevo ADSCRIPTO
      const createRes = await api('POST', '/api/roles-catedra', {
        cookie: adminCookie,
        body: {
          codigo: 'adscripto',
          nombre: 'Docente Adscripto',
          descripcion: 'Colaboración en prácticas',
          orden: 80,
          activo: true,
        },
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: number; codigo: string };
      expect(created.codigo).toBe('ADSCRIPTO');

      // 4. Admin asigna el rol nuevo ADSCRIPTO a una cátedra existente (sin error de CHECK ni Zod)
      const catsRes = await api('GET', '/api/admin/catedras', { cookie: adminCookie });
      const catsJson = (await catsRes.json()) as { catedras: Array<{ id: number }> };
      const docsRes = await api('GET', '/api/admin/docentes', { cookie: adminCookie });
      const docsJson = (await docsRes.json()) as { docentes: Array<{ id: number }> };
      expect(catsJson.catedras.length).toBeGreaterThan(0);
      expect(docsJson.docentes.length).toBeGreaterThan(0);

      const catedraId = catsJson.catedras[0].id;
      const docenteId = docsJson.docentes[0].id;

      const assignRes = await api('POST', `/api/admin/catedras/${catedraId}/docentes`, {
        cookie: adminCookie,
        body: { docentePerfilId: docenteId, rolEnCatedra: 'ADSCRIPTO' },
      });
      expect(assignRes.status).toBe(201);

      // 5. No permite eliminar un rol que está en uso
      const delInUse = await api('DELETE', `/api/roles-catedra/${created.id}`, {
        cookie: adminCookie,
      });
      expect(delInUse.status).toBe(409);

      // 6. PUT permite editar el rol
      const updRes = await api('PUT', `/api/roles-catedra/${created.id}`, {
        cookie: adminCookie,
        body: {
          codigo: 'ADSCRIPTO',
          nombre: 'Adscripto de Cátedra',
          descripcion: 'Actualizado',
          orden: 85,
          activo: true,
        },
      });
      expect(updRes.status).toBe(200);

      // 7. Rol inexistente/inactivo es rechazado al asignar docente
      const invalidRolRes = await api('POST', `/api/admin/catedras/${catedraId}/docentes`, {
        cookie: adminCookie,
        body: { docentePerfilId: docenteId, rolEnCatedra: 'ROL_INEXISTENTE' },
      });
      expect(invalidRolRes.status).toBe(400);

      // 8. Restaura TITULAR y permite eliminar ADSCRIPTO
      const restoreRes = await api('POST', `/api/admin/catedras/${catedraId}/docentes`, {
        cookie: adminCookie,
        body: { docentePerfilId: docenteId, rolEnCatedra: 'TITULAR' },
      });
      expect(restoreRes.status).toBe(201);

      const delRes = await api('DELETE', `/api/roles-catedra/${created.id}`, {
        cookie: adminCookie,
      });
      expect(delRes.status).toBe(200);
    });
  });

  describe('Asistente Gemini RBAC (asistente:usar) y Conversaciones', () => {
    it('enforces asistente:usar by role and per-user override on conversations and chat', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');

      // 1. Con permiso habilitado por defecto, puede listar sus conversaciones y recibe contexto personalizado
      const statusEstRes = await api('GET', '/api/asistente/status', { cookie: estCookie });
      expect(statusEstRes.status).toBe(200);
      const statusEst = (await statusEstRes.json()) as { profileSummary?: string[] };
      expect(statusEst.profileSummary?.some((b) => b.includes('Legajo'))).toBe(true);

      const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');
      const statusDocRes = await api('GET', '/api/asistente/status', { cookie: docCookie });
      expect(statusDocRes.status).toBe(200);
      const statusDoc = (await statusDocRes.json()) as { profileSummary?: string[] };
      expect(statusDoc.profileSummary?.some((b) => b.includes('cátedra'))).toBe(true);

      const okBefore = await api('GET', '/api/asistente/conversaciones', { cookie: estCookie });
      expect(okBefore.status).toBe(200);
      const okJson = (await okBefore.json()) as { conversaciones: unknown[] };
      expect(Array.isArray(okJson.conversaciones)).toBe(true);

      // 2. Admin revoca asistente:usar para el rol ESTUDIANTE
      const revokeRole = await api('PUT', '/api/admin/rbac/toggle', {
        cookie: adminCookie,
        body: { rol: 'ESTUDIANTE', permiso: 'asistente:usar', habilitado: false },
      });
      expect(revokeRole.status).toBe(200);

      // 3. Estudiante queda inmediatamente bloqueado (403) en conversaciones y chat
      const blockedList = await api('GET', '/api/asistente/conversaciones', { cookie: estCookie });
      expect(blockedList.status).toBe(403);
      const blockedChat = await api('POST', '/api/asistente/chat', {
        cookie: estCookie,
        body: { messages: [{ role: 'user', text: 'Hola' }] },
      });
      expect(blockedChat.status).toBe(403);

      // 4. Admin otorga override individual a este estudiante y recupera el acceso
      const meEst = (await (await api('GET', '/api/auth/me', { cookie: estCookie })).json()) as {
        user: { id: number };
      };
      const grantUser = await api('PUT', `/api/admin/usuarios/${meEst.user.id}/accesos`, {
        cookie: adminCookie,
        body: {
          rolesExtra: [],
          overrides: [{ permiso: 'asistente:usar', habilitado: true }],
        },
      });
      expect(grantUser.status).toBe(200);

      const okOverride = await api('GET', '/api/asistente/conversaciones', { cookie: estCookie });
      expect(okOverride.status).toBe(200);

      // Limpiar override y restaurar permiso del rol
      await api('PUT', `/api/admin/usuarios/${meEst.user.id}/accesos`, {
        cookie: adminCookie,
        body: { rolesExtra: [], overrides: [] },
      });
      await api('PUT', `/api/admin/rbac/toggle`, {
        cookie: adminCookie,
        body: { rol: 'ESTUDIANTE', permiso: 'asistente:usar', habilitado: true },
      });

      // 5. Permisos asistente:subir_imagenes y asistente:exportar_archivos
      const stEstImg = (await (await api('GET', '/api/asistente/status', { cookie: estCookie })).json()) as {
        canUploadImages?: boolean;
        canExportFiles?: boolean;
      };
      expect(stEstImg.canUploadImages).toBe(false);
      expect(stEstImg.canExportFiles).toBe(false);
      const stDocImg = (await (await api('GET', '/api/asistente/status', { cookie: docCookie })).json()) as {
        canUploadImages?: boolean;
        canExportFiles?: boolean;
      };
      expect(stDocImg.canUploadImages).toBe(true);
      expect(stDocImg.canExportFiles).toBe(true);

      // Estudiante sin permiso asistente:exportar_archivos recibe 403 al intentar descargar
      const exportBlocked = await api('GET', '/api/asistente/archivos/inexistente123', {
        cookie: estCookie,
      });
      expect(exportBlocked.status).toBe(403);

      env.GEMINI_API_KEY = 'AIzaSyTestDummyKeyForRbacImageCheck123';
      const imgBlocked = await api('POST', '/api/asistente/chat', {
        cookie: estCookie,
        body: {
          messages: [{ role: 'user', text: 'Analizá esta imagen' }],
          attachments: [
            {
              mimeType: 'image/png',
              dataBase64:
                'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGO4o6ZGEmIY1TCqYfhqAAATqigQ9JeO5gAAAABJRU5ErkJggg==',
              name: 'test.png',
            },
          ],
        },
      });
      expect(imgBlocked.status).toBe(403);
      env.GEMINI_API_KEY = undefined;

      // 6. Puente QR de escaneo móvil: bloqueado a ESTUDIANTE (403), flujo completo en DOCENTE y limpieza automática
      expect((await api('POST', '/api/asistente/scan-session', { cookie: estCookie })).status).toBe(403);
      const scanCreate = await api('POST', '/api/asistente/scan-session', { cookie: docCookie });
      expect(scanCreate.status).toBe(200);
      const { token: scanToken } = (await scanCreate.json()) as { token: string };
      expect(scanToken.length).toBeGreaterThan(20);

      const infoRes = await api('GET', `/api/asistente/scan-session/${scanToken}/info`);
      expect(infoRes.status).toBe(200);

      const uploadRes = await api('POST', `/api/asistente/scan-session/${scanToken}/upload`, {
        body: {
          mimeType: 'image/png',
          dataBase64:
            'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGO4o6ZGEmIY1TCqYfhqAAATqigQ9JeO5gAAAABJRU5ErkJggg==',
          name: 'hoja-escaneada.png',
        },
      });
      expect(uploadRes.status).toBe(200);

      // Segundo upload sobre el mismo QR es rechazado (un solo uso)
      const secondUpload = await api('POST', `/api/asistente/scan-session/${scanToken}/upload`, {
        body: {
          mimeType: 'image/png',
          dataBase64:
            'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGO4o6ZGEmIY1TCqYfhqAAATqigQ9JeO5gAAAABJRU5ErkJggg==',
        },
      });
      expect(secondUpload.status).toBe(410);

      // Polling de la PC recibe la imagen y la borra de la BD al consumirla
      const poll1 = (await (
        await api('GET', `/api/asistente/scan-session/${scanToken}`, { cookie: docCookie })
      ).json()) as { status: string; name?: string };
      expect(poll1.status).toBe('UPLOADED');
      expect(poll1.name).toBe('hoja-escaneada.png');

      const poll2 = (await (
        await api('GET', `/api/asistente/scan-session/${scanToken}`, { cookie: docCookie })
      ).json()) as { status: string };
      expect(poll2.status).toBe('EXPIRED');
    });

    it('supports configurable API and assistant rate limiting via /api/admin/advanced/rate-limit', async () => {
      const adminCookie = await loginAs('admin.demo@isettrelew.edu.ar');
      const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');

      // Non-admin blocked
      expect((await api('GET', '/api/admin/advanced/rate-limit', { cookie: estCookie })).status).toBe(403);

      // Admin reads default config
      const getRes = await api('GET', '/api/admin/advanced/rate-limit', { cookie: adminCookie });
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as {
        config: { enabled: boolean; apiMaxRequests: number; asistenteMaxRequests: number };
      };
      expect(getJson.config.enabled).toBe(true);

      // Admin updates rate limit to a strict value (asistenteMaxRequests = 1) and resets buckets
      const putRes = await api('PUT', '/api/admin/advanced/rate-limit', {
        cookie: adminCookie,
        body: {
          enabled: true,
          windowSeconds: 60,
          apiMaxRequests: 240,
          authMaxRequests: 40,
          asistenteMaxRequests: 1,
          asistenteDailyLimitPerUser: 80,
        },
      });
      expect(putRes.status).toBe(200);
      await api('POST', '/api/admin/advanced/rate-limit/reset', { cookie: adminCookie });

      // First request passes middleware (returns 400 because no GEMINI_API_KEY in test env)
      const r1 = await api('POST', '/api/asistente/chat', {
        cookie: estCookie,
        body: { messages: [{ role: 'user', text: 'Hola 1' }] },
      });
      expect(r1.status).toBe(400);

      // Second request in same window is rejected with 429 Too Many Requests
      const r2 = await api('POST', '/api/asistente/chat', {
        cookie: estCookie,
        body: { messages: [{ role: 'user', text: 'Hola 2' }] },
      });
      expect(r2.status).toBe(429);

      // Restore defaults
      await api('PUT', '/api/admin/advanced/rate-limit', {
        cookie: adminCookie,
        body: {
          enabled: true,
          windowSeconds: 60,
          apiMaxRequests: 240,
          authMaxRequests: 40,
          asistenteMaxRequests: 15,
          asistenteDailyLimitPerUser: 80,
        },
      });
      await api('POST', '/api/admin/advanced/rate-limit/reset', { cookie: adminCookie });
    });
  });
});

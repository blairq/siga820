import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeD1Database, type NodeD1Adapter } from '../../src/db/node-d1-adapter';
import { seedDemoData } from '../../src/db/seed';
import { createApp } from '../../src/worker/app';
import type { Env } from '../../src/worker/env';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'src/db/migrations');
const TEST_SECRET = 'super-secret-key-for-siga820-resumable-uploads-1234';

function sha256Hex(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeLargePdf(sizeBytes: number): Uint8Array {
  const header = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%', 'utf-8');
  const footer = Buffer.from('\n%%EOF\n', 'utf-8');
  const fillerLen = Math.max(0, sizeBytes - header.length - footer.length);
  const filler = Buffer.alloc(fillerLen, 'A');
  return new Uint8Array(Buffer.concat([header, filler, footer]));
}

describe('Resumable Chunked Upload Standard (SHA-256 + Resume + Security)', () => {
  let adapter: NodeD1Adapter;
  let env: Env;
  const app = createApp();

  async function loginAs(email: string): Promise<string> {
    const res = await app.fetch(
      new Request('http://localhost:8787/api/auth/demo-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  beforeAll(async () => {
    adapter = createNodeD1Database(':memory:');
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      await adapter.db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8'));
    }
    await seedDemoData(adapter.db);
    env = {
      DB: adapter.db,
      AUTH_MODE: 'demo',
      ALLOWED_DOMAINS: 'isettrelew.edu.ar',
      ALLOWED_EMAILS: 'isfd820@chubut.edu.ar',
      SESSION_SECRET: TEST_SECRET,
    };
  });

  afterAll(() => {
    adapter.close();
  });

  it('uploads a multi-chunk PDF, simulates mid-transfer network interruption, resumes from exact offset, verifies SHA-256 and serves identical bytes', async () => {
    const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');
    const docCookie = await loginAs('docente.demo@isettrelew.edu.ar');

    // 70 KB PDF dividido en bloques de 20 KB -> 4 chunks (20, 20, 20, 10 KB)
    const pdfBytes = makeLargePdf(70 * 1024);
    const fullHash = sha256Hex(pdfBytes);
    const chunkSize = 20 * 1024;

    // 0. Verificar que un tipo de documento ya APROBADO en el legajo devuelve 409
    const blockedApproved = await app.fetch(
      new Request('http://localhost:8787/api/uploads/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: estCookie },
        body: JSON.stringify({
          target: 'documento_estudiante',
          fileName: 'titulo-duplicado.pdf',
          mimeType: 'application/pdf',
          totalBytes: pdfBytes.byteLength,
          chunkSize,
          expectedSha256: fullHash,
          metadata: { tipoDocumento: 'TITULO_SECUNDARIO' },
        }),
      }),
      env,
    );
    expect(blockedApproved.status).toBe(409);

    // 1. Iniciar sesión de subida con un tipo aún no aprobado
    const initRes = await app.fetch(
      new Request('http://localhost:8787/api/uploads/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: estCookie },
        body: JSON.stringify({
          target: 'documento_estudiante',
          fileName: 'certificado-medico-escaneado.pdf',
          mimeType: 'application/pdf',
          totalBytes: pdfBytes.byteLength,
          chunkSize,
          expectedSha256: fullHash,
          metadata: { tipoDocumento: 'CERTIFICADO_MEDICO' },
        }),
      }),
      env,
    );
    expect(initRes.status).toBe(201);
    const initJson = (await initRes.json()) as { uploadId: string; totalChunks: number };
    expect(initJson.totalChunks).toBe(4);
    const { uploadId } = initJson;

    const uploadChunk = async (idx: number, cookie: string, badSha?: string) => {
      const slice = pdfBytes.slice(idx * chunkSize, Math.min(pdfBytes.byteLength, (idx + 1) * chunkSize));
      return app.fetch(
        new Request(`http://localhost:8787/api/uploads/sessions/${uploadId}/chunk/${idx}`, {
          method: 'PUT',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/octet-stream',
            'X-Chunk-Sha256': badSha ?? sha256Hex(slice),
          },
          body: slice,
        }),
        env,
      );
    };

    // 2. Subir chunks 0 y 1 (57% del archivo)
    expect((await uploadChunk(0, estCookie)).status).toBe(200);
    expect((await uploadChunk(1, estCookie)).status).toBe(200);

    // 3. Simular corrupción de red en chunk 2 -> rechazado con 400
    expect((await uploadChunk(2, estCookie, '0'.repeat(64))).status).toBe(400);

    // 4. Otro usuario intenta leer o inyectar en esta sesión -> 403
    const otherStatus = await app.fetch(
      new Request(`http://localhost:8787/api/uploads/sessions/${uploadId}`, {
        headers: { Cookie: docCookie },
      }),
      env,
    );
    expect(otherStatus.status).toBe(403);
    expect((await uploadChunk(2, docCookie)).status).toBe(403);

    // 5. Intentar completar faltando chunks -> 409 con lista exacta de recibidos
    const earlyComplete = await app.fetch(
      new Request(`http://localhost:8787/api/uploads/sessions/${uploadId}/complete`, {
        method: 'POST',
        headers: { Cookie: estCookie },
      }),
      env,
    );
    expect(earlyComplete.status).toBe(409);

    // 6. Consultar estado para reanudar exactamente desde donde quedó (chunks 0 y 1 ya confirmados)
    const statusRes = await app.fetch(
      new Request(`http://localhost:8787/api/uploads/sessions/${uploadId}`, {
        headers: { Cookie: estCookie },
      }),
      env,
    );
    expect(statusRes.status).toBe(200);
    const stJson = (await statusRes.json()) as { receivedChunks: number[]; uploadedBytes: number };
    expect(stJson.receivedChunks).toEqual([0, 1]);
    expect(stJson.uploadedBytes).toBe(40 * 1024);

    // 7. Reenviar chunk 1 (idempotencia) y subir chunks faltantes 2 y 3
    expect((await uploadChunk(1, estCookie)).status).toBe(200);
    expect((await uploadChunk(2, estCookie)).status).toBe(200);
    expect((await uploadChunk(3, estCookie)).status).toBe(200);

    // 8. Completar subida
    const compRes = await app.fetch(
      new Request(`http://localhost:8787/api/uploads/sessions/${uploadId}/complete`, {
        method: 'POST',
        headers: { Cookie: estCookie },
      }),
      env,
    );
    expect(compRes.status).toBe(201);
    const compJson = (await compRes.json()) as { id: number; sha256: string; tamanoBytes: number };
    expect(compJson.sha256).toBe(fullHash);
    expect(compJson.tamanoBytes).toBe(pdfBytes.byteLength);

    // 9. Verificar que el PDF descargado es byte-a-byte idéntico al original
    const dlRes = await app.fetch(
      new Request(`http://localhost:8787/api/documentos/${compJson.id}/archivo`, {
        headers: { Cookie: estCookie },
      }),
      env,
    );
    expect(dlRes.status).toBe(200);
    const dlBytes = new Uint8Array(await dlRes.arrayBuffer());
    expect(sha256Hex(dlBytes)).toBe(fullHash);
  });

  it('rejects binary videos on init and fake spoofed PDFs on complete', async () => {
    const estCookie = await loginAs('estudiante.demo@isettrelew.edu.ar');

    // Video rechazado inmediatamente al crear sesión
    const vidRes = await app.fetch(
      new Request('http://localhost:8787/api/uploads/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: estCookie },
        body: JSON.stringify({
          target: 'documento_estudiante',
          fileName: 'clase.mp4',
          mimeType: 'video/mp4',
          totalBytes: 100000,
        }),
      }),
      env,
    );
    expect(vidRes.status).toBe(400);

    // Archivo de texto disfrazado de PDF -> falla magic bytes en /complete
    const fakeBytes = new Uint8Array(Buffer.from('NO_SOY_UN_PDF_VALIDO_123456', 'utf-8'));
    const initFake = await app.fetch(
      new Request('http://localhost:8787/api/uploads/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: estCookie },
        body: JSON.stringify({
          target: 'documento_estudiante',
          fileName: 'falso.pdf',
          mimeType: 'application/pdf',
          totalBytes: fakeBytes.byteLength,
          chunkSize: 16 * 1024,
          metadata: { tipoDocumento: 'OTRO' },
        }),
      }),
      env,
    );
    expect(initFake.status).toBe(201);
    const { uploadId } = (await initFake.json()) as { uploadId: string };

    const putRes = await app.fetch(
      new Request(`http://localhost:8787/api/uploads/sessions/${uploadId}/chunk/0`, {
        method: 'PUT',
        headers: {
          Cookie: estCookie,
          'Content-Type': 'application/octet-stream',
          'X-Chunk-Sha256': sha256Hex(fakeBytes),
        },
        body: fakeBytes,
      }),
      env,
    );
    expect(putRes.status).toBe(200);

    const compFake = await app.fetch(
      new Request(`http://localhost:8787/api/uploads/sessions/${uploadId}/complete`, {
        method: 'POST',
        headers: { Cookie: estCookie },
      }),
      env,
    );
    expect(compFake.status).toBe(415);
  });
});

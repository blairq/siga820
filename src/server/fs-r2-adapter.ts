import fs from 'node:fs';
import path from 'node:path';

/**
 * Adaptador compatible con la interfaz `R2Bucket` de Cloudflare Workers
 * respaldado por un directorio local o montado vía FUSE (ej. Google Workspace Drive
 * con `rclone mount` o Google Drive Desktop).
 *
 * Permite que el Worker siga siendo 100% Web Standards puro mientras en despliegue
 * Node/Workspace los archivos grandes (PDFs, videos MP4/WebM, programas) se guardan
 * directamente en el Drive montado por FUSE.
 */
export function createFsR2Bucket(baseDir: string): R2Bucket {
  const resolvedBase = path.resolve(baseDir);
  fs.mkdirSync(resolvedBase, { recursive: true });

  function resolveKeyPath(key: string): string {
    const clean = key.replace(/^\/+/, '').replace(/\.\.(\/|\\|$)/g, '');
    const full = path.resolve(resolvedBase, clean);
    if (!full.startsWith(resolvedBase)) {
      throw new Error('Ruta de archivo fuera del directorio raíz permitido.');
    }
    return full;
  }

  function metaPathFor(filePath: string): string {
    return `${filePath}.meta.json`;
  }

  const bucket = {
    async put(
      key: string,
      value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
      options?: R2PutOptions,
    ): Promise<R2Object> {
      const fullPath = resolveKeyPath(key);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });

      let buffer: Buffer;
      if (value === null) {
        buffer = Buffer.alloc(0);
      } else if (typeof value === 'string') {
        buffer = Buffer.from(value, 'utf-8');
      } else if (value instanceof ArrayBuffer) {
        buffer = Buffer.from(new Uint8Array(value));
      } else if (ArrayBuffer.isView(value)) {
        buffer = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      } else if (typeof Blob !== 'undefined' && value instanceof Blob) {
        buffer = Buffer.from(await value.arrayBuffer());
      } else if (typeof (value as ReadableStream).getReader === 'function') {
        const reader = (value as ReadableStream<Uint8Array>).getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          if (chunk) chunks.push(chunk);
        }
        buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      } else {
        buffer = Buffer.alloc(0);
      }

      fs.writeFileSync(fullPath, buffer);
      const httpMetadata =
        options?.httpMetadata && !(options.httpMetadata instanceof Headers)
          ? options.httpMetadata
          : {};
      fs.writeFileSync(
        metaPathFor(fullPath),
        JSON.stringify({
          contentType: httpMetadata.contentType ?? 'application/octet-stream',
          size: buffer.byteLength,
          uploaded: new Date().toISOString(),
        }),
        'utf-8',
      );

      return {
        key,
        size: buffer.byteLength,
        etag: `fs-${buffer.byteLength}`,
        httpEtag: `"fs-${buffer.byteLength}"`,
        uploaded: new Date(),
        httpMetadata,
        customMetadata: options?.customMetadata ?? {},
      } as unknown as R2Object;
    },

    async get(key: string): Promise<R2ObjectBody | null> {
      const fullPath = resolveKeyPath(key);
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        return null;
      }
      const stat = fs.statSync(fullPath);
      let contentType = 'application/octet-stream';
      const mPath = metaPathFor(fullPath);
      if (fs.existsSync(mPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(mPath, 'utf-8')) as { contentType?: string };
          if (meta.contentType) contentType = meta.contentType;
        } catch {
          // ignore corrupted metadata
        }
      }

      const data = fs.readFileSync(fullPath);
      const uint8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

      return {
        key,
        size: stat.size,
        etag: `fs-${stat.size}`,
        httpEtag: `"fs-${stat.size}"`,
        uploaded: stat.mtime,
        httpMetadata: { contentType },
        customMetadata: {},
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(uint8);
            controller.close();
          },
        }),
        async arrayBuffer(): Promise<ArrayBuffer> {
          return uint8.slice().buffer;
        },
        async text(): Promise<string> {
          return data.toString('utf-8');
        },
        async json<T = unknown>(): Promise<T> {
          return JSON.parse(data.toString('utf-8')) as T;
        },
        async blob(): Promise<Blob> {
          return new Blob([uint8], { type: contentType });
        },
      } as unknown as R2ObjectBody;
    },

    async delete(keys: string | string[]): Promise<void> {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        const fullPath = resolveKeyPath(k);
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
        const mPath = metaPathFor(fullPath);
        if (fs.existsSync(mPath)) fs.unlinkSync(mPath);
      }
    },

    async head(key: string): Promise<R2Object | null> {
      const fullPath = resolveKeyPath(key);
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return null;
      const stat = fs.statSync(fullPath);
      return {
        key,
        size: stat.size,
        etag: `fs-${stat.size}`,
        httpEtag: `"fs-${stat.size}"`,
        uploaded: stat.mtime,
        httpMetadata: {},
        customMetadata: {},
      } as unknown as R2Object;
    },
  };

  return bucket as unknown as R2Bucket;
}

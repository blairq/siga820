/**
 * Cliente estándar de subida reanudable por bloques (Resumable Chunked Upload)
 * - Progreso byte-a-byte real con XMLHttpRequest (`upload.onprogress`)
 * - Verificación criptográfica SHA-256 por bloque y total (Web Crypto API)
 * - Pausa / Reanudación exacta desde el último bloque confirmado en el servidor
 * - Reintento automático con backoff exponencial (1s -> 2s -> 4s) ante microcortes 4G/Wi-Fi
 * - Mantiene el File en memoria para reanudar sin volver a escanear ni reseleccionar
 */

export type UploadTarget = 'documento_estudiante' | 'acta_final' | 'catedra_documento';

export type UploadStatus =
  | 'idle'
  | 'hashing'
  | 'uploading'
  | 'paused'
  | 'finalizing'
  | 'completed'
  | 'error';

export interface ResumableUploadState {
  uploadId: string | null;
  fileName: string;
  totalBytes: number;
  uploadedBytes: number;
  percent: number;
  currentChunk: number;
  totalChunks: number;
  status: UploadStatus;
  error: string | null;
  sha256: string | null;
  result: Record<string, unknown> | null;
}

const DEFAULT_CHUNK_SIZE = 256 * 1024; // 256 KB
const MAX_AUTO_RETRIES = 3;

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (!crypto?.subtle) return '';
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function putChunkWithProgress(
  url: string,
  chunk: ArrayBuffer,
  chunkSha256: string,
  onProgress: (loaded: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    if (chunkSha256) xhr.setRequestHeader('X-Chunk-Sha256', chunkSha256);

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Subida pausada por el usuario', 'AbortError'));
    };
    if (signal.aborted) {
      reject(new DOMException('Subida pausada por el usuario', 'AbortError'));
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(ev.loaded);
    };

    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(chunk.byteLength);
        resolve();
      } else {
        let msg = `Error HTTP ${xhr.status}`;
        try {
          const parsed = JSON.parse(xhr.responseText) as { error?: string };
          if (parsed.error) msg = parsed.error;
        } catch {
          // ignore
        }
        const err = new Error(msg) as Error & { status?: number };
        err.status = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Se interrumpió la conexión de red durante la subida.'));
    };

    xhr.ontimeout = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Tiempo de espera agotado al subir un bloque.'));
    };

    xhr.timeout = 30000;
    xhr.send(chunk);
  });
}

export class ResumableUploader {
  private file: File;
  private target: UploadTarget;
  private metadata: Record<string, unknown>;
  private chunkSize: number;
  private onState: (state: ResumableUploadState) => void;

  private state: ResumableUploadState;
  private receivedSet = new Set<number>();
  private abortController: AbortController | null = null;

  constructor(params: {
    file: File;
    target: UploadTarget;
    metadata: Record<string, unknown>;
    chunkSize?: number;
    onState: (state: ResumableUploadState) => void;
  }) {
    this.file = params.file;
    this.target = params.target;
    this.metadata = params.metadata;
    this.chunkSize = params.chunkSize ?? DEFAULT_CHUNK_SIZE;
    this.onState = params.onState;

    const totalChunks = Math.max(1, Math.ceil(this.file.size / this.chunkSize));
    this.state = {
      uploadId: null,
      fileName: this.file.name,
      totalBytes: this.file.size,
      uploadedBytes: 0,
      percent: 0,
      currentChunk: 0,
      totalChunks,
      status: 'idle',
      error: null,
      sha256: null,
      result: null,
    };
  }

  private emit(patch: Partial<ResumableUploadState>) {
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
  }

  public pause() {
    this.abortController?.abort();
    this.abortController = null;
    if (this.state.status === 'uploading' || this.state.status === 'hashing') {
      this.emit({ status: 'paused', error: null });
    }
  }

  public async cancel() {
    this.abortController?.abort();
    this.abortController = null;
    if (this.state.uploadId) {
      await fetch(`/api/uploads/sessions/${encodeURIComponent(this.state.uploadId)}`, {
        method: 'DELETE',
        credentials: 'include',
      }).catch(() => {});
    }
    this.emit({ status: 'idle', uploadId: null, uploadedBytes: 0, percent: 0, error: null });
  }

  /**
   * Inicia o reanuda la subida desde el último bloque confirmado en el servidor.
   */
  public async startOrResume(): Promise<Record<string, unknown>> {
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    try {
      // 1. Calcular SHA-256 del archivo una sola vez
      if (!this.state.sha256) {
        this.emit({ status: 'hashing', error: null });
        const fullBuf = await this.file.arrayBuffer();
        const hash = await sha256Hex(fullBuf);
        this.emit({ sha256: hash || null });
      }

      // 2. Crear sesión o consultar qué bloques ya recibió el servidor si estamos reanudando
      if (!this.state.uploadId) {
        const res = await fetch('/api/uploads/sessions', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            target: this.target,
            fileName: this.file.name,
            mimeType: this.file.type || 'application/pdf',
            totalBytes: this.file.size,
            chunkSize: this.chunkSize,
            expectedSha256: this.state.sha256 || undefined,
            metadata: this.metadata,
          }),
          signal,
        });
        const data = (await res.json().catch(() => ({}))) as {
          uploadId?: string;
          chunkSize?: number;
          totalChunks?: number;
          error?: string;
        };
        if (!res.ok || !data.uploadId) {
          throw new Error(data.error || `No se pudo iniciar la subida (HTTP ${res.status}).`);
        }
        this.chunkSize = data.chunkSize ?? this.chunkSize;
        this.emit({
          uploadId: data.uploadId,
          totalChunks: data.totalChunks ?? this.state.totalChunks,
        });
      } else {
        // Consultar al servidor qué chunks ya están guardados para retomar exacto desde ahí
        const stRes = await fetch(
          `/api/uploads/sessions/${encodeURIComponent(this.state.uploadId)}`,
          { credentials: 'include', signal },
        );
        if (stRes.ok) {
          const stData = (await stRes.json()) as {
            status: string;
            receivedChunks: number[];
            result?: Record<string, unknown> | null;
          };
          if (stData.status === 'COMPLETED' && stData.result) {
            this.emit({
              status: 'completed',
              uploadedBytes: this.file.size,
              percent: 100,
              result: stData.result,
            });
            return stData.result;
          }
          this.receivedSet = new Set(stData.receivedChunks ?? []);
        } else if (stRes.status === 404) {
          // Sesión expirada: reiniciar sesión automáticamente manteniendo el File en memoria
          this.state.uploadId = null;
          this.receivedSet.clear();
          return this.startOrResume();
        }
      }

      // 3. Subir únicamente los bloques faltantes con progreso real y reintento automático
      this.emit({ status: 'uploading', error: null });
      const totalChunks = this.state.totalChunks;

      const computeConfirmedBytes = () => {
        let sum = 0;
        for (const idx of this.receivedSet) {
          const start = idx * this.chunkSize;
          const end = Math.min(this.file.size, start + this.chunkSize);
          sum += Math.max(0, end - start);
        }
        return sum;
      };

      for (let i = 0; i < totalChunks; i += 1) {
        if (this.receivedSet.has(i)) continue;
        if (signal.aborted) throw new DOMException('Pausado', 'AbortError');

        const start = i * this.chunkSize;
        const end = Math.min(this.file.size, start + this.chunkSize);
        const sliceBuf = await this.file.slice(start, end).arrayBuffer();
        const chunkSha = await sha256Hex(sliceBuf);
        const confirmedBefore = computeConfirmedBytes();

        let lastErr: Error | null = null;
        for (let attempt = 0; attempt < MAX_AUTO_RETRIES; attempt += 1) {
          try {
            await putChunkWithProgress(
              `/api/uploads/sessions/${encodeURIComponent(this.state.uploadId!)}/chunk/${i}`,
              sliceBuf,
              chunkSha,
              (loaded) => {
                const totalLoaded = Math.min(this.file.size, confirmedBefore + loaded);
                const pct = Math.min(99, Math.round((totalLoaded / this.file.size) * 100));
                this.emit({
                  uploadedBytes: totalLoaded,
                  percent: pct,
                  currentChunk: i + 1,
                });
              },
              signal,
            );
            lastErr = null;
            break;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            const status = (err as { status?: number })?.status;
            // Errores 4xx de validación (salvo 408/429) no se reintentan en loop ciego
            if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
              throw err;
            }
            lastErr = err instanceof Error ? err : new Error('Error de red al subir bloque');
            if (attempt < MAX_AUTO_RETRIES - 1) {
              await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
            }
          }
        }
        if (lastErr) throw lastErr;

        this.receivedSet.add(i);
        const confirmedAfter = computeConfirmedBytes();
        this.emit({
          uploadedBytes: confirmedAfter,
          percent: Math.min(99, Math.round((confirmedAfter / this.file.size) * 100)),
          currentChunk: i + 1,
        });
      }

      // 4. Finalizar y verificar integridad en servidor
      this.emit({ status: 'finalizing' });
      const compRes = await fetch(
        `/api/uploads/sessions/${encodeURIComponent(this.state.uploadId!)}/complete`,
        { method: 'POST', credentials: 'include', signal },
      );
      const compData = (await compRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!compRes.ok) {
        throw new Error(String(compData.error || `Error finalizando la subida (HTTP ${compRes.status}).`));
      }

      this.emit({
        status: 'completed',
        uploadedBytes: this.file.size,
        percent: 100,
        result: compData,
      });
      return compData;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        this.emit({ status: 'paused', error: null });
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Error de subida';
      this.emit({ status: 'error', error: msg });
      throw err;
    }
  }
}

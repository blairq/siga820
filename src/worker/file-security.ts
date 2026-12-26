/**
 * Módulo de seguridad para carga y entrega de archivos (PDFs e imágenes) — SIGA 820.
 * 100% Web Standards puro (sin imports de Node.js).
 *
 * Controles aplicados:
 * 1. Bloqueo total de videos binarios (solo se admiten URLs de YouTube).
 * 2. Bloqueo de formatos peligrosos (SVG, HTML, JS, ejecutables, ZIP con macros).
 * 3. Verificación obligatoria de magic bytes (no se confía en Content-Type ni extensión).
 * 4. Límites estrictos de tamaño: PDF <= 5 MB, Imágenes (JPG/PNG/WebP) <= 2 MB.
 * 5. Cuotas de cantidad por entidad (evita agotamiento de espacio/DoS).
 * 6. Headers defensivos al servir archivos (nosniff + CSP sandbox).
 */

export const SECURITY_LIMITS = {
  maxPdfBytes: 5 * 1024 * 1024, // 5 MB
  maxImageBytes: 2 * 1024 * 1024, // 2 MB
  maxDocsPerEstudiante: 20,
  maxDocsPerCatedra: 50,
  maxProgramasPerMateria: 10,
  maxPortalDocs: 200,
  allowBinaryVideos: false,
} as const;

export type DetectedSafeFileKind = 'PDF' | 'IMAGE';

export interface FileValidationSuccess {
  ok: true;
  kind: DetectedSafeFileKind;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  extension: '.pdf' | '.jpg' | '.png' | '.webp';
  safeFileName: string;
  sizeBytes: number;
}

export interface FileValidationError {
  ok: false;
  status: 400 | 413 | 415;
  error: string;
}

export type FileValidationResult = FileValidationSuccess | FileValidationError;

const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|avi|ogv|m4v|flv|wmv|3gp)$/i;
const FORBIDDEN_EXT_RE = /\.(svg|svgz|html|htm|js|mjs|cjs|exe|sh|bat|cmd|php|py|rb|dll|dmg|app)$/i;

function matchesBytes(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

export function detectSafeFileType(
  bytes: Uint8Array,
): { kind: DetectedSafeFileKind; mimeType: FileValidationSuccess['mimeType']; extension: FileValidationSuccess['extension'] } | null {
  // PDF: %PDF-
  if (matchesBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { kind: 'PDF', mimeType: 'application/pdf', extension: '.pdf' };
  }
  // JPEG: FF D8 FF
  if (matchesBytes(bytes, [0xff, 0xd8, 0xff])) {
    return { kind: 'IMAGE', mimeType: 'image/jpeg', extension: '.jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (matchesBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: 'IMAGE', mimeType: 'image/png', extension: '.png' };
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    matchesBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
    matchesBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { kind: 'IMAGE', mimeType: 'image/webp', extension: '.webp' };
  }
  return null;
}

export function sanitizeSafeFileName(rawName: string, expectedExt: string): string {
  const withoutPath = rawName.replace(/^.*[\\/]/, '');
  const cleaned = withoutPath
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim();
  const baseNoExt = cleaned.replace(/\.[^.]+$/, '').slice(0, 120) || 'documento';
  return `${baseNoExt}${expectedExt}`;
}

export function validateUploadedBinary(
  bytes: Uint8Array,
  rawFileName: string,
  declaredMime?: string | null,
  options?: { pdfOnly?: boolean },
): FileValidationResult {
  const mimeLower = (declaredMime ?? '').trim().toLowerCase();
  const nameLower = rawFileName.trim().toLowerCase();

  if (bytes.byteLength === 0) {
    return { ok: false, status: 400, error: 'El archivo subido está vacío.' };
  }

  // 1. Bloqueo explícito de videos binarios
  if (mimeLower.startsWith('video/') || VIDEO_EXT_RE.test(nameLower)) {
    return {
      ok: false,
      status: 415,
      error:
        'La carga directa de videos está deshabilitada por política de seguridad y almacenamiento. Subí el video a YouTube y pegá el enlace.',
    };
  }

  // 2. Bloqueo explícito de formatos peligrosos (SVG/HTML/scripts/ejecutables)
  if (mimeLower.includes('svg') || mimeLower.includes('html') || FORBIDDEN_EXT_RE.test(nameLower)) {
    return {
      ok: false,
      status: 415,
      error: 'Tipo de archivo no permitido por seguridad (solo PDF, JPG, PNG o WebP).',
    };
  }

  // 3. Verificación por magic bytes reales
  const detected = detectSafeFileType(bytes);
  if (!detected) {
    return {
      ok: false,
      status: 415,
      error:
        'El contenido binario del archivo no corresponde a un PDF ni a una imagen válida (JPG, PNG, WebP).',
    };
  }

  if (options?.pdfOnly && detected.kind !== 'PDF') {
    return {
      ok: false,
      status: 415,
      error: 'Esta sección solo acepta archivos PDF válidos.',
    };
  }

  // 4. Límites de tamaño diferenciados
  const maxBytes =
    detected.kind === 'PDF' ? SECURITY_LIMITS.maxPdfBytes : SECURITY_LIMITS.maxImageBytes;
  if (bytes.byteLength > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return {
      ok: false,
      status: 413,
      error: `El archivo ${detected.kind === 'PDF' ? 'PDF' : 'de imagen'} supera el tamaño máximo permitido (${mb} MB).`,
    };
  }

  return {
    ok: true,
    kind: detected.kind,
    mimeType: detected.mimeType,
    extension: detected.extension,
    safeFileName: sanitizeSafeFileName(rawFileName, detected.extension),
    sizeBytes: bytes.byteLength,
  };
}

export function buildSecureFileHeaders(params: {
  mimeType: string;
  fileName: string;
  contentLength: number;
  forceDownload: boolean;
}): Record<string, string> {
  const disposition = params.forceDownload ? 'attachment' : 'inline';
  return {
    'Content-Type': params.mimeType,
    'Content-Length': String(params.contentLength),
    'Content-Disposition': `${disposition}; filename="${params.fileName}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Frame-Options': 'SAMEORIGIN',
    'Cache-Control': 'private, max-age=300',
  };
}

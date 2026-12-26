import type { PdfBuildResult } from './types';

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const PAGE_MARGIN_PT = 14;

/** PDF 1.4 header including binary comment marker for reliable transfer detection. */
const PDF_HEADER = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, // %PDF-1.4\n
  0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, // %âãÏÓ\n
]);

export interface PdfPageInput {
  jpeg: Uint8Array;
  width?: number;
  height?: number;
}

export interface PdfBuildOptions {
  title?: string;
  author?: string;
  creator?: string;
}

export type CanvasPageInput =
  | HTMLCanvasElement
  | { canvas: HTMLCanvasElement; quality?: number };

function encodeLatin1(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    bytes[i] = code <= 0xff ? code : 0x3f;
  }
  return bytes;
}

function escapePdfString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function formatPdfDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/**
 * Parses JPEG image dimensions directly from SOF0/SOF1/SOF2 (and related SOF) markers.
 */
export function parseJpegDimensions(jpegBytes: Uint8Array): { width: number; height: number } {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new Error('Datos JPEG inválidos: falta marcador SOI (0xFFD8)');
  }

  let offset = 2;
  while (offset < jpegBytes.length) {
    if (jpegBytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < jpegBytes.length && jpegBytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= jpegBytes.length) break;

    const marker = jpegBytes[offset++];
    // Standalone markers with no payload length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (offset + 2 > jpegBytes.length) break;

    const segmentLength = (jpegBytes[offset] << 8) | jpegBytes[offset + 1];
    if (segmentLength < 2 || offset + segmentLength > jpegBytes.length) {
      throw new Error('Segmento JPEG truncado o corrupto');
    }

    const isSof =
      marker === 0xc0 || // SOF0 Baseline DCT
      marker === 0xc1 || // SOF1 Extended sequential DCT
      marker === 0xc2 || // SOF2 Progressive DCT
      marker === 0xc3 ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof) {
      if (offset + 7 > jpegBytes.length) {
        throw new Error('Cabecera SOF JPEG incompleta');
      }
      const height = (jpegBytes[offset + 3] << 8) | jpegBytes[offset + 4];
      const width = (jpegBytes[offset + 5] << 8) | jpegBytes[offset + 6];
      if (width <= 0 || height <= 0) {
        throw new Error('Dimensiones JPEG inválidas en marcador SOF');
      }
      return { width, height };
    }

    offset += segmentLength;
  }

  throw new Error('No se encontró marcador SOF en la imagen JPEG');
}

/**
 * Generates a spec-compliant multipage PDF 1.4 directly from raw JPEG streams
 * using /Filter /DCTDecode and exact byte-offset xref entries (zero dependencies).
 */
export function buildPdfFromJpegs(
  pages: PdfPageInput[],
  options: PdfBuildOptions = {},
): Uint8Array {
  if (pages.length === 0) {
    throw new Error('Se requiere al menos una página para generar el PDF');
  }

  const chunks: Uint8Array[] = [];
  let cursor = 0;
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    cursor += bytes.length;
  };
  const pushStr = (s: string) => push(encodeLatin1(s));

  push(PDF_HEADER);

  const totalObjects = 3 + pages.length * 3;
  const offsets = new Array<number>(totalObjects + 1).fill(0);
  const pageObjIds = pages.map((_, i) => 6 + i * 3);

  const writeObj = (id: number, body: () => void) => {
    offsets[id] = cursor;
    pushStr(`${id} 0 obj\n`);
    body();
    pushStr('\nendobj\n');
  };

  writeObj(1, () => pushStr('<< /Type /Catalog /Pages 2 0 R >>'));
  writeObj(2, () => {
    const kids = pageObjIds.map((id) => `${id} 0 R`).join(' ');
    pushStr(`<< /Type /Pages /Kids [ ${kids} ] /Count ${pages.length} >>`);
  });
  writeObj(3, () => {
    const title = escapePdfString(options.title ?? 'Documento Escaneado');
    const author = escapePdfString(options.author ?? 'ISET N° 820');
    const creator = escapePdfString(options.creator ?? 'SIGA 820 Scanner');
    const created = formatPdfDate(new Date());
    pushStr(
      `<< /Title (${title}) /Author (${author}) /Creator (${creator}) /CreationDate (${created}) >>`,
    );
  });

  pages.forEach((page, i) => {
    const dims =
      page.width && page.height
        ? { width: page.width, height: page.height }
        : parseJpegDimensions(page.jpeg);

    const isLandscape = dims.width > dims.height;
    const pageW = isLandscape ? A4_HEIGHT_PT : A4_WIDTH_PT;
    const pageH = isLandscape ? A4_WIDTH_PT : A4_HEIGHT_PT;
    const availW = pageW - PAGE_MARGIN_PT * 2;
    const availH = pageH - PAGE_MARGIN_PT * 2;
    const scale = Math.min(availW / dims.width, availH / dims.height);
    const drawW = (dims.width * scale).toFixed(2);
    const drawH = (dims.height * scale).toFixed(2);
    const tx = ((pageW - dims.width * scale) * 0.5).toFixed(2);
    const ty = ((pageH - dims.height * scale) * 0.5).toFixed(2);

    const imgObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;
    const pageObjId = 6 + i * 3;

    writeObj(imgObjId, () => {
      pushStr(
        `<< /Type /XObject /Subtype /Image /Width ${dims.width} /Height ${dims.height} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
      );
      push(page.jpeg);
      pushStr('\nendstream');
    });

    const content = `q\n${drawW} 0 0 ${drawH} ${tx} ${ty} cm\n/Im0 Do\nQ\n`;
    const contentBytes = encodeLatin1(content);
    writeObj(contentObjId, () => {
      pushStr(`<< /Length ${contentBytes.length} >>\nstream\n`);
      push(contentBytes);
      pushStr('endstream');
    });

    writeObj(pageObjId, () => {
      pushStr(
        `<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)} ] ` +
          `/Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>`,
      );
    });
  });

  const xrefOffset = cursor;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 3 0 R >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`,
  );

  const result = new Uint8Array(cursor);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('No se pudo codificar la página como JPEG'));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      'image/jpeg',
      quality,
    );
  });
}

/**
 * Encodes one or more HTMLCanvasElement pages as JPEG and wraps them in a native PDF 1.4 Blob.
 */
export async function buildPdfFromCanvases(
  pages: CanvasPageInput[],
  options: PdfBuildOptions & { quality?: number } = {},
): Promise<PdfBuildResult> {
  const defaultQuality = options.quality ?? 0.86;
  const encoded: PdfPageInput[] = await Promise.all(
    pages.map(async (entry) => {
      const canvas = entry instanceof HTMLCanvasElement ? entry : entry.canvas;
      const quality = entry instanceof HTMLCanvasElement ? defaultQuality : (entry.quality ?? defaultQuality);
      const jpeg = await canvasToJpegBytes(canvas, quality);
      return { jpeg, width: canvas.width, height: canvas.height };
    }),
  );

  const bytes = buildPdfFromJpegs(encoded, options);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });

  return {
    blob,
    bytes,
    pageCount: encoded.length,
    sizeBytes: bytes.byteLength,
  };
}

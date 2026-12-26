/**
 * Generador de archivos descargables para el Asistente AI (100% Web Standards — cero node:*).
 * Soporta:
 * - CSV (UTF-8 con BOM para compatibilidad directa con Excel y acentos)
 * - Excel (.xlsx real vía SheetJS)
 * - Word (.doc HTML institucional compatible con Microsoft Word, LibreOffice y Google Docs)
 * - PDF (.pdf 1.4 puro con codificación WinAnsiEncoding para acentos españoles y paginación)
 */

import * as XLSX from 'xlsx';

export type ExportFormat = 'xlsx' | 'csv' | 'word' | 'pdf';

export interface ExportDocumentInput {
  formato: ExportFormat;
  titulo: string;
  subtitulo?: string;
  columnas?: string[];
  filas?: Array<Array<string | number | boolean | null | undefined>>;
  contenidoTexto?: string;
}

export interface GeneratedFileResult {
  nombreArchivo: string;
  mimeType: string;
  base64: string;
  tamanoBytes: number;
}

function sanitizeFilename(raw: string): string {
  const base = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'listado-siga820';
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cellToString(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  return String(v);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function utf8ToBase64(text: string): { base64: string; bytes: number } {
  const encoded = new TextEncoder().encode(text);
  return { base64: uint8ToBase64(encoded), bytes: encoded.byteLength };
}

function generateCsv(input: ExportDocumentInput): GeneratedFileResult {
  const escapeCsv = (val: string) => {
    if (/[",\r\n;]/.test(val)) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };

  const lines: string[] = [];
  if (input.columnas && input.columnas.length > 0) {
    lines.push(input.columnas.map((c) => escapeCsv(cellToString(c))).join(','));
  }
  for (const row of input.filas ?? []) {
    lines.push(row.map((cell) => escapeCsv(cellToString(cell))).join(','));
  }
  if (lines.length === 0 && input.contenidoTexto) {
    lines.push('Contenido');
    for (const ln of input.contenidoTexto.split(/\r?\n/)) {
      if (ln.trim()) lines.push(escapeCsv(ln.trim()));
    }
  }

  // BOM UTF-8 para que Excel muestre tildes y ñ sin problemas
  const csvContent = `\uFEFF${lines.join('\r\n')}\r\n`;
  const { base64, bytes } = utf8ToBase64(csvContent);
  return {
    nombreArchivo: `${sanitizeFilename(input.titulo)}.csv`,
    mimeType: 'text/csv; charset=utf-8',
    base64,
    tamanoBytes: bytes,
  };
}

function generateXlsx(input: ExportDocumentInput): GeneratedFileResult {
  const aoa: Array<Array<string | number>> = [];
  aoa.push([input.titulo]);
  if (input.subtitulo) aoa.push([input.subtitulo]);
  aoa.push([`Generado por SIGA 820 · ISET N° 820 · ${new Date().toLocaleDateString('es-AR')}`]);
  aoa.push([]);

  if (input.contenidoTexto) {
    for (const ln of input.contenidoTexto.split(/\r?\n/)) {
      if (ln.trim()) aoa.push([ln.trim()]);
    }
    aoa.push([]);
  }

  if (input.columnas && input.columnas.length > 0) {
    aoa.push(input.columnas.map((c) => cellToString(c)));
  }
  for (const row of input.filas ?? []) {
    aoa.push(
      row.map((cell) => (typeof cell === 'number' && Number.isFinite(cell) ? cell : cellToString(cell))),
    );
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const colCount = Math.max(
    input.columnas?.length ?? 0,
    ...(input.filas ?? []).map((r) => r.length),
    1,
  );
  ws['!cols'] = Array.from({ length: colCount }, (_, idx) => {
    let maxLen = 14;
    for (const r of aoa.slice(3)) {
      const s = cellToString(r[idx]);
      if (s.length + 2 > maxLen) maxLen = Math.min(s.length + 2, 48);
    }
    return { wch: maxLen };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'SIGA 820');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  const bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
  return {
    nombreArchivo: `${sanitizeFilename(input.titulo)}.xlsx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    base64: uint8ToBase64(bytes),
    tamanoBytes: bytes.byteLength,
  };
}

function generateWord(input: ExportDocumentInput): GeneratedFileResult {
  const fecha = new Date().toLocaleDateString('es-AR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const textHtml = input.contenidoTexto
    ? input.contenidoTexto
        .split(/\r?\n\r?\n/)
        .map((p) => `<p style="margin:0 0 10px;line-height:1.55;">${escapeHtml(p).replace(/\r?\n/g, '<br/>')}</p>`)
        .join('')
    : '';

  const hasTable = (input.columnas && input.columnas.length > 0) || (input.filas && input.filas.length > 0);
  const tableHtml = hasTable
    ? `<table style="width:100%;border-collapse:collapse;margin-top:14px;font-size:10.5pt;">
        ${
          input.columnas && input.columnas.length > 0
            ? `<thead><tr>${input.columnas
                .map(
                  (c) =>
                    `<th style="background:#0F2744;color:#FFFFFF;text-align:left;padding:7px 9px;border:1px solid #0F2744;">${escapeHtml(cellToString(c))}</th>`,
                )
                .join('')}</tr></thead>`
            : ''
        }
        <tbody>
          ${(input.filas ?? [])
            .map(
              (row, idx) =>
                `<tr style="background:${idx % 2 === 1 ? '#F4F7FA' : '#FFFFFF'};">${row
                  .map(
                    (cell) =>
                      `<td style="padding:6px 9px;border:1px solid #CBD5E1;vertical-align:top;">${escapeHtml(cellToString(cell))}</td>`,
                  )
                  .join('')}</tr>`,
            )
            .join('')}
        </tbody>
      </table>`
    : '';

  const docHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(input.titulo)}</title>
</head>
<body style="font-family:Calibri,Arial,sans-serif;color:#0F172A;margin:28px;">
  <div style="border-bottom:3px solid #0F2744;padding-bottom:10px;margin-bottom:16px;">
    <div style="font-size:9.5pt;color:#0D9488;font-weight:bold;letter-spacing:0.06em;text-transform:uppercase;">
      ISET N° 820 · Trelew, Chubut · SIGA 820
    </div>
    <h1 style="margin:4px 0 2px;font-size:18pt;color:#0F2744;">${escapeHtml(input.titulo)}</h1>
    ${input.subtitulo ? `<p style="margin:2px 0 0;font-size:11pt;color:#475569;">${escapeHtml(input.subtitulo)}</p>` : ''}
    <p style="margin:4px 0 0;font-size:9pt;color:#64748B;">Emitido el ${escapeHtml(fecha)}</p>
  </div>
  ${textHtml}
  ${tableHtml}
</body>
</html>`;

  const { base64, bytes } = utf8ToBase64(`\uFEFF${docHtml}`);
  return {
    nombreArchivo: `${sanitizeFilename(input.titulo)}.doc`,
    mimeType: 'application/msword; charset=utf-8',
    base64,
    tamanoBytes: bytes,
  };
}

/** Codifica texto UTF-8 a bytes WinAnsi (Latin-1) escapados para literales PDF 1.4. */
function pdfEscapeWinAnsi(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += `\\${text[i]}`;
    } else if (code >= 32 && code <= 126) {
      out += text[i];
    } else if (code >= 160 && code <= 255) {
      out += `\\${code.toString(8).padStart(3, '0')}`;
    } else if (code === 0x2013 || code === 0x2014) {
      out += '-';
    } else if (code === 0x2022) {
      out += '*';
    } else {
      out += ' ';
    }
  }
  return out;
}

function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let cur = '';
    for (const w of words) {
      if (!cur) {
        cur = w;
      } else if (cur.length + 1 + w.length <= maxChars) {
        cur += ` ${w}`;
      } else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

function generatePdf(input: ExportDocumentInput): GeneratedFileResult {
  const fecha = new Date().toLocaleDateString('es-AR');
  type LineSpec = { text: string; font: 'F1' | 'F2'; size: number; color?: string };
  const allLines: LineSpec[] = [
    { text: 'ISET N° 820 · Trelew, Chubut · SIGA 820', font: 'F2', size: 9, color: '0.05 0.58 0.53' },
    { text: input.titulo, font: 'F2', size: 15, color: '0.06 0.15 0.27' },
  ];
  if (input.subtitulo) {
    allLines.push({ text: input.subtitulo, font: 'F1', size: 10, color: '0.30 0.35 0.42' });
  }
  allLines.push({ text: `Emitido el ${fecha}`, font: 'F1', size: 8.5, color: '0.40 0.45 0.52' });
  allLines.push({ text: '----------------------------------------------------------------------------------------', font: 'F1', size: 9, color: '0.75 0.80 0.86' });

  if (input.contenidoTexto) {
    for (const ln of wrapText(input.contenidoTexto, 86)) {
      allLines.push({ text: ln, font: 'F1', size: 10 });
    }
    allLines.push({ text: '', font: 'F1', size: 8 });
  }

  if (input.columnas && input.columnas.length > 0) {
    const headerRow = input.columnas.map((c) => cellToString(c)).join('  |  ');
    for (const ln of wrapText(headerRow, 88)) {
      allLines.push({ text: ln, font: 'F2', size: 9.5, color: '0.06 0.15 0.27' });
    }
    allLines.push({ text: '----------------------------------------------------------------------------------------', font: 'F1', size: 8.5, color: '0.75 0.80 0.86' });
  }

  for (const row of input.filas ?? []) {
    const rowText = row.map((cell) => cellToString(cell)).join('  |  ');
    for (const ln of wrapText(rowText, 90)) {
      allLines.push({ text: ln, font: 'F1', size: 9 });
    }
  }

  // Paginar (A4: 595 x 842 pt, márgenes 45 pt)
  const pages: LineSpec[][] = [];
  let currentPage: LineSpec[] = [];
  let yCursor = 790;
  for (const line of allLines) {
    const step = line.size + 5;
    if (yCursor - step < 50 && currentPage.length > 0) {
      pages.push(currentPage);
      currentPage = [];
      yCursor = 790;
    }
    currentPage.push(line);
    yCursor -= step;
  }
  if (currentPage.length > 0 || pages.length === 0) {
    pages.push(currentPage);
  }

  // Construir objetos PDF 1.4 válidos con offsets exactos
  // 1: Catalog, 2: Pages, 3: Font Helvetica (F1), 4: Font Helvetica-Bold (F2)
  // Luego pares (Page, Content) por cada página
  const objects: string[] = [];
  const pageObjIds: number[] = [];
  const baseObjId = 5;

  const pageStreams: string[] = pages.map((pageLines, pageIdx) => {
    const cmds: string[] = [];
    let y = 790;
    for (const ln of pageLines) {
      if (ln.text) {
        const col = ln.color ?? '0.08 0.10 0.14';
        cmds.push(
          `BT /${ln.font} ${ln.size} Tf ${col} rg 45 ${y.toFixed(1)} Td (${pdfEscapeWinAnsi(ln.text)}) Tj ET`,
        );
      }
      y -= ln.size + 5;
    }
    cmds.push(
      `BT /F1 8 Tf 0.45 0.50 0.56 rg 45 28 Td (SIGA 820 - ISET N\\260 820 | Pagina ${pageIdx + 1} de ${pages.length}) Tj ET`,
    );
    return cmds.join('\n');
  });

  for (let idx = 0; idx < pages.length; idx++) {
    pageObjIds.push(baseObjId + idx * 2);
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`,
  );
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`,
  );
  objects.push(
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
  );

  for (let idx = 0; idx < pageStreams.length; idx++) {
    const pageId = baseObjId + idx * 2;
    const contentId = pageId + 1;
    const stream = pageStreams[idx];
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  // PDF content is pure ASCII (WinAnsi escapes are octal ASCII), so byte-per-char conversion is exact
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }

  return {
    nombreArchivo: `${sanitizeFilename(input.titulo)}.pdf`,
    mimeType: 'application/pdf',
    base64: uint8ToBase64(bytes),
    tamanoBytes: bytes.byteLength,
  };
}

export function generateExportDocument(input: ExportDocumentInput): GeneratedFileResult {
  if (input.formato === 'csv') return generateCsv(input);
  if (input.formato === 'xlsx') return generateXlsx(input);
  if (input.formato === 'word') return generateWord(input);
  return generatePdf(input);
}

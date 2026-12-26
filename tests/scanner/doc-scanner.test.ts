import { describe, expect, it } from 'vitest';
import {
  applyFilter,
  applyHomography,
  buildPdfFromJpegs,
  computeHomography,
  computeOtsuThreshold,
  computeOutputDimensions,
  defaultInsetQuad,
  detectDocumentQuad,
  orderQuadCorners,
  parseJpegDimensions,
  rotatePixelBuffer,
  solveLinearSystem8x8,
  straightenPixelBuffer,
  warpPerspective,
} from '@/client/lib/doc-scanner';
import type { PixelBuffer, Point, Quad } from '@/client/lib/doc-scanner';

function createBuffer(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

function getPixel(buf: PixelBuffer, x: number, y: number): [number, number, number, number] {
  const i = (y * buf.width + x) * 4;
  return [buf.data[i], buf.data[i + 1], buf.data[i + 2], buf.data[i + 3]];
}

/** Builds a minimal valid synthetic JPEG byte stream containing a SOF0 header. */
function makeSyntheticJpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0 segment (length 16)
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, // SOF0 segment (length 17)
    0x08, // 8-bit precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, // 3 components (YCbCr)
    0x01, 0x22, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x0c, // SOS
    0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00,
    0xaa, 0xbb, 0xcc, // dummy entropy bytes
    0xff, 0xd9, // EOI
  ]);
}

describe('edgeDetection', () => {
  it('orders quad corners deterministically as [TL, TR, BR, BL]', () => {
    const scrambled: Point[] = [
      { x: 200, y: 300 }, // BR
      { x: 18, y: 24 },   // TL
      { x: 22, y: 295 },  // BL
      { x: 195, y: 20 },  // TR
    ];
    const ordered = orderQuadCorners(scrambled);
    expect(ordered).toEqual([
      { x: 18, y: 24 },
      { x: 195, y: 20 },
      { x: 200, y: 300 },
      { x: 22, y: 295 },
    ]);
  });

  it('orders a diamond (45-degree rotated square) clockwise without collapsing corners', () => {
    const diamond: Point[] = [
      { x: 100, y: 200 },
      { x: 200, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ];
    const ordered = orderQuadCorners(diamond);
    expect(new Set(ordered.map((p) => `${p.x},${p.y}`)).size).toBe(4);
  });

  it('computes classic Otsu threshold between two well-separated modes', () => {
    const gray = new Uint8Array(400);
    for (let i = 0; i < 200; i++) gray[i] = 30;
    for (let i = 200; i < 400; i++) gray[i] = 220;
    const t = computeOtsuThreshold(gray);
    expect(t).toBeGreaterThanOrEqual(30);
    expect(t).toBeLessThan(220);
  });

  it('detects a synthetic light rectangle on a dark desk accurately', () => {
    const buf = createBuffer(240, 180, (x, y) => {
      const inside = x >= 40 && x <= 199 && y >= 25 && y <= 154;
      return inside ? [238, 236, 230, 255] : [32, 36, 44, 255];
    });

    const quad = detectDocumentQuad(buf);
    const tol = 6;
    expect(Math.abs(quad[0].x - 40)).toBeLessThanOrEqual(tol);
    expect(Math.abs(quad[0].y - 25)).toBeLessThanOrEqual(tol);
    expect(Math.abs(quad[1].x - 199)).toBeLessThanOrEqual(tol);
    expect(Math.abs(quad[1].y - 25)).toBeLessThanOrEqual(tol);
    expect(Math.abs(quad[2].x - 199)).toBeLessThanOrEqual(tol);
    expect(Math.abs(quad[2].y - 154)).toBeLessThanOrEqual(tol);
    expect(Math.abs(quad[3].x - 40)).toBeLessThanOrEqual(tol);
    expect(Math.abs(quad[3].y - 154)).toBeLessThanOrEqual(tol);
  });

  it('falls back cleanly to an 8% inset rectangle on a flat uniform frame', () => {
    const buf = createBuffer(200, 150, () => [128, 128, 128, 255]);
    const quad = detectDocumentQuad(buf);
    expect(quad).toEqual(defaultInsetQuad(200, 150, 0.08));
  });
});

describe('perspectiveWarp', () => {
  it('solves an 8x8 linear system accurately', () => {
    const A: number[][] = Array.from({ length: 8 }, (_, r) =>
      Array.from({ length: 8 }, (_, c) => (r === c ? 2 : r + c === 7 ? 0.5 : 0)),
    );
    const expected = [1, 2, 3, 4, 5, 6, 7, 8];
    const b = A.map((row) => row.reduce<number>((acc, v, i) => acc + v * expected[i], 0));
    const solved = solveLinearSystem8x8(A, b);
    expected.forEach((val, idx) => {
      expect(solved[idx]).toBeCloseTo(val, 6);
    });
  });

  it('computes exact dst -> src homography mapping all 4 corners', () => {
    const src: Quad = [
      { x: 35, y: 20 },
      { x: 185, y: 38 },
      { x: 196, y: 245 },
      { x: 18, y: 230 },
    ];
    const dst: Quad = [
      { x: 0, y: 0 },
      { x: 160, y: 0 },
      { x: 160, y: 210 },
      { x: 0, y: 210 },
    ];

    const H = computeHomography(src, dst);
    dst.forEach((d, idx) => {
      const mapped = applyHomography(H, d.x, d.y);
      expect(mapped.x).toBeCloseTo(src[idx].x, 4);
      expect(mapped.y).toBeCloseTo(src[idx].y, 4);
    });
  });

  it('computes aspect-preserving output dimensions from average opposite edges', () => {
    const quad: Quad = [
      { x: 20, y: 0 },
      { x: 100, y: 0 }, // top = 80
      { x: 120, y: 100 }, // bottom = 120 -> avgW = 100
      { x: 0, y: 100 }, // left/right ≈ 101.98
    ];
    const dims = computeOutputDimensions(quad, 1800);
    expect(dims.width).toBe(100);
    expect(dims.height).toBe(102);

    const capped = computeOutputDimensions(
      [
        { x: 0, y: 0 },
        { x: 3600, y: 0 },
        { x: 3600, y: 1800 },
        { x: 0, y: 1800 },
      ],
      1800,
    );
    expect(capped).toEqual({ width: 1800, height: 900 });
  });

  it('warps a perspective region accurately with colored corner markers', () => {
    const src = createBuffer(100, 100, (x, y) => {
      if (x < 50 && y < 50) return [255, 0, 0, 255]; // TL red
      if (x >= 50 && y < 50) return [0, 255, 0, 255]; // TR green
      if (x >= 50 && y >= 50) return [0, 0, 255, 255]; // BR blue
      return [255, 255, 0, 255]; // BL yellow
    });
    const warped = warpPerspective(
      src,
      [
        { x: 0, y: 0 },
        { x: 99, y: 0 },
        { x: 99, y: 99 },
        { x: 0, y: 99 },
      ],
      40,
      40,
    );

    expect(getPixel(warped, 2, 2).slice(0, 3)).toEqual([255, 0, 0]);
    expect(getPixel(warped, 37, 2).slice(0, 3)).toEqual([0, 255, 0]);
    expect(getPixel(warped, 37, 37).slice(0, 3)).toEqual([0, 0, 255]);
    expect(getPixel(warped, 2, 37).slice(0, 3)).toEqual([255, 255, 0]);
  });

  it('rotates pixel buffers cleanly by 90, 180, and 270 degrees', () => {
    const src = createBuffer(3, 2, (x, y) => [x * 50, y * 100, 10, 255]);
    const r90 = rotatePixelBuffer(src, 90);
    expect([r90.width, r90.height]).toEqual([2, 3]);
    expect(getPixel(r90, 1, 0)).toEqual(getPixel(src, 0, 0));
    expect(getPixel(r90, 0, 2)).toEqual(getPixel(src, 2, 1));

    const r180 = rotatePixelBuffer(src, 180);
    expect([r180.width, r180.height]).toEqual([3, 2]);
    expect(getPixel(r180, 2, 1)).toEqual(getPixel(src, 0, 0));

    const r270 = rotatePixelBuffer(src, 270);
    expect([r270.width, r270.height]).toEqual([2, 3]);
    expect(getPixel(r270, 0, 2)).toEqual(getPixel(src, 0, 0));
  });

  it('straightens with white background fill on exposed corners', () => {
    const src = createBuffer(60, 60, () => [40, 40, 40, 255]);
    const straightened = straightenPixelBuffer(src, 10);
    expect([straightened.width, straightened.height]).toEqual([60, 60]);
    // Outer corner should be filled with pure white after 10° rotation
    expect(getPixel(straightened, 0, 0).slice(0, 3)).toEqual([255, 255, 255]);
    // Center stays dark
    expect(getPixel(straightened, 30, 30).slice(0, 3)).toEqual([40, 40, 40]);
  });
});

describe('imageFilters', () => {
  it('supports original mode while still honoring brightness/contrast', () => {
    const src = createBuffer(20, 20, () => [100, 120, 140, 255]);
    const untouched = applyFilter(src, { filter: 'original', brightness: 0, contrast: 0 });
    expect(untouched.data).toEqual(src.data);

    const brighter = applyFilter(src, { filter: 'original', brightness: 20, contrast: 0 });
    expect(brighter.data[0]).toBeGreaterThan(src.data[0]);
  });

  it('enhances white paper while preserving blue ink color dominance', () => {
    const src = createBuffer(60, 40, (x, y) => {
      const isBlueStamp = x >= 25 && x <= 35 && y >= 15 && y <= 25;
      return isBlueStamp ? [35, 70, 185, 255] : [205, 200, 190, 255];
    });
    const enhanced = applyFilter(src, { filter: 'color-enhance', brightness: 0, contrast: 0 });
    const paper = getPixel(enhanced, 5, 5);
    const stamp = getPixel(enhanced, 30, 20);
    // Paper becomes brighter/cleaner
    expect(paper[0]).toBeGreaterThan(215);
    // Blue ink stamp remains distinctly blue
    expect(stamp[2]).toBeGreaterThan(stamp[0] + 60);
  });

  it('produces pure 0/255 output in magic-bw and removes uneven gradient shadow', () => {
    const src = createBuffer(120, 80, (x, y) => {
      // Strong horizontal shadow gradient: left paper is bright (235), right paper is shadowed (85)
      const paperLuma = Math.round(235 - (x / 119) * 150);
      const isTextStripe = y >= 37 && y <= 41 && (x % 20 >= 4 && x % 20 <= 12);
      const val = isTextStripe ? Math.round(paperLuma * 0.4) : paperLuma;
      return [val, val, val, 255];
    });

    const bw = applyFilter(src, { filter: 'magic-bw', brightness: 0, contrast: 0 });
    for (let i = 0; i < bw.data.length; i += 4) {
      expect([0, 255]).toContain(bw.data[i]);
      expect(bw.data[i]).toBe(bw.data[i + 1]);
      expect(bw.data[i]).toBe(bw.data[i + 2]);
    }

    // Both left (lit) and right (shadowed) paper become pure white (255)
    expect(getPixel(bw, 10, 10)[0]).toBe(255);
    expect(getPixel(bw, 108, 10)[0]).toBe(255);
    // Both left and right dark text strokes become pure black (0)
    expect(getPixel(bw, 8, 39)[0]).toBe(0);
    expect(getPixel(bw, 108, 39)[0]).toBe(0);
  });

  it('outputs sharpened monochrome pixels in grayscale-sharp', () => {
    const src = createBuffer(40, 40, (x) => (x < 20 ? [60, 80, 110, 255] : [200, 190, 180, 255]));
    const gray = applyFilter(src, { filter: 'grayscale-sharp', brightness: 0, contrast: 0 });
    for (let i = 0; i < gray.data.length; i += 4) {
      expect(gray.data[i]).toBe(gray.data[i + 1]);
      expect(gray.data[i]).toBe(gray.data[i + 2]);
    }
    expect(getPixel(gray, 2, 20)[0]).toBeLessThan(getPixel(gray, 35, 20)[0]);
  });
});

describe('pdfBuilder', () => {
  it('parses JPEG dimensions accurately from synthetic SOF0 header', () => {
    const jpeg = makeSyntheticJpeg(1240, 1754);
    expect(parseJpegDimensions(jpeg)).toEqual({ width: 1240, height: 1754 });
  });

  it('builds a spec-compliant multipage PDF 1.4 with exact xref byte offsets', () => {
    const page1 = makeSyntheticJpeg(1200, 1600); // Portrait
    const page2 = makeSyntheticJpeg(1600, 1100); // Landscape

    const pdfBytes = buildPdfFromJpegs([{ jpeg: page1 }, { jpeg: page2 }], {
      title: 'DNI Frente y Dorso',
      author: 'ISET N° 820',
      creator: 'SIGA 820 Scanner',
    });

    const text = new TextDecoder('latin1').decode(pdfBytes);

    // Header & structural markers
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/Count 2');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/Creator (SIGA 820 Scanner)');
    expect(text).toContain('/MediaBox [ 0 0 595.28 841.89 ]'); // A4 Portrait
    expect(text).toContain('/MediaBox [ 0 0 841.89 595.28 ]'); // A4 Landscape
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);

    // Verify startxref points directly to "xref\n"
    const startXrefMatch = text.match(/startxref\n(\d+)\n%%EOF/);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = parseInt(startXrefMatch![1], 10);
    expect(text.slice(xrefOffset, xrefOffset + 5)).toBe('xref\n');

    // Parse every xref entry and confirm exact byte offset matches "<id> 0 obj\n"
    const xrefBlock = text.slice(xrefOffset).split('trailer')[0];
    const lines = xrefBlock.slice(0, -1).split('\n');
    expect(lines[0]).toBe('xref');
    const [startId, count] = lines[1].split(' ').map(Number);
    expect(startId).toBe(0);
    expect(count).toBe(10); // 3 base objs + 2 pages * 3 objs + free entry 0
    expect(lines[2]).toBe('0000000000 65535 f ');

    for (let objId = 1; objId < count; objId++) {
      const entry = lines[2 + objId];
      expect(entry.length).toBe(19); // 20 bytes including '\n'
      expect(entry).toMatch(/^\d{10} 00000 n $/);
      const offset = parseInt(entry.slice(0, 10), 10);
      const expectedHeader = `${objId} 0 obj\n`;
      expect(text.slice(offset, offset + expectedHeader.length)).toBe(expectedHeader);
    }
  });
});

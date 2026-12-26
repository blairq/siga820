import type { PixelBuffer, Point, Quad } from './types';

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Solves an 8x8 linear system A * x = b using Gaussian elimination with partial pivoting.
 */
export function solveLinearSystem8x8(A: number[][], b: number[]): number[] {
  const n = 8;
  const M: number[][] = Array.from({ length: n }, (_, i) => [...A[i], b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }

    if (maxAbs < 1e-12) {
      throw new Error('Matriz singular al calcular homografía de perspectiva');
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes the 3x3 row-major homography matrix mapping destination coordinates -> source coordinates.
 * Using dst -> src enables hole-free inverse perspective warping.
 */
export function computeHomography(src: Quad, dst: Quad): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const dx = dst[i].x;
    const dy = dst[i].y;
    const sx = src[i].x;
    const sy = src[i].y;

    A.push([dx, dy, 1, 0, 0, 0, -dx * sx, -dy * sx]);
    b.push(sx);

    A.push([0, 0, 0, dx, dy, 1, -dx * sy, -dy * sy]);
    b.push(sy);
  }

  const h = solveLinearSystem8x8(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/**
 * Applies a 3x3 row-major homography matrix to a 2D point.
 */
export function applyHomography(H: number[], x: number, y: number): Point {
  const w = H[6] * x + H[7] * y + H[8];
  return {
    x: (H[0] * x + H[1] * y + H[2]) / w,
    y: (H[3] * x + H[4] * y + H[5]) / w,
  };
}

/**
 * Computes aspect-preserving output dimensions from average opposite edges of a quad.
 */
export function computeOutputDimensions(
  quad: Quad,
  maxDimension = 1800,
): { width: number; height: number } {
  const [tl, tr, br, bl] = quad;
  const avgWidth = (dist(tl, tr) + dist(bl, br)) * 0.5;
  const avgHeight = (dist(tl, bl) + dist(tr, br)) * 0.5;

  let width = Math.max(1, avgWidth);
  let height = Math.max(1, avgHeight);

  const longest = Math.max(width, height);
  if (longest > maxDimension) {
    const scale = maxDimension / longest;
    width *= scale;
    height *= scale;
  }

  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

function sampleBilinear(
  src: PixelBuffer,
  sx: number,
  sy: number,
  dst: Uint8ClampedArray,
  dstIdx: number,
): void {
  const { width: srcW, height: srcH, data } = src;
  if (sx < -0.5 || sy < -0.5 || sx > srcW - 0.5 || sy > srcH - 0.5) {
    dst[dstIdx] = 255;
    dst[dstIdx + 1] = 255;
    dst[dstIdx + 2] = 255;
    dst[dstIdx + 3] = 255;
    return;
  }

  const cx = Math.max(0, Math.min(srcW - 1, sx));
  const cy = Math.max(0, Math.min(srcH - 1, sy));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(srcW - 1, x0 + 1);
  const y1 = Math.min(srcH - 1, y0 + 1);

  const fx = cx - x0;
  const fy = cy - y0;
  const invFx = 1 - fx;
  const invFy = 1 - fy;

  const w00 = invFx * invFy;
  const w10 = fx * invFy;
  const w01 = invFx * fy;
  const w11 = fx * fy;

  const i00 = (y0 * srcW + x0) * 4;
  const i10 = (y0 * srcW + x1) * 4;
  const i01 = (y1 * srcW + x0) * 4;
  const i11 = (y1 * srcW + x1) * 4;

  dst[dstIdx] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
  dst[dstIdx + 1] =
    data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
  dst[dstIdx + 2] =
    data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
  dst[dstIdx + 3] =
    data[i00 + 3] * w00 + data[i10 + 3] * w10 + data[i01 + 3] * w01 + data[i11 + 3] * w11;
}

/**
 * Warps the region defined by `quad` in `src` into a rectified rectangular PixelBuffer
 * using inverse homography and bilinear interpolation.
 */
export function warpPerspective(
  src: PixelBuffer,
  quad: Quad,
  outW?: number,
  outH?: number,
): PixelBuffer {
  const dims =
    outW && outH
      ? { width: Math.max(1, Math.round(outW)), height: Math.max(1, Math.round(outH)) }
      : computeOutputDimensions(quad);

  const width = dims.width;
  const height = dims.height;
  const maxX = Math.max(1, width - 1);
  const maxY = Math.max(1, height - 1);

  const dstQuad: Quad = [
    { x: 0, y: 0 },
    { x: maxX, y: 0 },
    { x: maxX, y: maxY },
    { x: 0, y: maxY },
  ];

  const H = computeHomography(quad, dstQuad);
  const out = new Uint8ClampedArray(width * height * 4);

  const h0 = H[0];
  const h1 = H[1];
  const h2 = H[2];
  const h3 = H[3];
  const h4 = H[4];
  const h5 = H[5];
  const h6 = H[6];
  const h7 = H[7];

  for (let y = 0; y < height; y++) {
    const ry = h1 * y + h2;
    const gy = h4 * y + h5;
    const wy = h7 * y + 1;
    const rowOff = y * width * 4;

    for (let x = 0; x < width; x++) {
      const denom = h6 * x + wy;
      const sx = (h0 * x + ry) / denom;
      const sy = (h3 * x + gy) / denom;
      sampleBilinear(src, sx, sy, out, rowOff + x * 4);
    }
  }

  return { width, height, data: out };
}

/**
 * Performs lossless orthogonal rotation of a PixelBuffer (clockwise degrees).
 */
export function rotatePixelBuffer(
  src: PixelBuffer,
  degrees: 0 | 90 | 180 | 270,
): PixelBuffer {
  const { width: srcW, height: srcH, data } = src;
  if (degrees === 0) {
    return { width: srcW, height: srcH, data: new Uint8ClampedArray(data) };
  }

  if (degrees === 180) {
    const out = new Uint8ClampedArray(data.length);
    for (let y = 0; y < srcH; y++) {
      const dstY = srcH - 1 - y;
      for (let x = 0; x < srcW; x++) {
        const si = (y * srcW + x) * 4;
        const di = (dstY * srcW + (srcW - 1 - x)) * 4;
        out[di] = data[si];
        out[di + 1] = data[si + 1];
        out[di + 2] = data[si + 2];
        out[di + 3] = data[si + 3];
      }
    }
    return { width: srcW, height: srcH, data: out };
  }

  const dstW = srcH;
  const dstH = srcW;
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  if (degrees === 90) {
    for (let y = 0; y < srcH; y++) {
      const dstX = srcH - 1 - y;
      for (let x = 0; x < srcW; x++) {
        const si = (y * srcW + x) * 4;
        const di = (x * dstW + dstX) * 4;
        out[di] = data[si];
        out[di + 1] = data[si + 1];
        out[di + 2] = data[si + 2];
        out[di + 3] = data[si + 3];
      }
    }
  } else {
    // 270 degrees clockwise (90 degrees counter-clockwise)
    for (let y = 0; y < srcH; y++) {
      for (let x = 0; x < srcW; x++) {
        const si = (y * srcW + x) * 4;
        const di = ((srcW - 1 - x) * dstW + y) * 4;
        out[di] = data[si];
        out[di + 1] = data[si + 1];
        out[di + 2] = data[si + 2];
        out[di + 3] = data[si + 3];
      }
    }
  }

  return { width: dstW, height: dstH, data: out };
}

/**
 * Applies fine deskew rotation (-15..+15 degrees) around the image center
 * with white background fill.
 */
export function straightenPixelBuffer(src: PixelBuffer, angleDeg: number): PixelBuffer {
  const clamped = Math.max(-15, Math.min(15, angleDeg));
  if (Math.abs(clamped) < 0.01) {
    return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  }

  const { width, height } = src;
  const out = new Uint8ClampedArray(width * height * 4);
  const rad = (-clamped * Math.PI) / 180; // Inverse rotation for dst -> src lookup
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const sx = dx * cosA - dy * sinA + cx;
      const sy = dx * sinA + dy * cosA + cy;
      sampleBilinear(src, sx, sy, out, rowOff + x * 4);
    }
  }

  return { width, height, data: out };
}

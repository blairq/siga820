import type { DocumentDetectionResult, PixelBuffer, Point, Quad } from './types';

const MAX_DETECTION_DIM = 320;
const MIN_AREA_RATIO = 0.15;
const MAX_AREA_RATIO = 0.96;
const DEFAULT_INSET_RATIO = 0.08;

/**
 * Returns a clean inset rectangle fallback when no clear document contour is found.
 */
export function defaultInsetQuad(
  width: number,
  height: number,
  insetRatio = DEFAULT_INSET_RATIO,
): Quad {
  const dx = Math.round(width * insetRatio);
  const dy = Math.round(height * insetRatio);
  const right = Math.max(dx + 1, width - 1 - dx);
  const bottom = Math.max(dy + 1, height - 1 - dy);
  return [
    { x: dx, y: dy },
    { x: right, y: dy },
    { x: right, y: bottom },
    { x: dx, y: bottom },
  ];
}

/**
 * Deterministically orders 4 quad corners as [top-left, top-right, bottom-right, bottom-left].
 * Uses sum/diff extrema first and falls back to centroid-angle ordering for heavily rotated quads.
 */
export function orderQuadCorners(points: Point[]): Quad {
  if (points.length < 4) {
    throw new Error(`orderQuadCorners requiere al menos 4 puntos (recibidos: ${points.length})`);
  }

  const pts = points.slice(0, 4);

  let minSumIdx = 0;
  let maxSumIdx = 0;
  let minDiffIdx = 0;
  let maxDiffIdx = 0;

  for (let i = 1; i < pts.length; i++) {
    const sum = pts[i].x + pts[i].y;
    const diff = pts[i].y - pts[i].x;

    if (sum < pts[minSumIdx].x + pts[minSumIdx].y) minSumIdx = i;
    if (sum > pts[maxSumIdx].x + pts[maxSumIdx].y) maxSumIdx = i;
    if (diff < pts[minDiffIdx].y - pts[minDiffIdx].x) minDiffIdx = i;
    if (diff > pts[maxDiffIdx].y - pts[maxDiffIdx].x) maxDiffIdx = i;
  }

  const unique = new Set([minSumIdx, minDiffIdx, maxSumIdx, maxDiffIdx]);
  if (unique.size === 4) {
    return [
      { ...pts[minSumIdx] },
      { ...pts[minDiffIdx] },
      { ...pts[maxSumIdx] },
      { ...pts[maxDiffIdx] },
    ];
  }

  // Fallback for quads rotated close to 45 degrees where sum/diff collide.
  const cx = pts.reduce((acc, p) => acc + p.x, 0) / pts.length;
  const cy = pts.reduce((acc, p) => acc + p.y, 0) / pts.length;

  const sorted = pts
    .map((p) => ({ p, angle: Math.atan2(p.y - cy, p.x - cx) }))
    .sort((a, b) => a.angle - b.angle)
    .map((entry) => ({ ...entry.p }));

  // Rotate cyclic order so top-left (smallest x + y) is first.
  let tlIdx = 0;
  let tlSum = sorted[0].x + sorted[0].y;
  for (let i = 1; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < tlSum) {
      tlSum = s;
      tlIdx = i;
    }
  }

  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

/**
 * Computes the classic Otsu global binarization threshold (0..255)
 * by maximizing between-class variance of a grayscale histogram.
 */
export function computeOtsuThreshold(gray: Uint8Array): number {
  if (gray.length === 0) return 128;

  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    histogram[gray[i]]++;
  }

  const total = gray.length;
  let sumTotal = 0;
  for (let t = 0; t < 256; t++) {
    sumTotal += t * histogram[t];
  }

  let sumBackground = 0;
  let weightBackground = 0;
  let maxVariance = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    weightBackground += histogram[t];
    if (weightBackground === 0) continue;

    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;

    sumBackground += t * histogram[t];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sumTotal - sumBackground) / weightForeground;
    const diff = meanBackground - meanForeground;
    const variance = weightBackground * weightForeground * diff * diff;

    if (variance > maxVariance) {
      maxVariance = variance;
      threshold = t;
    }
  }

  return threshold;
}

function downscaleBuffer(
  src: PixelBuffer,
  maxDim: number,
): { buffer: PixelBuffer; scaleX: number; scaleY: number } {
  const longest = Math.max(src.width, src.height);
  if (longest <= maxDim) {
    return { buffer: src, scaleX: 1, scaleY: 1 };
  }

  const ratio = maxDim / longest;
  const dstW = Math.max(24, Math.round(src.width * ratio));
  const dstH = Math.max(24, Math.round(src.height * ratio));
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = src.width / dstW;
  const scaleY = src.height / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * scaleY);
    const sy1 = Math.min(src.height, Math.max(sy0 + 1, Math.floor((y + 1) * scaleY)));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * scaleX);
      const sx1 = Math.min(src.width, Math.max(sx0 + 1, Math.floor((x + 1) * scaleX)));

      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * src.width * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          const i = rowOff + sx * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          count++;
        }
      }

      const di = (y * dstW + x) * 4;
      out[di] = r / count;
      out[di + 1] = g / count;
      out[di + 2] = b / count;
      out[di + 3] = 255;
    }
  }

  return {
    buffer: { width: dstW, height: dstH, data: out },
    scaleX,
    scaleY,
  };
}

function toGrayscale(buffer: PixelBuffer): Uint8Array {
  const { width, height, data } = buffer;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = Math.round(0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]);
  }
  return gray;
}

function boxBlur3x3(gray: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      let sum = 0;
      let count = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          sum += gray[row + xx];
          count++;
        }
      }
      out[y * w + x] = Math.round(sum / count);
    }
  }
  return out;
}

function sobelMagnitude(gray: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const r0 = (y - 1) * w;
    const r1 = y * w;
    const r2 = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const tl = gray[r0 + x - 1];
      const tc = gray[r0 + x];
      const tr = gray[r0 + x + 1];
      const ml = gray[r1 + x - 1];
      const mr = gray[r1 + x + 1];
      const bl = gray[r2 + x - 1];
      const bc = gray[r2 + x];
      const br = gray[r2 + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.sqrt(gx * gx + gy * gy);
      out[r1 + x] = mag > 255 ? 255 : mag;
    }
  }
  return out;
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function polygonArea(poly: Point[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

function isConvexQuad(quad: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const z = cross(a, b, c);
    if (Math.abs(z) < 1e-3) return false;
    const s = z > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function convexHull(points: Point[]): Point[] {
  if (points.length <= 3) return points.slice();
  const sorted = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));

  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Reduces a convex hull polygon to 4 vertices using Visvalingam-Whyatt
 * minimum-triangle-area elimination, preserving the sharpest corners.
 */
function simplifyHullToQuad(hull: Point[]): Quad | null {
  if (hull.length < 4) return null;
  const pts = hull.slice();

  while (pts.length > 4) {
    let minArea = Infinity;
    let minIdx = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const area = Math.abs(cross(prev, curr, next)) * 0.5;
      if (area < minArea) {
        minArea = area;
        minIdx = i;
      }
    }
    pts.splice(minIdx, 1);
  }

  return orderQuadCorners(pts);
}

function findLargestComponentBoundary(
  mask: Uint8Array,
  w: number,
  h: number,
  minPixels: number,
): { boundary: Point[]; pixelCount: number } | null {
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);

  let bestCount = 0;
  let bestBoundary: Point[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (!mask[start] || visited[start]) continue;

      let sp = 0;
      stack[sp++] = start;
      visited[start] = 1;
      let count = 0;
      const boundary: Point[] = [];

      while (sp > 0) {
        const idx = stack[--sp];
        const cy = Math.floor(idx / w);
        const cx = idx - cy * w;
        count++;

        let isEdge = cx === 0 || cx === w - 1 || cy === 0 || cy === h - 1;

        if (cx > 0) {
          const n = idx - 1;
          if (!mask[n]) isEdge = true;
          else if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        }
        if (cx < w - 1) {
          const n = idx + 1;
          if (!mask[n]) isEdge = true;
          else if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        }
        if (cy > 0) {
          const n = idx - w;
          if (!mask[n]) isEdge = true;
          else if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        }
        if (cy < h - 1) {
          const n = idx + w;
          if (!mask[n]) isEdge = true;
          else if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        }

        if (isEdge) {
          boundary.push({ x: cx, y: cy });
        }
      }

      if (count > bestCount) {
        bestCount = count;
        bestBoundary = boundary;
      }
    }
  }

  if (bestCount < minPixels || bestBoundary.length < 4) return null;
  return { boundary: bestBoundary, pixelCount: bestCount };
}

function sampleEdgeStrength(edges: Uint8Array, w: number, h: number, quad: Quad): number {
  let total = 0;
  let samples = 0;
  const steps = 28;

  for (let side = 0; side < 4; side++) {
    const a = quad[side];
    const b = quad[(side + 1) % 4];
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const fx = Math.round(a.x + (b.x - a.x) * t);
      const fy = Math.round(a.y + (b.y - a.y) * t);
      let maxLocal = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = Math.max(0, Math.min(h - 1, fy + dy));
        const row = yy * w;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = Math.max(0, Math.min(w - 1, fx + dx));
          const val = edges[row + xx];
          if (val > maxLocal) maxLocal = val;
        }
      }
      total += maxLocal;
      samples++;
    }
  }

  return samples > 0 ? total / samples : 0;
}

function candidateFromMask(
  mask: Uint8Array,
  edges: Uint8Array,
  w: number,
  h: number,
  minPixels: number,
): { quad: Quad; areaRatio: number; score: number } | null {
  const comp = findLargestComponentBoundary(mask, w, h, minPixels);
  if (!comp) return null;

  const hull = convexHull(comp.boundary);
  const quad = simplifyHullToQuad(hull);
  if (!quad || !isConvexQuad(quad)) return null;

  const frameArea = w * h;
  const quadArea = polygonArea(quad);
  const areaRatio = quadArea / frameArea;
  if (areaRatio < MIN_AREA_RATIO || areaRatio > MAX_AREA_RATIO) return null;

  const fillRatio = Math.min(1, comp.pixelCount / Math.max(1, quadArea));
  const edgeStrength = sampleEdgeStrength(edges, w, h, quad);

  // Guard against weak flat frames with almost no edge response.
  if (edgeStrength < 18) return null;

  const score = edgeStrength * (0.55 + 0.45 * fillRatio);
  return { quad, areaRatio, score };
}

function dilate3x3(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      let on = 0;
      outer: for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          if (mask[row + xx]) {
            on = 1;
            break outer;
          }
        }
      }
      out[y * w + x] = on;
    }
  }
  return out;
}

/**
 * Detects the best document quadrilateral in a PixelBuffer, returning metadata
 * alongside the coordinates scaled back to original image dimensions.
 */
export function detectDocumentQuadDetailed(buffer: PixelBuffer): DocumentDetectionResult {
  const { width: origW, height: origH } = buffer;
  if (origW < 16 || origH < 16) {
    return { quad: defaultInsetQuad(origW, origH), detected: false, areaRatio: 0.7056 };
  }

  const { buffer: small, scaleX, scaleY } = downscaleBuffer(buffer, MAX_DETECTION_DIM);
  const w = small.width;
  const h = small.height;
  const totalPixels = w * h;

  const gray = toGrayscale(small);
  const blurred = boxBlur3x3(gray, w, h);
  const edges = sobelMagnitude(blurred, w, h);

  const grayThresh = computeOtsuThreshold(blurred);
  const edgeThresh = Math.max(30, computeOtsuThreshold(edges));

  // Pass 1: Bright paper region on darker desk using Otsu threshold.
  const brightMask = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    brightMask[i] = blurred[i] >= grayThresh ? 1 : 0;
  }

  // Pass 2: Strong closed Sobel edges (dilated slightly to bridge small gaps).
  const rawEdgeMask = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    rawEdgeMask[i] = edges[i] >= edgeThresh ? 1 : 0;
  }
  const edgeMask = dilate3x3(rawEdgeMask, w, h);

  const candidates = [
    candidateFromMask(brightMask, edges, w, h, Math.floor(totalPixels * MIN_AREA_RATIO)),
    candidateFromMask(edgeMask, edges, w, h, Math.floor(totalPixels * 0.015)),
  ].filter((c): c is NonNullable<typeof c> => c !== null);

  if (candidates.length === 0) {
    return {
      quad: defaultInsetQuad(origW, origH),
      detected: false,
      areaRatio: (1 - 2 * DEFAULT_INSET_RATIO) ** 2,
    };
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  const scaled = best.quad.map((p) => ({
    x: Math.max(0, Math.min(origW - 1, Math.round(p.x * scaleX))),
    y: Math.max(0, Math.min(origH - 1, Math.round(p.y * scaleY))),
  }));

  return {
    quad: orderQuadCorners(scaled),
    detected: true,
    areaRatio: best.areaRatio,
  };
}

/**
 * Detects document corners from a PixelBuffer.
 * Falls back cleanly to an 8% inset rectangle if no clear document is detected.
 */
export function detectDocumentQuad(buffer: PixelBuffer): Quad {
  return detectDocumentQuadDetailed(buffer).quad;
}

/**
 * Detects document corners directly from an HTMLCanvasElement.
 */
export function detectDocumentQuadFromCanvas(canvas: HTMLCanvasElement): Quad {
  const { width, height } = canvas;
  if (width < 16 || height < 16) {
    return defaultInsetQuad(width, height);
  }

  const longest = Math.max(width, height);
  if (longest <= MAX_DETECTION_DIM) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return defaultInsetQuad(width, height);
    const img = ctx.getImageData(0, 0, width, height);
    return detectDocumentQuad({ width, height, data: img.data });
  }

  const ratio = MAX_DETECTION_DIM / longest;
  const smallW = Math.max(24, Math.round(width * ratio));
  const smallH = Math.max(24, Math.round(height * ratio));
  const scratch = document.createElement('canvas');
  scratch.width = smallW;
  scratch.height = smallH;
  const sCtx = scratch.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return defaultInsetQuad(width, height);
  sCtx.drawImage(canvas, 0, 0, smallW, smallH);

  const img = sCtx.getImageData(0, 0, smallW, smallH);
  const smallQuad = detectDocumentQuad({ width: smallW, height: smallH, data: img.data });
  const scaleX = width / smallW;
  const scaleY = height / smallH;

  return orderQuadCorners(
    smallQuad.map((p) => ({
      x: Math.max(0, Math.min(width - 1, Math.round(p.x * scaleX))),
      y: Math.max(0, Math.min(height - 1, Math.round(p.y * scaleY))),
    })),
  );
}

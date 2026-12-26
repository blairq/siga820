import type { EnhancementOptions, PixelBuffer } from './types';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clampAdjustment(v: number): number {
  return Math.max(-50, Math.min(50, v));
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function percentileFromHistogram(hist: Uint32Array, total: number, pct: number): number {
  const target = total * pct;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

/**
 * Applies a color-preserving white-balance percentile stretch plus a gentle unsharp mask.
 * Ideal for preserving blue ink stamps and signatures on clean white paper.
 */
function applyColorEnhance(src: PixelBuffer): Uint8ClampedArray {
  const { width, height, data } = src;
  const total = width * height;
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const histL = new Uint32Array(256);

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    histR[r]++;
    histG[g]++;
    histB[b]++;
    histL[Math.round(luminance(r, g, b))]++;
  }

  const lowL = percentileFromHistogram(histL, total, 0.01);
  const highL = Math.max(lowL + 16, percentileFromHistogram(histL, total, 0.99));

  // Estimate paper white per channel from 97th percentile, gently capped to avoid clipping noise.
  const whiteR = Math.max(120, percentileFromHistogram(histR, total, 0.97));
  const whiteG = Math.max(120, percentileFromHistogram(histG, total, 0.97));
  const whiteB = Math.max(120, percentileFromHistogram(histB, total, 0.97));

  const gainR = Math.min(1.45, 250 / whiteR);
  const gainG = Math.min(1.45, 250 / whiteG);
  const gainB = Math.min(1.45, 250 / whiteB);
  const span = 255 / (highL - lowL);

  const balanced = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const r = (data[i] * gainR - lowL * 0.5) * (0.35 + 0.65 * Math.min(1.35, span));
    const g = (data[i + 1] * gainG - lowL * 0.5) * (0.35 + 0.65 * Math.min(1.35, span));
    const b = (data[i + 2] * gainB - lowL * 0.5) * (0.35 + 0.65 * Math.min(1.35, span));

    balanced[i] = clampByte(r);
    balanced[i + 1] = clampByte(g);
    balanced[i + 2] = clampByte(b);
    balanced[i + 3] = data[i + 3];
  }

  // Gentle unsharp mask (amount = 0.45) using 3x3 box blur difference.
  const out = new Uint8ClampedArray(balanced.length);
  const amount = 0.45;
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(width - 1, x + 1);
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * width * 4;
        for (let xx = x0; xx <= x1; xx++) {
          const p = row + xx * 4;
          sr += balanced[p];
          sg += balanced[p + 1];
          sb += balanced[p + 2];
          count++;
        }
      }
      const idx = (y * width + x) * 4;
      out[idx] = clampByte(balanced[idx] + amount * (balanced[idx] - sr / count));
      out[idx + 1] = clampByte(balanced[idx + 1] + amount * (balanced[idx + 1] - sg / count));
      out[idx + 2] = clampByte(balanced[idx + 2] + amount * (balanced[idx + 2] - sb / count));
      out[idx + 3] = balanced[idx + 3];
    }
  }

  return out;
}

/**
 * Bradley-Roth adaptive thresholding using an Integral Image.
 * Eliminates uneven lamp/phone shadows and outputs pure 0 (black) or 255 (white).
 */
function applyMagicBw(
  src: PixelBuffer,
  brightness: number,
  contrast: number,
): Uint8ClampedArray {
  const { width, height, data } = src;
  const total = width * height;
  const gray = new Uint8Array(total);
  const stride = width + 1;
  const integral = new Float64Array((width + 1) * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowOff = y * width;
    const intRow = (y + 1) * stride;
    const prevIntRow = y * stride;
    for (let x = 0; x < width; x++) {
      const p = (rowOff + x) * 4;
      const luma = Math.round(luminance(data[p], data[p + 1], data[p + 2]));
      gray[rowOff + x] = luma;
      rowSum += luma;
      integral[intRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
    }
  }

  // Adaptive radius proportional to image size so both small thumbnails and full scans work cleanly.
  const radius = Math.max(8, Math.round(Math.min(width, height) / 24));
  // Higher brightness makes paper whiter (raises sensitivity margin slightly);
  // higher contrast demands darker ink relative to neighborhood.
  const bAdj = clampAdjustment(brightness) * 0.0018;
  const cAdj = clampAdjustment(contrast) * 0.0014;
  const t = Math.max(0.04, Math.min(0.32, 0.13 - bAdj + cAdj));
  const factor = 1 - t;

  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(height - 1, y + radius);
    const rowOff = y * width;
    const iy1 = y1 * stride;
    const iy2 = (y2 + 1) * stride;

    for (let x = 0; x < width; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(width - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[iy2 + x2 + 1] -
        integral[iy1 + x2 + 1] -
        integral[iy2 + x1] +
        integral[iy1 + x1];

      const idx = rowOff + x;
      const val = gray[idx] * count < sum * factor ? 0 : 255;
      const p = idx * 4;
      out[p] = val;
      out[p + 1] = val;
      out[p + 2] = val;
      out[p + 3] = data[p + 3];
    }
  }

  return out;
}

/**
 * Rec.709 grayscale with 1%-99% contrast stretch and a crisp 3x3 sharpen kernel.
 */
function applyGrayscaleSharp(src: PixelBuffer): Uint8ClampedArray {
  const { width, height, data } = src;
  const total = width * height;
  const gray = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const luma = Math.round(luminance(data[p], data[p + 1], data[p + 2]));
    gray[i] = luma;
    hist[luma]++;
  }

  const low = percentileFromHistogram(hist, total, 0.01);
  const high = Math.max(low + 1, percentileFromHistogram(hist, total, 0.99));
  const scale = 255 / (high - low);

  const stretched = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    stretched[i] = clampByte((gray[i] - low) * scale);
  }

  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    const yUp = Math.max(0, y - 1) * width;
    const yMid = y * width;
    const yDn = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const xLt = Math.max(0, x - 1);
      const xRt = Math.min(width - 1, x + 1);
      const sharpened = clampByte(
        3 * stretched[yMid + x] -
          0.5 * stretched[yUp + x] -
          0.5 * stretched[yDn + x] -
          0.5 * stretched[yMid + xLt] -
          0.5 * stretched[yMid + xRt],
      );
      const p = (yMid + x) * 4;
      out[p] = sharpened;
      out[p + 1] = sharpened;
      out[p + 2] = sharpened;
      out[p + 3] = data[p + 3];
    }
  }

  return out;
}

function applyBrightnessContrast(
  pixels: Uint8ClampedArray,
  brightness: number,
  contrast: number,
): void {
  const b = clampAdjustment(brightness) * 2.55;
  const c = clampAdjustment(contrast) * 2;
  const contrastFactor = (259 * (c + 255)) / (255 * (259 - c));

  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = clampByte(contrastFactor * (pixels[i] + b - 128) + 128);
    pixels[i + 1] = clampByte(contrastFactor * (pixels[i + 1] + b - 128) + 128);
    pixels[i + 2] = clampByte(contrastFactor * (pixels[i + 2] + b - 128) + 128);
  }
}

/**
 * Applies the selected enhancement filter and brightness/contrast adjustments
 * without mutating the source PixelBuffer.
 */
export function applyFilter(src: PixelBuffer, options: EnhancementOptions): PixelBuffer {
  let out: Uint8ClampedArray;

  switch (options.filter) {
    case 'color-enhance':
      out = applyColorEnhance(src);
      break;
    case 'magic-bw':
      out = applyMagicBw(src, options.brightness, options.contrast);
      return { width: src.width, height: src.height, data: out };
    case 'grayscale-sharp':
      out = applyGrayscaleSharp(src);
      break;
    case 'original':
    default:
      out = new Uint8ClampedArray(src.data);
      break;
  }

  if (options.brightness !== 0 || options.contrast !== 0) {
    applyBrightnessContrast(out, options.brightness, options.contrast);
  }

  return { width: src.width, height: src.height, data: out };
}

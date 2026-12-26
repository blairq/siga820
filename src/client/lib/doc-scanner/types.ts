export interface Point {
  x: number;
  y: number;
}

/** Ordered document corners: [top-left, top-right, bottom-right, bottom-left]. */
export type Quad = [Point, Point, Point, Point];

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type FilterMode =
  | 'original'
  | 'color-enhance'
  | 'magic-bw'
  | 'grayscale-sharp';

export interface EnhancementOptions {
  filter: FilterMode;
  /** Adjustment range: -50..50 */
  brightness: number;
  /** Adjustment range: -50..50 */
  contrast: number;
}

export interface ScannedPage {
  id: string;
  originalDataUrl: string;
  originalWidth: number;
  originalHeight: number;
  quad: Quad;
  rotation: 0 | 90 | 180 | 270;
  straightenDeg: number;
  enhancement: EnhancementOptions;
  previewDataUrl: string;
  width: number;
  height: number;
  jpegBytes?: Uint8Array;
  estimatedBytes?: number;
}

export interface PdfBuildResult {
  blob: Blob;
  bytes: Uint8Array;
  pageCount: number;
  sizeBytes: number;
}

export interface DocumentDetectionResult {
  quad: Quad;
  detected: boolean;
  areaRatio: number;
}

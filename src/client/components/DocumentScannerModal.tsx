import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildPdfFromJpegs,
  defaultInsetQuad,
  detectDocumentQuad,
  detectDocumentQuadFromCanvas,
  orderQuadCorners,
  applyFilter,
  rotatePixelBuffer,
  straightenPixelBuffer,
  warpPerspective,
} from '../lib/doc-scanner';
import type {
  EnhancementOptions,
  FilterMode,
  PixelBuffer,
  Point,
  Quad,
  ScannedPage,
} from '../lib/doc-scanner';

export interface DocumentScannerModalProps {
  open: boolean;
  onClose: () => void;
  docTypeLabel: string;
  onPdfReady: (file: File, pageCount: number) => Promise<void> | void;
  extraHeaderAction?: React.ReactNode;
}

type Step = 1 | 2 | 3 | 4;

interface FilterChipMeta {
  id: FilterMode;
  label: string;
  hint: string;
  swatchClass: string;
}

const MAX_SOURCE_DIM = 1800;
const DETECTION_INTERVAL_MS = 320;
const LOUPE_SIZE = 108;
const LOUPE_ZOOM = 2.6;

const FILTER_CHIPS: FilterChipMeta[] = [
  {
    id: 'original',
    label: 'Original',
    hint: 'Sin filtro',
    swatchClass: 'from-slate-200 via-white to-amber-50',
  },
  {
    id: 'color-enhance',
    label: 'Doc Color',
    hint: 'Sellos y firmas',
    swatchClass: 'from-white via-sky-50 to-teal-100',
  },
  {
    id: 'magic-bw',
    label: 'Mágico B&N',
    hint: 'Sin sombras',
    swatchClass: 'from-slate-950 via-white to-slate-950',
  },
  {
    id: 'grayscale-sharp',
    label: 'Gris Nítido',
    hint: 'Texto claro',
    swatchClass: 'from-slate-700 via-slate-200 to-slate-500',
  },
];

const STEPS: Array<{ id: Step; label: string }> = [
  { id: 1, label: 'Captura' },
  { id: 2, label: 'Recorte' },
  { id: 3, label: 'Mejora' },
  { id: 4, label: 'Páginas' },
];

const DEFAULT_ENHANCEMENT: EnhancementOptions = {
  filter: 'color-enhance',
  brightness: 0,
  contrast: 0,
};

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function slugifyFilename(label: string): string {
  const cleaned = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${cleaned || 'documento-escaneado'}.pdf`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function canvasToPixelBuffer(canvas: HTMLCanvasElement): PixelBuffer {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No se pudo inicializar el contexto 2D del lienzo');
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    width: canvas.width,
    height: canvas.height,
    data: new Uint8ClampedArray(imageData.data),
  };
}

function pixelBufferToCanvas(buffer: PixelBuffer): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = buffer.width;
  canvas.height = buffer.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo renderizar el resultado del escaneo');
  const clamped = new Uint8ClampedArray(buffer.data);
  ctx.putImageData(new ImageData(clamped, buffer.width, buffer.height), 0, 0);
  return canvas;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.84): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('No se pudo codificar la imagen en JPEG'));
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

function loadImageToCanvas(file: File): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const longest = Math.max(img.naturalWidth, img.naturalHeight);
        const scale = longest > MAX_SOURCE_DIM ? MAX_SOURCE_DIM / longest : 1;
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('No se pudo leer la imagen seleccionada'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Formato de imagen no compatible o archivo dañado'));
    };
    img.src = url;
  });
}

function loadDataUrlToCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('No se pudo cargar la página para editar'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      resolve(canvas);
    };
    img.onerror = () => reject(new Error('No se pudo recuperar la imagen original'));
    img.src = dataUrl;
  });
}

function rotateQuad(quad: Quad, w: number, h: number, dir: 'cw' | 'ccw'): Quad {
  const transformed = quad.map((p) =>
    dir === 'cw'
      ? { x: h - 1 - p.y, y: p.x }
      : { x: p.y, y: w - 1 - p.x },
  );
  return orderQuadCorners(transformed);
}

/** Computes video -> displayed container coords for object-cover video overlays. */
function mapVideoPointToDisplay(
  p: Point,
  videoW: number,
  videoH: number,
  containerW: number,
  containerH: number,
): Point {
  const scale = Math.max(containerW / videoW, containerH / videoH);
  const drawnW = videoW * scale;
  const drawnH = videoH * scale;
  const offsetX = (containerW - drawnW) * 0.5;
  const offsetY = (containerH - drawnH) * 0.5;
  return {
    x: p.x * scale + offsetX,
    y: p.y * scale + offsetY,
  };
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors
    }
  });
}

/* Inline icons to keep the scanner strictly zero-dependency beyond React. */
const IconClose = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

const IconUpload = () => (
  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" x2="12" y1="3" y2="15" />
  </svg>
);

const IconCameraSwitch = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
    <path d="M13 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5" />
    <circle cx="12" cy="12" r="3" />
    <path d="m18 22-3-3 3-3" />
    <path d="m6 2 3 3-3 3" />
  </svg>
);

const IconTorch = ({ active }: { active: boolean }) => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
  </svg>
);

const IconRotateLeft = () => (
  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);

const IconRotateRight = () => (
  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);

const IconSparkles = () => (
  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z" />
  </svg>
);

const IconTrash = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 6h18" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

const IconDownload = () => (
  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" x2="12" y1="15" y2="3" />
  </svg>
);

const IconPlus = () => (
  <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </svg>
);

const IconChevronLeft = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m15 18-6-6 6-6" />
  </svg>
);

const IconChevronRight = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 18 6-6-6-6" />
  </svg>
);

export const DocumentScannerModal: React.FC<DocumentScannerModalProps> = ({
  open,
  onClose,
  docTypeLabel,
  onPdfReady,
  extraHeaderAction,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoWrapRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const enhanceCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Source image buffer for the currently edited page (full working resolution <= 1800px)
  const workingSourceRef = useRef<HTMLCanvasElement | null>(null);
  const workingOriginalDataUrlRef = useRef<string>('');
  const warpedBaseRef = useRef<PixelBuffer | null>(null);
  const filteredCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [step, setStep] = useState<Step>(1);
  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [pendingQueue, setPendingQueue] = useState<File[]>([]);

  // Camera state
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [liveQuadPoints, setLiveQuadPoints] = useState<string>('');

  // Crop & straighten state
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number }>({
    width: 1,
    height: 1,
  });
  const [quad, setQuad] = useState<Quad>([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]);
  const [straightenDeg, setStraightenDeg] = useState(0);
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null);
  const [loupeScreenPos, setLoupeScreenPos] = useState<{ x: number; y: number } | null>(null);

  // Filter / enhancement state
  const [enhancement, setEnhancement] = useState<EnhancementOptions>(DEFAULT_ENHANCEMENT);

  // PDF output state
  const [filename, setFilename] = useState<string>(() => slugifyFilename(docTypeLabel));
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [autoCapture, setAutoCapture] = useState(false);
  const [autoLockProgress, setAutoLockProgress] = useState(0);
  const prevLiveQuadRef = useRef<Quad | null>(null);
  const stableTicksRef = useRef(0);
  const lastTapTimeRef = useRef(0);
  const captureTriggerRef = useRef<() => void>(() => {});

  const estimatedTotalBytes = useMemo(() => {
    const pagesBytes = pages.reduce((acc, p) => acc + (p.estimatedBytes ?? 85_000), 0);
    return pages.length === 0 ? 0 : pagesBytes + 1400 + pages.length * 420;
  }, [pages]);

  const stopCamera = useCallback(() => {
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchEnabled(false);
    setTorchSupported(false);
    setLiveQuadPoints('');
  }, []);

  const resetAll = useCallback(() => {
    stopCamera();
    setStep(1);
    setPages([]);
    setEditingPageId(null);
    setPendingQueue([]);
    setCameraError(null);
    setErrorMsg(null);
    setIsBusy(false);
    setStraightenDeg(0);
    setEnhancement(DEFAULT_ENHANCEMENT);
    setDraggingCorner(null);
    setLoupeScreenPos(null);
    workingSourceRef.current = null;
    workingOriginalDataUrlRef.current = '';
    warpedBaseRef.current = null;
    filteredCanvasRef.current = null;
  }, [stopCamera]);

  const handleClose = useCallback(() => {
    stopCamera();
    onClose();
  }, [stopCamera, onClose]);

  // Sync native <dialog> open/close state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setFilename(slugifyFilename(docTypeLabel));
      setErrorMsg(null);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      if (dialog.open) {
        dialog.close();
      }
      resetAll();
    }
  }, [open, docTypeLabel, resetAll]);

  // Guarantee camera cleanup on unmount
  useEffect(() => {
    return () => {
      stopMediaStream(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  // Manage camera stream while on Step 1
  useEffect(() => {
    if (!open || step !== 1) {
      stopCamera();
      return;
    }

    let cancelled = false;
    setCameraError(null);
    setCameraReady(false);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Tu navegador no permite acceso directo a la cámara. Podés subir una foto o elegir desde la galería.',
      );
      return;
    }

    const videoConstraints: MediaTrackConstraints = selectedDeviceId
      ? {
          deviceId: { exact: selectedDeviceId },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        }
      : {
          facingMode: { ideal: facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        };

    navigator.mediaDevices
      .getUserMedia({
        video: videoConstraints,
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stopMediaStream(stream);
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.play().catch(() => {
            // Autoplay fallback handled by user interaction
          });
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        } else {
          setTorchSupported(false);
        }
        setTorchEnabled(false);

        if (navigator.mediaDevices?.enumerateDevices) {
          navigator.mediaDevices
            .enumerateDevices()
            .then((all) => {
              if (cancelled) return;
              const cams = all.filter((d) => d.kind === 'videoinput');
              setVideoDevices(cams);
              if (!selectedDeviceId && cams.length > 0) {
                const activeId = track?.getSettings?.().deviceId;
                if (activeId) setSelectedDeviceId(activeId);
              }
            })
            .catch(() => {});
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Permiso de cámara denegado. Habilitalo en el navegador o usá «Subir foto / galería».',
          );
        } else {
          setCameraError(
            'No se detectó una cámara disponible. Podés cargar fotos desde tu dispositivo.',
          );
        }
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, step, facingMode, selectedDeviceId, stopCamera]);

  // Throttled live edge detection overlay on Step 1 (+ optional auto-capture when enabled)
  useEffect(() => {
    if (!open || step !== 1 || !cameraReady) {
      setLiveQuadPoints('');
      setAutoLockProgress(0);
      prevLiveQuadRef.current = null;
      stableTicksRef.current = 0;
      return;
    }

    const scratch = document.createElement('canvas');
    const scratchCtx = scratch.getContext('2d', { willReadFrequently: true });
    if (!scratchCtx) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const wrap = videoWrapRef.current;
      if (!video || !wrap || video.videoWidth < 32 || video.videoHeight < 32) return;

      const ratio = 260 / Math.max(video.videoWidth, video.videoHeight);
      const sw = Math.max(40, Math.round(video.videoWidth * ratio));
      const sh = Math.max(40, Math.round(video.videoHeight * ratio));
      scratch.width = sw;
      scratch.height = sh;
      scratchCtx.drawImage(video, 0, 0, sw, sh);

      const detected = detectDocumentQuadFromCanvas(scratch);
      const rect = wrap.getBoundingClientRect();
      const mapped = detected.map((pt) =>
        mapVideoPointToDisplay(
          { x: pt.x / ratio, y: pt.y / ratio },
          video.videoWidth,
          video.videoHeight,
          rect.width,
          rect.height,
        ),
      );
      setLiveQuadPoints(mapped.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));

      if (autoCapture) {
        const prev = prevLiveQuadRef.current;
        prevLiveQuadRef.current = detected;
        if (prev) {
          const maxDelta = detected.reduce(
            (acc, p, i) => Math.max(acc, Math.hypot(p.x - prev[i].x, p.y - prev[i].y)),
            0,
          );
          if (maxDelta < 8) {
            stableTicksRef.current += 1;
          } else {
            stableTicksRef.current = 0;
          }
          const pct = Math.min(100, Math.round((stableTicksRef.current / 4) * 100));
          setAutoLockProgress(pct);
          if (stableTicksRef.current >= 4) {
            stableTicksRef.current = 0;
            setAutoLockProgress(0);
            captureTriggerRef.current();
          }
        }
      } else {
        stableTicksRef.current = 0;
        setAutoLockProgress(0);
      }
    }, DETECTION_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [open, step, cameraReady, autoCapture]);

  const beginCropFromCanvas = useCallback(
    (
      canvas: HTMLCanvasElement,
      options?: {
        pageId?: string | null;
        quad?: Quad;
        straightenDeg?: number;
        enhancement?: EnhancementOptions;
        originalDataUrl?: string;
      },
    ) => {
      workingSourceRef.current = canvas;
      workingOriginalDataUrlRef.current =
        options?.originalDataUrl ?? canvas.toDataURL('image/jpeg', 0.88);
      setSourceSize({ width: canvas.width, height: canvas.height });

      const nextQuad = options?.quad ?? detectDocumentQuadFromCanvas(canvas);
      setQuad(nextQuad);
      setStraightenDeg(options?.straightenDeg ?? 0);
      setEnhancement(options?.enhancement ?? DEFAULT_ENHANCEMENT);
      setEditingPageId(options?.pageId ?? null);
      setErrorMsg(null);
      setStep(2);
    },
    [],
  );

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const longest = Math.max(video.videoWidth, video.videoHeight);
    const scale = longest > MAX_SOURCE_DIM ? MAX_SOURCE_DIM / longest : 1;
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);

    stopCamera();
    beginCropFromCanvas(canvas);
  };
  captureTriggerRef.current = handleCapturePhoto;

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    setErrorMsg(null);
    setIsBusy(true);
    try {
      const [first, ...rest] = files;
      const canvas = await loadImageToCanvas(first);
      setPendingQueue((prev) => [...prev, ...rest]);
      stopCamera();
      beginCropFromCanvas(canvas);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar la imagen.');
    } finally {
      setIsBusy(false);
    }
  };

  // Draw working source image onto the Step 2 crop canvas
  useEffect(() => {
    if (step !== 2) return;
    const src = workingSourceRef.current;
    const target = cropCanvasRef.current;
    if (!src || !target) return;

    target.width = src.width;
    target.height = src.height;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(src, 0, 0);
  }, [step, sourceSize]);

  // Draw zoomed magnifier loupe while dragging a corner
  useEffect(() => {
    if (step !== 2 || draggingCorner === null) return;
    const src = workingSourceRef.current;
    const loupe = loupeCanvasRef.current;
    if (!src || !loupe) return;
    const ctx = loupe.getContext('2d');
    if (!ctx) return;

    const corner = quad[draggingCorner];
    const sampleSize = LOUPE_SIZE / LOUPE_ZOOM;
    const half = sampleSize * 0.5;

    ctx.fillStyle = '#0B192C';
    ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
    ctx.drawImage(
      src,
      corner.x - half,
      corner.y - half,
      sampleSize,
      sampleSize,
      0,
      0,
      LOUPE_SIZE,
      LOUPE_SIZE,
    );
  }, [step, draggingCorner, quad]);

  const clientPointToSource = (clientX: number, clientY: number): Point | null => {
    const stage = cropStageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = ((clientX - rect.left) / rect.width) * sourceSize.width;
    const y = ((clientY - rect.top) / rect.height) * sourceSize.height;
    return {
      x: Math.max(0, Math.min(sourceSize.width - 1, Math.round(x))),
      y: Math.max(0, Math.min(sourceSize.height - 1, Math.round(y))),
    };
  };

  const handleCornerPointerDown = (index: number) => (e: React.PointerEvent<SVGCircleElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingCorner(index);
    const stageRect = cropStageRef.current?.getBoundingClientRect();
    if (stageRect) {
      setLoupeScreenPos({
        x: e.clientX - stageRect.left,
        y: e.clientY - stageRect.top,
      });
    }
  };

  const handleCornerPointerMove = (index: number) => (e: React.PointerEvent<SVGCircleElement>) => {
    if (draggingCorner !== index) return;
    e.preventDefault();
    const pt = clientPointToSource(e.clientX, e.clientY);
    if (!pt) return;
    setQuad((prev) => {
      const next = [...prev] as Quad;
      next[index] = pt;
      return next;
    });
    const stageRect = cropStageRef.current?.getBoundingClientRect();
    if (stageRect) {
      setLoupeScreenPos({
        x: e.clientX - stageRect.left,
        y: e.clientY - stageRect.top,
      });
    }
  };

  const handleCornerPointerUp = (e: React.PointerEvent<SVGCircleElement>) => {
    if (draggingCorner !== null) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Already released
      }
    }
    setDraggingCorner(null);
    setLoupeScreenPos(null);
  };

  const handleRotateSource = (dir: 'cw' | 'ccw') => {
    const src = workingSourceRef.current;
    if (!src) return;
    const rotatedBuf = rotatePixelBuffer(canvasToPixelBuffer(src), dir === 'cw' ? 90 : 270);
    const rotatedCanvas = pixelBufferToCanvas(rotatedBuf);
    const nextQuad = rotateQuad(quad, src.width, src.height, dir);
    workingSourceRef.current = rotatedCanvas;
    workingOriginalDataUrlRef.current = rotatedCanvas.toDataURL('image/jpeg', 0.88);
    setSourceSize({ width: rotatedCanvas.width, height: rotatedCanvas.height });
    setQuad(nextQuad);
  };

  const handleAutoDetect = () => {
    const src = workingSourceRef.current;
    if (!src) return;
    const detected = detectDocumentQuad(canvasToPixelBuffer(src));
    setQuad(detected);
    setStraightenDeg(0);
  };

  const handleApplyCrop = () => {
    const src = workingSourceRef.current;
    if (!src) return;
    setErrorMsg(null);
    setIsBusy(true);

    // Yield one frame so the button updates cleanly on mobile devices
    requestAnimationFrame(() => {
      try {
        const ordered = orderQuadCorners(quad);
        setQuad(ordered);
        const srcBuf = canvasToPixelBuffer(src);
        let warped = warpPerspective(srcBuf, ordered);
        if (Math.abs(straightenDeg) >= 0.1) {
          warped = straightenPixelBuffer(warped, straightenDeg);
        }
        warpedBaseRef.current = warped;
        setStep(3);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'No se pudo recortar el documento. Verificá que las 4 esquinas no se crucen.',
        );
      } finally {
        setIsBusy(false);
      }
    });
  };

  // Re-apply image enhancement live on Step 3
  useEffect(() => {
    if (step !== 3) return;
    const base = warpedBaseRef.current;
    const target = enhanceCanvasRef.current;
    if (!base || !target) return;

    const filtered = applyFilter(base, enhancement);
    target.width = filtered.width;
    target.height = filtered.height;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(filtered.data), filtered.width, filtered.height), 0, 0);
    filteredCanvasRef.current = target;
  }, [step, enhancement]);

  const commitCurrentPage = async (): Promise<ScannedPage | null> => {
    const src = workingSourceRef.current;
    const outputCanvas = filteredCanvasRef.current;
    if (!src || !outputCanvas) return null;

    const jpegBytes = await canvasToJpegBytes(outputCanvas, enhancement.filter === 'magic-bw' ? 0.8 : 0.86);
    const previewDataUrl = outputCanvas.toDataURL('image/jpeg', 0.72);
    const page: ScannedPage = {
      id: editingPageId ?? makeId(),
      originalDataUrl: workingOriginalDataUrlRef.current || src.toDataURL('image/jpeg', 0.88),
      originalWidth: src.width,
      originalHeight: src.height,
      quad: orderQuadCorners(quad),
      rotation: 0,
      straightenDeg,
      enhancement: { ...enhancement },
      previewDataUrl,
      width: outputCanvas.width,
      height: outputCanvas.height,
      jpegBytes,
      estimatedBytes: jpegBytes.byteLength,
    };

    setPages((prev) => {
      if (editingPageId) {
        return prev.map((item) => (item.id === editingPageId ? page : item));
      }
      return [...prev, page];
    });
    setEditingPageId(null);
    return page;
  };

  const handleSaveAndContinue = async (destination: 'add' | 'review') => {
    setErrorMsg(null);
    setIsBusy(true);
    try {
      await commitCurrentPage();

      if (destination === 'add') {
        if (pendingQueue.length > 0) {
          const [nextFile, ...rest] = pendingQueue;
          setPendingQueue(rest);
          const canvas = await loadImageToCanvas(nextFile);
          beginCropFromCanvas(canvas);
        } else {
          setStep(1);
        }
      } else {
        setStep(4);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar la página.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleEditPage = async (page: ScannedPage) => {
    setErrorMsg(null);
    setIsBusy(true);
    try {
      const canvas = await loadDataUrlToCanvas(page.originalDataUrl);
      beginCropFromCanvas(canvas, {
        pageId: page.id,
        quad: page.quad,
        straightenDeg: page.straightenDeg,
        enhancement: page.enhancement,
        originalDataUrl: page.originalDataUrl,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo abrir la página para editar.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleMovePage = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    setPages((prev) => {
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = prev.slice();
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const handleDeletePage = (id: string) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
  };

  const buildCurrentPdfFile = (): { file: File; bytes: Uint8Array; pageCount: number } => {
    if (pages.length === 0) {
      throw new Error('Agregá al menos una página escaneada antes de generar el PDF.');
    }

    const pdfInputs = pages.map((page) => {
      if (!page.jpegBytes) {
        throw new Error('Una de las páginas no tiene imagen procesada.');
      }
      return {
        jpeg: page.jpegBytes,
        width: page.width,
        height: page.height,
      };
    });

    const bytes = buildPdfFromJpegs(pdfInputs, {
      title: docTypeLabel || 'Documento Escaneado',
      author: 'ISET N° 820',
      creator: 'SIGA 820 Scanner',
    });

    const normalizedName = filename.trim().toLowerCase().endsWith('.pdf')
      ? filename.trim()
      : `${filename.trim() || slugifyFilename(docTypeLabel).replace(/\.pdf$/, '')}.pdf`;

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const file = new File([copy], normalizedName, { type: 'application/pdf' });
    return { file, bytes, pageCount: pages.length };
  };

  const handleDownloadPdf = () => {
    setErrorMsg(null);
    try {
      const { file } = buildCurrentPdfFile();
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al descargar el PDF.');
    }
  };

  const handleGenerateAndUpload = async () => {
    setErrorMsg(null);
    setIsBusy(true);
    try {
      const { file, pageCount } = buildCurrentPdfFile();
      await onPdfReady(file, pageCount);
      handleClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo subir el PDF al legajo. Intentá nuevamente.',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    if (e.target === dialogRef.current) {
      handleClose();
    }
  };

  const safeQuadPoints = quad.map((p) => `${p.x},${p.y}`).join(' ');
  const loupeSideOffset =
    loupeScreenPos && cropStageRef.current
      ? loupeScreenPos.x < cropStageRef.current.clientWidth * 0.5
        ? 'right-3'
        : 'left-3'
      : 'left-3';

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onClick={handleBackdropClick}
      aria-labelledby="doc-scanner-title"
      className="m-auto w-full max-w-none h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[92dvh] sm:max-w-3xl p-0 bg-white dark:bg-[#0B192C] text-slate-900 dark:text-slate-100 border-0 sm:border sm:border-slate-200 dark:sm:border-slate-700/80 sm:rounded-2xl shadow-2xl overflow-hidden backdrop:bg-[#08121E]/75 backdrop:backdrop-blur-xs open:flex open:flex-col"
    >
      {/* Hidden shared file input for camera fallback & multi-photo upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        aria-label="Subir foto desde galería o archivo"
        onChange={handleFileUpload}
      />

      {/* Header */}
      <header className="shrink-0 bg-[#0F2744] text-white px-4 py-3 sm:px-5 border-b border-white/10">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-300">
              Escáner SIGA 820
            </p>
            <h2
              id="doc-scanner-title"
              className="text-base sm:text-lg font-semibold truncate leading-tight"
            >
              {docTypeLabel}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {extraHeaderAction}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Cerrar escáner"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors focus-visible:outline-2 focus-visible:outline-teal-400"
            >
              <IconClose />
            </button>
          </div>
        </div>

        {/* 4-Step Progress Stepper */}
        <nav aria-label="Pasos del escáner" className="mt-3 grid grid-cols-4 gap-1.5">
          {STEPS.map((item) => {
            const isCurrent = step === item.id;
            const isDone = step > item.id || (item.id === 4 && pages.length > 0);
            const canJump = item.id === 1 || (item.id === 4 && pages.length > 0);
            return (
              <button
                key={item.id}
                type="button"
                disabled={!canJump && !isCurrent}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => {
                  if (item.id === 1) setStep(1);
                  else if (item.id === 4 && pages.length > 0) setStep(4);
                }}
                className={`group flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all ${
                  isCurrent
                    ? 'bg-[#0D9488] text-white shadow-sm'
                    : isDone
                      ? 'bg-white/15 text-teal-100 hover:bg-white/20'
                      : 'bg-white/5 text-slate-300/75'
                } ${canJump ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span
                  className={`inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    isCurrent
                      ? 'bg-white text-[#0F2744]'
                      : isDone
                        ? 'bg-teal-400/30 text-teal-100'
                        : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {item.id}
                </span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Inline error banner */}
      {errorMsg && (
        <div
          role="alert"
          className="shrink-0 mx-4 mt-3 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/50 px-3.5 py-2.5 text-sm text-amber-900 dark:text-amber-100 flex items-start justify-between gap-2"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Ocultar aviso"
            className="text-amber-800 dark:text-amber-300 hover:opacity-75 shrink-0"
          >
            <IconClose />
          </button>
        </div>
      )}

      {/* Main content area */}
      <div
        className={`flex-1 min-h-0 flex flex-col ${
          step === 1 ? 'overflow-hidden' : 'overflow-y-auto'
        }`}
      >
        {/* STEP 1: CAPTURA */}
        {step === 1 && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#08121E]">
            <div
              ref={videoWrapRef}
              onDoubleClick={() => {
                if (cameraReady && !cameraError) handleCapturePhoto();
              }}
              onTouchEnd={(e) => {
                if (!cameraReady || cameraError) return;
                // Ignorar taps en botones flotantes
                if ((e.target as HTMLElement)?.closest('button')) return;
                const now = Date.now();
                if (now - lastTapTimeRef.current < 350) {
                  lastTapTimeRef.current = 0;
                  handleCapturePhoto();
                } else {
                  lastTapTimeRef.current = now;
                }
              }}
              className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-[#08121E] select-none"
            >
              {!cameraError ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={() => setCameraReady(true)}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                  {/* Real-time edge detection SVG overlay */}
                  {liveQuadPoints && (
                    <svg
                      className="pointer-events-none absolute inset-0 h-full w-full"
                      aria-hidden="true"
                    >
                      <polygon
                        points={liveQuadPoints}
                        fill="rgba(13, 148, 136, 0.16)"
                        stroke={autoCapture && autoLockProgress >= 50 ? '#F59E0B' : '#2DD4BF'}
                        strokeWidth="3"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}

                  {/* Top floating camera utility bar */}
                  <div className="absolute top-3 inset-x-3 z-10 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {torchSupported && (
                        <button
                          type="button"
                          onClick={toggleTorch}
                          aria-label={torchEnabled ? 'Apagar flash' : 'Encender flash'}
                          className={`inline-flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition-colors ${
                            torchEnabled
                              ? 'bg-[#D97706] text-white'
                              : 'bg-black/45 text-white hover:bg-black/65'
                          }`}
                        >
                          <IconTorch active={torchEnabled} />
                        </button>
                      )}
                      {videoDevices.length > 1 && (
                        <select
                          aria-label="Seleccionar cámara"
                          value={selectedDeviceId}
                          onChange={(e) => setSelectedDeviceId(e.target.value)}
                          className="h-10 max-w-[190px] truncate rounded-full border border-white/20 bg-black/60 px-3 text-xs font-semibold text-white backdrop-blur-md focus:border-teal-400 focus:outline-none"
                        >
                          {videoDevices.map((d, idx) => (
                            <option key={d.deviceId} value={d.deviceId} className="bg-slate-900 text-white">
                              {d.label || `Cámara ${idx + 1}`}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDeviceId('');
                          setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
                        }}
                        aria-label="Cambiar cámara"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/65 backdrop-blur-md transition-colors"
                      >
                        <IconCameraSwitch />
                      </button>
                      <button
                        type="button"
                        onClick={() => setAutoCapture((v) => !v)}
                        title={
                          autoCapture
                            ? 'Modo automático activo (captura sola al estabilizar el papel)'
                            : 'Activar captura automática'
                        }
                        className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold backdrop-blur-md transition-colors ${
                          autoCapture
                            ? 'bg-[#0D9488] text-white shadow-md'
                            : 'bg-black/50 text-white/90 hover:bg-black/70'
                        }`}
                      >
                        <IconSparkles />
                        <span>Auto: {autoCapture ? 'ON' : 'OFF'}</span>
                      </button>
                    </div>

                    {pendingQueue.length > 0 && (
                      <span className="rounded-full bg-[#D97706]/90 px-3 py-1 text-xs font-semibold text-white">
                        +{pendingQueue.length} en cola
                      </span>
                    )}

                    {pages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setStep(4)}
                        className="rounded-full bg-[#0D9488] hover:bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white shadow-md transition-colors"
                      >
                        {pages.length} {pages.length === 1 ? 'página' : 'páginas'} →
                      </button>
                    )}
                  </div>

                  {/* Subtle hint pill */}
                  <div className="pointer-events-none absolute bottom-3 inset-x-0 z-10 flex justify-center px-4">
                    <span className="rounded-full bg-black/60 backdrop-blur-md px-3.5 py-1 text-center text-xs text-white/95">
                      {autoCapture
                        ? autoLockProgress > 0
                          ? `Papel estable (${autoLockProgress}%) · capturando...`
                          : 'Modo automático activo · enfocá el papel quieto'
                        : 'Tocá el botón o hacé doble toque sobre el papel detectado'}
                    </span>
                  </div>
                </>
              ) : (
                <div className="max-w-sm mx-auto px-6 py-10 text-center text-slate-200">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0F2744] text-teal-300 border border-teal-500/30">
                    <IconUpload />
                  </div>
                  <h3 className="text-base font-semibold text-white">Cámara no disponible</h3>
                  <p className="mt-1.5 text-sm text-slate-300 leading-relaxed">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-5 inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D9488] hover:bg-teal-600 px-5 py-3 text-sm font-semibold text-white shadow-lg transition-colors"
                  >
                    <IconUpload />
                    Subir foto / galería
                  </button>
                </div>
              )}
            </div>

            {/* Capture Bottom Bar */}
            <div className="shrink-0 bg-[#0F2744] border-t border-white/10 px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="flex items-center justify-between gap-4 max-w-md mx-auto">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-white/10 hover:bg-white/20 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-white transition-colors"
                >
                  <IconUpload />
                  <span>Subir foto</span>
                </button>

                <button
                  type="button"
                  disabled={!cameraReady || Boolean(cameraError)}
                  onClick={handleCapturePhoto}
                  aria-label="Capturar página"
                  className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-4 border-white bg-white/15 hover:bg-white/25 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  <span className="h-12 w-12 rounded-full bg-white shadow-inner" />
                </button>

                <button
                  type="button"
                  disabled={pages.length === 0}
                  onClick={() => setStep(4)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488]/25 hover:bg-[#0D9488]/40 disabled:opacity-35 disabled:cursor-not-allowed px-3.5 py-2.5 text-xs sm:text-sm font-medium text-teal-100 transition-colors"
                >
                  <span>Páginas ({pages.length})</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: RECORTE Y ENDEREZADO */}
        {step === 2 && (
          <div className="flex-1 flex flex-col">
            <div className="flex-1 min-h-[280px] sm:min-h-[360px] flex items-center justify-center bg-slate-900/95 p-3 sm:p-5 overflow-hidden select-none">
              <div
                ref={cropStageRef}
                className="relative inline-block max-h-[52dvh] max-w-full touch-none"
                style={{
                  aspectRatio: `${sourceSize.width} / ${sourceSize.height}`,
                }}
              >
                <canvas
                  ref={cropCanvasRef}
                  className="block h-full w-full max-h-[52dvh] rounded-lg shadow-xl object-contain"
                />
                {/* Interactive Quad Overlay */}
                <svg
                  viewBox={`0 0 ${sourceSize.width} ${sourceSize.height}`}
                  className="absolute inset-0 h-full w-full touch-none overflow-visible"
                  aria-label="Selector de cuatro esquinas del documento"
                >
                  <polygon
                    points={safeQuadPoints}
                    fill="rgba(13, 148, 136, 0.16)"
                    stroke="#14B8A6"
                    strokeWidth={Math.max(2, sourceSize.width * 0.0045)}
                    strokeLinejoin="round"
                  />
                  {quad.map((corner, idx) => {
                    const labels = [
                      'Esquina superior izquierda',
                      'Esquina superior derecha',
                      'Esquina inferior derecha',
                      'Esquina inferior izquierda',
                    ];
                    const r = Math.max(11, Math.min(28, sourceSize.width * 0.024));
                    return (
                      <g key={idx}>
                        <circle
                          cx={corner.x}
                          cy={corner.y}
                          r={r * 1.65}
                          fill="rgba(20, 184, 166, 0.18)"
                          className="pointer-events-none"
                        />
                        <circle
                          cx={corner.x}
                          cy={corner.y}
                          r={r}
                          fill="#0D9488"
                          stroke="#FFFFFF"
                          strokeWidth={Math.max(2.5, r * 0.22)}
                          role="slider"
                          aria-label={labels[idx]}
                          aria-valuenow={Math.round(corner.x)}
                          tabIndex={0}
                          onPointerDown={handleCornerPointerDown(idx)}
                          onPointerMove={handleCornerPointerMove(idx)}
                          onPointerUp={handleCornerPointerUp}
                          onPointerCancel={handleCornerPointerUp}
                          className="cursor-grab active:cursor-grabbing touch-none focus:outline-none"
                        />
                      </g>
                    );
                  })}
                </svg>

                {/* Floating Magnifier Loupe while dragging */}
                {draggingCorner !== null && (
                  <div
                    className={`pointer-events-none absolute top-3 ${loupeSideOffset} h-[108px] w-[108px] rounded-full border-3 border-teal-400 shadow-2xl overflow-hidden bg-[#0B192C]`}
                    aria-hidden="true"
                  >
                    <canvas
                      ref={loupeCanvasRef}
                      width={LOUPE_SIZE}
                      height={LOUPE_SIZE}
                      className="h-full w-full"
                    />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="h-px w-7 bg-teal-400/90" />
                    </div>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="h-7 w-px bg-teal-400/90" />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Crop & Deskew Toolbar */}
            <div className="shrink-0 bg-white dark:bg-[#0B192C] border-t border-slate-200 dark:border-slate-800 px-4 py-3.5 space-y-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleRotateSource('ccw')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <IconRotateLeft />
                    <span>90° Izq</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRotateSource('cw')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <IconRotateRight />
                    <span>90° Der</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleAutoDetect}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600/40 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200 px-3 py-1.5 text-xs font-semibold hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors"
                >
                  <IconSparkles />
                  <span>Auto-detectar</span>
                </button>
              </div>

              <label className="flex items-center gap-3 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span className="shrink-0 w-20">Enderezar</span>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  step={0.5}
                  value={straightenDeg}
                  onChange={(e) => setStraightenDeg(parseFloat(e.target.value))}
                  aria-label="Ángulo de enderezado fino"
                  className="flex-1 accent-[#0D9488]"
                />
                <button
                  type="button"
                  onClick={() => setStraightenDeg(0)}
                  className="shrink-0 w-12 rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-center hover:bg-slate-200 dark:hover:bg-slate-700"
                  title="Restablecer inclinación a 0°"
                >
                  {straightenDeg > 0 ? `+${straightenDeg}°` : `${straightenDeg}°`}
                </button>
              </label>

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setStep(editingPageId ? 4 : 1)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  {editingPageId ? 'Cancelar' : '← Volver'}
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleApplyCrop}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D9488] hover:bg-teal-600 disabled:opacity-60 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors"
                >
                  {isBusy ? 'Recortando…' : 'Aplicar recorte →'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: MEJORA DE IMAGEN */}
        {step === 3 && (
          <div className="flex-1 flex flex-col">
            <div className="flex-1 min-h-[260px] sm:min-h-[340px] flex items-center justify-center bg-slate-100 dark:bg-[#08121E] p-3 sm:p-5 overflow-hidden">
              <canvas
                ref={enhanceCanvasRef}
                className="max-h-[48dvh] max-w-full w-auto h-auto rounded-lg shadow-lg border border-slate-300/70 dark:border-slate-700 bg-white"
              />
            </div>

            <div className="shrink-0 bg-white dark:bg-[#0B192C] border-t border-slate-200 dark:border-slate-800 px-4 py-3.5 space-y-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
              {/* 4 visual filter chips */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FILTER_CHIPS.map((chip) => {
                  const active = enhancement.filter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() =>
                        setEnhancement((prev) => ({ ...prev, filter: chip.id }))
                      }
                      aria-pressed={active}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all ${
                        active
                          ? 'border-[#0D9488] bg-teal-50 dark:bg-teal-950/60 ring-2 ring-[#0D9488]/25'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span
                        className={`h-7 w-7 shrink-0 rounded-lg border border-slate-300 dark:border-slate-600 bg-gradient-to-br ${chip.swatchClass}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold truncate">{chip.label}</span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {chip.hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Brightness & Contrast Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2">
                <label className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span className="w-16 shrink-0">Brillo</span>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={enhancement.brightness}
                    onChange={(e) =>
                      setEnhancement((prev) => ({
                        ...prev,
                        brightness: parseInt(e.target.value, 10),
                      }))
                    }
                    className="flex-1 accent-[#0D9488]"
                  />
                  <span className="w-8 text-right font-mono text-[11px] tabular-nums">
                    {enhancement.brightness}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span className="w-16 shrink-0">Contraste</span>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={enhancement.contrast}
                    onChange={(e) =>
                      setEnhancement((prev) => ({
                        ...prev,
                        contrast: parseInt(e.target.value, 10),
                      }))
                    }
                    className="flex-1 accent-[#0D9488]"
                  />
                  <span className="w-8 text-right font-mono text-[11px] tabular-nums">
                    {enhancement.contrast}
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  ← Recorte
                </button>
                <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleSaveAndContinue('add')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#0F2744]/25 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 px-3.5 py-2.5 text-sm font-semibold text-[#0F2744] dark:text-slate-100 transition-colors"
                  >
                    <IconPlus />
                    <span className="hidden sm:inline">Agregar otra página</span>
                    <span className="sm:hidden">Otra pág.</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleSaveAndContinue('review')}
                    className="inline-flex items-center justify-center rounded-xl bg-[#0D9488] hover:bg-teal-600 disabled:opacity-50 px-4 sm:px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors"
                  >
                    {isBusy ? 'Guardando…' : 'Ver PDF y Subir'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: PÁGINAS Y PDF */}
        {step === 4 && (
          <div className="flex-1 flex flex-col">
            <div className="flex-1 p-4 sm:p-5 space-y-4">
              {pages.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 py-12 px-6 text-center">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Todavía no hay páginas en este documento.
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#0D9488] px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-600 transition-colors"
                  >
                    <IconPlus />
                    Escanear primera página
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {pages.map((page, index) => (
                    <div
                      key={page.id}
                      className="group relative flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 overflow-hidden shadow-xs"
                    >
                      <button
                        type="button"
                        onClick={() => handleEditPage(page)}
                        className="relative aspect-[3/4] w-full bg-white dark:bg-slate-900 overflow-hidden text-left focus-visible:outline-2 focus-visible:outline-teal-500"
                        title="Tocá para volver a recortar o cambiar filtro"
                      >
                        <img
                          src={page.previewDataUrl}
                          alt={`Página ${index + 1}`}
                          className="h-full w-full object-contain p-1"
                        />
                        <span className="absolute top-1.5 left-1.5 rounded-md bg-[#0F2744]/90 px-2 py-0.5 text-[11px] font-bold text-white tabular-nums">
                          {index + 1}
                        </span>
                      </button>
                      <div className="flex items-center justify-between gap-1 px-1.5 py-1.5 border-t border-slate-200 dark:border-slate-700">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => handleMovePage(index, -1)}
                            aria-label={`Mover página ${index + 1} a la izquierda`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30"
                          >
                            <IconChevronLeft />
                          </button>
                          <button
                            type="button"
                            disabled={index === pages.length - 1}
                            onClick={() => handleMovePage(index, 1)}
                            aria-label={`Mover página ${index + 1} a la derecha`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30"
                          >
                            <IconChevronRight />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePage(page.id)}
                          aria-label={`Eliminar página ${index + 1}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60"
                        >
                          <IconTrash />
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Add more card */}
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-[#0D9488] hover:bg-teal-50/50 dark:hover:bg-teal-950/30 min-h-[150px] text-slate-600 dark:text-slate-300 hover:text-[var(--accent)] transition-colors"
                  >
                    <IconPlus />
                    <span className="text-xs font-semibold">Agregar página</span>
                  </button>
                </div>
              )}

              {/* Filename & estimated size */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <label htmlFor="doc-scanner-filename" className="font-semibold">
                    Nombre del archivo PDF
                  </label>
                  <span className="font-mono tabular-nums text-[11px] rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5">
                    {pages.length} {pages.length === 1 ? 'pág.' : 'págs.'} · ~
                    {formatBytes(estimatedTotalBytes)}
                  </span>
                </div>
                <input
                  id="doc-scanner-filename"
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                  placeholder="documento-escaneado.pdf"
                />
              </div>
            </div>

            {/* PDF Action Footer */}
            <div className="shrink-0 bg-white dark:bg-[#0B192C] border-t border-slate-200 dark:border-slate-800 px-4 py-3.5 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <button
                  type="button"
                  disabled={pages.length === 0 || isBusy}
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 transition-colors"
                >
                  <IconDownload />
                  <span>Descargar PDF</span>
                </button>

                <button
                  type="button"
                  disabled={pages.length === 0 || isBusy}
                  onClick={handleGenerateAndUpload}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F2744] hover:bg-[#163861] dark:bg-[#0D9488] dark:hover:bg-teal-600 disabled:opacity-50 px-6 py-3 text-sm font-semibold text-white shadow-md transition-colors"
                >
                  {isBusy ? (
                    <>
                      <span className="h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                      <span>Generando y subiendo…</span>
                    </>
                  ) : (
                    <span>Generar PDF y Subir al Legajo</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
};

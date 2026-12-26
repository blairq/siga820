import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import {
  Camera,
  Check,
  Copy,
  QrCode,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

export interface CapturedImagePayload {
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf';
  dataBase64: string;
  previewUrl: string;
}

interface Props {
  onCaptured: (img: CapturedImagePayload) => void;
  onClose: () => void;
}

function isLikelyMobile(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 0 && window.innerWidth < 820)
  );
}

export function AssistantCameraModal({ onCaptured, onClose }: Props) {
  const mobile = isLikelyMobile();
  const [tab, setTab] = useState<'camera' | 'qr'>('camera');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Estado del puente QR
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeFileRef = useRef<HTMLInputElement>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(
    async (deviceId?: string) => {
      stopCamera();
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Este navegador no habilita cámara web (se requiere HTTPS o dispositivo con cámara). Podés usar el código QR con tu celular.',
        );
        return;
      }
      try {
        const videoConstraints: MediaTrackConstraints = deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1600 }, height: { ideal: 1200 } }
          : {
              facingMode: mobile ? { ideal: 'environment' } : 'user',
              width: { ideal: 1600 },
              height: { ideal: 1200 },
            };
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);

        const all = await navigator.mediaDevices.enumerateDevices();
        const cams = all.filter((d) => d.kind === 'videoinput');
        setDevices(cams);
        if (!deviceId && cams.length > 0) {
          const activeTrack = stream.getVideoTracks()[0];
          const activeId = activeTrack?.getSettings?.().deviceId;
          setSelectedDeviceId(activeId || cams[0].deviceId);
        }
      } catch {
        setCameraError(
          mobile
            ? 'No se pudo abrir la cámara en vivo. Tocá "Cámara nativa del celular".'
            : 'No se encontró una cámara conectada o se denegó el permiso. Usá la pestaña "Escanear con celular (QR)".',
        );
      }
    },
    [mobile, stopCamera],
  );

  const createQrSession = useCallback(async () => {
    setQrLoading(true);
    setQrError(null);
    try {
      const res = await apiFetch<{ ok: boolean; token: string; mobileHash: string }>(
        '/api/asistente/scan-session',
        { method: 'POST' },
      );
      const fullUrl = `${window.location.origin}${window.location.pathname}${res.mobileHash}`;
      const pngUrl = await QRCode.toDataURL(fullUrl, {
        width: 240,
        margin: 2,
        color: { dark: '#0F2744', light: '#FFFFFF' },
      });
      setQrToken(res.token);
      setQrUrl(fullUrl);
      setQrDataUrl(pngUrl);
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'No se pudo generar el código QR.');
    } finally {
      setQrLoading(false);
    }
  }, []);

  // Iniciar cámara al abrir la pestaña camera; crear QR al abrir la pestaña qr
  useEffect(() => {
    if (tab === 'camera') {
      void startCamera(selectedDeviceId || undefined);
    } else {
      stopCamera();
      if (!qrToken) void createQrSession();
    }
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Polling cada 2 segundos mientras el QR está activo esperando foto del celular
  useEffect(() => {
    if (tab !== 'qr' || !qrToken) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch<{
          status: 'WAITING' | 'UPLOADED' | 'EXPIRED';
          mimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf';
          name?: string;
          dataBase64?: string;
        }>(`/api/asistente/scan-session/${encodeURIComponent(qrToken)}`);
        if (cancelled) return;
        if (res.status === 'UPLOADED' && res.dataBase64 && res.mimeType) {
          window.clearInterval(timer);
          onCaptured({
            name: res.name || (res.mimeType === 'application/pdf' ? 'escaneo-siga.pdf' : 'escaneo-movil.jpg'),
            mimeType: res.mimeType,
            dataBase64: res.dataBase64,
            previewUrl:
              res.mimeType === 'application/pdf'
                ? ''
                : `data:${res.mimeType};base64,${res.dataBase64}`,
          });
          onClose();
        } else if (res.status === 'EXPIRED') {
          window.clearInterval(timer);
          setQrError('El código QR venció (10 min). Generá uno nuevo.');
          setQrToken(null);
        }
      } catch {
        // Reintentar en el próximo tick
      }
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [tab, qrToken, onCaptured, onClose]);

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const maxW = 1600;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    stopCamera();
    onCaptured({
      name: `camara-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jpg`,
      mimeType: 'image/jpeg',
      dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
      previewUrl: dataUrl,
    });
    onClose();
  };

  const handleNativeFile = async (file: File | undefined) => {
    if (!file) return;
    const allowed = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (!allowed.has(file.type)) return;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Error leyendo captura'));
      reader.readAsDataURL(file);
    });
    stopCamera();
    onCaptured({
      name: file.name || 'captura-celular.jpg',
      mimeType: file.type as CapturedImagePayload['mimeType'],
      dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
      previewUrl: dataUrl,
    });
    onClose();
  };

  return createPortal(
    <div className="no-print fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 bg-[#0F2744] px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-teal-300" />
            <h3 className="font-display text-sm font-bold">Escanear con cámara</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Cerrar escáner"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/85 hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Selector de modo (en PC ofrece Cámara local o QR para celular) */}
        <div className="grid grid-cols-2 border-b border-[var(--border)] bg-[var(--bg-subtle)]/70 p-1.5 text-xs font-bold">
          <button
            type="button"
            onClick={() => setTab('camera')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 transition ${
              tab === 'camera'
                ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            {mobile ? 'Cámara del celular' : 'Cámara de esta PC'}
          </button>
          <button
            type="button"
            onClick={() => setTab('qr')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 transition ${
              tab === 'qr'
                ? 'bg-[#0F2744] text-white dark:bg-[#0D9488]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <QrCode className="h-3.5 w-3.5" />
            Escanear con celular (QR)
          </button>
        </div>

        <div className="space-y-4 p-5">
          {tab === 'camera' ? (
            <>
              {devices.length > 1 && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[var(--text-muted)]">Cámara:</span>
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => {
                      setSelectedDeviceId(e.target.value);
                      void startCamera(e.target.value);
                    }}
                    className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
                  >
                    {devices.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Cámara ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {cameraError ? (
                <div className="space-y-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">{cameraError}</p>
                  <div className="flex flex-wrap gap-2">
                    {mobile ? (
                      <button
                        type="button"
                        onClick={() => nativeFileRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                      >
                        <Upload className="h-3.5 w-3.5" /> Cámara nativa del celular
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setTab('qr')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-3.5 py-2 text-xs font-bold text-white dark:bg-[#0D9488]"
                      >
                        <Smartphone className="h-3.5 w-3.5" /> Usar mi celular con QR
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-black">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="max-h-[45vh] w-full object-contain"
                  />
                </div>
              )}

              <input
                ref={nativeFileRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleNativeFile(e.target.files?.[0])}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                {mobile && (
                  <button
                    type="button"
                    onClick={() => nativeFileRef.current?.click()}
                    className="rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--text)]"
                  >
                    Cámara nativa
                  </button>
                )}
                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      stopCamera();
                      onClose();
                    }}
                    className="rounded-xl border border-[var(--border)] px-3.5 py-2 text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={!cameraReady}
                    onClick={handleCaptureFrame}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white disabled:opacity-40 dark:bg-[#0D9488]"
                  >
                    <Camera className="h-4 w-4" /> Capturar imagen
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4 text-center">
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                Escaneá este código QR con la cámara de tu celular. Sacá la foto y va a aparecer{' '}
                <strong>automáticamente adjunta</strong> en el Asistente AI (enlace único válido por
                10 minutos).
              </p>

              {qrLoading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--text-muted)]">
                  <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />
                  Generando código QR único...
                </div>
              ) : qrError ? (
                <div className="space-y-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
                  <p className="font-semibold">{qrError}</p>
                  <button
                    type="button"
                    onClick={() => void createQrSession()}
                    className="rounded-xl bg-[#0F2744] px-3 py-1.5 text-xs font-bold text-white dark:bg-[#0D9488]"
                  >
                    Generar nuevo QR
                  </button>
                </div>
              ) : (
                qrDataUrl && (
                  <div className="flex flex-col items-center gap-3">
                    <div className="rounded-2xl border border-[var(--border)] bg-white p-3 shadow-sm">
                      <img src={qrDataUrl} alt="Código QR de escaneo móvil" className="h-52 w-52" />
                    </div>
                    <div className="inline-flex items-center gap-2 rounded-full border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      Esperando captura desde el celular...
                    </div>
                    {qrUrl && (
                      <div className="flex w-full items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2 text-left">
                        <span className="flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                          {qrUrl}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(qrUrl);
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1800);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-bold"
                        >
                          {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                          {copied ? 'Copiado' : 'Copiar'}
                        </button>
                      </div>
                    )}
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

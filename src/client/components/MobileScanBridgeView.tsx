import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Send,
  Upload,
  XCircle,
} from 'lucide-react';

interface Props {
  token: string;
}

export function MobileScanBridgeView({ token }: Props) {
  const [validating, setValidating] = useState(true);
  const [valid, setValid] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [captured, setCaptured] = useState<{
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    dataBase64: string;
    previewUrl: string;
    name: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sent, setSent] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    let mounted = true;
    fetch(`/api/asistente/scan-session/${encodeURIComponent(token)}/info`)
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as { valid?: boolean; error?: string };
        if (!mounted) return;
        if (res.ok && json.valid) {
          setValid(true);
        } else {
          setValid(false);
          setErrorMsg(json.error || 'El enlace QR venció o ya fue utilizado.');
        }
      })
      .catch(() => {
        if (mounted) {
          setValid(false);
          setErrorMsg('No se pudo verificar el enlace con el servidor.');
        }
      })
      .finally(() => {
        if (mounted) setValidating(false);
      });
    return () => {
      mounted = false;
      stopCamera();
    };
  }, [token]);

  const startCamera = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Tu navegador no habilita cámara web acá; usá el botón "Sacar foto / Galería".');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setErrorMsg('No se pudo abrir la cámara en vivo. Usá el botón "Sacar foto con el celular".');
    }
  };

  const captureFromVideo = () => {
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
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    stopCamera();
    setCaptured({
      mimeType: 'image/jpeg',
      dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
      previewUrl: dataUrl,
      name: `escaneo-movil-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jpg`,
    });
  };

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowed.has(file.type)) {
      setErrorMsg('Solo se permiten imágenes JPG, PNG o WEBP.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      // Comprimir automáticamente con canvas si la foto del celular supera 4 MB
      const bmp = await createImageBitmap(file);
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        stopCamera();
        setCaptured({
          mimeType: 'image/jpeg',
          dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
          previewUrl: dataUrl,
          name: file.name.replace(/\.[^.]+$/, '') + '.jpg',
        });
        return;
      }
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Error leyendo imagen'));
      reader.readAsDataURL(file);
    });
    stopCamera();
    setCaptured({
      mimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
      dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
      previewUrl: dataUrl,
      name: file.name || 'escaneo-movil.jpg',
    });
  };

  const handleUpload = async () => {
    if (!captured) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/asistente/scan-session/${encodeURIComponent(token)}/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: captured.mimeType,
          dataBase64: captured.dataBase64,
          name: captured.name,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'No se pudo enviar la imagen.');
      }
      setSent(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error enviando la foto.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl">
        <div className="bg-[#0F2744] px-5 py-4 text-white">
          <p className="text-[11px] font-bold uppercase tracking-wider text-teal-300">
            SIGA 820 · Escaneo Móvil
          </p>
          <h1 className="font-display text-lg font-bold">Enviar captura al Asistente AI</h1>
        </div>

        <div className="space-y-4 p-5">
          {validating ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--text-muted)]">
              <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent)]" />
              Verificando código QR...
            </div>
          ) : !valid ? (
            <div className="space-y-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-center text-sm text-rose-700 dark:text-rose-300">
              <XCircle className="mx-auto h-8 w-8" />
              <p className="font-bold">{errorMsg || 'Enlace vencido'}</p>
              <p className="text-xs">Generá un nuevo código QR desde el Asistente AI en tu PC.</p>
            </div>
          ) : sent ? (
            <div className="space-y-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-5 text-center text-sm text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" />
              <p className="font-display text-base font-bold">¡Imagen enviada!</p>
              <p className="text-xs">
                Ya apareció adjunta en el Asistente AI de tu computadora. Podés cerrar esta pestaña.
              </p>
            </div>
          ) : captured ? (
            <div className="space-y-3">
              <img
                src={captured.previewUrl}
                alt="Captura lista"
                className="max-h-[52vh] w-full rounded-xl border border-[var(--border)] bg-black/5 object-contain"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => setCaptured(null)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-3 text-sm font-bold"
                >
                  <RotateCcw className="h-4 w-4" /> Volver a sacar
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void handleUpload()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F2744] px-3 py-3 text-sm font-bold text-white disabled:opacity-50 dark:bg-[#0D9488]"
                >
                  {uploading ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Enviar a mi PC
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => void handleFilePicked(e.target.files?.[0])}
              />

              {cameraActive ? (
                <div className="space-y-3">
                  <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-black">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="max-h-[50vh] w-full object-cover"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={captureFromVideo}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0D9488] px-4 py-3.5 text-sm font-bold text-white"
                  >
                    <Camera className="h-5 w-5" /> Sacar foto
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-3.5 text-sm font-bold text-white dark:bg-[#0D9488]"
                  >
                    <Camera className="h-5 w-5" /> Sacar foto con la cámara del celular
                  </button>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-sm font-bold text-[var(--text)]"
                  >
                    <Upload className="h-4 w-4" /> Abrir vista previa en vivo
                  </button>
                </div>
              )}
            </div>
          )}

          {errorMsg && valid && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

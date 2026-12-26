import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { Camera, Check, Copy, QrCode, RefreshCw, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { DocumentScannerModal } from './DocumentScannerModal';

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

export function AssistantCameraModal({ onCaptured, onClose }: Props) {
  const [mode, setMode] = useState<'scanner' | 'qr'>('scanner');

  // Estado del puente QR
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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

  useEffect(() => {
    if (mode === 'qr' && !qrToken) {
      void createQrSession();
    }
  }, [mode, qrToken, createQrSession]);

  // Polling cada 2 segundos mientras el QR está activo esperando PDF escaneado del celular
  useEffect(() => {
    if (mode !== 'qr' || !qrToken) return;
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
            name:
              res.name ||
              (res.mimeType === 'application/pdf' ? 'escaneo-siga.pdf' : 'escaneo-movil.jpg'),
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
  }, [mode, qrToken, onCaptured, onClose]);

  const handleLocalScannerPdfReady = async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer el PDF escaneado'));
      reader.readAsDataURL(file);
    });
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    onCaptured({
      name: `escaneo-siga-${stamp}.pdf`,
      mimeType: 'application/pdf',
      dataBase64: dataUrl.replace(/^data:[^;]+;base64,/, ''),
      previewUrl: '',
    });
    onClose();
  };

  if (mode === 'scanner') {
    return (
      <DocumentScannerModal
        open={true}
        onClose={onClose}
        docTypeLabel="Documento para Asistente AI (PDF)"
        onPdfReady={handleLocalScannerPdfReady}
        extraHeaderAction={
          <button
            type="button"
            onClick={() => setMode('qr')}
            className="inline-flex items-center gap-1.5 rounded-full bg-teal-500/20 px-3 py-1.5 text-xs font-bold text-teal-100 ring-1 ring-teal-300/40 transition hover:bg-teal-500/30"
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>Usar celular (QR)</span>
          </button>
        }
      />
    );
  }

  return createPortal(
    <div className="no-print fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center justify-between gap-2 bg-[#0F2744] px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <QrCode className="h-4 w-4 text-teal-300" />
            <h3 className="font-display text-sm font-bold">Escanear con celular (QR)</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMode('scanner')}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-bold text-white hover:bg-white/20"
            >
              <Camera className="h-3.5 w-3.5" /> Cámara PC
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/85 hover:bg-white/15 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="space-y-4 p-5 text-center">
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            Escaneá este código QR con tu celular: se abre el <strong>Escáner SIGA PDF</strong> y el
            documento digitalizado aparece automáticamente adjunto en tu computadora (válido 10
            min).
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
                  Esperando PDF desde el celular...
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
                      {copied ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copied ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

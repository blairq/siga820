import { useEffect, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { DocumentScannerModal } from './DocumentScannerModal';

interface Props {
  token: string;
}

export function MobileScanBridgeView({ token }: Props) {
  const [validating, setValidating] = useState(true);
  const [valid, setValid] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sentInfo, setSentInfo] = useState<{ name: string; pages: number } | null>(null);

  useEffect(() => {
    let mounted = true;
    fetch(`/api/asistente/scan-session/${encodeURIComponent(token)}/info`)
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as { valid?: boolean; error?: string };
        if (!mounted) return;
        if (res.ok && json.valid) {
          setValid(true);
          setScannerOpen(true);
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
    };
  }, [token]);

  const handlePdfReady = async (file: File, pageCount: number) => {
    setUploading(true);
    setErrorMsg(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer el PDF generado.'));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
      const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
      const name = `escaneo-siga-${stamp}.pdf`;

      const res = await fetch(`/api/asistente/scan-session/${encodeURIComponent(token)}/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: 'application/pdf',
          dataBase64: base64,
          name,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'No se pudo enviar el PDF al Asistente.');
      }
      setScannerOpen(false);
      setSentInfo({ name, pages: pageCount });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error enviando el PDF escaneado.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl">
        <div className="bg-[#0F2744] px-5 py-4 text-white">
          <p className="text-[11px] font-bold uppercase tracking-wider text-teal-300">
            SIGA 820 · Escáner Profesional PDF
          </p>
          <h1 className="font-display text-lg font-bold">Digitalizar documento para el Asistente AI</h1>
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
          ) : uploading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-sm text-[var(--text-muted)]">
              <RefreshCw className="h-6 w-6 animate-spin text-[var(--accent)]" />
              <p className="font-bold text-[var(--text)]">Enviando PDF digitalizado a tu PC...</p>
            </div>
          ) : sentInfo ? (
            <div className="space-y-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-5 text-center text-sm text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" />
              <p className="font-display text-base font-bold">¡PDF digitalizado y enviado!</p>
              <p className="font-mono text-xs">{sentInfo.name} ({sentInfo.pages} pág.)</p>
              <p className="text-xs">
                Ya apareció adjunto en el Asistente AI de tu computadora. Podés cerrar esta pestaña.
              </p>
            </div>
          ) : (
            <div className="space-y-3 text-center">
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                Usá el <strong>Escáner SIGA</strong> con detección automática de bordes, recorte de
                perspectiva, filtros y multipágina para generar un PDF limpio y enviarlo al Asistente
                de tu PC.
              </p>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F2744] px-4 py-3.5 text-sm font-bold text-white dark:bg-[#0D9488]"
              >
                <Camera className="h-5 w-5" /> Abrir Escáner SIGA (PDF)
              </button>
            </div>
          )}

          {errorMsg && valid && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
        </div>
      </div>

      {valid && !sentInfo && (
        <DocumentScannerModal
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          docTypeLabel="Documento para Asistente AI (PDF)"
          onPdfReady={handlePdfReady}
        />
      )}
    </div>
  );
}

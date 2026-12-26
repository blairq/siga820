import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FlaskConical,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface GeminiModelItem {
  id: string;
  nombre: string;
  descripcion: string;
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
  gratuito: boolean;
  recomendado: boolean;
  cupoReferencia: string;
  soportaImagen: boolean;
  soportaHerramientas: boolean;
}

interface UsoLocal {
  hoy: {
    consultas: number;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  ultimos30Dias: {
    consultas: number;
    totalTokens: number;
  };
  porModelo: Array<{ modelo: string; consultas: number; totalTokens: number }>;
  usageDashboardUrl: string;
  notaCuota: string;
}

interface GeminiModelsResponse {
  configured: boolean;
  activeModel: string;
  models: GeminiModelItem[];
  usoLocal: UsoLocal;
  error?: string;
}

type TestStepId = 'conexion' | 'json_planilla' | 'imagen' | 'herramientas_mcp' | 'contexto_ram';

interface TestStepDef {
  id: TestStepId;
  titulo: string;
  descripcion: string;
}

const TEST_SUITE: TestStepDef[] = [
  {
    id: 'conexion',
    titulo: '1. Conectividad y respuesta básica',
    descripcion: 'Verifica autenticación con la API Key, latencia y conteo de tokens.',
  },
  {
    id: 'json_planilla',
    titulo: '2. Reconocimiento de planillas (JSON)',
    descripcion: 'Evalúa extracción estructurada de columnas (DNI, Nombre, Nota) para el importador.',
  },
  {
    id: 'imagen',
    titulo: '3. Visión / Reconocimiento de imagen',
    descripcion: 'Envía una imagen PNG real y valida comprensión multimodal.',
  },
  {
    id: 'herramientas_mcp',
    titulo: '4. Tool Calling / Acciones MCP',
    descripcion: 'Comprueba que el modelo invoca buscar_acciones_mcp para operar SIGA 820.',
  },
  {
    id: 'contexto_ram',
    titulo: '5. Comprensión académica (RAM Chubut)',
    descripcion: 'Valida razonamiento en español rioplatense sobre promoción y regularidad.',
  },
];

interface StepResult {
  status: 'pending' | 'running' | 'pass' | 'fail';
  durationMs?: number;
  tokens?: number;
  detail?: string;
}

interface Props {
  notify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

function formatTokens(n: number | null | undefined): string {
  if (!n) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export function AdminGeminiPanel({ notify }: Props) {
  const [data, setData] = useState<GeminiModelsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [savingModel, setSavingModel] = useState<string | null>(null);
  const [showAllModels, setShowAllModels] = useState(false);

  // Estado del Modal de Test Automático
  const [testModalModel, setTestModalModel] = useState<string | null>(null);
  const [testRunning, setTestRunning] = useState(false);
  const [stepResults, setStepResults] = useState<Record<TestStepId, StepResult>>({
    conexion: { status: 'pending' },
    json_planilla: { status: 'pending' },
    imagen: { status: 'pending' },
    herramientas_mcp: { status: 'pending' },
    contexto_ram: { status: 'pending' },
  });

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<GeminiModelsResponse>('/api/admin/setup/gemini-models');
      setData(res);
    } catch {
      // Fallback si falla la consulta remota
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (keyInput.trim().length < 10) return;
    setSavingKey(true);
    try {
      await apiFetch('/api/admin/setup/gemini-key', {
        method: 'POST',
        body: JSON.stringify({ apiKey: keyInput.trim() }),
      });
      setKeyInput('');
      window.dispatchEvent(new Event('siga820:gemini-config-changed'));
      notify('GEMINI_API_KEY guardada en .env. Consultando modelos disponibles...', 'success');
      await loadModels();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando GEMINI_API_KEY', 'error');
    } finally {
      setSavingKey(false);
    }
  };

  const handleDeleteKey = async () => {
    setSavingKey(true);
    try {
      await apiFetch('/api/admin/setup/gemini-key', { method: 'DELETE' });
      window.dispatchEvent(new Event('siga820:gemini-config-changed'));
      notify('Token de Gemini eliminado de .env. El asistente quedó oculto.', 'info');
      await loadModels();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error quitando GEMINI_API_KEY', 'error');
    } finally {
      setSavingKey(false);
    }
  };

  const handleSelectModel = async (modelId: string) => {
    setSavingModel(modelId);
    try {
      await apiFetch('/api/admin/setup/gemini-model', {
        method: 'POST',
        body: JSON.stringify({ model: modelId }),
      });
      setData((prev) => (prev ? { ...prev, activeModel: modelId } : prev));
      window.dispatchEvent(new Event('siga820:gemini-config-changed'));
      notify(`Modelo activo actualizado a ${modelId} en .env`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo cambiar el modelo', 'error');
    } finally {
      setSavingModel(null);
    }
  };

  const runDiagnosticSuite = async (modelId: string) => {
    setTestModalModel(modelId);
    setTestRunning(true);
    const initial: Record<TestStepId, StepResult> = {
      conexion: { status: 'pending' },
      json_planilla: { status: 'pending' },
      imagen: { status: 'pending' },
      herramientas_mcp: { status: 'pending' },
      contexto_ram: { status: 'pending' },
    };
    setStepResults(initial);

    for (const step of TEST_SUITE) {
      setStepResults((prev) => ({
        ...prev,
        [step.id]: { status: 'running' },
      }));
      try {
        const res = await apiFetch<{
          ok: boolean;
          durationMs: number;
          tokens: number;
          detail: string;
        }>('/api/admin/setup/gemini-test', {
          method: 'POST',
          body: JSON.stringify({ model: modelId, step: step.id }),
        });
        setStepResults((prev) => ({
          ...prev,
          [step.id]: {
            status: res.ok ? 'pass' : 'fail',
            durationMs: res.durationMs,
            tokens: res.tokens,
            detail: res.detail,
          },
        }));
      } catch (err) {
        setStepResults((prev) => ({
          ...prev,
          [step.id]: {
            status: 'fail',
            detail: err instanceof Error ? err.message : 'Error ejecutando prueba',
          },
        }));
      }
    }

    setTestRunning(false);
    void loadModels();
  };

  const configured = Boolean(data?.configured);
  const activeModel = data?.activeModel || 'gemini-3.5-flash';
  const models = data?.models ?? [];
  const visibleModels = showAllModels ? models : models.slice(0, 6);

  const completedCount = TEST_SUITE.filter(
    (s) => stepResults[s.id].status === 'pass' || stepResults[s.id].status === 'fail',
  ).length;
  const passedCount = TEST_SUITE.filter((s) => stepResults[s.id].status === 'pass').length;
  const progressPct = Math.round((completedCount / TEST_SUITE.length) * 100);
  const allDone = !testRunning && completedCount === TEST_SUITE.length;

  return (
    <div className="siga-card space-y-5 p-5">
      {/* Encabezado y token */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--accent)]" />
            <h3 className="font-display text-base font-bold">
              Asistente Gemini — Token, Modelos y Diagnóstico (.env)
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                configured
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
              }`}
            >
              {configured ? `Activo · ${activeModel}` : 'Oculto (sin token)'}
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Pegá tu API Key gratuita de Google AI Studio (se guarda en{' '}
            <code className="font-mono">.env</code>, ignorado por Git). Sin token, el botón del
            Asistente Gemini no se muestra a ningún usuario.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--accent)] hover:border-[var(--accent)]"
          >
            API Key gratis <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href={data?.usoLocal.usageDashboardUrl || 'https://aistudio.google.com/usage'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)] hover:border-[var(--accent)]"
          >
            Ver cuotas en Google <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Formulario de Token */}
      <form onSubmit={handleSaveKey} className="flex flex-wrap items-center gap-2">
        <input
          type="password"
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
          placeholder={
            configured
              ? 'GEMINI_API_KEY configurada en .env (pegá otra para reemplazar)'
              : 'AIzaSy... o AQ....'
          }
          className="min-w-[240px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-xs"
        />
        <button
          type="submit"
          disabled={savingKey || keyInput.trim().length < 10}
          className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white disabled:opacity-45 dark:bg-[#0D9488]"
        >
          {savingKey ? 'Guardando...' : configured ? 'Actualizar token' : 'Guardar token'}
        </button>
        {configured && (
          <>
            <button
              type="button"
              disabled={testRunning}
              onClick={() => void runDiagnosticSuite(activeModel)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-bold text-[var(--accent)] hover:opacity-90"
            >
              <FlaskConical className="h-3.5 w-3.5" /> Probar modelo activo
            </button>
            <button
              type="button"
              disabled={savingKey}
              onClick={() => void handleDeleteKey()}
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-500/20 disabled:opacity-45 dark:text-rose-300"
            >
              Quitar token
            </button>
          </>
        )}
      </form>

      {/* Uso registrado en SIGA 820 + Cuotas */}
      {configured && data?.usoLocal && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <Activity className="h-3.5 w-3.5 text-[var(--accent)]" /> Uso hoy (SIGA 820)
              </p>
              <p className="mt-1 font-display text-lg font-extrabold text-[var(--text)]">
                {data.usoLocal.hoy.consultas} consulta{data.usoLocal.hoy.consultas === 1 ? '' : 's'}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {data.usoLocal.hoy.totalTokens.toLocaleString('es-AR')} tokens totales
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Últimos 30 días
              </p>
              <p className="mt-1 font-display text-lg font-extrabold text-[var(--text)]">
                {data.usoLocal.ultimos30Dias.consultas} consulta
                {data.usoLocal.ultimos30Dias.consultas === 1 ? '' : 's'}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {data.usoLocal.ultimos30Dias.totalTokens.toLocaleString('es-AR')} tokens acumulados
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" /> Modelo activo
              </p>
              <p className="mt-1 truncate font-mono text-sm font-bold text-[var(--text)]">
                {activeModel}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Guardado en <code className="font-mono">.env</code>
              </p>
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">{data.usoLocal.notaCuota}</p>
        </div>
      )}

      {/* Catálogo en vivo de modelos disponibles */}
      {configured && (
        <div className="space-y-3 border-t border-[var(--border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
                Modelos disponibles en tu cuenta ({models.length})
              </h4>
              <p className="text-[11px] text-[var(--text-muted)]">
                Consultados en tiempo real desde Google AI Studio. Elegí el modelo por defecto o
                corré la suite de pruebas antes de activarlo.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadModels()}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text)] hover:border-[var(--accent)]"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Actualizar lista
            </button>
          </div>

          {data?.error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
              {data.error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {visibleModels.map((m) => {
              const isActive = m.id === activeModel;
              return (
                <div
                  key={m.id}
                  className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3.5 transition ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                      : 'border-[var(--border)] bg-[var(--bg)]'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <p className="font-mono text-xs font-bold text-[var(--text)]">{m.id}</p>
                      <div className="flex flex-wrap gap-1">
                        {m.gratuito && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                            Free Tier
                          </span>
                        )}
                        {m.recomendado && (
                          <span className="rounded-full bg-[#0F2744] px-2 py-0.5 text-[11px] font-bold text-white dark:bg-[#0D9488]">
                            Recomendado
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 text-[11px] font-semibold text-[var(--text-muted)]">
                      {m.nombre} · {m.cupoReferencia}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      {m.soportaImagen && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5">
                          <Eye className="h-3 w-3 text-[var(--accent)]" /> Imágenes
                        </span>
                      )}
                      {m.soportaHerramientas && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5">
                          <Wrench className="h-3 w-3 text-[var(--accent)]" /> MCP
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5">
                        <FileSpreadsheet className="h-3 w-3 text-[var(--accent)]" /> Planillas JSON
                      </span>
                      {m.inputTokenLimit && (
                        <span className="font-mono text-[11px]">
                          {formatTokens(m.inputTokenLimit)} in / {formatTokens(m.outputTokenLimit)}{' '}
                          out
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2">
                    <button
                      type="button"
                      disabled={testRunning}
                      onClick={() => void runDiagnosticSuite(m.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <FlaskConical className="h-3 w-3" /> Probar
                    </button>
                    {isActive ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--accent)]">
                        <ShieldCheck className="h-3.5 w-3.5" /> Modelo activo
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={savingModel === m.id}
                        onClick={() => void handleSelectModel(m.id)}
                        className="rounded-lg bg-[#0F2744] px-3 py-1.5 text-[11px] font-bold text-white hover:opacity-90 disabled:opacity-45 dark:bg-[#0D9488]"
                      >
                        {savingModel === m.id ? 'Aplicando...' : 'Usar este modelo'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {models.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAllModels((v) => !v)}
              className="text-xs font-bold text-[var(--accent)] hover:underline"
            >
              {showAllModels
                ? 'Mostrar solo los principales'
                : `Ver los ${models.length} modelos disponibles en la cuenta`}
            </button>
          )}
        </div>
      )}

      {/* Modal de Diagnóstico Automático en Vivo */}
      {testModalModel &&
        createPortal(
          <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
            <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
              <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#0F2744] px-5 py-3.5 text-white">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-display text-sm font-bold">
                    <FlaskConical className="h-4 w-4 text-teal-300" />
                    Diagnóstico automático de modelo
                  </p>
                  <p className="mt-0.5 truncate font-mono text-xs text-teal-100/90">
                    {testModalModel}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={testRunning}
                  onClick={() => setTestModalModel(null)}
                  aria-label="Cerrar diagnóstico"
                  className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4 p-5">
                {/* Barra de progreso */}
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-bold">
                    <span>
                      {testRunning
                        ? `Ejecutando pruebas (${completedCount}/${TEST_SUITE.length})...`
                        : `Pruebas completadas (${passedCount}/${TEST_SUITE.length} aprobadas)`}
                    </span>
                    <span className="font-mono text-[var(--accent)]">{progressPct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className={`h-full transition-all duration-300 ${
                        allDone && passedCount === TEST_SUITE.length
                          ? 'bg-emerald-500'
                          : allDone && passedCount === 0
                            ? 'bg-rose-500'
                            : 'bg-[#0D9488]'
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Lista paso a paso */}
                <div className="space-y-2">
                  {TEST_SUITE.map((step) => {
                    const r = stepResults[step.id];
                    return (
                      <div
                        key={step.id}
                        className={`rounded-xl border p-3 text-xs transition ${
                          r.status === 'pass'
                            ? 'border-emerald-500/35 bg-emerald-500/5'
                            : r.status === 'fail'
                              ? 'border-rose-500/35 bg-rose-500/5'
                              : r.status === 'running'
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)]/40'
                                : 'border-[var(--border)] bg-[var(--bg)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2">
                            {r.status === 'pass' ? (
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            ) : r.status === 'fail' ? (
                              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                            ) : r.status === 'running' ? (
                              <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
                            ) : (
                              <span className="mt-1 h-3 w-3 shrink-0 rounded-full border-2 border-[var(--border)]" />
                            )}
                            <div>
                              <p className="font-bold text-[var(--text)]">{step.titulo}</p>
                              <p className="text-[11px] text-[var(--text-muted)]">
                                {r.detail || step.descripcion}
                              </p>
                            </div>
                          </div>
                          {(r.durationMs !== undefined || r.tokens !== undefined) && (
                            <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                              {r.durationMs}ms{r.tokens ? ` · ${r.tokens} tok` : ''}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Veredicto final */}
                {allDone && (
                  <div
                    className={`rounded-xl border p-3.5 text-xs ${
                      passedCount === TEST_SUITE.length
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                        : passedCount >= 3
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                          : 'border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-200'
                    }`}
                  >
                    <p className="font-display text-sm font-extrabold">
                      {passedCount === TEST_SUITE.length
                        ? 'APROBADO (5/5) — Modelo 100% compatible con SIGA 820'
                        : passedCount >= 3
                          ? `APROBADO PARCIAL (${passedCount}/${TEST_SUITE.length}) — Revisá las pruebas fallidas`
                          : `REPROBADO (${passedCount}/${TEST_SUITE.length}) — No recomendado para este uso`}
                    </p>
                    <p className="mt-0.5 text-[11px]">
                      {passedCount === TEST_SUITE.length
                        ? 'Superó conectividad, reconocimiento de planillas JSON, visión de imágenes PNG, herramientas MCP y reglas del RAM.'
                        : 'Podés probar otro modelo de la lista o verificar las cuotas de tu cuenta en Google AI Studio.'}
                    </p>
                  </div>
                )}

                {/* Acciones del modal */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
                  <button
                    type="button"
                    disabled={testRunning}
                    onClick={() => void runDiagnosticSuite(testModalModel)}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-bold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-45"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Reintentar
                  </button>
                  {allDone && passedCount >= 3 && testModalModel !== activeModel && (
                    <button
                      type="button"
                      disabled={savingModel === testModalModel}
                      onClick={async () => {
                        await handleSelectModel(testModalModel);
                        setTestModalModel(null);
                      }}
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      Activar {testModalModel}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={testRunning}
                    onClick={() => setTestModalModel(null)}
                    className="rounded-xl bg-[#0F2744] px-4 py-2 text-xs font-bold text-white disabled:opacity-45 dark:bg-[#0D9488]"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

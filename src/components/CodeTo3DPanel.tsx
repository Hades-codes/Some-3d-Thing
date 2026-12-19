import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  DEFAULT_SVG_EXTRUDE_SETTINGS,
  detectCodeLanguage,
  inspectSvgExactness,
  isExactSvgInput,
  mapLanguageToMonaco,
  type CodeTo3DProviderId,
  type ProviderStatus,
  type SvgExtrudeSettings,
  type SvgMaterialFinish,
} from '../shared/codeTo3D.ts';
import { scanGeneratedCodeSecurity } from '../shared/sandboxBuilder.ts';
import { PHASE4_SAMPLES, type CodeSampleItem } from '../lib/codeSamples.ts';
import {
  fetchCodeProviders,
  fetchLocalThreeRuntime,
  generateCodeTo3D,
} from '../lib/codeTo3DApi.ts';
import { SvgExtrudeViewer } from './SvgExtrudeViewer.tsx';
import { SandboxedSceneFrame } from './SandboxedSceneFrame.tsx';

interface CodeTo3DPanelProps {
  activeModelName: string | null;
}

const DEFAULT_FALLBACK_SCENE = `const column = new THREE.Mesh(
  new THREE.CylinderGeometry(0.45, 0.65, 1.35, 32),
  new THREE.MeshStandardMaterial({ color: '#2563EB', roughness: 0.25, metalness: 0.55 })
);
column.position.y = 0.72;
root.add(column);

const halo = new THREE.Mesh(
  new THREE.TorusGeometry(0.95, 0.06, 20, 64),
  new THREE.MeshStandardMaterial({ color: '#C9A24B', roughness: 0.22, metalness: 0.88 })
);
halo.position.y = 0.95;
halo.rotation.x = Math.PI * 0.35;
root.add(halo);

return function onFrame(t) {
  root.rotation.y = t * 0.5;
  halo.rotation.z = t * 0.4;
};`;

export function CodeTo3DPanel({ activeModelName }: CodeTo3DPanelProps) {
  const [sourceCode, setSourceCode] = useState(PHASE4_SAMPLES[0].code);
  const [mode, setMode] = useState<'scene' | 'animate'>('scene');
  const [svgSettings, setSvgSettings] = useState<SvgExtrudeSettings>({
    ...DEFAULT_SVG_EXTRUDE_SETTINGS,
  });

  // AI provider & generated sandbox code state
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [selectedProvider, setSelectedProvider] =
    useState<Exclude<CodeTo3DProviderId, 'webllm'>>('gemini');
  const [maxRetries, setMaxRetries] = useState(3);
  const [threeRuntimeJs, setThreeRuntimeJs] = useState<string | null>(null);

  const [generatedCode, setGeneratedCode] = useState(DEFAULT_FALLBACK_SCENE);
  const [runId, setRunId] = useState(() => `run_${Date.now()}`);
  const [scrollProgress, setScrollProgress] = useState(0.35);

  const [isGenerating, setIsGenerating] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [blockedApis, setBlockedApis] = useState<string[]>([]);
  const [lastMeshCount, setLastMeshCount] = useState<number | null>(null);
  const [autoRetryActive, setAutoRetryActive] = useState(false);

  const activeRequestInputRef = useRef<{
    input: string;
    mode: 'scene' | 'animate';
    provider: Exclude<CodeTo3DProviderId, 'webllm'>;
  } | null>(null);

  useEffect(() => {
    void fetchCodeProviders()
      .then((res) => {
        setProviders(res.providers);
        setMaxRetries(res.maxRetries);
        const firstConfigured = res.providers.find((p) => p.configured && p.id !== 'webllm');
        if (firstConfigured) {
          setSelectedProvider(firstConfigured.id as Exclude<CodeTo3DProviderId, 'webllm'>);
        }
      })
      .catch(() => {});

    void fetchLocalThreeRuntime()
      .then(setThreeRuntimeJs)
      .catch(() => {
        setErrorBanner('Could not initialize the local Three.js sandbox runtime.');
      });
  }, []);

  const detectedLang = useMemo(() => detectCodeLanguage(sourceCode), [sourceCode]);
  const isSvg = useMemo(() => isExactSvgInput(sourceCode), [sourceCode]);
  const svgReport = useMemo(
    () => (isSvg ? inspectSvgExactness(sourceCode) : null),
    [isSvg, sourceCode],
  );
  const monacoLang = useMemo(() => mapLanguageToMonaco(detectedLang), [detectedLang]);

  const svgSamples = useMemo(() => PHASE4_SAMPLES.filter((s) => s.group === 'svg'), []);
  const mixedSamples = useMemo(() => PHASE4_SAMPLES.filter((s) => s.group === 'mixed'), []);

  const runCodeInSandbox = useCallback((codeToRun: string) => {
    setErrorBanner(null);
    setBlockedApis([]);
    setLastMeshCount(null);
    setGeneratedCode(codeToRun);
    setRunId(`run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  }, []);

  const handleLoadSample = (sample: CodeSampleItem) => {
    setErrorBanner(null);
    setStatusMessage(null);
    setBlockedApis([]);
    setAutoRetryActive(false);
    setRetryAttempt(0);
    setSourceCode(sample.code);
    if (sample.mode) {
      setMode(sample.mode);
    } else {
      setMode('scene');
    }

    // If it's already runnable JavaScript Three.js code, immediately run it in the sandbox too
    if (sample.id === 'mix_js_orrery') {
      runCodeInSandbox(sample.code);
      setStatusMessage('Running JavaScript Three.js sample directly inside isolated sandbox.');
    }
  };

  const handleGenerateAi = useCallback(async () => {
    if (!sourceCode.trim()) return;
    setErrorBanner(null);
    setBlockedApis([]);
    setRetryAttempt(0);
    setAutoRetryActive(true);
    setIsGenerating(true);
    setStatusMessage(`Sending passive code data to ${selectedProvider}...`);

    const reqSnapshot = {
      input: sourceCode,
      mode,
      provider: selectedProvider,
    };
    activeRequestInputRef.current = reqSnapshot;

    try {
      const result = await generateCodeTo3D({
        input: reqSnapshot.input,
        mode: reqSnapshot.mode,
        provider: reqSnapshot.provider,
        attempt: 0,
      });
      setStatusMessage(result.summary + (result.truncated ? ' (truncated to size limit)' : ''));
      runCodeInSandbox(result.code);
    } catch (err) {
      setAutoRetryActive(false);
      setStatusMessage(null);
      setErrorBanner(err instanceof Error ? err.message : 'Code-to-3D generation failed.');
    } finally {
      setIsGenerating(false);
    }
  }, [mode, runCodeInSandbox, selectedProvider, sourceCode]);

  const handleSandboxReady = useCallback(
    (meta: { meshCount?: number }) => {
      setAutoRetryActive(false);
      setLastMeshCount(meta.meshCount ?? 0);
      setErrorBanner(null);
    },
    [],
  );

  const handleSandboxBlockedApi = useCallback((api: string) => {
    setBlockedApis((prev) => (prev.includes(api) ? prev : [...prev, api]));
  }, []);

  const handleSandboxError = useCallback(
    async ({ message }: { message: string; phase: string }) => {
      const ctx = activeRequestInputRef.current;
      if (!autoRetryActive || !ctx) {
        setErrorBanner(`Sandbox runtime error: ${message}. Edit the generated code below and click Re-run in Sandbox.`);
        return;
      }

      if (retryAttempt >= maxRetries) {
        setAutoRetryActive(false);
        setStatusMessage(null);
        setErrorBanner(
          `Automatic retry failed after ${maxRetries} attempts. Last error: ${message}. You can now edit the code by hand below and re-run it.`,
        );
        return;
      }

      const nextAttempt = retryAttempt + 1;
      setRetryAttempt(nextAttempt);
      setIsGenerating(true);
      setStatusMessage(`Runtime error detected. Auto-retrying (${nextAttempt}/${maxRetries})...`);

      try {
        const retried = await generateCodeTo3D({
          input: ctx.input,
          mode: ctx.mode,
          provider: ctx.provider,
          previousCode: generatedCode,
          runtimeError: message,
          attempt: nextAttempt,
        });
        setStatusMessage(`Auto-retry #${nextAttempt} generated via ${retried.modelUsed}`);
        runCodeInSandbox(retried.code);
      } catch (err) {
        setAutoRetryActive(false);
        setStatusMessage(null);
        setErrorBanner(
          err instanceof Error ? err.message : 'Automatic retry failed. Edit code manually below.',
        );
      } finally {
        setIsGenerating(false);
      }
    },
    [autoRetryActive, generatedCode, maxRetries, retryAttempt, runCodeInSandbox],
  );

  const handleManualRun = () => {
    setAutoRetryActive(false);
    const scan = scanGeneratedCodeSecurity(generatedCode);
    if (!scan.safe) {
      setErrorBanner(
        `Blocked unsafe code pattern(s): ${scan.violations.map((v) => v.label).join(', ')}. Remove them before running in the sandbox.`,
      );
      return;
    }
    setStatusMessage('Running hand-edited code inside isolated sandbox.');
    runCodeInSandbox(generatedCode);
  };

  const selectedProviderStatus = providers.find((p) => p.id === selectedProvider) ?? null;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[480px_1fr]">
      {/* Left Column: Monaco Code Input + Sample Library + Path Controls */}
      <div className="flex min-w-0 flex-col gap-5 rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-[#111318]">
              Code to 3D
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-[#667085]">
              Paste exact SVG/path markup for deterministic extrusion, or any code/prompt for sandboxed Three.js generation.
            </p>
          </div>
          <span className="font-mono text-[11px] font-medium text-[#475467] tabular-nums">
            lang: {detectedLang} · {isSvg ? 'Exact SVG' : 'AI Sandbox'}
          </span>
        </div>

        {/* Mode Switch */}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F2F4F7] p-1">
          <button
            type="button"
            onClick={() => setMode('scene')}
            className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
              mode === 'scene' ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085] hover:text-[#111318]'
            }`}
          >
            Build 3D Scene
          </button>
          <button
            type="button"
            onClick={() => setMode('animate')}
            className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
              mode === 'animate' ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085] hover:text-[#111318]'
            }`}
          >
            Animate Existing Model
          </button>
        </div>

        {mode === 'animate' && (
          <p className="rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] px-3 py-2 text-[11px] text-[#475467]">
            Target model: <span className="font-medium text-[#111318]">{activeModelName || 'Stand-in sculpture (upload a model in Image-to-3D anytime)'}</span>. Describe motion such as &ldquo;float and rotate on scroll&rdquo; to inspect generated Three.js animation code.
          </p>
        )}

        {/* Monaco Code Editor */}
        <div className="overflow-hidden rounded-lg border border-[#DCE1E8]">
          <div className="flex items-center justify-between border-b border-[#ECEEF2] bg-[#F8F9FB] px-3 py-1.5 font-mono text-[10.5px] text-[#667085]">
            <span>Input Editor (Monaco · auto-detect)</span>
            <span>{sourceCode.length.toLocaleString()} chars</span>
          </div>
          <div className="h-[210px] w-full bg-[#FFFFFF]">
            <Editor
              height="210px"
              language={monacoLang}
              value={sourceCode}
              onChange={(val) => setSourceCode(val ?? '')}
              theme="vs"
              options={{
                minimap: { enabled: false },
                fontSize: 12,
                lineNumbersMinChars: 3,
                scrollBeyondLastLine: false,
                wordWrap: 'on',
                automaticLayout: true,
                padding: { top: 8, bottom: 8 },
              }}
            />
          </div>
        </div>

        {/* Exact SVG Controls OR AI Provider Controls */}
        {isSvg && mode === 'scene' ? (
          <div className="flex flex-col gap-3 rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#111318]">
                Deterministic SVG Extrude (No AI)
              </span>
              {svgReport && (
                <span className="font-mono text-[10.5px] text-[#667085] tabular-nums">
                  {svgReport.pathCount} paths · {svgReport.commandCount} cmds
                </span>
              )}
            </div>

            {svgReport?.warnings.map((w) => (
              <div key={w} className="flex items-start gap-1.5 text-[11px] text-[#92400E]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                <span>{w}</span>
              </div>
            ))}

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[11px] text-[#475467]">
                <span className="flex justify-between">
                  <span>Depth</span>
                  <span className="font-mono text-[#111318] tabular-nums">{svgSettings.depth.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={0.05}
                  max={1.4}
                  step={0.05}
                  value={svgSettings.depth}
                  onChange={(e) => setSvgSettings({ ...svgSettings, depth: Number(e.target.value) })}
                  className="accent-[#111318]"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[#475467]">
                <span className="flex justify-between">
                  <span>Bevel Size</span>
                  <span className="font-mono text-[#111318] tabular-nums">{svgSettings.bevelSize.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={0.18}
                  step={0.01}
                  value={svgSettings.bevelSize}
                  onChange={(e) => setSvgSettings({ ...svgSettings, bevelSize: Number(e.target.value) })}
                  className="accent-[#111318]"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-1 text-[11px] text-[#475467]">
                <span>Finish</span>
                <select
                  value={svgSettings.finish}
                  onChange={(e) =>
                    setSvgSettings({ ...svgSettings, finish: e.target.value as SvgMaterialFinish })
                  }
                  className="rounded-md border border-[#DCE1E8] bg-white px-2 py-1 text-xs text-[#111318]"
                >
                  <option value="matte">Matte</option>
                  <option value="glossy">Glossy</option>
                  <option value="metal">Metal</option>
                  <option value="glass">Glass</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[#475467]">
                <span>Color</span>
                <input
                  type="color"
                  value={svgSettings.colorHex}
                  onChange={(e) => setSvgSettings({ ...svgSettings, colorHex: e.target.value })}
                  className="h-[30px] w-full cursor-pointer rounded-md border border-[#DCE1E8] bg-white p-0.5"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-[#475467]">
                <span>Motion</span>
                <select
                  value={svgSettings.animation}
                  onChange={(e) =>
                    setSvgSettings({
                      ...svgSettings,
                      animation: e.target.value as SvgExtrudeSettings['animation'],
                    })
                  }
                  className="rounded-md border border-[#DCE1E8] bg-white px-2 py-1 text-xs text-[#111318]"
                >
                  <option value="none">None</option>
                  <option value="rotate">Rotate</option>
                  <option value="float">Float</option>
                  <option value="mouse_reactive">Mouse</option>
                  <option value="scroll_driven">Scroll</option>
                </select>
              </label>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-[#475467]">
              <input
                type="checkbox"
                checked={svgSettings.bevelEnabled}
                onChange={(e) =>
                  setSvgSettings({ ...svgSettings, bevelEnabled: e.target.checked })
                }
                className="accent-[#111318]"
              />
              Enable smooth bevel edges
            </label>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
                <span>LLM Adapter Provider</span>
                <select
                  value={selectedProvider}
                  onChange={(e) =>
                    setSelectedProvider(e.target.value as Exclude<CodeTo3DProviderId, 'webllm'>)
                  }
                  className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2.5 py-2 text-xs font-medium text-[#111318]"
                >
                  {(providers.length > 0
                    ? providers
                    : [{ id: 'gemini', label: 'Gemini (Free Tier)', configured: true, kind: 'cloud_free', model: 'gemini-helium', note: '' }]
                  ).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} {p.configured ? '(ready)' : '(not configured)'}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                disabled={isGenerating || !sourceCode.trim()}
                onClick={() => void handleGenerateAi()}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  !isGenerating && sourceCode.trim()
                    ? 'bg-[#111318] text-white hover:bg-[#232732]'
                    : 'bg-[#E4E7EC] text-[#98A2B3] cursor-not-allowed'
                }`}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    {mode === 'animate' ? 'Generate Animation' : 'Generate 3D Scene'}
                  </>
                )}
              </button>
            </div>

            {selectedProviderStatus && !selectedProviderStatus.configured && (
              <p className="text-[11px] text-[#92400E]">
                {selectedProviderStatus.note} Switch to Gemini or add the provider env variable in Settings → Secrets.
              </p>
            )}
          </div>
        )}

        {/* 10 Built-in Samples (5 SVG + 5 Mixed-Language) */}
        <div className="border-t border-[#ECEEF2] pt-4">
          <span className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-[#667085]">
            5 Exact SVG / Path Samples
          </span>
          <div className="flex flex-wrap gap-1.5">
            {svgSamples.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => handleLoadSample(s)}
                className="rounded-md border border-[#E4E7EC] bg-[#F8F9FB] px-2.5 py-1 text-[11px] font-medium text-[#344054] transition-colors hover:border-[#98A2B3] hover:text-[#111318]"
              >
                {s.title}
              </button>
            ))}
          </div>

          <span className="mb-2 mt-3.5 block text-[11px] font-semibold uppercase tracking-wide text-[#667085]">
            5 Mixed-Language &amp; Animation Samples
          </span>
          <div className="flex flex-wrap gap-1.5">
            {mixedSamples.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => handleLoadSample(s)}
                className="rounded-md border border-[#E4E7EC] bg-[#F8F9FB] px-2.5 py-1 text-[11px] font-medium text-[#344054] transition-colors hover:border-[#98A2B3] hover:text-[#111318]"
              >
                {s.title} · <span className="font-mono text-[#667085]">{s.languageLabel}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right Column: Live 3D Stage (Exact SVG Extruder OR Sandboxed Iframe) + Hand-Editable Output */}
      <div className="flex min-w-0 flex-col gap-5">
        {isSvg && mode === 'scene' ? (
          <SvgExtrudeViewer svgCode={sourceCode} settings={svgSettings} />
        ) : (
          <SandboxedSceneFrame
            threeRuntimeJs={threeRuntimeJs}
            code={generatedCode}
            runId={runId}
            existingModelMode={mode === 'animate'}
            scrollProgress={scrollProgress}
            onReady={handleSandboxReady}
            onError={(err) => void handleSandboxError(err)}
            onBlockedApi={handleSandboxBlockedApi}
          />
        )}

        {/* Status / Error / Security notices */}
        {statusMessage && !errorBanner && (
          <div className="flex items-center gap-2 rounded-lg border border-[#E4E7EC] bg-[#FFFFFF] px-3.5 py-2.5 text-xs text-[#344054]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
            <span className="min-w-0 flex-1 truncate">{statusMessage}</span>
            {lastMeshCount !== null && !isSvg && (
              <span className="font-mono text-[11px] text-[#667085] tabular-nums">
                {lastMeshCount} meshes
              </span>
            )}
          </div>
        )}

        {errorBanner && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-xs text-[#991B1B]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
            <p className="leading-relaxed">{errorBanner}</p>
          </div>
        )}

        {blockedApis.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              Sandbox blocked disallowed API call(s): <strong>{blockedApis.join(', ')}</strong>.
            </span>
          </div>
        )}

        {/* Scroll Progress Scrubber (helpful for scroll-driven animations) */}
        {!(isSvg && mode === 'scene') && (
          <div className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111318]">
                  Generated Sandbox Code (Editable)
                </h2>
                <p className="mt-0.5 text-[11px] text-[#667085]">
                  Runs strictly inside <span className="font-mono">sandbox=&quot;allow-scripts&quot;</span> with CSP <span className="font-mono">connect-src &apos;none&apos;</span>. Up to {maxRetries} auto-retries on runtime error.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 text-[11px] text-[#667085]">
                  <span>Scroll</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={scrollProgress}
                    onChange={(e) => setScrollProgress(Number(e.target.value))}
                    className="w-24 accent-[#2563EB]"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleManualRun}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#111318] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#232732] whitespace-nowrap"
                >
                  {autoRetryActive ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  Re-run in Sandbox
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-[#DCE1E8]">
              <Editor
                height="200px"
                language="javascript"
                value={generatedCode}
                onChange={(val) => setGeneratedCode(val ?? '')}
                theme="vs"
                options={{
                  minimap: { enabled: false },
                  fontSize: 12,
                  lineNumbersMinChars: 3,
                  scrollBeyondLastLine: false,
                  wordWrap: 'on',
                  automaticLayout: true,
                  padding: { top: 8, bottom: 8 },
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

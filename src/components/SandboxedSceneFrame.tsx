import { useEffect, useMemo, useRef } from 'react';
import {
  IFRAME_SANDBOX_ATTR,
  buildSandboxedSceneSrcDoc,
} from '../shared/sandboxBuilder.ts';

interface SandboxedSceneFrameProps {
  threeRuntimeJs: string | null;
  code: string;
  runId: string;
  existingModelMode?: boolean;
  scrollProgress?: number;
  onReady?: (meta: { meshCount?: number }) => void;
  onError?: (error: { message: string; phase: string }) => void;
  onBlockedApi?: (api: string) => void;
}

export function SandboxedSceneFrame({
  threeRuntimeJs,
  code,
  runId,
  existingModelMode = false,
  scrollProgress = 0.35,
  onReady,
  onError,
  onBlockedApi,
}: SandboxedSceneFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const payload = event.data as {
        source?: string;
        runId?: string;
        type?: string;
        message?: string;
        phase?: string;
        api?: string;
        meta?: { meshCount?: number };
      } | null;

      if (!payload || payload.source !== 'forma3d-sandbox' || payload.runId !== runId) {
        return;
      }

      if (payload.type === 'sandbox_ready') {
        onReady?.(payload.meta ?? {});
      } else if (payload.type === 'sandbox_error') {
        onError?.({
          message: payload.message || 'Unknown runtime error inside sandbox.',
          phase: payload.phase || 'runtime',
        });
      } else if (payload.type === 'sandbox_blocked' && payload.api) {
        onBlockedApi?.(payload.api);
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onBlockedApi, onError, onReady, runId]);

  useEffect(() => {
    const frameWin = iframeRef.current?.contentWindow;
    if (!frameWin) return;
    frameWin.postMessage({ type: 'forma3d_scroll', progress: scrollProgress }, '*');
  }, [scrollProgress]);

  const srcDoc = useMemo(() => {
    if (!threeRuntimeJs || !code.trim()) return '';
    return buildSandboxedSceneSrcDoc({
      threeRuntimeJs,
      userCode: code,
      backgroundHex: '#ECEEF1',
      runId,
      existingModelMode,
      scrollProgress,
    });
  }, [code, existingModelMode, runId, threeRuntimeJs]);

  if (!threeRuntimeJs) {
    return (
      <div className="flex h-[440px] w-full items-center justify-center rounded-xl border border-[#E4E7EC] bg-[#ECEEF1] text-xs text-[#667085]">
        Loading isolated Three.js sandbox runtime...
      </div>
    );
  }

  return (
    <div className="relative h-[440px] w-full overflow-hidden rounded-xl border border-[#E4E7EC] bg-[#ECEEF1]">
      <iframe
        key={runId}
        ref={iframeRef}
        title="Sandboxed Code-to-3D Viewport"
        sandbox={IFRAME_SANDBOX_ATTR}
        srcDoc={srcDoc}
        referrerPolicy="no-referrer"
        className="h-full w-full border-0"
      />
      <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-[#DCE1E8] bg-[#FFFFFF]/95 px-2.5 py-1 font-mono text-[10.5px] text-[#475467]">
        Sandboxed iframe · CSP connect-src none · no cookies/storage/parent
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Monitor, Smartphone, X } from 'lucide-react';
import {
  generateModelViewerSnippet,
  generateReactThreeFiberSnippet,
  sanitizeModelUrl,
} from '../shared/embedGenerator.ts';
import type { MaterialEdit } from '../shared/materialPrompt.ts';
import type { AnimationSettings } from '../shared/versionHistory.ts';
import { ModelViewer3D } from './ModelViewer3D.tsx';

interface EmbedModalProps {
  open: boolean;
  onClose: () => void;
  modelUrl: string | null;
  title: string;
  animation: AnimationSettings;
  materialEdit: MaterialEdit | null;
}

type EmbedTab = 'r3f' | 'model-viewer' | 'preview';

export function EmbedModal({
  open,
  onClose,
  modelUrl,
  title,
  animation,
  materialEdit,
}: EmbedModalProps) {
  const [tab, setTab] = useState<EmbedTab>('r3f');
  const [copiedKey, setCopiedKey] = useState<EmbedTab | null>(null);
  const [viewportMode, setViewportMode] = useState<'desktop' | 'mobile'>('desktop');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const effectiveUrl = modelUrl || '/models/sample.glb';
  const absolutePreviewUrl = useMemo(() => {
    if (typeof window === 'undefined') return effectiveUrl;
    if (effectiveUrl.startsWith('/')) return `${window.location.origin}${effectiveUrl}`;
    return sanitizeModelUrl(effectiveUrl);
  }, [effectiveUrl]);

  const r3fCode = useMemo(
    () =>
      generateReactThreeFiberSnippet({
        modelUrl: absolutePreviewUrl,
        title,
        animation,
        materialEdit,
      }),
    [absolutePreviewUrl, animation, materialEdit, title],
  );

  const mvCode = useMemo(
    () =>
      generateModelViewerSnippet({
        modelUrl: absolutePreviewUrl,
        title,
        animation,
        materialEdit,
      }),
    [absolutePreviewUrl, animation, materialEdit, title],
  );

  if (!open) return null;

  const activeCode = tab === 'r3f' ? r3fCode : mvCode;
  const isLocalPath = effectiveUrl.startsWith('/');

  const handleCopy = async (code: string, target: EmbedTab) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedKey(target);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedKey(target);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Embed code generator"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111318]/65 p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#DCE1E8] bg-[#FFFFFF] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEEF2] px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#111318]">
              Copy Embed Code
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-[#667085] tabular-nums">
              preset: {animation.preset} · speed {animation.speed.toFixed(1)}x · easing {animation.easing}
              {materialEdit ? ` · ${materialEdit.label}` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close embed modal"
            className="rounded-lg border border-[#DCE1E8] p-2 text-[#475467] hover:bg-[#F8F9FB] hover:text-[#111318]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs + Copy Action */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEEF2] bg-[#F8F9FB] px-5 py-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-[#ECEEF2] p-0.5">
            <button
              type="button"
              onClick={() => setTab('r3f')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'r3f' ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085] hover:text-[#111318]'
              }`}
            >
              React Three Fiber (Next.js)
            </button>
            <button
              type="button"
              onClick={() => setTab('model-viewer')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'model-viewer'
                  ? 'bg-white text-[#111318] shadow-xs'
                  : 'text-[#667085] hover:text-[#111318]'
              }`}
            >
              &lt;model-viewer&gt; HTML
            </button>
            <button
              type="button"
              onClick={() => setTab('preview')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'preview'
                  ? 'bg-white text-[#111318] shadow-xs'
                  : 'text-[#667085] hover:text-[#111318]'
              }`}
            >
              Live Preview
            </button>
          </div>

          {tab !== 'preview' ? (
            <button
              type="button"
              onClick={() => void handleCopy(activeCode, tab)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111318] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#232732] whitespace-nowrap"
            >
              {copiedKey === tab ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Snippet
                </>
              )}
            </button>
          ) : (
            <div className="flex items-center gap-1 rounded-lg bg-[#ECEEF2] p-0.5">
              <button
                type="button"
                onClick={() => setViewportMode('desktop')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  viewportMode === 'desktop' ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085]'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                Desktop
              </button>
              <button
                type="button"
                onClick={() => setViewportMode('mobile')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  viewportMode === 'mobile' ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085]'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                Mobile
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-auto p-5">
          {isLocalPath && tab !== 'preview' && (
            <p className="mb-3 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
              This snippet references your active studio GLB URL. For external sites, replace{' '}
              <span className="font-mono">MODEL_URL</span> / <span className="font-mono">src</span>{' '}
              with a publicly hosted HTTPS GLB link (or place the downloaded GLB in{' '}
              <span className="font-mono">/public/</span>).
            </p>
          )}

          {tab === 'r3f' && (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-[#667085]">
                Drop into <span className="font-mono text-[#111318]">components/Forma3DEmbed.tsx</span>{' '}
                in any Next.js App Router project. Required packages:{' '}
                <span className="font-mono text-[#111318]">three @react-three/fiber @react-three/drei</span>.
              </p>
              <pre className="max-h-[440px] overflow-auto rounded-lg border border-[#232833] bg-[#0F131A] p-4 font-mono text-[11.5px] leading-relaxed text-[#E2E8F0]">
                <code>{r3fCode}</code>
              </pre>
            </div>
          )}

          {tab === 'model-viewer' && (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-[#667085]">
                Zero-dependency HTML snippet powered by Google{' '}
                <span className="font-mono text-[#111318]">&lt;model-viewer&gt;</span>. Paste directly into any HTML page or CMS block.
              </p>
              <pre className="max-h-[340px] overflow-auto rounded-lg border border-[#232833] bg-[#0F131A] p-4 font-mono text-[11.5px] leading-relaxed text-[#E2E8F0]">
                <code>{mvCode}</code>
              </pre>
            </div>
          )}

          {tab === 'preview' && (
            <div className="flex flex-col items-center gap-3">
              <div
                className={`overflow-hidden rounded-xl border border-[#DCE1E8] bg-[#F8F9FB] transition-all duration-200 ${
                  viewportMode === 'mobile' ? 'w-full max-w-[390px]' : 'w-full'
                }`}
              >
                <div className="flex items-center justify-between gap-3 border-b border-[#E4E7EC] bg-[#FFFFFF] px-3.5 py-2 font-mono text-[11px] text-[#667085]">
                  <span className="truncate">sandbox://embed/{title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'model'}</span>
                  <span className="shrink-0">
                    {viewportMode === 'mobile' ? '390px' : '100%'} · {animation.preset}
                  </span>
                </div>
                <div className="p-2">
                  <ModelViewer3D
                    modelUrl={modelUrl}
                    downloadUrl={modelUrl}
                    fileName={`${title} (Embed Preview)`}
                    modelUsed={`Embed · ${animation.preset}`}
                    stats={null}
                    storageMode="local"
                    isProcessing={false}
                    progress={0}
                    stageLabel=""
                    materialEdit={materialEdit}
                    animation={animation}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

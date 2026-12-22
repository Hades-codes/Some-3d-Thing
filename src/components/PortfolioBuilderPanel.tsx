import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  Check,
  Code2,
  Download,
  ExternalLink,
  Globe,
  History,
  ImagePlus,
  Layers,
  LayoutTemplate,
  Loader2,
  MessageSquare,
  Redo2,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  EXAMPLE_PORTFOLIO_PROMPTS,
  PORTFOLIO_TEMPLATES,
  STOCK_ATTRIBUTION_CATALOG,
} from '../data/portfolioTemplates.ts';
import { FONT_PAIRINGS } from '../shared/fontLab.ts';
import { EFFECTS_LIBRARY } from '../shared/effectsSearch.ts';
import { auditPortfolioDocument } from '../shared/portfolioAudit.ts';
import {
  generateEditableReactCode,
  generateNextProjectFiles,
  generateOgImageSvg,
} from '../shared/portfolioCodegen.ts';
import {
  applyPortfolioPatch,
  createPortfolioHistory,
  normalizePortfolioDocument,
  parseDeterministicChatEdit,
  pushPortfolioHistory,
  redoPortfolioHistory,
  undoPortfolioHistory,
  type PortfolioDocument,
  type PortfolioHistoryState,
  type PortfolioMode,
  type PortfolioSectionType,
} from '../shared/portfolioSchema.ts';
import {
  PortfolioCanvasPreview,
  type PreviewViewport,
} from './PortfolioCanvasPreview.tsx';

interface PortfolioBuilderPanelProps {
  initialDoc?: PortfolioDocument | null;
  activeStudioModelUrl?: string | null;
  activeStudioModelName?: string | null;
}

const CHAT_SUGGESTIONS = [
  'make the heading bigger',
  'darker theme',
  'add a floating model behind my name',
  'center the hero heading',
  'more spacious',
  'hide experience',
];

export function PortfolioBuilderPanel({
  initialDoc,
  activeStudioModelUrl,
  activeStudioModelName,
}: PortfolioBuilderPanelProps) {
  const [mode, setMode] = useState<PortfolioMode>('hybrid');
  const [wizardStep, setWizardStep] = useState<number>(0);
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [editMode, setEditMode] = useState<boolean>(false);
  const [simulateWeakDevice, setSimulateWeakDevice] = useState<boolean>(false);
  const [selectedSectionType, setSelectedSectionType] = useState<PortfolioSectionType | null>('hero');
  const [showHistory, setShowHistory] = useState(false);

  const [history, setHistory] = useState<PortfolioHistoryState>(() =>
    createPortfolioHistory(initialDoc ?? PORTFOLIO_TEMPLATES[0].doc, initialDoc ? 'From Creative Brief' : 'Template: Warm Artisan Ceramics'),
  );

  useEffect(() => {
    if (!initialDoc) return;
    setHistory(createPortfolioHistory(initialDoc, 'Imported Creative Brief'));
    setMode('hybrid');
  }, [initialDoc]);

  const doc = history.entries[history.index].doc;

  const commitDoc = useCallback((rawNext: PortfolioDocument, label: string) => {
    const normalized = normalizePortfolioDocument(rawNext);
    setHistory((prev) => pushPortfolioHistory(prev, normalized, label));
  }, []);

  const [promptText, setPromptText] = useState(EXAMPLE_PORTFOLIO_PROMPTS[0].prompt);
  const [provider, setProvider] = useState<'gemini' | 'groq' | 'openrouter' | 'ollama'>('gemini');
  const [isGenerating, setIsGenerating] = useState(false);

  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([
    {
      role: 'assistant',
      text: 'Ask for any tweak — for example "make the heading bigger", "darker theme", or "add a floating model behind my name".',
    },
  ]);
  const [isApplyingChat, setIsApplyingChat] = useState(false);

  const [aiImagePrompt, setAiImagePrompt] = useState('Minimal architectural still life in soft daylight');
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishProvider, setPublishProvider] = useState<'builtin_preview' | 'vercel' | 'netlify' | 'cloudflare_pages'>('builtin_preview');
  const [analyticsOptIn, setAnalyticsOptIn] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{ url: string; note: string; assetBytes: number; cdnStrategy: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const generatedFiles = useMemo(() => generateNextProjectFiles(doc), [doc]);
  const audit = useMemo(
    () => auditPortfolioDocument(doc, generatedFiles),
    [doc, generatedFiles],
  );
  const generatedCode = useMemo(
    () => doc.customCodeOverride ?? generateEditableReactCode(doc),
    [doc],
  );
  const ogPreviewUri = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(generateOgImageSvg(doc))}`,
    [doc],
  );

  const handleGenerateFromPrompt = async (overridePrompt?: string) => {
    const activePrompt = (overridePrompt ?? promptText).trim();
    if (!activePrompt) return;
    setIsGenerating(true);
    setNotice(null);
    try {
      const res = await fetch('/api/portfolio/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: activePrompt, provider }),
      });
      const data = (await res.json().catch(() => ({}))) as { doc?: PortfolioDocument; source?: string; message?: string };
      if (!res.ok || !data.doc) {
        throw new Error(data.message || 'Could not generate portfolio.');
      }
      commitDoc(data.doc, `Generated: ${data.doc.brandName}`);
      setNotice(`Portfolio generated (${data.source ?? provider}). Switch between Guided, Prompt, Code, and Hybrid anytime.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSendChatEdit = async (overrideMsg?: string) => {
    const msg = (overrideMsg ?? chatInput).trim();
    if (!msg) return;
    setChatMessages((prev) => [...prev, { role: 'user', text: msg }]);
    setChatInput('');
    setIsApplyingChat(true);

    // Fast path for deterministic local commands (works even offline)
    const quickPatch = parseDeterministicChatEdit(msg, doc);
    if (quickPatch) {
      const updated = applyPortfolioPatch(doc, quickPatch);
      commitDoc(updated, quickPatch.summary);
      setChatMessages((prev) => [...prev, { role: 'assistant', text: quickPatch.summary }]);
      setIsApplyingChat(false);
      return;
    }

    try {
      const res = await fetch('/api/portfolio/chat-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc, message: msg, provider }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        doc?: PortfolioDocument;
        patch?: { summary: string };
        message?: string;
      };
      if (!res.ok || !data.doc) {
        throw new Error(data.message || 'Could not apply edit.');
      }
      commitDoc(data.doc, data.patch?.summary ?? 'Chat edit');
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', text: data.patch?.summary ?? 'Applied requested edit.' },
      ]);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Could not apply that change.',
        },
      ]);
    } finally {
      setIsApplyingChat(false);
    }
  };

  const handleGenerateAiImage = async () => {
    if (!aiImagePrompt.trim()) return;
    setIsGeneratingImage(true);
    setNotice(null);
    try {
      const res = await fetch('/api/portfolio/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: aiImagePrompt,
          paletteBg: doc.theme.palette.surface,
          paletteAccent: doc.theme.palette.accent,
          paletteInk: doc.theme.palette.ink,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        asset?: PortfolioDocument['assets'][number];
        message?: string;
      };
      if (!res.ok || !data.asset) {
        setNotice(data.message || `Could not generate artwork (HTTP ${res.status}).`);
        return;
      }
      const asset = data.asset;
      commitDoc(
        {
          ...doc,
          assets: [asset, ...doc.assets].slice(0, 12),
          projects: doc.projects.map((p, idx) => (idx === 0 ? { ...p, assetId: asset.id } : p)),
        },
        `Added artwork: ${asset.label}`,
      );
      setNotice(`Added "${asset.label}" to your portfolio assets.`);
    } catch {
      setNotice('Network error while generating artwork. Please try again.');
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleUploadImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNotice('Please select a valid image file (PNG, JPEG, WebP, or SVG).');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      setNotice('Could not read the selected image file.');
    };
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      if (!url) return;
      const asset: PortfolioDocument['assets'][number] = {
        id: `upload_${Date.now()}`,
        label: file.name.slice(0, 40),
        url: url.slice(0, 7800),
        alt: `User uploaded portfolio image ${file.name}`,
        source: 'user_upload',
        attributionText: 'Uploaded by portfolio owner',
        license: 'Owner Rights',
      };
      if (!url.startsWith('data:image/') || url.length > 7800) {
        setNotice('Large image uploaded — resize under 6 KB inline or add a direct URL for ZIP export.');
        return;
      }
      commitDoc(
        {
          ...doc,
          assets: [asset, ...doc.assets].slice(0, 12),
          projects: doc.projects.map((p, idx) => (idx === 0 ? { ...p, assetId: asset.id } : p)),
        },
        `Uploaded asset: ${asset.label}`,
      );
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleDownloadZip = async () => {
    setIsExporting(true);
    setNotice(null);
    try {
      const res = await fetch('/api/portfolio/export-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doc }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message || 'Export failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${doc.slug}-portfolio.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded ${doc.slug}-portfolio.zip — ready for npm install && npm run build.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const handlePublish = async () => {
    setIsPublishing(true);
    setPublishResult(null);
    setNotice(null);
    try {
      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doc,
          provider: publishProvider,
          desiredSubdomain: doc.slug,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        note?: string;
        assetBytes?: number;
        cdnStrategy?: string;
        message?: string;
      };
      if (!res.ok || !data.url) {
        throw new Error(data.message || 'Could not publish portfolio.');
      }
      setPublishResult({
        url: data.url,
        note: data.note || 'Published successfully.',
        assetBytes: data.assetBytes ?? 0,
        cdnStrategy: data.cdnStrategy || '',
      });
      if (analyticsOptIn) {
        void fetch('/api/analytics/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: 'portfolio_published', optIn: true }),
        }).catch(() => {});
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Publish failed.');
    } finally {
      setIsPublishing(false);
    }
  };

  const canUndo = history.index > 0;
  const canRedo = history.index < history.entries.length - 1;

  // Keyboard undo/redo while inside Portfolio Builder
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        setHistory((prev) => undoPortfolioHistory(prev));
      } else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') {
        e.preventDefault();
        setHistory((prev) => redoPortfolioHistory(prev));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const renderChatBox = () => (
    <div className="flex flex-col gap-2.5 rounded-xl border border-[#DCE1E8] bg-white p-3.5">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#111318]">
          <MessageSquare className="h-3.5 w-3.5 text-[#2563EB]" />
          Edit by chat
        </span>
        <span className="text-[11px] text-[#667085]">Structured patches</span>
      </div>
      <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1 text-xs">
        {chatMessages.slice(-6).map((m, idx) => (
          <div
            key={idx}
            className={`rounded-md px-2.5 py-1.5 ${
              m.role === 'user' ? 'bg-[#111318] text-white' : 'bg-[#F4F5F7] text-[#344054]'
            }`}
          >
            {m.text}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {CHAT_SUGGESTIONS.slice(0, 4).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => void handleSendChatEdit(s)}
            className="rounded border border-[#DCE1E8] bg-[#F8F9FB] px-2 py-0.5 text-[11px] text-[#344054] hover:border-[#2563EB] hover:text-[#1D4ED8]"
          >
            {s}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendChatEdit();
        }}
        className="flex gap-1.5"
      >
        <input
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder='e.g. "darker theme" or "bigger heading"'
          className="min-w-0 flex-1 rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs focus:border-[#2563EB] focus:outline-none"
        />
        <button
          type="submit"
          disabled={isApplyingChat || !chatInput.trim()}
          aria-label="Apply chat edit"
          className="inline-flex items-center justify-center rounded-md bg-[#2563EB] px-2.5 py-1.5 text-white hover:bg-[#1D4ED8] disabled:opacity-50"
        >
          {isApplyingChat ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
        </button>
      </form>
    </div>
  );

  const renderTemplateGallery = () => (
    <div className="space-y-2 rounded-xl border border-[#DCE1E8] bg-white p-3.5">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111318]">
        <LayoutTemplate className="h-3.5 w-3.5 text-[#2563EB]" />
        Template Gallery
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {PORTFOLIO_TEMPLATES.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            onClick={() => {
              commitDoc({ ...structuredClone(tpl.doc), id: `pf_${Date.now()}` }, `Loaded template: ${tpl.name}`);
              setPromptText(tpl.samplePrompt);
            }}
            className={`rounded-lg border p-2.5 text-left transition-colors ${
              doc.templateId === tpl.id
                ? 'border-[#2563EB] bg-[#EFF6FF]'
                : 'border-[#DCE1E8] bg-white hover:bg-[#F8F9FB]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#111318]">{tpl.name}</span>
              <span className="text-[10px] font-medium text-[#667085]">{tpl.category}</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-[#667085]">{tpl.previewSummary}</p>
          </button>
        ))}
      </div>
    </div>
  );

  const renderGuidedWizard = () => {
    const steps = ['Template & Brand', 'Theme & Fonts', '3D & Assets', 'Sections & Copy', 'SEO & Export'];
    return (
      <div className="space-y-4 rounded-xl border border-[#DCE1E8] bg-white p-4">
        <div className="flex flex-wrap gap-1 border-b border-[#EAECF0] pb-3">
          {steps.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setWizardStep(idx)}
              className={`rounded px-2 py-1 text-[11px] font-medium ${
                wizardStep === idx ? 'bg-[#111318] text-white' : 'text-[#667085] hover:bg-[#F2F4F7]'
              }`}
            >
              {idx + 1}. {label}
            </button>
          ))}
        </div>

        {wizardStep === 0 && (
          <div className="space-y-3">
            <label className="block text-xs font-medium text-[#344054]">
              Brand / Your Name
              <input
                value={doc.brandName}
                onChange={(e) => commitDoc({ ...doc, brandName: e.target.value, seo: { ...doc.seo, authorName: e.target.value } }, 'Updated brand name')}
                className="mt-1 w-full rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block text-xs font-medium text-[#344054]">
              Role / Profession
              <input
                value={doc.seo.jobTitle}
                onChange={(e) => commitDoc({ ...doc, seo: { ...doc.seo, jobTitle: e.target.value } }, 'Updated role')}
                className="mt-1 w-full rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs"
              />
            </label>
            {renderTemplateGallery()}
          </div>
        )}

        {wizardStep === 1 && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-[#344054]">
                Background
                <input
                  type="color"
                  value={doc.theme.palette.bg}
                  onChange={(e) => commitDoc({ ...doc, theme: { ...doc.theme, palette: { ...doc.theme.palette, bg: e.target.value } } }, 'Changed background')}
                  className="mt-1 h-8 w-full cursor-pointer rounded border border-[#DCE1E8]"
                />
              </label>
              <label className="text-xs font-medium text-[#344054]">
                Accent
                <input
                  type="color"
                  value={doc.theme.palette.accent}
                  onChange={(e) => commitDoc({ ...doc, theme: { ...doc.theme, palette: { ...doc.theme.palette, accent: e.target.value } }, hero3D: { ...doc.hero3D, color: e.target.value } }, 'Changed accent')}
                  className="mt-1 h-8 w-full cursor-pointer rounded border border-[#DCE1E8]"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-[#344054]">
              Free Google Fonts pairing
              <select
                value={doc.theme.fontPairingId}
                onChange={(e) => commitDoc({ ...doc, theme: { ...doc.theme, fontPairingId: e.target.value } }, 'Changed font pairing')}
                className="mt-1 w-full rounded-md border border-[#DCE1E8] bg-white px-2.5 py-1.5 text-xs"
              >
                {FONT_PAIRINGS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.heading} / {f.body})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-[#344054]">
              Heading scale ({doc.theme.headingScale.toFixed(2)}×)
              <input
                type="range"
                min={0.8}
                max={1.55}
                step={0.05}
                value={doc.theme.headingScale}
                onChange={(e) => commitDoc({ ...doc, theme: { ...doc.theme, headingScale: Number(e.target.value) } }, 'Resized headings')}
                className="mt-1 w-full"
              />
            </label>
            <label className="block text-xs font-medium text-[#344054]">
              Motion preset
              <select
                value={doc.selectedEffectIds[0]}
                onChange={(e) => commitDoc({ ...doc, selectedEffectIds: [e.target.value, ...doc.selectedEffectIds.slice(1, 3)] }, 'Updated motion effect')}
                className="mt-1 w-full rounded-md border border-[#DCE1E8] bg-white px-2.5 py-1.5 text-xs"
              >
                {EFFECTS_LIBRARY.map((ef) => (
                  <option key={ef.id} value={ef.id}>
                    {ef.name} ({ef.engine})
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {wizardStep === 2 && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-[#344054]">
                3D Hero Shape
                <select
                  value={doc.hero3D.shape}
                  onChange={(e) => commitDoc({ ...doc, hero3D: { ...doc.hero3D, shape: e.target.value as PortfolioDocument['hero3D']['shape'] } }, 'Changed 3D shape')}
                  className="mt-1 w-full rounded-md border border-[#DCE1E8] bg-white px-2 py-1.5 text-xs"
                >
                  <option value="vase">Sculpted Vase</option>
                  <option value="torusKnot">Torus Knot</option>
                  <option value="icosahedron">Icosahedron</option>
                  <option value="monolith">Monolith</option>
                </select>
              </label>
              <label className="text-xs font-medium text-[#344054]">
                Placement
                <select
                  value={doc.hero3D.placement}
                  onChange={(e) => commitDoc({ ...doc, hero3D: { ...doc.hero3D, placement: e.target.value as PortfolioDocument['hero3D']['placement'] } }, 'Moved 3D hero')}
                  className="mt-1 w-full rounded-md border border-[#DCE1E8] bg-white px-2 py-1.5 text-xs"
                >
                  <option value="right">Beside headline</option>
                  <option value="behind_name">Behind name</option>
                  <option value="left">Left of headline</option>
                </select>
              </label>
            </div>

            {activeStudioModelUrl && (
              <button
                type="button"
                onClick={() =>
                  commitDoc(
                    {
                      ...doc,
                      hero3D: {
                        ...doc.hero3D,
                        enabled: true,
                        shape: 'custom_glb',
                        customGlbUrl: activeStudioModelUrl,
                        fallbackLabel: `3D Studio asset: ${activeStudioModelName || 'Custom model'}`,
                      },
                    },
                    'Linked active 3D Studio model',
                  )
                }
                className="w-full rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE]"
              >
                Use active 3D Studio model ({activeStudioModelName || 'GLB'})
              </button>
            )}

            <div className="space-y-2 border-t border-[#EAECF0] pt-3">
              <p className="text-xs font-semibold text-[#111318]">Stock (Attributed) & AI Imagery</p>
              <div className="flex gap-1.5">
                <input
                  value={aiImagePrompt}
                  onChange={(e) => setAiImagePrompt(e.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-[#DCE1E8] px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  disabled={isGeneratingImage}
                  onClick={() => void handleGenerateAiImage()}
                  className="inline-flex items-center gap-1 rounded-md bg-[#111318] px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                >
                  {isGeneratingImage ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImagePlus className="h-3 w-3" />}
                  Generate
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] px-2 py-1 text-[11px] font-medium text-[#344054] hover:bg-[#F8F9FB]"
                >
                  <Upload className="h-3 w-3" />
                  Upload image
                </button>
                <input ref={fileInputRef} type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
                {STOCK_ATTRIBUTION_CATALOG.slice(0, 3).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() =>
                      commitDoc(
                        {
                          ...doc,
                          assets: [s, ...doc.assets.filter((a) => a.id !== s.id)].slice(0, 12),
                          projects: doc.projects.map((p, i) => (i === 0 ? { ...p, assetId: s.id } : p)),
                        },
                        `Applied stock image: ${s.label}`,
                      )
                    }
                    className="rounded border border-[#DCE1E8] px-2 py-1 text-[11px] text-[#344054] hover:border-[#2563EB]"
                  >
                    + {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {wizardStep === 3 && (
          <div className="space-y-2.5">
            {doc.sections.map((sec) => (
              <div key={sec.id} className="flex items-center justify-between rounded-md border border-[#EAECF0] px-2.5 py-2">
                <div>
                  <p className="text-xs font-semibold capitalize text-[#111318]">{sec.type}</p>
                  <p className="max-w-[190px] truncate text-[11px] text-[#667085]">{sec.heading}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditMode(true);
                      setSelectedSectionType(sec.type);
                    }}
                    className="text-[11px] font-medium text-[#2563EB] hover:underline"
                  >
                    Edit
                  </button>
                  {sec.type !== 'hero' && (
                    <input
                      type="checkbox"
                      aria-label={`Toggle ${sec.type} section`}
                      checked={sec.visible}
                      onChange={(e) =>
                        commitDoc(
                          {
                            ...doc,
                            sections: doc.sections.map((s) =>
                              s.id === sec.id ? { ...s, visible: e.target.checked } : s,
                            ),
                          },
                          `${e.target.checked ? 'Shown' : 'Hidden'} ${sec.type}`,
                        )
                      }
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {wizardStep === 4 && (
          <div className="space-y-3">
            <label className="block text-xs font-medium text-[#344054]">
              SEO Title
              <input
                value={doc.seo.title}
                onChange={(e) => commitDoc({ ...doc, seo: { ...doc.seo, title: e.target.value } }, 'Edited SEO title')}
                className="mt-1 w-full rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block text-xs font-medium text-[#344054]">
              Meta Description
              <textarea
                rows={2}
                value={doc.seo.description}
                onChange={(e) => commitDoc({ ...doc, seo: { ...doc.seo, description: e.target.value } }, 'Edited SEO description')}
                className="mt-1 w-full rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs"
              />
            </label>
            <div className="overflow-hidden rounded-lg border border-[#DCE1E8]">
              <img src={ogPreviewUri} alt="Generated OpenGraph social share card preview" className="w-full" />
            </div>
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleDownloadZip()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
            >
              {isExporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Download Next.js / React project (.zip)
            </button>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-[#EAECF0] pt-3">
          <button
            type="button"
            disabled={wizardStep === 0}
            onClick={() => setWizardStep((s) => Math.max(0, s - 1))}
            className="text-xs font-medium text-[#475467] hover:text-[#111318] disabled:opacity-40"
          >
            Back
          </button>
          <button
            type="button"
            disabled={wizardStep === steps.length - 1}
            onClick={() => setWizardStep((s) => Math.min(steps.length - 1, s + 1))}
            className="rounded-md bg-[#111318] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
          >
            Next step
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE1E8] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Portfolio builder mode" className="flex items-center gap-1 rounded-lg bg-[#EEF1F5] p-1">
            {(
              [
                { id: 'guided', label: 'Guided', icon: Wand2 },
                { id: 'prompt', label: 'Prompt', icon: Sparkles },
                { id: 'code', label: 'Code', icon: Code2 },
                { id: 'hybrid', label: 'Hybrid', icon: Layers },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={mode === item.id}
                  onClick={() => setMode(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    mode === item.id ? 'bg-white text-[#111318] shadow-xs' : 'text-[#667085] hover:text-[#111318]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          <span className="hidden text-xs text-[#667085] sm:inline">
            Shared model · <strong className="font-medium text-[#111318]">{doc.brandName}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canUndo}
            onClick={() => setHistory((prev) => undoPortfolioHistory(prev))}
            aria-label="Undo portfolio edit"
            className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
            Undo
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={() => setHistory((prev) => redoPortfolioHistory(prev))}
            aria-label="Redo portfolio edit"
            className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB] disabled:opacity-40"
          >
            <Redo2 className="h-3.5 w-3.5" />
            Redo
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((h) => !h)}
            className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] px-2.5 py-1.5 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB]"
          >
            <History className="h-3.5 w-3.5" />
            <span className="tabular-nums">{history.entries.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setPublishOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#111318] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#232732]"
          >
            <Globe className="h-3.5 w-3.5" />
            Publish
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleDownloadZip()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
          >
            {isExporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Download project
          </button>
        </div>
      </div>

      {publishOpen && (
        <div className="space-y-3 rounded-xl border border-[#DCE1E8] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#111318]">One-Click Publish (Free Subdomain)</h3>
              <p className="text-xs text-[#667085]">
                Exports lightweight semantic HTML + CSS with immutable 3D asset caching (≤ 5 MB target, 10 MB cap).
              </p>
            </div>
            <button type="button" onClick={() => setPublishOpen(false)} className="text-xs text-[#667085] hover:text-[#111318]">
              Close
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={publishProvider}
              onChange={(e) => setPublishProvider(e.target.value as typeof publishProvider)}
              className="rounded-md border border-[#DCE1E8] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="builtin_preview">Built-in fast mobile host</option>
              <option value="vercel">Vercel (free subdomain)</option>
              <option value="netlify">Netlify (free subdomain)</option>
              <option value="cloudflare_pages">Cloudflare Pages (free subdomain)</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-[#475467]">
              <input
                type="checkbox"
                checked={analyticsOptIn}
                onChange={(e) => setAnalyticsOptIn(e.target.checked)}
              />
              Privacy-friendly cookieless analytics
            </label>
            <button
              type="button"
              disabled={isPublishing}
              onClick={() => void handlePublish()}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[#16A34A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#15803D] disabled:opacity-60"
            >
              {isPublishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
              Publish now
            </button>
          </div>
          {publishResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#86EFAC] bg-[#F0FDF4] px-3 py-2 text-xs text-[#166534]">
              <div>
                <p className="font-semibold">
                  Live ({(publishResult.assetBytes / 1024).toFixed(1)} KB mobile HTML)
                </p>
                <p className="text-[11px]">{publishResult.note}</p>
              </div>
              <a
                href={publishResult.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded bg-[#15803D] px-3 py-1 font-semibold text-white hover:bg-[#166534]"
              >
                Open site <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs text-[#1E3A8A]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-medium hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {showHistory && (
        <div className="rounded-xl border border-[#DCE1E8] bg-white p-3.5">
          <p className="mb-2 text-xs font-semibold text-[#111318]">Version History</p>
          <div className="flex flex-wrap gap-1.5">
            {history.entries.map((entry, idx) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setHistory((prev) => ({ ...prev, index: idx }))}
                className={`rounded-md border px-2.5 py-1 text-[11px] ${
                  idx === history.index
                    ? 'border-[#2563EB] bg-[#EFF6FF] font-semibold text-[#1D4ED8]'
                    : 'border-[#DCE1E8] text-[#475467] hover:bg-[#F8F9FB]'
                }`}
              >
                v{idx + 1}: {entry.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid items-start gap-5 xl:grid-cols-[380px_1fr]">
        {/* Left pane adapts to active mode without losing data */}
        <div className="space-y-4">
          {mode === 'guided' && renderGuidedWizard()}

          {mode === 'prompt' && (
            <>
              <div className="space-y-3 rounded-xl border border-[#DCE1E8] bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#111318]">Generate from prompt</span>
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as typeof provider)}
                    className="rounded border border-[#DCE1E8] bg-white px-1.5 py-0.5 text-[11px]"
                  >
                    <option value="gemini">Gemini</option>
                    <option value="groq">Groq</option>
                    <option value="openrouter">OpenRouter</option>
                    <option value="ollama">Ollama</option>
                  </select>
                </div>
                <textarea
                  rows={3}
                  value={promptText}
                  onChange={(e) => setPromptText(e.target.value)}
                  placeholder="Describe your portfolio, audience, mood, and featured projects..."
                  className="w-full rounded-md border border-[#DCE1E8] px-2.5 py-2 text-xs leading-relaxed focus:border-[#2563EB] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1">
                  {EXAMPLE_PORTFOLIO_PROMPTS.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => {
                        setPromptText(ex.prompt);
                        void handleGenerateFromPrompt(ex.prompt);
                      }}
                      className="rounded border border-[#DCE1E8] bg-[#F8F9FB] px-2 py-0.5 text-[10px] text-[#344054] hover:border-[#2563EB]"
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => void handleGenerateFromPrompt()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#111318] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1F2430] disabled:opacity-60"
                >
                  {isGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  Generate portfolio
                </button>
              </div>
              {renderChatBox()}
              {renderTemplateGallery()}
            </>
          )}

          {mode === 'code' && (
            <div className="overflow-hidden rounded-xl border border-[#DCE1E8] bg-white">
              <div className="flex items-center justify-between border-b border-[#EAECF0] px-3 py-2">
                <span className="text-xs font-semibold text-[#111318]">
                  PortfolioHeroPreview.tsx
                </span>
                <button
                  type="button"
                  onClick={() => commitDoc({ ...doc, customCodeOverride: undefined }, 'Reset code to model')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475467] hover:text-[#111318]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Sync from model
                </button>
              </div>
              <Editor
                height="480px"
                language="typescript"
                theme="vs-light"
                value={generatedCode}
                onChange={(val) => {
                  if (typeof val !== 'string') return;
                  setHistory((prev) => {
                    const updatedDoc = { ...prev.entries[prev.index].doc, customCodeOverride: val };
                    const entries = prev.entries.map((entry, idx) =>
                      idx === prev.index ? { ...entry, doc: updatedDoc } : entry,
                    );
                    return { ...prev, entries };
                  });
                }}
                options={{
                  minimap: { enabled: false },
                  fontSize: 12,
                  wordWrap: 'on',
                  scrollBeyondLastLine: false,
                }}
              />
            </div>
          )}

          {mode === 'hybrid' && (
            <>
              {renderChatBox()}
              {renderGuidedWizard()}
            </>
          )}

          {/* Automated Lighthouse-equivalent Scorecard */}
          <div className="space-y-3 rounded-xl border border-[#DCE1E8] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#111318]">
                <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                Quality & Lighthouse Checks
              </span>
              <span className="text-[11px] font-medium text-[#15803D]">
                {audit.overallPassed ? 'All passing' : 'Needs review'}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { label: 'Perf', score: audit.performanceScore },
                { label: 'A11y', score: audit.accessibilityScore },
                { label: 'SEO', score: audit.seoScore },
                { label: 'Safe', score: audit.securityPassed ? 100 : 0 },
              ].map((m) => (
                <div key={m.label} className="rounded-lg border border-[#EAECF0] bg-[#F8F9FB] py-2">
                  <div
                    className={`text-sm font-bold tabular-nums ${
                      m.score >= 90 ? 'text-[#15803D]' : 'text-[#B45309]'
                    }`}
                  >
                    {m.score}
                  </div>
                  <div className="text-[10px] font-medium text-[#667085]">{m.label}</div>
                </div>
              ))}
            </div>
            <ul className="max-h-40 space-y-1.5 overflow-y-auto text-[11px]">
              {audit.checks.map((c) => (
                <li key={c.id} className="flex items-start gap-1.5">
                  <Check
                    className={`mt-0.5 h-3 w-3 shrink-0 ${
                      c.passed ? 'text-[#16A34A]' : 'text-[#DC2626]'
                    }`}
                  />
                  <span className={c.passed ? 'text-[#344054]' : 'font-medium text-[#B91C1C]'}>
                    {c.label}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Right live responsive preview + direct on-canvas editor */}
        <PortfolioCanvasPreview
          doc={doc}
          viewport={viewport}
          onViewportChange={setViewport}
          editMode={editMode}
          onEditModeChange={setEditMode}
          simulateWeakDevice={simulateWeakDevice}
          onSimulateWeakDeviceChange={setSimulateWeakDevice}
          selectedSectionType={selectedSectionType}
          onSelectSection={setSelectedSectionType}
          onUpdateDoc={commitDoc}
        />
      </div>
    </div>
  );
}

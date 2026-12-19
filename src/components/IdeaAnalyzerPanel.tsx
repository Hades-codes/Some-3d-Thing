import { useState } from 'react';
import {
  AlertCircle,
  Check,
  HelpCircle,
  Loader2,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { VerifiedCreativeBrief } from '../shared/creativeBriefSchema.ts';
import { EFFECTS_LIBRARY } from '../shared/effectsSearch.ts';
import { FONT_PAIRINGS } from '../shared/fontLab.ts';

interface IdeaAnalyzerPanelProps {
  onOpenEffects: (ids: string[]) => void;
  onOpenFontLab: (pairingId: string) => void;
  onBuildPortfolio?: (brief: VerifiedCreativeBrief) => void;
}

type BriefPart = 'themes' | 'fonts' | 'effects' | 'sections' | 'assets';

const VAGUE_IDEAS = [
  'A portfolio for my ceramics shop',
  'A sleek website for an indie audio synth',
  'Something calm for a mountain cabin rental',
  'A launch page for a tiny watch brand',
  'A creative agency site with cool 3D motion',
];

export function IdeaAnalyzerPanel({
  onOpenEffects,
  onOpenFontLab,
  onBuildPortfolio,
}: IdeaAnalyzerPanelProps) {
  const [idea, setIdea] = useState(VAGUE_IDEAS[0]);
  const [linksInput, setLinksInput] = useState('');
  const [codeSnippet, setCodeSnippet] = useState('');
  const [provider, setProvider] = useState<'gemini' | 'groq' | 'openrouter' | 'ollama'>('gemini');

  const [brief, setBrief] = useState<VerifiedCreativeBrief | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [showWhy, setShowWhy] = useState(true);
  const [acceptedParts, setAcceptedParts] = useState<Record<BriefPart, boolean>>({
    themes: false,
    fonts: false,
    effects: false,
    sections: false,
    assets: false,
  });
  const [tweakingPart, setTweakingPart] = useState<BriefPart | null>(null);
  const [tweakHint, setTweakHint] = useState('');
  const [selectedThemeIdx, setSelectedThemeIdx] = useState(0);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [busyPart, setBusyPart] = useState<BriefPart | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runAnalysis = async (opts?: { surpriseMe?: boolean; overrideIdea?: string; withAnswers?: Record<string, string> }) => {
    const activeIdea = (opts?.overrideIdea ?? idea).trim();
    if (!activeIdea) return;
    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const links = linksInput
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const res = await fetch('/api/idea-analyzer/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idea: activeIdea,
          links,
          codeSnippet: codeSnippet.trim() || undefined,
          answers: opts?.withAnswers ?? (Object.keys(answers).length > 0 ? answers : undefined),
          surpriseMe: Boolean(opts?.surpriseMe),
          provider,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        brief?: VerifiedCreativeBrief;
        message?: string;
      };
      if (!res.ok || !body.brief) {
        throw new Error(body.message || 'Could not analyze idea.');
      }
      setBrief(body.brief);
      setSelectedThemeIdx(0);
      setAcceptedParts({ themes: false, fonts: false, effects: false, sections: false, assets: false });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate creative brief.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSurpriseMe = () => {
    const pick = VAGUE_IDEAS[Math.floor(Math.random() * VAGUE_IDEAS.length)];
    setIdea(pick);
    setAnswers({});
    void runAnalysis({ surpriseMe: true, overrideIdea: pick });
  };

  const handleRegeneratePart = async (part: BriefPart, hint?: string) => {
    if (!brief) return;
    setBusyPart(part);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/idea-analyzer/regenerate-part', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          part,
          idea,
          mood: brief.extracted.mood,
          tweakHint: hint?.trim() || undefined,
          provider,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: Partial<VerifiedCreativeBrief>;
        message?: string;
      };
      if (!res.ok || !body.data) {
        throw new Error(body.message || 'Could not regenerate section.');
      }
      setBrief((prev) => (prev ? { ...prev, ...body.data } : prev));
      setAcceptedParts((prev) => ({ ...prev, [part]: false }));
      setTweakingPart(null);
      setTweakHint('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Regenerate failed.');
    } finally {
      setBusyPart(null);
    }
  };

  const activeFont = brief
    ? FONT_PAIRINGS.find((f) => f.id === brief.fontPairingId) ?? FONT_PAIRINGS[0]
    : null;
  const matchedEffects = brief
    ? brief.matchedEffectIds
        .map((id) => EFFECTS_LIBRARY.find((e) => e.id === id))
        .filter((e): e is NonNullable<typeof e> => Boolean(e))
    : [];

  const renderPartControls = (part: BriefPart) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => setAcceptedParts((p) => ({ ...p, [part]: !p[part] }))}
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
          acceptedParts[part]
            ? 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D]'
            : 'border-[#DCE1E8] bg-white text-[#344054] hover:bg-[#F8F9FB]'
        }`}
      >
        <Check className="h-3 w-3" />
        {acceptedParts[part] ? 'Accepted' : 'Accept'}
      </button>
      <button
        type="button"
        onClick={() => setTweakingPart((cur) => (cur === part ? null : part))}
        className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] bg-white px-2 py-1 text-[11px] font-medium text-[#344054] hover:bg-[#F8F9FB]"
      >
        <SlidersHorizontal className="h-3 w-3" />
        Tweak
      </button>
      <button
        type="button"
        disabled={busyPart === part}
        onClick={() => void handleRegeneratePart(part)}
        className="inline-flex items-center gap-1 rounded-md border border-[#DCE1E8] bg-white px-2 py-1 text-[11px] font-medium text-[#344054] hover:bg-[#F8F9FB]"
      >
        <RefreshCw className={`h-3 w-3 ${busyPart === part ? 'animate-spin' : ''}`} />
        Regenerate
      </button>
    </div>
  );

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[400px_1fr]">
      {/* Left: Idea Intake Form */}
      <div className="flex flex-col gap-4 rounded-xl border border-[#E4E7EC] bg-white p-5">
        <div>
          <h1 className="font-display text-xl font-semibold tracking-tight text-[#111318]">
            Idea Analyzer
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-[#667085]">
            Describe a site or 3D concept in plain words. We extract purpose, mood, and gaps, ask up to 3 quick questions if vague, and produce an accessible Creative Brief.
          </p>
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
          <span>Your idea</span>
          <textarea
            rows={4}
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            placeholder="e.g. A calm minimalist portfolio for my handmade ceramics shop..."
            className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] p-3 text-xs text-[#111318] placeholder:text-[#98A2B3] focus:border-[#2563EB] focus:bg-white focus:outline-none"
          />
        </label>

        <div className="flex flex-wrap gap-1.5">
          {VAGUE_IDEAS.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setIdea(v)}
              className="rounded-md border border-[#E4E7EC] bg-[#F8F9FB] px-2 py-1 text-[10.5px] text-[#344054] hover:border-[#98A2B3]"
            >
              {v}
            </button>
          ))}
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
          <span>Optional reference links (one per line)</span>
          <textarea
            rows={2}
            value={linksInput}
            onChange={(e) => setLinksInput(e.target.value)}
            placeholder="https://example.com"
            className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 text-xs text-[#111318]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
          <span>Optional code / SVG snippet</span>
          <textarea
            rows={2}
            value={codeSnippet}
            onChange={(e) => setCodeSnippet(e.target.value)}
            placeholder="Paste existing CSS, SVG, or HTML to infer what assets already exist..."
            className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 font-mono text-[11px] text-[#111318]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-[#475467]">
          <span>LLM Provider Adapter</span>
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as typeof provider)}
            className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2.5 py-2 text-xs text-[#111318]"
          >
            <option value="gemini">Gemini (gemini-helium)</option>
            <option value="groq">Groq (if configured)</option>
            <option value="openrouter">OpenRouter Free (if configured)</option>
            <option value="ollama">Ollama Local (if configured)</option>
          </select>
        </label>

        <div className="grid grid-cols-[1fr_auto] gap-2">
          <button
            type="button"
            disabled={isAnalyzing || !idea.trim()}
            onClick={() => void runAnalysis()}
            className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium transition-colors ${
              !isAnalyzing && idea.trim()
                ? 'bg-[#111318] text-white hover:bg-[#232732]'
                : 'bg-[#E4E7EC] text-[#98A2B3] cursor-not-allowed'
            }`}
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Analyzing...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                Analyze Idea
              </>
            )}
          </button>

          <button
            type="button"
            disabled={isAnalyzing}
            onClick={handleSurpriseMe}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE1E8] bg-white px-3 py-2.5 text-xs font-medium text-[#111318] hover:bg-[#F8F9FB]"
          >
            <Shuffle className="h-3.5 w-3.5" />
            Surprise me
          </button>
        </div>

        {errorMsg && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Right: Clarifying Questions + Creative Brief */}
      <div className="flex min-w-0 flex-col gap-5">
        {!brief && !isAnalyzing && (
          <div className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border border-dashed border-[#CFD5DF] bg-white p-10 text-center">
            <Sparkles className="h-7 w-7 text-[#98A2B3]" />
            <h2 className="mt-3 font-display text-base font-semibold text-[#111318]">
              Ready to build your Creative Brief
            </h2>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#667085]">
              Enter a short or vague idea on the left and click <strong>Analyze Idea</strong> (or <strong>Surprise me</strong>) to generate 3 accessible themes, a Google Fonts pairing, matched motion effects, section architecture, and a 3D asset plan.
            </p>
          </div>
        )}

        {brief && (
          <>
            {/* Header + Extracted Facts + Why This Toggle */}
            <div className="flex flex-col gap-4 rounded-xl border border-[#E4E7EC] bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#111318]">
                    Creative Brief
                  </h2>
                  <p className="mt-0.5 font-mono text-[11px] text-[#667085]">
                    {brief.extracted.profession} · {brief.extracted.mood} · Audience: {brief.extracted.audience}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWhy((w) => !w)}
                  aria-pressed={showWhy}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    showWhy
                      ? 'border-[#111318] bg-[#111318] text-white'
                      : 'border-[#DCE1E8] bg-white text-[#344054] hover:bg-[#F8F9FB]'
                  }`}
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  Why this?
                </button>
              </div>

              <p className="text-xs leading-relaxed text-[#344054]">
                <strong className="text-[#111318]">Purpose:</strong> {brief.extracted.purpose}
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[#ECEEF2] bg-[#F8F9FB] p-3 text-xs">
                  <p className="font-semibold text-[#111318]">Available content</p>
                  <p className="mt-1 text-[#475467]">
                    {brief.extracted.availableContent.length > 0
                      ? brief.extracted.availableContent.join(' · ')
                      : 'Concept description only'}
                  </p>
                </div>
                <div className="rounded-lg border border-[#ECEEF2] bg-[#F8F9FB] p-3 text-xs">
                  <p className="font-semibold text-[#111318]">Missing / to create</p>
                  <p className="mt-1 text-[#475467]">
                    {brief.extracted.missingContent.length > 0
                      ? brief.extracted.missingContent.join(' · ')
                      : 'Ready for drafting'}
                  </p>
                </div>
              </div>
            </div>

            {/* Optional Clarifying Questions (at most 3) */}
            {brief.isVague && brief.clarifyingQuestions.length > 0 && (
              <div className="flex flex-col gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-5">
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#1E3A8A]">
                    Quick questions to sharpen your direction
                  </h3>
                  <p className="text-xs text-[#1E40AF]">
                    Pick answers below and re-run to refine, or keep exploring the initial brief.
                  </p>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  {brief.clarifyingQuestions.map((q) => (
                    <div key={q.id} className="rounded-lg border border-[#BFDBFE] bg-white p-3">
                      <p className="text-xs font-medium text-[#111318]">{q.question}</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {q.options.map((opt) => {
                          const picked = answers[q.id] === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                                picked
                                  ? 'border-[#111318] bg-[#111318] text-white'
                                  : 'border-[#DCE1E8] bg-[#F8F9FB] text-[#344054] hover:border-[#98A2B3]'
                              }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
                <div>
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => void runAnalysis({ withAnswers: answers })}
                    className="rounded-lg bg-[#111318] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#232732]"
                  >
                    Refine Brief with My Answers
                  </button>
                </div>
              </div>
            )}

            {/* 1. Three Theme Directions */}
            <section className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#111318]">
                  3 Theme Directions (WCAG Accessible)
                </h3>
                {renderPartControls('themes')}
              </div>

              {tweakingPart === 'themes' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRegeneratePart('themes', tweakHint);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={tweakHint}
                    onChange={(e) => setTweakHint(e.target.value)}
                    placeholder="e.g. warmer earth tones, higher contrast dark mode..."
                    className="flex-1 rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-1.5 text-xs"
                  />
                  <button type="submit" className="rounded-lg bg-[#111318] px-3 py-1.5 text-xs font-medium text-white">
                    Apply Tweak
                  </button>
                </form>
              )}

              <div className="grid gap-3 md:grid-cols-3">
                {brief.themes.map((t, idx) => {
                  const selected = idx === selectedThemeIdx;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedThemeIdx(idx)}
                      className={`flex flex-col gap-2.5 rounded-lg border p-3.5 text-left transition-colors ${
                        selected ? 'border-[#111318] bg-[#F8F9FB]' : 'border-[#E4E7EC] bg-white hover:border-[#CFD5DF]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        {[t.palette.bg, t.palette.surface, t.palette.ink, t.palette.accent].map((hex, i) => (
                          <span
                            key={i}
                            className="h-5 w-5 rounded-md border border-black/10"
                            style={{ backgroundColor: hex }}
                            title={hex}
                          />
                        ))}
                      </div>
                      <div>
                        <p className="font-display text-sm font-semibold text-[#111318]">{t.name}</p>
                        <p className="text-[11px] text-[#475467]">{t.tagline}</p>
                      </div>
                      <p className="font-mono text-[10px] text-[#667085] tabular-nums">
                        Contrast {t.contrastInkOnBg.toFixed(1)}:1 · {t.radiusToken}
                      </p>
                      <p className="text-[11px] leading-relaxed text-[#344054]">
                        <strong>3D:</strong> {t.scene3dConcept}
                      </p>
                      {showWhy && (
                        <p className="border-t border-[#ECEEF2] pt-2 text-[11px] text-[#667085]">
                          {t.why}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 2. Fonts & Effects Row */}
            <div className="grid gap-5 md:grid-cols-2">
              <section className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#111318]">
                    Font Pairing
                  </h3>
                  {renderPartControls('fonts')}
                </div>
                {tweakingPart === 'fonts' && (
                  <select
                    value={brief.fontPairingId}
                    onChange={(e) => setBrief({ ...brief, fontPairingId: e.target.value })}
                    className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2.5 py-1.5 text-xs"
                  >
                    {FONT_PAIRINGS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.heading} / {f.body})
                      </option>
                    ))}
                  </select>
                )}
                {activeFont && (
                  <div>
                    <p className="font-display text-base font-semibold text-[#111318]">
                      {activeFont.name}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#667085]">
                      {activeFont.heading} / {activeFont.body} / {activeFont.accent}
                    </p>
                    <p className="mt-2 text-xs text-[#344054]">{brief.fontPairingReason}</p>
                    {showWhy && <p className="mt-1.5 text-[11px] text-[#667085]">{brief.fontWhy}</p>}
                    <button
                      type="button"
                      onClick={() => onOpenFontLab(activeFont.id)}
                      className="mt-3 text-xs font-medium text-[#2563EB] hover:underline"
                    >
                      Open live inside Font Lab →
                    </button>
                  </div>
                )}
              </section>

              <section className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#111318]">
                    Matched Effects
                  </h3>
                  {renderPartControls('effects')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {matchedEffects.map((e) => (
                    <span
                      key={e.id}
                      className="rounded-md border border-[#E4E7EC] bg-[#F8F9FB] px-2.5 py-1 text-xs font-medium text-[#111318]"
                    >
                      {e.name}
                    </span>
                  ))}
                </div>
                {showWhy && <p className="text-[11px] leading-relaxed text-[#667085]">{brief.effectsWhy}</p>}
                <button
                  type="button"
                  onClick={() => onOpenEffects(brief.matchedEffectIds)}
                  className="self-start text-xs font-medium text-[#2563EB] hover:underline"
                >
                  Preview all in Effects Library →
                </button>
              </section>
            </div>

            {/* 3. Section Structure & Asset Plan */}
            <div className="grid gap-5 md:grid-cols-2">
              <section className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#111318]">
                    Section Structure
                  </h3>
                  {renderPartControls('sections')}
                </div>
                <div className="flex flex-col gap-2">
                  {brief.sections.map((sec, i) => (
                    <div key={sec.id} className="rounded-lg border border-[#ECEEF2] bg-[#F8F9FB] p-3 text-xs">
                      <p className="font-semibold text-[#111318]">
                        {i + 1}. {sec.name}
                      </p>
                      <p className="mt-0.5 text-[#475467]">{sec.goal}</p>
                      {showWhy && <p className="mt-1 text-[11px] text-[#667085]">{sec.why}</p>}
                    </div>
                  ))}
                </div>
              </section>

              <section className="flex flex-col gap-3 rounded-xl border border-[#E4E7EC] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#111318]">
                    Asset Plan
                  </h3>
                  {renderPartControls('assets')}
                </div>
                <div className="flex flex-col gap-2">
                  {brief.assetPlan.map((item) => (
                    <div key={item.id} className="rounded-lg border border-[#ECEEF2] bg-[#F8F9FB] p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-[#111318]">{item.asset}</p>
                        <span className="font-mono text-[10px] text-[#667085]">
                          {item.source.replace(/_/g, ' ')} · {item.priority}
                        </span>
                      </div>
                      {showWhy && <p className="mt-1 text-[11px] text-[#667085]">{item.why}</p>}
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {onBuildPortfolio && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-5 py-4">
                <div>
                  <p className="text-sm font-semibold text-[#1E3A8A]">Ready to build your portfolio?</p>
                  <p className="text-xs text-[#1E40AF]">
                    Send this theme, font pairing, effects, and structure straight into Portfolio Builder.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onBuildPortfolio(brief)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Build portfolio from brief →
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

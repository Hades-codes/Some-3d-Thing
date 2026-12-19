import { useState } from 'react';
import {
  Check,
  Code2,
  Paintbrush,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Undo2,
} from 'lucide-react';
import type { MaterialEdit } from '../shared/materialPrompt.ts';
import type {
  AnimationPreset,
  AnimationSettings,
  EasingMode,
  ModelVersion,
  VersionHistoryState,
} from '../shared/versionHistory.ts';
import { canRedo, canUndo } from '../shared/versionHistory.ts';

interface Phase3StudioControlsProps {
  hunyuanPaintEnabled: boolean;
  materialEdit: MaterialEdit | null;
  animation: AnimationSettings;
  history: VersionHistoryState | null;
  isApplyingRetexture: boolean;
  retextureNotice: string | null;
  hasModel: boolean;
  onApplyMaterialPrompt: (prompt: string, engine: 'viewer_pbr' | 'hunyuan_paint') => void;
  onResetMaterial: () => void;
  onAnimationChange: (next: AnimationSettings) => void;
  onCommitAnimationVersion: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onJumpToVersion: (versionId: string) => void;
  onComparePairChange: (leftId: string, rightId: string) => void;
  onOpenEmbed: () => void;
}

const QUICK_PROMPTS = [
  'matte red metal',
  'brushed gold',
  'frosted emerald glass',
  'satin cobalt ceramic',
];

const ANIMATION_PRESETS: Array<{ id: AnimationPreset; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'rotate', label: 'Rotate' },
  { id: 'float', label: 'Float' },
  { id: 'mouse_reactive', label: 'Mouse' },
  { id: 'scroll_driven', label: 'Scroll' },
  { id: 'exploded', label: 'Exploded' },
];

const EASING_OPTIONS: Array<{ id: EasingMode; label: string }> = [
  { id: 'linear', label: 'Linear' },
  { id: 'easeInOut', label: 'Ease in/out' },
  { id: 'spring', label: 'Spring' },
  { id: 'bounce', label: 'Bounce' },
];

function VersionVisual({
  version,
  sideLabel,
}: {
  version: ModelVersion | null;
  sideLabel: string;
}) {
  if (!version) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#ECEEF1] text-xs text-[#667085]">
        Select a version
      </div>
    );
  }

  if (version.snapshotDataUrl) {
    return (
      <img
        src={version.snapshotDataUrl}
        alt={`${sideLabel}: ${version.label}`}
        className="h-full w-full object-cover select-none pointer-events-none"
      />
    );
  }

  const swatch = version.materialEdit?.colorHex ?? '#CBD2DC';
  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center"
      style={{
        background: `linear-gradient(145deg, ${swatch}22 0%, #ECEEF1 55%, ${swatch}35 100%)`,
      }}
    >
      <div
        className="h-14 w-14 rounded-full border border-black/10 shadow-sm"
        style={{ backgroundColor: swatch }}
      />
      <p className="font-display text-xs font-semibold text-[#111318]">{version.label}</p>
      <p className="font-mono text-[11px] text-[#667085]">
        {version.materialEdit
          ? `rough ${version.materialEdit.roughness.toFixed(2)} · metal ${version.materialEdit.metalness.toFixed(2)}`
          : 'Original mesh texture'}
      </p>
    </div>
  );
}

export function Phase3StudioControls({
  hunyuanPaintEnabled,
  materialEdit,
  animation,
  history,
  isApplyingRetexture,
  retextureNotice,
  hasModel,
  onApplyMaterialPrompt,
  onResetMaterial,
  onAnimationChange,
  onCommitAnimationVersion,
  onUndo,
  onRedo,
  onJumpToVersion,
  onComparePairChange,
  onOpenEmbed,
}: Phase3StudioControlsProps) {
  const [promptInput, setPromptInput] = useState('');
  const [engine, setEngine] = useState<'viewer_pbr' | 'hunyuan_paint'>('viewer_pbr');
  const [compareSplit, setCompareSplit] = useState(50);

  const undoAvailable = history ? canUndo(history) : false;
  const redoAvailable = history ? canRedo(history) : false;
  const leftVersion =
    history?.versions.find((v) => v.id === history.compareLeftId) ?? history?.versions[0] ?? null;
  const rightVersion =
    history?.versions.find((v) => v.id === history.compareRightId) ??
    history?.versions[history.versions.length - 1] ??
    null;

  const handleSubmitPrompt = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setPromptInput(clean);
    onApplyMaterialPrompt(clean, engine);
  };

  return (
    <section
      aria-label="Material, animation, and version controls"
      className="flex flex-col gap-6 rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-5"
    >
      {/* Top Row: Recolor/Retexture + Animation Presets */}
      <div className="grid gap-6 xl:grid-cols-2">
        {/* Recolor / Retexture by Prompt */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Paintbrush className="h-4 w-4 text-[#475467]" />
              <h3 className="font-display text-sm font-semibold text-[#111318]">
                Recolor / Retexture
              </h3>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-[#F2F4F7] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setEngine('viewer_pbr')}
                className={`rounded-md px-2 py-1 font-medium transition-colors ${
                  engine === 'viewer_pbr'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                Viewer PBR
              </button>
              <button
                type="button"
                onClick={() => setEngine('hunyuan_paint')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  engine === 'hunyuan_paint'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Hunyuan3D-Paint
              </button>
            </div>
          </div>

          <p className="text-xs text-[#667085]">
            {engine === 'hunyuan_paint'
              ? hunyuanPaintEnabled
                ? 'Hunyuan3D-Paint feature flag is enabled on the server. Non-destructive retexturing preserves the original GLB.'
                : 'Hunyuan3D-Paint is feature-flagged off (HUNYUAN_PAINT_ENABLED=false). Submitting applies a non-destructive viewer PBR preview and logs the flag state.'
              : 'Non-destructive material override applied live in the viewport. Original GLB textures stay untouched on Undo.'}
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmitPrompt(promptInput);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder='e.g. "matte red metal"'
              aria-label="Material recolor prompt"
              className="min-w-0 flex-1 rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 text-xs text-[#111318] placeholder:text-[#98A2B3] focus:border-[#2563EB] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!promptInput.trim() || isApplyingRetexture}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                promptInput.trim() && !isApplyingRetexture
                  ? 'bg-[#111318] text-white hover:bg-[#232732]'
                  : 'bg-[#E4E7EC] text-[#98A2B3] cursor-not-allowed'
              }`}
            >
              {isApplyingRetexture ? 'Applying...' : 'Apply'}
            </button>
            {materialEdit && (
              <button
                type="button"
                onClick={onResetMaterial}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DCE1E8] px-3 py-2 text-xs font-medium text-[#475467] hover:bg-[#F8F9FB] hover:text-[#111318] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_PROMPTS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleSubmitPrompt(preset)}
                className="rounded-md border border-[#E4E7EC] bg-[#F8F9FB] px-2.5 py-1 text-[11px] font-medium text-[#344054] transition-colors hover:border-[#98A2B3] hover:text-[#111318]"
              >
                {preset}
              </button>
            ))}
          </div>

          {materialEdit && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[#475467] tabular-nums">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full border border-black/15"
                style={{ backgroundColor: materialEdit.colorHex }}
                aria-hidden="true"
              />
              <span className="font-sans font-medium text-[#111318]">{materialEdit.label}</span>
              <span aria-hidden="true">·</span>
              <span>rough {materialEdit.roughness.toFixed(2)}</span>
              <span aria-hidden="true">·</span>
              <span>metal {materialEdit.metalness.toFixed(2)}</span>
              {materialEdit.opacity < 1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>opacity {Math.round(materialEdit.opacity * 100)}%</span>
                </>
              )}
            </div>
          )}

          {retextureNotice && (
            <p className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[11px] leading-relaxed text-[#1E40AF]">
              {retextureNotice}
            </p>
          )}
        </div>

        {/* Animation Presets */}
        <div className="flex flex-col gap-3 border-t border-[#ECEEF2] pt-5 xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[#475467]" />
              <h3 className="font-display text-sm font-semibold text-[#111318]">
                Animation Presets
              </h3>
            </div>
            <button
              type="button"
              onClick={onCommitAnimationVersion}
              disabled={!hasModel && !history}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                hasModel || history
                  ? 'border-[#DCE1E8] text-[#344054] hover:bg-[#F8F9FB] hover:text-[#111318]'
                  : 'border-[#E4E7EC] text-[#98A2B3] cursor-not-allowed'
              }`}
            >
              Save preset version
            </button>
          </div>

          <div
            role="radiogroup"
            aria-label="Animation preset"
            className="grid grid-cols-3 gap-1 rounded-lg bg-[#F2F4F7] p-1 sm:grid-cols-6"
          >
            {ANIMATION_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={animation.preset === p.id}
                onClick={() => onAnimationChange({ ...animation, preset: p.id })}
                className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  animation.preset === p.id
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[11px] font-medium text-[#475467]">
              <span className="flex items-center justify-between">
                <span>Speed</span>
                <span className="font-mono text-[#111318] tabular-nums">
                  {animation.speed.toFixed(1)}x
                </span>
              </span>
              <input
                type="range"
                min={0.2}
                max={3}
                step={0.1}
                value={animation.speed}
                onChange={(e) =>
                  onAnimationChange({ ...animation, speed: Number(e.target.value) })
                }
                className="accent-[#111318]"
              />
            </label>

            <label className="flex flex-col gap-1 text-[11px] font-medium text-[#475467]">
              <span className="flex items-center justify-between">
                <span>Intensity</span>
                <span className="font-mono text-[#111318] tabular-nums">
                  {animation.intensity.toFixed(1)}x
                </span>
              </span>
              <input
                type="range"
                min={0.2}
                max={2}
                step={0.1}
                value={animation.intensity}
                onChange={(e) =>
                  onAnimationChange({ ...animation, intensity: Number(e.target.value) })
                }
                className="accent-[#111318]"
              />
            </label>

            <label className="flex flex-col gap-1 text-[11px] font-medium text-[#475467]">
              <span>Easing</span>
              <select
                value={animation.easing}
                onChange={(e) =>
                  onAnimationChange({ ...animation, easing: e.target.value as EasingMode })
                }
                className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2 py-1 text-xs font-medium text-[#111318] focus:border-[#2563EB] focus:outline-none"
              >
                {EASING_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {animation.preset === 'scroll_driven' && (
            <label className="flex flex-col gap-1 rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] px-3 py-2 text-[11px] font-medium text-[#475467]">
              <span className="flex items-center justify-between">
                <span>Scroll progress preview</span>
                <span className="font-mono text-[#111318] tabular-nums">
                  {Math.round((animation.scrollProgress ?? 0.35) * 100)}%
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={animation.scrollProgress ?? 0.35}
                onChange={(e) =>
                  onAnimationChange({ ...animation, scrollProgress: Number(e.target.value) })
                }
                className="accent-[#2563EB]"
              />
            </label>
          )}
        </div>
      </div>

      {/* Bottom Row: Version History + Compare Two Versions Slider */}
      <div className="border-t border-[#ECEEF2] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#111318]">
              Version History &amp; Compare
            </h3>
            <p className="mt-0.5 text-xs text-[#667085] tabular-nums">
              {history
                ? `v${history.currentIndex + 1} of ${history.versions.length} · Ctrl/Cmd+Z to undo, Ctrl/Cmd+Shift+Z to redo`
                : 'Generate or recolor a model to start version history.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!undoAvailable}
              onClick={onUndo}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                undoAvailable
                  ? 'border-[#DCE1E8] bg-white text-[#111318] hover:bg-[#F8F9FB]'
                  : 'border-[#E4E7EC] bg-[#F8F9FB] text-[#98A2B3] cursor-not-allowed'
              }`}
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo
            </button>
            <button
              type="button"
              disabled={!redoAvailable}
              onClick={onRedo}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                redoAvailable
                  ? 'border-[#DCE1E8] bg-white text-[#111318] hover:bg-[#F8F9FB]'
                  : 'border-[#E4E7EC] bg-[#F8F9FB] text-[#98A2B3] cursor-not-allowed'
              }`}
            >
              <Redo2 className="h-3.5 w-3.5" />
              Redo
            </button>
            <button
              type="button"
              onClick={onOpenEmbed}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111318] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#232732] whitespace-nowrap"
            >
              <Code2 className="h-3.5 w-3.5" />
              Copy Embed Code
            </button>
          </div>
        </div>

        {history && history.versions.length > 0 && (
          <div className="mt-4 grid gap-5 lg:grid-cols-[1fr_1.15fr]">
            {/* Linear History List */}
            <div className="flex max-h-[250px] flex-col gap-1.5 overflow-y-auto pr-1">
              {history.versions.map((ver, idx) => {
                const isActive = idx === history.currentIndex;
                const isUndone = idx > history.currentIndex;
                return (
                  <button
                    key={ver.id}
                    type="button"
                    onClick={() => onJumpToVersion(ver.id)}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
                      isActive
                        ? 'border-[#111318] bg-[#F8F9FB]'
                        : isUndone
                          ? 'border-[#ECEEF2] bg-white opacity-60 hover:opacity-100'
                          : 'border-[#E4E7EC] bg-white hover:border-[#CFD5DF]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="font-mono text-[11px] font-semibold text-[#667085] tabular-nums">
                        v{idx + 1}
                      </span>
                      {ver.materialEdit ? (
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                          style={{ backgroundColor: ver.materialEdit.colorHex }}
                          aria-hidden="true"
                        />
                      ) : (
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-[#CFD5DF] bg-[#E4E7EC]"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[#111318]">{ver.label}</p>
                        <p className="truncate font-mono text-[10px] text-[#667085]">
                          {ver.kind} · {ver.animation.preset}
                        </p>
                      </div>
                    </div>
                    {isActive && (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#111318]">
                        <Check className="h-3 w-3" />
                        Active
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Compare Two Versions Slider */}
            <div className="flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11px] font-medium text-[#667085]">
                  <span>Compare Left (A)</span>
                  <select
                    value={history.compareLeftId ?? ''}
                    onChange={(e) =>
                      onComparePairChange(e.target.value, history.compareRightId ?? e.target.value)
                    }
                    className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2 py-1.5 text-xs font-medium text-[#111318]"
                  >
                    {history.versions.map((v, i) => (
                      <option key={v.id} value={v.id}>
                        v{i + 1} · {v.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-medium text-[#667085]">
                  <span>Compare Right (B)</span>
                  <select
                    value={history.compareRightId ?? ''}
                    onChange={(e) =>
                      onComparePairChange(history.compareLeftId ?? e.target.value, e.target.value)
                    }
                    className="rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2 py-1.5 text-xs font-medium text-[#111318]"
                  >
                    {history.versions.map((v, i) => (
                      <option key={v.id} value={v.id}>
                        v{i + 1} · {v.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="relative h-[180px] w-full overflow-hidden rounded-lg border border-[#E4E7EC] bg-[#ECEEF1]">
                {/* Right (B) base layer */}
                <div className="absolute inset-0">
                  <VersionVisual version={rightVersion} sideLabel="Version B" />
                </div>

                {/* Left (A) clipped layer */}
                <div
                  className="absolute inset-0"
                  style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
                >
                  <VersionVisual version={leftVersion} sideLabel="Version A" />
                </div>

                {/* Divider handle */}
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-[#111318]"
                  style={{ left: `${compareSplit}%` }}
                />

                {/* Corner labels */}
                <span className="pointer-events-none absolute left-2 top-2 rounded bg-[#FFFFFF]/90 px-2 py-0.5 font-mono text-[10px] font-medium text-[#111318]">
                  A: {leftVersion?.label ?? '—'}
                </span>
                <span className="pointer-events-none absolute right-2 top-2 rounded bg-[#FFFFFF]/90 px-2 py-0.5 font-mono text-[10px] font-medium text-[#111318]">
                  B: {rightVersion?.label ?? '—'}
                </span>
              </div>

              <label className="flex items-center gap-3 text-[11px] text-[#667085]">
                <span className="whitespace-nowrap">Slider</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={compareSplit}
                  onChange={(e) => setCompareSplit(Number(e.target.value))}
                  aria-label="Compare versions slider"
                  className="w-full accent-[#111318]"
                />
                <span className="font-mono text-[#111318] tabular-nums w-9 text-right">
                  {compareSplit}%
                </span>
              </label>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

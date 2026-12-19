import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImageUp,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  ImageInspection,
  JobRecord,
  MeshQualityPreset,
  ModelChoice,
  ObjectTypePreset,
  PromptMode,
  PublicAppConfig,
  SimulateFailureMode,
  ValidationWarning,
  ViewSlot,
} from '../shared/types.ts';
import { SAMPLE_ASSETS, type SampleAsset } from '../lib/samples.ts';
import { formatBytes } from '../lib/api.ts';

export interface ExtraViewItem {
  id: string;
  file: File;
  slot: ViewSlot;
  previewUrl: string;
}

interface UploadPanelProps {
  config: PublicAppConfig | null;
  selectedFile: File | null;
  previewUrl: string | null;
  extraViews: ExtraViewItem[];
  inspection: ImageInspection | null;
  warnings: ValidationWarning[];
  validationError: string | null;
  modelChoice: ModelChoice;
  objectType: ObjectTypePreset;
  qualityPreset: MeshQualityPreset;
  backHint: string;
  promptMode: PromptMode;
  textPrompt: string;
  simulateFailure: SimulateFailureMode;
  activeJob: JobRecord | null;
  isSubmitting: boolean;
  isStartingMultiview: boolean;
  submitError: { code: string; message: string } | null;
  onSelectFile: (file: File) => void;
  onAddExtraView: (file: File, slot: ViewSlot) => void;
  onUpdateExtraViewSlot: (id: string, slot: ViewSlot) => void;
  onRemoveExtraView: (id: string) => void;
  onSelectSample: (sample: SampleAsset) => void;
  onModelChoiceChange: (choice: ModelChoice) => void;
  onObjectTypeChange: (val: ObjectTypePreset) => void;
  onQualityPresetChange: (val: MeshQualityPreset) => void;
  onBackHintChange: (val: string) => void;
  onPromptModeChange: (val: PromptMode) => void;
  onTextPromptChange: (val: string) => void;
  onSimulateFailureChange: (mode: SimulateFailureMode) => void;
  onGenerate: () => void;
  onStartMultiview: () => void;
  onClearFile: () => void;
}

const MODEL_OPTIONS: Array<{ id: ModelChoice; label: string }> = [
  { id: 'local_relief', label: 'Local Mesh' },
  { id: 'triposr', label: 'TripoSR' },
  { id: 'instantmesh', label: 'InstantMesh' },
];

const OBJECT_PRESETS: Array<{ id: ObjectTypePreset; label: string }> = [
  { id: 'product', label: 'Product' },
  { id: 'character', label: 'Character' },
  { id: 'vehicle', label: 'Vehicle' },
  { id: 'furniture', label: 'Furniture' },
  { id: 'logo', label: 'Logo' },
];

const QUALITY_PRESETS: Array<{ id: MeshQualityPreset; label: string }> = [
  { id: 'draft', label: 'Draft' },
  { id: 'standard', label: 'Standard' },
  { id: 'high', label: 'High' },
];

const VIEW_SLOTS: Array<{ id: ViewSlot; label: string }> = [
  { id: 'right', label: 'Right' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' },
  { id: 'three_quarter', label: '3/4' },
];

const FAILURE_CHECKS: Array<{ id: SimulateFailureMode; label: string }> = [
  { id: 'none', label: 'Normal run' },
  { id: 'fallback_switch', label: 'Fallback switch' },
  { id: 'quota_exceeded', label: 'Quota exceeded' },
  { id: 'model_timeout', label: 'Model timeout' },
  { id: 'huge_file', label: 'Huge file (>10 MB)' },
  { id: 'invalid_file', label: 'Invalid file' },
];

const PIPELINE_STEPS: Array<{ key: string; label: string }> = [
  { key: 'queued', label: 'Queued' },
  { key: 'validating', label: 'Validate' },
  { key: 'removing_background', label: 'Remove background' },
  { key: 'generating_model', label: 'Generate mesh' },
  { key: 'storing_result', label: 'Store GLB' },
  { key: 'done', label: 'Ready' },
];

function getStepIndex(stage: JobRecord['stage']): number {
  if (stage === 'switching_fallback') return 3;
  const idx = PIPELINE_STEPS.findIndex((s) => s.key === stage);
  return idx >= 0 ? idx : 0;
}

export function UploadPanel({
  config,
  selectedFile,
  previewUrl,
  extraViews,
  inspection,
  warnings,
  validationError,
  modelChoice,
  objectType,
  qualityPreset,
  backHint,
  promptMode,
  textPrompt,
  simulateFailure,
  activeJob,
  isSubmitting,
  isStartingMultiview,
  submitError,
  onSelectFile,
  onAddExtraView,
  onUpdateExtraViewSlot,
  onRemoveExtraView,
  onSelectSample,
  onModelChoiceChange,
  onObjectTypeChange,
  onQualityPresetChange,
  onBackHintChange,
  onPromptModeChange,
  onTextPromptChange,
  onSimulateFailureChange,
  onGenerate,
  onStartMultiview,
  onClearFile,
}: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const extraInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [checksOpen, setChecksOpen] = useState(false);

  const isBusy =
    isSubmitting || activeJob?.status === 'queued' || activeJob?.status === 'processing';
  const maxMb = config ? (config.maxUploadBytes / (1024 * 1024)).toFixed(0) : '10';
  const totalViews = (selectedFile ? 1 : 0) + extraViews.length;

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length === 0) return;
    if (!selectedFile) {
      onSelectFile(files[0]);
      files.slice(1, 4).forEach((f, idx) => {
        onAddExtraView(f, VIEW_SLOTS[idx]?.id ?? 'right');
      });
    } else {
      const remaining = Math.max(0, 3 - extraViews.length);
      files.slice(0, remaining).forEach((f, idx) => {
        onAddExtraView(f, VIEW_SLOTS[(extraViews.length + idx) % VIEW_SLOTS.length].id);
      });
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onSelectFile(file);
    event.target.value = '';
  };

  const handleExtraInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && extraViews.length < 3) {
      const nextSlot = VIEW_SLOTS[extraViews.length % VIEW_SLOTS.length].id;
      onAddExtraView(file, nextSlot);
    }
    event.target.value = '';
  };

  const errorBanner = submitError
    ? { title: submitError.code.replace(/_/g, ' '), message: submitError.message }
    : validationError
      ? { title: 'File check failed', message: validationError }
      : activeJob?.status === 'failed'
        ? {
            title:
              activeJob.errorCode === 'QUOTA_EXCEEDED'
                ? 'Space quota exceeded'
                : activeJob.errorCode === 'MODEL_TIMEOUT'
                  ? 'Model timed out'
                  : 'Generation failed',
            message:
              activeJob.errorMessage ||
              'Something went wrong while processing your image. Please try again.',
          }
        : null;

  const canSubmit =
    Boolean(selectedFile) &&
    !isSubmitting &&
    !isStartingMultiview &&
    (simulateFailure !== 'none' || !validationError);

  return (
    <div className="flex flex-col gap-5 rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
          Image to 3D Mesh
        </h1>
        <p className="mt-1 text-sm leading-relaxed text-[#667085]">
          Supply 1–4 real photos. Missing angles are completed automatically with a quality gate, then ranked across 4 candidates.
        </p>
      </div>

      {/* Drag & Drop Primary Upload Zone */}
      <div>
        <input
          ref={inputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
          onChange={handleInputChange}
          className="hidden"
          aria-label="Upload primary image file"
        />
        <input
          ref={extraInputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
          onChange={handleExtraInputChange}
          className="hidden"
          aria-label="Add additional real view"
        />

        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`flex min-h-[162px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
            dragging
              ? 'border-[#2563EB] bg-[#EFF6FF]'
              : validationError
                ? 'border-[#DC2626] bg-[#FEF2F2]/50'
                : 'border-[#CFD5DF] bg-[#F8F9FB] hover:border-[#98A2B3] hover:bg-[#F3F5F8]'
          }`}
        >
          {previewUrl && selectedFile ? (
            <div className="flex w-full flex-col items-center gap-2.5">
              <div className="relative h-24 w-24 overflow-hidden rounded-lg border border-[#E4E7EC] bg-white">
                <img
                  src={previewUrl}
                  alt={selectedFile.name}
                  className="h-full w-full object-contain"
                />
              </div>
              <div className="min-w-0 max-w-full">
                <p className="truncate text-sm font-medium text-[#111318]">
                  {selectedFile.name}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-[#667085] tabular-nums">
                  Front view ·{' '}
                  {inspection
                    ? `${inspection.width}×${inspection.height}px · ${formatBytes(selectedFile.size)}`
                    : formatBytes(selectedFile.size)}
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClearFile();
                }}
                className="text-xs font-medium text-[#475467] underline underline-offset-4 hover:text-[#111318]"
              >
                Replace photo
              </button>
            </div>
          ) : (
            <>
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4E7EC] bg-white text-[#475467]">
                <ImageUp className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-medium text-[#111318]">
                Drop 1–4 photos here, or browse
              </p>
              <p className="mt-1 text-xs text-[#667085]">
                PNG, JPEG, or WebP up to {maxMb} MB each
              </p>
            </>
          )}
        </div>

        {/* Optional Extra Real Views (2–4) */}
        {selectedFile && (
          <div className="mt-2.5 flex flex-col gap-2">
            {extraViews.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-2.5 rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] px-2.5 py-2"
              >
                <img
                  src={item.previewUrl}
                  alt={item.file.name}
                  className="h-9 w-9 rounded object-cover border border-[#DCE1E8] bg-white"
                />
                <span className="min-w-0 flex-1 truncate text-xs text-[#344054]">
                  {item.file.name}
                </span>
                <select
                  aria-label="Angle slot"
                  value={item.slot}
                  onChange={(e) => onUpdateExtraViewSlot(item.id, e.target.value as ViewSlot)}
                  className="rounded border border-[#CFD5DF] bg-white px-2 py-1 text-[11px] font-medium text-[#111318]"
                >
                  {VIEW_SLOTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onRemoveExtraView(item.id)}
                  aria-label="Remove view"
                  className="p-1 text-[#667085] hover:text-[#DC2626]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}

            {extraViews.length < 3 && (
              <button
                type="button"
                onClick={() => extraInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#CFD5DF] py-2 text-xs font-medium text-[#475467] hover:border-[#98A2B3] hover:text-[#111318]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add side / back photo ({totalViews}/4 views)
              </button>
            )}
          </div>
        )}
      </div>

      {/* Studio Sample Photos */}
      <div>
        <span className="mb-2 block text-xs font-medium text-[#475467]">
          Studio samples
        </span>
        <div className="grid grid-cols-3 gap-2">
          {SAMPLE_ASSETS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => onSelectSample(sample)}
              className="group overflow-hidden rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] text-left transition-colors hover:border-[#98A2B3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              <div className="aspect-square w-full overflow-hidden bg-[#E8EAED]">
                <img
                  src={sample.url}
                  alt={sample.label}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                />
              </div>
              <p className="truncate px-2 py-1 text-[11px] font-medium text-[#344054]">
                {sample.label}
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* Quality Warnings */}
      {warnings.length > 0 && !validationError && (
        <div
          role="status"
          className="flex flex-col gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] p-3 text-xs text-[#92400E]"
        >
          {warnings.map((w) => (
            <div key={w.code} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
              <span className="leading-relaxed">{w.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Object Type & Quality Preset */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="object-type-select"
            className="mb-1.5 block text-xs font-medium text-[#475467]"
          >
            Object type
          </label>
          <select
            id="object-type-select"
            value={objectType}
            onChange={(e) => onObjectTypeChange(e.target.value as ObjectTypePreset)}
            className="w-full rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-2.5 py-2 text-xs font-medium text-[#111318] focus:border-[#2563EB] focus:outline-none"
          >
            {OBJECT_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-[#475467]">
            Mesh quality
          </span>
          <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-[#F2F4F7] p-0.5">
            {QUALITY_PRESETS.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => onQualityPresetChange(q.id)}
                className={`rounded-md py-1.5 text-[11px] font-medium transition-colors ${
                  qualityPreset === q.id
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Optional Text Prompt + Faithful / Creative Mode */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="text-prompt-input"
            className="text-xs font-medium text-[#475467]"
          >
            Prompt alongside image (optional)
          </label>
          <div
            role="radiogroup"
            aria-label="Prompt fidelity mode"
            className="grid grid-cols-2 gap-0.5 rounded-lg bg-[#F2F4F7] p-0.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked={promptMode === 'faithful'}
              onClick={() => onPromptModeChange('faithful')}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                promptMode === 'faithful'
                  ? 'bg-white text-[#111318] shadow-xs'
                  : 'text-[#667085] hover:text-[#111318]'
              }`}
            >
              Faithful
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={promptMode === 'creative'}
              onClick={() => onPromptModeChange('creative')}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                promptMode === 'creative'
                  ? 'bg-white text-[#111318] shadow-xs'
                  : 'text-[#667085] hover:text-[#111318]'
              }`}
            >
              Creative
            </button>
          </div>
        </div>
        <input
          id="text-prompt-input"
          type="text"
          value={textPrompt}
          onChange={(e) => onTextPromptChange(e.target.value)}
          placeholder={
            promptMode === 'faithful'
              ? 'Faithful mode ignores creative changes to match the photo'
              : 'e.g. sculpted brass trim, weathered oak patina'
          }
          className="w-full rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 text-xs text-[#111318] placeholder:text-[#98A2B3] focus:border-[#2563EB] focus:bg-white focus:outline-none"
        />
        <p className="text-[11px] text-[#667085]">
          {promptMode === 'faithful'
            ? 'Faithful mode matches your uploaded photo strictly and ignores creative prompt changes.'
            : 'Creative mode blends your text prompt into missing-view estimation.'}
        </p>
      </div>

      {/* Optional Back/Sides Hint */}
      <div>
        <label
          htmlFor="back-hint-input"
          className="mb-1.5 block text-xs font-medium text-[#475467]"
        >
          Describe the back / sides (optional)
        </label>
        <input
          id="back-hint-input"
          type="text"
          value={backHint}
          onChange={(e) => onBackHintChange(e.target.value)}
          placeholder="e.g. matte brushed brass back, smooth ceramic rim"
          className="w-full rounded-lg border border-[#DCE1E8] bg-[#F8F9FB] px-3 py-2 text-xs text-[#111318] placeholder:text-[#98A2B3] focus:border-[#2563EB] focus:bg-white focus:outline-none"
        />
      </div>

      {/* Reconstruction Engine Selector */}
      <div>
        <span className="mb-1.5 block text-xs font-medium text-[#475467]">
          Reconstruction engine
        </span>
        <div
          role="radiogroup"
          aria-label="Reconstruction engine"
          className="grid grid-cols-3 gap-1 rounded-lg bg-[#F2F4F7] p-1"
        >
          {MODEL_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={modelChoice === opt.id}
              onClick={() => onModelChoiceChange(opt.id)}
              className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                modelChoice === opt.id
                  ? 'bg-[#FFFFFF] text-[#111318] shadow-xs'
                  : 'text-[#667085] hover:text-[#111318]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Primary Actions */}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={!canSubmit}
          onClick={onStartMultiview}
          className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap ${
            canSubmit
              ? 'bg-[#111318] text-white hover:bg-[#232732]'
              : 'bg-[#E4E7EC] text-[#98A2B3] cursor-not-allowed'
          }`}
        >
          {isStartingMultiview ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Completing views...
            </>
          ) : (
            <>
              <Layers className="h-4 w-4" />
              Complete Views &amp; Review
            </>
          )}
        </button>

        <button
          type="button"
          disabled={!canSubmit}
          onClick={onGenerate}
          className={`flex w-full items-center justify-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            canSubmit
              ? 'border-[#CFD5DF] bg-[#FFFFFF] text-[#344054] hover:bg-[#F8F9FB] hover:text-[#111318]'
              : 'border-[#E4E7EC] bg-[#F8F9FB] text-[#98A2B3] cursor-not-allowed'
          }`}
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Submitting...
            </>
          ) : isBusy ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Queue single-image job
            </>
          ) : (
            'Quick single-image build'
          )}
        </button>
      </div>

      {/* Active Job Progress */}
      {activeJob && (
        <div className="border-t border-[#ECEEF2] pt-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#111318]">
              {activeJob.status === 'done'
                ? 'Single-image job complete'
                : activeJob.status === 'failed'
                  ? 'Job failed'
                  : activeJob.status === 'queued'
                    ? activeJob.queuePosition > 0
                      ? `Queued (#${activeJob.queuePosition} behind active job)`
                      : 'Queued'
                    : activeJob.stage === 'switching_fallback'
                      ? 'Switching to fallback model'
                      : 'Processing'}
            </span>
            <span className="font-mono text-xs text-[#667085] tabular-nums">
              {activeJob.progress}%
            </span>
          </div>

          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#ECEEF2]">
            <div
              className={`h-full transition-all duration-300 ${
                activeJob.status === 'failed'
                  ? 'bg-[#DC2626]'
                  : activeJob.status === 'done'
                    ? 'bg-[#16A34A]'
                    : 'bg-[#2563EB]'
              }`}
              style={{ width: `${activeJob.progress}%` }}
            />
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            {PIPELINE_STEPS.map((step, idx) => {
              const currentIdx = getStepIndex(activeJob.stage);
              const done = activeJob.status === 'done' || idx < currentIdx;
              const current = activeJob.status === 'processing' && idx === currentIdx;
              return (
                <div
                  key={step.key}
                  className={`flex items-center gap-1.5 ${
                    done
                      ? 'text-[#111318] font-medium'
                      : current
                        ? 'text-[#2563EB] font-medium'
                        : 'text-[#98A2B3]'
                  }`}
                >
                  {done ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[#16A34A]" />
                  ) : current ? (
                    <RefreshCw className="h-3 w-3 shrink-0 animate-spin text-[#2563EB]" />
                  ) : (
                    <span className="h-3 w-3 shrink-0 rounded-full border border-[#D0D5DD]" />
                  )}
                  <span className="truncate">{step.label}</span>
                </div>
              );
            })}
          </div>

          {activeJob.fallbackUsed && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-2.5 text-xs text-[#1E40AF]">
              <ArrowRightLeft className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Switched to fallback model <strong>{activeJob.modelUsed}</strong>.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Error Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
          <div className="min-w-0">
            <p className="font-semibold">{errorBanner.title}</p>
            <p className="mt-0.5 leading-relaxed">{errorBanner.message}</p>
          </div>
        </div>
      )}

      {/* Collapsible Failure-Path Verification Helper */}
      <div className="border-t border-[#ECEEF2] pt-3.5">
        <button
          type="button"
          onClick={() => setChecksOpen((o) => !o)}
          className="flex w-full items-center justify-between text-xs font-medium text-[#667085] hover:text-[#111318]"
        >
          <span>
            Failure-path checks
            {simulateFailure !== 'none' ? ` · ${simulateFailure.replace(/_/g, ' ')}` : ''}
          </span>
          {checksOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {checksOpen && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {FAILURE_CHECKS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSimulateFailureChange(item.id)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  simulateFailure === item.id
                    ? 'border-[#111318] bg-[#111318] text-white'
                    : 'border-[#E4E7EC] bg-[#F8F9FB] text-[#475467] hover:border-[#CFD5DF]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

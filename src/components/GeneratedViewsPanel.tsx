import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import type { MultiViewEntry, MultiViewSession, ViewSlot } from '../shared/types.ts';

interface GeneratedViewsPanelProps {
  session: MultiViewSession;
  busySlot: ViewSlot | null;
  isBuildingCandidates: boolean;
  onApproveView: (slot: ViewSlot) => void;
  onRegenerateView: (slot: ViewSlot, promptHint?: string) => void;
  onBuildCandidates: (skipReview: boolean) => void;
}

function sourceLabel(entry: MultiViewEntry): string {
  if (entry.source === 'user') return 'Your photo';
  if (entry.source === 'symmetry_mirrored') return 'Symmetry mirror';
  return 'AI-estimated';
}

export function GeneratedViewsPanel({
  session,
  busySlot,
  isBuildingCandidates,
  onApproveView,
  onRegenerateView,
  onBuildCandidates,
}: GeneratedViewsPanelProps) {
  const [editingSlot, setEditingSlot] = useState<ViewSlot | null>(null);
  const [promptDraft, setPromptDraft] = useState('');

  const userCount = session.views.filter((v) => v.source === 'user').length;
  const approvedCount = session.views.filter((v) => v.approved).length;

  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEEF2] pb-4">
        <div className="min-w-0">
          <h3 className="font-display text-sm font-semibold text-[#111318]">
            Generated Views Review
          </h3>
          <p className="mt-0.5 text-xs text-[#667085] tabular-nums">
            {userCount} ground-truth {userCount === 1 ? 'photo' : 'photos'} · {session.views.length - userCount} completed views · {approvedCount}/{session.views.length} approved · {session.cacheHit ? 'Cache hit' : 'Fresh synthesis'}
          </p>
          <p className="mt-1 text-xs text-[#475467]">
            {session.symmetry.note}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBuildingCandidates}
            onClick={() => onBuildCandidates(true)}
            className="rounded-lg border border-[#CFD5DF] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#111318] transition-colors hover:bg-[#F8F9FB] disabled:opacity-50 whitespace-nowrap"
          >
            Skip and build
          </button>
          <button
            type="button"
            disabled={isBuildingCandidates}
            onClick={() => onBuildCandidates(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#232732] disabled:opacity-50 whitespace-nowrap"
          >
            {isBuildingCandidates ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Ranking 4 models...
              </>
            ) : (
              'Build 4 Candidates'
            )}
          </button>
        </div>
      </div>

      {/* Fallback Warning if Quality Gate failed after 3 retries */}
      {session.fallbackToSingleImage && session.fallbackNotice && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] p-3 text-xs text-[#92400E]"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
          <span>{session.fallbackNotice}</span>
        </div>
      )}

      {/* 5-View Grid */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {session.views.map((view) => {
          const isBusy = busySlot === view.slot;
          const isEditing = editingSlot === view.slot;

          return (
            <div
              key={view.slot}
              className={`flex flex-col overflow-hidden rounded-lg border bg-[#FFFFFF] ${
                view.approved ? 'border-[#DCE1E8]' : 'border-[#F59E0B]/60'
              }`}
            >
              <div className="checkerboard-bg relative flex aspect-square items-center justify-center border-b border-[#ECEEF2] p-2">
                <img
                  src={view.imageUrl}
                  alt={`${view.label} (${sourceLabel(view)})`}
                  className="max-h-full max-w-full object-contain"
                />
                {isBusy && (
                  <div className="absolute inset-0 flex items-center justify-center bg-white/80">
                    <Loader2 className="h-5 w-5 animate-spin text-[#111318]" />
                  </div>
                )}
              </div>

              <div className="flex flex-1 flex-col p-2.5">
                <div className="flex items-baseline justify-between gap-1">
                  <span className="font-display text-xs font-semibold text-[#111318] truncate">
                    {view.label}
                  </span>
                  <span className="font-mono text-[10px] text-[#667085] tabular-nums shrink-0">
                    {Math.round(view.quality.overallScore * 100)}%
                  </span>
                </div>

                {/* Unboxed typographic source label (zero pills) */}
                <p
                  className={`mt-0.5 text-[11px] font-medium ${
                    view.source === 'user' ? 'text-[#15803D]' : 'text-[#475467]'
                  }`}
                >
                  {sourceLabel(view)}
                  {view.attempts > 1 ? ` · retry ${view.attempts}` : ''}
                </p>

                <p className="mt-1 font-mono text-[10px] text-[#667085] tabular-nums">
                  sim {Math.round(view.quality.similarityScore * 100)} · sil{' '}
                  {Math.round(view.quality.silhouetteConsistency * 100)} · col{' '}
                  {Math.round(view.quality.colorConsistency * 100)}
                </p>

                {view.source !== 'user' && (
                  <div className="mt-2.5 flex flex-col gap-1.5 border-t border-[#ECEEF2] pt-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy || view.approved}
                        onClick={() => onApproveView(view.slot)}
                        className={`inline-flex flex-1 items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                          view.approved
                            ? 'bg-[#F0FDF4] text-[#15803D]'
                            : 'bg-[#111318] text-white hover:bg-[#232732]'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                        {view.approved ? 'Approved' : 'Approve'}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRegenerateView(view.slot)}
                        title="Regenerate this view"
                        className="inline-flex items-center justify-center rounded border border-[#DCE1E8] p-1 text-[#475467] hover:bg-[#F8F9FB] hover:text-[#111318]"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          if (isEditing) {
                            setEditingSlot(null);
                          } else {
                            setEditingSlot(view.slot);
                            setPromptDraft(view.promptHint || '');
                          }
                        }}
                        title="Edit by prompt"
                        className="inline-flex items-center justify-center rounded border border-[#DCE1E8] p-1 text-[#475467] hover:bg-[#F8F9FB] hover:text-[#111318]"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>

                    {isEditing && (
                      <div className="flex flex-col gap-1 pt-1">
                        <input
                          type="text"
                          value={promptDraft}
                          onChange={(e) => setPromptDraft(e.target.value)}
                          placeholder="e.g. matte dark brass"
                          className="w-full rounded border border-[#CFD5DF] px-2 py-1 text-[11px] text-[#111318] focus:border-[#2563EB] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onRegenerateView(view.slot, promptDraft);
                            setEditingSlot(null);
                          }}
                          className="rounded bg-[#2563EB] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#1D4ED8]"
                        >
                          Apply prompt
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

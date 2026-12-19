import { useState } from 'react';
import { Columns2, SplitSquareHorizontal } from 'lucide-react';
import type { JobRecord } from '../shared/types.ts';

interface BeforeAfterComparisonProps {
  job: JobRecord | null;
  localPreviewUrl: string | null;
}

export function BeforeAfterComparison({ job, localPreviewUrl }: BeforeAfterComparisonProps) {
  const [viewMode, setViewMode] = useState<'side_by_side' | 'slider'>('side_by_side');
  const [splitPct, setSplitPct] = useState(50);

  const originalSrc = job?.originalUrl || localPreviewUrl;
  const cutoutSrc = job?.bgRemovedUrl || null;

  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEEF2] pb-3.5">
        <div>
          <h3 className="font-display text-sm font-semibold text-[#111318]">
            Before &amp; After Background Removal
          </h3>
          <p className="mt-0.5 text-xs text-[#667085] tabular-nums">
            {job?.foregroundCoverage != null
              ? `Subject mask covers ${Math.round(job.foregroundCoverage * 100)}% of frame`
              : 'Original image compared against the isolated RGBA cutout fed into 3D reconstruction'}
            {job?.inspection
              ? ` · ${job.inspection.width}×${job.inspection.height}px · sharpness ${Math.round(job.inspection.sharpnessScore)}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-[#F2F4F7] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('side_by_side')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              viewMode === 'side_by_side'
                ? 'bg-white text-[#111318] shadow-xs'
                : 'text-[#667085] hover:text-[#111318]'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            Side by side
          </button>
          <button
            type="button"
            onClick={() => setViewMode('slider')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              viewMode === 'slider'
                ? 'bg-white text-[#111318] shadow-xs'
                : 'text-[#667085] hover:text-[#111318]'
            }`}
          >
            <SplitSquareHorizontal className="h-3.5 w-3.5" />
            Wipe
          </button>
        </div>
      </div>

      {!originalSrc && !cutoutSrc ? (
        <div className="grid gap-4 pt-4 sm:grid-cols-2">
          <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-[#DCE1E8] bg-[#F8F9FB] text-xs text-[#667085]">
            Original image appears here
          </div>
          <div className="checkerboard-bg flex h-48 items-center justify-center rounded-lg border border-dashed border-[#DCE1E8] text-xs text-[#667085]">
            Background-removed cutout appears here
          </div>
        </div>
      ) : viewMode === 'side_by_side' ? (
        <div className="grid gap-4 pt-4 sm:grid-cols-2">
          <figure className="flex flex-col gap-2">
            <div className="flex h-56 items-center justify-center overflow-hidden rounded-lg border border-[#ECEEF2] bg-[#F4F5F7] p-3">
              {originalSrc ? (
                <img
                  src={originalSrc}
                  alt="Original uploaded image"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span className="text-xs text-[#667085]">Waiting for upload</span>
              )}
            </div>
            <figcaption className="flex items-center justify-between text-xs text-[#667085]">
              <span className="font-medium text-[#344054]">Original input</span>
              <span>RGB source</span>
            </figcaption>
          </figure>

          <figure className="flex flex-col gap-2">
            <div className="checkerboard-bg flex h-56 items-center justify-center overflow-hidden rounded-lg border border-[#ECEEF2] p-3">
              {cutoutSrc ? (
                <img
                  src={cutoutSrc}
                  alt="Background-removed foreground cutout"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span className="text-xs text-[#667085]">
                  {job?.status === 'processing'
                    ? 'Removing background...'
                    : 'Run generation to isolate subject'}
                </span>
              )}
            </div>
            <figcaption className="flex items-center justify-between text-xs text-[#667085]">
              <span className="font-medium text-[#344054]">Background removed</span>
              <span>Transparent RGBA PNG</span>
            </figcaption>
          </figure>
        </div>
      ) : (
        <div className="pt-4">
          <div className="checkerboard-bg relative mx-auto h-64 max-w-xl overflow-hidden rounded-lg border border-[#ECEEF2]">
            {cutoutSrc ? (
              <img
                src={cutoutSrc}
                alt="Background-removed subject"
                className="h-full w-full object-contain p-3"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-[#667085]">
                Run generation to compare cutout
              </div>
            )}

            {originalSrc && (
              <div
                className="absolute inset-0 overflow-hidden bg-[#F4F5F7]"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <img
                  src={originalSrc}
                  alt="Original image overlay"
                  className="h-full w-full object-contain p-3"
                />
              </div>
            )}

            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-[#111318]"
              style={{ left: `${splitPct}%` }}
            />
          </div>

          <div className="mx-auto mt-3 flex max-w-xl items-center gap-3 text-xs text-[#667085]">
            <span className="whitespace-nowrap">Original</span>
            <input
              type="range"
              min={0}
              max={100}
              value={splitPct}
              onChange={(e) => setSplitPct(Number(e.target.value))}
              aria-label="Compare original and background-removed image"
              className="w-full accent-[#111318]"
            />
            <span className="whitespace-nowrap">Cutout</span>
          </div>
        </div>
      )}
    </section>
  );
}

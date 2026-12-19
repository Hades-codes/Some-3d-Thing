import { Check } from 'lucide-react';
import type { CandidateModel, MeshQualityPreset } from '../shared/types.ts';
import { formatBytes } from '../lib/api.ts';

interface CandidatesPanelProps {
  candidates: CandidateModel[];
  selectedCandidateId: string | null;
  qualityPreset: MeshQualityPreset;
  onSelectCandidate: (candidateId: string) => void;
}

export function CandidatesPanel({
  candidates,
  selectedCandidateId,
  qualityPreset,
  onSelectCandidate,
}: CandidatesPanelProps) {
  if (candidates.length === 0) return null;

  const selected =
    candidates.find((c) => c.id === selectedCandidateId) ?? candidates[0];

  return (
    <section className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#ECEEF2] pb-3.5">
        <div>
          <h3 className="font-display text-sm font-semibold text-[#111318]">
            Ranked Candidate Models
          </h3>
          <p className="mt-0.5 text-xs text-[#667085]">
            4 candidates rendered from the source angle, ranked by similarity and watertight post-processing ({qualityPreset} preset)
          </p>
        </div>
        <span className="font-mono text-[11px] text-[#667085] tabular-nums">
          Target &lt; 5.0 MB · {selected.postProcess.compressionMethod}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {candidates.map((cand) => {
          const isSelected = cand.id === selected.id;
          return (
            <button
              key={cand.id}
              type="button"
              onClick={() => onSelectCandidate(cand.id)}
              className={`flex flex-col rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                isSelected
                  ? 'border-[#111318] bg-[#F8F9FB]'
                  : 'border-[#E4E7EC] bg-[#FFFFFF] hover:border-[#98A2B3]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-medium text-[#667085] tabular-nums">
                  #{cand.rank} {cand.rank === 1 ? '· Best match' : ''}
                </span>
                {isSelected && <Check className="h-3.5 w-3.5 text-[#111318]" />}
              </div>

              <p className="mt-1.5 font-display text-sm font-semibold text-[#111318]">
                {cand.label}
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-[#667085]">
                {cand.profile}
              </p>

              <div className="mt-3 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-[#ECEEF2] pt-2.5 font-mono text-[11px] text-[#344054] tabular-nums">
                <span>Sim {Math.round(cand.similarityScore * 100)}%</span>
                <span>IoU {Math.round(cand.silhouetteIou * 100)}%</span>
                <span>{cand.stats.triangles.toLocaleString()} tris</span>
                <span>{formatBytes(cand.stats.byteSize)}</span>
              </div>

              <p className="mt-2 font-mono text-[10px] text-[#667085] tabular-nums">
                {cand.postProcess.isWatertight ? 'Watertight' : `${cand.postProcess.openEdges} open edges`}
                {' · '}
                {cand.postProcess.under5Mb ? 'Under 5 MB' : 'Over 5 MB'}
              </p>
            </button>
          );
        })}
      </div>

      {/* Selected Candidate Post-Processing Telemetry */}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#ECEEF2] pt-3 font-mono text-[11px] text-[#667085] tabular-nums">
        <span>
          Raw {selected.postProcess.originalTriangles.toLocaleString()} → Final{' '}
          {selected.postProcess.finalTriangles.toLocaleString()} tris
        </span>
        <span aria-hidden="true">·</span>
        <span>Holes filled: {selected.postProcess.holesFilled}</span>
        <span aria-hidden="true">·</span>
        <span>Fragments removed: {selected.postProcess.removedFragments}</span>
        <span aria-hidden="true">·</span>
        <span>Normals fixed: {selected.postProcess.normalsFlipped ? 'flipped outward' : 'verified'}</span>
        <span aria-hidden="true">·</span>
        <span>
          Exports: GLB {formatBytes(selected.exportSizes.glb)} · OBJ {formatBytes(selected.exportSizes.obj)} · STL {formatBytes(selected.exportSizes.stl)} · USDZ {formatBytes(selected.exportSizes.usdz)}
        </span>
      </div>
    </section>
  );
}

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Play } from 'lucide-react';
import type { BenchmarkReport, CacheStats, MeshQualityPreset } from '../shared/types.ts';
import { formatBytes } from '../lib/api.ts';

interface BenchmarkViewProps {
  report: BenchmarkReport | null;
  cacheStats: CacheStats;
  onRunBenchmark: (preset: MeshQualityPreset) => Promise<void>;
}

export function BenchmarkView({ report, cacheStats, onRunBenchmark }: BenchmarkViewProps) {
  const [preset, setPreset] = useState<MeshQualityPreset>('standard');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async () => {
    setError(null);
    setRunning(true);
    try {
      await onRunBenchmark(preset);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run benchmark.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-8 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E7EC] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
            Phase 1 vs Phase 2 Benchmark
          </h1>
          <p className="mt-1.5 text-sm text-[#667085]">
            Evaluates the ground-truth studio sets on similarity, triangle count, watertightness, file size (&lt; 5 MB), and failure rate.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-0.5 rounded-lg bg-[#EAECEF] p-0.5">
            {(['draft', 'standard', 'high'] as MeshQualityPreset[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  preset === p
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={running}
            onClick={() => void handleRun()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white hover:bg-[#232732] disabled:opacity-60 whitespace-nowrap"
          >
            {running ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Running...
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Run Benchmark
              </>
            )}
          </button>
        </div>
      </div>

      {/* Content Cache Readout */}
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-[#475467] tabular-nums">
        <span>Cache entries: {cacheStats.entries}</span>
        <span aria-hidden="true">·</span>
        <span>Hits: {cacheStats.hits}</span>
        <span aria-hidden="true">·</span>
        <span>Misses: {cacheStats.misses}</span>
        <span aria-hidden="true">·</span>
        <span>Hit rate: {Math.round(cacheStats.hitRate * 100)}%</span>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B]"
        >
          {error}
        </div>
      )}

      {!report ? (
        <div className="mt-6 rounded-xl border border-dashed border-[#CFD5DF] bg-[#FFFFFF] p-12 text-center">
          <p className="font-display text-base font-semibold text-[#111318]">
            No benchmark report yet
          </p>
          <p className="mt-1.5 text-sm text-[#667085]">
            Run the benchmark to measure Phase 1 baseline against Phase 2 multi-view completion, candidate ranking, and post-processing across all three studio ground-truth images.
          </p>
        </div>
      ) : (
        <>
          {/* Regression Status Banner */}
          <div
            className={`mt-6 flex items-center gap-2.5 rounded-lg border p-3.5 text-xs font-medium ${
              report.summary.regressionDetected
                ? 'border-[#F59E0B]/50 bg-[#FFFBEB] text-[#92400E]'
                : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]'
            }`}
          >
            {report.summary.regressionDetected ? (
              <>
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Regression detected: Phase 2 metrics need review before release.</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Phase 2 beats Phase 1 (+{report.summary.similarityGainPct}% avg similarity, {report.summary.phase2WatertightRate}% watertight, all models under 5 MB).
                </span>
              </>
            )}
          </div>

          {/* Summary KPI Strip */}
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-4">
              <p className="text-xs text-[#667085]">Similarity (P1 → P2)</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#111318] tabular-nums">
                {Math.round(report.summary.phase1AvgSimilarity * 100)}% → {Math.round(report.summary.phase2AvgSimilarity * 100)}%
              </p>
            </div>
            <div className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-4">
              <p className="text-xs text-[#667085]">Avg Triangles</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#111318] tabular-nums">
                {report.summary.phase1AvgTriangles.toLocaleString()} → {report.summary.phase2AvgTriangles.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-4">
              <p className="text-xs text-[#667085]">Watertight Rate</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#111318] tabular-nums">
                {report.summary.phase2WatertightRate}%
              </p>
            </div>
            <div className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-4">
              <p className="text-xs text-[#667085]">Avg GLB Size</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#111318] tabular-nums">
                {formatBytes(report.summary.phase2AvgSizeBytes)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-4">
              <p className="text-xs text-[#667085]">Failure Rate</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#111318] tabular-nums">
                {report.summary.phase2FailureRate}%
              </p>
            </div>
          </div>

          {/* Per-Asset Breakdown Table */}
          <div className="mt-6 overflow-x-auto rounded-xl border border-[#E4E7EC] bg-[#FFFFFF]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#ECEEF2] bg-[#F8F9FB] text-[#475467]">
                <tr>
                  <th className="px-4 py-3 font-medium">Ground-truth set</th>
                  <th className="px-4 py-3 font-medium">P1 Sim</th>
                  <th className="px-4 py-3 font-medium">P2 Sim</th>
                  <th className="px-4 py-3 font-medium">Delta</th>
                  <th className="px-4 py-3 font-medium">Views passed</th>
                  <th className="px-4 py-3 font-medium">Symmetry</th>
                  <th className="px-4 py-3 font-medium">P2 Tris</th>
                  <th className="px-4 py-3 font-medium">Watertight</th>
                  <th className="px-4 py-3 font-medium">P1 → P2 Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEEF2] font-mono tabular-nums">
                {report.assets.map((row) => (
                  <tr key={row.assetId} className="hover:bg-[#F8F9FB]">
                    <td className="px-4 py-3 font-sans font-medium text-[#111318]">
                      {row.label}
                      <span className="block font-mono text-[10px] font-normal text-[#667085]">
                        Best: {row.phase2.bestCandidateLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#667085]">
                      {Math.round(row.phase1.similarityScore * 100)}%
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#111318]">
                      {Math.round(row.phase2.similarityScore * 100)}%
                    </td>
                    <td
                      className={`px-4 py-3 font-medium ${
                        row.similarityDelta >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'
                      }`}
                    >
                      {row.similarityDelta >= 0 ? '+' : ''}
                      {(row.similarityDelta * 100).toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-[#344054]">
                      {row.phase2.viewsPassed}/{row.phase2.viewsTotal}
                    </td>
                    <td className="px-4 py-3 text-[#344054]">
                      {Math.round(row.phase2.symmetryScore * 100)}%
                    </td>
                    <td className="px-4 py-3 text-[#344054]">
                      {row.phase2.triangles.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-[#344054]">
                      {row.phase2.isWatertight ? 'Yes' : 'No'}
                    </td>
                    <td className="px-4 py-3 text-[#344054]">
                      {formatBytes(row.phase1.byteSize)} → {formatBytes(row.phase2.byteSize)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

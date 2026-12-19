import { useState } from 'react';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import {
  computeLaplacianVariance,
  evaluateImageQuality,
  validateFileMeta,
  validateImageBuffer,
} from '../shared/validation.ts';
import {
  InvalidStateTransitionError,
  transitionJobStatus,
} from '../shared/jobStateMachine.ts';
import type { JobRecord } from '../shared/types.ts';

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

function runBrowserChecks(): CheckResult[] {
  const results: CheckResult[] = [];

  // 1. Unsupported extension
  const svgCheck = validateFileMeta('icon.svg', 'image/svg+xml', 1024);
  results.push({
    name: 'Reject unsupported file types',
    passed: !svgCheck.ok && svgCheck.errorCode === 'INVALID_FILE',
    detail: svgCheck.errorMessage || '',
  });

  // 2. Oversized file
  const hugeCheck = validateFileMeta('raw.png', 'image/png', 14 * 1024 * 1024, 10 * 1024 * 1024);
  results.push({
    name: 'Reject oversized uploads (>10 MB)',
    passed: !hugeCheck.ok && hugeCheck.errorCode === 'FILE_TOO_LARGE',
    detail: hugeCheck.errorMessage || '',
  });

  // 3. Spoofed magic bytes
  const spoofCheck = validateImageBuffer(
    'photo.png',
    'image/png',
    new TextEncoder().encode('<html>not an image</html>'),
  );
  results.push({
    name: 'Block spoofed non-image headers',
    passed: !spoofCheck.ok && spoofCheck.errorCode === 'INVALID_FILE',
    detail: spoofCheck.errorMessage || '',
  });

  // 4. Resolution & blur warnings
  const quality = evaluateImageQuality(200, 200, 40);
  const codes = quality.warnings.map((w) => w.code);
  results.push({
    name: 'Flag low-resolution and blurry photos',
    passed: quality.ok && codes.includes('VERY_LOW_RESOLUTION') && codes.includes('BLURRY_IMAGE'),
    detail: `${codes.length} warnings emitted (${codes.join(', ')})`,
  });

  // 5. Sharpness metric sanity
  const flatVar = computeLaplacianVariance(new Uint8Array(100).fill(128), 10, 10);
  results.push({
    name: 'Laplacian blur variance distinguishes flat images',
    passed: flatVar === 0,
    detail: `Flat buffer variance = ${flatVar}`,
  });

  // 6. Illegal job state transition blocked
  const baseJob: JobRecord = {
    id: 'job_check001',
    userId: 'check',
    fileName: 'sample.png',
    status: 'queued',
    stage: 'queued',
    progress: 5,
    queuePosition: 0,
    requestedModel: 'triposr',
    modelUsed: null,
    primaryModel: 'stabilityai/TripoSR',
    fallbackModel: 'TencentARC/InstantMesh',
    fallbackUsed: false,
    fallbackReason: null,
    storageMode: 'local',
    originalUrl: null,
    bgRemovedUrl: null,
    resultUrl: null,
    downloadUrl: null,
    warnings: [],
    inspection: null,
    stats: null,
    errorCode: null,
    errorMessage: null,
    events: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: null,
    durationMs: null,
    foregroundCoverage: null,
  };
  let blocked = false;
  try {
    transitionJobStatus(baseJob, 'done');
  } catch (err) {
    blocked = err instanceof InvalidStateTransitionError;
  }
  results.push({
    name: 'Block illegal job transition (queued -> done)',
    passed: blocked,
    detail: blocked ? 'InvalidStateTransitionError thrown as expected' : 'Transition was not blocked',
  });

  return results;
}

export function TestsView() {
  const [results, setResults] = useState<CheckResult[] | null>(null);

  return (
    <div className="mx-auto max-w-[1040px] px-6 py-8 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E7EC] pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
            Validation &amp; State Machine Checks
          </h1>
          <p className="mt-1.5 text-sm text-[#667085]">
            Run the shared validation and job lifecycle assertions directly in your browser, or execute <span className="font-mono text-xs text-[#344054]">npm test</span> / <span className="font-mono text-xs text-[#344054]">pytest</span>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setResults(runBrowserChecks())}
          className="inline-flex items-center gap-2 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white hover:bg-[#232732] whitespace-nowrap"
        >
          <Play className="h-3.5 w-3.5" />
          Run Checks
        </button>
      </div>

      {results && (
        <div className="mt-6 divide-y divide-[#ECEEF2] rounded-xl border border-[#E4E7EC] bg-[#FFFFFF]">
          {results.map((item) => (
            <div key={item.name} className="flex items-start gap-3 px-5 py-4">
              {item.passed ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#111318]">{item.name}</p>
                <p className="mt-0.5 font-mono text-xs text-[#667085]">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-8 grid gap-5 sm:grid-cols-2">
        <div className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-5">
          <h2 className="font-display text-sm font-semibold text-[#111318]">
            Node / TypeScript Test Suite
          </h2>
          <ul className="mt-3 space-y-2 font-mono text-xs text-[#475467]">
            <li>tests/validation.test.ts</li>
            <li>tests/jobStateMachine.test.ts</li>
            <li>tests/e2e.happyPath.test.ts</li>
          </ul>
          <p className="mt-3 text-xs leading-relaxed text-[#667085]">
            Tests happy path (upload, background removal, mocked Space call, binary GLB download), fallback model switch, Space quota exceeded, and invalid file headers.
          </p>
        </div>

        <div className="rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-5">
          <h2 className="font-display text-sm font-semibold text-[#111318]">
            FastAPI pytest Suite
          </h2>
          <ul className="mt-3 space-y-2 font-mono text-xs text-[#475467]">
            <li>api/tests/test_validation.py</li>
            <li>api/tests/test_job_state_machine.py</li>
            <li>api/tests/test_e2e_happy_path.py</li>
          </ul>
          <p className="mt-3 text-xs leading-relaxed text-[#667085]">
            Mirrors the validation rules, state machine guards, and mocked E2E happy path against the FastAPI application in <span className="font-mono">/api</span>.
          </p>
        </div>
      </div>
    </div>
  );
}

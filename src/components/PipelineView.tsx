import type { PublicAppConfig } from '../shared/types.ts';
import { formatBytes } from '../lib/api.ts';

interface PipelineViewProps {
  config: PublicAppConfig | null;
}

export function PipelineView({ config }: PipelineViewProps) {
  const rows = [
    {
      step: '01. Upload & Validation',
      summary:
        'Client and server verify MIME type, extension, magic-byte file signature, max size, resolution bounds, and Laplacian blur variance.',
      detail: `PNG / JPEG / WebP · max ${formatBytes(config?.maxUploadBytes ?? 10 * 1024 * 1024)} · warn < ${config?.minRecommendedResolution ?? 512}px`,
    },
    {
      step: '02. Per-User FIFO Queue',
      summary:
        'Redis-free in-memory scheduler guarantees one active job at a time per user. Additional submissions sit cleanly in queued state with live position tracking.',
      detail: 'POST /api/jobs (202) · GET /api/jobs/:id · 1 active / user',
    },
    {
      step: '03. Background Removal',
      summary:
        'Isolates the subject into a transparent RGBA PNG before 3D reconstruction. FastAPI reference backend uses rembg; live studio server uses border-seeded segmentation.',
      detail: 'Before/after cutout stored alongside GLB artifact',
    },
    {
      step: '04. Model Space & Fallback',
      summary:
        'Calls the configured primary model Space with a strict timeout. On timeout or Space error, automatically switches to the secondary fallback Space and notifies the UI.',
      detail: `${config?.primaryModelSpace ?? 'stabilityai/TripoSR'} → ${config?.fallbackModelSpace ?? 'TencentARC/InstantMesh'}`,
    },
    {
      step: '05. Storage Adapter',
      summary:
        'Uploads original PNG, background-removed PNG, and final binary GLB to Supabase Storage when configured, or safely confined local disk in development.',
      detail: `Active storage: ${config?.storageMode === 'supabase' ? 'Supabase Storage' : 'Local disk (./storage/jobs)'}`,
    },
  ];

  return (
    <div className="mx-auto max-w-[1040px] px-6 py-8 lg:px-8">
      <div className="border-b border-[#E4E7EC] pb-5">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
          Phase 1 Pipeline Architecture
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#667085]">
          The live studio runs on port 3000 with an Express API mirroring the FastAPI reference backend in <span className="font-mono text-xs text-[#344054]">/api</span>.
        </p>
      </div>

      <div className="divide-y divide-[#E4E7EC]">
        {rows.map((row) => (
          <div
            key={row.step}
            className="grid gap-3 py-6 md:grid-cols-[240px_1fr] md:gap-8"
          >
            <h2 className="font-display text-sm font-semibold text-[#111318]">
              {row.step}
            </h2>
            <div>
              <p className="text-sm leading-relaxed text-[#475467]">{row.summary}</p>
              <p className="mt-2 font-mono text-xs text-[#667085] tabular-nums">{row.detail}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-8 rounded-xl border border-[#E4E7EC] bg-[#FFFFFF] p-6">
        <h2 className="font-display text-sm font-semibold text-[#111318]">
          Repository Layout
        </h2>
        <dl className="mt-4 grid gap-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="font-mono font-medium text-[#111318]">/src &amp; /server</dt>
            <dd className="mt-1 leading-relaxed text-[#667085]">
              React 19 + React Three Fiber studio frontend, Express API, Sharp background removal, binary glTF 2.0 mesh builder, Gradio client with fallback, and Supabase/local storage.
            </dd>
          </div>
          <div>
            <dt className="font-mono font-medium text-[#111318]">/api</dt>
            <dd className="mt-1 leading-relaxed text-[#667085]">
              FastAPI service implementing POST /jobs, GET /jobs/&#123;id&#125;, rembg background removal, gradio_client Space calls with fallback, Supabase Storage, and pytest suite.
            </dd>
          </div>
          <div>
            <dt className="font-mono font-medium text-[#111318]">/tests</dt>
            <dd className="mt-1 leading-relaxed text-[#667085]">
              Node unit tests for validation and job state machine plus an E2E happy-path &amp; failure-path suite with mocked model calls.
            </dd>
          </div>
          <div>
            <dt className="font-mono font-medium text-[#111318]">Failure Paths Covered</dt>
            <dd className="mt-1 leading-relaxed text-[#667085]">
              Invalid file header, oversized file (&gt;10 MB), model timeout, Space quota exceeded (&ldquo;try again later&rdquo;), and automatic fallback model switch.
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

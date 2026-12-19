import { Download, Eye, Trash2 } from 'lucide-react';
import type { JobRecord } from '../shared/types.ts';
import { formatBytes } from '../lib/api.ts';

interface GalleryViewProps {
  jobs: JobRecord[];
  onOpenJob: (job: JobRecord) => void;
  onDeleteJob: (jobId: string) => void;
}

export function GalleryView({ jobs, onOpenJob, onDeleteJob }: GalleryViewProps) {
  return (
    <div className="mx-auto max-w-[1440px] px-6 py-8 lg:px-8">
      <div className="border-b border-[#E4E7EC] pb-5">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
          Generated Models
        </h1>
        <p className="mt-1 text-sm text-[#667085]">
          {jobs.length === 0
            ? 'Completed and failed jobs from this session will appear here.'
            : `${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'} tracked in your in-memory session queue.`}
        </p>
      </div>

      {jobs.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-[#CFD5DF] bg-[#FFFFFF] p-12 text-center">
          <p className="font-display text-base font-semibold text-[#111318]">No jobs yet</p>
          <p className="mt-1 text-sm text-[#667085]">
            Upload a PNG, JPEG, or WebP photo in the Studio to generate your first GLB mesh.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {jobs.map((job) => (
            <article
              key={job.id}
              className="flex flex-col overflow-hidden rounded-xl border border-[#E4E7EC] bg-[#FFFFFF]"
            >
              <div className="checkerboard-bg flex h-48 items-center justify-center border-b border-[#ECEEF2] p-4">
                {job.bgRemovedUrl || job.originalUrl ? (
                  <img
                    src={job.bgRemovedUrl || job.originalUrl || ''}
                    alt={job.fileName}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-[#667085]">No preview available</span>
                )}
              </div>

              <div className="flex flex-1 flex-col p-4">
                <h2 className="truncate font-display text-sm font-semibold text-[#111318]">
                  {job.fileName}
                </h2>
                <p className="mt-1 font-mono text-[11px] text-[#667085] tabular-nums">
                  {job.status} · {job.progress}% · {job.modelUsed || job.primaryModel}
                  {job.stats?.byteSize ? ` · ${formatBytes(job.stats.byteSize)}` : ''}
                </p>

                {job.errorMessage && (
                  <p className="mt-2 text-xs text-[#991B1B] line-clamp-2">{job.errorMessage}</p>
                )}

                <div className="mt-4 flex items-center gap-2 pt-2 border-t border-[#ECEEF2]">
                  <button
                    type="button"
                    onClick={() => onOpenJob(job)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#111318] px-3 py-2 text-xs font-medium text-white hover:bg-[#232732] whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Inspect
                  </button>

                  {job.downloadUrl && (
                    <a
                      href={job.downloadUrl}
                      download
                      className="inline-flex items-center justify-center rounded-lg border border-[#DCE1E8] bg-white px-3 py-2 text-xs font-medium text-[#344054] hover:bg-[#F8F9FB]"
                      title="Download GLB"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  )}

                  {job.status !== 'processing' && (
                    <button
                      type="button"
                      onClick={() => onDeleteJob(job.id)}
                      className="inline-flex items-center justify-center rounded-lg border border-[#DCE1E8] bg-white px-3 py-2 text-xs font-medium text-[#667085] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                      title="Delete job"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

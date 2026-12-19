import type { ErrorCode, JobRecord, JobStatus, PipelineStage } from './types.ts';

export const ALLOWED_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  queued: ['processing', 'failed'],
  processing: ['done', 'failed'],
  done: [],
  failed: [],
};

export class InvalidStateTransitionError extends Error {
  readonly from: JobStatus;
  readonly to: JobStatus;

  constructor(from: JobStatus, to: JobStatus) {
    super(`Invalid job status transition: ${from} -> ${to}`);
    this.name = 'InvalidStateTransitionError';
    this.from = from;
    this.to = to;
  }
}

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export interface TransitionPatch {
  stage?: PipelineStage;
  progress?: number;
  message?: string;
  queuePosition?: number;
  modelUsed?: string | null;
  fallbackUsed?: boolean;
  fallbackReason?: string | null;
  originalUrl?: string | null;
  bgRemovedUrl?: string | null;
  resultUrl?: string | null;
  downloadUrl?: string | null;
  foregroundCoverage?: number | null;
  errorCode?: ErrorCode | null;
  errorMessage?: string | null;
  now?: Date;
}

export function clampProgress(value: number, floor: number = 0): number {
  const bounded = Math.max(0, Math.min(100, Math.round(value)));
  return Math.max(floor, bounded);
}

/**
 * Transitions a job to a new lifecycle status while enforcing legal state edges
 * and monotonic progress updates. Returns a new JobRecord (immutable update).
 */
export function transitionJobStatus(
  job: JobRecord,
  nextStatus: JobStatus,
  patch: TransitionPatch = {},
): JobRecord {
  if (!canTransition(job.status, nextStatus)) {
    throw new InvalidStateTransitionError(job.status, nextStatus);
  }

  const nowDate = patch.now ?? new Date();
  const nowIso = nowDate.toISOString();

  let nextProgress = job.progress;
  if (typeof patch.progress === 'number') {
    nextProgress = clampProgress(patch.progress, job.progress);
  } else if (nextStatus === 'done') {
    nextProgress = 100;
  }

  const nextStage: PipelineStage =
    patch.stage ??
    (nextStatus === 'done'
      ? 'done'
      : nextStatus === 'failed'
        ? 'failed'
        : job.stage);

  const eventMessage =
    patch.message ??
    (nextStatus === 'processing'
      ? 'Started processing job.'
      : nextStatus === 'done'
        ? '3D model generated and ready.'
        : patch.errorMessage || 'Job failed.');

  const isTerminal = nextStatus === 'done' || nextStatus === 'failed';
  const durationMs = isTerminal
    ? Math.max(0, nowDate.getTime() - new Date(job.createdAt).getTime())
    : job.durationMs;

  return {
    ...job,
    status: nextStatus,
    stage: nextStage,
    progress: nextStatus === 'done' ? 100 : nextProgress,
    queuePosition: nextStatus === 'queued' ? (patch.queuePosition ?? job.queuePosition) : 0,
    modelUsed: patch.modelUsed !== undefined ? patch.modelUsed : job.modelUsed,
    fallbackUsed: patch.fallbackUsed !== undefined ? patch.fallbackUsed : job.fallbackUsed,
    fallbackReason: patch.fallbackReason !== undefined ? patch.fallbackReason : job.fallbackReason,
    originalUrl: patch.originalUrl !== undefined ? patch.originalUrl : job.originalUrl,
    bgRemovedUrl: patch.bgRemovedUrl !== undefined ? patch.bgRemovedUrl : job.bgRemovedUrl,
    resultUrl: patch.resultUrl !== undefined ? patch.resultUrl : job.resultUrl,
    downloadUrl: patch.downloadUrl !== undefined ? patch.downloadUrl : job.downloadUrl,
    foregroundCoverage:
      patch.foregroundCoverage !== undefined ? patch.foregroundCoverage : job.foregroundCoverage,
    errorCode: patch.errorCode !== undefined ? patch.errorCode : job.errorCode,
    errorMessage: patch.errorMessage !== undefined ? patch.errorMessage : job.errorMessage,
    events: [...job.events, { at: nowIso, stage: nextStage, message: eventMessage }],
    updatedAt: nowIso,
    completedAt: isTerminal ? nowIso : job.completedAt,
    durationMs,
  };
}

export function advanceJobProgress(
  job: JobRecord,
  stage: PipelineStage,
  progress: number,
  message: string,
  extra: Partial<
    Pick<
      JobRecord,
      | 'modelUsed'
      | 'fallbackUsed'
      | 'fallbackReason'
      | 'originalUrl'
      | 'bgRemovedUrl'
      | 'resultUrl'
      | 'downloadUrl'
      | 'stats'
      | 'foregroundCoverage'
      | 'warnings'
      | 'inspection'
      | 'storageMode'
    >
  > = {},
  now: Date = new Date(),
): JobRecord {
  if (job.status !== 'processing') {
    throw new InvalidStateTransitionError(job.status, 'processing');
  }
  const nowIso = now.toISOString();
  return {
    ...job,
    ...extra,
    stage,
    progress: clampProgress(progress, job.progress),
    events: [...job.events, { at: nowIso, stage, message }],
    updatedAt: nowIso,
  };
}

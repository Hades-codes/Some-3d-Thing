import type {
  ErrorCode,
  JobRecord,
  ModelChoice,
  PromptMode,
  PublicAppConfig,
  SimulateFailureMode,
} from '../shared/types.ts';

const USER_ID_KEY = 'forma3d_user_id';

export function getClientUserId(): string {
  try {
    const existing = window.localStorage.getItem(USER_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) {
      return existing;
    }
    const randomBytes = new Uint8Array(6);
    crypto.getRandomValues(randomBytes);
    const hex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const next = `usr_${hex}`;
    window.localStorage.setItem(USER_ID_KEY, next);
    return next;
  } catch {
    return 'local_studio_user';
  }
}

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;

  constructor(code: ErrorCode, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export async function fetchPublicConfig(): Promise<PublicAppConfig> {
  const res = await fetch('/api/config');
  if (!res.ok) {
    throw new ApiError('INTERNAL_ERROR', `Failed to load server configuration (HTTP ${res.status}).`, res.status);
  }
  return res.json() as Promise<PublicAppConfig>;
}

export async function fetchJobs(): Promise<JobRecord[]> {
  const res = await fetch('/api/jobs', {
    headers: { 'x-user-id': getClientUserId() },
  });
  if (!res.ok) {
    throw new ApiError('INTERNAL_ERROR', `Failed to load job history (HTTP ${res.status}).`, res.status);
  }
  const data = (await res.json().catch(() => ({ jobs: [] }))) as { jobs?: JobRecord[] };
  return Array.isArray(data.jobs) ? data.jobs : [];
}

export async function fetchJob(jobId: string): Promise<JobRecord> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    headers: { 'x-user-id': getClientUserId() },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { errorCode?: ErrorCode; message?: string };
    throw new ApiError(
      body.errorCode ?? 'INTERNAL_ERROR',
      body.message ?? 'Could not fetch job status.',
      res.status,
    );
  }
  return res.json() as Promise<JobRecord>;
}

export async function submitJob(params: {
  file: File;
  model: ModelChoice;
  promptMode?: PromptMode;
  textPrompt?: string;
  simulateFailure?: SimulateFailureMode;
}): Promise<{ jobId: string; job: JobRecord }> {
  const form = new FormData();
  form.append('image', params.file, params.file.name);
  form.append('model', params.model);
  if (params.promptMode) {
    form.append('promptMode', params.promptMode);
  }
  if (params.textPrompt && params.textPrompt.trim()) {
    form.append('textPrompt', params.textPrompt.trim());
  }
  if (params.simulateFailure && params.simulateFailure !== 'none') {
    form.append('simulateFailure', params.simulateFailure);
  }

  const res = await fetch('/api/jobs', {
    method: 'POST',
    headers: { 'x-user-id': getClientUserId() },
    body: form,
  });

  const body = (await res.json().catch(() => ({}))) as {
    jobId?: string;
    job?: JobRecord;
    errorCode?: ErrorCode;
    message?: string;
  };

  if (!res.ok || !body.jobId || !body.job) {
    throw new ApiError(
      body.errorCode ?? (res.status === 413 ? 'FILE_TOO_LARGE' : 'INVALID_FILE'),
      body.message ?? `Upload rejected by the server (HTTP ${res.status}).`,
      res.status,
    );
  }

  return { jobId: body.jobId, job: body.job };
}

export async function deleteJob(jobId: string): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
    headers: { 'x-user-id': getClientUserId() },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new ApiError('INTERNAL_ERROR', body.message ?? 'Failed to delete job.', res.status);
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

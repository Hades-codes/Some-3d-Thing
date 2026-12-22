import type {
  BenchmarkReport,
  CacheStats,
  ErrorCode,
  MeshQualityPreset,
  ModelChoice,
  MultiViewSession,
  ObjectTypePreset,
  PromptMode,
  ViewSlot,
} from '../shared/types.ts';
import type { MaterialEdit } from '../shared/materialPrompt.ts';
import { getClientUserId } from './api.ts';

export class MultiViewApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;

  constructor(code: ErrorCode, message: string, status: number) {
    super(message);
    this.name = 'MultiViewApiError';
    this.code = code;
    this.status = status;
  }
}

export async function createMultiViewSession(params: {
  files: Array<{ file: File; slot: ViewSlot }>;
  objectType: ObjectTypePreset;
  backHint: string;
  qualityPreset: MeshQualityPreset;
  model: ModelChoice;
  promptMode?: PromptMode;
  textPrompt?: string;
  seed?: number;
}): Promise<{ session: MultiViewSession; cacheStats: CacheStats }> {
  const form = new FormData();
  for (const item of params.files) {
    form.append('images', item.file, item.file.name);
  }
  form.append('slots', JSON.stringify(params.files.map((i) => i.slot)));
  form.append('objectType', params.objectType);
  form.append('backHint', params.backHint);
  form.append('qualityPreset', params.qualityPreset);
  form.append('model', params.model);
  form.append('promptMode', params.promptMode ?? 'faithful');
  if (params.textPrompt && params.textPrompt.trim()) {
    form.append('textPrompt', params.textPrompt.trim());
  }
  form.append('seed', String(params.seed ?? 42));

  const res = await fetch('/api/multiview/sessions', {
    method: 'POST',
    headers: { 'x-user-id': getClientUserId() },
    body: form,
  });
  const body = (await res.json().catch(() => ({}))) as {
    session?: MultiViewSession;
    cacheStats?: CacheStats;
    errorCode?: ErrorCode;
    message?: string;
  };
  if (!res.ok || !body.session) {
    const fallbackCode: ErrorCode =
      res.status === 413 ? 'FILE_TOO_LARGE' : res.status === 400 ? 'INVALID_FILE' : 'INTERNAL_ERROR';
    throw new MultiViewApiError(
      body.errorCode ?? fallbackCode,
      body.message || `Could not start multi-view session (HTTP ${res.status}).`,
      res.status,
    );
  }
  return {
    session: body.session,
    cacheStats: body.cacheStats ?? { entries: 0, hits: 0, misses: 0, hitRate: 0 },
  };
}

export async function approveView(
  sessionId: string,
  slot: ViewSlot,
): Promise<MultiViewSession> {
  const res = await fetch(
    `/api/multiview/sessions/${encodeURIComponent(sessionId)}/views/${slot}/approve`,
    { method: 'POST' },
  );
  const body = (await res.json().catch(() => ({}))) as { session?: MultiViewSession; message?: string };
  if (!res.ok || !body.session) throw new Error(body.message || `Failed to approve view (HTTP ${res.status}).`);
  return body.session;
}

export async function regenerateView(
  sessionId: string,
  slot: ViewSlot,
  promptHint?: string,
): Promise<MultiViewSession> {
  const res = await fetch(
    `/api/multiview/sessions/${encodeURIComponent(sessionId)}/views/${slot}/regenerate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ promptHint: promptHint ?? '' }),
    },
  );
  const body = (await res.json().catch(() => ({}))) as { session?: MultiViewSession; message?: string };
  if (!res.ok || !body.session) throw new Error(body.message || `Failed to regenerate view (HTTP ${res.status}).`);
  return body.session;
}

export async function buildCandidateModels(params: {
  sessionId: string;
  qualityPreset: MeshQualityPreset;
  skipReview?: boolean;
}): Promise<{ session: MultiViewSession; cacheStats: CacheStats }> {
  const res = await fetch(
    `/api/multiview/sessions/${encodeURIComponent(params.sessionId)}/build-candidates`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        qualityPreset: params.qualityPreset,
        skipReview: Boolean(params.skipReview),
      }),
    },
  );
  const body = (await res.json().catch(() => ({}))) as {
    session?: MultiViewSession;
    cacheStats?: CacheStats;
    message?: string;
  };
  if (!res.ok || !body.session) {
    throw new Error(body.message || `Failed to generate candidate models (HTTP ${res.status}).`);
  }
  return {
    session: body.session,
    cacheStats: body.cacheStats ?? { entries: 0, hits: 0, misses: 0, hitRate: 0 },
  };
}

export async function selectCandidate(
  sessionId: string,
  candidateId: string,
): Promise<MultiViewSession> {
  const res = await fetch(
    `/api/multiview/sessions/${encodeURIComponent(sessionId)}/select-candidate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidateId }),
    },
  );
  const body = (await res.json().catch(() => ({}))) as { session?: MultiViewSession; message?: string };
  if (!res.ok || !body.session) throw new Error(body.message || `Failed to select candidate (HTTP ${res.status}).`);
  return body.session;
}

export async function fetchCacheStats(): Promise<CacheStats> {
  const res = await fetch('/api/cache/stats');
  if (!res.ok) return { entries: 0, hits: 0, misses: 0, hitRate: 0 };
  return (await res.json().catch(() => ({ entries: 0, hits: 0, misses: 0, hitRate: 0 }))) as CacheStats;
}

export async function fetchLatestBenchmark(): Promise<BenchmarkReport | null> {
  const res = await fetch('/api/benchmark');
  if (!res.ok) return null;
  const body = (await res.json().catch(() => ({ report: null }))) as { report: BenchmarkReport | null };
  return body.report;
}

export async function runBenchmark(preset: MeshQualityPreset): Promise<BenchmarkReport> {
  const res = await fetch('/api/benchmark/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preset }),
  });
  const body = (await res.json().catch(() => ({}))) as { report?: BenchmarkReport; message?: string };
  if (!res.ok || !body.report) throw new Error(body.message || `Benchmark failed (HTTP ${res.status}).`);
  return body.report;
}

export interface RetextureApiResponse {
  ok: boolean;
  appliedEngine: 'viewer_pbr' | 'hunyuan_paint';
  hunyuanPaintEnabled: boolean;
  nonDestructive: boolean;
  materialEdit: MaterialEdit;
  notice: string;
}

export async function requestRetexture(
  prompt: string,
  engine: 'viewer_pbr' | 'hunyuan_paint',
): Promise<RetextureApiResponse> {
  const res = await fetch('/api/retexture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, engine }),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<RetextureApiResponse> & {
    message?: string;
  };
  if (!res.ok || !body.materialEdit) {
    throw new Error(body.message || 'Retexture request failed.');
  }
  return body as RetextureApiResponse;
}

import type { ModelChoice } from '../src/shared/types.ts';
import type { GpuProviderId, ServerConfig } from './config.ts';
import {
  ModelGenerationError,
  classifySpaceError,
  generate3DModel,
  type ModelRunResult,
  type SingleModelCaller,
} from './modelClient.ts';

export interface GpuProviderStatus {
  id: GpuProviderId;
  label: string;
  configured: boolean;
  available: boolean;
  endpointHost: string | null;
  kind: string;
  reason: string;
  latencyMs: number | null;
}

export interface GpuGenerate3DInput {
  bgRemovedPng: Buffer;
  requestedModel?: ModelChoice;
  timeoutMs?: number;
  promptHint?: string;
}

export interface GpuGenerate3DOutput extends ModelRunResult {
  providerUsed: GpuProviderId;
  failoverTrail: Array<{ providerId: GpuProviderId; reason: string }>;
}

export interface GpuGenerateViewsInput {
  sourcePng: Buffer;
  slots: Array<'back' | 'left' | 'right' | 'top'>;
  promptHint?: string;
  timeoutMs?: number;
}

export interface GpuGenerateViewsOutput {
  providerUsed: GpuProviderId;
  modelUsed: string;
  views: Partial<Record<'back' | 'left' | 'right' | 'top', Buffer>>;
  failoverTrail: Array<{ providerId: GpuProviderId; reason: string }>;
}

export interface GpuProvider {
  readonly id: GpuProviderId;
  readonly label: string;
  status(): Promise<GpuProviderStatus>;
  generate3D(input: GpuGenerate3DInput): Promise<Omit<GpuGenerate3DOutput, 'failoverTrail'>>;
  generateViews(input: GpuGenerateViewsInput): Promise<Omit<GpuGenerateViewsOutput, 'failoverTrail'>>;
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

export function validateWorkerEndpoint(
  rawUrl: string | null,
  options: { allowLocalHttp: boolean },
): { ok: true; url: URL } | { ok: false; reason: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return { ok: false, reason: 'Endpoint URL not configured.' };
  }
  try {
    const url = new URL(rawUrl.trim());
    if (url.protocol === 'https:') {
      return { ok: true, url };
    }
    if (url.protocol === 'http:' && options.allowLocalHttp && isLoopbackHost(url.hostname)) {
      return { ok: true, url };
    }
    return {
      ok: false,
      reason: 'Remote worker URLs must use HTTPS (HTTP is only permitted on localhost/127.0.0.1).',
    };
  } catch {
    return { ok: false, reason: 'Malformed worker URL.' };
  }
}

function isValidGlb(buf: Buffer): boolean {
  return buf.byteLength >= 12 && buf.readUInt32LE(0) === 0x46546c67;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Shared HTTP worker implementation used by both LocalGPU and RemoteWorker
 * (Kaggle / Colab / Modal / RunPod).
 */
async function probeHttpWorkerHealth(
  id: GpuProviderId,
  label: string,
  kind: string,
  rawUrl: string | null,
  apiKey: string | null,
  allowLocalHttp: boolean,
): Promise<GpuProviderStatus> {
  const check = validateWorkerEndpoint(rawUrl, { allowLocalHttp });
  if (!check.ok) {
    return {
      id,
      label,
      configured: false,
      available: false,
      endpointHost: null,
      kind,
      reason: check.reason,
      latencyMs: null,
    };
  }

  const start = Date.now();
  try {
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetchWithTimeout(`${check.url.origin}/health`, { headers }, 2500);
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        id,
        label,
        configured: true,
        available: false,
        endpointHost: check.url.host,
        kind,
        reason: `Health check returned HTTP ${res.status}.`,
        latencyMs,
      };
    }
    return {
      id,
      label,
      configured: true,
      available: true,
      endpointHost: check.url.host,
      kind,
      reason: 'Healthy and accepting jobs.',
      latencyMs,
    };
  } catch {
    return {
      id,
      label,
      configured: true,
      available: false,
      endpointHost: check.url.host,
      kind,
      reason: 'Worker unreachable or timed out.',
      latencyMs: Date.now() - start,
    };
  }
}

async function callHttpWorkerGenerate3D(params: {
  id: GpuProviderId;
  label: string;
  rawUrl: string | null;
  apiKey: string | null;
  allowLocalHttp: boolean;
  input: GpuGenerate3DInput;
  defaultTimeoutMs: number;
}): Promise<Omit<GpuGenerate3DOutput, 'failoverTrail'>> {
  const check = validateWorkerEndpoint(params.rawUrl, { allowLocalHttp: params.allowLocalHttp });
  if (!check.ok) {
    throw new ModelGenerationError('MODEL_FAILED', `${params.label}: ${check.reason}`, true);
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey) headers.Authorization = `Bearer ${params.apiKey}`;
  const res = await fetchWithTimeout(
    `${check.url.origin}/generate-3d`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        imageBase64: params.input.bgRemovedPng.toString('base64'),
        model: params.input.requestedModel ?? 'triposr',
        promptHint: params.input.promptHint ?? '',
      }),
    },
    params.input.timeoutMs ?? params.defaultTimeoutMs,
  );

  if (res.status === 429) {
    throw new ModelGenerationError('QUOTA_EXCEEDED', `${params.label} quota exceeded.`, true);
  }
  if (!res.ok) {
    throw new ModelGenerationError('MODEL_FAILED', `${params.label} returned HTTP ${res.status}.`, true);
  }

  const contentType = res.headers.get('content-type') ?? '';
  let glbBuffer: Buffer;
  let modelUsed = params.label;

  if (contentType.includes('application/json')) {
    const json = (await res.json()) as { glbBase64?: string; modelUsed?: string };
    if (!json.glbBase64) {
      throw new ModelGenerationError('MODEL_FAILED', `${params.label} JSON response missing glbBase64.`, true);
    }
    glbBuffer = Buffer.from(json.glbBase64, 'base64');
    if (json.modelUsed) modelUsed = json.modelUsed;
  } else {
    glbBuffer = Buffer.from(await res.arrayBuffer());
  }

  if (!isValidGlb(glbBuffer)) {
    throw new ModelGenerationError('MODEL_FAILED', `${params.label} returned an invalid GLB artifact.`, true);
  }

  return {
    providerUsed: params.id,
    glbBuffer,
    modelUsed,
    fallbackUsed: false,
    fallbackReason: null,
    stats: {
      vertices: 0,
      triangles: 0,
      byteSize: glbBuffer.byteLength,
      format: 'glb',
      width: 0,
      height: 0,
      depth: 0,
    },
  };
}

async function callHttpWorkerGenerateViews(params: {
  id: GpuProviderId;
  label: string;
  rawUrl: string | null;
  apiKey: string | null;
  allowLocalHttp: boolean;
  input: GpuGenerateViewsInput;
  defaultTimeoutMs: number;
}): Promise<Omit<GpuGenerateViewsOutput, 'failoverTrail'>> {
  const check = validateWorkerEndpoint(params.rawUrl, { allowLocalHttp: params.allowLocalHttp });
  if (!check.ok) {
    throw new ModelGenerationError('MODEL_FAILED', `${params.label}: ${check.reason}`, true);
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey) headers.Authorization = `Bearer ${params.apiKey}`;
  const res = await fetchWithTimeout(
    `${check.url.origin}/generate-views`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        imageBase64: params.input.sourcePng.toString('base64'),
        slots: params.input.slots,
        promptHint: params.input.promptHint ?? '',
      }),
    },
    params.input.timeoutMs ?? params.defaultTimeoutMs,
  );

  if (res.status === 429) {
    throw new ModelGenerationError('QUOTA_EXCEEDED', `${params.label} quota exceeded.`, true);
  }
  if (!res.ok) {
    throw new ModelGenerationError('MODEL_FAILED', `${params.label} returned HTTP ${res.status}.`, true);
  }

  const body = (await res.json()) as {
    modelUsed?: string;
    views?: Record<string, string>;
  };
  const views: Partial<Record<'back' | 'left' | 'right' | 'top', Buffer>> = {};
  for (const slot of params.input.slots) {
    const b64 = body.views?.[slot];
    if (typeof b64 === 'string' && b64.length > 0) {
      views[slot] = Buffer.from(b64, 'base64');
    }
  }
  if (Object.keys(views).length === 0) {
    throw new ModelGenerationError('MODEL_FAILED', `${params.label} returned no view images.`, true);
  }

  return {
    providerUsed: params.id,
    modelUsed: body.modelUsed || params.label,
    views,
  };
}

export function createLocalGpuProvider(config: ServerConfig): GpuProvider {
  return {
    id: 'local_gpu',
    label: 'Local GPU Worker',
    status: () =>
      probeHttpWorkerHealth(
        'local_gpu',
        'Local GPU Worker',
        'local',
        config.localGpuUrl,
        config.localGpuApiKey,
        true,
      ),
    generate3D: (input) =>
      callHttpWorkerGenerate3D({
        id: 'local_gpu',
        label: 'Local GPU Worker',
        rawUrl: config.localGpuUrl,
        apiKey: config.localGpuApiKey,
        allowLocalHttp: true,
        input,
        defaultTimeoutMs: config.modelTimeoutMs,
      }),
    generateViews: (input) =>
      callHttpWorkerGenerateViews({
        id: 'local_gpu',
        label: 'Local GPU Worker',
        rawUrl: config.localGpuUrl,
        apiKey: config.localGpuApiKey,
        allowLocalHttp: true,
        input,
        defaultTimeoutMs: config.modelTimeoutMs,
      }),
  };
}

export function createRemoteWorkerProvider(config: ServerConfig): GpuProvider {
  const kindLabel = config.remoteWorkerKind ? config.remoteWorkerKind.toUpperCase() : 'HTTP';
  return {
    id: 'remote_worker',
    label: `Remote GPU Worker (${kindLabel})`,
    status: () =>
      probeHttpWorkerHealth(
        'remote_worker',
        `Remote GPU Worker (${kindLabel})`,
        config.remoteWorkerKind || 'custom',
        config.remoteWorkerUrl,
        config.remoteWorkerToken,
        true,
      ),
    generate3D: (input) =>
      callHttpWorkerGenerate3D({
        id: 'remote_worker',
        label: `Remote GPU Worker (${kindLabel})`,
        rawUrl: config.remoteWorkerUrl,
        apiKey: config.remoteWorkerToken,
        allowLocalHttp: true,
        input,
        defaultTimeoutMs: config.modelTimeoutMs,
      }),
    generateViews: (input) =>
      callHttpWorkerGenerateViews({
        id: 'remote_worker',
        label: `Remote GPU Worker (${kindLabel})`,
        rawUrl: config.remoteWorkerUrl,
        apiKey: config.remoteWorkerToken,
        allowLocalHttp: true,
        input,
        defaultTimeoutMs: config.modelTimeoutMs,
      }),
  };
}

export function createHuggingFaceSpaceProvider(
  config: ServerConfig,
  spaceCaller?: SingleModelCaller,
): GpuProvider {
  return {
    id: 'hf_space',
    label: 'Hugging Face Spaces (Public Fallback)',
    async status(): Promise<GpuProviderStatus> {
      return {
        id: 'hf_space',
        label: 'Hugging Face Spaces (Public Fallback)',
        configured: Boolean(config.primaryModelSpace || config.fallbackModelSpace),
        available: true,
        endpointHost: config.primaryModelSpace,
        kind: config.hfToken ? 'authenticated' : 'public_free_tier',
        reason: config.hfToken
          ? 'HF_TOKEN configured for higher priority.'
          : 'Public free-tier fallback ready.',
        latencyMs: null,
      };
    },
    async generate3D(input) {
      const result = await generate3DModel({
        config,
        requestedModel: input.requestedModel ?? 'triposr',
        bgRemovedPng: input.bgRemovedPng,
        simulateFailure: 'none',
        spaceCaller,
      });
      return {
        ...result,
        providerUsed: 'hf_space',
      };
    },
    async generateViews() {
      throw new ModelGenerationError(
        'MODEL_FAILED',
        'Multi-view synthesis via Hugging Face Spaces runs through the Phase 2 Space chain.',
        true,
      );
    },
  };
}

export class GpuProviderOrchestrator {
  private readonly providers = new Map<GpuProviderId, GpuProvider>();

  constructor(
    private readonly order: GpuProviderId[],
    list: GpuProvider[],
  ) {
    for (const p of list) {
      this.providers.set(p.id, p);
    }
  }

  public getOrder(): GpuProviderId[] {
    return [...this.order];
  }

  public async status(): Promise<GpuProviderStatus[]> {
    const ordered = this.order
      .map((id) => this.providers.get(id))
      .filter((p): p is GpuProvider => Boolean(p));
    return Promise.all(ordered.map((p) => p.status()));
  }

  public async generate3D(
    input: GpuGenerate3DInput,
    options?: {
      preferredOrder?: GpuProviderId[];
      onFailover?: (from: GpuProviderId, to: GpuProviderId, reason: string) => void;
    },
  ): Promise<GpuGenerate3DOutput> {
    const chain = (options?.preferredOrder ?? this.order).filter((id) => this.providers.has(id));
    const failoverTrail: Array<{ providerId: GpuProviderId; reason: string }> = [];

    for (let i = 0; i < chain.length; i += 1) {
      const id = chain[i];
      const provider = this.providers.get(id)!;
      try {
        const result = await provider.generate3D(input);
        return {
          ...result,
          fallbackUsed: failoverTrail.length > 0 || result.fallbackUsed,
          fallbackReason:
            failoverTrail.length > 0
              ? failoverTrail.map((f) => `${f.providerId}: ${f.reason}`).join('; ')
              : result.fallbackReason,
          failoverTrail,
        };
      } catch (err) {
        const classified = classifySpaceError(err);
        failoverTrail.push({ providerId: id, reason: classified.message });
        const nextId = chain[i + 1];
        if (nextId) {
          options?.onFailover?.(id, nextId, classified.message);
        }
      }
    }

    throw new ModelGenerationError(
      'QUOTA_EXCEEDED',
      `All configured GPU providers failed (${failoverTrail.map((f) => `${f.providerId}: ${f.reason}`).join(' | ')}).`,
      true,
    );
  }

  public async generateViews(
    input: GpuGenerateViewsInput,
    options?: {
      preferredOrder?: GpuProviderId[];
      onFailover?: (from: GpuProviderId, to: GpuProviderId, reason: string) => void;
    },
  ): Promise<GpuGenerateViewsOutput> {
    const chain = (options?.preferredOrder ?? this.order).filter((id) => this.providers.has(id));
    const failoverTrail: Array<{ providerId: GpuProviderId; reason: string }> = [];

    for (let i = 0; i < chain.length; i += 1) {
      const id = chain[i];
      const provider = this.providers.get(id)!;
      try {
        const result = await provider.generateViews(input);
        return { ...result, failoverTrail };
      } catch (err) {
        const classified = classifySpaceError(err);
        failoverTrail.push({ providerId: id, reason: classified.message });
        const nextId = chain[i + 1];
        if (nextId) {
          options?.onFailover?.(id, nextId, classified.message);
        }
      }
    }

    throw new ModelGenerationError(
      'MODEL_FAILED',
      `All GPU providers failed view synthesis (${failoverTrail.map((f) => `${f.providerId}: ${f.reason}`).join(' | ')}).`,
      true,
    );
  }
}

export function createDefaultGpuOrchestrator(
  config: ServerConfig,
  spaceCaller?: SingleModelCaller,
): GpuProviderOrchestrator {
  return new GpuProviderOrchestrator(config.gpuProviderOrder, [
    createLocalGpuProvider(config),
    createRemoteWorkerProvider(config),
    createHuggingFaceSpaceProvider(config, spaceCaller),
  ]);
}

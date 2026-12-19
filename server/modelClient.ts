import { Client } from '@gradio/client';
import type { ErrorCode, ModelChoice, SimulateFailureMode } from '../src/shared/types.ts';
import type { ServerConfig } from './config.ts';
import { buildGlbFromCutout } from './glbBuilder.ts';

export class ModelGenerationError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable = true) {
    super(message);
    this.name = 'ModelGenerationError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface ModelRunResult {
  glbBuffer: Buffer;
  modelUsed: string;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  stats: {
    vertices: number;
    triangles: number;
    byteSize: number;
    format: 'glb';
    width: number;
    height: number;
    depth: number;
  };
}

export type SingleModelCaller = (
  spaceName: string,
  bgRemovedPng: Buffer,
  timeoutMs: number,
  hfToken: string | null,
) => Promise<Buffer>;

export function classifySpaceError(err: unknown): ModelGenerationError {
  if (err instanceof ModelGenerationError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (
    lower.includes('quota') ||
    lower.includes('zerogpu') ||
    lower.includes('rate limit') ||
    lower.includes('429') ||
    lower.includes('too many requests') ||
    lower.includes('exceeded')
  ) {
    return new ModelGenerationError(
      'QUOTA_EXCEEDED',
      'Space quota exceeded — please try again later.',
      false,
    );
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('abort') ||
    lower.includes('deadline')
  ) {
    return new ModelGenerationError(
      'MODEL_TIMEOUT',
      'The 3D model Space timed out while generating your mesh. Please try again.',
      true,
    );
  }

  return new ModelGenerationError(
    'MODEL_FAILED',
    `The 3D model Space is currently unavailable (${raw.slice(0, 140)}).`,
    true,
  );
}

function extractGlbUrlFromGradioData(data: unknown): string | null {
  if (!Array.isArray(data)) return null;
  for (const item of data) {
    if (typeof item === 'string' && (item.includes('.glb') || item.startsWith('http'))) {
      return item;
    }
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      if (typeof record.url === 'string' && record.url.startsWith('http')) {
        return record.url;
      }
      if (record.value && typeof record.value === 'object') {
        const val = record.value as Record<string, unknown>;
        if (typeof val.url === 'string' && val.url.startsWith('http')) {
          return val.url;
        }
      }
    }
  }
  return null;
}

function isAllowedHfDownloadUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith('.hf.space') ||
      host.endsWith('.huggingface.co') ||
      host === 'huggingface.co'
    );
  } catch {
    return false;
  }
}

export const defaultGradioCaller: SingleModelCaller = async (
  spaceName,
  bgRemovedPng,
  timeoutMs,
  hfToken,
) => {
  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      reject(new ModelGenerationError(
        'MODEL_TIMEOUT',
        `Space "${spaceName}" timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        true,
      ));
    }, timeoutMs);
    timer.unref?.();
  });

  const invoke = async (): Promise<Buffer> => {
    const connectOpts = hfToken ? { token: hfToken as `hf_${string}` } : undefined;
    const client = await Client.connect(spaceName, connectOpts);
    const inputBlob = new Blob([new Uint8Array(bgRemovedPng)], { type: 'image/png' });

    const endpointCandidates = ['/generate', '/predict', '/run'];
    let lastError: unknown = null;
    for (const endpoint of endpointCandidates) {
      try {
        const result = await client.predict(endpoint, [inputBlob]);
        const glbUrl = extractGlbUrlFromGradioData((result as { data?: unknown }).data);
        if (!glbUrl || !isAllowedHfDownloadUrl(glbUrl)) {
          throw new Error('Model Space did not return a downloadable GLB artifact.');
        }
        const headers: Record<string, string> = {};
        if (hfToken) headers.Authorization = `Bearer ${hfToken}`;
        const res = await fetch(glbUrl, { headers });
        if (!res.ok) {
          throw new Error(`Failed to fetch generated GLB (${res.status}).`);
        }
        const arr = await res.arrayBuffer();
        const buf = Buffer.from(arr);
        if (buf.byteLength < 12 || buf.readUInt32LE(0) !== 0x46546c67) {
          throw new Error('Downloaded artifact is not a valid binary GLB file.');
        }
        return buf;
      } catch (err) {
        lastError = err;
        const classified = classifySpaceError(err);
        if (classified.code === 'QUOTA_EXCEEDED' || classified.code === 'MODEL_TIMEOUT') {
          throw classified;
        }
      }
    }
    throw classifySpaceError(lastError);
  };

  return Promise.race([invoke(), timeoutPromise]);
};

export interface GenerateModelOptions {
  config: ServerConfig;
  requestedModel: ModelChoice;
  bgRemovedPng: Buffer;
  simulateFailure: SimulateFailureMode;
  onFallbackSwitch?: (fromModel: string, toModel: string, reason: string) => void;
  spaceCaller?: SingleModelCaller;
}

export async function generate3DModel(options: GenerateModelOptions): Promise<ModelRunResult> {
  const {
    config,
    requestedModel,
    bgRemovedPng,
    simulateFailure,
    onFallbackSwitch,
    spaceCaller = defaultGradioCaller,
  } = options;

  // Resolve primary and fallback spaces from config based on user selection
  const primarySpace =
    requestedModel === 'instantmesh'
      ? config.fallbackModelSpace
      : config.primaryModelSpace;
  const fallbackSpace =
    requestedModel === 'instantmesh'
      ? config.primaryModelSpace
      : config.fallbackModelSpace;

  // Failure-path simulation modes (used to test and verify every required error state)
  if (simulateFailure === 'model_timeout') {
    await new Promise((r) => setTimeout(r, 650));
    throw new ModelGenerationError(
      'MODEL_TIMEOUT',
      `Model Space "${primarySpace}" timed out while reconstructing the 3D mesh. Try again or switch to the Local Relief engine.`,
      true,
    );
  }

  if (simulateFailure === 'quota_exceeded') {
    await new Promise((r) => setTimeout(r, 450));
    throw new ModelGenerationError(
      'QUOTA_EXCEEDED',
      'Space quota exceeded — please try again later.',
      false,
    );
  }

  if (simulateFailure === 'fallback_switch') {
    const reason = `Primary Space (${primarySpace}) returned a transient capacity error.`;
    await new Promise((r) => setTimeout(r, 450));
    onFallbackSwitch?.(primarySpace, fallbackSpace, reason);
    await new Promise((r) => setTimeout(r, 450));
    const built = await buildGlbFromCutout(bgRemovedPng);
    return {
      glbBuffer: built.glbBuffer,
      modelUsed: `${fallbackSpace} (fallback)`,
      fallbackUsed: true,
      fallbackReason: reason,
      stats: built.stats,
    };
  }

  if (requestedModel === 'local_relief') {
    const built = await buildGlbFromCutout(bgRemovedPng);
    return {
      glbBuffer: built.glbBuffer,
      modelUsed: 'Local Relief Mesh Engine',
      fallbackUsed: false,
      fallbackReason: null,
      stats: built.stats,
    };
  }

  // Real Gradio Space pipeline: Primary -> automatic fallback to Secondary
  try {
    const glbBuffer = await spaceCaller(
      primarySpace,
      bgRemovedPng,
      config.modelTimeoutMs,
      config.hfToken,
    );
    return {
      glbBuffer,
      modelUsed: primarySpace,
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
  } catch (primaryErr) {
    const firstFailure = classifySpaceError(primaryErr);

    // Notify queue/UI that we are switching to the fallback model Space
    onFallbackSwitch?.(primarySpace, fallbackSpace, firstFailure.message);

    try {
      const glbBuffer = await spaceCaller(
        fallbackSpace,
        bgRemovedPng,
        config.modelTimeoutMs,
        config.hfToken,
      );
      return {
        glbBuffer,
        modelUsed: fallbackSpace,
        fallbackUsed: true,
        fallbackReason: firstFailure.message,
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
    } catch (secondaryErr) {
      const secondFailure = classifySpaceError(secondaryErr);
      if (firstFailure.code === 'QUOTA_EXCEEDED' || secondFailure.code === 'QUOTA_EXCEEDED') {
        throw new ModelGenerationError(
          'QUOTA_EXCEEDED',
          'Space quota exceeded — please try again later.',
          false,
        );
      }
      if (firstFailure.code === 'MODEL_TIMEOUT' && secondFailure.code === 'MODEL_TIMEOUT') {
        throw new ModelGenerationError(
          'MODEL_TIMEOUT',
          'Both primary and fallback 3D model Spaces timed out. Please try again later or use Local Relief.',
          true,
        );
      }
      throw new ModelGenerationError(
        secondFailure.code,
        `${primarySpace} failed (${firstFailure.message}) and fallback ${fallbackSpace} also failed (${secondFailure.message})`,
        true,
      );
    }
  }
}

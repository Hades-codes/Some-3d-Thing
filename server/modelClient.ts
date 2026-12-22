import { Client } from '@gradio/client';
import type { ErrorCode, ModelChoice, SimulateFailureMode } from '../src/shared/types.ts';
import type { ServerConfig } from './config.ts';
import { buildGlbFromCutout } from './glbBuilder.ts';
import { generateParametricBlueprintFromImage } from './parametricVision.ts';
import { buildGlbFromParametricBlueprint } from './parametricGlbBuilder.ts';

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
      'Public Hugging Face ZeroGPU quota is exhausted. Add a free HF_TOKEN from https://huggingface.co/settings/tokens to your .env file for cloud Neural 3D, or use AI 3D Pro.',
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

function extractCandidateUrl(item: unknown): string | null {
  if (typeof item === 'string' && item.startsWith('http')) {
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
  return null;
}

export function extractGlbUrlFromGradioData(data: unknown): string | null {
  if (!Array.isArray(data)) return null;
  // Pass 1: explicitly prefer .glb artifacts (e.g. InstantMesh /make3d returns [obj, glb])
  for (const item of data) {
    const url = extractCandidateUrl(item);
    if (url && /\.glb(?:[?#]|$)/i.test(url)) {
      return url;
    }
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      const pathHint = typeof record.path === 'string' ? record.path : '';
      const origHint = typeof record.orig_name === 'string' ? record.orig_name : '';
      if (url && (/\.glb$/i.test(pathHint) || /\.glb$/i.test(origHint))) {
        return url;
      }
    }
  }
  // Pass 2: accept any other http URL that is not clearly a non-GLB mesh format
  for (const item of data) {
    const url = extractCandidateUrl(item);
    if (url && !/\.(?:obj|ply|stl|png|jpg|jpeg|webp)(?:[?#]|$)/i.test(url)) {
      return url;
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

export type GradioExecutionPlan =
  | { kind: 'hunyuan3d_pipeline' }
  | { kind: 'instantmesh_pipeline' }
  | { kind: 'triposr_pipeline' }
  | { kind: 'single_endpoint'; endpoint: string }
  | { kind: 'unsupported'; availableEndpoints: string[] };

export function resolveGradioExecutionPlan(namedEndpoints: string[]): GradioExecutionPlan {
  const available = new Set(namedEndpoints);
  if (available.has('/generation_all') || available.has('/shape_generation')) {
    return { kind: 'hunyuan3d_pipeline' };
  }
  if (
    available.has('/preprocess') &&
    available.has('/generate_mvs') &&
    available.has('/make3d')
  ) {
    return { kind: 'instantmesh_pipeline' };
  }
  if (available.has('/preprocess') && available.has('/generate')) {
    return { kind: 'triposr_pipeline' };
  }
  for (const candidate of ['/generate', '/predict', '/run']) {
    if (available.has(candidate)) {
      return { kind: 'single_endpoint', endpoint: candidate };
    }
  }
  return { kind: 'unsupported', availableEndpoints: namedEndpoints };
}

async function fetchAndVerifyGlb(glbUrl: string, hfToken: string | null): Promise<Buffer> {
  if (!isAllowedHfDownloadUrl(glbUrl)) {
    throw new Error('Model Space returned a disallowed or non-HTTPS artifact URL.');
  }
  const headers: Record<string, string> = {};
  if (hfToken) headers.Authorization = `Bearer ${hfToken}`;
  const res = await fetch(glbUrl, { headers });
  if (!res.ok) {
    throw new Error(`Failed to fetch generated GLB (${res.status}).`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength < 12 || buf.readUInt32LE(0) !== 0x46546c67) {
    throw new Error('Downloaded artifact is not a valid binary GLB file.');
  }
  return buf;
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

    let namedEndpoints: string[] = [];
    try {
      const api = await client.view_api();
      namedEndpoints = Object.keys(api?.named_endpoints ?? {});
    } catch {
      namedEndpoints = [];
    }

    const plan = resolveGradioExecutionPlan(namedEndpoints);
    if (plan.kind === 'unsupported') {
      const list = plan.availableEndpoints.length > 0
        ? plan.availableEndpoints.join(', ')
        : 'none reported';
      throw new ModelGenerationError(
        'MODEL_FAILED',
        `Space "${spaceName}" does not expose a supported 3D endpoint (available: ${list}).`,
        true,
      );
    }

    try {
      let rawData: unknown;

      if (plan.kind === 'hunyuan3d_pipeline') {
        // Verified tencent/Hunyuan3D-2 Gradio schema: returns [white_glb, textured_glb, html, stats, seed]
        const useFull = namedEndpoints.includes('/generation_all');
        const endpoint = useFull ? '/generation_all' : '/shape_generation';
        const genResult = await client.predict(endpoint, {
          caption: null,
          image: inputBlob,
          mv_image_front: null,
          mv_image_back: null,
          mv_image_left: null,
          mv_image_right: null,
          steps: 30,
          guidance_scale: 5,
          seed: 42,
          octree_resolution: 256,
          check_box_rembg: true,
          num_chunks: 8000,
          randomize_seed: false,
        });
        rawData = (genResult as { data?: unknown }).data;
      } else if (plan.kind === 'instantmesh_pipeline') {
        // Exact 3-step TencentARC/InstantMesh workflow: /preprocess -> /generate_mvs -> /make3d
        const preprocessed = await client.predict('/preprocess', {
          input_image: inputBlob,
          do_remove_background: false,
        });
        const processedItem = Array.isArray(preprocessed?.data) ? preprocessed.data[0] : undefined;
        const mvsInput = processedItem ?? inputBlob;
        await client.predict('/generate_mvs', {
          input_image: mvsInput,
          sample_steps: 75,
          sample_seed: 42,
        });
        const meshResult = await client.predict('/make3d', {});
        rawData = (meshResult as { data?: unknown }).data;
      } else if (plan.kind === 'triposr_pipeline') {
        const preprocessed = await client.predict('/preprocess', {
          input_image: inputBlob,
          do_remove_background: false,
        });
        const processedItem = Array.isArray(preprocessed?.data) ? preprocessed.data[0] : undefined;
        const genResult = await client.predict('/generate', {
          processed_image: processedItem ?? inputBlob,
        });
        rawData = (genResult as { data?: unknown }).data;
      } else {
        const result = await client.predict(plan.endpoint, [inputBlob]);
        rawData = (result as { data?: unknown }).data;
      }

      const glbUrl = extractGlbUrlFromGradioData(rawData);
      if (!glbUrl) {
        throw new Error('Model Space did not return a downloadable GLB artifact.');
      }
      return await fetchAndVerifyGlb(glbUrl, hfToken);
    } catch (err) {
      throw classifySpaceError(err);
    }
  };

  return Promise.race([invoke(), timeoutPromise]);
};

export interface GenerateModelOptions {
  config: ServerConfig;
  requestedModel: ModelChoice;
  bgRemovedPng: Buffer;
  originalPng?: Buffer;
  objectType?: string;
  userHint?: string;
  simulateFailure: SimulateFailureMode;
  onFallbackSwitch?: (fromModel: string, toModel: string, reason: string) => void;
  spaceCaller?: SingleModelCaller;
}

export async function generate3DModel(options: GenerateModelOptions): Promise<ModelRunResult> {
  const {
    config,
    requestedModel,
    bgRemovedPng,
    originalPng,
    objectType,
    userHint,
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

  if (requestedModel === 'parametric_ai') {
    try {
      const { blueprint, modelUsed } = await generateParametricBlueprintFromImage({
        imageBuffer: originalPng ?? bgRemovedPng,
        objectType,
        userHint,
      });
      const built = await buildGlbFromParametricBlueprint(blueprint, {
        preset: 'high',
        bgRemovedPng,
      });
      const projTag = built.photoProjection?.applied ? ' + Photo Baked' : '';
      return {
        glbBuffer: built.glbBuffer,
        modelUsed: `AI 3D Pro (${modelUsed}, ${built.partCount} parts${projTag})`,
        fallbackUsed: false,
        fallbackReason: null,
        stats: built.stats,
      };
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : 'AI Parametric 3D Vision is unavailable right now.';
      onFallbackSwitch?.('AI Parametric 3D Studio', 'Smooth Contour Mesh Engine', reason);
      const built = await buildGlbFromCutout(bgRemovedPng);
      return {
        glbBuffer: built.glbBuffer,
        modelUsed: 'Smooth Contour Mesh Engine (fallback)',
        fallbackUsed: true,
        fallbackReason: reason,
        stats: built.stats,
      };
    }
  }

  if (requestedModel === 'local_relief') {
    const built = await buildGlbFromCutout(bgRemovedPng);
    return {
      glbBuffer: built.glbBuffer,
      modelUsed: 'Photo Relief (2.5D Preview)',
      fallbackUsed: false,
      fallbackReason: null,
      stats: built.stats,
    };
  }

  // Pass crisp original photo to Hunyuan3D-2 (it has built-in high-quality rembg) or cutout to others
  const primaryInput = primarySpace.toLowerCase().includes('hunyuan')
    ? (originalPng ?? bgRemovedPng)
    : bgRemovedPng;
  const fallbackInput = fallbackSpace.toLowerCase().includes('hunyuan')
    ? (originalPng ?? bgRemovedPng)
    : bgRemovedPng;

  // Real Gradio Space pipeline: Primary -> automatic fallback to Secondary
  try {
    const glbBuffer = await spaceCaller(
      primarySpace,
      primaryInput,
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
        fallbackInput,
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

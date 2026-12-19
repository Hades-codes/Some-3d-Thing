import path from 'path';
import dotenv from 'dotenv';
import {
  ALLOWED_EXTENSIONS,
  ALLOWED_MIME_TYPES,
  BLUR_VARIANCE_THRESHOLD,
  LOW_RESOLUTION_THRESHOLD,
  MAX_UPLOAD_BYTES,
} from '../src/shared/validation.ts';
import type { PublicAppConfig } from '../src/shared/types.ts';

dotenv.config();

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const DEFAULT_MULTIVIEW_CHAIN = [
  'sudo-ai/zero123plus-v1.2',
  'huanngzh/MV-Adapter',
  'pengHTYX/Era3D',
  'tencent/Hunyuan3D-2mv',
];

export type GpuProviderId = 'local_gpu' | 'remote_worker' | 'hf_space';

export const DEFAULT_GPU_PROVIDER_ORDER: GpuProviderId[] = [
  'local_gpu',
  'remote_worker',
  'hf_space',
];

export interface ServerConfig {
  port: number;
  primaryModelSpace: string;
  fallbackModelSpace: string;
  multiviewModelChain: string[];
  hunyuanPaintEnabled: boolean;
  modelTimeoutMs: number;
  hfToken: string | null;
  supabaseUrl: string | null;
  supabaseServiceRoleKey: string | null;
  supabaseStorageBucket: string;
  localStorageDir: string;
  maxUploadBytes: number;
  gpuProviderOrder: GpuProviderId[];
  localGpuUrl: string | null;
  localGpuApiKey: string | null;
  remoteWorkerUrl: string | null;
  remoteWorkerToken: string | null;
  remoteWorkerKind: string;
  ownerEmails: string[];
  ownerApiKey: string | null;
}

function parseGpuOrder(raw: string | undefined): GpuProviderId[] {
  const valid = new Set<GpuProviderId>(['local_gpu', 'remote_worker', 'hf_space']);
  const parsed = (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase() as GpuProviderId)
    .filter((s) => valid.has(s));
  return parsed.length > 0 ? [...new Set(parsed)] : [...DEFAULT_GPU_PROVIDER_ORDER];
}

export function loadServerConfig(): ServerConfig {
  const supabaseUrl = process.env.SUPABASE_URL?.trim() || null;
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null;
  const hfToken = process.env.HF_TOKEN?.trim() || null;
  const customChain = process.env.MULTIVIEW_MODEL_CHAIN?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ownerEmails = (process.env.OWNER_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return {
    port: parsePositiveInt(process.env.PORT, 3000),
    primaryModelSpace: process.env.PRIMARY_MODEL_SPACE?.trim() || 'stabilityai/TripoSR',
    fallbackModelSpace: process.env.FALLBACK_MODEL_SPACE?.trim() || 'TencentARC/InstantMesh',
    multiviewModelChain:
      customChain && customChain.length > 0 ? customChain : DEFAULT_MULTIVIEW_CHAIN,
    hunyuanPaintEnabled: process.env.HUNYUAN_PAINT_ENABLED === 'true',
    modelTimeoutMs: parsePositiveInt(process.env.MODEL_TIMEOUT_MS, 60000),
    hfToken,
    supabaseUrl,
    supabaseServiceRoleKey,
    supabaseStorageBucket: process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'models-glb',
    localStorageDir: path.resolve(process.cwd(), 'storage', 'jobs'),
    maxUploadBytes: parsePositiveInt(process.env.MAX_UPLOAD_BYTES, MAX_UPLOAD_BYTES),
    gpuProviderOrder: parseGpuOrder(process.env.GPU_PROVIDER_ORDER),
    localGpuUrl: process.env.LOCAL_GPU_URL?.trim() || null,
    localGpuApiKey: process.env.LOCAL_GPU_API_KEY?.trim() || null,
    remoteWorkerUrl: process.env.REMOTE_WORKER_URL?.trim() || null,
    remoteWorkerToken: process.env.REMOTE_WORKER_TOKEN?.trim() || null,
    remoteWorkerKind: process.env.REMOTE_WORKER_KIND?.trim().toLowerCase() || 'custom',
    ownerEmails,
    ownerApiKey: process.env.OWNER_API_KEY?.trim() || null,
  };
}

export function toPublicConfig(config: ServerConfig): PublicAppConfig {
  return {
    primaryModelSpace: config.primaryModelSpace,
    fallbackModelSpace: config.fallbackModelSpace,
    multiviewModelChain: [...config.multiviewModelChain],
    hunyuanPaintEnabled: config.hunyuanPaintEnabled,
    maxUploadBytes: config.maxUploadBytes,
    allowedMimeTypes: [...ALLOWED_MIME_TYPES],
    allowedExtensions: [...ALLOWED_EXTENSIONS],
    storageMode:
      config.supabaseUrl && config.supabaseServiceRoleKey ? 'supabase' : 'local',
    modelTimeoutMs: config.modelTimeoutMs,
    minRecommendedResolution: LOW_RESOLUTION_THRESHOLD,
    blurThreshold: BLUR_VARIANCE_THRESHOLD,
  };
}

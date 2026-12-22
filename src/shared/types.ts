export type JobStatus = 'queued' | 'processing' | 'done' | 'failed';

export type PipelineStage =
  | 'queued'
  | 'validating'
  | 'removing_background'
  | 'generating_views'
  | 'reviewing_views'
  | 'generating_model'
  | 'switching_fallback'
  | 'post_processing'
  | 'storing_result'
  | 'done'
  | 'failed';

export type ModelChoice = 'parametric_ai' | 'local_relief' | 'hunyuan3d' | 'triposr' | 'instantmesh';

export type PromptMode = 'faithful' | 'creative';

export type ObjectTypePreset = 'product' | 'character' | 'vehicle' | 'furniture' | 'logo';

export type MeshQualityPreset = 'draft' | 'standard' | 'high';

export type ExportFormat = 'glb' | 'obj' | 'stl' | 'usdz';

export type ViewSlot = 'front' | 'left' | 'right' | 'back' | 'three_quarter';

export type ViewSource = 'user' | 'ai_estimated' | 'symmetry_mirrored';

export type SimulateFailureMode =
  | 'none'
  | 'invalid_file'
  | 'huge_file'
  | 'model_timeout'
  | 'quota_exceeded'
  | 'fallback_switch';

export type ErrorCode =
  | 'INVALID_FILE'
  | 'FILE_TOO_LARGE'
  | 'MODEL_TIMEOUT'
  | 'QUOTA_EXCEEDED'
  | 'MODEL_FAILED'
  | 'STORAGE_FAILED'
  | 'INTERNAL_ERROR';

export type LightingPreset = 'studio' | 'showroom' | 'clay' | 'nocturne';

export interface ValidationWarning {
  code: 'LOW_RESOLUTION' | 'VERY_LOW_RESOLUTION' | 'BLURRY_IMAGE' | 'HIGH_ASPECT_RATIO';
  message: string;
}

export interface ImageInspection {
  width: number;
  height: number;
  format: 'png' | 'jpeg' | 'webp';
  sizeBytes: number;
  sharpnessScore: number;
  warnings: ValidationWarning[];
}

export interface ModelStats {
  vertices: number;
  triangles: number;
  byteSize: number;
  format: 'glb';
  width: number;
  height: number;
  depth: number;
}

export interface ViewQualityMetrics {
  similarityScore: number;
  silhouetteConsistency: number;
  colorConsistency: number;
  overallScore: number;
  passed: boolean;
}

export interface MultiViewEntry {
  slot: ViewSlot;
  label: string;
  source: ViewSource;
  modelUsed: string;
  imageUrl: string;
  approved: boolean;
  seed: number;
  attempts: number;
  promptHint: string | null;
  quality: ViewQualityMetrics;
  fallbackToSingleImage: boolean;
}

export interface SymmetryAnalysis {
  score: number;
  isSymmetric: boolean;
  axis: 'vertical';
  note: string;
}

export interface MeshPostProcessReport {
  preset: MeshQualityPreset;
  originalTriangles: number;
  finalTriangles: number;
  originalVertices: number;
  finalVertices: number;
  removedFragments: number;
  holesFilled: number;
  openEdges: number;
  isWatertight: boolean;
  normalsFlipped: boolean;
  smoothingIterations: number;
  rawByteSize: number;
  compressedByteSize: number;
  compressionMethod: string;
  compressionRatio: number;
  under5Mb: boolean;
}

export interface CandidateExports {
  glb: string;
  obj: string;
  stl: string;
  usdz: string;
}

export interface CandidateExportSizes {
  glb: number;
  obj: number;
  stl: number;
  usdz: number;
}

export interface CandidateModel {
  id: string;
  rank: number;
  label: string;
  profile: string;
  seed: number;
  similarityScore: number;
  silhouetteIou: number;
  colorScore: number;
  combinedScore: number;
  stats: ModelStats;
  postProcess: MeshPostProcessReport;
  exports: CandidateExports;
  exportSizes: CandidateExportSizes;
}

export interface MultiViewSession {
  id: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
  cacheKey: string;
  cacheHit: boolean;
  objectType: ObjectTypePreset;
  backHint: string;
  seed: number;
  qualityPreset: MeshQualityPreset;
  requestedModel: ModelChoice;
  multiviewModelUsed: string;
  multiviewFallbackUsed: boolean;
  fallbackToSingleImage: boolean;
  fallbackNotice: string | null;
  symmetry: SymmetryAnalysis;
  views: MultiViewEntry[];
  candidates: CandidateModel[];
  selectedCandidateId: string | null;
  sourceViewUrl: string;
}

export interface JobEvent {
  at: string;
  stage: PipelineStage;
  message: string;
}

export interface JobRecord {
  id: string;
  userId: string;
  fileName: string;
  status: JobStatus;
  stage: PipelineStage;
  progress: number;
  queuePosition: number;
  requestedModel: ModelChoice;
  modelUsed: string | null;
  primaryModel: string;
  fallbackModel: string;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  storageMode: 'local' | 'supabase';
  originalUrl: string | null;
  bgRemovedUrl: string | null;
  resultUrl: string | null;
  downloadUrl: string | null;
  warnings: ValidationWarning[];
  inspection: ImageInspection | null;
  stats: ModelStats | null;
  errorCode: ErrorCode | null;
  errorMessage: string | null;
  events: JobEvent[];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  foregroundCoverage: number | null;
  // Phase 2 optional enrichments
  cacheKey?: string | null;
  cacheHit?: boolean;
  postProcess?: MeshPostProcessReport | null;
  exports?: CandidateExports | null;
  exportSizes?: CandidateExportSizes | null;
  qualityPreset?: MeshQualityPreset;
  objectType?: ObjectTypePreset;
  multiviewSessionId?: string | null;
}

export interface CacheStats {
  entries: number;
  hits: number;
  misses: number;
  hitRate: number;
}

export interface BenchmarkAssetResult {
  assetId: string;
  label: string;
  phase1: {
    similarityScore: number;
    silhouetteIou: number;
    colorScore: number;
    triangles: number;
    isWatertight: boolean;
    byteSize: number;
    failed: boolean;
  };
  phase2: {
    similarityScore: number;
    silhouetteIou: number;
    colorScore: number;
    triangles: number;
    isWatertight: boolean;
    byteSize: number;
    viewsPassed: number;
    viewsTotal: number;
    symmetryScore: number;
    holesFilled: number;
    removedFragments: number;
    bestCandidateLabel: string;
    failed: boolean;
  };
  similarityDelta: number;
  sizeDeltaBytes: number;
}

export interface BenchmarkReport {
  id: string;
  ranAt: string;
  preset: MeshQualityPreset;
  assets: BenchmarkAssetResult[];
  summary: {
    phase1AvgSimilarity: number;
    phase2AvgSimilarity: number;
    similarityGainPct: number;
    phase1AvgTriangles: number;
    phase2AvgTriangles: number;
    phase1WatertightRate: number;
    phase2WatertightRate: number;
    phase1AvgSizeBytes: number;
    phase2AvgSizeBytes: number;
    phase1FailureRate: number;
    phase2FailureRate: number;
    allUnder5Mb: boolean;
    regressionDetected: boolean;
  };
}

export interface PublicAppConfig {
  primaryModelSpace: string;
  fallbackModelSpace: string;
  multiviewModelChain: string[];
  hunyuanPaintEnabled: boolean;
  maxUploadBytes: number;
  allowedMimeTypes: string[];
  allowedExtensions: string[];
  storageMode: 'local' | 'supabase';
  modelTimeoutMs: number;
  minRecommendedResolution: number;
  blurThreshold: number;
}

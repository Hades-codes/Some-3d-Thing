import crypto from 'crypto';
import type {
  JobRecord,
  ModelChoice,
  SimulateFailureMode,
} from '../src/shared/types.ts';
import {
  advanceJobProgress,
  transitionJobStatus,
} from '../src/shared/jobStateMachine.ts';
import { validateImageBuffer } from '../src/shared/validation.ts';
import type { ServerConfig } from './config.ts';
import { inspectUploadedImage, removeBackgroundLocal } from './imageProcessor.ts';
import {
  classifySpaceError,
  generate3DModel,
  type SingleModelCaller,
} from './modelClient.ts';
import type { StorageAdapter } from './storage.ts';

interface QueuedTask {
  jobId: string;
  userId: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  requestedModel: ModelChoice;
  simulateFailure: SimulateFailureMode;
}

export interface EnqueueJobInput {
  userId: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  requestedModel: ModelChoice;
  simulateFailure?: SimulateFailureMode;
}

export class InMemoryJobQueue {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly pending: QueuedTask[] = [];
  private readonly activeUsers = new Set<string>();
  private activeTotal = 0;
  private readonly maxGlobalConcurrency = 2;

  constructor(
    private readonly config: ServerConfig,
    private readonly storage: StorageAdapter,
    private readonly spaceCaller?: SingleModelCaller,
  ) {}

  private recomputeQueuePositions(): void {
    const countsByUser = new Map<string, number>();
    for (const task of this.pending) {
      const next = (countsByUser.get(task.userId) ?? 0) + 1;
      countsByUser.set(task.userId, next);
      const job = this.jobs.get(task.jobId);
      if (job && job.status === 'queued') {
        this.jobs.set(task.jobId, { ...job, queuePosition: next });
      }
    }
  }

  public enqueue(input: EnqueueJobInput): JobRecord {
    const nowIso = new Date().toISOString();
    const id = `job_${crypto.randomBytes(6).toString('hex')}`;
    const primaryModel =
      input.requestedModel === 'parametric_ai'
        ? 'AI Parametric 3D Studio'
        : input.requestedModel === 'local_relief'
          ? 'Smooth Contour Mesh Engine'
          : input.requestedModel === 'instantmesh'
            ? this.config.fallbackModelSpace
            : this.config.primaryModelSpace;
    const fallbackModel =
      input.requestedModel === 'instantmesh'
        ? this.config.primaryModelSpace
        : this.config.fallbackModelSpace;

    const existingQueuedForUser = this.pending.filter((t) => t.userId === input.userId).length;
    const userBusy = this.activeUsers.has(input.userId);
    const queuePosition = userBusy ? existingQueuedForUser + 1 : 0;

    const initialJob: JobRecord = {
      id,
      userId: input.userId,
      fileName: input.fileName.slice(0, 140),
      status: 'queued',
      stage: 'queued',
      progress: 4,
      queuePosition,
      requestedModel: input.requestedModel,
      modelUsed: null,
      primaryModel,
      fallbackModel,
      fallbackUsed: false,
      fallbackReason: null,
      storageMode: this.storage.mode,
      originalUrl: null,
      bgRemovedUrl: null,
      resultUrl: null,
      downloadUrl: null,
      warnings: [],
      inspection: null,
      stats: null,
      errorCode: null,
      errorMessage: null,
      events: [
        {
          at: nowIso,
          stage: 'queued',
          message: userBusy
            ? `Queued behind your active job (position ${queuePosition}).`
            : 'Job accepted and queued for processing.',
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
      durationMs: null,
      foregroundCoverage: null,
    };

    this.jobs.set(id, initialJob);
    this.pending.push({
      jobId: id,
      userId: input.userId,
      fileBuffer: input.fileBuffer,
      fileName: input.fileName,
      mimeType: input.mimeType,
      requestedModel: input.requestedModel,
      simulateFailure: input.simulateFailure ?? 'none',
    });

    this.recomputeQueuePositions();
    // Kick scheduler asynchronously so HTTP POST returns 202 promptly
    queueMicrotask(() => this.drain());
    return this.jobs.get(id)!;
  }

  public getJob(jobId: string, userId?: string): JobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (userId && job.userId !== userId) return null;
    return job;
  }

  public listJobs(userId: string): JobRecord[] {
    return [...this.jobs.values()]
      .filter((job) => job.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async deleteJob(jobId: string, userId: string): Promise<boolean> {
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== userId) return false;
    if (job.status === 'processing') return false;
    const idx = this.pending.findIndex((t) => t.jobId === jobId);
    if (idx >= 0) this.pending.splice(idx, 1);
    this.jobs.delete(jobId);
    await this.storage.deleteJobFiles(jobId);
    this.recomputeQueuePositions();
    return true;
  }

  private setJob(job: JobRecord): void {
    this.jobs.set(job.id, job);
  }

  private drain(): void {
    if (this.activeTotal >= this.maxGlobalConcurrency) return;

    // Strict one-job-at-a-time per user
    const nextIndex = this.pending.findIndex((task) => !this.activeUsers.has(task.userId));
    if (nextIndex < 0) return;

    const [task] = this.pending.splice(nextIndex, 1);
    this.activeUsers.add(task.userId);
    this.activeTotal += 1;
    this.recomputeQueuePositions();

    void this.runTask(task).finally(() => {
      this.activeUsers.delete(task.userId);
      this.activeTotal = Math.max(0, this.activeTotal - 1);
      this.drain();
    });

    // Check if another user's job can start concurrently
    if (this.activeTotal < this.maxGlobalConcurrency) {
      this.drain();
    }
  }

  private async runTask(task: QueuedTask): Promise<void> {
    let job = this.jobs.get(task.jobId);
    if (!job) return;

    try {
      job = transitionJobStatus(job, 'processing', {
        stage: 'validating',
        progress: 14,
        message: 'Validating image header, dimensions, and sharpness.',
      });
      this.setJob(job);

      const headerCheck = validateImageBuffer(
        task.fileName,
        task.mimeType,
        task.fileBuffer,
        this.config.maxUploadBytes,
      );
      if (!headerCheck.ok || !headerCheck.detectedFormat) {
        job = transitionJobStatus(job, 'failed', {
          errorCode: headerCheck.errorCode ?? 'INVALID_FILE',
          errorMessage: headerCheck.errorMessage ?? 'Invalid image file.',
        });
        this.setJob(job);
        return;
      }

      const inspected = await inspectUploadedImage(task.fileBuffer, headerCheck.detectedFormat);
      if (!inspected.ok) {
        job = transitionJobStatus(job, 'failed', {
          errorCode: 'INVALID_FILE',
          errorMessage: inspected.errorMessage,
        });
        this.setJob(job);
        return;
      }

      job = advanceJobProgress(
        job,
        'removing_background',
        34,
        'Removing background and refining subject silhouette.',
        {
          inspection: inspected.inspection,
          warnings: inspected.inspection.warnings,
        },
      );
      this.setJob(job);

      const cutout = await removeBackgroundLocal(task.fileBuffer);
      const [savedOriginal, savedCutout] = await Promise.all([
        this.storage.saveFile(task.jobId, 'original.png', cutout.originalPng, 'image/png'),
        this.storage.saveFile(task.jobId, 'bg_removed.png', cutout.bgRemovedPng, 'image/png'),
      ]);

      job = advanceJobProgress(
        job,
        'generating_model',
        58,
        task.requestedModel === 'parametric_ai'
          ? 'Analyzing object geometry & materials to build smooth multi-part 3D CAD mesh.'
          : task.requestedModel === 'local_relief'
            ? 'Reconstructing watertight 3D mesh from cutout silhouette.'
            : `Sending cutout to ${job.primaryModel} Space.`,
        {
          originalUrl: savedOriginal.url,
          bgRemovedUrl: savedCutout.url,
          foregroundCoverage: cutout.foregroundCoverage,
          storageMode: savedCutout.mode,
        },
      );
      this.setJob(job);

      const modelResult = await generate3DModel({
        config: this.config,
        requestedModel: task.requestedModel,
        bgRemovedPng: cutout.bgRemovedPng,
        originalPng: cutout.originalPng,
        simulateFailure: task.simulateFailure,
        spaceCaller: this.spaceCaller,
        onFallbackSwitch: (fromModel, toModel, reason) => {
          const current = this.jobs.get(task.jobId);
          if (!current || current.status !== 'processing') return;
          const updated = advanceJobProgress(
            current,
            'switching_fallback',
            70,
            `${fromModel} unavailable — switching to fallback model ${toModel}.`,
            {
              fallbackUsed: true,
              fallbackReason: reason,
            },
          );
          this.setJob(updated);
        },
      });

      const currentAfterModel = this.jobs.get(task.jobId) ?? job;
      job = advanceJobProgress(
        currentAfterModel,
        'storing_result',
        88,
        `Saving GLB artifact to ${this.storage.mode === 'supabase' ? 'Supabase Storage' : 'local dev storage'}.`,
        {
          modelUsed: modelResult.modelUsed,
          fallbackUsed: modelResult.fallbackUsed,
          fallbackReason: modelResult.fallbackReason,
          stats: modelResult.stats,
        },
      );
      this.setJob(job);

      const savedGlb = await this.storage.saveFile(
        task.jobId,
        'model.glb',
        modelResult.glbBuffer,
        'model/gltf-binary',
      );

      job = transitionJobStatus(job, 'done', {
        stage: 'done',
        progress: 100,
        message: modelResult.fallbackUsed
          ? `3D mesh ready via fallback model (${modelResult.modelUsed}).`
          : `3D mesh ready via ${modelResult.modelUsed}.`,
        resultUrl: savedGlb.url,
        downloadUrl: savedGlb.downloadUrl,
        modelUsed: modelResult.modelUsed,
        fallbackUsed: modelResult.fallbackUsed,
        fallbackReason: modelResult.fallbackReason,
      });
      this.setJob(job);
    } catch (err) {
      const current = this.jobs.get(task.jobId) ?? job;
      if (current.status === 'done' || current.status === 'failed') return;
      const classified = classifySpaceError(err);
      const failed = transitionJobStatus(current, 'failed', {
        errorCode: classified.code,
        errorMessage: classified.message,
      });
      this.setJob(failed);
    }
  }
}

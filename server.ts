import path from 'path';
import fs from 'fs';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { loadServerConfig, toPublicConfig, type ServerConfig } from './server/config.ts';
import { InMemoryJobQueue } from './server/jobQueue.ts';
import type { SingleModelCaller } from './server/modelClient.ts';
import { ContentCacheStore } from './server/cacheStore.ts';
import { createMultiviewRouter } from './server/multiviewRoutes.ts';
import { createCodeTo3DRouter } from './server/codeTo3DRoutes.ts';
import { createPhase5Router } from './server/phase5Routes.ts';
import { createPortfolioRouter } from './server/portfolioRoutes.ts';
import { createPhase7Router } from './server/phase7Routes.ts';
import { PlatformStore } from './server/platformStore.ts';
import { QuotaManager, moderateImageUpload, moderateText } from './src/shared/phase7Safety.ts';
import {
  ALLOWED_STORAGE_FILENAMES,
  SAFE_ID_PATTERN,
  createStorageAdapter,
} from './server/storage.ts';
import { validateImageBuffer } from './src/shared/validation.ts';
import type { ModelChoice, PromptMode, SimulateFailureMode } from './src/shared/types.ts';

const USER_ID_SCHEMA = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{4,64}$/)
  .default('local_studio_user');

const MODEL_CHOICE_SCHEMA = z
  .enum(['parametric_ai', 'local_relief', 'hunyuan3d', 'triposr', 'instantmesh'])
  .default('parametric_ai');

const SIMULATE_FAILURE_SCHEMA = z
  .enum(['none', 'invalid_file', 'huge_file', 'model_timeout', 'quota_exceeded', 'fallback_switch'])
  .default('none');

const PROMPT_MODE_SCHEMA = z.enum(['faithful', 'creative']).default('faithful');

function getUserId(req: Request): string {
  const header = req.header('x-user-id')?.trim();
  const parsed = USER_ID_SCHEMA.safeParse(header);
  return parsed.success ? parsed.data : 'local_studio_user';
}

export interface CreateApiAppOptions {
  config?: ServerConfig;
  spaceCaller?: SingleModelCaller;
}

export function createApiApp(options: CreateApiAppOptions = {}) {
  const config = options.config ?? loadServerConfig();
  const storage = createStorageAdapter(config);
  const cache = new ContentCacheStore();
  const queue = new InMemoryJobQueue(config, storage, options.spaceCaller);
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createMultiviewRouter(config, cache));
  app.use('/api', createCodeTo3DRouter());
  app.use('/api', createPhase5Router());
  const platformStore = new PlatformStore(config);
  const quotaManager = new QuotaManager();
  app.use('/api', createPortfolioRouter());
  app.use('/api', createPhase7Router(config, cache, queue, platformStore, quotaManager));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      storageMode: storage.mode,
      primaryModelSpace: config.primaryModelSpace,
      fallbackModelSpace: config.fallbackModelSpace,
    });
  });

  app.get('/api/config', (_req: Request, res: Response) => {
    res.json(toPublicConfig(config));
  });

  app.get('/api/jobs', (req: Request, res: Response) => {
    const userId = getUserId(req);
    res.json({ jobs: queue.listJobs(userId) });
  });

  app.get('/api/jobs/:id', (req: Request, res: Response) => {
    const rawId = req.params.id;
    const jobId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!SAFE_ID_PATTERN.test(jobId)) {
      res.status(400).json({ errorCode: 'INVALID_FILE', message: 'Invalid job ID format.' });
      return;
    }
    const job = queue.getJob(jobId);
    if (!job) {
      res.status(404).json({ errorCode: 'INTERNAL_ERROR', message: 'Job not found.' });
      return;
    }
    res.json(job);
  });

  app.post('/api/jobs', (req: Request, res: Response, next: NextFunction) => {
    upload.single('image')(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          const maxMb = (config.maxUploadBytes / (1024 * 1024)).toFixed(0);
          res.status(413).json({
            errorCode: 'FILE_TOO_LARGE',
            message: `File is too large. Maximum allowed size is ${maxMb} MB.`,
          });
          return;
        }
        next(err);
        return;
      }

      const simulateParsed = SIMULATE_FAILURE_SCHEMA.safeParse(req.body?.simulateFailure);
      const simulateFailure: SimulateFailureMode = simulateParsed.success
        ? simulateParsed.data
        : 'none';

      if (simulateFailure === 'huge_file') {
        const maxMb = (config.maxUploadBytes / (1024 * 1024)).toFixed(0);
        res.status(413).json({
          errorCode: 'FILE_TOO_LARGE',
          message: `File is 24.8 MB, which exceeds the ${maxMb} MB limit. Please compress or resize the image and try again.`,
        });
        return;
      }

      if (simulateFailure === 'invalid_file') {
        res.status(400).json({
          errorCode: 'INVALID_FILE',
          message:
            'Invalid or corrupted image file. Upload a valid PNG, JPEG, or WebP image.',
        });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({
          errorCode: 'INVALID_FILE',
          message: 'No image file provided. Attach an image using the "image" field.',
        });
        return;
      }

      const modelParsed = MODEL_CHOICE_SCHEMA.safeParse(req.body?.model);
      const requestedModel: ModelChoice = modelParsed.success
        ? modelParsed.data
        : 'parametric_ai';

      const validation = validateImageBuffer(
        file.originalname,
        file.mimetype,
        file.buffer,
        config.maxUploadBytes,
      );

      if (!validation.ok) {
        const status = validation.errorCode === 'FILE_TOO_LARGE' ? 413 : 400;
        res.status(status).json({
          errorCode: validation.errorCode ?? 'INVALID_FILE',
          message: validation.errorMessage ?? 'Invalid image upload.',
        });
        return;
      }

      const promptModeParsed = PROMPT_MODE_SCHEMA.safeParse(req.body?.promptMode);
      const promptMode: PromptMode = promptModeParsed.success ? promptModeParsed.data : 'faithful';
      const rawTextPrompt =
        typeof req.body?.textPrompt === 'string' ? req.body.textPrompt.trim().slice(0, 280) : '';
      const appliedPrompt = promptMode === 'creative' ? rawTextPrompt : '';

      const imgMod = moderateImageUpload(file.originalname, file.mimetype, file.buffer);
      if (!imgMod.allowed) {
        platformStore.recordError('/api/jobs', 'MODERATION_BLOCKED', imgMod.reasons.join(' '));
        res.status(400).json({ errorCode: 'MODERATION_BLOCKED', message: imgMod.reasons.join(' ') });
        return;
      }
      if (appliedPrompt) {
        const txtMod = moderateText(appliedPrompt, 'prompt');
        if (!txtMod.allowed) {
          platformStore.recordError('/api/jobs', 'MODERATION_BLOCKED', txtMod.reasons.join(' '));
          res.status(400).json({ errorCode: 'MODERATION_BLOCKED', message: txtMod.reasons.join(' ') });
          return;
        }
      }

      const userId = getUserId(req);
      platformStore.trackUpload({
        id: `upl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId,
        byteSize: file.buffer.byteLength,
        saved: false,
        createdAtMs: Date.now(),
      });
      const job = queue.enqueue({
        userId,
        fileBuffer: file.buffer,
        fileName: file.originalname,
        mimeType: file.mimetype,
        requestedModel,
        simulateFailure,
      });

      res.status(202).json({
        jobId: job.id,
        status: job.status,
        promptMode,
        appliedPrompt: appliedPrompt || null,
        job,
      });
    });
  });

  app.delete('/api/jobs/:id', async (req: Request, res: Response) => {
    const rawId = req.params.id;
    const jobId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!SAFE_ID_PATTERN.test(jobId)) {
      res.status(400).json({ message: 'Invalid job ID format.' });
      return;
    }
    const deleted = await queue.deleteJob(jobId, getUserId(req));
    if (!deleted) {
      res.status(404).json({ message: 'Job not found or currently processing.' });
      return;
    }
    res.json({ deleted: true, id: jobId });
  });

  app.get('/api/storage/:jobId/:filename', async (req: Request, res: Response) => {
    const rawJobId = req.params.jobId;
    const rawFilename = req.params.filename;
    const jobId = Array.isArray(rawJobId) ? rawJobId[0] : rawJobId;
    const filename = Array.isArray(rawFilename) ? rawFilename[0] : rawFilename;

    if (!SAFE_ID_PATTERN.test(jobId) || !ALLOWED_STORAGE_FILENAMES.has(filename)) {
      res.status(400).json({ message: 'Invalid storage path.' });
      return;
    }

    const file = await storage.readLocalFile(jobId, filename);
    if (!file) {
      res.status(404).json({ message: 'Stored artifact not found.' });
      return;
    }

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (req.query.download === '1') {
      const downloadName = filename === 'model.glb' ? `${jobId}.glb` : `${jobId}-${filename}`;
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    }
    res.send(file.buffer);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({
      errorCode: 'INTERNAL_ERROR',
      message: message.slice(0, 200),
    });
  });

  return { app, config, storage, queue };
}

async function startServer() {
  const { app, config } = createApiApp();
  const isProduction = process.env.NODE_ENV === 'production';

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`Forma3D server running on http://0.0.0.0:${config.port}`);
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start Forma3D server:', err);
    process.exit(1);
  });
}

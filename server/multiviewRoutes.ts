import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type {
  ExportFormat,
  MeshQualityPreset,
  ModelChoice,
  MultiViewEntry,
  MultiViewSession,
  ObjectTypePreset,
  PromptMode,
  ViewSlot,
} from '../src/shared/types.ts';
import type { ParametricBlueprint } from '../src/shared/parametric3d.ts';
import { validateImageBuffer } from '../src/shared/validation.ts';
import { moderateImageUpload, moderateText } from '../src/shared/phase7Safety.ts';
import { parseMaterialPrompt } from '../src/shared/materialPrompt.ts';
import type { ServerConfig } from './config.ts';
import { ContentCacheStore, computeContentCacheKey } from './cacheStore.ts';
import { removeBackgroundLocal } from './imageProcessor.ts';
import {
  ALL_VIEW_SLOTS,
  VIEW_SLOT_LABELS,
  analyzeSymmetry,
  generateViewWithQualityGate,
} from './multiviewEngine.ts';
import {
  generateAndRankFourCandidates,
  type GeneratedCandidateBundle,
} from './candidateRanker.ts';
import { getLatestBenchmarkReport, runPhaseBenchmark } from './benchmarkRunner.ts';

const SLOT_SCHEMA = z.enum(['front', 'left', 'right', 'back', 'three_quarter']);
const OBJECT_TYPE_SCHEMA = z
  .enum(['product', 'character', 'vehicle', 'furniture', 'logo'])
  .default('product');
const QUALITY_PRESET_SCHEMA = z.enum(['draft', 'standard', 'high']).default('standard');
const MODEL_CHOICE_SCHEMA = z
  .enum(['parametric_ai', 'local_relief', 'hunyuan3d', 'triposr', 'instantmesh'])
  .default('parametric_ai');
const EXPORT_FORMAT_SCHEMA = z.enum(['glb', 'obj', 'stl', 'usdz']);
const PROMPT_MODE_SCHEMA = z.enum(['faithful', 'creative']).default('faithful');
const RETEXTURE_BODY_SCHEMA = z.object({
  prompt: z.string().trim().min(1).max(200),
  engine: z.enum(['viewer_pbr', 'hunyuan_paint']).default('hunyuan_paint'),
});
const SAFE_SESSION_ID = /^mv_[a-f0-9]{12}$/;
const SAFE_CAND_ID = /^cand_[1-4]$/;

const EXPORT_MIME: Record<ExportFormat, string> = {
  glb: 'model/gltf-binary',
  obj: 'text/plain; charset=utf-8',
  stl: 'model/stl',
  usdz: 'model/vnd.usdz+zip',
};

interface StoredSessionData {
  session: MultiViewSession;
  viewBuffers: Map<ViewSlot, Buffer>;
  referencePng: Buffer;
  originalPng: Buffer;
  parametricBlueprint: ParametricBlueprint | null;
  candidateFiles: Map<string, GeneratedCandidateBundle['files']>;
}

interface CachedMultiViewResult {
  multiviewModelUsed: string;
  multiviewFallbackUsed: boolean;
  fallbackToSingleImage: boolean;
  fallbackNotice: string | null;
  symmetry: MultiViewSession['symmetry'];
  views: Array<{
    slot: ViewSlot;
    source: MultiViewEntry['source'];
    modelUsed: string;
    seed: number;
    attempts: number;
    promptHint: string | null;
    quality: MultiViewEntry['quality'];
    fallbackToSingleImage: boolean;
    pngBase64: string;
  }>;
}

export function createMultiviewRouter(config: ServerConfig, cache: ContentCacheStore) {
  const router = express.Router();
  const sessions = new Map<string, StoredSessionData>();

  const multiUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 4 },
  });

  function getUserId(req: Request): string {
    const raw = req.header('x-user-id')?.trim();
    return raw && /^[a-zA-Z0-9_-]{4,64}$/.test(raw) ? raw : 'local_studio_user';
  }

  function makeViewUrl(sessionId: string, slot: ViewSlot, version: number): string {
    return `/api/multiview/sessions/${encodeURIComponent(sessionId)}/views/${slot}.png?v=${version}`;
  }

  router.get('/cache/stats', (_req: Request, res: Response) => {
    res.json(cache.stats());
  });

  router.get('/benchmark', (_req: Request, res: Response) => {
    res.json({ report: getLatestBenchmarkReport() });
  });

  router.post('/benchmark/run', async (req: Request, res: Response) => {
    try {
      const parsedPreset = QUALITY_PRESET_SCHEMA.safeParse(req.body?.preset);
      const preset: MeshQualityPreset = parsedPreset.success ? parsedPreset.data : 'standard';
      const report = await runPhaseBenchmark(preset);
      res.json({ report });
    } catch (err) {
      res.status(500).json({
        message: err instanceof Error ? err.message : 'Failed to run benchmark suite.',
      });
    }
  });

  router.post('/retexture', (req: Request, res: Response) => {
    const parsed = RETEXTURE_BODY_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        errorCode: 'INVALID_PROMPT',
        message: 'Provide a recolor or retexture prompt between 1 and 200 characters.',
      });
      return;
    }

    const { prompt, engine } = parsed.data;
    const requestedHunyuan = engine === 'hunyuan_paint';
    const effectiveEngine =
      requestedHunyuan && config.hunyuanPaintEnabled ? 'hunyuan_paint' : 'viewer_pbr';
    const materialEdit = parseMaterialPrompt(prompt, effectiveEngine);

    if (!materialEdit) {
      res.status(400).json({
        errorCode: 'INVALID_PROMPT',
        message: 'Could not interpret that material prompt. Try a color or finish such as "matte red metal".',
      });
      return;
    }

    if (requestedHunyuan && !config.hunyuanPaintEnabled) {
      res.json({
        ok: true,
        appliedEngine: 'viewer_pbr',
        hunyuanPaintEnabled: false,
        nonDestructive: true,
        materialEdit,
        notice:
          'Hunyuan3D-Paint is feature-flagged off on this server (HUNYUAN_PAINT_ENABLED=false). Applied a non-destructive viewer PBR preview instead; original GLB textures remain untouched.',
      });
      return;
    }

    res.json({
      ok: true,
      appliedEngine: effectiveEngine,
      hunyuanPaintEnabled: config.hunyuanPaintEnabled,
      nonDestructive: true,
      materialEdit,
      notice:
        effectiveEngine === 'hunyuan_paint'
          ? 'Hunyuan3D-Paint flag is enabled. Non-destructive retexture parameters queued with live viewport preview.'
          : 'Applied non-destructive viewer PBR material override.',
    });
  });

  router.post('/multiview/sessions', (req: Request, res: Response, next) => {
    multiUpload.array('images', 4)(req, res, async (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              errorCode: 'FILE_TOO_LARGE',
              message: 'One of the uploaded views exceeds the 10 MB limit.',
            });
            return;
          }
          if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
            res.status(400).json({
              errorCode: 'INVALID_FILE',
              message: 'Upload between 1 and 4 images for multi-view completion.',
            });
            return;
          }
          res.status(400).json({
            errorCode: 'INVALID_FILE',
            message: err.message || 'Invalid file upload.',
          });
          return;
        }
        next(err);
        return;
      }

      try {
        const files = (req.files as Express.Multer.File[] | undefined) ?? [];
        if (files.length < 1 || files.length > 4) {
          res.status(400).json({
            errorCode: 'INVALID_FILE',
            message: 'Upload between 1 and 4 real images for multi-view completion.',
          });
          return;
        }

        // Validate every uploaded view
        const cutoutMap = new Map<ViewSlot, Buffer>();
        const originalMap = new Map<ViewSlot, Buffer>();
        let slotsInput: ViewSlot[] = [];
        if (typeof req.body?.slots === 'string') {
          try {
            const parsed = JSON.parse(req.body.slots);
            if (Array.isArray(parsed)) {
              slotsInput = parsed.map((s) => {
                const ok = SLOT_SCHEMA.safeParse(s);
                return ok.success ? ok.data : 'front';
              });
            }
          } catch {
            // Fall back to default slot assignment order
          }
        }

        const defaultOrder: ViewSlot[] = ['front', 'right', 'back', 'left'];
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const check = validateImageBuffer(
            f.originalname,
            f.mimetype,
            f.buffer,
            config.maxUploadBytes,
          );
          if (!check.ok) {
            res.status(check.errorCode === 'FILE_TOO_LARGE' ? 413 : 400).json({
              errorCode: check.errorCode ?? 'INVALID_FILE',
              message: `${f.originalname}: ${check.errorMessage}`,
            });
            return;
          }
          const imgMod = moderateImageUpload(f.originalname, f.mimetype, f.buffer);
          if (!imgMod.allowed) {
            res.status(400).json({
              errorCode: 'MODERATION_BLOCKED',
              message: `${f.originalname}: ${imgMod.reasons.join(' ')}`,
            });
            return;
          }
          let assignedSlot = slotsInput[i] ?? defaultOrder[i] ?? 'front';
          if (cutoutMap.has(assignedSlot)) {
            const nextFree = ALL_VIEW_SLOTS.find((s) => !cutoutMap.has(s));
            if (nextFree) assignedSlot = nextFree;
          }
          let cutout;
          try {
            cutout = await removeBackgroundLocal(f.buffer);
          } catch {
            res.status(400).json({
              errorCode: 'INVALID_FILE',
              message: `${f.originalname} could not be decoded as a valid image. Try a standard PNG, JPEG, or WebP.`,
            });
            return;
          }
          cutoutMap.set(assignedSlot, cutout.bgRemovedPng);
          originalMap.set(assignedSlot, cutout.originalPng);
        }

        const objParsed = OBJECT_TYPE_SCHEMA.safeParse(req.body?.objectType);
        const objectType: ObjectTypePreset = objParsed.success ? objParsed.data : 'product';
        const qualParsed = QUALITY_PRESET_SCHEMA.safeParse(req.body?.qualityPreset);
        const qualityPreset: MeshQualityPreset = qualParsed.success ? qualParsed.data : 'standard';
        const modParsed = MODEL_CHOICE_SCHEMA.safeParse(req.body?.model);
        const requestedModel: ModelChoice = modParsed.success ? modParsed.data : 'parametric_ai';
        const backHint = typeof req.body?.backHint === 'string' ? req.body.backHint.trim().slice(0, 280) : '';
        const promptModeParsed = PROMPT_MODE_SCHEMA.safeParse(req.body?.promptMode);
        const promptMode: PromptMode = promptModeParsed.success ? promptModeParsed.data : 'faithful';
        const rawTextPrompt =
          typeof req.body?.textPrompt === 'string' ? req.body.textPrompt.trim().slice(0, 280) : '';
        // Faithful mode strictly prioritizes the uploaded photos and ignores creative overrides
        const effectiveCreativePrompt = promptMode === 'creative' ? rawTextPrompt : '';
        const combinedHint = [backHint, effectiveCreativePrompt].filter(Boolean).join('. ');
        if (combinedHint) {
          const textMod = moderateText(combinedHint, 'prompt');
          if (!textMod.allowed) {
            res.status(400).json({
              errorCode: 'MODERATION_BLOCKED',
              message: textMod.reasons.join(' '),
            });
            return;
          }
        }
        const parsedSeed = Number.parseInt(String(req.body?.seed ?? '42'), 10);
        const seed = Number.isFinite(parsedSeed) ? parsedSeed : 42;

        // Primary reference cutout (prefer 'front', else first uploaded)
        const referencePng = cutoutMap.get('front') ?? [...cutoutMap.values()][0];
        const originalPng = originalMap.get('front') ?? [...originalMap.values()][0] ?? referencePng;

        const cacheKey = computeContentCacheKey({
          imageBuffers: files.map((f) => f.buffer),
          seed,
          settings: {
            stage: 'multiview_v2',
            slots: [...cutoutMap.keys()].sort(),
            objectType,
            qualityPreset,
            requestedModel,
            backHint: combinedHint,
            promptMode,
          },
        });

        const sessionId = `mv_${crypto.randomBytes(6).toString('hex')}`;
        const cached = cache.get<CachedMultiViewResult>(cacheKey);
        const viewBuffers = new Map<ViewSlot, Buffer>();
        let views: MultiViewEntry[] = [];
        let symmetry: MultiViewSession['symmetry'];
        let multiviewModelUsed = config.multiviewModelChain[0] ?? 'sudo-ai/zero123plus-v1.2';
        let multiviewFallbackUsed = false;
        let fallbackToSingleImage = false;
        let fallbackNotice: string | null = null;

        if (cached) {
          symmetry = cached.symmetry;
          multiviewModelUsed = cached.multiviewModelUsed;
          multiviewFallbackUsed = cached.multiviewFallbackUsed;
          fallbackToSingleImage = cached.fallbackToSingleImage;
          fallbackNotice = cached.fallbackNotice;
          views = cached.views.map((v) => {
            const buf = Buffer.from(v.pngBase64, 'base64');
            viewBuffers.set(v.slot, buf);
            return {
              slot: v.slot,
              label: VIEW_SLOT_LABELS[v.slot],
              source: v.source,
              modelUsed: v.modelUsed,
              imageUrl: makeViewUrl(sessionId, v.slot, 1),
              approved: v.source === 'user' || v.quality.passed,
              seed: v.seed,
              attempts: v.attempts,
              promptHint: v.promptHint,
              quality: v.quality,
              fallbackToSingleImage: v.fallbackToSingleImage,
            };
          });
        } else {
          symmetry = await analyzeSymmetry(referencePng);
          const toCacheViews: CachedMultiViewResult['views'] = [];
          let anyFallbackSingle = false;

          for (let i = 0; i < ALL_VIEW_SLOTS.length; i++) {
            const slot = ALL_VIEW_SLOTS[i];
            const userCutout = cutoutMap.get(slot);
            if (userCutout) {
              viewBuffers.set(slot, userCutout);
              const entry: MultiViewEntry = {
                slot,
                label: VIEW_SLOT_LABELS[slot],
                source: 'user',
                modelUsed: 'Ground truth upload',
                imageUrl: makeViewUrl(sessionId, slot, 1),
                approved: true,
                seed,
                attempts: 1,
                promptHint: null,
                quality: {
                  similarityScore: 1,
                  silhouetteConsistency: 1,
                  colorConsistency: 1,
                  overallScore: 1,
                  passed: true,
                },
                fallbackToSingleImage: false,
              };
              views.push(entry);
              toCacheViews.push({
                slot,
                source: 'user',
                modelUsed: entry.modelUsed,
                seed,
                attempts: 1,
                promptHint: null,
                quality: entry.quality,
                fallbackToSingleImage: false,
                pngBase64: userCutout.toString('base64'),
              });
              continue;
            }

            const oppositePng =
              slot === 'left'
                ? cutoutMap.get('right')
                : slot === 'right'
                  ? cutoutMap.get('left')
                  : undefined;

            const gen = await generateViewWithQualityGate({
              slot,
              referencePng,
              oppositePng,
              symmetry,
              objectType,
              baseSeed: seed + i * 29,
              backHint: combinedHint,
            });
            multiviewModelUsed = gen.modelUsed;
            if (gen.modelUsed.includes('fallback')) {
              multiviewFallbackUsed = true;
            }
            if (gen.fallbackToSingleImage) {
              anyFallbackSingle = true;
            }

            viewBuffers.set(slot, gen.png);
            views.push({
              slot,
              label: VIEW_SLOT_LABELS[slot],
              source: gen.source,
              modelUsed: gen.modelUsed,
              imageUrl: makeViewUrl(sessionId, slot, 1),
              approved: gen.quality.passed,
              seed: gen.seed,
              attempts: gen.attempts,
              promptHint: combinedHint || null,
              quality: gen.quality,
              fallbackToSingleImage: gen.fallbackToSingleImage,
            });
            toCacheViews.push({
              slot,
              source: gen.source,
              modelUsed: gen.modelUsed,
              seed: gen.seed,
              attempts: gen.attempts,
              promptHint: combinedHint || null,
              quality: gen.quality,
              fallbackToSingleImage: gen.fallbackToSingleImage,
              pngBase64: gen.png.toString('base64'),
            });
          }

          if (anyFallbackSingle) {
            fallbackToSingleImage = true;
            fallbackNotice =
              'One or more estimated views did not pass the quality gate after 3 retries. You can regenerate them, edit by prompt, or continue in single-image mode.';
          }

          cache.set<CachedMultiViewResult>(cacheKey, {
            multiviewModelUsed,
            multiviewFallbackUsed,
            fallbackToSingleImage,
            fallbackNotice,
            symmetry,
            views: toCacheViews,
          });
        }

        const nowIso = new Date().toISOString();
        const session: MultiViewSession = {
          id: sessionId,
          userId: getUserId(req),
          createdAt: nowIso,
          updatedAt: nowIso,
          cacheKey,
          cacheHit: Boolean(cached),
          objectType,
          backHint,
          seed,
          qualityPreset,
          requestedModel,
          multiviewModelUsed,
          multiviewFallbackUsed,
          fallbackToSingleImage,
          fallbackNotice,
          symmetry,
          views,
          candidates: [],
          selectedCandidateId: null,
          sourceViewUrl: makeViewUrl(sessionId, cutoutMap.has('front') ? 'front' : views[0].slot, 1),
        };

        sessions.set(sessionId, {
          session,
          viewBuffers,
          referencePng,
          originalPng,
          parametricBlueprint: null,
          candidateFiles: new Map(),
        });

        res.status(201).json({ session, cacheStats: cache.stats() });
      } catch (e) {
        res.status(500).json({
          errorCode: 'INTERNAL_ERROR',
          message: e instanceof Error ? e.message : 'Failed to create multi-view session.',
        });
      }
    });
  });

  router.get('/multiview/sessions/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!SAFE_SESSION_ID.test(id)) {
      res.status(400).json({ message: 'Invalid session ID.' });
      return;
    }
    const stored = sessions.get(id);
    if (!stored) {
      res.status(404).json({ message: 'Multi-view session not found.' });
      return;
    }
    res.json({ session: stored.session, cacheStats: cache.stats() });
  });

  router.get('/multiview/sessions/:id/views/:filename', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const rawFile = String(req.params.filename);
    if (!SAFE_SESSION_ID.test(id) || !rawFile.endsWith('.png')) {
      res.status(400).json({ message: 'Invalid view path.' });
      return;
    }
    const slotStr = rawFile.slice(0, -4);
    const slotParsed = SLOT_SCHEMA.safeParse(slotStr);
    if (!slotParsed.success) {
      res.status(400).json({ message: 'Invalid view slot.' });
      return;
    }
    const stored = sessions.get(id);
    const buf = stored?.viewBuffers.get(slotParsed.data);
    if (!buf) {
      res.status(404).json({ message: 'View image not found.' });
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(buf);
  });

  router.post('/multiview/sessions/:id/views/:slot/approve', (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!SAFE_SESSION_ID.test(id)) {
      res.status(400).json({ message: 'Invalid session ID.' });
      return;
    }
    const slotParsed = SLOT_SCHEMA.safeParse(String(req.params.slot));
    const stored = sessions.get(id);
    if (!stored || !slotParsed.success) {
      res.status(404).json({ message: 'Session or view slot not found.' });
      return;
    }
    stored.session.views = stored.session.views.map((v) =>
      v.slot === slotParsed.data ? { ...v, approved: true } : v,
    );
    stored.session.updatedAt = new Date().toISOString();
    res.json({ session: stored.session });
  });

  router.post('/multiview/sessions/:id/views/:slot/regenerate', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!SAFE_SESSION_ID.test(id)) {
      res.status(400).json({ message: 'Invalid session ID.' });
      return;
    }
    const slotParsed = SLOT_SCHEMA.safeParse(String(req.params.slot));
    const stored = sessions.get(id);
    if (!stored || !slotParsed.success) {
      res.status(404).json({ message: 'Session or view slot not found.' });
      return;
    }
    const slot = slotParsed.data;
    const promptHint =
      typeof req.body?.promptHint === 'string'
        ? req.body.promptHint.trim().slice(0, 280)
        : null;
    if (promptHint) {
      const textMod = moderateText(promptHint, 'prompt');
      if (!textMod.allowed) {
        res.status(400).json({ errorCode: 'MODERATION_BLOCKED', message: textMod.reasons.join(' ') });
        return;
      }
    }
    const existing = stored.session.views.find((v) => v.slot === slot);
    const nextSeed = (existing?.seed ?? stored.session.seed) + 173;

    try {
      const gen = await generateViewWithQualityGate({
        slot,
        referencePng: stored.referencePng,
        symmetry: stored.session.symmetry,
        objectType: stored.session.objectType,
        baseSeed: nextSeed,
        promptHint: promptHint || stored.session.backHint,
        forceRegenerate: true,
      });

      stored.viewBuffers.set(slot, gen.png);
      const version = Date.now();
      stored.session.views = stored.session.views.map((v) =>
        v.slot === slot
          ? {
              ...v,
              source: gen.source,
              modelUsed: gen.modelUsed,
              imageUrl: makeViewUrl(id, slot, version),
              approved: gen.quality.passed,
              seed: gen.seed,
              attempts: gen.attempts,
              promptHint: promptHint ?? v.promptHint,
              quality: gen.quality,
              fallbackToSingleImage: gen.fallbackToSingleImage,
            }
          : v,
      );
      stored.session.updatedAt = new Date().toISOString();
      res.json({ session: stored.session });
    } catch (err) {
      res.status(500).json({
        errorCode: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Failed to regenerate view.',
      });
    }
  });

  router.post('/multiview/sessions/:id/build-candidates', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!SAFE_SESSION_ID.test(id)) {
      res.status(400).json({ message: 'Invalid session ID.' });
      return;
    }
    const stored = sessions.get(id);
    if (!stored) {
      res.status(404).json({ message: 'Multi-view session not found.' });
      return;
    }

    try {
      const presetParsed = QUALITY_PRESET_SCHEMA.safeParse(
        req.body?.qualityPreset ?? stored.session.qualityPreset,
      );
      const qualityPreset: MeshQualityPreset = presetParsed.success
        ? presetParsed.data
        : stored.session.qualityPreset;
      const skipReview = Boolean(req.body?.skipReview);

      const approvedViews = stored.session.views.filter((v) => v.approved || v.source === 'user');
      const multiviewBoost = skipReview
        ? Math.max(0.25, approvedViews.length / ALL_VIEW_SLOTS.length)
        : approvedViews.length / ALL_VIEW_SLOTS.length;

      const candCacheKey = computeContentCacheKey({
        imageBuffers: [stored.referencePng],
        seed: stored.session.seed,
        settings: {
          stage: 'candidates_v3',
          requestedModel: stored.session.requestedModel,
          qualityPreset,
          objectType: stored.session.objectType,
          approvedSlots: approvedViews.map((v) => v.slot).sort(),
          backHint: stored.session.backHint,
        },
      });

      const genResult = await generateAndRankFourCandidates({
        sessionId: id,
        referencePng: stored.referencePng,
        originalPng: stored.originalPng,
        qualityPreset,
        objectType: stored.session.objectType,
        requestedModel: stored.session.requestedModel,
        userHint: stored.session.backHint,
        prebuiltBlueprint: stored.parametricBlueprint,
        baseSeed: stored.session.seed,
        multiviewBoost,
      });

      if (genResult.parametricBlueprint) {
        stored.parametricBlueprint = genResult.parametricBlueprint;
      }
      if (genResult.fallbackNotice) {
        stored.session.fallbackNotice = genResult.fallbackNotice;
      }
      const bundles = genResult.bundles;

      const cachedHit = cache.get<boolean>(candCacheKey) !== null;
      if (!cachedHit) {
        cache.set(candCacheKey, true);
      }

      stored.candidateFiles.clear();
      for (const b of bundles) {
        stored.candidateFiles.set(b.candidate.id, b.files);
      }

      stored.session.qualityPreset = qualityPreset;
      stored.session.cacheHit = cachedHit;
      stored.session.cacheKey = candCacheKey;
      stored.session.candidates = bundles.map((b) => b.candidate);
      stored.session.selectedCandidateId = bundles[0]?.candidate.id ?? null;
      stored.session.updatedAt = new Date().toISOString();

      res.json({ session: stored.session, cacheStats: cache.stats() });
    } catch (e) {
      res.status(500).json({
        message: e instanceof Error ? e.message : 'Failed to generate candidate models.',
      });
    }
  });

  router.post('/multiview/sessions/:id/select-candidate', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const candId = String(req.body?.candidateId ?? '');
    if (!SAFE_SESSION_ID.test(id) || !SAFE_CAND_ID.test(candId)) {
      res.status(400).json({ message: 'Invalid session or candidate ID.' });
      return;
    }
    const stored = sessions.get(id);
    if (!stored) {
      res.status(404).json({ message: 'Multi-view session not found.' });
      return;
    }
    const found = stored.session.candidates.some((c) => c.id === candId);
    if (!found) {
      res.status(404).json({ message: 'Candidate not found.' });
      return;
    }
    stored.session.selectedCandidateId = candId;
    stored.session.updatedAt = new Date().toISOString();
    res.json({ session: stored.session });
  });

  router.get(
    '/multiview/sessions/:id/candidates/:candId/export/:format',
    (req: Request, res: Response) => {
      const id = String(req.params.id);
      const candId = String(req.params.candId);
      const formatParsed = EXPORT_FORMAT_SCHEMA.safeParse(String(req.params.format));
      if (!SAFE_SESSION_ID.test(id) || !SAFE_CAND_ID.test(candId) || !formatParsed.success) {
        res.status(400).json({ message: 'Invalid export request.' });
        return;
      }
      const stored = sessions.get(id);
      const files = stored?.candidateFiles.get(candId);
      if (!files) {
        res.status(404).json({ message: 'Candidate export not found.' });
        return;
      }

      const format = formatParsed.data;
      const payload = files[format];
      res.setHeader('Content-Type', EXPORT_MIME[format]);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="forma3d-${id}-${candId}.${format}"`,
      );
      res.send(payload);
    },
  );

  return router;
}

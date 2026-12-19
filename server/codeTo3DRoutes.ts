import express, { type Request, type Response } from 'express';
import esbuild from 'esbuild';
import { z } from 'zod';
import {
  MAX_AUTO_RETRIES,
  MAX_USER_INPUT_CHARS,
  createProviders,
  listProviderStatuses,
  postProcessGeneratedCode,
} from './llmAdapter.ts';
import { detectCodeLanguage } from '../src/shared/codeTo3D.ts';

const GENERATE_SCHEMA = z.object({
  input: z.string().trim().min(1).max(MAX_USER_INPUT_CHARS),
  mode: z.enum(['scene', 'animate']).default('scene'),
  provider: z.enum(['gemini', 'groq', 'openrouter', 'ollama']).default('gemini'),
  previousCode: z.string().max(24_000).optional(),
  runtimeError: z.string().max(1_000).optional(),
  attempt: z.number().int().min(0).max(MAX_AUTO_RETRIES).default(0),
});

interface RateBucket {
  timestamps: number[];
}

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_PER_USER = 12;

let cachedThreeBundle: string | null = null;
let bundlePromise: Promise<string> | null = null;

async function getBundledThreeRuntime(): Promise<string> {
  if (cachedThreeBundle) return cachedThreeBundle;
  if (!bundlePromise) {
    bundlePromise = esbuild
      .build({
        stdin: {
          contents: `import * as THREE from 'three'; window.THREE = THREE;`,
          resolveDir: process.cwd(),
          loader: 'js',
        },
        bundle: true,
        minify: true,
        format: 'iife',
        target: ['es2020'],
        write: false,
      })
      .then((res) => {
        const text = res.outputFiles[0]?.text ?? '';
        if (!text) throw new Error('Failed to bundle Three.js sandbox runtime.');
        cachedThreeBundle = text;
        return text;
      })
      .catch((err) => {
        bundlePromise = null;
        throw err;
      });
  }
  return bundlePromise;
}

export function createCodeTo3DRouter() {
  const router = express.Router();
  const providers = createProviders();
  const rateBuckets = new Map<string, RateBucket>();

  // Simple serialized queue so free-tier LLM rate limits aren't tripped by concurrent bursts
  let queueTail: Promise<void> = Promise.resolve();

  function getUserId(req: Request): string {
    const raw = req.header('x-user-id')?.trim();
    return raw && /^[a-zA-Z0-9_-]{4,64}$/.test(raw) ? raw : 'local_studio_user';
  }

  function checkRateLimit(userId: string): { allowed: boolean; retryAfterMs: number } {
    const now = Date.now();
    const bucket = rateBuckets.get(userId) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < RATE_WINDOW_MS);
    if (bucket.timestamps.length >= RATE_LIMIT_PER_USER) {
      const oldest = bucket.timestamps[0];
      return { allowed: false, retryAfterMs: Math.max(1000, RATE_WINDOW_MS - (now - oldest)) };
    }
    bucket.timestamps.push(now);
    rateBuckets.set(userId, bucket);
    return { allowed: true, retryAfterMs: 0 };
  }

  router.get('/code-to-3d/providers', (_req: Request, res: Response) => {
    res.json({
      providers: listProviderStatuses(),
      maxRetries: MAX_AUTO_RETRIES,
      rateLimitPerMinute: RATE_LIMIT_PER_USER,
    });
  });

  router.get('/code-to-3d/three-runtime.js', async (_req: Request, res: Response) => {
    try {
      const js = await getBundledThreeRuntime();
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(js);
    } catch (err) {
      res.status(500).send(
        `/* Failed to build local Three.js runtime: ${err instanceof Error ? err.message : 'unknown'} */`,
      );
    }
  });

  router.post('/code-to-3d/generate', async (req: Request, res: Response) => {
    const parsed = GENERATE_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        errorCode: 'INVALID_INPUT',
        message: 'Provide code or a description between 1 and 16,000 characters.',
      });
      return;
    }

    const userId = getUserId(req);
    const limit = checkRateLimit(userId);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(limit.retryAfterMs / 1000)));
      res.status(429).json({
        errorCode: 'RATE_LIMIT',
        retryAfterMs: limit.retryAfterMs,
        message: `Rate limit reached (${RATE_LIMIT_PER_USER}/min). Wait ${Math.ceil(limit.retryAfterMs / 1000)}s and try again.`,
      });
      return;
    }

    const { input, mode, provider: providerId, previousCode, runtimeError, attempt } = parsed.data;
    const provider = providers[providerId];
    if (!provider || !provider.isConfigured()) {
      res.status(503).json({
        errorCode: 'PROVIDER_NOT_CONFIGURED',
        message: `Provider "${providerId}" is not configured on this server. Select Gemini or configure the provider environment variable in Settings → Secrets.`,
      });
      return;
    }

    const queuedAt = Date.now();
    let releaseQueue!: () => void;
    const previous = queueTail;
    queueTail = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });

    await previous;
    const queueWaitMs = Date.now() - queuedAt;

    try {
      const detectedLanguage = detectCodeLanguage(input);
      const { rawText } = await provider.generate({
        userInput: input,
        detectedLanguage,
        mode,
        previousCode,
        runtimeError,
        attempt,
      });

      const processed = postProcessGeneratedCode(rawText, provider.id, provider.model, mode);

      res.json({
        ok: true,
        providerUsed: processed.providerUsed,
        modelUsed: processed.modelUsed,
        code: processed.code,
        summary: processed.summary,
        attempt,
        maxRetries: MAX_AUTO_RETRIES,
        securityFlags: processed.securityFlags,
        truncated: processed.truncated,
        queueWaitMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Code-to-3D generation failed.';
      const isRateLimit = /429|RESOURCE_EXHAUSTED|RATE_LIMIT/i.test(msg);
      res.status(isRateLimit ? 429 : 502).json({
        errorCode: isRateLimit ? 'RATE_LIMIT' : 'GENERATION_FAILED',
        message: isRateLimit
          ? 'The free-tier model quota is temporarily rate-limited. Please wait a few seconds and try again.'
          : msg.slice(0, 320),
      });
    } finally {
      releaseQueue();
    }
  });

  return router;
}

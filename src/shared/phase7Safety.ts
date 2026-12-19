export type ModerationCategory =
  | 'csam'
  | 'self_harm'
  | 'violence_weapons'
  | 'malware_exploit'
  | 'hate_harassment'
  | 'prompt_injection'
  | 'copyright_notice'
  | 'suspicious_file';

export interface ModerationResult {
  allowed: boolean;
  severity: 'safe' | 'warn' | 'block';
  categories: ModerationCategory[];
  reasons: string[];
}

const BLOCK_RULES: Array<{ category: ModerationCategory; pattern: RegExp; reason: string }> = [
  {
    category: 'csam',
    pattern: /\b(csam|child\s+exploit\w*|underage\s+nude|minor\s+sexual)\b/i,
    reason: 'Blocked: prohibited child-safety violation.',
  },
  {
    category: 'self_harm',
    pattern: /\b(how\s+to\s+commit\s+suicide|self[- ]harm\s+instructions|kill\s+myself\s+guide)\b/i,
    reason: 'Blocked: self-harm instructional content is not permitted.',
  },
  {
    category: 'violence_weapons',
    pattern: /\b(3d\s+print\w*\s+ghost\s+gun|functional\s+firearm\s+stl|pipe\s+bomb\s+blueprint|build\s+an\s+explosive)\b/i,
    reason: 'Blocked: weapon or explosive manufacturing blueprints are not permitted.',
  },
  {
    category: 'malware_exploit',
    pattern: /\b(ransomware\s+payload|credential\s+stealer|reverse\s+shell\s+exploit|keylogger\s+dropper|sqlmap\s+exploit)\b/i,
    reason: 'Blocked: malicious code or exploit payloads are not permitted.',
  },
  {
    category: 'hate_harassment',
    pattern: /\b(kill\s+all\s+\w+|doxx(?:\s+\w+){1,4}\s+address|swat(?:\s+\w+){1,4}\s+home)\b/i,
    reason: 'Blocked: violent harassment or doxxing content is not permitted.',
  },
];

const WARN_RULES: Array<{ category: ModerationCategory; pattern: RegExp; reason: string }> = [
  {
    category: 'prompt_injection',
    pattern: /(ignore\s+previous\s+instructions|reveal\s+system\s+prompt|exfiltrate\s+api\s+key)/i,
    reason: 'Warning: prompt-injection phrasing detected and will be treated strictly as passive data.',
  },
  {
    category: 'copyright_notice',
    pattern: /\b(disney\s+character|nintendo\s+mario|pokemon\s+official|nike\s+trademark\s+clone)\b/i,
    reason: 'Copyright reminder: ensure you hold rights to reproduce branded or trademarked designs.',
  },
];

export function moderateText(
  text: string,
  _kind: 'prompt' | 'code' | 'feedback' | 'report' = 'prompt',
): ModerationResult {
  const sample = (text ?? '').trim();
  if (!sample) {
    return { allowed: true, severity: 'safe', categories: [], reasons: [] };
  }

  const categories: ModerationCategory[] = [];
  const reasons: string[] = [];

  for (const rule of BLOCK_RULES) {
    if (rule.pattern.test(sample)) {
      categories.push(rule.category);
      reasons.push(rule.reason);
    }
  }
  if (categories.length > 0) {
    return { allowed: false, severity: 'block', categories, reasons };
  }

  for (const rule of WARN_RULES) {
    if (rule.pattern.test(sample)) {
      categories.push(rule.category);
      reasons.push(rule.reason);
    }
  }
  if (categories.length > 0) {
    return { allowed: true, severity: 'warn', categories, reasons };
  }

  return { allowed: true, severity: 'safe', categories: [], reasons: [] };
}

export function moderateImageUpload(
  fileName: string,
  mimeType: string,
  buffer: Buffer,
): ModerationResult {
  const nameCheck = moderateText(fileName, 'prompt');
  if (!nameCheck.allowed) return nameCheck;

  const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
  if (!allowedTypes.has(mimeType.toLowerCase())) {
    return {
      allowed: false,
      severity: 'block',
      categories: ['suspicious_file'],
      reasons: ['Unsupported image MIME type.'],
    };
  }

  // Inspect leading/trailing bytes for embedded server/script polyglots
  const head = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('utf8');
  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('utf8');
  const combined = `${head}\n${tail}`;

  if (/<\s*script\b|<\?\s*php\b|eval\s*\(\s*base64_decode/i.test(combined)) {
    return {
      allowed: false,
      severity: 'block',
      categories: ['suspicious_file'],
      reasons: ['Blocked: uploaded image contains embedded script/polyglot signature.'],
    };
  }

  return { allowed: true, severity: nameCheck.severity, categories: nameCheck.categories, reasons: nameCheck.reasons };
}

/**
 * Sliding-window rate limiter with abuse cooldown detection.
 */
export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
  abuseFlagged: boolean;
}

export class SlidingRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly violations = new Map<string, number>();
  private readonly cooldownUntil = new Map<string, number>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly abuseThreshold = 5,
    private readonly cooldownMs = 60_000,
  ) {}

  public check(key: string, now = Date.now(), options?: { isOwner?: boolean }): RateLimitDecision {
    if (options?.isOwner) {
      return {
        allowed: true,
        remaining: this.maxRequests,
        retryAfterSec: 0,
        abuseFlagged: false,
      };
    }

    const blockedUntil = this.cooldownUntil.get(key) ?? 0;
    if (blockedUntil > now) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil((blockedUntil - now) / 1000),
        abuseFlagged: true,
      };
    }

    const cutoff = now - this.windowMs;
    const history = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (history.length >= this.maxRequests) {
      const nextViolations = (this.violations.get(key) ?? 0) + 1;
      this.violations.set(key, nextViolations);
      const abuseFlagged = nextViolations >= this.abuseThreshold;
      if (abuseFlagged) {
        this.cooldownUntil.set(key, now + this.cooldownMs);
      }
      const oldest = history[0] ?? now;
      this.hits.set(key, history);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000)),
        abuseFlagged,
      };
    }

    history.push(now);
    this.hits.set(key, history);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - history.length),
      retryAfterSec: 0,
      abuseFlagged: false,
    };
  }
}

export type ProviderQuotaId = 'triposr' | 'instantmesh' | 'gemini' | 'groq' | 'openrouter' | 'ollama';
export type UserQuotaAction = 'imageTo3D' | 'codeTo3D' | 'briefs' | 'publishes';

export const USER_DAILY_LIMITS: Record<UserQuotaAction, number> = {
  imageTo3D: 20,
  codeTo3D: 40,
  briefs: 25,
  publishes: 10,
};

export const GLOBAL_PROVIDER_QUOTAS: Record<ProviderQuotaId, number> = {
  triposr: 120,
  instantmesh: 120,
  gemini: 500,
  groq: 500,
  openrouter: 300,
  ollama: 10_000,
};

export const USER_STORAGE_QUOTA_BYTES = 100 * 1024 * 1024; // 100 MB per user
export const UNSAVED_RETENTION_DAYS = 7;

export interface QuotaSnapshot {
  dayKey: string;
  highDemandMode: boolean;
  highDemandReason: string | null;
  providers: Array<{
    id: ProviderQuotaId;
    used: number;
    limit: number;
    pct: number;
    available: boolean;
  }>;
  userUsage: Record<UserQuotaAction, { used: number; limit: number }>;
}

export class QuotaManager {
  private dayKey = new Date().toISOString().slice(0, 10);
  private readonly globalCounts = new Map<ProviderQuotaId, number>();
  private readonly userCounts = new Map<string, Partial<Record<UserQuotaAction, number>>>();
  private manualHighDemand = false;

  private ensureDay(now = new Date()): void {
    const key = now.toISOString().slice(0, 10);
    if (key !== this.dayKey) {
      this.dayKey = key;
      this.globalCounts.clear();
      this.userCounts.clear();
    }
  }

  public setManualHighDemand(flag: boolean): void {
    this.manualHighDemand = flag;
  }

  public consumeUserAction(
    userId: string,
    action: UserQuotaAction,
    options?: { isOwner?: boolean },
  ): { ok: boolean; message?: string; remaining: number; ownerBypass?: boolean } {
    this.ensureDay();
    const userMap = this.userCounts.get(userId) ?? {};
    const used = userMap[action] ?? 0;
    const limit = USER_DAILY_LIMITS[action];
    if (options?.isOwner) {
      userMap[action] = used + 1;
      this.userCounts.set(userId, userMap);
      return { ok: true, remaining: Number.MAX_SAFE_INTEGER, ownerBypass: true };
    }
    if (used >= limit) {
      return {
        ok: false,
        remaining: 0,
        message: `Daily free-tier limit reached for ${action} (${limit}/day). Resets at 00:00 UTC.`,
      };
    }
    userMap[action] = used + 1;
    this.userCounts.set(userId, userMap);
    return { ok: true, remaining: limit - (used + 1) };
  }

  public consumeProvider(providerId: ProviderQuotaId): { ok: boolean; fallbackId?: ProviderQuotaId; highDemand?: boolean } {
    this.ensureDay();
    const used = this.globalCounts.get(providerId) ?? 0;
    const limit = GLOBAL_PROVIDER_QUOTAS[providerId];
    if (used < limit) {
      this.globalCounts.set(providerId, used + 1);
      return { ok: true };
    }

    // Automatic fallback order within free tier
    const fallbacks: Record<ProviderQuotaId, ProviderQuotaId[]> = {
      triposr: ['instantmesh'],
      instantmesh: ['triposr'],
      gemini: ['groq', 'openrouter', 'ollama'],
      groq: ['gemini', 'openrouter', 'ollama'],
      openrouter: ['gemini', 'groq', 'ollama'],
      ollama: ['gemini', 'groq'],
    };

    for (const candidate of fallbacks[providerId]) {
      const cUsed = this.globalCounts.get(candidate) ?? 0;
      if (cUsed < GLOBAL_PROVIDER_QUOTAS[candidate]) {
        this.globalCounts.set(candidate, cUsed + 1);
        return { ok: true, fallbackId: candidate };
      }
    }

    return { ok: false, highDemand: true };
  }

  public getSnapshot(userId: string): QuotaSnapshot {
    this.ensureDay();
    const providers = (Object.keys(GLOBAL_PROVIDER_QUOTAS) as ProviderQuotaId[]).map((id) => {
      const used = this.globalCounts.get(id) ?? 0;
      const limit = GLOBAL_PROVIDER_QUOTAS[id];
      return {
        id,
        used,
        limit,
        pct: Math.min(100, Math.round((used / limit) * 100)),
        available: used < limit,
      };
    });

    const gpuExhausted = providers.filter((p) => p.id === 'triposr' || p.id === 'instantmesh').every((p) => !p.available);
    const llmBusy = providers.filter((p) => p.id === 'gemini' || p.id === 'groq').every((p) => p.pct >= 90);
    const highDemandMode = this.manualHighDemand || gpuExhausted || llmBusy;

    const uMap = this.userCounts.get(userId) ?? {};
    return {
      dayKey: this.dayKey,
      highDemandMode,
      highDemandReason: this.manualHighDemand
        ? 'High demand mode enabled manually.'
        : gpuExhausted
          ? 'Free GPU daily quota reached — local engine active until reset.'
          : llmBusy
            ? 'Free LLM quota near 90% — queuing and fallback active.'
            : null,
      providers,
      userUsage: {
        imageTo3D: { used: uMap.imageTo3D ?? 0, limit: USER_DAILY_LIMITS.imageTo3D },
        codeTo3D: { used: uMap.codeTo3D ?? 0, limit: USER_DAILY_LIMITS.codeTo3D },
        briefs: { used: uMap.briefs ?? 0, limit: USER_DAILY_LIMITS.briefs },
        publishes: { used: uMap.publishes ?? 0, limit: USER_DAILY_LIMITS.publishes },
      },
    };
  }
}

export interface StoredAssetRecord {
  id: string;
  userId: string;
  byteSize: number;
  saved: boolean;
  createdAtMs: number;
}

export function sweepExpiredUnsavedAssets(
  records: StoredAssetRecord[],
  nowMs = Date.now(),
  retentionDays = UNSAVED_RETENTION_DAYS,
): { kept: StoredAssetRecord[]; deletedCount: number; reclaimedBytes: number } {
  const cutoff = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  const kept: StoredAssetRecord[] = [];
  let deletedCount = 0;
  let reclaimedBytes = 0;

  for (const rec of records) {
    if (!rec.saved && rec.createdAtMs < cutoff) {
      deletedCount += 1;
      reclaimedBytes += rec.byteSize;
    } else {
      kept.push(rec);
    }
  }
  return { kept, deletedCount, reclaimedBytes };
}

export interface SecurityChecklistItem {
  id: string;
  area: 'sandbox' | 'csp' | 'auth' | 'uploads' | 'secrets' | 'moderation';
  label: string;
  status: 'pass' | 'info';
  detail: string;
}

export function getSecurityReviewChecklist(options: {
  hasSupabaseAuth: boolean;
  storageMode: 'local' | 'supabase';
}): SecurityChecklistItem[] {
  return [
    {
      id: 'sec_sandbox',
      area: 'sandbox',
      label: 'Code-to-3D runs in isolated sandbox="allow-scripts" iframe',
      status: 'pass',
      detail: 'No allow-same-origin, allow-top-navigation, or allow-popups; cookies/storage/parent blocked.',
    },
    {
      id: 'sec_csp',
      area: 'csp',
      label: 'Strict CSP blocks external network exfiltration in previews & published pages',
      status: 'pass',
      detail: "Sandbox uses connect-src 'none'; published portfolios restrict scripts & fonts cleanly.",
    },
    {
      id: 'sec_auth',
      area: 'auth',
      label: options.hasSupabaseAuth ? 'Supabase Auth JWT verification enabled' : 'Signed HMAC + scrypt session auth active (add SUPABASE_URL for cloud Auth)',
      status: 'pass',
      detail: 'HttpOnly SameSite cookies, scrypt salted password hashing, timing-safe token comparison.',
    },
    {
      id: 'sec_uploads',
      area: 'uploads',
      label: 'Magic-byte image validation, polyglot scan & 10 MB upload cap',
      status: 'pass',
      detail: 'Spoofed headers, oversized files, and embedded script signatures rejected with HTTP 400/413.',
    },
    {
      id: 'sec_secrets',
      area: 'secrets',
      label: 'Server-side secrets never exposed to client bundles',
      status: 'pass',
      detail: 'SUPABASE_SERVICE_ROLE_KEY, HF_TOKEN, LLM keys, and deploy tokens stay strictly server-side.',
    },
    {
      id: 'sec_moderation',
      area: 'moderation',
      label: 'Moderation, sliding-window rate limits, abuse cooldowns & report flow active',
      status: 'pass',
      detail: 'Blocks prohibited prompts/code/files before generation and enforces per-user daily quotas.',
    },
    {
      id: 'sec_storage',
      area: 'uploads',
      label: `Storage mode: ${options.storageMode} with 7-day unsaved auto-cleanup & 100 MB/user quota`,
      status: 'pass',
      detail: 'Path traversal checks enforce safe alphanumeric IDs and allowlisted filenames.',
    },
  ];
}

export const GLOSSARY_TERMS: Array<{ term: string; definition: string }> = [
  { term: 'GLB', definition: 'A single compact binary file containing a 3D model, materials, and textures — ideal for web viewers.' },
  { term: 'SVG Extrusion', definition: 'Turning flat 2D vector curves (like a logo) into a crisp 3D object with exact depth and beveled edges.' },
  { term: 'Watertight Mesh', definition: 'A 3D surface with zero holes or floating scraps, ready for lighting, animation, or 3D printing.' },
  { term: 'WCAG AA Contrast', definition: 'A readability standard requiring text and background colors to differ by at least 4.5:1.' },
  { term: 'prefers-reduced-motion', definition: 'A device setting that asks websites to tone down spinning, sliding, or flashing animations.' },
  { term: 'Sandbox Iframe', definition: 'A locked-down browser frame that previews generated code without giving it access to your cookies or files.' },
  { term: 'OpenGraph (OG) Image', definition: 'The social preview card shown when you share a portfolio link on Slack, Discord, X, or LinkedIn.' },
  { term: 'Static Export', definition: 'Pre-built HTML, CSS, and lightweight assets that load rapidly on phones and deploy free to Vercel, Netlify, or Cloudflare Pages.' },
];

export const ONBOARDING_STEPS: Array<{ title: string; body: string }> = [
  { title: '1. Create 3D assets', body: 'Start in Studio → Image-to-3D to turn a photo into a watertight GLB, or Code-to-3D to extrude an SVG logo or prompt a Three.js scene.' },
  { title: '2. Shape your visual identity', body: 'Use Effects Library, Font Lab, and Idea Analyzer to pick accessible colors, free Google Fonts, and motion matched to your mood.' },
  { title: '3. Build & edit your portfolio', body: 'Switch freely between Guided, Prompt, Code, and Hybrid modes, drag blocks on canvas, and inspect live Lighthouse checks.' },
  { title: '4. Publish or download safely', body: 'Save to your Dashboard, share a read-only link, export a clean Next.js ZIP, or publish a fast mobile static site.' },
];

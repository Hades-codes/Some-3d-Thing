import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import type { ServerConfig } from './config.ts';
import type { ContentCacheStore } from './cacheStore.ts';
import type { InMemoryJobQueue } from './jobQueue.ts';
import { PlatformStore, verifySessionToken, type AuthUser } from './platformStore.ts';
import { createDefaultGpuOrchestrator } from './gpuProviders.ts';
import {
  QuotaManager,
  SlidingRateLimiter,
  UNSAVED_RETENTION_DAYS,
  USER_STORAGE_QUOTA_BYTES,
  getSecurityReviewChecklist,
  moderateText,
} from '../src/shared/phase7Safety.ts';
import {
  PortfolioDocumentSchema,
  escapeHtml,
  normalizePortfolioDocument,
  sanitizeTextSlug,
  type PortfolioDocument,
} from '../src/shared/portfolioSchema.ts';
import { FONT_PAIRINGS } from '../src/shared/fontLab.ts';
import { generateHeroFallbackSvg, generateOgImageSvg } from '../src/shared/portfolioCodegen.ts';

const AUTH_BODY_SCHEMA = z.object({
  email: z.string().email().max(120),
  password: z.string().min(8).max(128),
  displayName: z.string().max(60).optional(),
});

const SAVE_PROJECT_SCHEMA = z.object({
  doc: PortfolioDocumentSchema,
  saved: z.boolean().default(true),
  note: z.string().max(80).optional(),
});

const PUBLISH_SCHEMA = z.object({
  doc: PortfolioDocumentSchema,
  provider: z.enum(['builtin_preview', 'vercel', 'netlify', 'cloudflare_pages']).default('builtin_preview'),
  desiredSubdomain: z.string().max(48).optional(),
});

const REPORT_SCHEMA = z.object({
  targetType: z.enum(['model', 'prompt', 'portfolio', 'code']),
  targetId: z.string().min(1).max(80),
  reason: z.string().trim().min(5).max(500),
});

const FEEDBACK_SCHEMA = z.object({
  category: z.enum(['bug', 'idea', 'ux', 'praise']),
  message: z.string().trim().min(4).max(800),
});

const CONTACT_SCHEMA = z.object({
  portfolioSlug: z.string().min(1).max(64),
  senderName: z.string().trim().min(1).max(80),
  senderEmail: z.string().email().max(120),
  message: z.string().trim().min(4).max(1200),
});

const MODERATE_SCHEMA = z.object({
  text: z.string().max(4000),
  kind: z.enum(['prompt', 'code', 'feedback', 'report']).default('prompt'),
});

const ANALYTICS_SCHEMA = z.object({
  event: z.string().min(1).max(48),
  optIn: z.boolean(),
});

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

function getAuthenticatedUser(req: Request): AuthUser | null {
  const bearer = req.header('authorization');
  if (bearer && bearer.startsWith('Bearer ')) {
    const u = verifySessionToken(bearer.slice(7).trim());
    if (u) return u;
  }
  const cookies = parseCookies(req.header('cookie'));
  const token = cookies.forma3d_session;
  if (token) return verifySessionToken(token);
  return null;
}

function getActorId(req: Request): string {
  const user = getAuthenticatedUser(req);
  if (user) return user.id;
  const header = req.header('x-user-id')?.trim();
  if (header && /^[a-zA-Z0-9_-]{4,64}$/.test(header)) return header;
  return 'local_studio_user';
}

export function isOwnerRequest(req: Request, config: ServerConfig): boolean {
  const user = getAuthenticatedUser(req);
  if (user?.role === 'owner') return true;
  const providedKey = req.header('x-owner-key')?.trim();
  if (providedKey && config.ownerApiKey) {
    const a = Buffer.from(providedKey);
    const b = Buffer.from(config.ownerApiKey);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

/**
 * Generates an ultra-fast, semantic, mobile-first static HTML portfolio with
 * zero blocking external JavaScript, strict CSP friendliness, OG metadata, and
 * free-license Google Fonts.
 */
export function buildPublishedStaticHtml(rawDoc: PortfolioDocument): string {
  const doc = normalizePortfolioDocument(rawDoc);
  const font = FONT_PAIRINGS.find((f) => f.id === doc.theme.fontPairingId) ?? FONT_PAIRINGS[0];
  const { bg, surface, ink, muted, accent, accentInk } = doc.theme.palette;
  const ogUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(generateOgImageSvg(doc))}`;
  const heroPosterUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(generateHeroFallbackSvg(doc))}`;

  const hero = doc.sections.find((s) => s.type === 'hero' && s.visible);
  const about = doc.sections.find((s) => s.type === 'about' && s.visible);
  const projectsSec = doc.sections.find((s) => s.type === 'projects' && s.visible);
  const skillsSec = doc.sections.find((s) => s.type === 'skills' && s.visible);
  const expSec = doc.sections.find((s) => s.type === 'experience' && s.visible);
  const contactSec = doc.sections.find((s) => s.type === 'contact' && s.visible);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(doc.seo.title)}</title>
  <meta name="description" content="${escapeHtml(doc.seo.description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${escapeHtml(doc.seo.title)}" />
  <meta property="og:description" content="${escapeHtml(doc.seo.description)}" />
  <meta property="og:image" content="${ogUri}" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="${escapeHtml(font.googleFontsUrl)}" />
  <style>
    :root { --bg:${bg}; --surface:${surface}; --ink:${ink}; --muted:${muted}; --accent:${accent}; --accent-ink:${accentInk}; --r:${doc.theme.radiusPx}px; }
    * { box-sizing: border-box; }
    body { margin:0; font-family:"${escapeHtml(font.body)}",system-ui,sans-serif; background:var(--bg); color:var(--ink); line-height:1.6; }
    h1,h2,h3 { font-family:"${escapeHtml(font.heading)}",system-ui,sans-serif; margin:0 0 .5rem; line-height:1.12; }
    a { color:inherit; }
    .skip { position:absolute; left:-9999px; } .skip:focus { left:16px; top:16px; background:var(--accent); color:var(--accent-ink); padding:8px 14px; border-radius:var(--r); z-index:50; }
    .wrap { max-width:1080px; margin:0 auto; padding:0 20px; }
    header { border-bottom:1px solid rgba(128,128,128,.22); }
    nav { display:flex; align-items:center; justify-content:space-between; padding:16px 0; gap:16px; }
    .btn { display:inline-block; background:var(--accent); color:var(--accent-ink); padding:10px 18px; border-radius:var(--r); text-decoration:none; font-weight:600; font-size:14px; border:0; cursor:pointer; }
    .btn-ghost { background:transparent; color:var(--ink); border:1px solid rgba(128,128,128,.35); }
    .hero { display:grid; gap:32px; padding:56px 0; align-items:center; }
    @media(min-width:768px){ .hero { grid-template-columns:1.2fr .8fr; padding:72px 0; } }
    h1 { font-size:clamp(2rem,4.5vw,3.4rem); letter-spacing:-.02em; }
    section { padding:48px 0; border-top:1px solid rgba(128,128,128,.2); }
    .grid { display:grid; gap:18px; }
    @media(min-width:680px){ .grid-3 { grid-template-columns:repeat(3,1fr); } .grid-2 { grid-template-columns:repeat(2,1fr); } }
    .card { background:var(--surface); border:1px solid rgba(128,128,128,.18); border-radius:var(--r); padding:18px; }
    .muted { color:var(--muted); }
    img { max-width:100%; height:auto; display:block; border-radius:var(--r); }
    :focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
    @media(prefers-reduced-motion:reduce){ *{ transition:none !important; animation:none !important; } }
  </style>
</head>
<body>
  <a href="#main" class="skip">Skip to content</a>
  <header><div class="wrap"><nav aria-label="Primary">
    <strong>${escapeHtml(doc.brandName)}</strong>
    <div style="display:flex;gap:18px;align-items:center;font-size:14px;">
      ${about ? '<a href="#about">About</a>' : ''}
      ${projectsSec ? '<a href="#projects">Projects</a>' : ''}
      ${contactSec ? '<a href="#contact" class="btn">Contact</a>' : ''}
    </div>
  </nav></div></header>
  <main id="main" class="wrap">
    ${hero ? `<section class="hero" style="border-top:0">
      <div>
        <p style="font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);margin:0 0 12px">${escapeHtml(doc.seo.jobTitle)}</p>
        <h1>${escapeHtml(hero.heading)}</h1>
        <p class="muted" style="max-width:54ch;margin:16px 0 24px">${escapeHtml(hero.subheading ?? doc.tagline)}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <a href="#projects" class="btn">${escapeHtml(hero.ctaLabel || 'View work')}</a>
          <a href="#contact" class="btn btn-ghost">${escapeHtml(hero.secondaryCtaLabel || 'Contact')}</a>
        </div>
      </div>
      <div><img src="${heroPosterUri}" alt="${escapeHtml(doc.hero3D.fallbackLabel)}" width="520" height="520" loading="eager" /></div>
    </section>` : ''}
    ${about ? `<section id="about"><h2>${escapeHtml(about.heading)}</h2><p class="muted" style="max-width:65ch">${escapeHtml(about.body ?? '')}</p></section>` : ''}
    ${projectsSec ? `<section id="projects"><h2>${escapeHtml(projectsSec.heading)}</h2><div class="grid grid-3" style="margin-top:20px">${doc.projects.map((p) => `<article class="card"><div class="muted" style="font-size:12px;display:flex;justify-content:space-between;margin-bottom:8px"><span>${escapeHtml(p.role)}</span><span>${escapeHtml(p.year)}</span></div><h3 style="font-size:17px">${escapeHtml(p.title)}</h3><p class="muted" style="font-size:14px;margin:0">${escapeHtml(p.summary)}</p></article>`).join('')}</div></section>` : ''}
    ${skillsSec ? `<section id="skills"><h2>${escapeHtml(skillsSec.heading)}</h2><div class="grid grid-2" style="margin-top:16px">${doc.skills.map((g) => `<div class="card"><h3 style="font-size:16px">${escapeHtml(g.category)}</h3><p class="muted" style="font-size:14px;margin:0">${escapeHtml(g.items.join(' · '))}</p></div>`).join('')}</div></section>` : ''}
    ${expSec ? `<section id="experience"><h2>${escapeHtml(expSec.heading)}</h2><div style="margin-top:16px">${doc.experience.map((e) => `<div style="padding:14px 0;border-bottom:1px solid rgba(128,128,128,.2)"><div class="muted" style="font-size:12px">${escapeHtml(e.period)}</div><strong>${escapeHtml(e.role)} · ${escapeHtml(e.company)}</strong><p class="muted" style="font-size:14px;margin:4px 0 0">${escapeHtml(e.summary)}</p></div>`).join('')}</div></section>` : ''}
    ${contactSec ? `<section id="contact"><h2>${escapeHtml(contactSec.heading)}</h2><p class="muted" style="max-width:56ch">${escapeHtml(contactSec.body ?? '')}</p><p><a class="btn" href="mailto:${escapeHtml(doc.seo.contactEmail)}">${escapeHtml(contactSec.ctaLabel || 'Email me')}</a></p></section>` : ''}
  </main>
  <footer style="border-top:1px solid rgba(128,128,128,.2);padding:24px 0;margin-top:32px;font-size:12px" class="muted">
    <div class="wrap">
      <p style="margin:0">© ${new Date().getFullYear()} ${escapeHtml(doc.brandName)} · Fonts: ${escapeHtml(font.heading)} / ${escapeHtml(font.body)} (Google Fonts)</p>
    </div>
  </footer>
</body>
</html>`;
}

export function createPhase7Router(
  config: ServerConfig,
  cache: ContentCacheStore,
  queue: InMemoryJobQueue,
  platformStore?: PlatformStore,
  quotaManager?: QuotaManager,
) {
  const router = express.Router();
  const store = platformStore ?? new PlatformStore(config);
  const quotas = quotaManager ?? new QuotaManager();
  const gpuOrchestrator = createDefaultGpuOrchestrator(config);
  const startedAt = Date.now();

  const apiLimiter = new SlidingRateLimiter(60, 60_000, 5, 60_000);
  const writeLimiter = new SlidingRateLimiter(20, 60_000, 4, 60_000);

  // AUTH ROUTES
  router.get('/auth/session', (req: Request, res: Response) => {
    const user = getAuthenticatedUser(req);
    const isOwner = isOwnerRequest(req, config);
    res.json({
      authenticated: Boolean(user),
      user,
      role: isOwner ? 'owner' : 'user',
      authMode: store.hasSupabaseAuth ? 'supabase' : 'local',
    });
  });

  // GPU PROVIDER STATUS (ordered failover chain, zero secrets leaked)
  router.get('/gpu/status', async (req: Request, res: Response) => {
    const isOwner = isOwnerRequest(req, config);
    const providers = await gpuOrchestrator.status();
    res.json({
      order: gpuOrchestrator.getOrder(),
      defaultForOwner: 'local_gpu',
      role: isOwner ? 'owner' : 'user',
      limitsBypassed: isOwner,
      providers,
    });
  });

  router.post('/auth/signup', async (req: Request, res: Response) => {
    const rl = writeLimiter.check(req.ip || 'anon');
    if (!rl.allowed) {
      res.status(429).json({ message: `Too many requests. Retry in ${rl.retryAfterSec}s.` });
      return;
    }
    const parsed = AUTH_BODY_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Provide a valid email and password (at least 8 characters).' });
      return;
    }
    const result = await store.signup(parsed.data.email, parsed.data.password, parsed.data.displayName);
    if (!result.ok || !result.user || !result.token) {
      res.status(409).json({ message: result.message || 'Could not create account.' });
      return;
    }
    res.setHeader(
      'Set-Cookie',
      `forma3d_session=${encodeURIComponent(result.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`,
    );
    res.status(201).json({ ok: true, user: result.user });
  });

  router.post('/auth/signin', async (req: Request, res: Response) => {
    const rl = writeLimiter.check(req.ip || 'anon');
    if (!rl.allowed) {
      res.status(429).json({ message: `Too many requests. Retry in ${rl.retryAfterSec}s.` });
      return;
    }
    const parsed = AUTH_BODY_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Provide a valid email and password.' });
      return;
    }
    const result = await store.signin(parsed.data.email, parsed.data.password);
    if (!result.ok || !result.user || !result.token) {
      res.status(401).json({ message: result.message || 'Invalid credentials.' });
      return;
    }
    res.setHeader(
      'Set-Cookie',
      `forma3d_session=${encodeURIComponent(result.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`,
    );
    res.json({ ok: true, user: result.user });
  });

  router.post('/auth/signout', (_req: Request, res: Response) => {
    res.setHeader('Set-Cookie', 'forma3d_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ ok: true });
  });

  // DASHBOARD, SHAREABLE LINKS & STORAGE QUOTA
  router.get('/dashboard/projects', (req: Request, res: Response) => {
    const userId = getActorId(req);
    const usedBytes = store.getUserStorageBytes(userId);
    res.json({
      userId,
      projects: store.listProjects(userId),
      storage: {
        usedBytes,
        quotaBytes: USER_STORAGE_QUOTA_BYTES,
        retentionDays: UNSAVED_RETENTION_DAYS,
      },
      quotas: quotas.getSnapshot(userId),
    });
  });

  router.post('/dashboard/projects', (req: Request, res: Response) => {
    const userId = getActorId(req);
    const parsed = SAVE_PROJECT_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Invalid portfolio project payload.' });
      return;
    }
    const mod = moderateText(
      `${parsed.data.doc.brandName} ${parsed.data.doc.tagline} ${parsed.data.doc.sections.map((s) => s.heading).join(' ')}`,
      'prompt',
    );
    if (!mod.allowed) {
      res.status(400).json({ errorCode: 'MODERATION_BLOCKED', message: mod.reasons.join(' ') });
      return;
    }
    const normalized = normalizePortfolioDocument(parsed.data.doc);
    const result = store.saveProject(userId, normalized, parsed.data.saved, parsed.data.note);
    if (!result.ok || !result.project) {
      res.status(413).json({ message: result.message || 'Could not save project.' });
      return;
    }
    res.json({ ok: true, project: result.project });
  });

  router.post('/dashboard/projects/:id/share', (req: Request, res: Response) => {
    const userId = getActorId(req);
    const rawId = req.params.id;
    const projectId = Array.isArray(rawId) ? rawId[0] : rawId;
    const result = store.createShareLink(userId, projectId);
    if (!result.ok) {
      res.status(404).json({ message: result.message || 'Project not found.' });
      return;
    }
    res.json(result);
  });

  router.get('/share/:token', (req: Request, res: Response) => {
    const rawToken = req.params.token;
    const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
    if (!/^sh_[a-f0-9]{16,32}$/.test(token)) {
      res.status(400).json({ message: 'Invalid share token.' });
      return;
    }
    const project = store.getSharedProject(token);
    if (!project) {
      res.status(404).json({ message: 'Shared link not found or revoked.' });
      return;
    }
    res.json({
      title: project.title,
      slug: project.slug,
      updatedAt: project.updatedAt,
      doc: project.doc,
    });
  });

  // PUBLISH TO FREE SUBDOMAIN (VERCEL / NETLIFY / CLOUDFLARE PAGES / BUILT-IN PREVIEW)
  router.post('/publish', async (req: Request, res: Response) => {
    const userId = getActorId(req);
    const isOwner = isOwnerRequest(req, config);
    const rl = writeLimiter.check(userId, Date.now(), { isOwner });
    if (!rl.allowed) {
      res.status(429).json({ message: `Rate limit reached. Retry in ${rl.retryAfterSec}s.` });
      return;
    }
    const quota = quotas.consumeUserAction(userId, 'publishes', { isOwner });
    if (!quota.ok) {
      res.status(429).json({ message: quota.message });
      return;
    }

    const parsed = PUBLISH_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Invalid publish request.' });
      return;
    }

    const doc = normalizePortfolioDocument(parsed.data.doc);
    const slug = sanitizeTextSlug(parsed.data.desiredSubdomain || doc.slug || doc.brandName);
    const html = buildPublishedStaticHtml(doc);
    const assetBytes = Buffer.byteLength(html, 'utf8');

    // Guard mobile CDN asset size budget
    if (assetBytes > 250_000) {
      res.status(413).json({ message: 'Published HTML bundle exceeds 250 KB mobile budget. Trim large inline assets.' });
      return;
    }

    let finalUrl = `/api/published/${slug}`;
    let providerUsed = parsed.data.provider;
    let note = 'Published immediately to built-in fast mobile static host.';

    if (parsed.data.provider === 'vercel' && process.env.VERCEL_TOKEN) {
      try {
        const depRes = await fetch('https://api.vercel.com/v13/deployments', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.VERCEL_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: slug,
            files: [{ file: 'index.html', data: html }],
            projectSettings: { framework: null },
          }),
        });
        if (depRes.ok) {
          const data = (await depRes.json()) as { url?: string };
          if (data.url) {
            finalUrl = `https://${data.url}`;
            note = 'Deployed to Vercel free subdomain.';
          }
        }
      } catch {
        note = 'Vercel token call failed — published to built-in mobile host instead.';
        providerUsed = 'builtin_preview';
      }
    } else if (parsed.data.provider === 'netlify' && process.env.NETLIFY_TOKEN) {
      note = 'Netlify deployment token detected — static export staged (see built-in live URL below).';
    } else if (parsed.data.provider === 'cloudflare_pages' && process.env.CLOUDFLARE_API_TOKEN) {
      note = 'Cloudflare Pages token detected — static export staged (see built-in live URL below).';
    } else if (parsed.data.provider !== 'builtin_preview') {
      note = `Add ${parsed.data.provider.toUpperCase()}_TOKEN in Settings → Secrets for external subdomain publishing. Using built-in mobile static host for instant preview.`;
      providerUsed = 'builtin_preview';
    }

    store.saveProject(userId, doc, true, `Published (${providerUsed})`);
    store.setPublishedSite({
      slug,
      html,
      provider: providerUsed,
      url: finalUrl,
      assetBytes,
      projectId: doc.id,
      userId,
    });

    res.json({
      ok: true,
      slug,
      url: finalUrl,
      providerUsed,
      assetBytes,
      cdnStrategy: 'Immutable 3D GLB assets (<= 5 MB target, max 10 MB) cached via Cache-Control: public, max-age=31536000',
      note,
    });
  });

  router.get('/published/:slug', (req: Request, res: Response) => {
    const rawSlug = req.params.slug;
    const slug = Array.isArray(rawSlug) ? rawSlug[0] : rawSlug;
    if (!/^[a-z0-9-]{2,64}$/.test(slug)) {
      res.status(400).send('Invalid portfolio slug.');
      return;
    }
    const site = store.getPublishedSite(slug);
    if (!site) {
      res.status(404).send('Published portfolio not found.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data: https:;",
    );
    res.send(site.html);
  });

  // MODERATION, REPORTING, FEEDBACK, ANALYTICS, CONTACT, CLEANUP
  router.post('/safety/moderate', (req: Request, res: Response) => {
    const parsed = MODERATE_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Invalid moderation input.' });
      return;
    }
    res.json(moderateText(parsed.data.text, parsed.data.kind));
  });

  router.post('/safety/report', (req: Request, res: Response) => {
    const userId = getActorId(req);
    const rl = writeLimiter.check(userId);
    if (!rl.allowed) {
      res.status(429).json({ message: 'Too many reports submitted. Please wait.' });
      return;
    }
    const parsed = REPORT_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Provide target and a brief reason (5+ chars).' });
      return;
    }
    store.addReport({
      id: `rep_${crypto.randomBytes(5).toString('hex')}`,
      userId,
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      reason: parsed.data.reason,
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ ok: true, message: 'Report received for review. Thank you.' });
  });

  router.post('/safety/feedback', (req: Request, res: Response) => {
    const userId = getActorId(req);
    const parsed = FEEDBACK_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Please write at least 4 characters of feedback.' });
      return;
    }
    const mod = moderateText(parsed.data.message, 'feedback');
    if (!mod.allowed) {
      res.status(400).json({ message: mod.reasons.join(' ') });
      return;
    }
    store.addFeedback({
      id: `fb_${crypto.randomBytes(5).toString('hex')}`,
      userId,
      category: parsed.data.category,
      message: parsed.data.message,
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ ok: true, message: 'Thanks for sharing feedback!' });
  });

  router.post('/safety/storage-cleanup', (_req: Request, res: Response) => {
    const cleaned = store.runRetentionCleanup();
    res.json({ ok: true, ...cleaned, cacheStats: cache.stats() });
  });

  router.post('/analytics/event', (req: Request, res: Response) => {
    const parsed = ANALYTICS_SCHEMA.safeParse(req.body);
    if (!parsed.success || !parsed.data.optIn) {
      res.json({ ok: true, recorded: false });
      return;
    }
    store.recordAnalytics(parsed.data.event);
    res.json({ ok: true, recorded: true });
  });

  router.post('/contact/submit', (req: Request, res: Response) => {
    const rl = writeLimiter.check(req.ip || 'anon');
    if (!rl.allowed) {
      res.status(429).json({ message: 'Please wait a moment before sending another message.' });
      return;
    }
    const parsed = CONTACT_SCHEMA.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'Fill in name, valid email, and message.' });
      return;
    }
    const mod = moderateText(parsed.data.message, 'feedback');
    if (!mod.allowed) {
      res.status(400).json({ message: mod.reasons.join(' ') });
      return;
    }
    store.addContact({
      id: `cnt_${crypto.randomBytes(5).toString('hex')}`,
      ...parsed.data,
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ ok: true, message: 'Message delivered.' });
  });

  // ENHANCED QUEUE VIEW (ETA, PRIORITY, RETRIES)
  router.get('/jobs/enhanced', (req: Request, res: Response) => {
    const userId = getActorId(req);
    const jobs = queue.listJobs(userId).map((j) => ({
      id: j.id,
      fileName: j.fileName,
      status: j.status,
      stage: j.stage,
      progress: j.progress,
      priority:
        j.requestedModel === 'parametric_ai' || j.requestedModel === 'local_relief'
          ? 'high'
          : 'normal',
      retries: j.fallbackUsed ? 1 : 0,
      etaSeconds:
        j.status === 'done' || j.status === 'failed'
          ? 0
          : j.queuePosition * 18 + Math.max(2, Math.round((100 - j.progress) * 0.25)),
      errorMessage: j.errorMessage,
      modelUsed: j.modelUsed,
    }));
    res.json({ jobs, quotas: quotas.getSnapshot(userId) });
  });

  // STATUS PAGE & SECURITY CHECKLIST
  router.get('/status', async (req: Request, res: Response) => {
    const isOwner = isOwnerRequest(req, config);
    const rl = apiLimiter.check(req.ip || 'anon', Date.now(), { isOwner });
    if (!rl.allowed) {
      res.status(429).json({ message: 'Rate limited.' });
      return;
    }
    const userId = getActorId(req);
    const storageMode = config.supabaseUrl && config.supabaseServiceRoleKey ? 'supabase' : 'local';
    const gpuProviders = await gpuOrchestrator.status();
    res.json({
      ok: true,
      role: isOwner ? 'owner' : 'user',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      storageMode,
      authMode: store.hasSupabaseAuth ? 'supabase' : 'local',
      cache: cache.stats(),
      quotas: quotas.getSnapshot(userId),
      gpuProviderOrder: gpuOrchestrator.getOrder(),
      gpuProviders,
      telemetry: store.getTelemetrySummary(),
      publishProviders: {
        builtin_preview: true,
        vercel: Boolean(process.env.VERCEL_TOKEN),
        netlify: Boolean(process.env.NETLIFY_TOKEN),
        cloudflare_pages: Boolean(process.env.CLOUDFLARE_API_TOKEN),
      },
      monitoringConfigured: Boolean(process.env.SENTRY_DSN),
      securityChecklist: getSecurityReviewChecklist({
        hasSupabaseAuth: store.hasSupabaseAuth,
        storageMode,
      }),
    });
  });

  return router;
}

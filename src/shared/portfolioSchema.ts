import { z } from 'zod';
import { EFFECTS_LIBRARY } from './effectsSearch.ts';
import { FONT_PAIRINGS, computeContrastRatio, ensureAccessibleInk } from './fontLab.ts';

export const HEX_COLOR_SCHEMA = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const PortfolioModeSchema = z.enum(['guided', 'prompt', 'code', 'hybrid']);
export type PortfolioMode = z.infer<typeof PortfolioModeSchema>;

export const PortfolioSectionTypeSchema = z.enum([
  'hero',
  'about',
  'projects',
  'skills',
  'experience',
  'contact',
]);
export type PortfolioSectionType = z.infer<typeof PortfolioSectionTypeSchema>;

export const PortfolioPaletteSchema = z.object({
  bg: HEX_COLOR_SCHEMA,
  surface: HEX_COLOR_SCHEMA,
  ink: HEX_COLOR_SCHEMA,
  muted: HEX_COLOR_SCHEMA,
  accent: HEX_COLOR_SCHEMA,
  accentInk: HEX_COLOR_SCHEMA,
});
export type PortfolioPalette = z.infer<typeof PortfolioPaletteSchema>;

export const PortfolioThemeSchema = z.object({
  name: z.string().min(1).max(60),
  darkMode: z.boolean(),
  palette: PortfolioPaletteSchema,
  fontPairingId: z.string().min(1).max(60),
  radiusPx: z.number().min(0).max(28),
  headingScale: z.number().min(0.8).max(1.6),
  spacingDensity: z.enum(['compact', 'balanced', 'airy']),
});
export type PortfolioTheme = z.infer<typeof PortfolioThemeSchema>;

export const Portfolio3DConfigSchema = z.object({
  enabled: z.boolean(),
  shape: z.enum(['torusKnot', 'icosahedron', 'vase', 'monolith', 'custom_glb']),
  placement: z.enum(['right', 'behind_name', 'left']),
  color: HEX_COLOR_SCHEMA,
  metalness: z.number().min(0).max(1),
  roughness: z.number().min(0.05).max(1),
  floatSpeed: z.number().min(0).max(2.5),
  fallbackLabel: z.string().min(2).max(120),
  customGlbUrl: z.string().max(400).optional(),
});
export type Portfolio3DConfig = z.infer<typeof Portfolio3DConfigSchema>;

export const PortfolioAssetSchema = z.object({
  id: z.string().min(1).max(48),
  label: z.string().min(1).max(80),
  url: z.string().max(8000),
  alt: z.string().min(3).max(180),
  source: z.enum(['studio_3d', 'stock_unsplash', 'stock_pexels', 'ai_generated', 'user_upload']),
  attributionText: z.string().min(1).max(180),
  attributionUrl: z.string().max(300).optional(),
  license: z.string().min(1).max(120),
});
export type PortfolioAsset = z.infer<typeof PortfolioAssetSchema>;

export const BlockOverrideSchema = z.object({
  x: z.number().min(-180).max(180),
  y: z.number().min(-120).max(120),
  widthPct: z.number().min(55).max(100),
  scale: z.number().min(0.8).max(1.35),
  textAlign: z.enum(['left', 'center', 'right']),
});
export type BlockOverride = z.infer<typeof BlockOverrideSchema>;

export const PortfolioProjectItemSchema = z.object({
  id: z.string().min(1).max(48),
  title: z.string().min(1).max(80),
  summary: z.string().min(4).max(240),
  role: z.string().min(1).max(60),
  year: z.string().min(2).max(12),
  tags: z.array(z.string().min(1).max(32)).max(5),
  linkUrl: z.string().max(260).optional(),
  assetId: z.string().max(48).optional(),
});
export type PortfolioProjectItem = z.infer<typeof PortfolioProjectItemSchema>;

export const PortfolioSkillGroupSchema = z.object({
  id: z.string().min(1).max(48),
  category: z.string().min(1).max(48),
  items: z.array(z.string().min(1).max(40)).min(1).max(10),
});
export type PortfolioSkillGroup = z.infer<typeof PortfolioSkillGroupSchema>;

export const PortfolioExperienceItemSchema = z.object({
  id: z.string().min(1).max(48),
  role: z.string().min(1).max(80),
  company: z.string().min(1).max(80),
  period: z.string().min(2).max(40),
  summary: z.string().min(4).max(220),
});
export type PortfolioExperienceItem = z.infer<typeof PortfolioExperienceItemSchema>;

export const PortfolioSectionSchema = z.object({
  id: z.string().min(1).max(48),
  type: PortfolioSectionTypeSchema,
  visible: z.boolean(),
  heading: z.string().min(1).max(120),
  subheading: z.string().max(220).optional(),
  body: z.string().max(1200).optional(),
  ctaLabel: z.string().max(40).optional(),
  secondaryCtaLabel: z.string().max(40).optional(),
  override: BlockOverrideSchema.default({
    x: 0,
    y: 0,
    widthPct: 100,
    scale: 1,
    textAlign: 'left',
  }),
});
export type PortfolioSection = z.infer<typeof PortfolioSectionSchema>;

export const PortfolioSeoSchema = z.object({
  title: z.string().min(5).max(80),
  description: z.string().min(20).max(180),
  canonicalUrl: z.string().max(260),
  authorName: z.string().min(2).max(80),
  jobTitle: z.string().min(2).max(80),
  location: z.string().max(80),
  contactEmail: z.string().max(120),
});
export type PortfolioSeo = z.infer<typeof PortfolioSeoSchema>;

export const PortfolioDocumentSchema = z.object({
  id: z.string().min(1).max(64),
  slug: z.string().regex(/^[a-z0-9-]+$/).min(2).max(64),
  templateId: z.string().min(1).max(64),
  brandName: z.string().min(1).max(80),
  tagline: z.string().min(2).max(160),
  theme: PortfolioThemeSchema,
  hero3D: Portfolio3DConfigSchema,
  sections: z.array(PortfolioSectionSchema).min(3).max(8),
  projects: z.array(PortfolioProjectItemSchema).min(1).max(8),
  skills: z.array(PortfolioSkillGroupSchema).min(1).max(6),
  experience: z.array(PortfolioExperienceItemSchema).min(1).max(6),
  assets: z.array(PortfolioAssetSchema).max(12),
  selectedEffectIds: z.array(z.string().min(1).max(60)).min(1).max(5),
  seo: PortfolioSeoSchema,
  reducedMotionRespect: z.boolean().default(true),
  customCodeOverride: z.string().max(32000).optional(),
  updatedAt: z.string(),
});
export type PortfolioDocument = z.infer<typeof PortfolioDocumentSchema>;

export const PortfolioPatchSchema = z.object({
  summary: z.string().min(2).max(200),
  headingScale: z.number().min(0.8).max(1.6).optional(),
  spacingDensity: z.enum(['compact', 'balanced', 'airy']).optional(),
  radiusPx: z.number().min(0).max(28).optional(),
  darkMode: z.boolean().optional(),
  fontPairingId: z.string().max(60).optional(),
  palette: PortfolioPaletteSchema.partial().optional(),
  heroHeadline: z.string().min(2).max(120).optional(),
  heroSubheading: z.string().min(2).max(220).optional(),
  heroCtaLabel: z.string().min(1).max(40).optional(),
  heroTextAlign: z.enum(['left', 'center', 'right']).optional(),
  aboutBody: z.string().min(4).max(1200).optional(),
  hero3D: Portfolio3DConfigSchema.partial().optional(),
  toggleSection: z
    .object({
      type: PortfolioSectionTypeSchema,
      visible: z.boolean(),
    })
    .optional(),
  addProject: PortfolioProjectItemSchema.optional(),
  selectedEffectIds: z.array(z.string().min(1).max(60)).min(1).max(5).optional(),
  contactEmail: z.string().max(120).optional(),
  brandName: z.string().min(1).max(80).optional(),
});
export type PortfolioPatch = z.infer<typeof PortfolioPatchSchema>;

const VALID_FONT_IDS = new Set(FONT_PAIRINGS.map((f) => f.id));
const VALID_EFFECT_IDS = new Set(EFFECTS_LIBRARY.map((e) => e.id));

export function isSafeAssetUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^javascript:|^vbscript:|^data:text\/html/i.test(trimmed)) return false;
  if (trimmed.startsWith('/')) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);/i.test(trimmed)) return true;
  return false;
}

export function sanitizeTextSlug(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length >= 2 ? slug : 'forma3d-portfolio';
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Guarantees every PortfolioDocument passes WCAG >= 4.5:1 ink contrast, uses
 * valid catalog font/effect IDs, strips unsafe URLs, and keeps alt text intact.
 */
export function normalizePortfolioDocument(raw: PortfolioDocument): PortfolioDocument {
  const parsed = PortfolioDocumentSchema.parse(raw);
  const bg = parsed.theme.palette.bg;
  const accent = parsed.theme.palette.accent;

  const safeInk = ensureAccessibleInk(parsed.theme.palette.ink, bg);
  const safeMuted =
    computeContrastRatio(parsed.theme.palette.muted, bg) >= 4.5
      ? parsed.theme.palette.muted
      : safeInk;
  const safeAccentInk = ensureAccessibleInk(parsed.theme.palette.accentInk, accent);

  const fontPairingId = VALID_FONT_IDS.has(parsed.theme.fontPairingId)
    ? parsed.theme.fontPairingId
    : FONT_PAIRINGS[0].id;

  const validEffects = parsed.selectedEffectIds.filter((id) => VALID_EFFECT_IDS.has(id));
  const selectedEffectIds = validEffects.length > 0 ? validEffects : ['fade-up', 'split-word-reveal'];

  const safeAssets = parsed.assets
    .filter((a) => isSafeAssetUrl(a.url))
    .map((a) => ({
      ...a,
      alt: a.alt.trim().length >= 3 ? a.alt.trim() : `${a.label} visual asset`,
      attributionUrl:
        a.attributionUrl && isSafeAssetUrl(a.attributionUrl) ? a.attributionUrl : undefined,
    }));

  const safeProjects = parsed.projects.map((p) => ({
    ...p,
    linkUrl: p.linkUrl && isSafeAssetUrl(p.linkUrl) ? p.linkUrl : undefined,
  }));

  return {
    ...parsed,
    slug: sanitizeTextSlug(parsed.slug || parsed.brandName),
    theme: {
      ...parsed.theme,
      fontPairingId,
      palette: {
        ...parsed.theme.palette,
        ink: safeInk,
        muted: safeMuted,
        accentInk: safeAccentInk,
      },
    },
    hero3D: {
      ...parsed.hero3D,
      customGlbUrl:
        parsed.hero3D.customGlbUrl && isSafeAssetUrl(parsed.hero3D.customGlbUrl)
          ? parsed.hero3D.customGlbUrl
          : undefined,
    },
    projects: safeProjects,
    assets: safeAssets,
    selectedEffectIds,
    reducedMotionRespect: true,
  };
}

export function applyPortfolioPatch(
  doc: PortfolioDocument,
  patchRaw: PortfolioPatch,
): PortfolioDocument {
  const patch = PortfolioPatchSchema.parse(patchRaw);
  const next: PortfolioDocument = structuredClone(doc);
  next.updatedAt = new Date().toISOString();

  if (patch.headingScale !== undefined) {
    next.theme.headingScale = Math.min(1.6, Math.max(0.8, patch.headingScale));
  }
  if (patch.spacingDensity) {
    next.theme.spacingDensity = patch.spacingDensity;
  }
  if (patch.radiusPx !== undefined) {
    next.theme.radiusPx = patch.radiusPx;
  }
  if (patch.fontPairingId && VALID_FONT_IDS.has(patch.fontPairingId)) {
    next.theme.fontPairingId = patch.fontPairingId;
  }
  if (patch.darkMode !== undefined) {
    next.theme.darkMode = patch.darkMode;
    if (!patch.palette) {
      if (patch.darkMode) {
        next.theme.palette = {
          ...next.theme.palette,
          bg: '#0E1218',
          surface: '#171E28',
          ink: '#F2F5F9',
          muted: '#B6C2D1',
          accentInk: ensureAccessibleInk('#0E1218', next.theme.palette.accent),
        };
      } else {
        next.theme.palette = {
          ...next.theme.palette,
          bg: '#F7F8FA',
          surface: '#ECEFF3',
          ink: '#111318',
          muted: '#475467',
          accentInk: ensureAccessibleInk('#FFFFFF', next.theme.palette.accent),
        };
      }
    }
  }
  if (patch.palette) {
    next.theme.palette = {
      ...next.theme.palette,
      ...patch.palette,
    };
  }
  if (patch.hero3D) {
    next.hero3D = { ...next.hero3D, ...patch.hero3D };
  }
  if (patch.brandName) {
    next.brandName = patch.brandName;
    next.seo.authorName = patch.brandName;
  }
  if (patch.contactEmail) {
    next.seo.contactEmail = patch.contactEmail;
  }
  if (patch.selectedEffectIds) {
    const clean = patch.selectedEffectIds.filter((id) => VALID_EFFECT_IDS.has(id));
    if (clean.length > 0) next.selectedEffectIds = clean;
  }
  if (patch.addProject) {
    next.projects = [patch.addProject, ...next.projects].slice(0, 8);
  }

  next.sections = next.sections.map((section) => {
    if (patch.toggleSection && section.type === patch.toggleSection.type) {
      return { ...section, visible: patch.toggleSection.visible };
    }
    if (section.type === 'hero') {
      return {
        ...section,
        heading: patch.heroHeadline ?? section.heading,
        subheading: patch.heroSubheading ?? section.subheading,
        ctaLabel: patch.heroCtaLabel ?? section.ctaLabel,
        override: patch.heroTextAlign
          ? { ...section.override, textAlign: patch.heroTextAlign }
          : section.override,
      };
    }
    if (section.type === 'about' && patch.aboutBody) {
      return { ...section, body: patch.aboutBody };
    }
    return section;
  });

  return normalizePortfolioDocument(next);
}

/**
 * Deterministic natural-language parser for instant edit-by-chat patches even
 * without network calls or during rate limits.
 */
export function parseDeterministicChatEdit(
  message: string,
  doc: PortfolioDocument,
): PortfolioPatch | null {
  const m = message.toLowerCase().trim();
  if (!m) return null;

  const patch: Partial<PortfolioPatch> = {};
  const changes: string[] = [];

  if (/heading|headline|title/.test(m) && /bigger|larger|increase|huge|bold/.test(m)) {
    patch.headingScale = Number(Math.min(1.55, doc.theme.headingScale + 0.18).toFixed(2));
    changes.push(`increased heading scale to ${patch.headingScale}x`);
  } else if (/heading|headline|title/.test(m) && /smaller|compact|tighter|reduce/.test(m)) {
    patch.headingScale = Number(Math.max(0.85, doc.theme.headingScale - 0.16).toFixed(2));
    changes.push(`reduced heading scale to ${patch.headingScale}x`);
  }

  if (/darker|dark mode|dark theme|night|obsidian/.test(m)) {
    patch.darkMode = true;
    changes.push('switched to a high-contrast dark theme');
  } else if (/lighter|light mode|light theme|bright|white background/.test(m)) {
    patch.darkMode = false;
    changes.push('switched to a clean light theme');
  }

  if (/behind.*name|behind.*title|behind.*heading|background.*model/.test(m)) {
    patch.hero3D = { enabled: true, placement: 'behind_name', floatSpeed: Math.max(0.8, doc.hero3D.floatSpeed) };
    changes.push('placed a floating 3D model behind the hero name');
  } else if (/floating.*model|add.*3d|enable.*3d|show.*3d/.test(m)) {
    patch.hero3D = { enabled: true, floatSpeed: 1.0 };
    changes.push('enabled the floating hero 3D model');
  } else if (/hide.*3d|remove.*3d|disable.*3d|no.*3d/.test(m)) {
    patch.hero3D = { enabled: false };
    changes.push('switched hero to the lightweight static poster');
  }

  if (/center/.test(m) && /hero|heading|name|text/.test(m)) {
    patch.heroTextAlign = 'center';
    changes.push('centered the hero headline');
  } else if (/left align/.test(m)) {
    patch.heroTextAlign = 'left';
    changes.push('left-aligned the hero headline');
  }

  if (/spacious|airy|more breathing room|more padding/.test(m)) {
    patch.spacingDensity = 'airy';
    changes.push('switched spacing density to airy');
  } else if (/compact|tighter spacing|dense/.test(m)) {
    patch.spacingDensity = 'compact';
    changes.push('switched spacing density to compact');
  }

  if (/serif|editorial/.test(m)) {
    patch.fontPairingId = 'editorial-luxury';
    changes.push('applied Editorial Luxury serif pairing');
  } else if (/mono|tech|developer|coding/.test(m)) {
    patch.fontPairingId = 'technical-precision';
    changes.push('applied Technical Precision pairing');
  }

  for (const sec of ['about', 'projects', 'skills', 'experience', 'contact'] as const) {
    if (m.includes(`hide ${sec}`) || m.includes(`remove ${sec}`)) {
      patch.toggleSection = { type: sec, visible: false };
      changes.push(`hid the ${sec} section`);
      break;
    }
    if (m.includes(`show ${sec}`) || m.includes(`add ${sec}`)) {
      patch.toggleSection = { type: sec, visible: true };
      changes.push(`shown the ${sec} section`);
      break;
    }
  }

  if (/rounded|soft corners/.test(m)) {
    patch.radiusPx = 18;
    changes.push('softened corner radius to 18px');
  } else if (/sharp|square corners|brutalist/.test(m)) {
    patch.radiusPx = 2;
    changes.push('sharpened corner radius to 2px');
  }

  if (changes.length === 0) return null;
  return PortfolioPatchSchema.parse({
    ...patch,
    summary: `Updated: ${changes.join(', ')}.`,
  });
}

export interface PortfolioHistoryEntry {
  id: string;
  label: string;
  timestamp: string;
  doc: PortfolioDocument;
}

export interface PortfolioHistoryState {
  entries: PortfolioHistoryEntry[];
  index: number;
}

export function createPortfolioHistory(doc: PortfolioDocument, label = 'Initial draft'): PortfolioHistoryState {
  return {
    entries: [
      {
        id: `pv_${Date.now()}`,
        label,
        timestamp: new Date().toISOString(),
        doc: structuredClone(doc),
      },
    ],
    index: 0,
  };
}

export function pushPortfolioHistory(
  state: PortfolioHistoryState,
  doc: PortfolioDocument,
  label: string,
): PortfolioHistoryState {
  const truncated = state.entries.slice(0, state.index + 1);
  const entry: PortfolioHistoryEntry = {
    id: `pv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: label.slice(0, 80),
    timestamp: new Date().toISOString(),
    doc: structuredClone(doc),
  };
  const next = [...truncated, entry].slice(-30);
  return {
    entries: next,
    index: next.length - 1,
  };
}

export function undoPortfolioHistory(state: PortfolioHistoryState): PortfolioHistoryState {
  if (state.index <= 0) return state;
  return { ...state, index: state.index - 1 };
}

export function redoPortfolioHistory(state: PortfolioHistoryState): PortfolioHistoryState {
  if (state.index >= state.entries.length - 1) return state;
  return { ...state, index: state.index + 1 };
}

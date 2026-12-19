import { z } from 'zod';
import { EFFECTS_LIBRARY } from './effectsSearch.ts';
import { FONT_PAIRINGS, computeContrastRatio, ensureAccessibleInk } from './fontLab.ts';

const HEX_COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const ClarifyingQuestionSchema = z.object({
  id: z.string().min(1).max(40),
  question: z.string().min(5).max(160),
  options: z.array(z.string().min(1).max(60)).min(2).max(4),
});

export const ThemePaletteSchema = z.object({
  bg: HEX_COLOR,
  surface: HEX_COLOR,
  ink: HEX_COLOR,
  muted: HEX_COLOR,
  accent: HEX_COLOR,
  accentInk: HEX_COLOR,
});

export const ThemeDirectionSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(2).max(60),
  tagline: z.string().min(4).max(140),
  why: z.string().min(4).max(260),
  palette: ThemePaletteSchema,
  spacingScale: z.string().min(2).max(80),
  radiusToken: z.string().min(2).max(60),
  scene3dConcept: z.string().min(4).max(220),
});

export const BriefSectionSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(2).max(60),
  goal: z.string().min(4).max(180),
  layoutNote: z.string().min(4).max(160),
  why: z.string().min(4).max(220),
});

export const AssetPlanItemSchema = z.object({
  id: z.string().min(1).max(40),
  asset: z.string().min(2).max(80),
  source: z.enum(['user_provided', 'svg_extrude', 'image_to_3d', 'code_to_3d']),
  priority: z.enum(['essential', 'recommended', 'optional']),
  why: z.string().min(4).max(220),
});

export const CreativeBriefSchema = z.object({
  extracted: z.object({
    purpose: z.string().min(3).max(200),
    profession: z.string().min(2).max(100),
    mood: z.string().min(2).max(100),
    audience: z.string().min(2).max(140),
    availableContent: z.array(z.string().min(1).max(120)).max(8),
    missingContent: z.array(z.string().min(1).max(120)).max(8),
  }),
  isVague: z.boolean(),
  clarifyingQuestions: z.array(ClarifyingQuestionSchema).max(3),
  themes: z.array(ThemeDirectionSchema).length(3),
  fontPairingId: z.string().min(1).max(60),
  fontPairingReason: z.string().min(4).max(200),
  fontWhy: z.string().min(4).max(260),
  matchedEffectIds: z.array(z.string().min(1).max(60)).min(2).max(5),
  effectsWhy: z.string().min(4).max(260),
  sections: z.array(BriefSectionSchema).min(3).max(7),
  assetPlan: z.array(AssetPlanItemSchema).min(2).max(7),
});

export type ClarifyingQuestion = z.infer<typeof ClarifyingQuestionSchema>;
export type ThemeDirection = z.infer<typeof ThemeDirectionSchema>;
export type BriefSection = z.infer<typeof BriefSectionSchema>;
export type AssetPlanItem = z.infer<typeof AssetPlanItemSchema>;
export type CreativeBrief = z.infer<typeof CreativeBriefSchema>;

export interface VerifiedThemeDirection extends ThemeDirection {
  contrastInkOnBg: number;
  contrastAccentInkOnAccent: number;
}

export interface VerifiedCreativeBrief extends Omit<CreativeBrief, 'themes'> {
  themes: VerifiedThemeDirection[];
}

const VALID_EFFECT_IDS = new Set(EFFECTS_LIBRARY.map((e) => e.id));
const VALID_FONT_IDS = new Set(FONT_PAIRINGS.map((f) => f.id));

/**
 * Normalizes LLM-produced briefs against our strict schema and guarantees every
 * theme palette satisfies accessible WCAG >= 4.5:1 text contrast.
 */
export function verifyAndNormalizeBrief(raw: unknown): VerifiedCreativeBrief {
  const parsed = CreativeBriefSchema.parse(raw);

  const fontPairingId = VALID_FONT_IDS.has(parsed.fontPairingId)
    ? parsed.fontPairingId
    : FONT_PAIRINGS[0].id;

  const validEffects = parsed.matchedEffectIds.filter((id) => VALID_EFFECT_IDS.has(id));
  const matchedEffectIds =
    validEffects.length >= 2
      ? validEffects
      : ['fade-up', 'split-word-reveal', 'orbital-3d-float'];

  const themes: VerifiedThemeDirection[] = parsed.themes.map((t) => {
    const safeInk = ensureAccessibleInk(t.palette.ink, t.palette.bg);
    const safeMuted =
      computeContrastRatio(t.palette.muted, t.palette.bg) >= 4.5
        ? t.palette.muted
        : safeInk;
    const safeAccentInk = ensureAccessibleInk(t.palette.accentInk, t.palette.accent);
    return {
      ...t,
      palette: {
        ...t.palette,
        ink: safeInk,
        muted: safeMuted,
        accentInk: safeAccentInk,
      },
      contrastInkOnBg: computeContrastRatio(safeInk, t.palette.bg),
      contrastAccentInkOnAccent: computeContrastRatio(safeAccentInk, t.palette.accent),
    };
  });

  return {
    ...parsed,
    fontPairingId,
    matchedEffectIds,
    themes,
  };
}

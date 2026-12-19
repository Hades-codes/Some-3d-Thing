import pairingsRaw from '../data/fontPairings.json' with { type: 'json' };

export interface FontPairing {
  id: string;
  name: string;
  moods: string[];
  heading: string;
  body: string;
  accent: string;
  headingWeight: number;
  bodyWeight: number;
  reason: string;
  googleFontsUrl: string;
}

export const FONT_PAIRINGS = pairingsRaw as FontPairing[];

export interface TypePreset {
  id: 'editorial' | 'display' | 'compact' | 'longform';
  label: string;
  headingPx: number;
  bodyPx: number;
  lineHeight: number;
  headingWeight: number;
  letterSpacingEm: number;
}

export const TYPOGRAPHY_PRESETS: TypePreset[] = [
  { id: 'editorial', label: 'Editorial', headingPx: 44, bodyPx: 16, lineHeight: 1.6, headingWeight: 600, letterSpacingEm: -0.02 },
  { id: 'display', label: 'Display Hero', headingPx: 58, bodyPx: 17, lineHeight: 1.5, headingWeight: 700, letterSpacingEm: -0.03 },
  { id: 'compact', label: 'Compact UI', headingPx: 28, bodyPx: 14, lineHeight: 1.45, headingWeight: 600, letterSpacingEm: -0.015 },
  { id: 'longform', label: 'Longform Read', headingPx: 36, bodyPx: 18, lineHeight: 1.72, headingWeight: 600, letterSpacingEm: -0.01 },
];

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/**
 * Computes the WCAG 2.1 contrast ratio (1..21) between two hex colors.
 */
export function computeContrastRatio(fgHex: string, bgHex: string): number {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  if (!fg || !bg) return 1;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function wcagRating(ratio: number): 'AAA' | 'AA' | 'AA Large' | 'Fail' {
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3) return 'AA Large';
  return 'Fail';
}

/**
 * Ensures foreground ink meets WCAG >= 4.5:1 against background hex; if not,
 * selects dark slate or off-white ink deterministically.
 */
export function ensureAccessibleInk(fgHex: string, bgHex: string): string {
  if (computeContrastRatio(fgHex, bgHex) >= 4.5) return fgHex;
  const darkRatio = computeContrastRatio('#111318', bgHex);
  const lightRatio = computeContrastRatio('#F8FAFC', bgHex);
  return darkRatio >= lightRatio ? '#111318' : '#F8FAFC';
}

export interface ReadabilityCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export function evaluateReadability(params: {
  fgHex: string;
  bgHex: string;
  bodyPx: number;
  lineHeight: number;
  headingPx: number;
  bodyText: string;
}): ReadabilityCheck[] {
  const ratio = computeContrastRatio(params.fgHex, params.bgHex);
  const scaleRatio = params.headingPx / Math.max(1, params.bodyPx);
  const wordCount = params.bodyText.trim().split(/\s+/).filter(Boolean).length;

  return [
    {
      id: 'contrast',
      label: `Contrast ${ratio.toFixed(2)}:1 (${wcagRating(ratio)})`,
      passed: ratio >= 4.5,
      detail:
        ratio >= 4.5
          ? 'Passes WCAG AA normal-text contrast.'
          : 'Below 4.5:1. Darken text or lighten background.',
    },
    {
      id: 'body_size',
      label: `Body size ${params.bodyPx}px`,
      passed: params.bodyPx >= 15,
      detail:
        params.bodyPx >= 15
          ? 'Comfortable reading size across desktop and mobile.'
          : 'Tight for extended reading; 15–18px is recommended.',
    },
    {
      id: 'line_height',
      label: `Line height ${params.lineHeight.toFixed(2)}`,
      passed: params.lineHeight >= 1.45 && params.lineHeight <= 1.85,
      detail:
        params.lineHeight >= 1.45 && params.lineHeight <= 1.85
          ? 'Balanced vertical rhythm prevents eye drift.'
          : 'Target 1.45–1.80 for paragraph readability.',
    },
    {
      id: 'hierarchy',
      label: `Scale ratio ${scaleRatio.toFixed(2)}×`,
      passed: scaleRatio >= 1.5,
      detail:
        scaleRatio >= 1.5
          ? 'Clear visual distinction between heading and body.'
          : 'Increase heading size relative to body for stronger hierarchy.',
    },
    {
      id: 'measure',
      label: `Sample length ${wordCount} words`,
      passed: wordCount <= 48,
      detail:
        wordCount <= 48
          ? 'Easy to scan inside hero and card containers.'
          : 'Long block — break into shorter paragraphs or 65ch max width.',
    },
  ];
}

import effectsRaw from '../data/effectsLibrary.json' with { type: 'json' };

export type EffectCategory = 'text' | 'scroll' | 'hover' | 'transition' | '3d';
export type EffectEngine = 'gsap' | 'framer-motion' | 'css-3d';

export interface EffectCatalogEntry {
  id: string;
  name: string;
  category: EffectCategory;
  engine: EffectEngine;
  description: string;
  moodTags: string[];
  searchKeywords: string[];
  whenToUse: string;
  whenToAvoid: string;
  intensity: 'subtle' | 'moderate' | 'bold';
  performanceCost: 'low' | 'medium' | 'high';
  reducedMotionFallback: string;
  snippet: string;
}

export const EFFECTS_LIBRARY = effectsRaw as EffectCatalogEntry[];

const SYNONYM_MAP: Record<string, string[]> = {
  type: ['typewriter', 'typing', 'cursor', 'types itself'],
  types: ['typewriter', 'typing', 'cursor'],
  itself: ['typewriter', 'auto', 'loop'],
  keyboard: ['typewriter', 'terminal'],
  hacker: ['scramble-decode', 'matrix', 'glitch', 'cipher'],
  matrix: ['scramble-decode', 'glitch'],
  decode: ['scramble-decode', 'decrypt'],
  scramble: ['scramble-decode', 'random'],
  shimmer: ['gradient-shimmer', 'shiny', 'glowing'],
  shiny: ['gradient-shimmer', 'metallic'],
  glow: ['gradient-shimmer', 'light sweep'],
  luxury: ['editorial', 'refined', 'calm', 'split-letter-reveal', 'blur-in'],
  calm: ['subtle', 'fade-up', 'blur-in', 'split-word-reveal'],
  techy: ['techy', 'scramble-decode', 'typewriter', 'glitch', 'magnetic-hover-distort'],
  playful: ['wave', 'bounce', 'magnetic-hover-distort'],
  scroll: ['scroll-scrubbed-highlight', 'pinned-scroll-storytelling', 'parallax-depth'],
  pinned: ['pinned-scroll-storytelling', 'sticky'],
  sticky: ['pinned-scroll-storytelling'],
  number: ['counter-roll-up', 'kpi', 'stats'],
  numbers: ['counter-roll-up', 'kpi', 'stats'],
  count: ['counter-roll-up', 'odometer'],
  counting: ['counter-roll-up', 'odometer'],
  '3d': ['3d-extruded-text', 'orbital-3d-float'],
  letters: ['split-letter-reveal', 'wave', 'bounce', '3d-extruded-text'],
  word: ['split-word-reveal', 'scroll-scrubbed-highlight'],
  words: ['split-word-reveal', 'scroll-scrubbed-highlight'],
  focus: ['blur-in', 'camera focus'],
  blur: ['blur-in', 'defocus'],
  mouse: ['magnetic-hover-distort', 'cursor pull'],
  hover: ['magnetic-hover-distort', 'cursor pull'],
  banner: ['marquee', 'ticker', 'looping strip'],
  loop: ['marquee', 'wave', 'orbital-3d-float'],
  mask: ['slide-mask', 'clip-curtain-wipe'],
  curtain: ['clip-curtain-wipe', 'slide-mask'],
  wipe: ['clip-curtain-wipe', 'slide-mask'],
  broken: ['glitch', 'rgb split'],
  rgb: ['glitch'],
};

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'that', 'this', 'with', 'for', 'and', 'or', 'of', 'to', 'in', 'on', 'like', 'text', 'effect', 'animation',
]);

/**
 * Deterministic search supporting exact effect names, mood tags ("calm", "techy",
 * "luxury"), and natural language phrases ("text that types itself", "numbers counting up").
 */
export function searchEffects(
  query: string,
  options?: { category?: EffectCategory | 'all'; engine?: EffectEngine | 'all' },
): EffectCatalogEntry[] {
  const category = options?.category ?? 'all';
  const engine = options?.engine ?? 'all';

  const filtered = EFFECTS_LIBRARY.filter(
    (entry) =>
      (category === 'all' || entry.category === category) &&
      (engine === 'all' || entry.engine === engine),
  );

  const normalized = query.trim().toLowerCase();
  if (!normalized) return filtered;

  const rawTokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  const meaningful = rawTokens.filter((t) => !STOP_WORDS.has(t));
  const tokens = meaningful.length > 0 ? meaningful : rawTokens;

  // Expand query tokens through domain synonyms
  const expanded = new Set<string>(tokens);
  for (const t of tokens) {
    const syns = SYNONYM_MAP[t];
    if (syns) syns.forEach((s) => expanded.add(s));
  }

  const scored = filtered
    .map((entry) => {
      const nameLower = entry.name.toLowerCase();
      const idLower = entry.id.toLowerCase();
      const descLower = entry.description.toLowerCase();
      const moods = entry.moodTags.map((m) => m.toLowerCase());
      const keywords = entry.searchKeywords.map((k) => k.toLowerCase());
      const haystack = `${nameLower} ${idLower} ${descLower} ${moods.join(' ')} ${keywords.join(' ')} ${entry.whenToUse.toLowerCase()}`;

      let score = 0;

      // Exact phrase matches get highest priority
      if (nameLower.includes(normalized) || idLower.includes(normalized)) score += 16;
      if (keywords.some((k) => normalized.includes(k) || k.includes(normalized))) score += 14;
      if (moods.includes(normalized)) score += 12;

      for (const tok of tokens) {
        if (idLower.includes(tok)) score += 6;
        if (nameLower.includes(tok)) score += 6;
        if (moods.includes(tok)) score += 5;
        if (keywords.some((k) => k.includes(tok))) score += 4;
        if (haystack.includes(tok)) score += 1.5;
      }

      for (const exp of expanded) {
        if (exp === entry.id) score += 10;
        else if (keywords.some((k) => k.includes(exp))) score += 2.5;
        else if (moods.includes(exp)) score += 2;
      }

      return { entry, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.map((s) => s.entry);
}

export const ALL_MOOD_TAGS = Array.from(
  new Set(EFFECTS_LIBRARY.flatMap((e) => e.moodTags)),
).sort();

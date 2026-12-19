import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_MOOD_TAGS,
  EFFECTS_LIBRARY,
  searchEffects,
} from '../src/shared/effectsSearch.ts';
import {
  FONT_PAIRINGS,
  TYPOGRAPHY_PRESETS,
  computeContrastRatio,
  ensureAccessibleInk,
  evaluateReadability,
  wcagRating,
} from '../src/shared/fontLab.ts';
import { verifyAndNormalizeBrief } from '../src/shared/creativeBriefSchema.ts';

const REQUIRED_TEXT_EFFECT_IDS = [
  'typewriter',
  'split-letter-reveal',
  'split-word-reveal',
  'fade-up',
  'slide-mask',
  'scramble-decode',
  'gradient-shimmer',
  'wave',
  'bounce',
  'blur-in',
  'marquee',
  'scroll-scrubbed-highlight',
  'pinned-scroll-storytelling',
  'magnetic-hover-distort',
  '3d-extruded-text',
  'glitch',
  'counter-roll-up',
];

test('Effects Library contains all required animations, categories, and reduced-motion fallbacks', () => {
  assert.ok(EFFECTS_LIBRARY.length >= 16);
  const byId = new Map(EFFECTS_LIBRARY.map((e) => [e.id, e]));

  for (const id of REQUIRED_TEXT_EFFECT_IDS) {
    const entry = byId.get(id);
    assert.ok(entry, `Missing required effect id: ${id}`);
    assert.ok(entry.name.length >= 3);
    assert.ok(entry.description.length >= 20);
    assert.ok(entry.moodTags.length >= 2);
    assert.ok(entry.whenToUse.length >= 10);
    assert.ok(entry.whenToAvoid.length >= 10);
    assert.ok(['subtle', 'moderate', 'bold'].includes(entry.intensity));
    assert.ok(['low', 'medium', 'high'].includes(entry.performanceCost));
    assert.ok(entry.reducedMotionFallback.length >= 10);
  }

  const categories = new Set(EFFECTS_LIBRARY.map((e) => e.category));
  assert.ok(categories.has('text'));
  assert.ok(categories.has('scroll'));
  assert.ok(categories.has('hover'));
  assert.ok(categories.has('transition'));
  assert.ok(categories.has('3d'));

  const engines = new Set(EFFECTS_LIBRARY.map((e) => e.engine));
  assert.ok(engines.has('gsap'));
  assert.ok(engines.has('framer-motion'));
  assert.ok(ALL_MOOD_TAGS.includes('calm'));
  assert.ok(ALL_MOOD_TAGS.includes('techy'));
  assert.ok(ALL_MOOD_TAGS.includes('luxury'));
});

test('Effects Library search resolves names, moods, and plain-language descriptions', () => {
  assert.equal(searchEffects('text that types itself')[0]?.id, 'typewriter');
  assert.equal(searchEffects('hacker scrambling decode')[0]?.id, 'scramble-decode');
  assert.equal(searchEffects('numbers counting up')[0]?.id, 'counter-roll-up');
  assert.equal(searchEffects('pinned scroll story')[0]?.id, 'pinned-scroll-storytelling');
  assert.equal(searchEffects('3d letters')[0]?.id, '3d-extruded-text');
  assert.equal(searchEffects('glitch')[0]?.id, 'glitch');

  const calmLuxury = searchEffects('luxury calm');
  assert.ok(calmLuxury.length >= 3);
  assert.ok(
    calmLuxury.some((e) => e.moodTags.includes('luxury') || e.moodTags.includes('calm')),
  );

  const gsapOnly = searchEffects('', { engine: 'gsap' });
  assert.ok(gsapOnly.length >= 5);
  assert.ok(gsapOnly.every((e) => e.engine === 'gsap'));

  const hoverOnly = searchEffects('', { category: 'hover' });
  assert.ok(hoverOnly.length >= 1);
  assert.ok(hoverOnly.every((e) => e.category === 'hover'));
});

test('Font Lab uses Google Fonts URLs and enforces WCAG contrast math & readability checks', () => {
  assert.ok(FONT_PAIRINGS.length >= 6);
  assert.ok(TYPOGRAPHY_PRESETS.length >= 4);

  for (const pairing of FONT_PAIRINGS) {
    assert.ok(
      pairing.googleFontsUrl.startsWith('https://fonts.googleapis.com/css2?'),
      `${pairing.id} must use free-license Google Fonts CSS2 URL`,
    );
    assert.ok(pairing.heading.length >= 2);
    assert.ok(pairing.body.length >= 2);
    assert.ok(pairing.accent.length >= 2);
    assert.ok(pairing.reason.length >= 15);
  }

  assert.equal(computeContrastRatio('#000000', '#FFFFFF'), 21);
  assert.equal(wcagRating(21), 'AAA');
  assert.equal(wcagRating(5.0), 'AA');
  assert.equal(wcagRating(3.4), 'AA Large');
  assert.equal(wcagRating(1.8), 'Fail');

  // Deliberately poor gray-on-white must be corrected to >= 4.5:1
  const fixedLight = ensureAccessibleInk('#CCCCCC', '#FFFFFF');
  assert.ok(computeContrastRatio(fixedLight, '#FFFFFF') >= 4.5);

  const fixedDark = ensureAccessibleInk('#222222', '#0B0F19');
  assert.ok(computeContrastRatio(fixedDark, '#0B0F19') >= 4.5);

  const checksGood = evaluateReadability({
    fgHex: '#111318',
    bgHex: '#FFFFFF',
    bodyPx: 16,
    lineHeight: 1.6,
    headingPx: 44,
    bodyText: 'Clear editorial typography makes complex ideas effortless to scan and trust.',
  });
  assert.equal(checksGood.every((c) => c.passed), true);

  const checksBad = evaluateReadability({
    fgHex: '#CCCCCC',
    bgHex: '#FFFFFF',
    bodyPx: 11,
    lineHeight: 1.0,
    headingPx: 13,
    bodyText: 'word '.repeat(60),
  });
  assert.equal(checksBad.some((c) => !c.passed), true);
});

const FIVE_VAGUE_IDEA_BRIEFS = [
  {
    extracted: {
      purpose: 'Showcase handmade stoneware ceramics and take custom kiln inquiries',
      profession: 'Ceramicist',
      mood: 'calm, tactile, warm',
      audience: 'Design-minded home collectors and interior stylists',
      availableContent: ['Kiln process idea'],
      missingContent: ['Product photography', 'Pricing list', 'Shipping FAQ'],
    },
    isVague: true,
    clarifyingQuestions: [
      { id: 'q1', question: 'Are you selling online or taking commissions?', options: ['Shop drops', 'Custom commissions', 'Both'] },
      { id: 'q2', question: 'Preferred studio tone?', options: ['Sunlit linen', 'Earthy charcoal', 'Minimal gallery'] },
    ],
    themes: [
      {
        id: 'kiln_linen',
        name: 'Sunlit Linen',
        tagline: 'Warm clay stillness with generous paper margins.',
        why: 'Soft neutral surfaces let glaze textures carry visual focus.',
        palette: { bg: '#F7F3EE', surface: '#ECE4DA', ink: '#29221C', muted: '#9A8F84', accent: '#9A4E2F', accentInk: '#FFFFFF' },
        spacingScale: '8 / 16 / 32 / 64 / 112px',
        radiusToken: '6px subtle',
        scene3dConcept: 'Slowly rotating hand-thrown stoneware vase under warm studio rim light.',
      },
      {
        id: 'ash_slate',
        name: 'Ash & Slate',
        tagline: 'Quiet dark gallery framing bright celadon glazes.',
        why: 'Dark ground mimics an evening kiln showroom for dramatic depth.',
        palette: { bg: '#151618', surface: '#202226', ink: '#F2EFE9', muted: '#B5AEA3', accent: '#C6936B', accentInk: '#151618' },
        spacingScale: '8 / 20 / 40 / 80 / 128px',
        radiusToken: '4px crisp',
        scene3dConcept: 'Single stoneware bowl on a matte slate plinth with orbiting key light.',
      },
      {
        id: 'mineral_sage',
        name: 'Mineral Sage',
        tagline: 'Botanical studio calm inspired by raw ash glaze.',
        why: 'Muted mineral green reinforces handmade natural provenance.',
        palette: { bg: '#F0F3EF', surface: '#E1E7DF', ink: '#1D2922', muted: '#46574C', accent: '#2F5E48', accentInk: '#FFFFFF' },
        spacingScale: '8 / 16 / 28 / 56 / 96px',
        radiusToken: '10px organic',
        scene3dConcept: 'Cluster of three miniature vessels drifting gently with soft daylight.',
      },
    ],
    fontPairingId: 'warm-artisan',
    fontPairingReason: 'Optical serif Fraunces feels handmade yet crisp alongside Work Sans.',
    fontWhy: 'Tactile letterforms echo stoneware craft while staying easy to scan.',
    matchedEffectIds: ['fade-up', 'blur-in', 'orbital-3d-float'],
    effectsWhy: 'Calm, slow motion honors quiet handmade ceramics without distraction.',
    sections: [
      { id: 'hero', name: 'Hero', goal: 'Introduce studio craft immediately', layoutNote: 'Split headline + 3D vessel', why: 'Sets material mood first.' },
      { id: 'collection', name: 'Collection', goal: 'Browse current kiln batches', layoutNote: '3-column editorial grid', why: 'Easy visual scanning.' },
      { id: 'process', name: 'Process', goal: 'Explain wheel to firing', layoutNote: 'Numbered 3-step strip', why: 'Builds collector trust.' },
      { id: 'contact', name: 'Inquiries', goal: 'Accept custom orders', layoutNote: 'Minimal form + studio email', why: 'Low-friction conversion.' },
    ],
    assetPlan: [
      { id: 'a1', asset: 'Hero Stoneware Vase', source: 'image_to_3d', priority: 'essential', why: 'Anchor 3D focal point.' },
      { id: 'a2', asset: 'Studio Maker Mark', source: 'svg_extrude', priority: 'recommended', why: 'Clean vector emblem.' },
      { id: 'a3', asset: 'Glaze Swatch Strip', source: 'user_provided', priority: 'optional', why: 'Shows real finishes.' },
    ],
  },
  {
    extracted: {
      purpose: 'Present an indie cyberpunk synth album and interactive listening experience',
      profession: 'Electronic Musician',
      mood: 'techy, moody, electric',
      audience: 'Synthwave fans, game composers, live show promoters',
      availableContent: ['Album title concept'],
      missingContent: ['Audio previews', 'Tour dates', 'Press photos'],
    },
    isVague: true,
    clarifyingQuestions: [
      { id: 'q1', question: 'Main visitor action?', options: ['Stream tracks', 'Buy vinyl', 'Book live sets'] },
    ],
    themes: [
      {
        id: 'midnight_crt',
        name: 'Midnight CRT',
        tagline: 'Phosphor cyan precision on deep obsidian.',
        why: 'Signals hardware synthesizers and late-night studio rigs.',
        palette: { bg: '#090D16', surface: '#121A2B', ink: '#E6F0FF', muted: '#99B0D1', accent: '#22D3EE', accentInk: '#06131A' },
        spacingScale: '4 / 12 / 24 / 48 / 96px',
        radiusToken: '2px sharp',
        scene3dConcept: 'Rotating wireframe cassette deck pulsing gently with bass-like ring waves.',
      },
      {
        id: 'signal_amber',
        name: 'Signal Amber',
        tagline: 'Analog oscilloscope glow in warm amber.',
        why: 'Evokes vintage modular panels without harsh neon clutter.',
        palette: { bg: '#12100E', surface: '#1E1A16', ink: '#F7EFE4', muted: '#B8A99A', accent: '#F59E0B', accentInk: '#171105' },
        spacingScale: '4 / 16 / 32 / 64 / 112px',
        radiusToken: '4px technical',
        scene3dConcept: 'Extruded rotary synth dial bank under warm directional rim light.',
      },
      {
        id: 'chrome_mono',
        name: 'Chrome Mono',
        tagline: 'Brutalist silver hardware with crimson cues.',
        why: 'High-contrast industrial tone suits collector vinyl drops.',
        palette: { bg: '#F4F4F5', surface: '#E4E4E7', ink: '#09090B', muted: '#3F3F46', accent: '#BE123C', accentInk: '#FFFFFF' },
        spacingScale: '8 / 16 / 24 / 48 / 88px',
        radiusToken: '0px razor',
        scene3dConcept: 'Metallic brushed aluminum vinyl sleeve tilting smoothly on hover.',
      },
    ],
    fontPairingId: 'technical-precision',
    fontPairingReason: 'IBM Plex superfamily keeps tracklists and timestamps razor-sharp.',
    fontWhy: 'Monospaced accents feel native to drum machines and sequencers.',
    matchedEffectIds: ['scramble-decode', 'glitch', 'typewriter', 'marquee'],
    effectsWhy: 'Crisp signal-inspired text motion amplifies the electronic release.',
    sections: [
      { id: 'hero', name: 'Hero Stage', goal: 'Hook listeners visually', layoutNote: 'Centered 3D deck + play CTA', why: 'Immediate immersion.' },
      { id: 'tracks', name: 'Tracklist', goal: 'Preview album songs', layoutNote: 'Tabular audio row list', why: 'Fast track jumping.' },
      { id: 'vinyl', name: 'Limited Vinyl', goal: 'Sell physical copies', layoutNote: '2-column product spotlight', why: 'Highlights scarcity.' },
      { id: 'dates', name: 'Live Dates', goal: 'Convert showgoers', layoutNote: 'Clean date ledger', why: 'Easy scanning.' },
    ],
    assetPlan: [
      { id: 'a1', asset: 'Modular Synth Deck', source: 'code_to_3d', priority: 'essential', why: 'Interactive geometric scene.' },
      { id: 'a2', asset: 'Album Monogram', source: 'svg_extrude', priority: 'recommended', why: 'Exact crisp typography.' },
    ],
  },
  {
    extracted: {
      purpose: 'Launch a boutique AI workflow SaaS for solo founders',
      profession: 'Product Founder',
      mood: 'minimal, trustworthy, sharp',
      audience: 'Busy indie founders and small agency operators',
      availableContent: ['One-line product pitch'],
      missingContent: ['Product screenshots', 'Pricing tiers', 'Testimonials'],
    },
    isVague: true,
    clarifyingQuestions: [
      { id: 'q1', question: 'What stage is launch?', options: ['Waitlist', 'Public beta', 'Paid launch'] },
      { id: 'q2', question: 'Visual personality?', options: ['Crisp Swiss light', 'Deep slate', 'Warm editorial'] },
      { id: 'q3', question: 'Primary proof point?', options: ['Time saved', 'Live demo', 'Customer quotes'] },
    ],
    themes: [
      {
        id: 'swiss_paper',
        name: 'Swiss Paper',
        tagline: 'High-trust white workspace with cobalt focus.',
        why: 'Clean surfaces let product metrics and flows stay legible.',
        palette: { bg: '#FFFFFF', surface: '#F3F5F8', ink: '#101828', muted: '#475467', accent: '#1D4ED8', accentInk: '#FFFFFF' },
        spacingScale: '8 / 16 / 32 / 64 / 120px',
        radiusToken: '8px balanced',
        scene3dConcept: 'Layered frosted glass workflow cards floating in a neat isometric stack.',
      },
      {
        id: 'obsidian_desk',
        name: 'Obsidian Desk',
        tagline: 'Focused low-glare slate with crisp emerald signal.',
        why: 'Favored by technical buyers evaluating automation reliability.',
        palette: { bg: '#0B1117', surface: '#161F2B', ink: '#F0F6FC', muted: '#A3B3C6', accent: '#10B981', accentInk: '#052E16' },
        spacingScale: '8 / 16 / 24 / 56 / 104px',
        radiusToken: '6px tight',
        scene3dConcept: 'Connected luminous node cubes passing soft pulse markers.',
      },
      {
        id: 'warm_ledger',
        name: 'Warm Ledger',
        tagline: 'Approachable stone surface avoiding cold SaaS clichés.',
        why: 'Feels calm and human for non-technical solo operators.',
        palette: { bg: '#FAF9F6', surface: '#EFECE6', ink: '#1F1D1A', muted: '#57534E', accent: '#0F766E', accentInk: '#FFFFFF' },
        spacingScale: '8 / 20 / 36 / 72 / 112px',
        radiusToken: '10px friendly',
        scene3dConcept: 'Precision brass balance tile rotating smoothly on a soft pedestal.',
      },
    ],
    fontPairingId: 'product-saas',
    fontPairingReason: 'Plus Jakarta Sans headlines feel energetic yet grounded by neutral Inter.',
    fontWhy: 'Maximizes scanability across metrics, cards, and pricing tables.',
    matchedEffectIds: ['split-word-reveal', 'counter-roll-up', 'fade-up'],
    effectsWhy: 'Subtle motion emphasizes speed and clarity without slowing task flow.',
    sections: [
      { id: 'hero', name: 'Value Hero', goal: 'Explain time saved in 5 seconds', layoutNote: 'Headline + waitlist input + visual', why: 'Immediate clarity.' },
      { id: 'metrics', name: 'Impact Metrics', goal: 'Quantify workflow speed', layoutNote: '3-column KPI strip', why: 'Concrete proof.' },
      { id: 'steps', name: 'How It Works', goal: 'Show 3-step setup', layoutNote: 'Horizontal step rail', why: 'Reduces friction.' },
      { id: 'pricing', name: 'Pricing', goal: 'Simplify plan selection', layoutNote: '2-tier comparison card', why: 'Avoids choice paralysis.' },
    ],
    assetPlan: [
      { id: 'a1', asset: 'Workflow Node Stack', source: 'code_to_3d', priority: 'essential', why: 'Clean abstract hero metaphor.' },
      { id: 'a2', asset: 'Brand Wordmark Emblem', source: 'svg_extrude', priority: 'recommended', why: 'Exact vector edge quality.' },
    ],
  },
  {
    extracted: {
      purpose: 'Attract local clients to a minimalist architectural & interior studio',
      profession: 'Architect',
      mood: 'editorial, architectural, quiet',
      audience: 'Private homeowners and boutique hospitality founders',
      availableContent: ['City and practice name'],
      missingContent: ['Case study photography', 'Team bio', 'Awards list'],
    },
    isVague: false,
    clarifyingQuestions: [],
    themes: [
      {
        id: 'limestone_grid',
        name: 'Limestone Grid',
        tagline: 'Museum-grade stone white ruled by hairline strokes.',
        why: 'Reflects daylight concrete and calm architectural drafting.',
        palette: { bg: '#F5F4F0', surface: '#E8E6E0', ink: '#181816', muted: '#52524C', accent: '#3B3A36', accentInk: '#F5F4F0' },
        spacingScale: '8 / 24 / 48 / 96 / 144px',
        radiusToken: '0px rectilinear',
        scene3dConcept: 'Minimalist cantilevered concrete pavilion lit by moving sunbeam shadows.',
      },
      {
        id: 'walnut_evening',
        name: 'Walnut Evening',
        tagline: 'Deep espresso dusk accenting warm architectural light.',
        why: 'Suits luxury hospitality and residential evening renders.',
        palette: { bg: '#161412', surface: '#24201C', ink: '#F4EFE9', muted: '#C2B8AD', accent: '#D4A373', accentInk: '#161412' },
        spacingScale: '8 / 20 / 40 / 88 / 128px',
        radiusToken: '2px crisp',
        scene3dConcept: 'Warm backlit timber louver wall responding gently to pointer tilt.',
      },
      {
        id: 'blueprint_steel',
        name: 'Blueprint Steel',
        tagline: 'Technical cool gray referencing structural drafting sheets.',
        why: 'Emphasizes engineering precision alongside aesthetic restraint.',
        palette: { bg: '#EFF3F6', surface: '#DEE5EB', ink: '#13202C', muted: '#435565', accent: '#1E40AF', accentInk: '#FFFFFF' },
        spacingScale: '4 / 16 / 32 / 64 / 112px',
        radiusToken: '2px drafted',
        scene3dConcept: 'Section-cut isometric floorplate extruded cleanly from CAD lines.',
      },
    ],
    fontPairingId: 'swiss-studio',
    fontPairingReason: 'Space Grotesk brings structural geometry paired cleanly with DM Sans.',
    fontWhy: 'Precise geometric edges complement rectilinear architectural layouts.',
    matchedEffectIds: ['slide-mask', 'pinned-scroll-storytelling', 'parallax-depth'],
    effectsWhy: 'Measured spatial motion mirrors stepping through calm interior spaces.',
    sections: [
      { id: 'hero', name: 'Practice Statement', goal: 'Establish design philosophy', layoutNote: 'Oversized title + daylight 3D massing', why: 'Immediate authority.' },
      { id: 'works', name: 'Selected Works', goal: 'Present key buildings', layoutNote: 'Asymmetric 2-column gallery', why: 'Editorial rhythm.' },
      { id: 'studio', name: 'Studio Ethos', goal: 'Explain collaboration model', layoutNote: 'Scroll-pinned manifesto', why: 'Clarifies process.' },
      { id: 'inquiry', name: 'Commission Inquiry', goal: 'Book discovery calls', layoutNote: 'Clean structured brief form', why: 'Qualifies leads.' },
    ],
    assetPlan: [
      { id: 'a1', asset: 'Pavilion Massing Model', source: 'code_to_3d', priority: 'essential', why: 'Pure architectural geometry.' },
      { id: 'a2', asset: 'Elevation Plan Mark', source: 'svg_extrude', priority: 'recommended', why: 'Exact CAD line extrusion.' },
      { id: 'a3', asset: 'Site Photography', source: 'user_provided', priority: 'essential', why: 'Real built work proves credibility.' },
    ],
  },
  {
    extracted: {
      purpose: 'Promote a playful neighborhood specialty bakery and weekend pastry drops',
      profession: 'Pastry Chef',
      mood: 'playful, warm, joyful',
      audience: 'Neighborhood food lovers and weekend brunch crowds',
      availableContent: ['Bakery name and location'],
      missingContent: ['Menu photos', 'Opening hours', 'Allergen guide'],
    },
    isVague: true,
    clarifyingQuestions: [
      { id: 'q1', question: 'Do customers pre-order boxes?', options: ['Yes weekly drops', 'Walk-in only', 'Catering too'] },
    ],
    themes: [
      {
        id: 'buttercream',
        name: 'Buttercream Pop',
        tagline: 'Sunny vanilla ground with joyful berry accents.',
        why: 'Feels inviting and freshly baked at a glance.',
        palette: { bg: '#FFFBF2', surface: '#F6EED9', ink: '#2B1F16', muted: '#695647', accent: '#C2410C', accentInk: '#FFFFFF' },
        spacingScale: '8 / 16 / 28 / 56 / 96px',
        radiusToken: '14px soft',
        scene3dConcept: 'Plump golden croissant rotating slowly with gentle morning light.',
      },
      {
        id: 'pistachio_shop',
        name: 'Pistachio Shop',
        tagline: 'Fresh green cafe charm paired with dark cocoa ink.',
        why: 'Stands out brightly from generic brown bakery sites.',
        palette: { bg: '#F2F7F0', surface: '#E2ECE0', ink: '#1E2A1E', muted: '#465946', accent: '#15803D', accentInk: '#FFFFFF' },
        spacingScale: '8 / 16 / 24 / 48 / 88px',
        radiusToken: '12px playful',
        scene3dConcept: 'Stack of glazed macarons floating gently in pastel studio light.',
      },
      {
        id: 'cocoa_bistro',
        name: 'Cocoa Bistro',
        tagline: 'Rich espresso patisserie elegance with warm gold.',
        why: 'Elevates evening dessert boxes and gifting appeals.',
        palette: { bg: '#211510', surface: '#302019', ink: '#FDF5ED', muted: '#D4BFA8', accent: '#FBBF24', accentInk: '#211510' },
        spacingScale: '8 / 18 / 36 / 68 / 108px',
        radiusToken: '8px warm',
        scene3dConcept: 'Glossy chocolate tart slice on a ceramic plate turning softly.',
      },
    ],
    fontPairingId: 'playful-indie',
    fontPairingReason: 'Bricolage Grotesque feels cheerful and handcrafted next to breezy Nunito Sans.',
    fontWhy: 'Friendly rounded terminals mirror baked shapes and neighborhood warmth.',
    matchedEffectIds: ['bounce', 'wave', 'magnetic-hover-distort'],
    effectsWhy: 'Lively spring motion captures Saturday-morning pastry drop energy.',
    sections: [
      { id: 'hero', name: 'Weekend Drop', goal: 'Show what is baking now', layoutNote: 'Playful headline + 3D pastry', why: 'Triggers appetite immediately.' },
      { id: 'menu', name: 'Menu Favorites', goal: 'Highlight top items', layoutNote: 'Card grid with allergens', why: 'Quick decision making.' },
      { id: 'story', name: 'Our Oven', goal: 'Share sourdough heritage', layoutNote: 'Split photo and copy', why: 'Builds neighborhood loyalty.' },
      { id: 'visit', name: 'Hours & Pickup', goal: 'Drive foot traffic', layoutNote: 'Map pin note + order CTA', why: 'Clear action path.' },
    ],
    assetPlan: [
      { id: 'a1', asset: 'Hero Pastry Render', source: 'image_to_3d', priority: 'essential', why: 'Delightful signature centerpiece.' },
      { id: 'a2', asset: 'Bakery Stamp Logo', source: 'svg_extrude', priority: 'recommended', why: 'Crisp extruded awning mark.' },
    ],
  },
];

test('5 distinct vague ideas produce valid, distinct, WCAG-accessible Creative Briefs', () => {
  const seenThemeNames = new Set<string>();
  const seenBackgrounds = new Set<string>();

  for (const raw of FIVE_VAGUE_IDEA_BRIEFS) {
    // Deliberately inject an unknown effect ID on the 1st brief to verify normalization fallback works
    const verified = verifyAndNormalizeBrief(raw);

    assert.equal(verified.themes.length, 3, 'Each brief must have exactly 3 themes');
    assert.ok(verified.clarifyingQuestions.length <= 3, 'Max 3 clarifying questions allowed');
    assert.ok(verified.sections.length >= 3);
    assert.ok(verified.assetPlan.length >= 2);
    assert.ok(FONT_PAIRINGS.some((f) => f.id === verified.fontPairingId));
    assert.ok(
      verified.matchedEffectIds.every((id) => EFFECTS_LIBRARY.some((e) => e.id === id)),
    );

    const localThemeNames = new Set<string>();
    for (const theme of verified.themes) {
      assert.ok(!localThemeNames.has(theme.name), 'Themes within a brief must be distinct');
      localThemeNames.add(theme.name);
      seenThemeNames.add(theme.name);
      seenBackgrounds.add(theme.palette.bg);

      assert.ok(
        theme.contrastInkOnBg >= 4.5,
        `${theme.name} ink/bg contrast ${theme.contrastInkOnBg} must be >= 4.5`,
      );
      assert.ok(
        theme.contrastAccentInkOnAccent >= 4.5,
        `${theme.name} accentInk/accent contrast ${theme.contrastAccentInkOnAccent} must be >= 4.5`,
      );
      assert.ok(
        computeContrastRatio(theme.palette.muted, theme.palette.bg) >= 4.5,
        `${theme.name} muted/bg contrast must be auto-fixed to >= 4.5`,
      );
    }
  }

  assert.equal(seenThemeNames.size, 15, 'All 15 theme directions across 5 briefs should be distinct');
  assert.ok(seenBackgrounds.size >= 12, 'Palettes should span genuinely distinct backgrounds');
});

test('verifyAndNormalizeBrief fixes low-contrast colors & unknown IDs and rejects invalid shapes', () => {
  const withBadColors = structuredClone(FIVE_VAGUE_IDEA_BRIEFS[0]);
  withBadColors.fontPairingId = 'nonexistent-font-id';
  withBadColors.matchedEffectIds = ['fake-effect-1', 'fake-effect-2'];
  withBadColors.themes[0].palette.ink = '#EAEAEA'; // unreadable on #F7F3EE
  withBadColors.themes[0].palette.accentInk = '#888888'; // weak on #9A4E2F

  const fixed = verifyAndNormalizeBrief(withBadColors);
  assert.equal(fixed.fontPairingId, FONT_PAIRINGS[0].id);
  assert.ok(fixed.matchedEffectIds.length >= 2);
  assert.ok(fixed.matchedEffectIds.every((id) => EFFECTS_LIBRARY.some((e) => e.id === id)));
  assert.ok(fixed.themes[0].contrastInkOnBg >= 4.5);
  assert.ok(fixed.themes[0].contrastAccentInkOnAccent >= 4.5);

  const tooManyQuestions = structuredClone(FIVE_VAGUE_IDEA_BRIEFS[0]);
  tooManyQuestions.clarifyingQuestions = [
    { id: 'q1', question: 'One question?', options: ['A', 'B'] },
    { id: 'q2', question: 'Two question?', options: ['A', 'B'] },
    { id: 'q3', question: 'Three question?', options: ['A', 'B'] },
    { id: 'q4', question: 'Four question?', options: ['A', 'B'] },
  ];
  assert.throws(() => verifyAndNormalizeBrief(tooManyQuestions));

  const wrongThemeCount = structuredClone(FIVE_VAGUE_IDEA_BRIEFS[0]);
  wrongThemeCount.themes = wrongThemeCount.themes.slice(0, 2);
  assert.throws(() => verifyAndNormalizeBrief(wrongThemeCount));

  const badHex = structuredClone(FIVE_VAGUE_IDEA_BRIEFS[0]);
  badHex.themes[0].palette.bg = 'not-a-hex';
  assert.throws(() => verifyAndNormalizeBrief(badHex));
});

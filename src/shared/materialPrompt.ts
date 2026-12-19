export interface MaterialEdit {
  prompt: string;
  label: string;
  colorHex: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  opacity: number;
  blendStrength: number; // 0 = original texture, 1 = solid tint replacement
  engine: 'viewer_pbr' | 'hunyuan_paint';
}

const COLOR_MAP: Array<{ keys: string[]; hex: string; name: string }> = [
  { keys: ['crimson', 'scarlet', 'ruby'], hex: '#B91C1C', name: 'Crimson' },
  { keys: ['red', 'cherry'], hex: '#DC2626', name: 'Red' },
  { keys: ['terracotta', 'rust', 'copper'], hex: '#C2593F', name: 'Terracotta' },
  { keys: ['orange', 'amber', 'bronze'], hex: '#D97706', name: 'Amber' },
  { keys: ['gold', 'brass', 'champagne'], hex: '#C9A24B', name: 'Brushed Gold' },
  { keys: ['yellow', 'ochre', 'mustard'], hex: '#CA8A04', name: 'Ochre' },
  { keys: ['olive', 'moss', 'sage'], hex: '#5F7161', name: 'Sage' },
  { keys: ['emerald', 'forest', 'jade'], hex: '#0F766E', name: 'Emerald' },
  { keys: ['green', 'mint'], hex: '#16A34A', name: 'Green' },
  { keys: ['teal', 'turquoise', 'cyan'], hex: '#0D9488', name: 'Teal' },
  { keys: ['cobalt', 'sapphire', 'royal blue'], hex: '#1D4ED8', name: 'Cobalt' },
  { keys: ['navy', 'midnight'], hex: '#1E3A5F', name: 'Navy' },
  { keys: ['blue', 'slate blue'], hex: '#2563EB', name: 'Blue' },
  { keys: ['purple', 'violet', 'plum'], hex: '#7C3AED', name: 'Violet' },
  { keys: ['pink', 'rose', 'blush'], hex: '#DB2777', name: 'Rose' },
  { keys: ['black', 'obsidian', 'charcoal', 'carbon'], hex: '#22262E', name: 'Charcoal' },
  { keys: ['silver', 'chrome', 'steel', 'aluminum', 'titanium'], hex: '#A8B0BC', name: 'Silver' },
  { keys: ['gray', 'grey', 'graphite', 'concrete'], hex: '#6B7280', name: 'Graphite' },
  { keys: ['white', 'ivory', 'alabaster', 'porcelain', 'pearl'], hex: '#ECEAE4', name: 'Alabaster' },
  { keys: ['cream', 'beige', 'sand', 'walnut', 'wood'], hex: '#BFA78A', name: 'Warm Sand' },
];

/**
 * Deterministically parses a natural-language material/recolor prompt (e.g.
 * "matte red metal", "glossy brushed gold", "frosted emerald glass") into
 * non-destructive PBR material parameters.
 */
export function parseMaterialPrompt(
  rawPrompt: string,
  engine: 'viewer_pbr' | 'hunyuan_paint' = 'viewer_pbr',
): MaterialEdit | null {
  const prompt = rawPrompt.trim();
  if (!prompt) return null;
  const lower = prompt.toLowerCase();

  let colorHex = '#8B95A5';
  let colorName = 'Custom';
  let matchedColor = false;
  for (const entry of COLOR_MAP) {
    if (entry.keys.some((k) => lower.includes(k))) {
      colorHex = entry.hex;
      colorName = entry.name;
      matchedColor = true;
      break;
    }
  }

  // Finish / roughness / metalness inference
  let roughness = 0.55;
  let metalness = 0.08;
  let clearcoat = 0;
  let opacity = 1;
  let finishName = 'Satin';

  if (/\b(metal|metallic|steel|chrome|aluminum|brass|gold|copper|bronze|titanium|iron)\b/.test(lower)) {
    metalness = 0.88;
    roughness = 0.28;
    finishName = 'Metal';
  }
  if (/\b(brushed|anodized)\b/.test(lower)) {
    metalness = Math.max(metalness, 0.85);
    roughness = 0.36;
    finishName = 'Brushed Metal';
  }
  if (/\b(matte|flat|chalk|clay|concrete|plaster|stone|terracotta)\b/.test(lower)) {
    roughness = 0.86;
    clearcoat = 0;
    finishName = metalness > 0.5 ? 'Matte Metal' : 'Matte';
  }
  if (/\b(gloss|glossy|polished|lacquer|shiny|mirror|enamel|ceramic|porcelain)\b/.test(lower)) {
    roughness = metalness > 0.5 ? 0.14 : 0.18;
    clearcoat = 0.85;
    finishName = metalness > 0.5 ? 'Polished Metal' : 'Glossy';
  }
  if (/\b(frosted|glass|translucent|crystal|acrylic)\b/.test(lower)) {
    roughness = lower.includes('frosted') ? 0.42 : 0.08;
    metalness = 0.05;
    clearcoat = 0.9;
    opacity = lower.includes('frosted') ? 0.72 : 0.55;
    finishName = lower.includes('frosted') ? 'Frosted Glass' : 'Glass';
  }
  if (/\b(wood|oak|walnut|leather|fabric|boucle)\b/.test(lower)) {
    roughness = 0.78;
    metalness = 0.02;
    finishName = 'Natural';
  }

  return {
    prompt,
    label: matchedColor ? `${finishName} ${colorName}` : `${finishName} Finish`,
    colorHex,
    roughness,
    metalness,
    clearcoat,
    opacity,
    blendStrength: matchedColor ? 0.82 : 0.25,
    engine,
  };
}

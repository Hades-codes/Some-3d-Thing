import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import {
  normalizeParametricBlueprint,
  type ParametricBlueprint,
} from '../src/shared/parametric3d.ts';

const BLUEPRINT_CACHE = new Map<string, { blueprint: ParametricBlueprint; modelUsed: string }>();
const MAX_BLUEPRINT_CACHE = 100;

export interface ParametricVisionInput {
  imageBuffer: Buffer;
  objectType?: string;
  userHint?: string;
}

export class ParametricVisionError extends Error {
  readonly code: 'MISSING_API_KEY' | 'UPSTREAM_ERROR' | 'INVALID_BLUEPRINT';

  constructor(code: ParametricVisionError['code'], message: string) {
    super(message);
    this.name = 'ParametricVisionError';
    this.code = code;
  }
}

const SYSTEM_CAD_PROMPT = [
  'You are an expert industrial designer and 3D CAD engineer working like Spline and Babylon.js studio modelers.',
  'Analyze the single photograph carefully and decompose the MAIN physical object into exact, sharp, glossy, multi-part parametric 3D primitives with true real-world PBR finishes.',
  '',
  'COORDINATE SYSTEM:',
  '- Right-handed Y-up: +Y is UP, +X is RIGHT, +Z points TOWARD the camera.',
  '- Place the bottom of the object at y = 0.0 (resting cleanly on the studio floor).',
  '- Total height or largest dimension should be roughly 1.4 to 1.8 units.',
  '- Center the object horizontally near x = 0, z = 0.',
  '',
  'RULES FOR PHOTOREALISTIC ACCURACY:',
  '- IGNORE flat studio backdrops, cast floor shadows, and thin stray power cords running off-frame unless essential to the object.',
  '- Build the TRUE 3D volume (never a flat relief or slab!). Every cylindrical base is a smooth cylinder/lathe, every domed lamp shade or bowl is a hollow hemisphere/lathe with wallThickness, every curved metal arm or handle is a smooth tube along 3D Catmull-Rom points, every bulb/knob/joint is a sphere/cylinder/torus/capsule.',
  '- Connect every sub-part physically with NO floating gaps and NO coplanar overlapping faces (coplanar caps cause z-fighting stripes!). Always offset layered accents, bezels, windows, rings, buttons, and glass elements outward by 0.008–0.025 units past the face they sit on.',
  '- Use the EXACT colors present in the photograph (and the Measured Photo Palette provided below). NEVER dim bright silver/chrome down into dark gray!',
  '- Set `surfaceFinish` on EVERY part so real micro-textures (pebbled leather, brushed metal streaks, diamond knurling, ceramic glaze, multi-coated optical lens glass, matte powder coat, wood grain, fabric weave) are synthesized automatically:',
  '  Allowed values: "smooth" | "brushed_metal" | "leather" | "knurled" | "ceramic" | "wood" | "fabric" | "rubber" | "lens_glass" | "glass" | "matte_paint" | "glossy_paint"',
  '- Material calibration guidelines:',
  '  * Bright silver / brushed chrome / stainless steel: baseColorHex "#dfe4ea" to "#edf0f5", metallic 0.92, roughness 0.22, surfaceFinish "brushed_metal"',
  '  * Knurled metal dials / focus rings / crowns: metallic 0.92, roughness 0.28, surfaceFinish "knurled"',
  '  * Brushed brass / warm gold: baseColorHex "#c9a45c" to "#dfbd73", metallic 0.90, roughness 0.24, surfaceFinish "brushed_metal"',
  '  * Matte black / charcoal powder-coated metal: baseColorHex "#1c1f24", metallic 0.35, roughness 0.56, surfaceFinish "matte_paint"',
  '  * Black pebbled leather / camera leatherette / grip wrap: baseColorHex "#17181b", metallic 0.02, roughness 0.62, surfaceFinish "leather"',
  '  * Camera / optic front glass element: baseColorHex "#1a2338", metallic 0.12, roughness 0.05, clearcoat 1.0, surfaceFinish "lens_glass"',
  '  * Viewfinder / screen / visor / window glass: baseColorHex "#11161f", metallic 0.15, roughness 0.06, clearcoat 1.0, surfaceFinish "glass"',
  '  * Warm glowing light bulb / LED: baseColorHex "#fff4d6", metallic 0.0, roughness 0.2, emissiveHex "#ffdfa0", emissiveIntensity 2.8, surfaceFinish "smooth"',
  '  * Glossy ceramic / glazed porcelain: metallic 0.0, roughness 0.16, clearcoat 0.85, surfaceFinish "ceramic"',
  '  * Natural matte wood: metallic 0.0, roughness 0.65, surfaceFinish "wood"',
  '  * Fabric / cloth / upholstery: metallic 0.0, roughness 0.85, surfaceFinish "fabric"',
  '  * Rubber / tire / matte sole: metallic 0.02, roughness 0.72, surfaceFinish "rubber"',
  '- Use between 16 and 36 crisp, well-proportioned parts so EVERY small physical detail (stepped hollow bezels, recessed optics, fluted knurled dials, thumb screws, collars, pivot balls, strap lugs, red dots, levers, buttons, hot-shoe rails, framed glass windows, flared rims, feet) is built as a REAL protruding 3D object — never painted flat!',
  '- Match the Measured Foreground Aspect Ratio (Width:Height) and zone colors (TOP, MIDDLE, BOTTOM, ACCENTS) provided below closely!',
  '- CATEGORY DECOMPOSITION TIPS:',
  '  * Cameras: beveled rounded_box leatherette lower body (surfaceFinish "leather") + bright brushed chrome top plate (surfaceFinish "brushed_metal", "#e2e6ec") + matching chrome bottom plate + recessed dark glossy glass viewfinder windows (surfaceFinish "glass") framed by proud thin chrome bezels + true multi-stage 3D protruding lens barrel extending +0.38 to +0.58 units along +Z: (1) mount collar ring (`openEnded: true`), (2) brushed silver main barrel (`openEnded: true`), (3) knurled focus ring (`surfaceFinish: "knurled"`, `openEnded: true`), (4) bright chrome front bezel ring (`openEnded: true`), (5) dark inner baffle disc recessed inside the barrel, (6) curved glossy multi-coated optical glass lens (`surfaceFinish: "lens_glass"`, placed cleanly INSIDE the front bezel ring strictly in front of the baffle!) + tiny red dot + small silver screws + knurled shutter dial + shutter release button + rewind knob + curved film advance lever (`tube`/`extrude_poly`) + self-timer lever + hot shoe rail + left & right side strap lugs (`torus`).',
  '  * Lamps: hollow hemisphere/lathe dome shade (doubleSided true, wallThickness 0.02, surfaceFinish "matte_paint" or "glossy_paint") + warm emissive bulb tucked inside + smooth curved Catmull-Rom tube arm (capped true, surfaceFinish "brushed_metal") connecting pivot ball joint at base stem up into top dome mount + thumb screw knob + weighted cylindrical base at y=0.',
  '  * Vases / Ceramics: hollow lathe profile (wallThickness 0.025, 10+ smooth radial points from foot to flared lip, surfaceFinish "ceramic", clearcoat 0.8) + symmetrical arched tube handles joining neck to shoulder.',
  '  * Watches / Headphones / Footwear / Vehicles / Bottles / Furniture: break cleanly into outer shell, glossy accents/screens/windows, metallic trim/hardware/buckles, textured grips/cushions/straps, and sturdy grounded base/wheels/soles at y=0.',
  '- Return ONLY a valid JSON object matching the schema below. No markdown fences, no prose.',
  '',
  'SUPPORTED PRIMITIVE KINDS & FIELDS:',
  '- "hemisphere": { radius, wallThickness (e.g. 0.02), thetaLengthDeg (default 90; e.g. 95-105 for deep dome shade), segments }',
  '  Note: dome opens DOWNWARD (-Y). Rotate with rotationDeg [rx, ry, rz] to tilt it!',
  '- "lathe": { profile: [[r, y], ...] (at least 3 points, r >= 0.005, ordered bottom-to-top), wallThickness (optional, >0 for hollow vases/bowls/shades), segments }',
  '- "tube": { points: [[x, y, z], ...] (at least 3 smooth control points along the curve), tubeRadius, closed (optional boolean), capped (default true), segments, radialSegments }',
  '- "cylinder": { radiusTop, radiusBottom, height, openEnded (optional), radialSegments }',
  '- "cone": { radiusBottom, height, radialSegments }',
  '- "sphere": { radius, segments }',
  '- "torus": { radius (major), tubeRadius (minor), arcDeg (default 360), segments, radialSegments }',
  '- "capsule": { radius, height (straight middle section length), radialSegments }',
  '- "rounded_box": { width, height, depth, bevelRadius }',
  '- "box": { width, height, depth }',
  '- "extrude_poly": { polygon: [[x, y], ...], depth, bevelThickness, bevelSize }',
  '',
  'JSON SCHEMA:',
  '{',
  '  "name": "Short object name",',
  '  "category": "product | furniture | lighting | camera | ceramic | vehicle | character | logo",',
  '  "symmetry": "none | bilateral_x | radial_y",',
  '  "description": "One concise sentence describing the reconstructed parts and materials.",',
  '  "photoCamera": { "yawDeg": 0, "pitchDeg": 6 }, // estimated camera viewpoint facing the photo (-45..45 yaw where negative=viewing from left side, positive=from right side; -20..35 pitch where positive=looking slightly down)',
  '  "parts": [',
  '    {',
  '      "name": "part_name",',
  '      "kind": "cylinder",',
  '      "position": [x, y, z],',
  '      "rotationDeg": [rx, ry, rz],',
  '      "scale": [1, 1, 1],',
  '      "material": {',
  '        "name": "Brushed Silver Chrome",',
  '        "baseColorHex": "#dfe4ea",',
  '        "metallic": 0.92,',
  '        "roughness": 0.22,',
  '        "surfaceFinish": "brushed_metal",',
  '        "emissiveHex": "#ffdfa0", // optional',
  '        "emissiveIntensity": 0,   // 0..4',
  '        "opacity": 1,             // 0.05..1',
  '        "doubleSided": false,',
  '        "clearcoat": 0            // 0..1',
  '      },',
  '      ...primitive fields...',
  '    }',
  '  ]',
  '}',
].join('\n');

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();

  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Model did not return parseable JSON.');
  }
}

function isRetryableUpstreamError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (
    msg.includes('per day') ||
    msg.includes('daily') ||
    msg.includes('quota') ||
    msg.includes('upgrade your tier')
  ) {
    return false;
  }
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('timeout') ||
    msg.includes('econnreset')
  );
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

interface SpatialPhotoProfile {
  palette: string[];
  topColors: string[];
  midColors: string[];
  bottomColors: string[];
  accentColors: string[];
  aspectRatio: number | null;
}

/**
 * Samples dominant sRGB colors by vertical zone (top / middle / bottom / vivid accents)
 * plus exact foreground bounding Width:Height aspect ratio from ANY uploaded photograph
 * so Gemini places metals, grips, trims, and proportions accurately on the right parts.
 */
async function extractSpatialPhotoProfile(imageBuffer: Buffer): Promise<SpatialPhotoProfile> {
  const empty: SpatialPhotoProfile = {
    palette: [],
    topColors: [],
    midColors: [],
    bottomColors: [],
    accentColors: [],
    aspectRatio: null,
  };
  try {
    const { data, info } = await sharp(imageBuffer)
      .rotate()
      .flatten({ background: { r: 245, g: 245, b: 247 } })
      .resize({ width: 120, height: 120, fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const { width: w, height: h, channels } = info;
    const border: Array<[number, number, number]> = [];
    for (let x = 0; x < w; x += 2) {
      const t = x * channels;
      border.push([data[t], data[t + 1], data[t + 2]]);
      const b = ((h - 1) * w + x) * channels;
      border.push([data[b], data[b + 1], data[b + 2]]);
    }
    const med = (arr: number[]) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)] ?? 240;
    const bgR = med(border.map((c) => c[0]));
    const bgG = med(border.map((c) => c[1]));
    const bgB = med(border.map((c) => c[2]));

    type Bin = { count: number; r: number; g: number; b: number; satSum: number };
    const topBins = new Map<number, Bin>();
    const midBins = new Map<number, Bin>();
    const botBins = new Map<number, Bin>();
    const allBins = new Map<number, Bin>();
    const accentBins = new Map<number, Bin>();

    let minX = w, maxX = 0, minY = h, maxY = 0;
    const fgPixels: Array<{ y: number; r: number; g: number; b: number; sat: number }> = [];

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = (y * w + x) * channels;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        if (Math.hypot(r - bgR, g - bgG, b - bgB) < 24) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        fgPixels.push({ y, r, g, b, sat });
      }
    }

    if (fgPixels.length < 20) return empty;
    const fgH = Math.max(1, maxY - minY);
    const fgW = Math.max(1, maxX - minX);
    const aspectRatio = Math.round((fgW / fgH) * 100) / 100;

    const addBin = (map: Map<number, Bin>, r: number, g: number, b: number, sat: number) => {
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const entry = map.get(key);
      if (entry) {
        entry.count++;
        entry.r += r;
        entry.g += g;
        entry.b += b;
        entry.satSum += sat;
      } else {
        map.set(key, { count: 1, r, g, b, satSum: sat });
      }
    };

    for (const px of fgPixels) {
      addBin(allBins, px.r, px.g, px.b, px.sat);
      if (px.sat >= 62) addBin(accentBins, px.r, px.g, px.b, px.sat);
      const ry = (px.y - minY) / fgH;
      if (ry < 0.34) addBin(topBins, px.r, px.g, px.b, px.sat);
      else if (ry < 0.72) addBin(midBins, px.r, px.g, px.b, px.sat);
      else addBin(botBins, px.r, px.g, px.b, px.sat);
    }

    const pickTop = (map: Map<number, Bin>, limit: number, minCount = 4): string[] => {
      const sorted = [...map.values()]
        .filter((e) => e.count >= minCount)
        .sort((a, b) => b.count + b.satSum * 0.3 - (a.count + a.satSum * 0.3));
      const chosen: Array<{ r: number; g: number; b: number; hex: string }> = [];
      for (const entry of sorted) {
        const r = entry.r / entry.count;
        const g = entry.g / entry.count;
        const b = entry.b / entry.count;
        if (!chosen.some((c) => Math.hypot(c.r - r, c.g - g, c.b - b) < 34)) {
          chosen.push({ r, g, b, hex: rgbToHex(r, g, b) });
        }
        if (chosen.length >= limit) break;
      }
      return chosen.map((c) => c.hex);
    };

    return {
      palette: pickTop(allBins, 8, 4),
      topColors: pickTop(topBins, 3, 3),
      midColors: pickTop(midBins, 3, 3),
      bottomColors: pickTop(botBins, 3, 3),
      accentColors: pickTop(accentBins, 3, 2),
      aspectRatio,
    };
  } catch {
    return empty;
  }
}

/**
 * Calls server-side Gemini Vision (`gemini-3.5-flash-lite` primary, `gemini-helium` fallback)
 * via the Interactions API to convert a single photograph into a strict Zod-validated
 * multi-part ParametricBlueprint calibrated with zone-by-zone sampled photo colors and aspect ratio.
 */
export async function generateParametricBlueprintFromImage(
  input: ParametricVisionInput,
): Promise<{ blueprint: ParametricBlueprint; modelUsed: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ParametricVisionError(
      'MISSING_API_KEY',
      'GEMINI_API_KEY is not configured on the server for AI Parametric 3D reconstruction.',
    );
  }

  // Resize crisp RGB photo to max 1024px JPEG so thin brass arms, glass bulbs, knurling, and rims stay sharp
  const [preparedJpeg, spatial] = await Promise.all([
    sharp(input.imageBuffer)
      .rotate()
      .flatten({ background: { r: 245, g: 245, b: 247 } })
      .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer(),
    extractSpatialPhotoProfile(input.imageBuffer),
  ]);

  const userInstructions = [
    SYSTEM_CAD_PROMPT,
    spatial.aspectRatio ? `Measured foreground bounding Width:Height ratio: ${spatial.aspectRatio}:1` : '',
    spatial.topColors.length > 0 ? `TOP zone dominant colors: ${spatial.topColors.join(', ')}` : '',
    spatial.midColors.length > 0 ? `MIDDLE zone dominant colors: ${spatial.midColors.join(', ')}` : '',
    spatial.bottomColors.length > 0 ? `BOTTOM zone dominant colors: ${spatial.bottomColors.join(', ')}` : '',
    spatial.accentColors.length > 0 ? `Vivid small ACCENT colors: ${spatial.accentColors.join(', ')}` : '',
    spatial.palette.length > 0 ? `Full foreground sRGB palette: ${spatial.palette.join(', ')}` : '',
    input.objectType ? `Category hint: ${input.objectType}` : '',
    input.userHint ? `User detail note: ${input.userHint.slice(0, 280)}` : '',
    'Inspect the photograph carefully, match exact proportions, Width:Height ratio, tilt angles, curved trajectories, stepped hollow concentric barrels/bezels/rims, fluted knurled dials, surfaceFinish micro-textures, and exact bright real zone colors, and output ONLY the JSON blueprint.',
  ]
    .filter(Boolean)
    .join('\n');

  const cacheKey = crypto
    .createHash('sha256')
    .update('v5|')
    .update(preparedJpeg)
    .update('|')
    .update(input.objectType ?? '')
    .update('|')
    .update((input.userHint ?? '').trim().slice(0, 280))
    .digest('hex');

  const cached = BLUEPRINT_CACHE.get(cacheKey);
  if (cached) {
    return cached;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const modelChain = ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium'];
  let lastError: unknown = null;

  for (const model of modelChain) {
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        const timer = setTimeout(() => {
          reject(
            new ParametricVisionError(
              'UPSTREAM_ERROR',
              `AI Parametric 3D Vision (${model}) timed out after 35s.`,
            ),
          );
        }, 35_000);
        timer.unref?.();
      });

      const interaction = await Promise.race([
        ai.interactions.create({
          model,
          store: false,
          input: [
            {
              type: 'image',
              mime_type: 'image/jpeg',
              data: preparedJpeg.toString('base64'),
            },
            {
              type: 'text',
              text: userInstructions,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
          },
          generation_config: {
            thinking_level: 'low',
          },
        }),
        timeoutPromise,
      ]);

      const rawText = interaction.output_text;
      if (!rawText || !rawText.trim()) {
        throw new ParametricVisionError(
          'UPSTREAM_ERROR',
          `Gemini (${model}) returned an empty parametric blueprint response.`,
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = extractJsonObject(rawText);
      } catch (parseErr) {
        throw new ParametricVisionError(
          'INVALID_BLUEPRINT',
          `Could not parse parametric JSON from ${model}: ${parseErr instanceof Error ? parseErr.message : 'invalid JSON'}`,
        );
      }

      try {
        const blueprint = normalizeParametricBlueprint(parsedJson);
        const result = { blueprint, modelUsed: model };
        if (BLUEPRINT_CACHE.size >= MAX_BLUEPRINT_CACHE) {
          const oldest = BLUEPRINT_CACHE.keys().next().value;
          if (oldest) BLUEPRINT_CACHE.delete(oldest);
        }
        BLUEPRINT_CACHE.set(cacheKey, result);
        return result;
      } catch (schemaErr) {
        throw new ParametricVisionError(
          'INVALID_BLUEPRINT',
          schemaErr instanceof Error ? schemaErr.message : 'Parametric blueprint failed validation.',
        );
      }
    } catch (err) {
      lastError = err;
      // Continue immediately to the next free-tier model in the chain on quota/timeout/schema errors
      if (isRetryableUpstreamError(err) || err instanceof ParametricVisionError) {
        continue;
      }
      // Also continue on daily quota exhaustion so gemini-3.5-flash-lite <-> gemini-helium fail over smoothly
      continue;
    }
  }

  if (lastError instanceof ParametricVisionError) {
    throw lastError;
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new ParametricVisionError(
    'UPSTREAM_ERROR',
    `AI Parametric 3D Vision is temporarily unavailable (${msg.slice(0, 140)}).`,
  );
}

import sharp from 'sharp';
import type { ParametricMaterial, SurfaceFinish } from '../src/shared/parametric3d.ts';

export interface ProceduralPbrTextureSet {
  albedoPng?: Buffer;
  normalPng?: Buffer;
  /** glTF metallicRoughness packed image: R=255, G=roughness, B=metallic */
  mrPng?: Buffer;
  normalScale: number;
  repeatMeters: number;
  /** Optional factor adjustment so texture multiplication stays color-accurate */
  overrideBaseColorWhite?: boolean;
}

const VALID_FINISHES = new Set<SurfaceFinish>([
  'smooth',
  'brushed_metal',
  'leather',
  'knurled',
  'ceramic',
  'wood',
  'fabric',
  'rubber',
  'lens_glass',
  'glass',
  'matte_paint',
  'glossy_paint',
]);

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** Deterministic integer hash in [0, 1] for seamless tileable procedural textures */
function hash2(ix: number, iy: number, period: number, seed = 17): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = x * 374761393 + y * 668265263 + seed * 1442695041;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

/** Tileable value noise with smoothstep interpolation */
function tileNoise(u: number, v: number, freq: number, seed: number): number {
  const fx = u * freq;
  const fy = v * freq;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const n00 = hash2(x0, y0, freq, seed);
  const n10 = hash2(x0 + 1, y0, freq, seed);
  const n01 = hash2(x0, y0 + 1, freq, seed);
  const n11 = hash2(x0 + 1, y0 + 1, freq, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/** Tileable Worley / cellular ridge distance for realistic pebbled leatherette grain */
function tileWorleyPebble(u: number, v: number, cells: number, seed: number): number {
  const fx = u * cells;
  const fy = v * cells;
  const cx = Math.floor(fx);
  const cy = Math.floor(fy);
  let d1 = 999;
  let d2 = 999;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx;
      const gy = cy + dy;
      const px = gx + 0.16 + 0.68 * hash2(gx, gy, cells, seed);
      const py = gy + 0.16 + 0.68 * hash2(gx, gy, cells, seed + 53);
      const d = Math.hypot(fx - px, fy - py);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  // Smooth pebble dome height: rounded top, sharp crease between pebbles
  const edge = Math.min(1, (d2 - d1) * 1.9);
  const dome = Math.max(0, 1 - d1 * 1.15);
  return Math.pow(edge, 0.55) * 0.62 + dome * 0.38;
}

function heightToNormalPng(
  height: Float32Array,
  size: number,
  strength: number,
): Promise<Buffer> {
  const rgb = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const o = (y * size + x) * 3;
      rgb[o] = clamp255((nx * inv * 0.5 + 0.5) * 255);
      rgb[o + 1] = clamp255((ny * inv * 0.5 + 0.5) * 255);
      rgb[o + 2] = clamp255((nz * inv * 0.5 + 0.5) * 255);
    }
  }
  return sharp(rgb, { raw: { width: size, height: size, channels: 3 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Infers the richest physically accurate procedural surface finish for any part
 * so cameras, lamps, vases, watches, headphones, shoes, furniture, and vehicles
 * all get crisp real-world micro-textures automatically even if omitted by Vision.
 */
export function inferSurfaceFinish(partName: string, mat: ParametricMaterial): SurfaceFinish {
  if (mat.surfaceFinish && VALID_FINISHES.has(mat.surfaceFinish)) {
    return mat.surfaceFinish;
  }
  if (mat.emissiveHex && mat.emissiveIntensity > 0.2) return 'smooth';

  const hint = `${partName} ${mat.name}`.toLowerCase();

  if (/\b(lens_glass|optic|camera_glass|front_element|aperture|glass_element|crystal)\b/.test(hint) ||
      (hint.includes('lens') && (hint.includes('glass') || hint.includes('optic') || hint.includes('front')))) {
    return 'lens_glass';
  }
  if (/\b(glass|viewfinder|window|visor|screen|display|acrylic|lens)\b/.test(hint) &&
      (mat.opacity < 0.95 || mat.clearcoat > 0.5 || mat.roughness < 0.25)) {
    return 'glass';
  }
  if (/\b(knurl|grip_ring|focus_ring|aperture_ring|dial|shutter|bezel_ring|crown|wheel_rim|groove)\b/.test(hint) &&
      mat.metallic > 0.35) {
    return 'knurled';
  }
  if (/\b(leather|leatherette|vulcanite|hide|suede|grip_wrap|strap)\b/.test(hint)) {
    return 'leather';
  }
  if (/\b(wood|oak|walnut|bamboo|timber|mahogany|teak|cork|bark)\b/.test(hint)) {
    return 'wood';
  }
  if (/\b(fabric|cloth|linen|cotton|felt|velvet|mesh|knit|cushion|canvas|upholstery)\b/.test(hint)) {
    return 'fabric';
  }
  if (/\b(rubber|silicone|tire|tyre|sole|grip|bumper|pad|foot)\b/.test(hint)) {
    return 'rubber';
  }
  if (/\b(ceramic|porcelain|clay|stoneware|terracotta|pottery|marble|plaster)\b/.test(hint)) {
    return 'ceramic';
  }
  if (mat.metallic >= 0.6) {
    return 'brushed_metal';
  }
  if (mat.clearcoat >= 0.55 || mat.roughness <= 0.22) {
    return 'glossy_paint';
  }
  if (mat.roughness >= 0.45 && mat.metallic <= 0.45) {
    return 'matte_paint';
  }
  return 'smooth';
}

const TEXTURE_CACHE = new Map<string, ProceduralPbrTextureSet>();

/**
 * Generates seamless tileable glTF PBR textures (normalMap, metallicRoughnessMap,
 * and subtle albedo modulation or radial multi-coated optical lens graphics).
 * Pure CPU + sharp, zero external downloads, cached in memory for instant reuse.
 */
export async function getProceduralPbrTextures(
  finish: SurfaceFinish,
  baseMetallic: number,
  baseRoughness: number,
): Promise<ProceduralPbrTextureSet | null> {
  if (finish === 'smooth') return null;

  const qM = Math.round(clamp01(baseMetallic) * 20) / 20;
  const qR = Math.round(clamp01(baseRoughness) * 20) / 20;
  const key = `${finish}|${qM}|${qR}`;
  const cached = TEXTURE_CACHE.get(key);
  if (cached) return cached;

  let result: ProceduralPbrTextureSet;

  if (finish === 'lens_glass') {
    // High-resolution optical multi-coated lens texture (sapphire blue / emerald / violet / warm amber sheen + aperture blades + machined index ticks)
    const S = 384;
    const albedo = Buffer.alloc(S * S * 3);
    const mr = Buffer.alloc(S * S * 3);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const nx = (x / (S - 1)) * 2 - 1;
        const ny = (y / (S - 1)) * 2 - 1;
        const r = Math.hypot(nx, ny);
        const angle = Math.atan2(ny, nx);

        // Deep optical barrel interior
        let cr = 7;
        let cg = 10;
        let cb = 18;
        let rough = 0.04;
        let metal = 0.16;

        if (r > 0.72) {
          // Matte black stepped anti-glare barrel baffles + crisp subtle white micro-index ring
          const ring = Math.sin(r * 116) * 0.5 + 0.5;
          const isTickBand = r > 0.80 && r < 0.87;
          const tickVal = Math.pow(Math.max(0, Math.cos(angle * 36)), 18);
          const majorTick = r > 0.79 && r < 0.885 ? Math.pow(Math.max(0, Math.cos(angle * 12)), 36) : 0;
          const tickGlow = isTickBand ? tickVal * 95 : 0;
          const base = r > 0.90 ? 18 : 16 + ring * 24 + tickGlow + majorTick * 140;
          cr = base;
          cg = base + 2;
          cb = base + 5;
          rough = r > 0.90 ? 0.36 : isTickBand ? 0.42 : 0.52;
          metal = r > 0.90 ? 0.72 : 0.25;
        } else {
          // Crisp 8-blade matte iris diaphragm ring
          const bladePoly = 0.36 + 0.014 * Math.cos(angle * 8 + 0.25);
          if (r > bladePoly && r < 0.72) {
            const innerCoat = Math.max(0, 1 - Math.abs(r - 0.56) / 0.17);
            const bladeSeam = Math.pow(Math.max(0, Math.sin(angle * 8 + 0.25)), 24) * 14;
            cr = 14 + innerCoat * 24 + bladeSeam;
            cg = 18 + innerCoat * 18 + bladeSeam;
            cb = 34 + innerCoat * 42 + bladeSeam;
          }
          // Subtle emerald/cyan inner element reflection
          const dEmerald = Math.hypot(nx - 0.12, ny + 0.22);
          const emGlint = Math.exp(-dEmerald * dEmerald * 16.0);
          // Upper-left sapphire-cyan coating crescent
          const dBlue = Math.hypot(nx + 0.28, ny + 0.26);
          const blueGlint = Math.exp(-dBlue * dBlue * 9.5);
          // Center-right warm amber-magenta multi-coat reflection
          const dAmber = Math.hypot(nx - 0.19, ny - 0.17);
          const amberGlint = Math.exp(-dAmber * dAmber * 13.5);
          // Crisp studio softbox specular glints (gives immediate curved-glass depth!)
          const dSpec = Math.hypot(nx + 0.23, ny + 0.25);
          const spec = Math.exp(-dSpec * dSpec * 78.0);
          const dSpec2 = Math.hypot(nx - 0.27, ny + 0.11);
          const spec2 = Math.exp(-dSpec2 * dSpec2 * 115.0);
          const arcBand = Math.exp(-Math.pow((r - 0.62) / 0.06, 2)) * Math.max(0, -nx * 0.6 - ny * 0.8);

          cr += blueGlint * 56 + emGlint * 28 + amberGlint * 155 + spec * 245 + spec2 * 170 + arcBand * 88;
          cg += blueGlint * 108 + emGlint * 96 + amberGlint * 92 + spec * 248 + spec2 * 190 + arcBand * 118;
          cb += blueGlint * 196 + emGlint * 82 + amberGlint * 54 + spec * 255 + spec2 * 215 + arcBand * 175;

          // Subtle violet anti-reflective rim halo
          const rimHalo = Math.exp(-Math.pow((r - 0.65) / 0.075, 2));
          cr += rimHalo * 48;
          cg += rimHalo * 28;
          cb += rimHalo * 98;
        }

        // Crisp brushed outer bezel bevel lip
        if (r > 0.945) {
          cr = 155;
          cg = 160;
          cb = 168;
          rough = 0.22;
          metal = 0.92;
        }

        const o = (y * S + x) * 3;
        albedo[o] = clamp255(cr);
        albedo[o + 1] = clamp255(cg);
        albedo[o + 2] = clamp255(cb);
        mr[o] = 255;
        mr[o + 1] = clamp255(rough * 255);
        mr[o + 2] = clamp255(metal * 255);
      }
    }
    const [albedoPng, mrPng] = await Promise.all([
      sharp(albedo, { raw: { width: S, height: S, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer(),
      sharp(mr, { raw: { width: S, height: S, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer(),
    ]);
    result = {
      albedoPng,
      mrPng,
      normalScale: 0,
      repeatMeters: 1,
      overrideBaseColorWhite: true,
    };
  } else if (finish === 'glass') {
    const S = 128;
    const albedo = Buffer.alloc(S * S * 3);
    const mr = Buffer.alloc(S * S * 3);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const u = x / (S - 1);
        const v = y / (S - 1);
        // Diagonal subtle studio glass reflection sweep across viewfinders/windows
        const band = Math.exp(-Math.pow((u + v - 0.85) / 0.24, 2));
        const band2 = Math.exp(-Math.pow((u + v - 1.25) / 0.14, 2));
        const mult = 0.72 + band * 0.55 + band2 * 0.35;
        const o = (y * S + x) * 3;
        albedo[o] = clamp255(215 * mult);
        albedo[o + 1] = clamp255(225 * mult);
        albedo[o + 2] = clamp255(242 * mult);
        mr[o] = 255;
        mr[o + 1] = clamp255(Math.max(0.04, qR * 0.8) * 255);
        mr[o + 2] = clamp255(Math.max(0.15, qM) * 255);
      }
    }
    const [albedoPng, mrPng] = await Promise.all([
      sharp(albedo, { raw: { width: S, height: S, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer(),
      sharp(mr, { raw: { width: S, height: S, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer(),
    ]);
    result = { albedoPng, mrPng, normalScale: 0, repeatMeters: 1 };
  } else {
    const S = 192;
    const height = new Float32Array(S * S);
    const albedo = Buffer.alloc(S * S * 3);
    const mr = Buffer.alloc(S * S * 3);
    let normalStrength = 2.0;
    let normalScale = 0.6;
    let repeatMeters = 0.35;

    for (let y = 0; y < S; y++) {
      const v = y / S;
      for (let x = 0; x < S; x++) {
        const u = x / S;
        const idx = y * S + x;
        const o = idx * 3;

        let h = 0.5;
        let aMod = 1.0;
        let rVal = qR;
        let mVal = qM;

        if (finish === 'leather') {
          const p1 = tileWorleyPebble(u, v, 16, 11);
          const p2 = tileNoise(u, v, 32, 37) * 0.18;
          h = clamp01(p1 * 0.82 + p2);
          // Pebbled crests catch light cleanly; deep creases stay rich dark & matte
          aMod = 0.72 + h * 0.42;
          rVal = clamp01(0.50 + (1 - h) * 0.36);
          mVal = 0.04;
          normalStrength = 4.6;
          normalScale = 0.85;
          repeatMeters = 0.32;
        } else if (finish === 'brushed_metal') {
          // Fine circumferential lathe-turned machining streaks
          const streak1 = tileNoise(u * 0.2, v, 72, 71);
          const streak2 = tileNoise(u * 0.4, v, 112, 103);
          const micro = tileNoise(u, v, 36, 13);
          h = clamp01(streak1 * 0.56 + streak2 * 0.32 + micro * 0.12);
          aMod = 0.88 + h * 0.18;
          rVal = clamp01(qR * 0.78 + (1 - h) * 0.16);
          mVal = clamp01(Math.max(0.86, qM));
          normalStrength = 1.9;
          normalScale = 0.36;
          repeatMeters = 0.5;
        } else if (finish === 'knurled') {
          // Razor-sharp machined diamond knurling ridges for camera dials, lens focus rings, crowns, audio knobs
          const dA = Math.abs(((u * 32 + v * 32) % 1) - 0.5) * 2;
          const dB = Math.abs(((u * 32 - v * 32 + 100) % 1) - 0.5) * 2;
          h = Math.pow(clamp01(Math.min(dA, dB)), 0.78);
          aMod = 0.60 + h * 0.52;
          rVal = clamp01(0.16 + (1 - h) * 0.42);
          mVal = clamp01(Math.max(0.86, qM));
          normalStrength = 6.2;
          normalScale = 1.0;
          repeatMeters = 0.34;
        } else if (finish === 'ceramic') {
          const base = tileNoise(u, v, 12, 23);
          const speck = hash2(x, y, S, 89) > 0.985 ? -0.25 : 0;
          h = clamp01(0.5 + (base - 0.5) * 0.35 + speck);
          aMod = 0.94 + h * 0.10;
          rVal = clamp01(qR + (0.5 - h) * 0.12);
          normalStrength = 1.3;
          normalScale = 0.28;
          repeatMeters = 0.48;
        } else if (finish === 'wood') {
          const warp = tileNoise(u, v, 6, 41) * 0.35;
          const ring = Math.sin((v * 18 + warp * 5) * Math.PI * 2) * 0.5 + 0.5;
          const fiber = tileNoise(u * 0.5, v, 48, 67);
          h = clamp01(ring * 0.65 + fiber * 0.35);
          aMod = 0.80 + h * 0.32;
          rVal = clamp01(qR * 0.9 + (1 - h) * 0.18);
          mVal = 0.0;
          normalStrength = 2.4;
          normalScale = 0.48;
          repeatMeters = 0.58;
        } else if (finish === 'fabric') {
          const warp = Math.sin(u * 40 * Math.PI * 2) * 0.5 + 0.5;
          const weft = Math.sin(v * 40 * Math.PI * 2) * 0.5 + 0.5;
          const checker = (Math.floor(u * 40) + Math.floor(v * 40)) % 2 === 0;
          h = clamp01((checker ? warp : weft) * 0.72 + tileNoise(u, v, 32, 91) * 0.28);
          aMod = 0.84 + h * 0.28;
          rVal = clamp01(0.78 + (1 - h) * 0.18);
          mVal = 0.0;
          normalStrength = 3.2;
          normalScale = 0.68;
          repeatMeters = 0.36;
        } else if (finish === 'rubber') {
          const stipple = tileNoise(u, v, 48, 17);
          const sub = tileNoise(u, v, 24, 59);
          h = clamp01(stipple * 0.65 + sub * 0.35);
          aMod = 0.88 + h * 0.20;
          rVal = clamp01(0.68 + (1 - h) * 0.22);
          mVal = 0.02;
          normalStrength = 2.8;
          normalScale = 0.55;
          repeatMeters = 0.28;
        } else if (finish === 'glossy_paint') {
          const peel = tileNoise(u, v, 24, 31);
          h = clamp01(0.45 + peel * 0.1);
          aMod = 0.98 + (h - 0.5) * 0.04;
          rVal = clamp01(Math.min(0.24, qR) + (0.5 - h) * 0.06);
          normalStrength = 0.65;
          normalScale = 0.12;
          repeatMeters = 0.6;
        } else {
          // matte_paint: fine architectural / camera powder-coat micro-grain
          const grain1 = tileNoise(u, v, 48, 29);
          const grain2 = tileNoise(u, v, 96, 61);
          h = clamp01(grain1 * 0.55 + grain2 * 0.45);
          aMod = 0.91 + h * 0.16;
          rVal = clamp01(qR * 0.94 + (1 - h) * 0.12);
          normalStrength = 1.9;
          normalScale = 0.38;
          repeatMeters = 0.40;
        }

        height[idx] = h;
        const aByte = clamp255(aMod * 255);
        albedo[o] = aByte;
        albedo[o + 1] = aByte;
        albedo[o + 2] = aByte;
        mr[o] = 255;
        mr[o + 1] = clamp255(rVal * 255);
        mr[o + 2] = clamp255(mVal * 255);
      }
    }

    const [normalPng, albedoPng, mrPng] = await Promise.all([
      heightToNormalPng(height, S, normalStrength),
      sharp(albedo, { raw: { width: S, height: S, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer(),
      sharp(mr, { raw: { width: S, height: S, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer(),
    ]);

    result = { albedoPng, normalPng, mrPng, normalScale, repeatMeters };
  }

  TEXTURE_CACHE.set(key, result);
  return result;
}

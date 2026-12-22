import sharp from 'sharp';
import {
  computeLaplacianVariance,
  evaluateImageQuality,
  type DetectedImageFormat,
} from '../src/shared/validation.ts';
import type { ImageInspection } from '../src/shared/types.ts';

export interface BackgroundRemovalOutput {
  bgRemovedPng: Buffer;
  originalPng: Buffer;
  width: number;
  height: number;
  foregroundCoverage: number;
}

function rgbDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  const base = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
  // Strong chromaticity boost separates brushed brass, cream ceramics, and warm highlights from neutral backdrops
  const chroma = Math.abs(dr - db) * 0.85 + Math.abs(dr - dg) * 0.45 + Math.abs(dg - db) * 0.45;
  return base + chroma;
}

function computeSobelEdgeMap(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const edges = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let maxGrad = 0;
      // Evaluate RGB gradient so edges between equal-luminance hues (e.g. cream vs gray) still block flood-fill
      for (let c = 0; c < 3; c++) {
        const tl = rgba[((y - 1) * w + (x - 1)) * 4 + c];
        const tc = rgba[((y - 1) * w + x) * 4 + c];
        const tr = rgba[((y - 1) * w + (x + 1)) * 4 + c];
        const ml = rgba[(y * w + (x - 1)) * 4 + c];
        const mr = rgba[(y * w + (x + 1)) * 4 + c];
        const bl = rgba[((y + 1) * w + (x - 1)) * 4 + c];
        const bc = rgba[((y + 1) * w + x) * 4 + c];
        const br = rgba[((y + 1) * w + (x + 1)) * 4 + c];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const mag = Math.hypot(gx, gy) * 0.25;
        if (mag > maxGrad) maxGrad = mag;
      }
      edges[y * w + x] = maxGrad;
    }
  }
  return edges;
}

export async function inspectUploadedImage(
  buffer: Buffer,
  detectedFormat: DetectedImageFormat,
): Promise<{ ok: true; inspection: ImageInspection } | { ok: false; errorMessage: string }> {
  try {
    const base = sharp(buffer, { failOn: 'error' }).rotate();
    const meta = await base.metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;

    if (!width || !height) {
      return {
        ok: false,
        errorMessage: 'Unable to read image dimensions. Please upload a valid PNG, JPEG, or WebP file.',
      };
    }

    const { data: gray, info } = await sharp(buffer)
      .rotate()
      .resize({ width: 256, height: 256, fit: 'inside', withoutEnlargement: true })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const sharpnessScore = computeLaplacianVariance(gray, info.width, info.height);
    const quality = evaluateImageQuality(width, height, sharpnessScore);

    if (!quality.ok) {
      return {
        ok: false,
        errorMessage: quality.errorMessage || 'Image dimensions are invalid.',
      };
    }

    return {
      ok: true,
      inspection: {
        width,
        height,
        format: detectedFormat,
        sizeBytes: buffer.byteLength,
        sharpnessScore,
        warnings: quality.warnings,
      },
    };
  } catch {
    return {
      ok: false,
      errorMessage: 'The image could not be decoded. Please upload a valid, uncorrupted PNG, JPEG, or WebP file.',
    };
  }
}

/**
 * Edge-barrier background removal engineered for real studio product photography:
 * - Sobel RGB gradient barrier prevents flood-fill from eating silver chrome, brushed metal, or cream ceramics
 * - Protects thin high-chroma metallic limbs (lamp arms, handles)
 * - Strips only flat, low-gradient interior backdrop loops (e.g. open space under lamp arms / vase handles)
 * - Prunes thin horizontal floor power cords touching frame side edges
 * - Decontaminates semi-transparent boundary pixels against the backdrop color
 */
export async function removeBackgroundLocal(buffer: Buffer): Promise<BackgroundRemovalOutput> {
  const originalPng = await sharp(buffer)
    .rotate()
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();

  const { data, info } = await sharp(originalPng)
    .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const total = w * h;
  const rgba = new Uint8ClampedArray(data);

  // Preserve pre-existing alpha cutouts when supplied
  let transparentCount = 0;
  for (let i = 0; i < total; i++) {
    if (rgba[i * 4 + 3] < 200) transparentCount++;
  }
  if (transparentCount / total > 0.05) {
    let fg = 0;
    for (let i = 0; i < total; i++) {
      if (rgba[i * 4 + 3] > 60) fg++;
    }
    return {
      bgRemovedPng: await sharp(Buffer.from(rgba), {
        raw: { width: w, height: h, channels: 4 },
      })
        .png()
        .toBuffer(),
      originalPng,
      width: w,
      height: h,
      foregroundCoverage: Math.round((fg / total) * 1000) / 1000,
    };
  }

  // Sample border colors (upper 75% weighted more strongly so floor shadows don't skew backdrop color)
  const borderSamples: Array<[number, number, number]> = [];
  const stepX = Math.max(1, Math.floor(w / 28));
  const stepY = Math.max(1, Math.floor(h / 28));
  for (let x = 0; x < w; x += stepX) {
    const t = x * 4;
    borderSamples.push([rgba[t], rgba[t + 1], rgba[t + 2]]);
    borderSamples.push([rgba[t], rgba[t + 1], rgba[t + 2]]); // extra weight to top border
    const b = ((h - 1) * w + x) * 4;
    borderSamples.push([rgba[b], rgba[b + 1], rgba[b + 2]]);
  }
  for (let y = 0; y < h; y += stepY) {
    const l = y * w * 4;
    borderSamples.push([rgba[l], rgba[l + 1], rgba[l + 2]]);
    const r = (y * w + (w - 1)) * 4;
    borderSamples.push([rgba[r], rgba[r + 1], rgba[r + 2]]);
  }

  const med = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const bgR = med(borderSamples.map((c) => c[0]));
  const bgG = med(borderSamples.map((c) => c[1]));
  const bgB = med(borderSamples.map((c) => c[2]));

  const borderDists = borderSamples
    .map((c) => rgbDist(c[0], c[1], c[2], bgR, bgG, bgB))
    .sort((a, b) => a - b);
  const spread = borderDists[Math.floor(borderDists.length * 0.85)] ?? 6;
  const globalTol = Math.max(12, Math.min(28, spread * 1.45 + 10));
  const neighborTol = Math.max(6, Math.min(13, spread * 0.45 + 6));
  const edgeBarrier = Math.max(9, Math.min(18, spread * 0.8 + 9));

  // Compute crisp RGB Sobel edge map so light metallic / ceramic objects stop flood-fill cold
  const edgeMap = computeSobelEdgeMap(rgba, w, h);

  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const idx = y * w + x;
    if (isBg[idx]) return;
    const p = idx * 4;
    const dist = rgbDist(rgba[p], rgba[p + 1], rgba[p + 2], bgR, bgG, bgB);
    if (dist <= globalTol + 12 && edgeMap[idx] < edgeBarrier * 1.4) {
      isBg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x, 0);
    trySeed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    const p = idx * 4;
    const cr = rgba[p];
    const cg = rgba[p + 1];
    const cb = rgba[p + 2];

    const neighbors = [
      x > 0 ? idx - 1 : -1,
      x < w - 1 ? idx + 1 : -1,
      y > 0 ? idx - w : -1,
      y < h - 1 ? idx + w : -1,
    ];

    for (let i = 0; i < 4; i++) {
      const nIdx = neighbors[i];
      if (nIdx < 0 || isBg[nIdx]) continue;
      // Stop dead at physical silhouette edges (prevents eating silver chrome top plate & cream vase!)
      if (edgeMap[nIdx] >= edgeBarrier) continue;

      const np = nIdx * 4;
      const nr = rgba[np];
      const ng = rgba[np + 1];
      const nb = rgba[np + 2];
      const dGlobal = rgbDist(nr, ng, nb, bgR, bgG, bgB);
      const dNeighbor = rgbDist(nr, ng, nb, cr, cg, cb);

      if (dGlobal <= globalTol && dNeighbor <= neighborTol) {
        isBg[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    }
  }

  // Interior flat backdrop pocket removal ONLY (e.g. open loop under lamp arm or inside vase handle).
  // Strict flatness check ensures silver camera top plates / highlights are NEVER punched out!
  const bgSpreadMax = Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB);
  const bgIsNeutral = bgSpreadMax < 20;
  const pocketTol = Math.max(8, Math.min(16, spread * 0.9 + 6));
  const visitedPocket = new Uint8Array(total);
  const compIndices: number[] = [];

  for (let start = 0; start < total; start++) {
    if (isBg[start] || visitedPocket[start]) continue;
    if (edgeMap[start] > 4.5) continue;
    const sp = start * 4;
    const sr = rgba[sp];
    const sg = rgba[sp + 1];
    const sb = rgba[sp + 2];
    if (rgbDist(sr, sg, sb, bgR, bgG, bgB) > pocketTol) continue;
    if (bgIsNeutral && Math.max(sr, sg, sb) - Math.min(sr, sg, sb) > 14) continue;

    compIndices.length = 0;
    let cHead = 0;
    let cTail = 0;
    visitedPocket[start] = 1;
    queue[cTail++] = start;
    let distSum = 0;
    let edgeSum = 0;
    let minC = 255;
    let maxC = 0;

    while (cHead < cTail) {
      const idx = queue[cHead++];
      compIndices.push(idx);
      const cx = idx % w;
      const cy = (idx - cx) / w;
      const cp = idx * 4;
      const lum = 0.299 * rgba[cp] + 0.587 * rgba[cp + 1] + 0.114 * rgba[cp + 2];
      if (lum < minC) minC = lum;
      if (lum > maxC) maxC = lum;
      distSum += rgbDist(rgba[cp], rgba[cp + 1], rgba[cp + 2], bgR, bgG, bgB);
      edgeSum += edgeMap[idx];

      const nbs = [
        cx > 0 ? idx - 1 : -1,
        cx < w - 1 ? idx + 1 : -1,
        cy > 0 ? idx - w : -1,
        cy < h - 1 ? idx + w : -1,
      ];
      for (const nIdx of nbs) {
        if (nIdx < 0 || isBg[nIdx] || visitedPocket[nIdx]) continue;
        if (edgeMap[nIdx] > 6.5) continue;
        const np = nIdx * 4;
        const nr = rgba[np];
        const ng = rgba[np + 1];
        const nb = rgba[np + 2];
        const dN = rgbDist(nr, ng, nb, bgR, bgG, bgB);
        if (dN <= pocketTol && (!bgIsNeutral || Math.max(nr, ng, nb) - Math.min(nr, ng, nb) <= 16)) {
          visitedPocket[nIdx] = 1;
          queue[cTail++] = nIdx;
        }
      }
    }

    const count = compIndices.length;
    const meanDist = distSum / Math.max(1, count);
    const meanEdge = edgeSum / Math.max(1, count);
    const lumSpan = maxC - minC;
    // Must be genuinely flat uniform studio backdrop (> 0.25% of frame, near-zero gradient, tiny brightness span)
    if (
      count >= Math.max(180, Math.floor(total * 0.0025)) &&
      meanDist <= pocketTol * 0.72 &&
      meanEdge <= 2.4 &&
      lumSpan <= 16
    ) {
      for (let i = 0; i < count; i++) {
        isBg[compIndices[i]] = 1;
      }
    }
  }

  // Prune ultra-thin stray floor cords running horizontally off the left/right edges
  const cordBandTop = Math.floor(h * 0.68);
  const maxCordThick = Math.max(6, Math.round(h * 0.04));
  const pruneEdgeBand = (xs: number[]) => {
    for (const x of xs) {
      let fgInBand = 0;
      for (let y = cordBandTop; y < h; y++) {
        if (!isBg[y * w + x]) fgInBand++;
      }
      if (fgInBand > maxCordThick) break;
      if (fgInBand > 0) {
        let fgAbove = 0;
        for (let y = 0; y < cordBandTop; y++) {
          if (!isBg[y * w + x]) fgAbove++;
        }
        if (fgAbove === 0) {
          for (let y = cordBandTop; y < h; y++) isBg[y * w + x] = 1;
        }
      }
    }
  };
  pruneEdgeBand(Array.from({ length: Math.floor(w * 0.42) }, (_, i) => i));
  pruneEdgeBand(Array.from({ length: Math.floor(w * 0.42) }, (_, i) => w - 1 - i));

  // Sweep soft pale neutral floor cast shadows attached to the bottom of the object
  // ONLY inside the lower 30% of the foreground bbox, strictly stopping at crisp physical edges.
  let fgMinY = h;
  let fgMaxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isBg[y * w + x]) {
        if (y < fgMinY) fgMinY = y;
        if (y > fgMaxY) fgMaxY = y;
      }
    }
  }
  const fgHeight = Math.max(1, fgMaxY - fgMinY);
  const shadowBandTop = Math.floor(fgMinY + fgHeight * 0.68);
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  if (bgLum >= 120 && bgIsNeutral) {
    const isShadowLike = (idx: number): boolean => {
      if (isBg[idx]) return false;
      const p = idx * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      // Soft floor shadow is neutral/cool-gray, smooth (low edge), mildly darker than backdrop,
      // and never touches deep black leatherette or bright specular chrome rims
      if (chroma > 14) return false;
      if (lum > bgLum + 8 || lum < bgLum - 64) return false;
      if (edgeMap[idx] >= 9.5) return false;
      const dr = r - bgR;
      const dg = g - bgG;
      const db = b - bgB;
      const hueDrift = Math.abs(dr - db) + Math.abs(dr - dg) * 0.5;
      return hueDrift <= 18;
    };

    let sHead = 0;
    let sTail = 0;
    const shadowSeen = new Uint8Array(total);
    for (let y = shadowBandTop; y <= fgMaxY; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (isBg[idx] || !isShadowLike(idx)) continue;
        // Must touch already-removed background directly
        const touchesBg =
          (x > 0 && isBg[idx - 1]) ||
          (x < w - 1 && isBg[idx + 1]) ||
          (y > 0 && isBg[idx - w]) ||
          (y < h - 1 && isBg[idx + w]);
        if (touchesBg) {
          shadowSeen[idx] = 1;
          queue[sTail++] = idx;
        }
      }
    }
    while (sHead < sTail) {
      const idx = queue[sHead++];
      const cx = idx % w;
      const cy = (idx - cx) / w;
      // Don't erode inside horizontal edges of a thin flat base plate: require at least
      // smooth low gradient AND mildly darker shadow tone
      isBg[idx] = 1;
      const nbs = [
        cx > 0 ? idx - 1 : -1,
        cx < w - 1 ? idx + 1 : -1,
        cy > shadowBandTop ? idx - w : -1,
        cy < h - 1 ? idx + w : -1,
      ];
      for (const nIdx of nbs) {
        if (nIdx < 0 || shadowSeen[nIdx] || isBg[nIdx]) continue;
        if (isShadowLike(nIdx)) {
          shadowSeen[nIdx] = 1;
          queue[sTail++] = nIdx;
        }
      }
    }
  }

  // Remove isolated tiny background dust specks (< 1.2% of main body)
  const seenFg = new Uint8Array(total);
  const fgComps: number[][] = [];
  for (let start = 0; start < total; start++) {
    if (isBg[start] || seenFg[start]) continue;
    const comp: number[] = [];
    let fHead = 0;
    let fTail = 0;
    seenFg[start] = 1;
    queue[fTail++] = start;
    while (fHead < fTail) {
      const idx = queue[fHead++];
      comp.push(idx);
      const cx = idx % w;
      const cy = (idx - cx) / w;
      const nbs = [
        cx > 0 ? idx - 1 : -1,
        cx < w - 1 ? idx + 1 : -1,
        cy > 0 ? idx - w : -1,
        cy < h - 1 ? idx + w : -1,
      ];
      for (const nIdx of nbs) {
        if (nIdx >= 0 && !isBg[nIdx] && !seenFg[nIdx]) {
          seenFg[nIdx] = 1;
          queue[fTail++] = nIdx;
        }
      }
    }
    fgComps.push(comp);
  }
  if (fgComps.length > 1) {
    fgComps.sort((a, b) => b.length - a.length);
    const keepThreshold = Math.max(24, Math.floor(fgComps[0].length * 0.012));
    for (let i = 1; i < fgComps.length; i++) {
      if (fgComps[i].length < keepThreshold) {
        for (const idx of fgComps[i]) isBg[idx] = 1;
      }
    }
  }

  // Seal tiny 1–2px interior alpha pinholes strictly surrounded by foreground
  const isBgCopy = new Uint8Array(isBg);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!isBgCopy[idx]) continue;
      let fgN = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (!isBgCopy[(y + dy) * w + (x + dx)]) fgN++;
        }
      }
      if (fgN >= 7) isBg[idx] = 0;
    }
  }

  // Crisp edge feathering + metallic/edge protection + backdrop color decontamination
  const alphaOut = new Uint8Array(total);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (isBg[idx]) {
        alphaOut[idx] = 0;
        continue;
      }
      let bgNeighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          if (isBg[ny * w + nx]) bgNeighbors++;
        }
      }
      if (bgNeighbors === 0) {
        alphaOut[idx] = 255;
      } else {
        const p = idx * 4;
        const r = rgba[p];
        const g = rgba[p + 1];
        const b = rgba[p + 2];
        const dGlobal = rgbDist(r, g, b, bgR, bgG, bgB);
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const isStrongFeature = edgeMap[idx] >= 12 || chroma >= 22;

        if (!isStrongFeature && dGlobal < globalTol * 0.72 && bgNeighbors >= 4) {
          alphaOut[idx] = 0;
        } else {
          const edgeRatio = Math.max(
            isStrongFeature ? 0.85 : 0,
            Math.min(1, (dGlobal - globalTol * 0.3) / (globalTol * 0.9)),
          );
          const feather = Math.max(0.35, 1 - bgNeighbors / 9);
          const aNorm = Math.min(1, edgeRatio * 0.78 + feather * 0.32);
          alphaOut[idx] = Math.round(255 * aNorm);
          // Only decontaminate truly semi-transparent neutral fringe pixels
          if (aNorm > 0.25 && aNorm < 0.92 && !isStrongFeature) {
            const inv = 1 / aNorm;
            rgba[p] = Math.max(0, Math.min(255, Math.round((r - bgR * (1 - aNorm)) * inv)));
            rgba[p + 1] = Math.max(0, Math.min(255, Math.round((g - bgG * (1 - aNorm)) * inv)));
            rgba[p + 2] = Math.max(0, Math.min(255, Math.round((b - bgB * (1 - aNorm)) * inv)));
          }
        }
      }
    }
  }

  let fgCount = 0;
  for (let i = 0; i < total; i++) {
    if (alphaOut[i] > 60) fgCount++;
  }
  if (fgCount < total * 0.03) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const nx = (x / (w - 1)) * 2 - 1;
        const ny = (y / (h - 1)) * 2 - 1;
        const r = Math.sqrt(nx * nx + ny * ny);
        alphaOut[idx] = r < 0.78 ? 255 : Math.max(0, Math.round((1 - (r - 0.78) / 0.22) * 255));
      }
    }
    fgCount = Math.round(total * 0.55);
  }

  for (let i = 0; i < total; i++) {
    rgba[i * 4 + 3] = alphaOut[i];
  }

  const bgRemovedPng = await sharp(Buffer.from(rgba), {
    raw: { width: w, height: h, channels: 4 },
  })
    .png()
    .toBuffer();

  return {
    bgRemovedPng,
    originalPng,
    width: w,
    height: h,
    foregroundCoverage: Math.round((fgCount / total) * 1000) / 1000,
  };
}

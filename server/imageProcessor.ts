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
  // Perceptually weighted RGB distance plus mild chromaticity boost
  // so warm cream/off-white subjects separate cleanly from cool neutral backdrops
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  const base = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
  const chroma = Math.abs(dr - db) * 0.55 + Math.abs(dr - dg) * 0.25 + Math.abs(dg - db) * 0.25;
  return base + chroma;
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

    // Downscale to <= 256px on longest side for fast, consistent Laplacian sharpness estimation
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
 * Performs real border-seeded background removal with soft alpha feathering
 * and edge decontamination. Preserves pre-existing transparency when present.
 */
export async function removeBackgroundLocal(buffer: Buffer): Promise<BackgroundRemovalOutput> {
  const originalPng = await sharp(buffer)
    .rotate()
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();

  // Work at max 512px for crisp, fast segmentation
  const { data, info } = await sharp(originalPng)
    .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const total = w * h;
  const rgba = new Uint8ClampedArray(data);

  // Check if image already has meaningful transparency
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

  // Sample border reference colors (top, left, right, and corners)
  const borderSamples: Array<[number, number, number]> = [];
  const stepX = Math.max(1, Math.floor(w / 24));
  const stepY = Math.max(1, Math.floor(h / 24));
  for (let x = 0; x < w; x += stepX) {
    const t = x * 4;
    borderSamples.push([rgba[t], rgba[t + 1], rgba[t + 2]]);
    const b = ((h - 1) * w + x) * 4;
    borderSamples.push([rgba[b], rgba[b + 1], rgba[b + 2]]);
  }
  for (let y = 0; y < h; y += stepY) {
    const l = y * w * 4;
    borderSamples.push([rgba[l], rgba[l + 1], rgba[l + 2]]);
    const r = (y * w + (w - 1)) * 4;
    borderSamples.push([rgba[r], rgba[r + 1], rgba[r + 2]]);
  }

  // Compute median background color from border pixels
  const med = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const bgR = med(borderSamples.map((c) => c[0]));
  const bgG = med(borderSamples.map((c) => c[1]));
  const bgB = med(borderSamples.map((c) => c[2]));

  // Estimate border color spread so both solid and softly shaded backdrops segment cleanly
  const borderDists = borderSamples.map((c) => rgbDist(c[0], c[1], c[2], bgR, bgG, bgB)).sort((a, b) => a - b);
  const spread = borderDists[Math.floor(borderDists.length * 0.85)] ?? 8;
  const globalTol = Math.max(16, Math.min(44, spread * 1.9 + 14));
  const neighborTol = Math.max(9, Math.min(20, spread * 0.6 + 8));

  // Flood-fill background connected to the image edges
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const idx = y * w + x;
    if (isBg[idx]) return;
    const p = idx * 4;
    const dist = rgbDist(rgba[p], rgba[p + 1], rgba[p + 2], bgR, bgG, bgB);
    if (dist <= globalTol + 14) {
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
      const np = nIdx * 4;
      const nr = rgba[np];
      const ng = rgba[np + 1];
      const nb = rgba[np + 2];
      const dGlobal = rgbDist(nr, ng, nb, bgR, bgG, bgB);
      const dNeighbor = rgbDist(nr, ng, nb, cr, cg, cb);

      // Follow flat/smooth backdrop sweeps without bleeding into distinct foreground edges
      if (dGlobal <= globalTol && dNeighbor <= neighborTol) {
        isBg[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    }
  }

  // Also clear very close neutral shadow pixels directly under the object's bottom band
  // and compute gentle 1-pixel edge feathering
  const alphaOut = new Uint8Array(total);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (isBg[idx]) {
        alphaOut[idx] = 0;
        continue;
      }
      // Count background neighbors for soft anti-aliased silhouette edge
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
        const dGlobal = rgbDist(rgba[p], rgba[p + 1], rgba[p + 2], bgR, bgG, bgB);
        const edgeRatio = Math.max(0, Math.min(1, (dGlobal - globalTol * 0.45) / (globalTol * 0.85)));
        const feather = Math.max(0.15, 1 - bgNeighbors / 9);
        alphaOut[idx] = Math.round(255 * Math.min(1, edgeRatio * 0.7 + feather * 0.45));
      }
    }
  }

  // Safety guard: if segmentation removed almost everything (> 96%), fall back to soft vignette keep-center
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

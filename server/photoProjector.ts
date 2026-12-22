import sharp from 'sharp';

export interface PhotoCameraEstimate {
  yawDeg: number;
  pitchDeg: number;
}

export interface ProjectablePartInput {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
  /** Skip projection on glowing bulbs/emissive parts or very translucent glass */
  skipProjection: boolean;
}

export interface ProjectedPartSplit {
  /** Triangles facing the locked photo camera and unoccluded in Z-buffer */
  projectedIndices: Uint32Array;
  /** Screen-space orthographic UVs [0..1] into the shared trimmed photo PNG */
  projectedUvs: Float32Array;
  /** Remaining triangles (sides, back, top, occluded interiors) rendered with procedural PBR */
  fallbackIndices: Uint32Array;
}

export interface PhotoProjectionResult {
  albedoPng: Buffer;
  normalPng: Buffer;
  lockedYawDeg: number;
  lockedPitchDeg: number;
  silhouetteIoU: number;
  splits: ProjectedPartSplit[];
  projectedTriangleRatio: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function computeCameraBasis(yawDeg: number, pitchDeg: number): {
  dir: Vec3;
  right: Vec3;
  up: Vec3;
} {
  const yaw = degToRad(yawDeg);
  const pitch = degToRad(pitchDeg);
  const cp = Math.cos(pitch);
  const dir: Vec3 = {
    x: Math.sin(yaw) * cp,
    y: Math.sin(pitch),
    z: Math.cos(yaw) * cp,
  };
  // right = normalize(cross(worldUp, dir))
  const rx = 1 * dir.z - 0 * dir.y;
  const ry = 0;
  const rz = 0 * dir.y - 1 * dir.x;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  const right: Vec3 = { x: rx / rLen, y: ry / rLen, z: rz / rLen };
  // up = cross(dir, right)
  const up: Vec3 = {
    x: dir.y * right.z - dir.z * right.y,
    y: dir.z * right.x - dir.x * right.z,
    z: dir.x * right.y - dir.y * right.x,
  };
  return { dir, right, up };
}

/**
 * Dilates foreground RGB into transparent edge pixels so bilinear UV sampling
 * never pulls dark/white halos along the cutout silhouette border.
 */
function bleedRgb(rgba: Uint8ClampedArray, w: number, h: number): Buffer {
  const out = new Uint8ClampedArray(rgba);
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (out[i * 4 + 3] >= 180) solid[i] = 1;
  }
  const next = new Uint8Array(solid);
  for (let pass = 0; pass < 14; pass++) {
    let changed = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (solid[idx]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = ny * w + nx;
            if (solid[ni]) {
              const p = ni * 4;
              sr += out[p];
              sg += out[p + 1];
              sb += out[p + 2];
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          const p = idx * 4;
          out[p] = Math.round(sr / cnt);
          out[p + 1] = Math.round(sg / cnt);
          out[p + 2] = Math.round(sb / cnt);
          out[p + 3] = 255;
          next[idx] = 1;
          changed = true;
        }
      }
    }
    solid.set(next);
    if (!changed) break;
  }
  for (let i = 0; i < w * h; i++) {
    out[i * 4 + 3] = 255;
  }
  return Buffer.from(out);
}

/**
 * Generates a subtle Sobel tangent-space normal map from the trimmed sharp photo
 * so projected logos, engravings, screws, stitches, and leather grain react cleanly to 3D lights.
 */
async function buildSubtlePhotoNormalPng(
  bledRgba: Buffer,
  origAlpha: Uint8ClampedArray,
  w: number,
  h: number,
): Promise<Buffer> {
  const total = w * h;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    lum[i] = (0.299 * bledRgba[p] + 0.587 * bledRgba[p + 1] + 0.114 * bledRgba[p + 2]) / 255;
  }
  const rgb = Buffer.alloc(total * 3);
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      const idx = y * w + x;
      const fade = clamp((origAlpha[idx * 4 + 3] / 255 - 0.35) / 0.5, 0, 1);

      const tl = lum[ym * w + xm];
      const tc = lum[ym * w + x];
      const tr = lum[ym * w + xp];
      const ml = lum[y * w + xm];
      const mr = lum[y * w + xp];
      const bl = lum[yp * w + xm];
      const bc = lum[yp * w + x];
      const br = lum[yp * w + xp];

      const gx = (-tl + tr - 2 * ml + 2 * mr - bl + br) * 1.45 * fade;
      const gy = (-tl - 2 * tc - tr + bl + 2 * bc + br) * 1.45 * fade;
      const nx = -gx;
      const ny = gy;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);

      const o = idx * 3;
      rgb[o] = Math.round(clamp((nx * inv * 0.5 + 0.5) * 255, 0, 255));
      rgb[o + 1] = Math.round(clamp((ny * inv * 0.5 + 0.5) * 255, 0, 255));
      rgb[o + 2] = Math.round(clamp((nz * inv * 0.5 + 0.5) * 255, 0, 255));
    }
  }
  return sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .png({ compressionLevel: 8 })
    .toBuffer();
}

function projectBounds(
  parts: ProjectablePartInput[],
  right: Vec3,
  up: Vec3,
): { uMin: number; uMax: number; vMin: number; vMax: number } {
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const part of parts) {
    const pos = part.positions;
    for (let i = 0; i < pos.length; i += 3) {
      const px = pos[i];
      const py = pos[i + 1];
      const pz = pos[i + 2];
      const u = px * right.x + py * right.y + pz * right.z;
      const v = px * up.x + py * up.y + pz * up.z;
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
  }
  return { uMin, uMax, vMin, vMax };
}

function rasterizeSilhouetteIoU(
  parts: ProjectablePartInput[],
  right: Vec3,
  up: Vec3,
  photoMask: Uint8Array,
  gridW: number,
  gridH: number,
): number {
  const { uMin, uMax, vMin, vMax } = projectBounds(parts, right, up);
  const uSpan = Math.max(1e-4, uMax - uMin);
  const vSpan = Math.max(1e-4, vMax - vMin);
  const rendered = new Uint8Array(gridW * gridH);

  for (const part of parts) {
    const pos = part.positions;
    const idx = part.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3;
      const b = idx[t + 1] * 3;
      const c = idx[t + 2] * 3;

      const ax = ((pos[a] * right.x + pos[a + 1] * right.y + pos[a + 2] * right.z - uMin) / uSpan) * (gridW - 1);
      const ay = (1 - (pos[a] * up.x + pos[a + 1] * up.y + pos[a + 2] * up.z - vMin) / vSpan) * (gridH - 1);
      const bx = ((pos[b] * right.x + pos[b + 1] * right.y + pos[b + 2] * right.z - uMin) / uSpan) * (gridW - 1);
      const by = (1 - (pos[b] * up.x + pos[b + 1] * up.y + pos[b + 2] * up.z - vMin) / vSpan) * (gridH - 1);
      const cx = ((pos[c] * right.x + pos[c + 1] * right.y + pos[c + 2] * right.z - uMin) / uSpan) * (gridW - 1);
      const cy = (1 - (pos[c] * up.x + pos[c + 1] * up.y + pos[c + 2] * up.z - vMin) / vSpan) * (gridH - 1);

      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
      const maxX = Math.min(gridW - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
      const maxY = Math.min(gridH - 1, Math.ceil(Math.max(ay, by, cy)));

      const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(denom) < 1e-4) {
        rendered[clamp(Math.round(ay), 0, gridH - 1) * gridW + clamp(Math.round(ax), 0, gridW - 1)] = 1;
        continue;
      }
      const invD = 1 / denom;
      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const w1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) * invD;
          const w2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) * invD;
          const w3 = 1 - w1 - w2;
          if (w1 >= -0.02 && w2 >= -0.02 && w3 >= -0.02) {
            rendered[py * gridW + px] = 1;
          }
        }
      }
    }
  }

  let inter = 0;
  let union = 0;
  for (let i = 0; i < gridW * gridH; i++) {
    const r = rendered[i];
    const p = photoMask[i];
    if (r && p) inter++;
    if (r || p) union++;
  }
  return union > 0 ? inter / union : 0;
}

/**
 * Projects the crisp background-removed photograph onto ONLY the camera-facing,
 * unoccluded (Z-buffered) triangles of the true 3D multi-part CAD geometry.
 * Hidden sides, top, rear, and occluded cavities stay cleanly on high-res
 * procedural PBR materials — giving photorealistic front accuracy + zero smearing
 * or backwards mirrored text on the back!
 */
export async function computePhotoProjectionOntoParts(
  bgRemovedPng: Buffer,
  parts: ProjectablePartInput[],
  cameraEstimate: PhotoCameraEstimate = { yawDeg: 0, pitchDeg: 6 },
): Promise<PhotoProjectionResult | null> {
  if (parts.length === 0) return null;

  // 1) Tight-crop the cutout PNG to its opaque foreground bounding box
  const full = await sharp(bgRemovedPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const fw = full.info.width;
  const fh = full.info.height;
  let minX = fw;
  let maxX = -1;
  let minY = fh;
  let maxY = -1;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      if (full.data[(y * fw + x) * 4 + 3] >= 100) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) return null;

  const cropLeft = Math.max(0, minX);
  const cropTop = Math.max(0, minY);
  const cropW = Math.min(fw - cropLeft, maxX - minX + 1);
  const cropH = Math.min(fh - cropTop, maxY - minY + 1);
  if (cropW < 40 || cropH < 40) return null;

  const { data: texRaw, info: texInfo } = await sharp(bgRemovedPng)
    .ensureAlpha()
    .extract({ left: cropLeft, top: cropTop, width: cropW, height: cropH })
    .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true })
    .sharpen({ sigma: 0.78, m1: 0.7, m2: 1.15 })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const tw = texInfo.width;
  const th = texInfo.height;
  const origAlpha = new Uint8ClampedArray(texRaw);
  const bledBuf = bleedRgb(origAlpha, tw, th);

  // 2) Build compact 64x64 silhouette mask for viewpoint IoU lock
  const gw = 64;
  const gh = Math.max(24, Math.min(64, Math.round((th / tw) * 64)));
  const maskRaw = await sharp(origAlpha, { raw: { width: tw, height: th, channels: 4 } })
    .resize({ width: gw, height: gh, fit: 'fill' })
    .raw()
    .toBuffer();
  const photoMask = new Uint8Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    if (maskRaw[i * 4 + 3] >= 128) photoMask[i] = 1;
  }

  // 3) Sweep global frontal angles + neighborhood around Gemini's photoCamera estimate to lock exact viewpoint
  const baseYaw = clamp(cameraEstimate.yawDeg, -45, 45);
  const basePitch = clamp(cameraEstimate.pitchDeg, -22, 34);
  const candMap = new Map<string, { yaw: number; pitch: number }>();
  const pushCand = (yaw: number, pitch: number) => {
    const y = Math.round(clamp(yaw, -44, 44));
    const p = Math.round(clamp(pitch, -16, 32));
    candMap.set(`${y},${p}`, { yaw: y, pitch: p });
  };
  for (const y of [-24, -12, 0, 12, 24]) {
    for (const p of [0, 8, 16]) {
      pushCand(y, p);
    }
  }
  for (const dy of [-12, -6, 0, 6, 12]) {
    for (const dp of [-6, 0, 6]) {
      pushCand(baseYaw + dy, basePitch + dp);
    }
  }

  let bestYaw = baseYaw;
  let bestPitch = basePitch;
  let bestIoU = -1;
  for (const cand of candMap.values()) {
    const basis = computeCameraBasis(cand.yaw, cand.pitch);
    const iou = rasterizeSilhouetteIoU(parts, basis.right, basis.up, photoMask, gw, gh);
    if (iou > bestIoU) {
      bestIoU = iou;
      bestYaw = cand.yaw;
      bestPitch = cand.pitch;
    }
  }

  // Refine 1° fine pass around the coarse winner for tightest photo-to-CAD lock
  const coarseYaw = bestYaw;
  const coarsePitch = bestPitch;
  for (const dy of [-3, 0, 3]) {
    for (const dp of [-3, 0, 3]) {
      if (dy === 0 && dp === 0) continue;
      const candYaw = clamp(coarseYaw + dy, -44, 44);
      const candPitch = clamp(coarsePitch + dp, -16, 32);
      const basis = computeCameraBasis(candYaw, candPitch);
      const iou = rasterizeSilhouetteIoU(parts, basis.right, basis.up, photoMask, gw, gh);
      if (iou > bestIoU) {
        bestIoU = iou;
        bestYaw = candYaw;
        bestPitch = candPitch;
      }
    }
  }

  // Safety guard: never smear misaligned photo pixels onto poorly matching silhouettes
  if (bestIoU < 0.64) {
    return null;
  }

  const { dir, right, up } = computeCameraBasis(bestYaw, bestPitch);
  const { uMin, uMax, vMin, vMax } = projectBounds(parts, right, up);
  const uSpan = Math.max(1e-4, uMax - uMin);
  const vSpan = Math.max(1e-4, vMax - vMin);

  // 4) Build 256x256 CPU Z-buffer so occluded cavities / body faces behind lens barrels are strictly skipped
  const ZN = 256;
  const zBuf = new Float32Array(ZN * ZN).fill(-Infinity);
  for (const part of parts) {
    const pos = part.positions;
    const idx = part.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3;
      const b = idx[t + 1] * 3;
      const c = idx[t + 2] * 3;

      const ax = ((pos[a] * right.x + pos[a + 1] * right.y + pos[a + 2] * right.z - uMin) / uSpan) * (ZN - 1);
      const ay = (1 - (pos[a] * up.x + pos[a + 1] * up.y + pos[a + 2] * up.z - vMin) / vSpan) * (ZN - 1);
      const az = pos[a] * dir.x + pos[a + 1] * dir.y + pos[a + 2] * dir.z;

      const bx = ((pos[b] * right.x + pos[b + 1] * right.y + pos[b + 2] * right.z - uMin) / uSpan) * (ZN - 1);
      const by = (1 - (pos[b] * up.x + pos[b + 1] * up.y + pos[b + 2] * up.z - vMin) / vSpan) * (ZN - 1);
      const bz = pos[b] * dir.x + pos[b + 1] * dir.y + pos[b + 2] * dir.z;

      const cx = ((pos[c] * right.x + pos[c + 1] * right.y + pos[c + 2] * right.z - uMin) / uSpan) * (ZN - 1);
      const cy = (1 - (pos[c] * up.x + pos[c + 1] * up.y + pos[c + 2] * up.z - vMin) / vSpan) * (ZN - 1);
      const cz = pos[c] * dir.x + pos[c + 1] * dir.y + pos[c + 2] * dir.z;

      const minPx = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
      const maxPx = Math.min(ZN - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minPy = Math.max(0, Math.floor(Math.min(ay, by, cy)));
      const maxPy = Math.min(ZN - 1, Math.ceil(Math.max(ay, by, cy)));

      const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(denom) < 1e-4) continue;
      const invD = 1 / denom;

      for (let py = minPy; py <= maxPy; py++) {
        for (let px = minPx; px <= maxPx; px++) {
          const w1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) * invD;
          const w2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) * invD;
          const w3 = 1 - w1 - w2;
          if (w1 >= -0.01 && w2 >= -0.01 && w3 >= -0.01) {
            const z = w1 * az + w2 * bz + w3 * cz;
            const zi = py * ZN + px;
            if (z > zBuf[zi]) zBuf[zi] = z;
          }
        }
      }
    }
  }

  // 5) Classify triangles per part into unoccluded photo-projected vs pure procedural PBR
  const depthTol = 0.055;
  const sampleAlpha = (u: number, v: number): number => {
    const px = clamp(Math.round(u * (tw - 1)), 0, tw - 1);
    const py = clamp(Math.round(v * (th - 1)), 0, th - 1);
    return origAlpha[(py * tw + px) * 4 + 3];
  };
  const isVisibleAt = (u: number, v: number, z: number): boolean => {
    const px = clamp(Math.round(u * (ZN - 1)), 0, ZN - 1);
    const py = clamp(Math.round(v * (ZN - 1)), 0, ZN - 1);
    return z >= zBuf[py * ZN + px] - depthTol;
  };

  let totalTris = 0;
  let totalProjected = 0;
  const splits: ProjectedPartSplit[] = [];

  for (const part of parts) {
    const pos = part.positions;
    const nrm = part.normals;
    const idx = part.indices;
    const vCount = pos.length / 3;
    const projectedUvs = new Float32Array(vCount * 2);

    const vU = new Float32Array(vCount);
    const vV = new Float32Array(vCount);
    const vZ = new Float32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const px = pos[i * 3];
      const py = pos[i * 3 + 1];
      const pz = pos[i * 3 + 2];
      const u = clamp((px * right.x + py * right.y + pz * right.z - uMin) / uSpan, 0.002, 0.998);
      const vTop = clamp(1 - (px * up.x + py * up.y + pz * up.z - vMin) / vSpan, 0.002, 0.998);
      vU[i] = u;
      vV[i] = vTop;
      vZ[i] = px * dir.x + py * dir.y + pz * dir.z;
      projectedUvs[i * 2] = u;
      projectedUvs[i * 2 + 1] = vTop;
    }

    const projArr: number[] = [];
    const fallArr: number[] = [];
    for (let t = 0; t < idx.length; t += 3) {
      totalTris++;
      const ia = idx[t];
      const ib = idx[t + 1];
      const ic = idx[t + 2];
      if (part.skipProjection) {
        fallArr.push(ia, ib, ic);
        continue;
      }

      const fnx = (nrm[ia * 3] + nrm[ib * 3] + nrm[ic * 3]) / 3;
      const fny = (nrm[ia * 3 + 1] + nrm[ib * 3 + 1] + nrm[ic * 3 + 1]) / 3;
      const fnz = (nrm[ia * 3 + 2] + nrm[ib * 3 + 2] + nrm[ic * 3 + 2]) / 3;
      const nDot = fnx * dir.x + fny * dir.y + fnz * dir.z;
      if (nDot < 0.34) {
        fallArr.push(ia, ib, ic);
        continue;
      }

      const cu = (vU[ia] + vU[ib] + vU[ic]) / 3;
      const cv = (vV[ia] + vV[ib] + vV[ic]) / 3;
      const cz = (vZ[ia] + vZ[ib] + vZ[ic]) / 3;
      if (
        !isVisibleAt(cu, cv, cz) ||
        !isVisibleAt(vU[ia], vV[ia], vZ[ia]) ||
        !isVisibleAt(vU[ib], vV[ib], vZ[ib]) ||
        !isVisibleAt(vU[ic], vV[ic], vZ[ic])
      ) {
        fallArr.push(ia, ib, ic);
        continue;
      }

      // Require solid foreground coverage on centroid so silhouette edge fringes stay pure PBR
      if (sampleAlpha(cu, cv) < 175) {
        fallArr.push(ia, ib, ic);
        continue;
      }

      projArr.push(ia, ib, ic);
      totalProjected++;
    }

    splits.push({
      projectedIndices: new Uint32Array(projArr),
      projectedUvs,
      fallbackIndices: new Uint32Array(fallArr),
    });
  }

  const ratio = totalTris > 0 ? totalProjected / totalTris : 0;
  if (totalProjected < 12 || ratio < 0.05) {
    return null;
  }

  const [albedoPng, normalPng] = await Promise.all([
    sharp(bledBuf, { raw: { width: tw, height: th, channels: 4 } })
      .png({ compressionLevel: 8 })
      .toBuffer(),
    buildSubtlePhotoNormalPng(bledBuf, origAlpha, tw, th),
  ]);

  return {
    albedoPng,
    normalPng,
    lockedYawDeg: bestYaw,
    lockedPitchDeg: bestPitch,
    silhouetteIoU: Math.round(bestIoU * 1000) / 1000,
    splits,
    projectedTriangleRatio: Math.round(ratio * 1000) / 1000,
  };
}

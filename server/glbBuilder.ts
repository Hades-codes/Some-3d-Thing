import sharp from 'sharp';
import type { ModelStats } from '../src/shared/types.ts';
import type { IndexedMesh } from './meshProcessor.ts';

export interface BuiltGlbResult {
  glbBuffer: Buffer;
  stats: ModelStats;
}

export interface RawMeshBuildOptions {
  gridSize?: number;
  depthScale?: number;
  reliefStrength?: number;
  backFullness?: number;
  smoothingPasses?: number;
  textureSize?: number;
}

export interface RawMeshBuildResult {
  mesh: IndexedMesh;
  albedoPng: Buffer;
  bounds: { width: number; height: number; depth: number };
}

function padBufferTo4(buf: Buffer, padByte: number): Buffer {
  const rem = buf.byteLength % 4;
  if (rem === 0) return buf;
  const pad = Buffer.alloc(4 - rem, padByte);
  return Buffer.concat([buf, pad]);
}

function bleedForegroundColor(rgba: Uint8ClampedArray, w: number, h: number): Buffer {
  const out = new Uint8ClampedArray(rgba);
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (out[i * 4 + 3] >= 80) solid[i] = 1;
  }

  const nextSolid = new Uint8Array(solid);
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (solid[idx]) continue;
        let sr = 0, sg = 0, sb = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const nIdx = ny * w + nx;
            if (solid[nIdx]) {
              const p = nIdx * 4;
              sr += out[p]; sg += out[p + 1]; sb += out[p + 2];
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
          nextSolid[idx] = 1;
          changed = true;
        }
      }
    }
    solid.set(nextSolid);
    if (!changed) break;
  }

  for (let i = 0; i < w * h; i++) {
    out[i * 4 + 3] = 255;
  }
  return Buffer.from(out);
}

export async function buildRawMeshFromCutout(
  bgRemovedPng: Buffer,
  options: RawMeshBuildOptions = {},
): Promise<RawMeshBuildResult> {
  const textureSize = options.textureSize ?? 512;
  const gridSize = options.gridSize ?? 84;
  const depthScale = options.depthScale ?? 0.26;
  const reliefStrength = options.reliefStrength ?? 0.24;
  const backFullness = options.backFullness ?? 0.88;
  const smoothingPasses = options.smoothingPasses ?? 2;

  const { data: texRaw, info: texInfo } = await sharp(bgRemovedPng)
    .ensureAlpha()
    .resize({
      width: textureSize,
      height: textureSize,
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const bledTex = bleedForegroundColor(
    new Uint8ClampedArray(texRaw),
    texInfo.width,
    texInfo.height,
  );
  const albedoPng = await sharp(bledTex, {
    raw: { width: texInfo.width, height: texInfo.height, channels: 4 },
  })
    .png({ compressionLevel: 8 })
    .toBuffer();

  const { data: sampleRaw } = await sharp(bgRemovedPng)
    .ensureAlpha()
    .resize({
      width: gridSize,
      height: gridSize,
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const N = gridSize;
  const totalCells = N * N;
  const mask = new Uint8Array(totalCells);
  const lum = new Float32Array(totalCells);

  let minX = N, maxX = 0, minY = N, maxY = 0;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const idx = y * N + x;
      const p = idx * 4;
      if (sampleRaw[p + 3] >= 48) {
        mask[idx] = 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      lum[idx] =
        (0.299 * sampleRaw[p] + 0.587 * sampleRaw[p + 1] + 0.114 * sampleRaw[p + 2]) / 255;
    }
  }

  if (minX > maxX || minY > maxY) {
    mask.fill(1);
    minX = 4; maxX = N - 5; minY = 4; maxY = N - 5;
  }

  const dist = new Float32Array(totalCells);
  const INF = 1e6;
  for (let i = 0; i < totalCells; i++) dist[i] = mask[i] ? INF : 0;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const idx = y * N + x;
      if (!mask[idx]) continue;
      let d = dist[idx];
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) d = Math.min(d, dist[idx - N] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[idx - N - 1] + 1.414);
      if (x < N - 1 && y > 0) d = Math.min(d, dist[idx - N + 1] + 1.414);
      dist[idx] = d;
    }
  }
  for (let y = N - 1; y >= 0; y--) {
    for (let x = N - 1; x >= 0; x--) {
      const idx = y * N + x;
      if (!mask[idx]) continue;
      let d = dist[idx];
      if (x < N - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < N - 1) d = Math.min(d, dist[idx + N] + 1);
      if (x < N - 1 && y < N - 1) d = Math.min(d, dist[idx + N + 1] + 1.414);
      if (x > 0 && y < N - 1) d = Math.min(d, dist[idx + N - 1] + 1.414);
      dist[idx] = d;
    }
  }

  let maxDist = 1;
  for (let i = 0; i < totalCells; i++) {
    if (dist[i] > maxDist) maxDist = dist[i];
  }

  const rawDepth = new Float32Array(totalCells);
  for (let i = 0; i < totalCells; i++) {
    if (!mask[i]) {
      rawDepth[i] = 0;
      continue;
    }
    const nd = Math.min(1, dist[i] / maxDist);
    const pillow = Math.pow(Math.sin(Math.PI * 0.5 * nd), 0.72);
    const relief = 1 - reliefStrength * 0.65 + reliefStrength * lum[i];
    rawDepth[i] = (0.045 + depthScale * pillow) * relief;
  }

  const depth = new Float32Array(rawDepth);
  const tmp = new Float32Array(totalCells);
  for (let pass = 0; pass < smoothingPasses; pass++) {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const idx = y * N + x;
        if (!mask[idx]) {
          tmp[idx] = 0;
          continue;
        }
        let sum = depth[idx] * 2;
        let wSum = 2;
        for (const n of [
          x > 0 ? idx - 1 : -1,
          x < N - 1 ? idx + 1 : -1,
          y > 0 ? idx - N : -1,
          y < N - 1 ? idx + N : -1,
        ]) {
          if (n >= 0 && mask[n]) {
            sum += depth[n];
            wSum += 1;
          }
        }
        tmp[idx] = sum / wSum;
      }
    }
    depth.set(tmp);
  }

  const objSpanX = Math.max(1, maxX - minX);
  const objSpanY = Math.max(1, maxY - minY);
  const scaleFactor = 1.65 / Math.max(objSpanX, objSpanY);
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const getVertexZ = (gx: number, gy: number, sign: number): number => {
    let sum = 0, cnt = 0;
    for (const dy of [-1, 0]) {
      const cy = gy + dy;
      if (cy < 0 || cy >= N) continue;
      for (const dx of [-1, 0]) {
        const cx = gx + dx;
        if (cx < 0 || cx >= N) continue;
        const ci = cy * N + cx;
        if (mask[ci]) {
          sum += depth[ci];
          cnt++;
        }
      }
    }
    const z = cnt > 0 ? sum / cnt : 0.025;
    return sign > 0 ? z : -z * backFullness;
  };

  const V = N + 1;
  const frontVertMap = new Int32Array(V * V).fill(-1);
  const backVertMap = new Int32Array(V * V).fill(-1);

  const ensureVertex = (gx: number, gy: number, isFront: boolean): number => {
    const k = gy * V + gx;
    const map = isFront ? frontVertMap : backVertMap;
    if (map[k] !== -1) return map[k];
    const px = (gx - centerX) * scaleFactor;
    const py = (centerY - gy) * scaleFactor;
    const pz = getVertexZ(gx, gy, isFront ? 1 : -1);
    const newIdx = positions.length / 3;
    positions.push(px, py, pz);
    uvs.push(Math.max(0, Math.min(1, gx / N)), Math.max(0, Math.min(1, gy / N)));
    map[k] = newIdx;
    return newIdx;
  };

  const isCellSolid = (x: number, y: number): boolean =>
    x >= 0 && x < N && y >= 0 && y < N && mask[y * N + x] === 1;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (!isCellSolid(x, y)) continue;
      const f00 = ensureVertex(x, y, true);
      const f10 = ensureVertex(x + 1, y, true);
      const f01 = ensureVertex(x, y + 1, true);
      const f11 = ensureVertex(x + 1, y + 1, true);
      indices.push(f00, f01, f11, f00, f11, f10);

      const b00 = ensureVertex(x, y, false);
      const b10 = ensureVertex(x + 1, y, false);
      const b01 = ensureVertex(x, y + 1, false);
      const b11 = ensureVertex(x + 1, y + 1, false);
      indices.push(b00, b11, b01, b00, b10, b11);

      if (!isCellSolid(x, y - 1)) indices.push(f00, f10, b10, f00, b10, b00);
      if (!isCellSolid(x, y + 1)) indices.push(f11, f01, b01, f11, b01, b11);
      if (!isCellSolid(x - 1, y)) indices.push(f01, f00, b00, f01, b00, b01);
      if (!isCellSolid(x + 1, y)) indices.push(f10, f11, b11, f10, b11, b10);
    }
  }

  const vertexCount = positions.length / 3;
  let minPy = Infinity, maxPy = -Infinity;
  let minPx = Infinity, maxPx = -Infinity;
  let minPz = Infinity, maxPz = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    if (px < minPx) minPx = px; if (px > maxPx) maxPx = px;
    if (py < minPy) minPy = py; if (py > maxPy) maxPy = py;
    if (pz < minPz) minPz = pz; if (pz > maxPz) maxPz = pz;
  }
  const yOffset = -minPy;
  for (let i = 0; i < vertexCount; i++) positions[i * 3 + 1] += yOffset;
  minPy = 0;
  maxPy += yOffset;

  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
    normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
    normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
  }
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]) || 1;
    normals[o] /= len; normals[o + 1] /= len; normals[o + 2] /= len;
  }

  return {
    mesh: {
      positions: new Float32Array(positions),
      normals,
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
    },
    albedoPng,
    bounds: {
      width: Math.round((maxPx - minPx) * 100) / 100,
      height: Math.round((maxPy - minPy) * 100) / 100,
      depth: Math.round((maxPz - minPz) * 100) / 100,
    },
  };
}

export async function buildGlbFromCutout(
  bgRemovedPng: Buffer,
  options: RawMeshBuildOptions = {},
): Promise<BuiltGlbResult> {
  const { mesh, albedoPng, bounds } = await buildRawMeshFromCutout(bgRemovedPng, options);
  const vertexCount = mesh.positions.length / 3;
  const triangleCount = mesh.indices.length / 3;

  let minPx = Infinity, maxPx = -Infinity;
  let minPy = Infinity, maxPy = -Infinity;
  let minPz = Infinity, maxPz = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const px = mesh.positions[i * 3];
    const py = mesh.positions[i * 3 + 1];
    const pz = mesh.positions[i * 3 + 2];
    if (px < minPx) minPx = px; if (px > maxPx) maxPx = px;
    if (py < minPy) minPy = py; if (py > maxPy) maxPy = py;
    if (pz < minPz) minPz = pz; if (pz > maxPz) maxPz = pz;
  }

  const posBuf = Buffer.from(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength);
  const normBuf = Buffer.from(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength);
  const uvBuf = Buffer.from(mesh.uvs.buffer, mesh.uvs.byteOffset, mesh.uvs.byteLength);
  const idxBuf = Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength);

  const posOffset = 0;
  const normOffset = posOffset + posBuf.byteLength;
  const uvOffset = normOffset + normBuf.byteLength;
  const idxOffset = uvOffset + uvBuf.byteLength;
  const imgOffset = idxOffset + idxBuf.byteLength;
  const binChunk = padBufferTo4(Buffer.concat([posBuf, normBuf, uvBuf, idxBuf, albedoPng]), 0x00);

  const gltf = {
    asset: { version: '2.0', generator: 'Forma3D Local Relief Builder' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'ReconstructedSubject' }],
    materials: [
      {
        name: 'SubjectMaterial',
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.08,
          roughnessFactor: 0.58,
        },
      },
    ],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 4, mimeType: 'image/png', name: 'subject_albedo' }],
    meshes: [
      {
        name: 'ReconstructedMesh',
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 },
        ],
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: vertexCount,
        type: 'VEC3',
        min: [minPx, minPy, minPz],
        max: [maxPx, maxPy, maxPz],
      },
      { bufferView: 1, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vertexCount, type: 'VEC2' },
      { bufferView: 3, componentType: 5125, count: mesh.indices.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: posOffset, byteLength: posBuf.byteLength, target: 34962 },
      { buffer: 0, byteOffset: normOffset, byteLength: normBuf.byteLength, target: 34962 },
      { buffer: 0, byteOffset: uvOffset, byteLength: uvBuf.byteLength, target: 34962 },
      { buffer: 0, byteOffset: idxOffset, byteLength: idxBuf.byteLength, target: 34963 },
      { buffer: 0, byteOffset: imgOffset, byteLength: albedoPng.byteLength },
    ],
    buffers: [{ byteLength: binChunk.byteLength }],
  };

  const jsonChunk = padBufferTo4(Buffer.from(JSON.stringify(gltf), 'utf8'), 0x20);
  const totalLength = 12 + 8 + jsonChunk.byteLength + 8 + binChunk.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);

  const glbBuffer = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);

  return {
    glbBuffer,
    stats: {
      vertices: vertexCount,
      triangles: triangleCount,
      byteSize: glbBuffer.byteLength,
      format: 'glb',
      width: bounds.width,
      height: bounds.height,
      depth: bounds.depth,
    },
  };
}

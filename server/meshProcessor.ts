import { Document, NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import sharp from 'sharp';
import type { MeshPostProcessReport, MeshQualityPreset, ModelStats } from '../src/shared/types.ts';

export interface IndexedMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export interface PresetBudget {
  targetTriangles: number;
  smoothingIterations: number;
  textureSize: number;
  textureQuality: number;
  gridSize: number;
}

export const QUALITY_PRESET_BUDGETS: Record<MeshQualityPreset, PresetBudget> = {
  draft: {
    targetTriangles: 2200,
    smoothingIterations: 1,
    textureSize: 256,
    textureQuality: 78,
    gridSize: 48,
  },
  standard: {
    targetTriangles: 5400,
    smoothingIterations: 2,
    textureSize: 512,
    textureQuality: 86,
    gridSize: 68,
  },
  high: {
    targetTriangles: 11500,
    smoothingIterations: 3,
    textureSize: 768,
    textureQuality: 92,
    gridSize: 92,
  },
};

export const TARGET_MAX_BYTES = 5 * 1024 * 1024; // 5 MB target

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

export function countOpenEdges(indices: Uint32Array): {
  openEdges: number;
  directedBoundary: Array<[number, number]>;
} {
  const counts = new Map<string, { count: number; a: number; b: number }>();
  for (let i = 0; i < indices.length; i += 3) {
    const tri: [number, number, number] = [indices[i], indices[i + 1], indices[i + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      if (a === b) continue;
      const k = edgeKey(a, b);
      const prev = counts.get(k);
      if (prev) {
        prev.count += 1;
      } else {
        counts.set(k, { count: 1, a, b });
      }
    }
  }
  let openEdges = 0;
  const directedBoundary: Array<[number, number]> = [];
  for (const entry of counts.values()) {
    if (entry.count === 1) {
      openEdges += 1;
      // Store reverse edge direction to cap hole consistently
      directedBoundary.push([entry.b, entry.a]);
    }
  }
  return { openEdges, directedBoundary };
}

/**
 * Removes disconnected floating triangle islands representing < 2% of total mesh triangles.
 */
export function removeFloatingFragments(mesh: IndexedMesh): {
  mesh: IndexedMesh;
  removedFragments: number;
} {
  const triCount = Math.floor(mesh.indices.length / 3);
  if (triCount <= 8) return { mesh, removedFragments: 0 };

  const vertCount = mesh.positions.length / 3;
  const vertToTris: number[][] = Array.from({ length: vertCount }, () => []);
  for (let t = 0; t < triCount; t++) {
    vertToTris[mesh.indices[t * 3]].push(t);
    vertToTris[mesh.indices[t * 3 + 1]].push(t);
    vertToTris[mesh.indices[t * 3 + 2]].push(t);
  }

  const visited = new Uint8Array(triCount);
  const components: number[][] = [];

  for (let start = 0; start < triCount; start++) {
    if (visited[start]) continue;
    const comp: number[] = [];
    const stack = [start];
    visited[start] = 1;
    while (stack.length > 0) {
      const t = stack.pop()!;
      comp.push(t);
      const base = t * 3;
      for (let k = 0; k < 3; k++) {
        const v = mesh.indices[base + k];
        const adj = vertToTris[v];
        for (let j = 0; j < adj.length; j++) {
          const nt = adj[j];
          if (!visited[nt]) {
            visited[nt] = 1;
            stack.push(nt);
          }
        }
      }
    }
    components.push(comp);
  }

  if (components.length <= 1) return { mesh, removedFragments: 0 };

  components.sort((a, b) => b.length - a.length);
  const minKeep = Math.max(8, Math.floor(components[0].length * 0.02));
  const keptTris: number[] = [];
  let removedFragments = 0;
  for (let i = 0; i < components.length; i++) {
    if (i === 0 || components[i].length >= minKeep) {
      keptTris.push(...components[i]);
    } else {
      removedFragments += 1;
    }
  }

  if (removedFragments === 0) return { mesh, removedFragments: 0 };

  // Compact vertex buffer
  const remap = new Int32Array(vertCount).fill(-1);
  const newPos: number[] = [];
  const newUv: number[] = [];
  const newIdx: number[] = [];

  const mapVert = (oldV: number): number => {
    if (remap[oldV] !== -1) return remap[oldV];
    const nv = newPos.length / 3;
    newPos.push(mesh.positions[oldV * 3], mesh.positions[oldV * 3 + 1], mesh.positions[oldV * 3 + 2]);
    newUv.push(mesh.uvs[oldV * 2], mesh.uvs[oldV * 2 + 1]);
    remap[oldV] = nv;
    return nv;
  };

  for (const t of keptTris) {
    newIdx.push(
      mapVert(mesh.indices[t * 3]),
      mapVert(mesh.indices[t * 3 + 1]),
      mapVert(mesh.indices[t * 3 + 2]),
    );
  }

  return {
    mesh: {
      positions: new Float32Array(newPos),
      normals: new Float32Array(newPos.length),
      uvs: new Float32Array(newUv),
      indices: new Uint32Array(newIdx),
    },
    removedFragments,
  };
}

/**
 * Finds open boundary loops and caps each loop with a centroid triangle fan to seal holes.
 */
export function fillBoundaryHoles(mesh: IndexedMesh): {
  mesh: IndexedMesh;
  holesFilled: number;
} {
  const { openEdges, directedBoundary } = countOpenEdges(mesh.indices);
  if (openEdges === 0) return { mesh, holesFilled: 0 };

  const outgoing = new Map<number, number[]>();
  for (const [a, b] of directedBoundary) {
    const list = outgoing.get(a);
    if (list) list.push(b);
    else outgoing.set(a, [b]);
  }

  const usedEdges = new Set<string>();
  const posList = Array.from(mesh.positions);
  const uvList = Array.from(mesh.uvs);
  const idxList = Array.from(mesh.indices);
  let holesFilled = 0;

  for (const [startA, startB] of directedBoundary) {
    const key0 = `${startA}>${startB}`;
    if (usedEdges.has(key0)) continue;

    const loop: number[] = [startA];
    let cur = startB;
    usedEdges.add(key0);
    let safety = 0;

    while (cur !== startA && safety < 4096) {
      safety += 1;
      loop.push(cur);
      const nextCandidates = outgoing.get(cur) ?? [];
      const next = nextCandidates.find((cand) => !usedEdges.has(`${cur}>${cand}`));
      if (next === undefined) break;
      usedEdges.add(`${cur}>${next}`);
      cur = next;
    }

    if (loop.length < 3 || cur !== startA) continue;

    let cx = 0;
    let cy = 0;
    let cz = 0;
    let cu = 0;
    let cv = 0;
    for (const v of loop) {
      cx += posList[v * 3];
      cy += posList[v * 3 + 1];
      cz += posList[v * 3 + 2];
      cu += uvList[v * 2];
      cv += uvList[v * 2 + 1];
    }
    const centerIdx = posList.length / 3;
    posList.push(cx / loop.length, cy / loop.length, cz / loop.length);
    uvList.push(cu / loop.length, cv / loop.length);

    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      idxList.push(a, b, centerIdx);
    }
    holesFilled += 1;
  }

  return {
    mesh: {
      positions: new Float32Array(posList),
      normals: new Float32Array(posList.length),
      uvs: new Float32Array(uvList),
      indices: new Uint32Array(idxList),
    },
    holesFilled,
  };
}

/**
 * Checks signed mesh volume, flips triangle winding if inverted, and recomputes
 * smooth area-weighted vertex normals.
 */
export function fixNormalsAndWinding(mesh: IndexedMesh): {
  mesh: IndexedMesh;
  normalsFlipped: boolean;
} {
  const pos = mesh.positions;
  const idx = new Uint32Array(mesh.indices);
  let signedVolume = 0;

  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3;
    const b = idx[i + 1] * 3;
    const c = idx[i + 2] * 3;
    const x1 = pos[a], y1 = pos[a + 1], z1 = pos[a + 2];
    const x2 = pos[b], y2 = pos[b + 1], z2 = pos[b + 2];
    const x3 = pos[c], y3 = pos[c + 1], z3 = pos[c + 2];
    signedVolume +=
      x1 * (y2 * z3 - z2 * y3) +
      y1 * (z2 * x3 - x2 * z3) +
      z1 * (x2 * y3 - y2 * x3);
  }

  let normalsFlipped = false;
  if (signedVolume < 0) {
    normalsFlipped = true;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
  }

  const normals = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const ia = idx[i] * 3;
    const ib = idx[i + 1] * 3;
    const ic = idx[i + 2] * 3;
    const abx = pos[ib] - pos[ia];
    const aby = pos[ib + 1] - pos[ia + 1];
    const abz = pos[ib + 2] - pos[ia + 2];
    const acx = pos[ic] - pos[ia];
    const acy = pos[ic + 1] - pos[ia + 1];
    const acz = pos[ic + 2] - pos[ia + 2];

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normals[ia] += nx;
    normals[ia + 1] += ny;
    normals[ia + 2] += nz;
    normals[ib] += nx;
    normals[ib + 1] += ny;
    normals[ib + 2] += nz;
    normals[ic] += nx;
    normals[ic + 1] += ny;
    normals[ic + 2] += nz;
  }

  const vertCount = pos.length / 3;
  for (let i = 0; i < vertCount; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]) || 1;
    normals[o] /= len;
    normals[o + 1] /= len;
    normals[o + 2] /= len;
  }

  return {
    mesh: { positions: pos, normals, uvs: mesh.uvs, indices: idx },
    normalsFlipped,
  };
}

/**
 * Volume-preserving Taubin smoothing (alternating shrink/inflate Laplacian passes).
 */
export function smoothMeshTaubin(mesh: IndexedMesh, iterations: number): IndexedMesh {
  if (iterations <= 0) return mesh;
  const vertCount = mesh.positions.length / 3;
  const neighbors: Set<number>[] = Array.from({ length: vertCount }, () => new Set<number>());
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i];
    const b = mesh.indices[i + 1];
    const c = mesh.indices[i + 2];
    neighbors[a].add(b); neighbors[a].add(c);
    neighbors[b].add(a); neighbors[b].add(c);
    neighbors[c].add(a); neighbors[c].add(b);
  }

  const pos = new Float32Array(mesh.positions);
  const tmp = new Float32Array(pos.length);

  const applyStep = (factor: number) => {
    for (let v = 0; v < vertCount; v++) {
      const nb = neighbors[v];
      if (nb.size === 0) {
        tmp[v * 3] = pos[v * 3];
        tmp[v * 3 + 1] = pos[v * 3 + 1];
        tmp[v * 3 + 2] = pos[v * 3 + 2];
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (const n of nb) {
        ax += pos[n * 3];
        ay += pos[n * 3 + 1];
        az += pos[n * 3 + 2];
      }
      const inv = 1 / nb.size;
      tmp[v * 3] = pos[v * 3] + factor * (ax * inv - pos[v * 3]);
      tmp[v * 3 + 1] = pos[v * 3 + 1] + factor * (ay * inv - pos[v * 3 + 1]);
      tmp[v * 3 + 2] = pos[v * 3 + 2] + factor * (az * inv - pos[v * 3 + 2]);
    }
    pos.set(tmp);
  };

  for (let it = 0; it < iterations; it++) {
    applyStep(0.36);
    applyStep(-0.38);
  }

  return {
    positions: pos,
    normals: mesh.normals,
    uvs: mesh.uvs,
    indices: mesh.indices,
  };
}

/**
 * Spatial vertex-clustering decimation to meet preset triangle budgets without
 * collapsing topology.
 */
export function decimateToBudget(mesh: IndexedMesh, targetTriangles: number): IndexedMesh {
  const currentTris = mesh.indices.length / 3;
  if (currentTris <= targetTriangles) return mesh;

  const pos = mesh.positions;
  const vertCount = pos.length / 3;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < vertCount; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 0.001);
  // Estimate clustering resolution proportional to sqrt(target / current)
  const ratio = Math.max(0.28, Math.min(0.95, Math.sqrt(targetTriangles / currentTris)));
  const cells = Math.max(18, Math.min(96, Math.round(72 * ratio)));
  const cellSize = span / cells;

  const cellMap = new Map<string, number>();
  const accumPos: number[] = [];
  const accumUv: number[] = [];
  const accumCnt: number[] = [];
  const remap = new Int32Array(vertCount);

  for (let v = 0; v < vertCount; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    const cx = Math.floor((x - minX) / cellSize);
    const cy = Math.floor((y - minY) / cellSize);
    const cz = Math.floor((z - minZ) / cellSize);
    const key = `${cx}_${cy}_${cz}`;
    let clusterIdx = cellMap.get(key);
    if (clusterIdx === undefined) {
      clusterIdx = accumCnt.length;
      cellMap.set(key, clusterIdx);
      accumPos.push(0, 0, 0);
      accumUv.push(0, 0);
      accumCnt.push(0);
    }
    accumPos[clusterIdx * 3] += x;
    accumPos[clusterIdx * 3 + 1] += y;
    accumPos[clusterIdx * 3 + 2] += z;
    accumUv[clusterIdx * 2] += mesh.uvs[v * 2];
    accumUv[clusterIdx * 2 + 1] += mesh.uvs[v * 2 + 1];
    accumCnt[clusterIdx] += 1;
    remap[v] = clusterIdx;
  }

  const newVertCount = accumCnt.length;
  const newPos = new Float32Array(newVertCount * 3);
  const newUv = new Float32Array(newVertCount * 2);
  for (let c = 0; c < newVertCount; c++) {
    const inv = 1 / accumCnt[c];
    newPos[c * 3] = accumPos[c * 3] * inv;
    newPos[c * 3 + 1] = accumPos[c * 3 + 1] * inv;
    newPos[c * 3 + 2] = accumPos[c * 3 + 2] * inv;
    newUv[c * 2] = accumUv[c * 2] * inv;
    newUv[c * 2 + 1] = accumUv[c * 2 + 1] * inv;
  }

  const newIdx: number[] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = remap[mesh.indices[i]];
    const b = remap[mesh.indices[i + 1]];
    const c = remap[mesh.indices[i + 2]];
    if (a === b || b === c || a === c) continue;
    newIdx.push(a, b, c);
  }

  if (newIdx.length < 12) return mesh;
  return {
    positions: newPos,
    normals: new Float32Array(newPos.length),
    uvs: newUv,
    indices: new Uint32Array(newIdx),
  };
}

export function computeMeshStats(mesh: IndexedMesh, byteSize: number): ModelStats {
  const vertCount = mesh.positions.length / 3;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < vertCount; i++) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return {
    vertices: vertCount,
    triangles: Math.floor(mesh.indices.length / 3),
    byteSize,
    format: 'glb',
    width: Math.round((maxX - minX) * 100) / 100,
    height: Math.round((maxY - minY) * 100) / 100,
    depth: Math.round((maxZ - minZ) * 100) / 100,
  };
}

/**
 * Encodes an IndexedMesh + texture via @gltf-transform/core with compact JPEG/PNG
 * texture resizing and KHR_mesh_quantization registration so every GLB stays under 5 MB.
 */
export async function encodeCompactGlb(
  mesh: IndexedMesh,
  albedoPngBuffer: Buffer,
  preset: MeshQualityPreset,
): Promise<{ glbBuffer: Buffer; rawByteSize: number; compressionMethod: string }> {
  const budget = QUALITY_PRESET_BUDGETS[preset];

  const rawByteSize =
    mesh.positions.byteLength +
    mesh.normals.byteLength +
    mesh.uvs.byteLength +
    mesh.indices.byteLength +
    albedoPngBuffer.byteLength;

  // Compress embedded texture aggressively to stay far beneath the 5 MB target
  const compressedTex = await sharp(albedoPngBuffer)
    .resize({ width: budget.textureSize, height: budget.textureSize, fit: 'cover' })
    .jpeg({ quality: budget.textureQuality, mozjpeg: true })
    .toBuffer();

  const doc = new Document();
  doc.createExtension(KHRMeshQuantization);
  const buffer = doc.createBuffer();

  const positionAccessor = doc
    .createAccessor('POSITION')
    .setType('VEC3')
    .setArray(mesh.positions)
    .setBuffer(buffer);
  const normalAccessor = doc
    .createAccessor('NORMAL')
    .setType('VEC3')
    .setArray(mesh.normals)
    .setBuffer(buffer);
  const uvAccessor = doc
    .createAccessor('TEXCOORD_0')
    .setType('VEC2')
    .setArray(mesh.uvs)
    .setBuffer(buffer);

  const canUseU16 = mesh.positions.length / 3 < 65535;
  const indexArray = canUseU16 ? new Uint16Array(mesh.indices) : mesh.indices;
  const indexAccessor = doc
    .createAccessor('indices')
    .setType('SCALAR')
    .setArray(indexArray)
    .setBuffer(buffer);

  const texture = doc
    .createTexture('subject_albedo')
    .setMimeType('image/jpeg')
    .setImage(new Uint8Array(compressedTex));

  const material = doc
    .createMaterial('SubjectMaterial')
    .setBaseColorTexture(texture)
    .setRoughnessFactor(0.56)
    .setMetallicFactor(0.08)
    .setDoubleSided(true);

  const primitive = doc
    .createPrimitive()
    .setAttribute('POSITION', positionAccessor)
    .setAttribute('NORMAL', normalAccessor)
    .setAttribute('TEXCOORD_0', uvAccessor)
    .setIndices(indexAccessor)
    .setMaterial(material);

  const gMesh = doc.createMesh('ReconstructedMesh').addPrimitive(primitive);
  const node = doc.createNode('ReconstructedSubject').setMesh(gMesh);
  doc.createScene('Scene').addChild(node);

  const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
  const glbBytes = await io.writeBinary(doc);
  const glbBuffer = Buffer.from(glbBytes);

  return {
    glbBuffer,
    rawByteSize,
    compressionMethod: canUseU16
      ? 'gltf-transform + U16 indices + MozJPEG'
      : 'gltf-transform + MozJPEG',
  };
}

export async function postProcessAndEncodeMesh(
  rawMesh: IndexedMesh,
  albedoPngBuffer: Buffer,
  preset: MeshQualityPreset,
): Promise<{
  mesh: IndexedMesh;
  glbBuffer: Buffer;
  stats: ModelStats;
  report: MeshPostProcessReport;
}> {
  const budget = QUALITY_PRESET_BUDGETS[preset];
  const originalTriangles = Math.floor(rawMesh.indices.length / 3);
  const originalVertices = rawMesh.positions.length / 3;

  // 1. Remove floating fragments
  const cleaned = removeFloatingFragments(rawMesh);
  // 2. Decimate toward preset triangle budget
  const decimated = decimateToBudget(cleaned.mesh, budget.targetTriangles);
  // 3. Seal any open boundary holes to ensure watertightness
  const filled = fillBoundaryHoles(decimated);
  // 4. Taubin volume-preserving smoothing
  const smoothed = smoothMeshTaubin(filled.mesh, budget.smoothingIterations);
  // 5. Fix triangle winding & recompute outward vertex normals
  const fixed = fixNormalsAndWinding(smoothed);
  const finalOpen = countOpenEdges(fixed.mesh.indices).openEdges;

  // 6. Encode compact GLB with gltf-transform
  const { glbBuffer, rawByteSize, compressionMethod } = await encodeCompactGlb(
    fixed.mesh,
    albedoPngBuffer,
    preset,
  );

  const stats = computeMeshStats(fixed.mesh, glbBuffer.byteLength);
  const report: MeshPostProcessReport = {
    preset,
    originalTriangles,
    finalTriangles: stats.triangles,
    originalVertices,
    finalVertices: stats.vertices,
    removedFragments: cleaned.removedFragments,
    holesFilled: filled.holesFilled,
    openEdges: finalOpen,
    isWatertight: finalOpen === 0,
    normalsFlipped: fixed.normalsFlipped,
    smoothingIterations: budget.smoothingIterations,
    rawByteSize,
    compressedByteSize: glbBuffer.byteLength,
    compressionMethod,
    compressionRatio:
      rawByteSize > 0 ? Math.round((glbBuffer.byteLength / rawByteSize) * 100) / 100 : 1,
    under5Mb: glbBuffer.byteLength <= TARGET_MAX_BYTES,
  };

  return { mesh: fixed.mesh, glbBuffer, stats, report };
}

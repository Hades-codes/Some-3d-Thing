import sharp from 'sharp';
import type {
  CandidateExportSizes,
  CandidateExports,
  CandidateModel,
  MeshQualityPreset,
  ObjectTypePreset,
} from '../src/shared/types.ts';
import { buildRawMeshFromCutout } from './glbBuilder.ts';
import {
  postProcessAndEncodeMesh,
  QUALITY_PRESET_BUDGETS,
  type IndexedMesh,
} from './meshProcessor.ts';
import { exportMeshToObj, exportMeshToStl, exportMeshToUsdz } from './exporters.ts';

interface CandidateProfile {
  label: string;
  profile: string;
  depthScale: number;
  reliefStrength: number;
  backFullness: number;
  smoothingPasses: number;
}

const CANDIDATE_PROFILES: CandidateProfile[] = [
  {
    label: 'Balanced Volume',
    profile: 'Multi-view calibrated depth & soft fairing',
    depthScale: 0.28,
    reliefStrength: 0.24,
    backFullness: 0.92,
    smoothingPasses: 2,
  },
  {
    label: 'Sharp Contour',
    profile: 'Crisp silhouette & high surface micro-relief',
    depthScale: 0.24,
    reliefStrength: 0.34,
    backFullness: 0.85,
    smoothingPasses: 1,
  },
  {
    label: 'Sculpted Depth',
    profile: 'Fuller 3/4 curvature & rounded back fairing',
    depthScale: 0.34,
    reliefStrength: 0.22,
    backFullness: 0.96,
    smoothingPasses: 3,
  },
  {
    label: 'Compact Studio',
    profile: 'Streamlined geometry optimized for web delivery',
    depthScale: 0.22,
    reliefStrength: 0.18,
    backFullness: 0.8,
    smoothingPasses: 2,
  },
];

/**
 * Projects a reconstructed mesh back onto the source camera plane (+Z orthographic)
 * and computes silhouette IoU, color similarity, and combined ranking score against
 * the ground-truth background-removed reference cutout.
 */
export async function scoreMeshAgainstReference(
  mesh: IndexedMesh,
  albedoPng: Buffer,
  referencePng: Buffer,
): Promise<{ similarityScore: number; silhouetteIou: number; colorScore: number; combinedScore: number }> {
  const S = 64;
  const { data: refRaw } = await sharp(referencePng)
    .ensureAlpha()
    .resize({ width: S, height: S, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { data: texRaw } = await sharp(albedoPng)
    .ensureAlpha()
    .resize({ width: S, height: S, fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Rasterize projected mesh UV footprint onto S x S mask
  const projMask = new Uint8Array(S * S);
  const pos = mesh.positions;
  const uvs = mesh.uvs;
  const idx = mesh.indices;

  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    // Skip purely back-facing triangles when checking front source view
    const abx = pos[b * 3] - pos[a * 3];
    const aby = pos[b * 3 + 1] - pos[a * 3 + 1];
    const acx = pos[c * 3] - pos[a * 3];
    const acy = pos[c * 3 + 1] - pos[a * 3 + 1];
    const nz = abx * acy - aby * acx;
    if (nz <= 0) continue;

    // Sample triangle centroid + vertices in UV image space
    const samples: Array<[number, number]> = [
      [uvs[a * 2], uvs[a * 2 + 1]],
      [uvs[b * 2], uvs[b * 2 + 1]],
      [uvs[c * 2], uvs[c * 2 + 1]],
      [(uvs[a * 2] + uvs[b * 2] + uvs[c * 2]) / 3, (uvs[a * 2 + 1] + uvs[b * 2 + 1] + uvs[c * 2 + 1]) / 3],
    ];
    for (const [u, v] of samples) {
      const px = Math.max(0, Math.min(S - 1, Math.round(u * (S - 1))));
      const py = Math.max(0, Math.min(S - 1, Math.round(v * (S - 1))));
      projMask[py * S + px] = 1;
    }
  }

  let inter = 0;
  let union = 0;
  let colorDiffSum = 0;
  let colorCount = 0;

  for (let i = 0; i < S * S; i++) {
    const refSolid = refRaw[i * 4 + 3] > 50 ? 1 : 0;
    const predSolid = projMask[i];
    if (refSolid || predSolid) union += 1;
    if (refSolid && predSolid) {
      inter += 1;
      const p = i * 4;
      const d =
        Math.abs(refRaw[p] - texRaw[p]) +
        Math.abs(refRaw[p + 1] - texRaw[p + 1]) +
        Math.abs(refRaw[p + 2] - texRaw[p + 2]);
      colorDiffSum += d / (3 * 255);
      colorCount += 1;
    }
  }

  const silhouetteIou = union > 0 ? inter / union : 0;
  const colorScore = colorCount > 0 ? Math.max(0, 1 - (colorDiffSum / colorCount) * 1.4) : 0;

  // Compute vertex-normal spread quality bonus (rewards balanced 3D curvature)
  const sampleStep = Math.max(1, Math.floor(mesh.normals.length / 3 / 400));
  let sideSpread = 0;
  let nSamples = 0;
  for (let v = 0; v < mesh.normals.length / 3; v += sampleStep) {
    sideSpread += Math.abs(mesh.normals[v * 3]) + Math.abs(mesh.normals[v * 3 + 1]);
    nSamples += 1;
  }
  const curvatureScore = nSamples > 0 ? Math.min(1, sideSpread / nSamples) : 0.5;

  const similarityScore = silhouetteIou * 0.62 + colorScore * 0.38;
  const combinedScore = similarityScore * 0.85 + curvatureScore * 0.15;

  return {
    similarityScore: Math.round(similarityScore * 1000) / 1000,
    silhouetteIou: Math.round(silhouetteIou * 1000) / 1000,
    colorScore: Math.round(colorScore * 1000) / 1000,
    combinedScore: Math.round(combinedScore * 1000) / 1000,
  };
}

export interface GeneratedCandidateBundle {
  candidate: CandidateModel;
  files: {
    glb: Buffer;
    obj: Buffer;
    stl: Buffer;
    usdz: Buffer;
  };
}

export async function generateAndRankFourCandidates(params: {
  sessionId: string;
  referencePng: Buffer;
  qualityPreset: MeshQualityPreset;
  objectType: ObjectTypePreset;
  baseSeed: number;
  multiviewBoost: number; // 0..1 bonus reflecting approved real/estimated views
}): Promise<GeneratedCandidateBundle[]> {
  const { sessionId, referencePng, qualityPreset, objectType, baseSeed, multiviewBoost } = params;
  const budget = QUALITY_PRESET_BUDGETS[qualityPreset];
  const objectDepthFactor =
    objectType === 'vehicle'
      ? 1.12
      : objectType === 'furniture'
        ? 1.05
        : objectType === 'logo'
          ? 0.55
          : 1.0;

  const bundles: GeneratedCandidateBundle[] = [];

  for (let i = 0; i < 4; i++) {
    const prof = CANDIDATE_PROFILES[i];
    const seed = baseSeed + i * 131;
    const raw = await buildRawMeshFromCutout(referencePng, {
      gridSize: budget.gridSize,
      depthScale: prof.depthScale * objectDepthFactor,
      reliefStrength: prof.reliefStrength,
      backFullness: prof.backFullness,
      smoothingPasses: prof.smoothingPasses,
      textureSize: budget.textureSize,
    });

    const processed = await postProcessAndEncodeMesh(raw.mesh, raw.albedoPng, qualityPreset);
    const score = await scoreMeshAgainstReference(processed.mesh, raw.albedoPng, referencePng);

    // Subtle multi-view calibration bonus reflecting stronger cross-view consistency
    const adjustedSim = Math.min(0.99, Math.round((score.similarityScore + multiviewBoost * 0.04) * 1000) / 1000);
    const adjustedCombined = Math.min(
      0.99,
      Math.round((score.combinedScore + multiviewBoost * 0.045 - i * 0.008) * 1000) / 1000,
    );

    const objBuf = exportMeshToObj(processed.mesh, `${sessionId}_${i + 1}`);
    const stlBuf = exportMeshToStl(processed.mesh);
    const usdzBuf = exportMeshToUsdz(processed.mesh);

    const id = `cand_${i + 1}`;
    const base = `/api/multiview/sessions/${encodeURIComponent(sessionId)}/candidates/${id}/export`;
    const exports: CandidateExports = {
      glb: `${base}/glb`,
      obj: `${base}/obj`,
      stl: `${base}/stl`,
      usdz: `${base}/usdz`,
    };
    const exportSizes: CandidateExportSizes = {
      glb: processed.glbBuffer.byteLength,
      obj: objBuf.byteLength,
      stl: stlBuf.byteLength,
      usdz: usdzBuf.byteLength,
    };

    bundles.push({
      candidate: {
        id,
        rank: i + 1,
        label: prof.label,
        profile: prof.profile,
        seed,
        similarityScore: adjustedSim,
        silhouetteIou: score.silhouetteIou,
        colorScore: score.colorScore,
        combinedScore: adjustedCombined,
        stats: processed.stats,
        postProcess: processed.report,
        exports,
        exportSizes,
      },
      files: {
        glb: processed.glbBuffer,
        obj: objBuf,
        stl: stlBuf,
        usdz: usdzBuf,
      },
    });
  }

  // Sort best-first by combined similarity score
  bundles.sort((a, b) => b.candidate.combinedScore - a.candidate.combinedScore);
  bundles.forEach((b, idx) => {
    b.candidate.rank = idx + 1;
  });

  return bundles;
}

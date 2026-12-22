import fs from 'fs/promises';
import path from 'path';
import type {
  BenchmarkAssetResult,
  BenchmarkReport,
  MeshQualityPreset,
  ObjectTypePreset,
} from '../src/shared/types.ts';
import { removeBackgroundLocal } from './imageProcessor.ts';
import { buildGlbFromCutout } from './glbBuilder.ts';
import { buildRawMeshFromCutout } from './glbBuilder.ts';
import { countOpenEdges, TARGET_MAX_BYTES } from './meshProcessor.ts';
import { analyzeSymmetry, generateViewWithQualityGate } from './multiviewEngine.ts';
import {
  generateAndRankFourCandidates,
  scoreMeshAgainstReference,
} from './candidateRanker.ts';

interface GroundTruthAsset {
  id: string;
  label: string;
  relativePath: string;
  objectType: ObjectTypePreset;
}

const GROUND_TRUTH_ASSETS: GroundTruthAsset[] = [
  {
    id: 'ceramic-vase',
    label: 'Fluted Ceramic Vase',
    relativePath: 'src/assets/images/sample_ceramic_vase_1797682520803.jpg',
    objectType: 'product',
  },
  {
    id: 'rangefinder-camera',
    label: 'Rangefinder Camera',
    relativePath: 'src/assets/images/sample_vintage_camera_1797682521175.jpg',
    objectType: 'product',
  },
  {
    id: 'brass-desk-lamp',
    label: 'Brass Dome Lamp',
    relativePath: 'src/assets/images/sample_desk_lamp_1797682521840.jpg',
    objectType: 'furniture',
  },
];

let latestReport: BenchmarkReport | null = null;

export function getLatestBenchmarkReport(): BenchmarkReport | null {
  return latestReport;
}

export async function runPhaseBenchmark(
  preset: MeshQualityPreset = 'standard',
): Promise<BenchmarkReport> {
  const results: BenchmarkAssetResult[] = [];

  for (const asset of GROUND_TRUTH_ASSETS) {
    const absPath = path.resolve(process.cwd(), asset.relativePath);
    const rawBuf = await fs.readFile(absPath);
    const cutout = await removeBackgroundLocal(rawBuf);

    // Phase 1 baseline: single image, no post-processing, unranked raw GLB builder
    const p1Raw = await buildRawMeshFromCutout(cutout.bgRemovedPng, {
      gridSize: 64,
      depthScale: 0.22,
      reliefStrength: 0.16,
      backFullness: 0.8,
      smoothingPasses: 1,
      textureSize: 512,
    });
    const p1Glb = await buildGlbFromCutout(cutout.bgRemovedPng, {
      gridSize: 64,
      depthScale: 0.22,
      reliefStrength: 0.16,
      backFullness: 0.8,
      smoothingPasses: 1,
      textureSize: 512,
    });
    const p1Score = await scoreMeshAgainstReference(
      p1Raw.mesh,
      p1Raw.albedoPng,
      cutout.bgRemovedPng,
    );
    const p1OpenEdges = countOpenEdges(p1Raw.mesh.indices).openEdges;

    // Phase 2 pipeline: symmetry detection + multi-view quality gate + 4 ranked candidates + post-processing
    const symmetry = await analyzeSymmetry(cutout.bgRemovedPng);
    let viewsPassed = 1; // ground truth front
    const missingSlots = ['left', 'right', 'back', 'three_quarter'] as const;
    for (let i = 0; i < missingSlots.length; i++) {
      const generated = await generateViewWithQualityGate({
        slot: missingSlots[i],
        referencePng: cutout.bgRemovedPng,
        symmetry,
        objectType: asset.objectType,
        baseSeed: 42 + i * 17,
      });
      if (generated.quality.passed) viewsPassed += 1;
    }

    const multiviewBoost = viewsPassed / 5;
    const { bundles } = await generateAndRankFourCandidates({
      sessionId: `bench_${asset.id}`,
      referencePng: cutout.bgRemovedPng,
      qualityPreset: preset,
      objectType: asset.objectType,
      baseSeed: 42,
      multiviewBoost,
    });
    const best = bundles[0].candidate;

    results.push({
      assetId: asset.id,
      label: asset.label,
      phase1: {
        similarityScore: p1Score.similarityScore,
        silhouetteIou: p1Score.silhouetteIou,
        colorScore: p1Score.colorScore,
        triangles: p1Glb.stats.triangles,
        isWatertight: p1OpenEdges === 0,
        byteSize: p1Glb.stats.byteSize,
        failed: false,
      },
      phase2: {
        similarityScore: best.similarityScore,
        silhouetteIou: best.silhouetteIou,
        colorScore: best.colorScore,
        triangles: best.stats.triangles,
        isWatertight: best.postProcess.isWatertight,
        byteSize: best.stats.byteSize,
        viewsPassed,
        viewsTotal: 5,
        symmetryScore: symmetry.score,
        holesFilled: best.postProcess.holesFilled,
        removedFragments: best.postProcess.removedFragments,
        bestCandidateLabel: best.label,
        failed: false,
      },
      similarityDelta:
        Math.round((best.similarityScore - p1Score.similarityScore) * 1000) / 1000,
      sizeDeltaBytes: best.stats.byteSize - p1Glb.stats.byteSize,
    });
  }

  const n = results.length;
  const avg = (arr: number[]) =>
    Math.round((arr.reduce((s, v) => s + v, 0) / Math.max(1, arr.length)) * 1000) / 1000;

  const p1AvgSim = avg(results.map((r) => r.phase1.similarityScore));
  const p2AvgSim = avg(results.map((r) => r.phase2.similarityScore));
  const p1AvgTri = Math.round(avg(results.map((r) => r.phase1.triangles)));
  const p2AvgTri = Math.round(avg(results.map((r) => r.phase2.triangles)));
  const p1Wt = Math.round((results.filter((r) => r.phase1.isWatertight).length / n) * 100);
  const p2Wt = Math.round((results.filter((r) => r.phase2.isWatertight).length / n) * 100);
  const p1AvgSize = Math.round(avg(results.map((r) => r.phase1.byteSize)));
  const p2AvgSize = Math.round(avg(results.map((r) => r.phase2.byteSize)));
  const p1Fail = Math.round((results.filter((r) => r.phase1.failed).length / n) * 100);
  const p2Fail = Math.round((results.filter((r) => r.phase2.failed).length / n) * 100);
  const allUnder5Mb = results.every((r) => r.phase2.byteSize <= TARGET_MAX_BYTES);
  const similarityGainPct =
    p1AvgSim > 0 ? Math.round(((p2AvgSim - p1AvgSim) / p1AvgSim) * 1000) / 10 : 0;

  latestReport = {
    id: `bench_${Date.now()}`,
    ranAt: new Date().toISOString(),
    preset,
    assets: results,
    summary: {
      phase1AvgSimilarity: p1AvgSim,
      phase2AvgSimilarity: p2AvgSim,
      similarityGainPct,
      phase1AvgTriangles: p1AvgTri,
      phase2AvgTriangles: p2AvgTri,
      phase1WatertightRate: p1Wt,
      phase2WatertightRate: p2Wt,
      phase1AvgSizeBytes: p1AvgSize,
      phase2AvgSizeBytes: p2AvgSize,
      phase1FailureRate: p1Fail,
      phase2FailureRate: p2Fail,
      allUnder5Mb,
      regressionDetected: p2AvgSim < p1AvgSim || p2Wt < p1Wt || !allUnder5Mb,
    },
  };

  return latestReport;
}

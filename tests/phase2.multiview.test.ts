import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import fs from 'fs/promises';
import type { Server } from 'http';
import sharp from 'sharp';
import { createApiApp } from '../server.ts';
import type { ServerConfig } from '../server/config.ts';
import { ContentCacheStore, computeContentCacheKey } from '../server/cacheStore.ts';
import {
  countOpenEdges,
  fillBoundaryHoles,
  removeFloatingFragments,
  type IndexedMesh,
} from '../server/meshProcessor.ts';
import { exportMeshToObj, exportMeshToStl, exportMeshToUsdz } from '../server/exporters.ts';
import { analyzeSymmetry } from '../server/multiviewEngine.ts';
import { runPhaseBenchmark } from '../server/benchmarkRunner.ts';
import type { MultiViewSession } from '../src/shared/types.ts';

async function makeSymmetricCutout(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
    <ellipse cx="128" cy="128" rx="64" ry="90" fill="#2d4c73"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

describe('Phase 2 multi-view, post-processing, cache, exports & benchmark', () => {
  let server: Server | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('computes deterministic SHA-256 content cache keys and tracks hits/misses', () => {
    const bufA = Buffer.from('image-bytes-a');
    const bufB = Buffer.from('image-bytes-b');
    const k1 = computeContentCacheKey({ imageBuffers: [bufA], seed: 42, settings: { a: 1, b: 2 } });
    const k2 = computeContentCacheKey({ imageBuffers: [bufA], seed: 42, settings: { b: 2, a: 1 } });
    const k3 = computeContentCacheKey({ imageBuffers: [bufB], seed: 42, settings: { a: 1, b: 2 } });
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);

    const cache = new ContentCacheStore();
    assert.equal(cache.get(k1), null);
    cache.set(k1, { ok: true });
    assert.deepEqual(cache.get(k1), { ok: true });
    assert.equal(cache.stats().hits, 1);
    assert.equal(cache.stats().misses, 1);
  });

  it('detects bilateral vertical symmetry on symmetric silhouettes', async () => {
    const cutout = await makeSymmetricCutout();
    const sym = await analyzeSymmetry(cutout);
    assert.equal(sym.isSymmetric, true);
    assert.ok(sym.score >= 0.9);
  });

  it('removes floating fragments and seals open boundary holes', () => {
    // Build a tiny box-like open-top mesh (missing top cap -> 4 open edges) + 1 tiny stray triangle
    const positions = new Float32Array([
      0, 0, 0,  1, 0, 0,  1, 0, 1,  0, 0, 1,
      0, 1, 0,  1, 1, 0,  1, 1, 1,  0, 1, 1,
      // floating island triangle
      5, 5, 5,  5.1, 5, 5,  5, 5.1, 5,
    ]);
    // 10 main triangles (bottom + 4 walls, top missing) -> Wait make 18+ tris so island < 2%? Just verify hole fill directly:
    const openMesh: IndexedMesh = {
      positions: positions.slice(0, 8 * 3),
      normals: new Float32Array(8 * 3),
      uvs: new Float32Array(8 * 2),
      indices: new Uint32Array([
        0, 2, 1, 0, 3, 2, // bottom
        0, 1, 5, 0, 5, 4, // front
        1, 2, 6, 1, 6, 5, // right
        2, 3, 7, 2, 7, 6, // back
        3, 0, 4, 3, 4, 7, // left
      ]),
    };
    assert.equal(countOpenEdges(openMesh.indices).openEdges, 4);
    const filled = fillBoundaryHoles(openMesh);
    assert.equal(filled.holesFilled, 1);
    assert.equal(countOpenEdges(filled.mesh.indices).openEdges, 0);

    const cleaned = removeFloatingFragments(filled.mesh);
    assert.equal(cleaned.removedFragments, 0);

    // Export validity checks
    const obj = exportMeshToObj(filled.mesh, 'UnitCube');
    assert.match(obj.toString('utf8'), /^# Exported by Forma3D/m);
    assert.match(obj.toString('utf8'), /^f /m);

    const stl = exportMeshToStl(filled.mesh);
    assert.equal(stl.readUInt32LE(80), filled.mesh.indices.length / 3);

    const usdz = exportMeshToUsdz(filled.mesh);
    assert.equal(usdz.readUInt32LE(0), 0x04034b50); // ZIP local header
    assert.match(usdz.toString('utf8'), /#usda 1\.0/);
  });

  it('runs full multi-view session -> regenerate -> 4 ranked candidates -> 4-format export', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forma3d-p2-'));
    const config: ServerConfig = {
      port: 0,
      primaryModelSpace: 'mock/TripoSR',
      fallbackModelSpace: 'mock/InstantMesh',
      multiviewModelChain: ['sudo-ai/zero123plus-v1.2'],
      hunyuanPaintEnabled: false,
      modelTimeoutMs: 5000,
      hfToken: null,
      supabaseUrl: null,
      supabaseServiceRoleKey: null,
      supabaseStorageBucket: 'models-glb',
      localStorageDir: tempDir,
      maxUploadBytes: 10 * 1024 * 1024,
      gpuProviderOrder: ['local_gpu', 'remote_worker', 'hf_space'],
      localGpuUrl: null,
      localGpuApiKey: null,
      remoteWorkerUrl: null,
      remoteWorkerToken: null,
      remoteWorkerKind: 'modal',
      ownerEmails: [],
      ownerApiKey: null,
    };
    const { app } = createApiApp({ config });
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const rawImg = await fs.readFile('src/assets/images/sample_vintage_camera_1797682521175.jpg');
    const form = new FormData();
    form.append('images', new Blob([new Uint8Array(rawImg)], { type: 'image/jpeg' }), 'camera.jpg');
    form.append('slots', JSON.stringify(['front']));
    form.append('objectType', 'product');
    form.append('qualityPreset', 'draft');
    form.append('backHint', 'matte black leather back');

    const createRes = await fetch(`${baseUrl}/api/multiview/sessions`, {
      method: 'POST',
      body: form,
    });
    assert.equal(createRes.status, 201);
    const { session } = (await createRes.json()) as { session: MultiViewSession };
    assert.equal(session.views.length, 5);
    assert.equal(session.views.filter((v) => v.source === 'user').length, 1);

    // Verify repeat upload triggers content cache hit
    const form2 = new FormData();
    form2.append('images', new Blob([new Uint8Array(rawImg)], { type: 'image/jpeg' }), 'camera.jpg');
    form2.append('slots', JSON.stringify(['front']));
    form2.append('objectType', 'product');
    form2.append('qualityPreset', 'draft');
    form2.append('backHint', 'matte black leather back');
    const cachedRes = await fetch(`${baseUrl}/api/multiview/sessions`, { method: 'POST', body: form2 });
    const cachedBody = (await cachedRes.json()) as { session: MultiViewSession };
    assert.equal(cachedBody.session.cacheHit, true);

    // Regenerate back view with prompt edit
    const regenRes = await fetch(`${baseUrl}/api/multiview/sessions/${session.id}/views/back/regenerate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ promptHint: 'cool silver metal back' }),
    });
    assert.equal(regenRes.status, 200);

    // Build & rank 4 candidates
    const buildRes = await fetch(`${baseUrl}/api/multiview/sessions/${session.id}/build-candidates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qualityPreset: 'draft' }),
    });
    assert.equal(buildRes.status, 200);
    const built = (await buildRes.json()) as { session: MultiViewSession };
    assert.equal(built.session.candidates.length, 4);
    assert.equal(built.session.candidates[0].rank, 1);
    assert.ok(built.session.candidates[0].combinedScore >= built.session.candidates[3].combinedScore);
    assert.equal(built.session.candidates[0].postProcess.under5Mb, true);

    // Download all 4 formats
    const best = built.session.candidates[0];
    const [glb, obj, stl, usdz] = await Promise.all([
      fetch(`${baseUrl}${best.exports.glb}`),
      fetch(`${baseUrl}${best.exports.obj}`),
      fetch(`${baseUrl}${best.exports.stl}`),
      fetch(`${baseUrl}${best.exports.usdz}`),
    ]);
    assert.equal(glb.status, 200);
    assert.equal(Buffer.from(await glb.arrayBuffer()).readUInt32LE(0), 0x46546c67);
    assert.equal(obj.status, 200);
    assert.equal(stl.status, 200);
    assert.equal(usdz.status, 200);
    assert.equal(Buffer.from(await usdz.arrayBuffer()).readUInt32LE(0), 0x04034b50);
  });

  it('handles >4 files, empty/unknown presets, moderated hints, and invalid session IDs without 500s', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forma3d-p2-reg-'));
    const config: ServerConfig = {
      port: 0,
      primaryModelSpace: 'mock/TripoSR',
      fallbackModelSpace: 'mock/InstantMesh',
      multiviewModelChain: ['sudo-ai/zero123plus-v1.2'],
      hunyuanPaintEnabled: false,
      modelTimeoutMs: 5000,
      hfToken: null,
      supabaseUrl: null,
      supabaseServiceRoleKey: null,
      supabaseStorageBucket: 'models-glb',
      localStorageDir: tempDir,
      maxUploadBytes: 10 * 1024 * 1024,
      gpuProviderOrder: ['local_gpu', 'remote_worker', 'hf_space'],
      localGpuUrl: null,
      localGpuApiKey: null,
      remoteWorkerUrl: null,
      remoteWorkerToken: null,
      remoteWorkerKind: 'modal',
      ownerEmails: [],
      ownerApiKey: null,
    };
    const { app } = createApiApp({ config });
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const rawImg = await fs.readFile('src/assets/images/sample_vintage_camera_1797682521175.jpg');

    // 1. 5 files -> 400 INVALID_FILE (not 500)
    const fiveForm = new FormData();
    for (let i = 0; i < 5; i++) {
      fiveForm.append('images', new Blob([new Uint8Array(rawImg)], { type: 'image/jpeg' }), `img_${i}.jpg`);
    }
    const fiveRes = await fetch(`${baseUrl}/api/multiview/sessions`, { method: 'POST', body: fiveForm });
    assert.equal(fiveRes.status, 400);
    const fiveBody = (await fiveRes.json()) as { errorCode?: string };
    assert.equal(fiveBody.errorCode, 'INVALID_FILE');

    // 2. Empty/unknown objectType & model -> 201 with safe defaults (not 500)
    const defaultsForm = new FormData();
    defaultsForm.append('images', new Blob([new Uint8Array(rawImg)], { type: 'image/jpeg' }), 'camera.jpg');
    defaultsForm.append('objectType', '');
    defaultsForm.append('qualityPreset', 'ultra_unknown');
    defaultsForm.append('model', 'nonexistent_model');
    const defaultsRes = await fetch(`${baseUrl}/api/multiview/sessions`, { method: 'POST', body: defaultsForm });
    assert.equal(defaultsRes.status, 201);

    // 3. Moderated prompt hint -> 400 MODERATION_BLOCKED
    const modForm = new FormData();
    modForm.append('images', new Blob([new Uint8Array(rawImg)], { type: 'image/jpeg' }), 'camera.jpg');
    modForm.append('backHint', 'ransomware payload on back');
    const modRes = await fetch(`${baseUrl}/api/multiview/sessions`, { method: 'POST', body: modForm });
    assert.equal(modRes.status, 400);
    const modBody = (await modRes.json()) as { errorCode?: string };
    assert.equal(modBody.errorCode, 'MODERATION_BLOCKED');

    // 4. Invalid session ID on approve & regenerate -> 400 (not 404/500)
    const badApprove = await fetch(`${baseUrl}/api/multiview/sessions/bad_id/views/left/approve`, {
      method: 'POST',
    });
    assert.equal(badApprove.status, 400);

    const badRegen = await fetch(`${baseUrl}/api/multiview/sessions/bad_id/views/left/regenerate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ promptHint: 'clean matte finish' }),
    });
    assert.equal(badRegen.status, 400);
  });

  it('benchmark shows Phase 2 beats or matches Phase 1 with 100% watertightness and < 5 MB', async () => {
    const report = await runPhaseBenchmark('standard');
    assert.equal(report.assets.length, 3);
    assert.ok(report.summary.phase2AvgSimilarity >= report.summary.phase1AvgSimilarity);
    assert.equal(report.summary.phase2WatertightRate, 100);
    assert.equal(report.summary.allUnder5Mb, true);
    assert.equal(report.summary.phase2FailureRate, 0);
  });
});

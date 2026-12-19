import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import esbuild from 'esbuild';
import { parseMaterialPrompt } from '../src/shared/materialPrompt.ts';
import {
  DEFAULT_ANIMATION_SETTINGS,
  attachVersionSnapshot,
  canRedo,
  canUndo,
  commitVersion,
  createInitialHistory,
  getCurrentVersion,
  jumpToVersion,
  redoVersion,
  setComparePair,
  undoVersion,
  type AnimationPreset,
  type EasingMode,
} from '../src/shared/versionHistory.ts';
import {
  generateModelViewerSnippet,
  generateReactThreeFiberSnippet,
  sanitizeModelUrl,
} from '../src/shared/embedGenerator.ts';
import { createApiApp } from '../server.ts';
import type { ServerConfig } from '../server/config.ts';

test('material prompt parser maps colors and finishes deterministically', () => {
  assert.equal(parseMaterialPrompt('   '), null);

  const matteRedMetal = parseMaterialPrompt('matte red metal');
  assert.ok(matteRedMetal);
  assert.equal(matteRedMetal.colorHex, '#DC2626');
  assert.ok(matteRedMetal.metalness > 0.8);
  assert.ok(matteRedMetal.roughness > 0.8);
  assert.equal(matteRedMetal.engine, 'viewer_pbr');

  const glass = parseMaterialPrompt('frosted emerald glass', 'hunyuan_paint');
  assert.ok(glass);
  assert.equal(glass.colorHex, '#0F766E');
  assert.ok(glass.opacity < 0.8);
  assert.equal(glass.engine, 'hunyuan_paint');
});

test('version history supports commit, undo, redo, branch truncation, jump, compare, and snapshots', () => {
  let state = createInitialHistory({
    label: 'Original mesh',
    modelUrl: '/api/storage/job_1/model.glb',
    animation: { ...DEFAULT_ANIMATION_SETTINGS },
    now: new Date('2026-01-01T00:00:00Z'),
  });

  assert.equal(state.versions.length, 1);
  assert.equal(canUndo(state), false);
  assert.equal(canRedo(state), false);

  const red = parseMaterialPrompt('matte red metal');
  const gold = parseMaterialPrompt('brushed gold');
  const blue = parseMaterialPrompt('satin cobalt ceramic');

  state = commitVersion(state, {
    label: red!.label,
    kind: 'recolor',
    prompt: red!.prompt,
    materialEdit: red,
    now: new Date('2026-01-01T00:01:00Z'),
  });
  state = commitVersion(state, {
    label: gold!.label,
    kind: 'recolor',
    prompt: gold!.prompt,
    materialEdit: gold,
    now: new Date('2026-01-01T00:02:00Z'),
  });

  assert.equal(state.versions.length, 3);
  assert.equal(state.currentIndex, 2);
  assert.equal(canUndo(state), true);
  assert.equal(canRedo(state), false);

  // Undo twice back to original
  state = undoVersion(state);
  assert.equal(getCurrentVersion(state)?.label, red!.label);
  assert.equal(canRedo(state), true);

  state = undoVersion(state);
  assert.equal(getCurrentVersion(state)?.materialEdit, null);
  assert.equal(canUndo(state), false);

  // Bounds safety: extra undo is a no-op
  state = undoVersion(state);
  assert.equal(state.currentIndex, 0);

  // Redo once back to matte red metal
  state = redoVersion(state);
  assert.equal(getCurrentVersion(state)?.label, red!.label);

  // Commit on non-tip index discards redo branch (gold)
  state = commitVersion(state, {
    label: blue!.label,
    kind: 'recolor',
    prompt: blue!.prompt,
    materialEdit: blue,
    now: new Date('2026-01-01T00:03:00Z'),
  });
  assert.equal(state.versions.length, 3);
  assert.equal(getCurrentVersion(state)?.label, blue!.label);
  assert.equal(canRedo(state), false);

  // Jump + compare pair + snapshot attach
  const v0Id = state.versions[0].id;
  const v2Id = state.versions[2].id;
  state = jumpToVersion(state, v0Id);
  assert.equal(state.currentIndex, 0);
  state = setComparePair(state, v0Id, v2Id);
  assert.equal(state.compareLeftId, v0Id);
  assert.equal(state.compareRightId, v2Id);
  state = attachVersionSnapshot(state, v2Id, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(state.versions[2].snapshotDataUrl, 'data:image/png;base64,iVBORw0KGgo=');
});

test('embed URL sanitizer blocks unsafe schemes and preserves safe paths', () => {
  assert.equal(sanitizeModelUrl('/api/storage/job_1/model.glb'), '/api/storage/job_1/model.glb');
  assert.equal(sanitizeModelUrl('https://cdn.example.com/vase.glb'), 'https://cdn.example.com/vase.glb');
  assert.equal(sanitizeModelUrl('javascript:alert(1)'), '/model.glb');
  assert.equal(sanitizeModelUrl('data:text/html,<script>alert(1)</script>'), '/model.glb');
  assert.equal(sanitizeModelUrl(''), '/model.glb');
});

test('generated React Three Fiber embed snippets compile cleanly via esbuild across all presets and easings', async () => {
  const presets: AnimationPreset[] = [
    'none',
    'rotate',
    'float',
    'mouse_reactive',
    'scroll_driven',
    'exploded',
  ];
  const easings: EasingMode[] = ['linear', 'easeInOut', 'spring', 'bounce'];
  const red = parseMaterialPrompt('matte red metal');

  for (const preset of presets) {
    for (const easing of easings) {
      const code = generateReactThreeFiberSnippet({
        modelUrl: 'https://cdn.example.com/models/vase.glb',
        title: 'Ceramic Vase "Deluxe" <test>',
        animation: { preset, speed: 1.4, intensity: 0.9, easing },
        materialEdit: preset === 'exploded' ? red : null,
      });

      assert.ok(code.startsWith("'use client';"));
      const transformed = await esbuild.transform(code, {
        loader: 'tsx',
        jsx: 'automatic',
        target: 'es2022',
      });
      assert.ok(transformed.code.length > 200);
      assert.ok(transformed.code.includes('Forma3DEmbed'));
    }
  }
});

test('generated model-viewer snippet escapes HTML attributes safely', () => {
  const html = generateModelViewerSnippet({
    modelUrl: 'https://cdn.example.com/a.glb?x=1&y=2',
    title: 'Lamp "1" <script>alert(1)</script>',
    animation: { preset: 'rotate', speed: 1.5, intensity: 1, easing: 'easeInOut' },
    materialEdit: null,
  });

  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&quot;1&quot;'));
  assert.ok(html.includes('auto-rotate'));
  assert.ok(html.includes('rotation-per-second="42deg"'));
});

test('POST /api/retexture respects HUNYUAN_PAINT_ENABLED feature flag cleanly', async () => {
  const baseConfig: ServerConfig = {
    port: 0,
    maxUploadBytes: 10 * 1024 * 1024,
    primaryModelSpace: 'stabilityai/TripoSR',
    fallbackModelSpace: 'TencentARC/InstantMesh',
    multiviewModelChain: ['sudo-ai/zero123plus-v1.2'],
    hunyuanPaintEnabled: false,
    hfToken: null,
    supabaseUrl: null,
    supabaseServiceRoleKey: null,
    supabaseStorageBucket: 'models-glb',
    localStorageDir: '/tmp/forma3d-phase3-test',
    modelTimeoutMs: 5000,
    gpuProviderOrder: ['local_gpu', 'remote_worker', 'hf_space'],
    localGpuUrl: null,
    localGpuApiKey: null,
    remoteWorkerUrl: null,
    remoteWorkerToken: null,
    remoteWorkerKind: 'modal',
    ownerEmails: [],
    ownerApiKey: null,
  };

  const { app } = createApiApp({ config: baseConfig });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/retexture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'matte red metal', engine: 'hunyuan_paint' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      appliedEngine: string;
      hunyuanPaintEnabled: boolean;
      nonDestructive: boolean;
      notice: string;
      materialEdit: { colorHex: string };
    };
    assert.equal(body.ok, true);
    assert.equal(body.appliedEngine, 'viewer_pbr');
    assert.equal(body.hunyuanPaintEnabled, false);
    assert.equal(body.nonDestructive, true);
    assert.equal(body.materialEdit.colorHex, '#DC2626');
    assert.match(body.notice, /HUNYUAN_PAINT_ENABLED=false/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

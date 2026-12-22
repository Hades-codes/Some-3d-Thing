import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  GpuProviderOrchestrator,
  validateWorkerEndpoint,
  type GpuProvider,
} from '../server/gpuProviders.ts';
import { PlatformStore, signSessionToken, verifySessionToken } from '../server/platformStore.ts';
import { loadServerConfig } from '../server/config.ts';
import { QuotaManager, SlidingRateLimiter, USER_DAILY_LIMITS } from '../src/shared/phase7Safety.ts';
import {
  ModelGenerationError,
  extractGlbUrlFromGradioData,
  resolveGradioExecutionPlan,
} from '../server/modelClient.ts';

function fakeGlb(): Buffer {
  const b = Buffer.alloc(16);
  b.writeUInt32LE(0x46546c67, 0); // "glTF"
  return b;
}

function makeMockProvider(
  id: 'local_gpu' | 'remote_worker' | 'hf_space',
  behavior: 'ok' | 'down' | 'quota',
): GpuProvider & { calls: number; viewCalls: number } {
  const p = {
    id,
    label: id,
    calls: 0,
    viewCalls: 0,
    async status() {
      return {
        id,
        label: id,
        configured: true,
        available: behavior === 'ok',
        endpointHost: `${id}.local`,
        kind: 'mock',
        reason: behavior === 'ok' ? 'Ready' : 'Unavailable',
        latencyMs: 5,
      };
    },
    async generate3D() {
      p.calls += 1;
      if (behavior === 'down') throw new ModelGenerationError('MODEL_FAILED', `${id} offline`);
      if (behavior === 'quota') throw new ModelGenerationError('QUOTA_EXCEEDED', `${id} out of quota`);
      return {
        providerUsed: id,
        glbBuffer: fakeGlb(),
        modelUsed: `${id}-model`,
        fallbackUsed: false,
        fallbackReason: null,
        stats: { vertices: 0, triangles: 0, byteSize: 16, format: 'glb' as const, width: 0, height: 0, depth: 0 },
      };
    },
    async generateViews() {
      p.viewCalls += 1;
      if (behavior !== 'ok') throw new ModelGenerationError('MODEL_FAILED', `${id} views unavailable`);
      return {
        providerUsed: id,
        modelUsed: `${id}-mv`,
        views: { back: Buffer.from('png') },
      };
    },
  };
  return p;
}

test('GPU provider orchestrator uses LocalGPU first and fails over automatically across RemoteWorker -> HuggingFaceSpace', async () => {
  // 1. LocalGPU healthy -> zero failover calls
  const localOk = makeMockProvider('local_gpu', 'ok');
  const remoteOk = makeMockProvider('remote_worker', 'ok');
  const hfOk = makeMockProvider('hf_space', 'ok');
  const orch1 = new GpuProviderOrchestrator(['local_gpu', 'remote_worker', 'hf_space'], [localOk, remoteOk, hfOk]);

  const res1 = await orch1.generate3D({ bgRemovedPng: Buffer.from('img') });
  assert.equal(res1.providerUsed, 'local_gpu');
  assert.equal(res1.fallbackUsed, false);
  assert.equal(res1.failoverTrail.length, 0);
  assert.equal(localOk.calls, 1);
  assert.equal(remoteOk.calls, 0);
  assert.equal(hfOk.calls, 0);

  // 2. LocalGPU down -> fails over to RemoteWorker
  const localDown = makeMockProvider('local_gpu', 'down');
  const remoteBackup = makeMockProvider('remote_worker', 'ok');
  const hfBackup = makeMockProvider('hf_space', 'ok');
  const events: string[] = [];
  const orch2 = new GpuProviderOrchestrator(['local_gpu', 'remote_worker', 'hf_space'], [localDown, remoteBackup, hfBackup]);

  const res2 = await orch2.generate3D(
    { bgRemovedPng: Buffer.from('img') },
    { onFailover: (from, to) => events.push(`${from}->${to}`) },
  );
  assert.equal(res2.providerUsed, 'remote_worker');
  assert.equal(res2.fallbackUsed, true);
  assert.deepEqual(events, ['local_gpu->remote_worker']);
  assert.equal(hfBackup.calls, 0);

  // 3. LocalGPU down + RemoteWorker out of quota -> fails over to HuggingFaceSpace
  const remoteQuota = makeMockProvider('remote_worker', 'quota');
  const hfLast = makeMockProvider('hf_space', 'ok');
  const orch3 = new GpuProviderOrchestrator(['local_gpu', 'remote_worker', 'hf_space'], [localDown, remoteQuota, hfLast]);

  const res3 = await orch3.generate3D({ bgRemovedPng: Buffer.from('img') });
  assert.equal(res3.providerUsed, 'hf_space');
  assert.equal(res3.fallbackUsed, true);
  assert.equal(res3.failoverTrail.length, 2);

  // 4. generateViews also fails over cleanly
  const viewRes = await orch3.generateViews({ sourcePng: Buffer.from('img'), slots: ['back'] });
  assert.equal(viewRes.providerUsed, 'hf_space');
  assert.ok(viewRes.views.back);

  // 5. Custom order respected
  const orchCustom = new GpuProviderOrchestrator(['hf_space', 'remote_worker', 'local_gpu'], [localOk, remoteOk, hfLast]);
  const resCustom = await orchCustom.generate3D({ bgRemovedPng: Buffer.from('img') });
  assert.equal(resCustom.providerUsed, 'hf_space');
});

test('RemoteWorker endpoint validation enforces HTTPS for external hosts and allows localhost HTTP', () => {
  assert.equal(validateWorkerEndpoint('https://demo.modal.run', { allowLocalHttp: true }).ok, true);
  assert.equal(validateWorkerEndpoint('http://127.0.0.1:8000', { allowLocalHttp: true }).ok, true);
  assert.equal(validateWorkerEndpoint('http://localhost:8000', { allowLocalHttp: true }).ok, true);
  assert.equal(validateWorkerEndpoint('http://evil.example.com:8000', { allowLocalHttp: true }).ok, false);
  assert.equal(validateWorkerEndpoint('http://127.0.0.1:8000', { allowLocalHttp: false }).ok, false);
  assert.equal(validateWorkerEndpoint('ftp://example.com', { allowLocalHttp: true }).ok, false);
});

test('Owner role bypasses daily limits and rate-limit throttles while public users stay limited', async () => {
  const baseCfg = loadServerConfig();
  const cfg = {
    ...baseCfg,
    supabaseUrl: null,
    supabaseServiceRoleKey: null,
    ownerEmails: ['owner@forma3d.dev'],
  };
  const store = new PlatformStore(cfg);

  const ownerSignup = await store.signup('owner@forma3d.dev', 'StrongPass123!', 'Owner');
  const userSignup = await store.signup('visitor@example.com', 'StrongPass123!', 'Visitor');
  assert.equal(ownerSignup.user?.role, 'owner');
  assert.equal(userSignup.user?.role, 'user');

  const decodedOwner = verifySessionToken(signSessionToken(ownerSignup.user!));
  const decodedUser = verifySessionToken(signSessionToken(userSignup.user!));
  assert.equal(decodedOwner?.role, 'owner');
  assert.equal(decodedUser?.role, 'user');

  // Owner bypasses daily limit (> 20 requests allowed)
  const quotas = new QuotaManager();
  for (let i = 0; i < USER_DAILY_LIMITS.imageTo3D + 10; i++) {
    const res = quotas.consumeUserAction(ownerSignup.user!.id, 'imageTo3D', { isOwner: true });
    assert.equal(res.ok, true);
    assert.equal(res.ownerBypass, true);
  }

  // Public user hits daily limit strictly at USER_DAILY_LIMITS.imageTo3D
  for (let i = 0; i < USER_DAILY_LIMITS.imageTo3D; i++) {
    assert.equal(quotas.consumeUserAction(userSignup.user!.id, 'imageTo3D', { isOwner: false }).ok, true);
  }
  assert.equal(quotas.consumeUserAction(userSignup.user!.id, 'imageTo3D', { isOwner: false }).ok, false);

  // Owner bypasses rate-limit throttle; public user gets throttled
  const limiter = new SlidingRateLimiter(2, 60_000, 2, 60_000);
  for (let i = 0; i < 10; i++) {
    assert.equal(limiter.check('owner_ip', 1_000, { isOwner: true }).allowed, true);
  }
  assert.equal(limiter.check('public_ip', 1_000, { isOwner: false }).allowed, true);
  assert.equal(limiter.check('public_ip', 1_000, { isOwner: false }).allowed, true);
  assert.equal(limiter.check('public_ip', 1_000, { isOwner: false }).allowed, false);
});

test('Local GPU VRAM docs and one-command setup scripts exist and cover all models', () => {
  const docText = fs.readFileSync('docs/LOCAL_GPU_SETUP.md', 'utf8');
  assert.match(docText, /TripoSR/);
  assert.match(docText, /InstantMesh/);
  assert.match(docText, /zero123plus/i);
  assert.match(docText, /MV-Adapter/i);
  assert.match(docText, /Era3D/i);
  assert.match(docText, /Hunyuan3D-2mv/i);
  assert.match(docText, /VRAM/);
  assert.match(docText, /Disk Space/);

  assert.equal(fs.existsSync('scripts/setup-local-gpu.sh'), true);
  assert.equal(fs.existsSync('scripts/setup-local-gpu.ps1'), true);
  const sh = fs.readFileSync('scripts/setup-local-gpu.sh', 'utf8');
  assert.match(sh, /local_gpu_worker\.py/);
  assert.match(sh, /\/generate-3d/);
  assert.match(sh, /\/generate-views/);
});

test('Gradio caller resolves InstantMesh pipeline cleanly and prefers .glb over .obj', () => {
  // Exact endpoints reported by TencentARC/InstantMesh
  const instantMeshPlan = resolveGradioExecutionPlan([
    '/load_example',
    '/check_input_image',
    '/preprocess',
    '/generate_mvs',
    '/make3d',
  ]);
  assert.deepEqual(instantMeshPlan, { kind: 'instantmesh_pipeline' });

  const tripoPlan = resolveGradioExecutionPlan(['/check_input_image', '/preprocess', '/generate']);
  assert.deepEqual(tripoPlan, { kind: 'triposr_pipeline' });

  const singlePlan = resolveGradioExecutionPlan(['/predict']);
  assert.deepEqual(singlePlan, { kind: 'single_endpoint', endpoint: '/predict' });

  const unsupported = resolveGradioExecutionPlan(['/load_example', '/check_input_image']);
  assert.equal(unsupported.kind, 'unsupported');

  // InstantMesh /make3d returns [OBJ, GLB] — must always select GLB
  const picked = extractGlbUrlFromGradioData([
    { url: 'https://tencentarc-instantmesh.hf.space/file=/tmp/out.obj', orig_name: 'out.obj' },
    { url: 'https://tencentarc-instantmesh.hf.space/file=/tmp/out.glb', orig_name: 'out.glb' },
  ]);
  assert.equal(picked, 'https://tencentarc-instantmesh.hf.space/file=/tmp/out.glb');
});

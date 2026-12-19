import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import fs from 'fs/promises';
import type { Server } from 'http';
import sharp from 'sharp';
import { createApiApp } from '../server.ts';
import type { ServerConfig } from '../server/config.ts';
import type { SingleModelCaller } from '../server/modelClient.ts';
import type { JobRecord } from '../src/shared/types.ts';

async function createSamplePngBuffer(): Promise<Buffer> {
  // Real 256x256 PNG with solid neutral studio background and high-contrast object
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320">
    <rect width="320" height="320" fill="#e8eaed"/>
    <ellipse cx="160" cy="175" rx="72" ry="96" fill="#2f3f58"/>
    <rect x="132" y="64" width="56" height="32" rx="6" fill="#52698a"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function makeMinimalValidGlb(): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20, 8);
  const chunk = Buffer.from('{"asset":{"version":"2.0"}} ', 'utf8');
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.writeUInt32LE(chunk.byteLength, 0);
  chunkHeader.writeUInt32LE(0x4e4f534a, 4);
  const total = Buffer.concat([header, chunkHeader, chunk]);
  total.writeUInt32LE(total.byteLength, 8);
  return total;
}

describe('E2E happy path & failure paths (mocked model caller)', () => {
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

  async function startTestServer(spaceCaller?: SingleModelCaller) {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forma3d-e2e-'));
    const config: ServerConfig = {
      port: 0,
      primaryModelSpace: 'mock/PrimarySpace',
      fallbackModelSpace: 'mock/FallbackSpace',
      multiviewModelChain: ['sudo-ai/zero123plus-v1.2'],
      hunyuanPaintEnabled: false,
      modelTimeoutMs: 5000,
      hfToken: null,
      supabaseUrl: null,
      supabaseServiceRoleKey: null,
      supabaseStorageBucket: 'models-glb',
      localStorageDir: tempDir,
      maxUploadBytes: 2 * 1024 * 1024,
      gpuProviderOrder: ['local_gpu', 'remote_worker', 'hf_space'],
      localGpuUrl: null,
      localGpuApiKey: null,
      remoteWorkerUrl: null,
      remoteWorkerToken: null,
      remoteWorkerKind: 'modal',
      ownerEmails: [],
      ownerApiKey: null,
    };
    const { app } = createApiApp({ config, spaceCaller });
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    return `http://127.0.0.1:${addr.port}`;
  }

  async function waitForTerminalJob(baseUrl: string, jobId: string): Promise<JobRecord> {
    for (let i = 0; i < 60; i++) {
      const res = await fetch(`${baseUrl}/api/jobs/${jobId}`);
      assert.equal(res.status, 200);
      const job = (await res.json()) as JobRecord;
      if (job.status === 'done' || job.status === 'failed') {
        return job;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`Timed out waiting for job ${jobId}`);
  }

  it('completes upload -> bg removal -> mocked model -> GLB download end-to-end', async () => {
    const calledSpaces: string[] = [];
    const baseUrl = await startTestServer(async (spaceName) => {
      calledSpaces.push(spaceName);
      return makeMinimalValidGlb();
    });

    const png = await createSamplePngBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'vase.png');
    form.append('model', 'triposr');

    const createRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'x-user-id': 'e2e_user_1' },
      body: form,
    });
    assert.equal(createRes.status, 202);
    const created = (await createRes.json()) as { jobId: string; status: string };
    assert.equal(created.status, 'queued');

    const done = await waitForTerminalJob(baseUrl, created.jobId);
    assert.equal(done.status, 'done');
    assert.equal(done.progress, 100);
    assert.equal(done.modelUsed, 'mock/PrimarySpace');
    assert.equal(done.fallbackUsed, false);
    assert.deepEqual(calledSpaces, ['mock/PrimarySpace']);
    assert.ok(done.bgRemovedUrl);
    assert.ok(done.resultUrl);

    const cutoutRes = await fetch(`${baseUrl}${done.bgRemovedUrl}`);
    assert.equal(cutoutRes.status, 200);
    assert.equal(cutoutRes.headers.get('content-type'), 'image/png');

    const glbRes = await fetch(`${baseUrl}${done.downloadUrl}`);
    assert.equal(glbRes.status, 200);
    assert.equal(glbRes.headers.get('content-type'), 'model/gltf-binary');
    assert.match(glbRes.headers.get('content-disposition') ?? '', /attachment/);
    const glbBuf = Buffer.from(await glbRes.arrayBuffer());
    assert.equal(glbBuf.readUInt32LE(0), 0x46546c67);
  });

  it('switches to fallback model Space when primary Space fails', async () => {
    const calledSpaces: string[] = [];
    const baseUrl = await startTestServer(async (spaceName) => {
      calledSpaces.push(spaceName);
      if (spaceName === 'mock/PrimarySpace') {
        throw new Error('503 Space temporarily unavailable');
      }
      return makeMinimalValidGlb();
    });

    const png = await createSamplePngBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'lamp.png');
    form.append('model', 'triposr');

    const createRes = await fetch(`${baseUrl}/api/jobs`, { method: 'POST', body: form });
    const { jobId } = (await createRes.json()) as { jobId: string };
    const done = await waitForTerminalJob(baseUrl, jobId);

    assert.equal(done.status, 'done');
    assert.equal(done.fallbackUsed, true);
    assert.equal(done.modelUsed, 'mock/FallbackSpace');
    assert.deepEqual(calledSpaces, ['mock/PrimarySpace', 'mock/FallbackSpace']);
  });

  it('returns friendly error message when Space quota is exceeded', async () => {
    const baseUrl = await startTestServer(async () => {
      throw new Error('ZeroGPU quota exceeded (429)');
    });

    const png = await createSamplePngBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'camera.png');
    form.append('model', 'triposr');

    const createRes = await fetch(`${baseUrl}/api/jobs`, { method: 'POST', body: form });
    const { jobId } = (await createRes.json()) as { jobId: string };
    const failed = await waitForTerminalJob(baseUrl, jobId);

    assert.equal(failed.status, 'failed');
    assert.equal(failed.errorCode, 'QUOTA_EXCEEDED');
    assert.match(failed.errorMessage ?? '', /try again later/i);
  });

  it('rejects invalid file headers with HTTP 400', async () => {
    const baseUrl = await startTestServer();
    const form = new FormData();
    form.append('image', new Blob(['not an image'], { type: 'image/png' }), 'fake.png');
    const res = await fetch(`${baseUrl}/api/jobs`, { method: 'POST', body: form });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { errorCode: string };
    assert.equal(body.errorCode, 'INVALID_FILE');
  });
});

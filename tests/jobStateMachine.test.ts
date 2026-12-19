import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  InvalidStateTransitionError,
  advanceJobProgress,
  canTransition,
  transitionJobStatus,
} from '../src/shared/jobStateMachine.ts';
import type { JobRecord } from '../src/shared/types.ts';

function createQueuedJob(): JobRecord {
  const now = new Date('2026-12-19T12:00:00.000Z').toISOString();
  return {
    id: 'job_test0001',
    userId: 'user_a',
    fileName: 'vase.png',
    status: 'queued',
    stage: 'queued',
    progress: 5,
    queuePosition: 0,
    requestedModel: 'triposr',
    modelUsed: null,
    primaryModel: 'stabilityai/TripoSR',
    fallbackModel: 'TencentARC/InstantMesh',
    fallbackUsed: false,
    fallbackReason: null,
    storageMode: 'local',
    originalUrl: null,
    bgRemovedUrl: null,
    resultUrl: null,
    downloadUrl: null,
    warnings: [],
    inspection: null,
    stats: null,
    errorCode: null,
    errorMessage: null,
    events: [{ at: now, stage: 'queued', message: 'Queued' }],
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    durationMs: null,
    foregroundCoverage: null,
  };
}

describe('jobStateMachine', () => {
  it('allows valid lifecycle transitions', () => {
    assert.equal(canTransition('queued', 'processing'), true);
    assert.equal(canTransition('queued', 'failed'), true);
    assert.equal(canTransition('processing', 'done'), true);
    assert.equal(canTransition('processing', 'failed'), true);

    const t0 = createQueuedJob();
    const t1 = transitionJobStatus(t0, 'processing', {
      stage: 'removing_background',
      progress: 30,
      now: new Date('2026-12-19T12:00:01.000Z'),
    });
    assert.equal(t1.status, 'processing');
    assert.equal(t1.progress, 30);

    const t2 = advanceJobProgress(t1, 'generating_model', 65, 'Calling Space');
    assert.equal(t2.progress, 65);

    // Progress must be monotonic (cannot step backward)
    const t2b = advanceJobProgress(t2, 'generating_model', 20, 'Still working');
    assert.equal(t2b.progress, 65);

    const t3 = transitionJobStatus(t2b, 'done', {
      resultUrl: '/api/storage/job_test0001/model.glb',
      now: new Date('2026-12-19T12:00:05.000Z'),
    });
    assert.equal(t3.status, 'done');
    assert.equal(t3.progress, 100);
    assert.equal(t3.durationMs, 5000);
    assert.ok(t3.completedAt);
  });

  it('rejects illegal transitions with InvalidStateTransitionError', () => {
    const queued = createQueuedJob();
    assert.throws(
      () => transitionJobStatus(queued, 'done'),
      InvalidStateTransitionError,
    );

    const processing = transitionJobStatus(queued, 'processing');
    const done = transitionJobStatus(processing, 'done');
    assert.throws(
      () => transitionJobStatus(done, 'queued'),
      InvalidStateTransitionError,
    );
    assert.throws(
      () => transitionJobStatus(done, 'processing'),
      InvalidStateTransitionError,
    );

    const failed = transitionJobStatus(queued, 'failed', {
      errorCode: 'INVALID_FILE',
      errorMessage: 'Bad file',
    });
    assert.throws(
      () => transitionJobStatus(failed, 'processing'),
      InvalidStateTransitionError,
    );
    assert.throws(
      () => transitionJobStatus(failed, 'done'),
      InvalidStateTransitionError,
    );
  });
});

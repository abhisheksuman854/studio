import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  runManagedChildProcess,
  withResourceAdmission,
  WORKLOAD_PROFILES,
  ResourceAdmissionError,
} from '../runtime/resource_admission.js';
import { getFeatureGate } from '../../web/product_views.js';

test('Sprint 6.2.5 - Child Lifecycle Termination Confirmation & Fail-Closed Capability', async (t) => {
  await t.test('runManagedChildProcess waits for confirmed close after SIGKILL before releasing reservation', async () => {
    const events: string[] = [];
    const mockCoord = {
      async acquire() {
        events.push('acquire');
        return {
          id: 'res_625_1',
          async release() {
            events.push('release');
          },
        };
      },
    };

    const fakeSpawn = (() => {
      const child = new EventEmitter() as any;
      child.pid = 999999;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = (sig: string) => {
        events.push(`kill:${sig}`);
        if (sig === 'SIGKILL') {
          setTimeout(() => {
            events.push('close');
            child.emit('close', null, 'SIGKILL');
          }, 40);
        }
      };
      return child;
    }) as any;

    await assert.rejects(
      () =>
        withResourceAdmission(
          mockCoord,
          WORKLOAD_PROFILES.VIDEO_COMPOSE,
          'owner_625_1',
          () =>
            runManagedChildProcess('fake', [], {
              timeoutMs: 40,
              killGraceMs: 40,
              sigkillConfirmMs: 500,
              spawnFn: fakeSpawn,
              useProcessGroup: false,
            }),
        ),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'JOB_TIMEOUT',
    );

    const closeIdx = events.indexOf('close');
    const releaseIdx = events.indexOf('release');
    assert.ok(events.includes('kill:SIGTERM'));
    assert.ok(events.includes('kill:SIGKILL'));
    assert.ok(closeIdx !== -1 && releaseIdx !== -1 && releaseIdx > closeIdx, `Expected release after close: ${events.join(',')}`);
  });

  await t.test('runManagedChildProcess returns TERMINATION_UNCONFIRMED and withholds silent release if process never closes', async () => {
    let released = false;
    const mockCoord = {
      async acquire() {
        return {
          id: 'res_625_2',
          async release() {
            released = true;
          },
        };
      },
    };

    const stubbornSpawn = (() => {
      const child = new EventEmitter() as any;
      child.pid = 999998;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {
        // Never emits close
      };
      return child;
    }) as any;

    await assert.rejects(
      () =>
        withResourceAdmission(
          mockCoord,
          WORKLOAD_PROFILES.VIDEO_COMPOSE,
          'owner_625_2',
          () =>
            runManagedChildProcess('fake', [], {
              timeoutMs: 30,
              killGraceMs: 30,
              sigkillConfirmMs: 40,
              spawnFn: stubbornSpawn,
              useProcessGroup: false,
            }),
        ),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'TERMINATION_UNCONFIRMED',
    );
    assert.equal(released, false);
  });

  await t.test('runManagedChildProcess handles normal exit before cancellation & exit during SIGTERM grace period', async () => {
    // 1. Normal exit before abort
    const ac1 = new AbortController();
    const res1 = await runManagedChildProcess(process.execPath, ['-e', 'console.log("fast")'], {
      timeoutMs: 3000,
      signal: ac1.signal,
    });
    ac1.abort(); // abort after close must be a no-op
    assert.equal(res1.stdout.trim(), 'fast');

    // 2. Exits during SIGTERM grace period
    const ac2 = new AbortController();
    setTimeout(() => ac2.abort(), 80);
    await assert.rejects(
      () =>
        runManagedChildProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
          timeoutMs: 5000,
          killGraceMs: 1500,
          signal: ac2.signal,
        }),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'JOB_CANCELLED',
    );
  });

  await t.test('Frontend getFeatureGate fail-closed states for partial/malformed/valid payloads', () => {
    // Malformed payload
    assert.equal(getFeatureGate({ bad: true }, 'localSdxlPortraitGeneration').allowed, false);
    assert.equal(getFeatureGate({ bad: true }, 'localSdxlPortraitGeneration').normalizedState, 'UNKNOWN');
    assert.equal(getFeatureGate({ bad: true }, 'characterLibrary').normalizedState, 'FALLBACK_AVAILABLE');

    // Partial payload (missing facialAnimation)
    const partial = { features: { characterLibrary: { status: 'AVAILABLE' } } };
    assert.equal(getFeatureGate(partial, 'characterLibrary').normalizedState, 'AVAILABLE');
    assert.equal(getFeatureGate(partial, 'facialAnimation').allowed, false);
    assert.equal(getFeatureGate(partial, 'facialAnimation').normalizedState, 'UNKNOWN');

    // Valid experimental facialAnimation
    const valid = {
      features: {
        facialAnimation: { status: 'AVAILABLE_WITH_LIMITATIONS', limitations: ['Experimental'] },
      },
    };
    assert.equal(getFeatureGate(valid, 'facialAnimation').normalizedState, 'EXPERIMENTAL');
  });
});

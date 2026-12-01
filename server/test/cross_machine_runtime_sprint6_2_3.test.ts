import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import http from 'node:http';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { resolvePythonRuntime, redactHomePath, type PythonRuntimeResolution } from '../runtime/python_runtime.js';
import {
  CapabilityService,
  evaluateCapabilitiesFromSnapshot,
  type HardwareProbeSnapshot,
} from '../runtime/capability_service.js';
import {
  withResourceAdmission,
  WORKLOAD_PROFILES,
  ResourceAdmissionError,
} from '../runtime/resource_admission.js';

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

function makePy(overrides: Partial<PythonRuntimeResolution> = {}): PythonRuntimeResolution {
  return {
    available: false,
    status: 'UNAVAILABLE',
    executablePath: null,
    redactedPath: null,
    version: null,
    arch: 'arm64',
    source: 'UNAVAILABLE',
    requiredModules: [],
    presentModules: [],
    missingModules: [],
    mpsAvailable: false,
    cudaAvailable: false,
    diagnosticReason: 'No compatible Python runtime found',
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<HardwareProbeSnapshot> = {}): HardwareProbeSnapshot {
  return {
    os: 'darwin',
    arch: 'arm64',
    cpuCores: 8,
    totalRamBytes: 8 * GB,
    availableRamBytes: 3 * GB,
    swapUsedBytes: 512 * MB,
    freeDiskBytes: 20 * GB,
    modelCacheFreeDiskBytes: 20 * GB,
    ffmpegAvailable: true,
    ffmpegVersion: 'ffmpeg version 8.1.1',
    motionPython: makePy(),
    sdxlPython: makePy(),
    sdxlWeightsPresent: false,
    sdxlLicencePresent: false,
    appleVisionAvailable: true,
    neuralWeightsPresent: false,
    neuralLicenceCleared: false,
    neuralImplemented: false,
    activeHeavyReservations: 0,
    ...overrides,
  };
}

test('Sprint 6.2.3 - Cross-Machine Hardware Simulation & Runtime Contracts', async (t) => {
  await t.test('Profile A: Standard Apple Silicon (8GB, FFmpeg, no Python ML, no weights)', () => {
    const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(), '2026-12-01T00:00:00Z');
    assert.equal(caps.features.characterLibrary.status, 'AVAILABLE');
    assert.equal(caps.features.vectorCharacterGeneration.status, 'AVAILABLE');
    assert.equal(caps.features.kineticPortraiture.status, 'AVAILABLE');
    assert.equal(caps.features.videoExport.status, 'AVAILABLE');
    assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_HARDWARE');
    assert.equal(caps.features.neuralPortraitAnimation.status, 'UNAVAILABLE_HARDWARE');
  });

  await t.test('Profile B: Enhanced Apple Silicon (18GB, MPS, Python available, weights absent)', () => {
    const py = makePy({
      available: true,
      status: 'AVAILABLE',
      executablePath: '/usr/local/bin/python3',
      redactedPath: '/usr/local/bin/python3',
      version: '3.10.6',
      source: 'PLATFORM_DISCOVERY',
      mpsAvailable: true,
    });
    const caps = evaluateCapabilitiesFromSnapshot(
      makeSnapshot({
        totalRamBytes: 18 * GB,
        availableRamBytes: 10 * GB,
        motionPython: py,
        sdxlPython: py,
        sdxlWeightsPresent: false,
        neuralWeightsPresent: false,
      }),
      '2026-12-01T00:00:00Z',
    );
    assert.equal(caps.host.mpsAvailable, true);
    assert.equal(caps.features.characterLibrary.status, 'AVAILABLE');
    assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_MODEL');
    assert.notEqual(caps.features.neuralPortraitAnimation.status, 'AVAILABLE');
  });

  await t.test('Profile C: NVIDIA CUDA (Linux, CUDA available, deps & weights absent)', () => {
    const pyNoMods = makePy({
      available: false,
      status: 'MISSING_MODULES',
      version: '3.10.12',
      arch: 'x86_64',
      source: 'PLATFORM_DISCOVERY',
      missingModules: ['diffusers'],
      cudaAvailable: true,
      diagnosticReason: 'Python 3.10.12 missing modules: diffusers',
    });
    const caps = evaluateCapabilitiesFromSnapshot(
      makeSnapshot({
        os: 'linux',
        arch: 'x86_64',
        totalRamBytes: 16 * GB,
        availableRamBytes: 10 * GB,
        appleVisionAvailable: false,
        motionPython: pyNoMods,
        sdxlPython: pyNoMods,
      }),
      '2026-12-01T00:00:00Z',
    );
    assert.equal(caps.host.cudaAvailable, true);
    assert.equal(caps.features.kineticPortraiture.status, 'AVAILABLE');
    assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_DEPENDENCY');
    assert.equal(caps.features.facialAnimation.status, 'UNAVAILABLE_HARDWARE');
    assert.equal(caps.features.neuralPortraitAnimation.status, 'NOT_IMPLEMENTED');
  });

  await t.test('Profile D: CPU-only system (8GB RAM, no MPS/CUDA, FFmpeg available)', () => {
    const caps = evaluateCapabilitiesFromSnapshot(
      makeSnapshot({
        os: 'linux',
        arch: 'x86_64',
        totalRamBytes: 8 * GB,
        appleVisionAvailable: false,
      }),
      '2026-12-01T00:00:00Z',
    );
    assert.deepEqual(caps.host.gpuBackends, ['cpu']);
    assert.equal(caps.features.videoComposition.status, 'AVAILABLE');
    assert.equal(caps.features.videoExport.status, 'AVAILABLE');
    assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_HARDWARE');
    assert.equal(caps.features.neuralPortraitAnimation.status, 'UNAVAILABLE_HARDWARE');
  });

  await t.test('Profile E: Resource-constrained system (low memory, low disk, active heavy workload)', () => {
    const py = makePy({ available: true, status: 'AVAILABLE', version: '3.10.6', source: 'PLATFORM_DISCOVERY' });
    const caps = evaluateCapabilitiesFromSnapshot(
      makeSnapshot({
        totalRamBytes: 16 * GB,
        availableRamBytes: 200 * MB,
        freeDiskBytes: 300 * MB,
        motionPython: py,
        sdxlPython: py,
        sdxlWeightsPresent: true,
        sdxlLicencePresent: true,
        activeHeavyReservations: 1,
      }),
      '2026-12-01T00:00:00Z',
    );
    assert.equal(caps.features.characterLibrary.status, 'AVAILABLE');
    assert.equal(caps.features.motionGeneration.status, 'UNAVAILABLE_RESOURCE');
    assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_RESOURCE');
    assert.equal(caps.features.videoExport.status, 'UNAVAILABLE_RESOURCE');
  });

  await t.test('FFmpeg unavailable & Licence metadata missing contracts', () => {
    const py = makePy({ available: true, status: 'AVAILABLE', version: '3.10.6', source: 'PLATFORM_DISCOVERY', mpsAvailable: true });
    const caps = evaluateCapabilitiesFromSnapshot(
      makeSnapshot({
        totalRamBytes: 16 * GB,
        availableRamBytes: 8 * GB,
        ffmpegAvailable: false,
        ffmpegVersion: null,
        sdxlPython: py,
        sdxlWeightsPresent: true,
        sdxlLicencePresent: false,
        neuralImplemented: true,
        neuralWeightsPresent: true,
        neuralLicenceCleared: false,
      }),
      '2026-12-01T00:00:00Z',
    );
    assert.equal(caps.features.videoExport.status, 'UNAVAILABLE_DEPENDENCY');
    assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_LICENCE');
    assert.equal(caps.features.neuralPortraitAnimation.status, 'UNAVAILABLE_LICENCE');
  });

  await t.test('Python resolver handles missing executable and redacts home paths', async () => {
    const res = await resolvePythonRuntime({
      requiredModules: ['nonexistent_module_xyz_123'],
      env: { AURAVO_PYTHON_BIN: '/nonexistent/python_xyz', PATH: '' },
      cwd: '/nonexistent_cwd_xyz',
      timeoutMs: 1000,
    });
    assert.equal(res.available, false);
    assert.equal(redactHomePath(`${os.homedir()}/secret/bin/python`), '~/secret/bin/python');
  });

  await t.test('CapabilityService caching, refresh, and /api/capabilities HTTP contract + error redaction', async () => {
    let calls = 0;
    const svc = new CapabilityService({
      ttlMs: 60_000,
      probeFn: async () => {
        calls++;
        return makeSnapshot();
      },
    });
    const db = openDb(':memory:');
    const app = createApp(db, { providers: { capabilityService: svc } });
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as any).port;

    try {
      const r1 = await fetch(`http://127.0.0.1:${port}/api/capabilities`);
      assert.equal(r1.status, 200);
      const b1 = await r1.json();
      assert.equal(b1.cached, false);
      assert.equal(calls, 1);

      const r2 = await fetch(`http://127.0.0.1:${port}/api/capabilities`);
      const b2 = await r2.json();
      assert.equal(b2.cached, true);
      assert.equal(calls, 1);

      const r3 = await fetch(`http://127.0.0.1:${port}/api/capabilities?refresh=1`);
      const b3 = await r3.json();
      assert.equal(b3.cached, false);
      assert.equal(calls, 2);

      // Probe failure does not leak stack traces
      const failSvc = new CapabilityService({
        probeFn: async () => {
          throw new Error('/Users/secret/internal_stack_leak');
        },
      });
      const failApp = createApp(db, { providers: { capabilityService: failSvc } });
      const failSrv = http.createServer(failApp);
      await new Promise<void>((r) => failSrv.listen(0, '127.0.0.1', r));
      const failPort = (failSrv.address() as any).port;
      try {
        const rf = await fetch(`http://127.0.0.1:${failPort}/api/capabilities`);
        assert.equal(rf.status, 503);
        const bf = await rf.json();
        assert.equal(bf.error, 'CAPABILITY_PROBE_FAILED');
        assert.equal(JSON.stringify(bf).includes('/Users/secret'), false);
      } finally {
        failSrv.close();
      }
    } finally {
      server.close();
      db.close();
    }
  });

  await t.test('ResourceAdmission enforces hardware/headroom & releases reservations on failure/cancellation', async () => {
    let released = 0;
    const mockCoord = {
      async acquire(_rt: string, _owner: string) {
        return {
          id: 'res_1',
          async release() {
            released++;
          },
        };
      },
    };

    // Insufficient hardware
    await assert.rejects(
      () =>
        withResourceAdmission(
          mockCoord,
          WORKLOAD_PROFILES.SDXL,
          'owner1',
          async () => 'ok',
          { hostMetrics: { totalRamBytes: 8 * GB, availableRamBytes: 4 * GB, freeDiskBytes: 20 * GB } },
        ),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'INSUFFICIENT_HARDWARE',
    );

    // Temporary resource pressure
    await assert.rejects(
      () =>
        withResourceAdmission(
          mockCoord,
          WORKLOAD_PROFILES.MOTION_2D,
          'owner2',
          async () => 'ok',
          {
            enforceHeadroom: true,
            hostMetrics: { totalRamBytes: 8 * GB, availableRamBytes: 200 * MB, freeDiskBytes: 20 * GB },
          },
        ),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'TEMPORARY_RESOURCE_PRESSURE',
    );

    // Reservation released on runtime failure
    await assert.rejects(
      () =>
        withResourceAdmission(mockCoord, WORKLOAD_PROFILES.VIDEO_COMPOSE, 'owner3', async () => {
          throw new Error('boom');
        }),
      /boom/,
    );
    assert.equal(released, 1);

    // Cancellation error mapping
    const cancelCoord = {
      async acquire() {
        throw new Error('CANCELLED_BY_USER');
      },
    };
    await assert.rejects(
      () => withResourceAdmission(cancelCoord, WORKLOAD_PROFILES.VIDEO_COMPOSE, 'owner4', async () => 'ok'),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'JOB_CANCELLED',
    );
  });
});

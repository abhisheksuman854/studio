import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../db.js';
import { CharacterGeneratorProvider } from '../providers/character_gen.js';
import { KineticPortraitureProvider } from '../providers/kinetic_portraiture.js';
import { LivingCharacterProvider } from '../providers/living_character.js';
import {
  runManagedChildProcess,
  ResourceAdmissionError,
  withResourceAdmission,
  WORKLOAD_PROFILES,
} from '../runtime/resource_admission.js';
import {
  inspectSdxlCacheDirectory,
  evaluateCapabilitiesFromSnapshot,
} from '../runtime/capability_service.js';
import { getFeatureGate } from '../../web/product_views.js';

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

test('Sprint 6.2.4 - Runtime Admission Hardening, Child Lifecycle & SDXL Verification', async (t) => {
  await t.test('CharacterGeneratorProvider acquires admission for SDXL preview and releases on failure', async () => {
    const db = openDb(':memory:');
    let acquired = 0;
    let released = 0;
    const mockCoord = {
      async acquire(resourceType: string) {
        acquired++;
        assert.equal(resourceType, 'SDXL');
        return {
          id: 'res_sdxl_1',
          async release() {
            released++;
          },
        };
      },
    };
    const verifiedSdxlMock = async () => ({
      manifestLoaded: true,
      manifestPath: 'mock',
      sdxlBase: {} as any,
      sdxlLightning: {} as any,
      fileStatus: 'PRESENT' as const,
      hashStatus: 'VERIFIED' as const,
      provenanceStatus: 'VERIFIED' as const,
      licenceStatus: 'VERIFIED' as const,
      commercialCleared: true,
      commercialReviewStatus: 'CLEARED' as const,
      licenceIdentifier: 'CreativeML Open RAIL++-M',
      usageRestrictions: [],
      allGatesCleared: true,
      failureReasons: [],
    });
    const healthyHostMetrics = {
      totalRamBytes: 18 * GB,
      availableRamBytes: 12 * GB,
      freeDiskBytes: 50 * GB,
    };
    const provider = new CharacterGeneratorProvider(db, mockCoord, {
      verifySdxlFn: verifiedSdxlMock,
      hostMetrics: healthyHostMetrics,
      executeSdxlFn: async () => ({ ok: false, error: 'Simulated Python runtime unavailability' }),
    });
    const prevNodeEnv = process.env.NODE_ENV;
    const prevPy = process.env.AURAVO_PYTHON_BIN;
    process.env.NODE_ENV = 'production';
    process.env.AURAVO_PYTHON_BIN = '/nonexistent/python_sdxl_test';

    try {
      // Deterministic >=12GB & 12GB-available host: provenance/licence cleared in mock,
      // acquires SDXL coordinator slot, fails Python check, and releases cleanly.
      await assert.rejects(() =>
        provider.generatePortraitPreview({
          name: 'Test Hero',
          appearance: 'dark hair',
          clothingStyle: 'jacket',
        }),
      );
      assert.equal(acquired, 1);
      assert.equal(released, 1);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevPy === undefined) delete process.env.AURAVO_PYTHON_BIN;
      else process.env.AURAVO_PYTHON_BIN = prevPy;
      db.close();
    }
  });

  await t.test('KineticPortraitureProvider.renderSingleScene enforces admission externally', async () => {
    const db = openDb(':memory:');
    let acquired = 0;
    let released = 0;
    const mockCoord = {
      async acquire(resourceType: string) {
        acquired++;
        assert.equal(resourceType, 'CPU_VIDEO_RENDER');
        return {
          id: 'res_kin_1',
          async release() {
            released++;
          },
        };
      },
    };
    const kp = new KineticPortraitureProvider(db, mockCoord);
    await assert.rejects(() =>
      kp.renderSingleScene(
        { id: 's1', title: 'S1', cameraPreset: 'push_in', transition: 'cut', durationSec: 2 },
        '/nonexistent/portrait.png',
        'Aria',
        720,
        1280,
      ),
    );
    assert.equal(acquired, 1);
    assert.equal(released, 1);

    // External callers cannot pass skipAdmission to renderSingleScene
    await assert.rejects(() =>
      kp.renderSingleScene(
        { id: 's1', title: 'S1', cameraPreset: 'push_in', transition: 'cut', durationSec: 2 },
        '/nonexistent/portrait.png',
        'Aria',
        720,
        1280,
        'stage_matte',
        undefined,
      ),
    );
    assert.equal(acquired, 2);
    assert.equal(released, 2);
    db.close();
  });

  await t.test('LivingCharacterProvider.renderPreviewFrame enforces admission', async () => {
    const db = openDb(':memory:');
    let acquired = 0;
    let released = 0;
    const mockCoord = {
      async acquire(resourceType: string) {
        acquired++;
        assert.equal(resourceType, 'CPU_VIDEO_RENDER');
        return {
          id: 'res_liv_1',
          async release() {
            released++;
          },
        };
      },
    };
    const lc = new LivingCharacterProvider(db, mockCoord);
    const prevPy = process.env.AURAVO_PYTHON_BIN;
    process.env.AURAVO_PYTHON_BIN = '/nonexistent/python_living_test';
    try {
      await assert.rejects(() =>
        lc.renderPreviewFrame({ imageDiskPath: '/nonexistent/img.png' }),
      );
      assert.equal(acquired, 1);
      assert.equal(released, 1);
    } finally {
      if (prevPy === undefined) delete process.env.AURAVO_PYTHON_BIN;
      else process.env.AURAVO_PYTHON_BIN = prevPy;
      db.close();
    }
  });

  await t.test('withResourceAdmission rejects under low headroom before running work', async () => {
    let ran = false;
    await assert.rejects(
      () =>
        withResourceAdmission(
          null,
          WORKLOAD_PROFILES.MOTION_2D,
          'owner_headroom',
          async () => {
            ran = true;
            return 'ok';
          },
          {
            enforceHeadroom: true,
            hostMetrics: { totalRamBytes: 8 * GB, availableRamBytes: 150 * MB, freeDiskBytes: 20 * GB },
          },
        ),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'TEMPORARY_RESOURCE_PRESSURE',
    );
    assert.equal(ran, false);
  });

  await t.test('runManagedChildProcess: normal completion, spawn error, non-zero exit, timeout, cancellation & SIGKILL escalation', async () => {
    // 1. Normal completion
    const ok = await runManagedChildProcess(process.execPath, ['-e', 'console.log("hello")'], { timeoutMs: 3000 });
    assert.equal(ok.code, 0);
    assert.equal(ok.stdout.trim(), 'hello');

    // 2. Spawn failure
    await assert.rejects(
      () => runManagedChildProcess('/nonexistent/binary_xyz_624', [], { timeoutMs: 2000 }),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'RUNTIME_EXECUTION_FAILURE',
    );

    // 3. Non-zero exit
    await assert.rejects(
      () => runManagedChildProcess(process.execPath, ['-e', 'process.exit(3)'], { timeoutMs: 3000 }),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'RUNTIME_EXECUTION_FAILURE',
    );

    // 4. Timeout with SIGKILL escalation (process traps SIGTERM)
    await assert.rejects(
      () =>
        runManagedChildProcess(
          process.execPath,
          ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'],
          { timeoutMs: 120, killGraceMs: 150 },
        ),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'JOB_TIMEOUT',
    );

    // 5. Cancellation via AbortController
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);
    await assert.rejects(
      () =>
        runManagedChildProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
          timeoutMs: 5000,
          killGraceMs: 150,
          signal: ac.signal,
        }),
      (e: any) => e instanceof ResourceAdmissionError && e.code === 'JOB_CANCELLED',
    );
  });

  await t.test('SDXL model verification distinguishes VERIFIED, INCOMPLETE, NOT_FOUND, and UNVERIFIED licence', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_sdxl_test_'));
    try {
      // 1. Unrelated files only -> NOT_FOUND
      const unrelatedDir = path.join(tmpRoot, 'unrelated');
      fs.mkdirSync(unrelatedDir, { recursive: true });
      fs.writeFileSync(path.join(unrelatedDir, 'random.txt'), 'hello');
      const r1 = inspectSdxlCacheDirectory([unrelatedDir]);
      assert.equal(r1.modelStatus, 'NOT_FOUND');
      assert.equal(r1.weightsPresent, false);

      // 2. Incomplete (base only, no lightning) -> INCOMPLETE
      const incompleteDir = path.join(tmpRoot, 'incomplete');
      const baseSnap = path.join(incompleteDir, 'models--stabilityai--stable-diffusion-xl-base-1.0', 'snapshots', 'rev1');
      fs.mkdirSync(path.join(baseSnap, 'unet'), { recursive: true });
      fs.mkdirSync(path.join(baseSnap, 'vae'), { recursive: true });
      fs.writeFileSync(path.join(baseSnap, 'model_index.json'), '{}');
      const r2 = inspectSdxlCacheDirectory([incompleteDir]);
      assert.equal(r2.modelStatus, 'INCOMPLETE');
      assert.equal(r2.weightsPresent, false);

      // 3. Complete weights WITHOUT licence metadata -> VERIFIED + UNVERIFIED
      const lightSnap = path.join(incompleteDir, 'models--ByteDance--SDXL-Lightning', 'snapshots', 'rev1');
      fs.mkdirSync(lightSnap, { recursive: true });
      fs.writeFileSync(path.join(lightSnap, 'sdxl_lightning_4step_unet.safetensors'), 'ckpt');
      const r3 = inspectSdxlCacheDirectory([incompleteDir]);
      assert.equal(r3.modelStatus, 'VERIFIED');
      assert.equal(r3.licenceStatus, 'UNVERIFIED');

      // 4. Complete weights WITH licence metadata -> VERIFIED + RESTRICTED
      fs.writeFileSync(path.join(baseSnap, 'LICENSE.md'), 'CreativeML Open RAIL++-M');
      const r4 = inspectSdxlCacheDirectory([incompleteDir]);
      assert.equal(r4.modelStatus, 'VERIFIED');
      assert.equal(r4.licenceStatus, 'RESTRICTED');

      // Verify capability evaluator maps VERIFIED + UNVERIFIED -> UNAVAILABLE_LICENCE
      const capsUnverified = evaluateCapabilitiesFromSnapshot({
        os: 'darwin',
        arch: 'arm64',
        cpuCores: 8,
        totalRamBytes: 18 * GB,
        availableRamBytes: 10 * GB,
        swapUsedBytes: 0,
        freeDiskBytes: 20 * GB,
        modelCacheFreeDiskBytes: 20 * GB,
        ffmpegAvailable: true,
        ffmpegVersion: '8.1.1',
        motionPython: {
          available: true, status: 'AVAILABLE', executablePath: '/usr/bin/python3', redactedPath: '/usr/bin/python3',
          version: '3.10.6', arch: 'arm64', source: 'PLATFORM_DISCOVERY', requiredModules: [], presentModules: [],
          missingModules: [], mpsAvailable: true, cudaAvailable: false, diagnosticReason: 'ok',
        },
        sdxlPython: {
          available: true, status: 'AVAILABLE', executablePath: '/usr/bin/python3', redactedPath: '/usr/bin/python3',
          version: '3.10.6', arch: 'arm64', source: 'PLATFORM_DISCOVERY', requiredModules: [], presentModules: [],
          missingModules: [], mpsAvailable: true, cudaAvailable: false, diagnosticReason: 'ok',
        },
        sdxlWeightsPresent: true,
        sdxlLicencePresent: false,
        sdxlModelStatus: 'VERIFIED',
        sdxlLicenceStatus: 'UNVERIFIED',
        appleVisionAvailable: true,
        neuralWeightsPresent: false,
        neuralLicenceCleared: false,
        neuralImplemented: false,
      });
      assert.equal(capsUnverified.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_LICENCE');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  await t.test('Frontend getFeatureGate fails closed for optional expensive features on capability failure', () => {
    // Capability API failure (caps = null): safe core fallbacks stay available, optional expensive fail closed
    const charLibGate = getFeatureGate(null, 'characterLibrary');
    assert.equal(charLibGate.allowed, true);
    assert.equal(charLibGate.normalizedState, 'FALLBACK_AVAILABLE');

    const vecGate = getFeatureGate(null, 'vectorCharacterGeneration');
    assert.equal(vecGate.allowed, true);
    assert.equal(vecGate.normalizedState, 'FALLBACK_AVAILABLE');

    const sdxlUnknown = getFeatureGate(null, 'localSdxlPortraitGeneration');
    assert.equal(sdxlUnknown.allowed, false);
    assert.equal(sdxlUnknown.normalizedState, 'UNKNOWN');

    const facialUnknown = getFeatureGate(null, 'facialAnimation');
    assert.equal(facialUnknown.allowed, false);
    assert.equal(facialUnknown.normalizedState, 'UNKNOWN');

    const mockCaps = {
      features: {
        characterLibrary: { status: 'AVAILABLE' },
        localSdxlPortraitGeneration: { status: 'UNAVAILABLE_HARDWARE', reason: 'Need >= 12 GB RAM' },
        motionGeneration: { status: 'AVAILABLE_WITH_LIMITATIONS', limitations: ['2D kinematic only'] },
        videoExport: { status: 'AVAILABLE' },
        facialAnimation: { status: 'AVAILABLE_WITH_LIMITATIONS', limitations: ['Experimental only'] },
      },
    };
    assert.equal(getFeatureGate(mockCaps, 'characterLibrary').allowed, true);
    assert.equal(getFeatureGate(mockCaps, 'localSdxlPortraitGeneration').allowed, false);
    assert.equal(getFeatureGate(mockCaps, 'motionGeneration').allowed, true);
    assert.equal(getFeatureGate(mockCaps, 'videoExport').allowed, true);
    assert.equal(getFeatureGate(mockCaps, 'facialAnimation').allowed, true);
  });
});

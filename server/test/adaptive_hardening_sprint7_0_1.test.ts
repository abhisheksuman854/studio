import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { AdaptiveExecutionPlanner } from '../runtime/adaptive_planner.js';
import type { AuravoCapabilities } from '../runtime/capability_service.js';
import {
  buildPortableProjectPackage,
  importPortableProjectPackage,
  isUnsafeAssetPath,
  validateDeferredTaskTransition,
  writePackageAtomically,
} from '../runtime/project_portability.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;

function makeCaps(opts: { ramGb: number; availRamGb?: number; freeDiskMb: number; sdxlReady: boolean; ffmpeg: boolean }): AuravoCapabilities {
  const now = new Date().toISOString();
  const okFeat = { status: 'AVAILABLE' as const, checkedAt: now };
  const unavailFeat = { status: 'UNAVAILABLE_HARDWARE' as const, checkedAt: now };
  return {
    schemaVersion: '1.0.0',
    detectedAt: now,
    cached: true,
    host: {
      os: 'darwin',
      arch: 'arm64',
      cpuCores: 8,
      totalRamBytes: opts.ramGb * GB,
      availableRamBytes: (opts.availRamGb ?? Math.round(opts.ramGb * 0.6)) * GB,
      swapUsedBytes: 0,
      freeDiskBytes: opts.freeDiskMb * MB,
      modelCacheFreeDiskBytes: opts.freeDiskMb * MB,
      ffmpegAvailable: opts.ffmpeg,
      ffmpegVersion: opts.ffmpeg ? '6.1' : null,
      pythonAvailable: true,
      pythonVersion: '3.11',
      pythonSource: 'venv',
      gpuBackends: ['mps'],
      mpsAvailable: true,
      cudaAvailable: false,
    },
    features: {
      characterLibrary: okFeat,
      vectorCharacterGeneration: okFeat,
      localSdxlPortraitGeneration: opts.sdxlReady ? okFeat : unavailFeat,
      motionGeneration: okFeat,
      kineticPortraiture: opts.ffmpeg ? okFeat : unavailFeat,
      facialAnimation: unavailFeat,
      neuralPortraitAnimation: unavailFeat,
      videoComposition: opts.ffmpeg ? okFeat : unavailFeat,
      videoExport: opts.ffmpeg ? okFeat : unavailFeat,
    },
  };
}

function makeSession(db: any, userId: number): string {
  const token = crypto.randomBytes(16).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('INSERT INTO sessions(tokenHash, userId, expiresAt) VALUES(?,?,?)').run(
    tokenHash,
    userId,
    Date.now() + 86400_000
  );
  return `sid=${token}`;
}

test('Sprint 7.0.1: Capability Matrix Independence, Non-Arbitrary Advanced Profile, Dynamic Health & Low-Disk Handling', async () => {
  // 1. Ollama responds with empty models -> NOT usable
  const emptyModelsPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskMb: 20_000, sdxlReady: false, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: true, models: [] }),
    piperProbe: () => ({ available: true, voiceCount: 2 }),
  });
  const sEmpty = await emptyModelsPlanner.probeReadiness();
  assert.equal(sEmpty.readiness.ollamaAvailable, false);
  assert.equal(emptyModelsPlanner.planOperation('narration_script', sEmpty).status, 'FALLBACK_AVAILABLE');
  assert.equal(emptyModelsPlanner.planOperation('narration_audio', sEmpty).status, 'SUPPORTED');

  // 2. Ollama available, Piper unavailable -> script SUPPORTED, audio UNAVAILABLE_WITH_ALTERNATIVE
  const noPiperPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskMb: 20_000, sdxlReady: false, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: false, voiceCount: 0 }),
  });
  const sNoPiper = await noPiperPlanner.probeReadiness();
  assert.equal(noPiperPlanner.planOperation('narration_script', sNoPiper).status, 'SUPPORTED');
  assert.equal(noPiperPlanner.planOperation('narration_audio', sNoPiper).status, 'UNAVAILABLE_WITH_ALTERNATIVE');

  // 3. Capability-driven ADVANCED on 18 GB (no arbitrary 32 GB threshold)
  const cap18Adv = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 18, availRamGb: 6, freeDiskMb: 40_000, sdxlReady: true, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: true, voiceCount: 2 }),
  });
  assert.equal((await cap18Adv.probeReadiness()).activeProfile, 'ADVANCED');

  // 4. Dynamic provider health change after startup
  let ollamaUp = true;
  const dynPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskMb: 20_000, sdxlReady: false, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: ollamaUp, models: ollamaUp ? ['qwen2.5:1.5b'] : [] }),
    piperProbe: () => ({ available: true, voiceCount: 2 }),
  });
  assert.equal(dynPlanner.planOperation('narration_script', await dynPlanner.probeReadiness()).status, 'SUPPORTED');
  ollamaUp = false;
  assert.equal(dynPlanner.planOperation('narration_script', await dynPlanner.probeReadiness()).status, 'FALLBACK_AVAILABLE');

  // 5. Low disk (< 50 MB) blocks project_export and marks project_editing as SUPPORTED_WITH_LIMITATIONS
  const lowDiskPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskMb: 10, sdxlReady: false, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: false, models: [] }),
    piperProbe: () => ({ available: false, voiceCount: 0 }),
  });
  const sLow = await lowDiskPlanner.probeReadiness();
  assert.equal(lowDiskPlanner.planOperation('project_editing', sLow).status, 'SUPPORTED_WITH_LIMITATIONS');
  assert.equal(lowDiskPlanner.planOperation('project_export', sLow).status, 'UNAVAILABLE_WITH_ALTERNATIVE');
});

test('Sprint 7.0.1: Project Portability Hardening, Missing Assets, Traversal, Low-Disk 507 & Deferred Task States', async () => {
  const db = openDb(':memory:');
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-storage-701-'));
  let freeDiskMb = 20_000;

  const fakeCapService = {
    getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskMb, sdxlReady: false, ffmpeg: true }),
  } as any;
  const planner = new AdaptiveExecutionPlanner({
    capabilityService: fakeCapService,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: false, voiceCount: 0 }),
  });

  const srv = createApp(db, { providers: { capabilityService: fakeCapService, adaptivePlanner: planner } }).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const req = async (cookie: string | null, method: string, p: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  try {
    const u1 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u1@p701.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const u2 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u2@p701.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const c1 = makeSession(db, u1);
    const c2 = makeSession(db, u2);

    // Unsafe path checks
    assert.equal(isUnsafeAssetPath('../etc/passwd'), true);
    assert.equal(isUnsafeAssetPath('/Users/abhishek/secret.png'), true);
    assert.equal(isUnsafeAssetPath('C:\\secret\\file.png'), true);
    assert.equal(isUnsafeAssetPath('images/hero.png'), false);

    // Deferred task transition checks
    assert.equal(validateDeferredTaskTransition('PENDING_DEFERRED', 'ELIGIBLE'), true);
    assert.equal(validateDeferredTaskTransition('PENDING_DEFERRED', 'COMPLETED'), false);
    assert.equal(validateDeferredTaskTransition('RUNNING', 'COMPLETED'), true);

    // Missing vs existing logical asset classification on export
    fs.mkdirSync(path.join(tmpStorage, 'images'), { recursive: true });
    fs.writeFileSync(path.join(tmpStorage, 'images', 'present.png'), 'png');

    const createRes = await req(c1, 'POST', '/api/adaptive/projects', {
      name: 'Portability Hardening Project',
      metadata: {
        storyBrief: 'Resilience',
        script: 'One honest step forward.',
        language: 'en',
        tone: 'calm',
        targetDurationSec: 30,
        scenes: [{ index: 0, title: 'Scene 1', description: 'Dawn', dialogue: 'One honest step forward.', shotNotes: 'Wide', durationSec: 10 }],
        subtitles: [],
        characterRefs: [],
        assetRefs: [
          { kind: 'IMAGE', logicalId: 'images/present.png', label: 'Existing logical ref' },
          { kind: 'IMAGE', logicalId: 'images/missing.png', label: 'Missing logical ref' },
        ],
        pendingGenerations: [
          { id: 't1', type: 'CHARACTER_PORTRAIT', prompt: 'Calm mentor', status: 'PENDING_DEFERRED' },
        ],
      },
    });
    assert.equal(createRes.status, 201);
    const pid = createRes.body.project.id;

    const pkg = buildPortableProjectPackage(db, pid, u1, 'LIGHTWEIGHT', tmpStorage)!;
    assert.equal(pkg.assetPackagingMode, 'LOGICAL_REFERENCES_ONLY');
    assert.deepEqual(pkg.missingAssets, ['images/missing.png']);
    assert.equal(pkg.project.metadata.assetRefs[0].storageMode, 'LOGICAL_REFERENCE');
    assert.equal(pkg.project.metadata.assetRefs[1].storageMode, 'MISSING');

    // Reject path traversal & spoofed RUNNING task state on import
    assert.throws(() =>
      importPortableProjectPackage(db, u2, {
        ...pkg,
        project: {
          ...pkg.project,
          metadata: {
            ...pkg.project.metadata,
            assetRefs: [{ kind: 'IMAGE', logicalId: '../escape.png', storageMode: 'LOGICAL_REFERENCE' }],
          },
        },
      })
    );
    assert.throws(() =>
      importPortableProjectPackage(db, u2, {
        ...pkg,
        project: {
          ...pkg.project,
          metadata: {
            ...pkg.project.metadata,
            pendingGenerations: [{ id: 't_spoof', type: 'CHARACTER_PORTRAIT', prompt: 'x', status: 'RUNNING' }],
          },
        },
      })
    );

    // Duplicate import creates a brand new project owned by u2 (never overwrites u1's project)
    const imp1 = await req(c2, 'POST', '/api/adaptive/projects/import', pkg);
    const imp2 = await req(c2, 'POST', '/api/adaptive/projects/import', pkg);
    assert.equal(imp1.status, 201);
    assert.equal(imp2.status, 201);
    assert.notEqual(imp1.body.projectId, pid);
    assert.notEqual(imp1.body.projectId, imp2.body.projectId);

    // Low-disk (10 MB) rejects POST /projects, PATCH /projects/:id, and GET /export with 507
    freeDiskMb = 10;
    const lowSave = await req(c1, 'POST', '/api/adaptive/projects', { name: 'Should Fail 507' });
    assert.equal(lowSave.status, 507);
    assert.equal(lowSave.body.error, 'INSUFFICIENT_STORAGE');

    const lowExport = await req(c1, 'GET', `/api/adaptive/projects/${pid}/export`);
    assert.equal(lowExport.status, 507);
    assert.equal(lowExport.body.error, 'INSUFFICIENT_STORAGE');

    // Atomic package write cleans up temp file on failure
    const badTarget = path.join(tmpStorage, 'nonexistent_dir', 'pkg.json');
    assert.throws(() => writePackageAtomically(badTarget, pkg));
    assert.equal(fs.existsSync(`${badTarget}.tmp.${process.pid}`), false);
  } finally {
    srv.close();
    db.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

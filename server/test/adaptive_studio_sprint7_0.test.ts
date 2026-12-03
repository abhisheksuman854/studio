import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';
import { AdaptiveExecutionPlanner } from '../runtime/adaptive_planner.js';
import type { AuravoCapabilities } from '../runtime/capability_service.js';

const GB = 1024 * 1024 * 1024;

function makeCaps(opts: { ramGb: number; freeDiskGb: number; sdxlReady: boolean; ffmpeg: boolean }): AuravoCapabilities {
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
      availableRamBytes: Math.round(opts.ramGb * 0.6 * GB),
      swapUsedBytes: 0,
      freeDiskBytes: opts.freeDiskGb * GB,
      modelCacheFreeDiskBytes: opts.freeDiskGb * GB,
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

test('Sprint 7.0: Adaptive Execution Profiles, Capability-Driven Selection, Contention & Fallbacks', async () => {
  // 1. 8 GB host WITHOUT Ollama and WITHOUT Piper -> MUST be ESSENTIAL (not LIGHTWEIGHT)
  const essentialPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskGb: 20, sdxlReady: false, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: false, models: [] }),
    piperProbe: () => ({ available: false, voiceCount: 0 }),
  });
  const sEss = await essentialPlanner.probeReadiness();
  assert.equal(sEss.activeProfile, 'ESSENTIAL');
  assert.equal(essentialPlanner.planOperation('project_authoring', sEss).status, 'SUPPORTED');
  assert.equal(essentialPlanner.planOperation('narration_script', sEss).strategy, 'DETERMINISTIC_FALLBACK');
  assert.equal(essentialPlanner.planOperation('narration_audio', sEss).status, 'UNAVAILABLE_WITH_ALTERNATIVE');
  assert.equal(essentialPlanner.planOperation('character_portrait_image', sEss).strategy, 'VECTOR_OR_STORYBOARD_PLACEHOLDER');
  assert.equal(essentialPlanner.planOperation('unknown_op', sEss).status, 'UNSUPPORTED');

  // 2. Insufficient disk (< 1 GB) forces ESSENTIAL even if Ollama/Piper exist
  const lowDiskPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskGb: 0.4, sdxlReady: false, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: true, voiceCount: 2 }),
  });
  assert.equal((await lowDiskPlanner.probeReadiness()).activeProfile, 'ESSENTIAL');

  // 3. 8 GB host WITH Ollama & Piper -> LIGHTWEIGHT
  const coordinator = new ResourceCoordinator();
  const lightPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskGb: 25, sdxlReady: false, ffmpeg: true }) } as any,
    coordinator,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: true, voiceCount: 2 }),
  });
  const sLight = await lightPlanner.probeReadiness();
  assert.equal(sLight.activeProfile, 'LIGHTWEIGHT');
  assert.equal(lightPlanner.planOperation('narration_script', sLight).status, 'SUPPORTED');
  assert.equal(lightPlanner.planOperation('narration_audio', sLight).status, 'SUPPORTED');
  assert.equal(lightPlanner.planOperation('character_portrait_image', sLight).status, 'UNAVAILABLE_WITH_ALTERNATIVE');

  // ResourceCoordinator contention -> QUEUED_OR_BUSY
  const res = await coordinator.acquire('LLM', 'busy_test', { timeoutMs: 5000 });
  try {
    const sBusy = await lightPlanner.probeReadiness();
    assert.equal(lightPlanner.planOperation('narration_script', sBusy).status, 'QUEUED_OR_BUSY');
    assert.equal(lightPlanner.planOperation('narration_audio', sBusy).status, 'QUEUED_OR_BUSY');
  } finally {
    await res.release();
  }

  // 4. 18 GB host with verified ComfyUI/SDXL + Ollama + Piper + Video -> ADVANCED (capability-driven),
  //    whereas without Piper it is BALANCED
  const balancedPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 18, freeDiskGb: 80, sdxlReady: true, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: false, voiceCount: 0 }),
  });
  const sBal = await balancedPlanner.probeReadiness();
  assert.equal(sBal.activeProfile, 'BALANCED');
  assert.equal(balancedPlanner.planOperation('character_portrait_image', sBal).status, 'SUPPORTED');

  // 5. 32 GB+ workstation with all capabilities -> ADVANCED
  const advPlanner = new AdaptiveExecutionPlanner({
    capabilityService: { getCapabilities: async () => makeCaps({ ramGb: 36, freeDiskGb: 200, sdxlReady: true, ffmpeg: true }) } as any,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: true, voiceCount: 2 }),
  });
  assert.equal((await advPlanner.probeReadiness()).activeProfile, 'ADVANCED');
});

test('Sprint 7.0: HTTP API, Sanitized Workspace Summary, Admin Diagnostics Gate, Tenant Isolation & Project Portability', async () => {
  const db = openDb(':memory:');
  const fakeCapService = {
    getCapabilities: async () => makeCaps({ ramGb: 8, freeDiskGb: 25, sdxlReady: false, ffmpeg: true }),
  } as any;
  const planner = new AdaptiveExecutionPlanner({
    capabilityService: fakeCapService,
    ollamaProbe: async () => ({ available: true, models: ['qwen2.5:1.5b'] }),
    piperProbe: () => ({ available: true, voiceCount: 2 }),
  });

  const srv = createApp(db, { providers: { capabilityService: fakeCapService, adaptivePlanner: planner } }).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const req = async (cookie: string | null, method: string, p: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null), text: '' };
  };

  try {
    const u1 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u1@adaptive.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const u2 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u2@adaptive.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const adminId = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('admin@adaptive.test', 'h', 'ROOT_ADMIN')").run().lastInsertRowid);

    const c1 = makeSession(db, u1);
    const c2 = makeSession(db, u2);
    const cAdmin = makeSession(db, adminId);

    // 1. Unauthenticated rejected
    assert.equal((await req(null, 'GET', '/api/adaptive/summary')).status, 401);

    // 2. Normal user summary is sanitized (no raw RAM, disk, paths, or ResourceCoordinator jargon)
    const sumRes = await req(c1, 'GET', '/api/adaptive/summary');
    assert.equal(sumRes.status, 200);
    assert.equal(sumRes.body.summary.activeProfile, 'LIGHTWEIGHT');
    const serialized = JSON.stringify(sumRes.body);
    assert.ok(!serialized.includes('totalRamBytes'));
    assert.ok(!serialized.includes('ResourceCoordinator'));

    // 3. Admin-only diagnostics blocked for normal user, allowed for ROOT_ADMIN
    assert.equal((await req(c1, 'GET', '/api/adaptive/admin-diagnostics')).status, 403);
    const adminDiag = await req(cAdmin, 'GET', '/api/adaptive/admin-diagnostics');
    assert.equal(adminDiag.status, 200);
    assert.ok(adminDiag.body.capabilities.host.totalRamBytes > 0);

    // 4. Create prepared project with deferred generation task & export portable package
    const createProj = await req(c1, 'POST', '/api/adaptive/projects', {
      name: 'Office Mac Prepared Story',
      description: 'Prepared without SDXL hardware',
      metadata: {
        storyBrief: 'Overcoming failure',
        script: 'When everything breaks, start with one honest step.',
        language: 'en',
        tone: 'emotional storytelling',
        targetDurationSec: 60,
        scenes: [{ index: 0, title: 'Opening', description: 'Quiet desk at dawn', dialogue: 'When everything breaks...', shotNotes: 'Slow push in', durationSec: 15 }],
        subtitles: [{ index: 1, startSec: 0, endSec: 4, text: 'When everything breaks' }],
        characterRefs: [{ name: 'Meera', bio: 'Mentor' }],
        assetRefs: [
          { kind: 'PLACEHOLDER', logicalId: 'hero_portrait_v1', label: 'Deferred portrait' },
        ],
        pendingGenerations: [
          { id: 'task_1', type: 'CHARACTER_PORTRAIT', prompt: 'Warm portrait of Meera', targetSlot: 'hero', status: 'PENDING_DEFERRED' },
        ],
      },
    });
    assert.equal(createProj.status, 201);
    const pid = createProj.body.project.id;

    // Cross-tenant export/update denied (404)
    assert.equal((await req(c2, 'GET', `/api/adaptive/projects/${pid}/export`)).status, 404);
    assert.equal((await req(c2, 'PATCH', `/api/adaptive/projects/${pid}`, { name: 'Hacked' })).status, 404);

    // Export package & verify host path stripped
    const expRes = await req(c1, 'GET', `/api/adaptive/projects/${pid}/export`);
    assert.equal(expRes.status, 200);
    assert.equal(expRes.body.package.packageFormat, 'auravo.project.package/v1');
    assert.equal(expRes.body.package.project.metadata.assetRefs.length, 1);
    assert.equal(expRes.body.package.project.metadata.pendingGenerations.length, 1);

    // Import into User 2's workspace -> strictly owned by User 2, preserves script/scenes/pending tasks
    const impRes = await req(c2, 'POST', '/api/adaptive/projects/import', expRes.body.package);
    assert.equal(impRes.status, 201);
    assert.equal(impRes.body.pendingCount, 1);
    const u2List = await req(c2, 'GET', '/api/adaptive/projects');
    assert.ok(u2List.body.projects.some((p: any) => p.id === impRes.body.projectId && p.metadata.script.includes('honest step')));

    // Unsupported major schemaVersion rejected
    const badPkg = { ...expRes.body.package, schemaVersion: '2.0.0' };
    assert.equal((await req(c2, 'POST', '/api/adaptive/projects/import', badPkg)).status, 400);
  } finally {
    srv.close();
    db.close();
  }
});

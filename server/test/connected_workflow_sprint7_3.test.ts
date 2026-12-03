import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { AdaptiveExecutionPlanner } from '../runtime/adaptive_planner.js';
import type { AuravoCapabilities } from '../runtime/capability_service.js';
import { RAGEngine } from '../providers/rag_engine.js';
import { NarrationService } from '../providers/narration_service.js';

const GB = 1024 * 1024 * 1024;

function makeOfficeCaps(): AuravoCapabilities {
  const now = new Date().toISOString();
  const ok = { status: 'AVAILABLE' as const, checkedAt: now };
  const noHw = { status: 'UNAVAILABLE_HARDWARE' as const, checkedAt: now };
  return {
    schemaVersion: '1.0.0',
    detectedAt: now,
    cached: true,
    host: {
      os: 'darwin',
      arch: 'arm64',
      cpuCores: 8,
      totalRamBytes: 8 * GB,
      availableRamBytes: 4 * GB,
      swapUsedBytes: 0,
      freeDiskBytes: 25 * GB,
      modelCacheFreeDiskBytes: 25 * GB,
      ffmpegAvailable: true,
      ffmpegVersion: '6.1',
      pythonAvailable: true,
      pythonVersion: '3.11',
      pythonSource: 'venv',
      gpuBackends: ['mps'],
      mpsAvailable: true,
      cudaAvailable: false,
    },
    features: {
      characterLibrary: ok,
      vectorCharacterGeneration: ok,
      localSdxlPortraitGeneration: noHw,
      motionGeneration: ok,
      kineticPortraiture: noHw,
      facialAnimation: noHw,
      neuralPortraitAnimation: noHw,
      videoComposition: noHw,
      videoExport: noHw,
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

test('Sprint 7.3: Connected Creative Workflow (Brief -> Narration -> Scenes -> Characters -> Motion -> Video) & Tenant Isolation', async () => {
  const db = openDb(':memory:');
  const fakeCaps = { getCapabilities: async () => makeOfficeCaps() } as any;
  const planner = new AdaptiveExecutionPlanner({
    capabilityService: fakeCaps,
    ollamaProbe: async () => ({ available: false, models: [] }),
    piperProbe: () => ({ available: false, voiceCount: 0 }),
  });
  const rag = new RAGEngine(db);
  const narrationService = new NarrationService(db, rag, undefined, {
    ollamaCaller: async () => {
      throw new Error('Offline in deterministic test');
    },
  });

  const srv = createApp(db, { providers: { capabilityService: fakeCaps, adaptivePlanner: planner, ragEngine: rag, narrationService } }).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const req = async (cookie: string | null, method: string, p: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  try {
    const u1 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u1@wf.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const u2 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u2@wf.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const b1 = Number(db.prepare("INSERT INTO brands(ownerId, name) VALUES(?, 'Brand 1')").run(u1).lastInsertRowid);
    const b2 = Number(db.prepare("INSERT INTO brands(ownerId, name) VALUES(?, 'Brand 2')").run(u2).lastInsertRowid);
    const ch1 = Number(db.prepare("INSERT INTO characters(ownerId, brandId, name, description) VALUES(?, ?, 'Meera', 'Mentor')").run(u1, b1).lastInsertRowid);
    const ch2 = Number(db.prepare("INSERT INTO characters(ownerId, brandId, name, description) VALUES(?, ?, 'Rival', 'Other tenant char')").run(u2, b2).lastInsertRowid);

    const c1 = makeSession(db, u1);
    const c2 = makeSession(db, u2);

    // 1. Create project from brief
    const createRes = await req(c1, 'POST', '/api/workflow/projects', {
      name: 'Rising After Failure',
      storyBrief: 'A motivational story about learning from setbacks.',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(createRes.status, 201);
    const pid = createRes.body.project.id;
    assert.equal(createRes.body.project.stages.brief, 'APPROVED');
    assert.equal(createRes.body.project.stages.narration, 'NOT_STARTED');

    // 2. Empty script cannot be approved
    assert.equal((await req(c1, 'PATCH', `/api/workflow/projects/${pid}/narration`, { script: '   ', approve: true })).status, 400);

    // 3. Manual / fallback script creation & approval
    const genRes = await req(c1, 'POST', `/api/workflow/projects/${pid}/narration/generate`, {});
    assert.equal(genRes.status, 200);
    assert.equal(genRes.body.generation.isLlmGenerated, false);

    const scriptText = 'Have you ever watched a plan fall apart?\n\nEvery setback reveals what truly matters next.\n\nStand up and take one honest step forward.';
    const appRes = await req(c1, 'PATCH', `/api/workflow/projects/${pid}/narration`, {
      script: scriptText,
      approve: true,
    });
    assert.equal(appRes.status, 200);
    assert.equal(appRes.body.project.stages.narration, 'APPROVED');

    // 4. Convert approved script into scenes (deterministic parser attribution)
    const scenesRes = await req(c1, 'POST', `/api/workflow/projects/${pid}/scenes/from-narration`, {});
    assert.equal(scenesRes.status, 200);
    assert.equal(scenesRes.body.parserUsed, 'DETERMINISTIC_PARSER');
    assert.equal(scenesRes.body.project.metadata.scenes.length, 3);
    assert.equal(scenesRes.body.project.stages.scenes, 'APPROVED');

    // Re-running without confirmReplace returns 409
    assert.equal((await req(c1, 'POST', `/api/workflow/projects/${pid}/scenes/from-narration`, {})).status, 409);

    // 5. Edit & reorder scenes
    const origScenes = scenesRes.body.project.metadata.scenes;
    const reordered = [origScenes[1], origScenes[0], origScenes[2]];
    const putScenes = await req(c1, 'PUT', `/api/workflow/projects/${pid}/scenes`, { scenes: reordered });
    assert.equal(putScenes.status, 200);
    assert.equal(putScenes.body.project.metadata.scenes[0].id, origScenes[1].id);
    assert.equal(putScenes.body.project.metadata.scenes[0].sceneNumber, 1);

    // 6. Assign existing character + create new character via Character Studio table + reject cross-tenant character
    const scene0Id = putScenes.body.project.metadata.scenes[0].id;
    assert.equal(
      (await req(c1, 'PUT', `/api/workflow/projects/${pid}/scenes/${scene0Id}/characters`, { characterIds: [ch2] })).status,
      403
    );

    const charAssign = await req(c1, 'PUT', `/api/workflow/projects/${pid}/scenes/${scene0Id}/characters`, {
      characterIds: [ch1],
      createCharacter: { name: 'Aarav', description: 'Narrator', voiceStyle: 'Warm' },
    });
    assert.equal(charAssign.status, 200);
    assert.equal(charAssign.body.project.metadata.scenes[0].characterIds.length, 2);
    assert.equal(charAssign.body.project.stages.characters, 'PREPARATION_ONLY');

    // 7. Prepare motion & shot plan
    const motionRes = await req(c1, 'PUT', `/api/workflow/projects/${pid}/scenes/${scene0Id}/motion`, {
      movement: 'Slow walk toward window',
      gesture: 'Open palm',
      posture: 'Relaxed upright',
      cameraFraming: 'medium',
      cameraMovement: 'push_in',
      shotDurationSec: 12,
    });
    assert.equal(motionRes.status, 200);
    assert.equal(motionRes.body.project.metadata.scenes[0].motion.movement, 'Slow walk toward window');

    // 8. Prepare video project (idempotent, honest PREPARATION_ONLY)
    const vid1 = await req(c1, 'POST', `/api/workflow/projects/${pid}/video-prepare`, { aspectRatio: '9:16' });
    const vid2 = await req(c1, 'POST', `/api/workflow/projects/${pid}/video-prepare`, { aspectRatio: '9:16' });
    assert.equal(vid1.status, 200);
    assert.equal(vid2.status, 200);
    assert.equal(vid1.body.project.stages.video, 'PREPARATION_ONLY');
    assert.equal(vid2.body.project.metadata.pendingGenerations.length, 1);

    // 9. Reopen project preserves all relationships
    const reopened = await req(c1, 'GET', `/api/workflow/projects/${pid}`);
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.project.assignedCharacters.length, 2);
    assert.equal(reopened.body.project.metadata.videoPlan.handoffReady, true);

    // 10. Changing approved script marks scenes stale & preserves previousScripts
    const editAfter = await req(c1, 'PATCH', `/api/workflow/projects/${pid}/narration`, {
      script: 'Updated script that invalidates old scenes.',
      approve: false,
    });
    assert.equal(editAfter.status, 200);
    assert.equal(editAfter.body.project.stages.stale.scenes, true);
    assert.ok(editAfter.body.project.metadata.narration.previousScripts.length >= 1);

    // 11. Cross-tenant isolation & safe project deletion (shared characters preserved)
    assert.equal((await req(c2, 'GET', `/api/workflow/projects/${pid}`)).status, 404);
    assert.equal((await req(c2, 'DELETE', `/api/workflow/projects/${pid}`)).status, 404);
    assert.equal((await req(c1, 'DELETE', `/api/workflow/projects/${pid}`)).status, 200);
    const charStillExists = db.prepare('SELECT id FROM characters WHERE id = ?').get(ch1);
    assert.ok(charStillExists);
  } finally {
    srv.close();
    db.close();
  }
});

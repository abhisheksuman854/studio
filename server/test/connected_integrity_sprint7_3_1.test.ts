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

async function startTestServer(dbPath: string) {
  const db = openDb(dbPath);
  const fakeCaps = { getCapabilities: async () => makeOfficeCaps() } as any;
  const planner = new AdaptiveExecutionPlanner({
    capabilityService: fakeCaps,
    ollamaProbe: async () => ({ available: false, models: [] }),
    piperProbe: () => ({ available: false, voiceCount: 0 }),
  });
  const rag = new RAGEngine(db);
  const narrationService = new NarrationService(db, rag, undefined, {
    ollamaCaller: async () => {
      throw new Error('Offline in test');
    },
  });
  const app = createApp(db, {
    providers: { capabilityService: fakeCaps, adaptivePlanner: planner, ragEngine: rag, narrationService },
  });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  return { db, srv, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
}

async function req(base: string, cookie: string | null, method: string, p: string, body?: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}

test('Sprint 7.3.1: Downstream Stale-State Propagation, Optimistic Concurrency (409), Atomic Deletion & Export/Import Integrity', async () => {
  const { db, srv, base } = await startTestServer(':memory:');
  try {
    const u1 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u1@s731.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const u2 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u2@s731.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const b1 = Number(db.prepare("INSERT INTO brands(ownerId, name) VALUES(?, 'Brand 1')").run(u1).lastInsertRowid);
    const ch1 = Number(db.prepare("INSERT INTO characters(ownerId, brandId, name, description) VALUES(?, ?, 'Meera', 'Mentor')").run(u1, b1).lastInsertRowid);

    const c1 = makeSession(db, u1);
    const c2 = makeSession(db, u2);

    const pRes = await req(base, c1, 'POST', '/api/workflow/projects', {
      name: 'Integrity Project',
      storyBrief: 'Overcoming failure with clarity.',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(pRes.status, 201);
    const pid = pRes.body.project.id;

    // Complete Narration -> Scenes -> Characters -> Motion -> Video Prep
    await req(base, c1, 'PATCH', `/api/workflow/projects/${pid}/narration`, {
      script: 'First paragraph.\n\nSecond paragraph.',
      approve: true,
    });
    const scRes = await req(base, c1, 'POST', `/api/workflow/projects/${pid}/scenes/from-narration`, {});
    const s0 = scRes.body.project.metadata.scenes[0];
    const s1 = scRes.body.project.metadata.scenes[1];

    await req(base, c1, 'PUT', `/api/workflow/projects/${pid}/scenes/${s0.id}/characters`, { characterIds: [ch1] });
    await req(base, c1, 'PUT', `/api/workflow/projects/${pid}/scenes/${s0.id}/motion`, {
      movement: 'Slow step forward',
      cameraFraming: 'medium',
      cameraMovement: 'push_in',
      shotDurationSec: 10,
    });
    await req(base, c1, 'PUT', `/api/workflow/projects/${pid}/scenes/${s1.id}/motion`, {
      movement: 'Steady gaze',
      cameraFraming: 'wide',
      cameraMovement: 'static',
      shotDurationSec: 10,
    });
    const vidPrep = await req(base, c1, 'POST', `/api/workflow/projects/${pid}/video-prepare`, { aspectRatio: '9:16' });
    assert.equal(vidPrep.status, 200);
    assert.equal(vidPrep.body.project.stages.stale.video, false);
    const revBeforeConflict = vidPrep.body.project.metadata.revision;

    // 1. Optimistic concurrency: stale expectedRevision returns 409 CONFLICT_STALE_REVISION
    const okEdit = await req(base, c1, 'PATCH', `/api/workflow/projects/${pid}/narration`, {
      script: 'Updated script v2.\n\nSecond paragraph.',
      approve: false,
      expectedRevision: revBeforeConflict,
    });
    assert.equal(okEdit.status, 200);
    assert.equal(okEdit.body.project.metadata.revision, revBeforeConflict + 1);

    const staleEdit = await req(base, c1, 'PUT', `/api/workflow/projects/${pid}/scenes`, {
      scenes: [s0, s1],
      expectedRevision: revBeforeConflict,
    });
    assert.equal(staleEdit.status, 409);
    assert.equal(staleEdit.body.error, 'CONFLICT_STALE_REVISION');
    assert.equal(staleEdit.body.currentRevision, revBeforeConflict + 1);

    // 2. Verify downstream stale-state propagation (all downstream marked stale, NO data deleted!)
    assert.equal(okEdit.body.project.stages.stale.scenes, true);
    assert.equal(okEdit.body.project.stages.stale.characters, true);
    assert.equal(okEdit.body.project.stages.stale.motion, true);
    assert.equal(okEdit.body.project.stages.stale.video, true);
    assert.equal(okEdit.body.project.metadata.scenes.length, 2);
    assert.equal(okEdit.body.project.metadata.narration.previousScripts.length, 1);

    // 3. Reconcile clears stale flags without discarding edits
    const recRes = await req(base, c1, 'POST', `/api/workflow/projects/${pid}/reconcile`, { stage: 'all' });
    assert.equal(recRes.status, 200);
    assert.equal(recRes.body.project.stages.stale.scenes, false);
    assert.equal(recRes.body.project.stages.stale.video, false);

    // 4. Selective scene edit marks ONLY edited scene's motion for review & marks video stale
    const editedS0 = { ...recRes.body.project.metadata.scenes[0], visualDescription: 'Updated rain on glass' };
    const untouchedS1 = recRes.body.project.metadata.scenes[1];
    const selectiveRes = await req(base, c1, 'PUT', `/api/workflow/projects/${pid}/scenes`, {
      scenes: [editedS0, untouchedS1],
    });
    assert.equal(selectiveRes.status, 200);
    assert.equal(selectiveRes.body.project.metadata.scenes[0].motion.status, 'READY_FOR_REVIEW');
    assert.equal(selectiveRes.body.project.metadata.scenes[1].motion.status, 'PREPARATION_ONLY');
    assert.equal(selectiveRes.body.project.stages.stale.video, true);

    // 5. Export & Import into User 2 preserves connected workflow structure and stale indicators
    const expRes = await req(base, c1, 'GET', `/api/adaptive/projects/${pid}/export`);
    assert.equal(expRes.status, 200);
    const impRes = await req(base, c2, 'POST', '/api/adaptive/projects/import', expRes.body.package);
    assert.equal(impRes.status, 201);
    const u2Proj = await req(base, c2, 'GET', `/api/workflow/projects/${impRes.body.projectId}`);
    assert.equal(u2Proj.status, 200);
    assert.equal(u2Proj.body.project.metadata.scenes.length, 2);
    assert.equal(u2Proj.body.project.stages.stale.video, true);
    assert.equal(u2Proj.body.project.metadata.narration.narrationProjectId, null);

    // 6. Atomic project deletion deletes owned narration_project, preserves shared character, rejects cross-tenant & repeat delete
    const linkedNpId = recRes.body.project.metadata.narration.narrationProjectId;
    assert.ok(linkedNpId);
    assert.equal((await req(base, c2, 'DELETE', `/api/workflow/projects/${pid}`)).status, 404);
    assert.equal((await req(base, c1, 'DELETE', `/api/workflow/projects/${pid}`)).status, 200);
    assert.equal((await req(base, c1, 'DELETE', `/api/workflow/projects/${pid}`)).status, 404);
    assert.equal(db.prepare('SELECT id FROM narration_projects WHERE id = ?').get(linkedNpId), undefined);
    assert.ok(db.prepare('SELECT id FROM characters WHERE id = ?').get(ch1));
  } finally {
    srv.closeAllConnections?.();
    srv.close();
    db.close();
  }
});

test('Sprint 7.3.1: Real Server-Restart Persistence Verification on Isolated SQLite DB', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-restart-731-'));
  const dbPath = path.join(tmpDir, 'studio.db');
  let pid = 0;
  let cookie = '';

  try {
    // Boot 1
    {
      const s1 = await startTestServer(dbPath);
      try {
        const u1 = Number(s1.db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('restart@s731.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
        const b1 = Number(s1.db.prepare("INSERT INTO brands(ownerId, name) VALUES(?, 'Restart Brand')").run(u1).lastInsertRowid);
        const ch1 = Number(s1.db.prepare("INSERT INTO characters(ownerId, brandId, name) VALUES(?, ?, 'Aarav')").run(u1, b1).lastInsertRowid);
        cookie = makeSession(s1.db, u1);

        const p = await req(s1.base, cookie, 'POST', '/api/workflow/projects', {
          name: 'Restart Survival Project',
          storyBrief: 'Survives real server restart.',
        });
        pid = p.body.project.id;
        await req(s1.base, cookie, 'PATCH', `/api/workflow/projects/${pid}/narration`, {
          script: 'Line one.\n\nLine two.',
          approve: true,
        });
        const sc = await req(s1.base, cookie, 'POST', `/api/workflow/projects/${pid}/scenes/from-narration`, {});
        const scId = sc.body.project.metadata.scenes[0].id;
        await req(s1.base, cookie, 'PUT', `/api/workflow/projects/${pid}/scenes/${scId}/characters`, { characterIds: [ch1] });
        await req(s1.base, cookie, 'PUT', `/api/workflow/projects/${pid}/scenes/${scId}/motion`, {
          movement: 'Walk forward',
          cameraFraming: 'medium',
          cameraMovement: 'push_in',
          shotDurationSec: 8,
        });
        await req(s1.base, cookie, 'POST', `/api/workflow/projects/${pid}/video-prepare`, { aspectRatio: '16:9' });
      } finally {
        s1.srv.closeAllConnections?.();
        s1.srv.close();
        s1.db.close();
      }
    }

    // Boot 2 against the SAME SQLite file
    {
      const s2 = await startTestServer(dbPath);
      try {
        const reopened = await req(s2.base, cookie, 'GET', `/api/workflow/projects/${pid}`);
        assert.equal(reopened.status, 200);
        assert.equal(reopened.body.project.name, 'Restart Survival Project');
        assert.equal(reopened.body.project.metadata.scenes.length, 2);
        assert.equal(reopened.body.project.assignedCharacters.length, 1);
        assert.equal(reopened.body.project.metadata.videoPlan.aspectRatio, '16:9');
        assert.equal(reopened.body.project.stages.stale.video, false);

        // Modify upstream script after restart -> stale state recalculates on server
        const editRes = await req(s2.base, cookie, 'PATCH', `/api/workflow/projects/${pid}/narration`, {
          script: 'Modified after restart.\n\nLine two.',
          approve: false,
        });
        assert.equal(editRes.status, 200);
        assert.equal(editRes.body.project.stages.stale.scenes, true);
        assert.equal(editRes.body.project.stages.stale.video, true);
      } finally {
        s2.srv.closeAllConnections?.();
        s2.srv.close();
        s2.db.close();
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

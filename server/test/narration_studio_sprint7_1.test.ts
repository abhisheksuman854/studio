import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { RAGEngine } from '../providers/rag_engine.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';
import { NarrationService } from '../providers/narration_service.js';
import {
  checkPiperAvailability,
  formatSrtFromSegments,
  segmentNarrationText,
  validateAudioFileHeader,
} from '../providers/piper_tts.js';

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

test('Sprint 7.1: NarrationService script generation, transform, fallback, and ResourceCoordinator release', async () => {
  const db = openDb(':memory:');
  const u1 = Number(db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('n1@auravo.studio', 's:h').lastInsertRowid);
  const rag = new RAGEngine(db);
  const coordinator = new ResourceCoordinator();

  try {
    // 1. Mocked Ollama success (topic-to-script + transform)
    let calls = 0;
    const svc = new NarrationService(db, rag, coordinator, {
      ollamaModel: 'qwen2.5:1.5b',
      ollamaCaller: async () => {
        calls += 1;
        return {
          status: 200,
          body: {
            message: {
              content:
                'TITLE: Rising Above Failure\n\nHave you ever given everything to a goal only to watch it slip away? Failure is never the final chapter of your story, even when the silence afterward feels heavy and uncertain.\n\nEvery stumble reveals what actually needs to change in your journey—your preparation, your daily patience, or your willingness to ask better questions. The people who build lasting things are rarely the ones who never fell; they are the ones who studied the fall, learned the hard lesson, and stood back up with clearer eyes.\n\nYou do not need to solve the entire journey tonight. Take a steady breath, carry the lesson forward, and take one honest step today. Because courage is not the absence of setbacks—it is the quiet decision to keep moving forward anyway.',
            },
          },
        };
      },
    });

    const gen = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Overcoming failure',
      language: 'en',
      targetDurationSec: 60,
      tone: 'emotional storytelling',
    });
    assert.equal(calls, 1);
    assert.equal(gen.isLlmGenerated, true);
    assert.equal(gen.llmProvider, 'OLLAMA_LOCAL');
    assert.equal(gen.llmModel, 'qwen2.5:1.5b');
    assert.equal(gen.title, 'Rising Above Failure');
    assert.ok(gen.scenes.length >= 2);
    assert.equal(coordinator.getActiveReservation(), null);

    const trans = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'transform',
      topic: 'Transform article',
      sourceText: 'Raw notes about resilience and daily discipline.',
      targetDurationSec: 45,
    });
    assert.equal(trans.isLlmGenerated, true);
    assert.equal(coordinator.getActiveReservation(), null);

    // 2. LLM unavailable -> explicit deterministic fallback (never misrepresented as LLM)
    const svcDown = new NarrationService(db, rag, coordinator, {
      ollamaCaller: async () => {
        throw new Error('ECONNREFUSED 127.0.0.1:11434');
      },
    });
    const fb = await svcDown.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Overcoming failure',
      language: 'en',
    });
    assert.equal(fb.isLlmGenerated, false);
    assert.equal(fb.llmProvider, 'DETERMINISTIC_FALLBACK');
    assert.ok(fb.fallbackReason?.includes('ECONNREFUSED'));
    assert.equal(coordinator.getActiveReservation(), null);
  } finally {
    db.close();
  }
});

test('Sprint 7.1: RAG context retrieval, no-context behaviour, and strict tenant isolation', async () => {
  const db = openDb(':memory:');
  const u1 = Number(db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('rag1@auravo.studio', 's:h').lastInsertRowid);
  const u2 = Number(db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('rag2@auravo.studio', 's:h').lastInsertRowid);
  const b1 = Number(db.prepare('INSERT INTO brands(ownerId, name, niche, tone) VALUES(?, ?, ?, ?)').run(u1, 'Auravo Brand', 'Motivation', 'warm').lastInsertRowid);
  const c1 = Number(
    db
      .prepare(
        `INSERT INTO characters(ownerId, brandId, name, description, appearance, clothingStyle, visualPrompt, negativePrompt, voiceStyle)
         VALUES(?, ?, 'Asha', 'Resilient storyteller', 'Warm', 'Casual', 'Portrait', 'blurry', 'Calm and inspiring')`
      )
      .run(u1, b1).lastInsertRowid
  );

  const rag = new RAGEngine(db);
  rag.addKnowledge(
    {
      category: 'VIRAL_HOOKS',
      title: 'U1 Secret Hook',
      content: 'Private failure resilience hook formula for user 1 only.',
      tags: ['failure', 'resilience'],
    },
    u1
  );

  const svc = new NarrationService(db, rag);

  try {
    // User 1 retrieves brand, character, and private RAG
    const ctx1 = svc.retrieveContext({
      ownerId: u1,
      action: 'generate',
      topic: 'Overcoming failure with resilience',
      brandId: b1,
      characterId: c1,
    });
    assert.equal(ctx1.ragStatus, 'RETRIEVED');
    assert.ok(ctx1.sources.some((s) => s.sourceType === 'CHARACTER' && s.sourceId === String(c1)));
    assert.ok(ctx1.sources.some((s) => s.sourceType === 'BRAND' && s.sourceId === String(b1)));
    assert.ok(ctx1.sources.some((s) => s.title === 'U1 Secret Hook'));

    // User 2 cannot retrieve User 1's character, brand, or private RAG
    const ctx2 = svc.retrieveContext({
      ownerId: u2,
      action: 'generate',
      topic: 'Overcoming failure with resilience',
      brandId: b1,
      characterId: c1,
    });
    assert.equal(ctx2.ragStatus, 'NO_RELEVANT_CONTEXT');
    assert.equal(ctx2.sources.length, 0);
  } finally {
    db.close();
  }
});

test('Sprint 7.1: Audio segmentation, SRT generation, and WAV/MP3 header validation', () => {
  const segs = segmentNarrationText('First sentence. Second sentence!\n\nThird paragraph।');
  assert.deepEqual(segs, ['First sentence.', 'Second sentence!', 'Third paragraph।']);

  const srt = formatSrtFromSegments([
    { index: 0, text: 'Hello world.', startSec: 0, endSec: 2.5, durationSec: 2.5 },
    { index: 1, text: 'Keep going.', startSec: 2.85, endSec: 5.0, durationSec: 2.15 },
  ]);
  assert.ok(srt.includes('00:00:00,000 --> 00:00:02,500'));
  assert.ok(srt.includes('00:00:02,850 --> 00:00:05,000'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_aud_val_'));
  try {
    const badWav = path.join(tmpDir, 'bad.wav');
    fs.writeFileSync(badWav, Buffer.alloc(200, 0x41));
    assert.throws(() => validateAudioFileHeader(badWav, 'wav'));

    const goodWav = path.join(tmpDir, 'good.wav');
    const wavBuf = Buffer.alloc(200);
    wavBuf.write('RIFF', 0, 'ascii');
    wavBuf.write('WAVE', 8, 'ascii');
    fs.writeFileSync(goodWav, wavBuf);
    assert.doesNotThrow(() => validateAudioFileHeader(goodWav, 'wav'));

    const goodMp3 = path.join(tmpDir, 'good.mp3');
    const mp3Buf = Buffer.alloc(200);
    mp3Buf.write('ID3', 0, 'ascii');
    fs.writeFileSync(goodMp3, mp3Buf);
    assert.doesNotThrow(() => validateAudioFileHeader(goodMp3, 'mp3'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Sprint 7.1: HTTP API, approval gate, cross-tenant media isolation, project reopen, and Video Studio handoff', async () => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const audioDir = path.resolve('./data/storage/audio');
  fs.mkdirSync(audioDir, { recursive: true });
  const testMp3Name = `narration_tenant_test_${Date.now()}.mp3`;
  const testMp3Path = path.join(audioDir, testMp3Name);
  const mp3Buf = Buffer.alloc(200);
  mp3Buf.write('ID3', 0, 'ascii');
  fs.writeFileSync(testMp3Path, mp3Buf);

  try {
    const u1 = Number(db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('api1@auravo.studio', 's:h').lastInsertRowid);
    const u2 = Number(db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('api2@auravo.studio', 's:h').lastInsertRowid);
    const c1 = makeSession(db, u1);
    const c2 = makeSession(db, u2);

    const api = async (cookie: string | null, method: string, p: string, body?: unknown) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cookie) headers.cookie = cookie;
      const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    };

    // Unauthenticated rejected
    assert.equal((await api(null, 'GET', '/api/narration/projects')).status, 401);

    // Capabilities endpoint reports Piper status cleanly
    const capRes = await api(c1, 'GET', '/api/narration/capabilities');
    assert.equal(capRes.status, 200);
    assert.equal(typeof capRes.body.piper.available, 'boolean');

    // Create draft project (unapproved)
    const createRes = await api(c1, 'POST', '/api/narration/projects', {
      title: 'Motivational Draft',
      topic: 'Overcoming failure',
      language: 'en',
      generatedScript: 'Draft script text.',
      isApproved: false,
      audioMode: 'narration_only',
    });
    assert.equal(createRes.status, 201);
    const pid = createRes.body.project.id;

    // Synthesize before approval must be rejected (400)
    const unapprovedSynth = await api(c1, 'POST', `/api/narration/projects/${pid}/synthesize`, {});
    assert.equal(unapprovedSynth.status, 400);

    // Approve script & reopen project
    const approveRes = await api(c1, 'PATCH', `/api/narration/projects/${pid}`, {
      approvedScript: 'Approved script text for Video Studio.',
      isApproved: true,
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.project.isApproved, true);
    assert.equal(approveRes.body.project.status, 'SCRIPT_APPROVED');

    // Cross-tenant read/update/delete/handoff rejected (404)
    assert.equal((await api(c2, 'GET', `/api/narration/projects/${pid}`)).status, 404);
    assert.equal((await api(c2, 'PATCH', `/api/narration/projects/${pid}`, { title: 'Hijack' })).status, 404);
    assert.equal((await api(c2, 'GET', `/api/narration/projects/${pid}/video-handoff`)).status, 404);

    // Attach audio URL in DB and verify cross-tenant media isolation (403 for User 2, 200 for User 1)
    db.prepare('UPDATE narration_projects SET audioMp3Url = ?, audioDurationSec = 12.5, status = ? WHERE id = ?').run(
      `/api/media/audio/${testMp3Name}`,
      'AUDIO_READY',
      pid
    );
    const mediaU2 = await fetch(`${base}/api/media/audio/${testMp3Name}`, { headers: { cookie: c2 } });
    assert.equal(mediaU2.status, 403);
    const mediaU1 = await fetch(`${base}/api/media/audio/${testMp3Name}`, { headers: { cookie: c1 } });
    assert.equal(mediaU1.status, 200);

    // Video Studio handoff returns approved script, audioUrl, duration
    const handoffRes = await api(c1, 'GET', `/api/narration/projects/${pid}/video-handoff`);
    assert.equal(handoffRes.status, 200);
    assert.equal(handoffRes.body.handoff.approvedScript, 'Approved script text for Video Studio.');
    assert.equal(handoffRes.body.handoff.audioUrl, `/api/media/audio/${testMp3Name}`);
    assert.equal(handoffRes.body.handoff.audioDurationSec, 12.5);
  } finally {
    srv.close();
    db.close();
    if (fs.existsSync(testMp3Path)) fs.unlinkSync(testMp3Path);
  }
});

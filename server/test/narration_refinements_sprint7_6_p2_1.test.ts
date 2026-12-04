import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { openDb } from '../db.js';
import { resolveSessionAuth } from '../authz.js';
import { createNarrationStudioRouter } from '../narration_studio.js';
import { RAGEngine } from '../providers/rag_engine.js';
import {
  getSpeakingWpm,
  NarrationService,
  validateGeneratedScript,
} from '../providers/narration_service.js';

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

test('Sprint 7.6 Phase 2.1: Provisional 128 WPM, conservative Assamese warning, and English preservation', () => {
  // 1. Provisional Bengali WPM = 128; English preserved = 135
  assert.equal(getSpeakingWpm('bn'), 128);
  assert.equal(getSpeakingWpm('en'), 135);

  // 2, 3 & 4. Bengali script with a quoted Assamese place/name containing ৰ/ৱ warns but is NOT rejected
  const bnWithQuote =
    'ভালোবাসার গল্প অনেক সময় অপ্রত্যাশিত পথে শুরু হয়, যেমন গুৱাহাটী শহরের এক শান্ত সন্ধ্যায় দুজন মানুষের প্রথম দেখা হয়েছিল। সেই মুহূর্ত থেকে তাদের জীবনে নতুন আলো আর গভীর অনুভূতির জন্ম হয়।';
  const val = validateGeneratedScript(bnWithQuote, {
    targetDurationSec: 60,
    language: 'bn',
    topic: 'Finding the love of your life',
    action: 'generate',
  });
  assert.equal(val.rejected, false);
  assert.equal(val.truncated, false);
  assert.equal(val.language.passed, false);
  assert.ok(val.language.warnings.some((w) => w.includes('ৰ/ৱ')));

  // English leakage in Bengali-only mode is still independently flagged/rejected
  const heavyEnglishLeak =
    'ভালোবাসার গল্প শুরু হয় when two people meet in the city and share their entire life journey together every single day forever.';
  const leakVal = validateGeneratedScript(heavyEnglishLeak, {
    targetDurationSec: 60,
    language: 'bn',
    topic: 'Love story',
    action: 'generate',
  });
  assert.equal(leakVal.rejected, true);
  assert.ok(leakVal.language.warnings.some((w) => w.includes('English leakage')));
});

test('Sprint 7.6 Phase 2.1: Manual edits clear stale doneReason/truncation/audioDurationComparison while preserving historical diagnostics', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(1, 'u1@p21.test', 'x', 'NORMAL_USER')").run();
  const rag = new RAGEngine(db);
  const svc = new NarrationService(db, rag);

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const auth = resolveSessionAuth(db, req);
    if (!auth) return res.status(401).json({ error: 'Unauthorized' });
    (req as any).userId = auth.userId;
    (req as any).userRole = auth.role;
    next();
  });
  app.use('/api/narration', createNarrationStudioRouter(db, { ragEngine: rag, narrationService: svc }));

  const srv = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => srv.once('listening', r));
  const port = (srv.address() as AddressInfo).port;
  const cookie = makeSession(db, 1);

  try {
    // Create project with stale doneReason='length', generationStatus='TRUNCATED', and audioDurationComparison
    const proj = svc.createProject(1, {
      title: 'জীবনের ভালোবাসা',
      topic: 'Getting love of your life',
      language: 'bn',
      targetDurationSec: 60,
      generatedScript: 'একটি অসম্পূর্ণ বাক্য যা হঠাৎ থেমে গেছে',
      llmProvider: 'OLLAMA_LOCAL',
      llmModel: 'qwen2.5:1.5b',
      llmMetadata: {
        isLlmGenerated: true,
        llmProvider: 'OLLAMA_LOCAL',
        llmModel: 'qwen2.5:1.5b',
        promptTokens: 180,
        outputTokens: 234,
        doneReason: 'length',
        generationStatus: 'TRUNCATED',
        elapsedMs: 12345,
        audioDurationComparison: {
          requestedDurationSec: 60,
          estimatedDurationSec: 17,
          actualAudioDurationSec: 10.95,
          deviationSec: -49.05,
          withinTolerance: false,
        },
      },
    });
    assert.equal(proj.llmMetadata.validation.truncated, true);

    // 5, 6, 7 & 8. Manual edit completes the Bengali script (with a quoted গুৱাহাটী name) and approves it
    const completedBn = Array.from({ length: 112 }, (_, i) =>
      i === 10 ? 'গুৱাহাটী' : i === 111 ? 'ভালোবাসা।' : 'ভালোবাসার'
    ).join(' ');

    const patchRes = await fetch(`http://127.0.0.1:${port}/api/narration/projects/${proj.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        approvedScript: completedBn,
        isApproved: true,
      }),
    });
    assert.equal(patchRes.status, 200);
    const updated = ((await patchRes.json()) as any).project;

    // Stale fields cleared, metadata recalculated from final edited script, historical fields preserved
    assert.equal(updated.llmMetadata.doneReason, undefined);
    assert.equal(updated.llmMetadata.audioDurationComparison, undefined);
    assert.equal(updated.llmMetadata.generationStatus, 'LLM_SUCCESS');
    assert.equal(updated.llmMetadata.validation.truncated, false);
    assert.equal(updated.llmMetadata.wordCount, 112);
    assert.deepEqual(updated.llmMetadata.targetWordRange, [105, 130]);
    assert.equal(updated.llmMetadata.estimatedDurationSec, Math.round((112 / 128) * 60));
    assert.equal(updated.llmMetadata.llmProvider, 'OLLAMA_LOCAL');
    assert.equal(updated.llmMetadata.llmModel, 'qwen2.5:1.5b');
    assert.equal(updated.llmMetadata.promptTokens, 180);
    assert.equal(updated.llmMetadata.outputTokens, 234);
    assert.equal(updated.llmMetadata.elapsedMs, 12345);
    // generatedScript and approvedScript remain distinct (did not overwrite each other)
    assert.equal(updated.generatedScript, 'একটি অসম্পূর্ণ বাক্য যা হঠাৎ থেমে গেছে');
    assert.equal(updated.approvedScript, completedBn);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});

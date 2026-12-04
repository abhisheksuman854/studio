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
  computeOutputTokenBudget,
  NarrationService,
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

function makeBnWords(count: number): string {
  const vocab = ['ভালোবাসা', 'জীবনের', 'সুন্দর', 'গল্প', 'হৃদয়ের', 'অনুভূতি', 'বিশ্বাস', 'স্বপ্ন', 'আলো', 'পথ'];
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? 'ভালোবাসা।' : vocab[i % vocab.length])).join(' ');
}

test('Sprint 7.6 Phase 4: Token budgets, NFD/NFC RAG, truncation retry, transforms, and Getting Love of Your Life regression', async () => {
  // 1. Language-aware output token budget & 8 GB safety ceiling
  assert.equal(computeOutputTokenBudget(130, 'bn'), 650);
  assert.equal(computeOutputTokenBudget(145, 'en'), 276);
  assert.equal(computeOutputTokenBudget(130, 'en-bn'), 455);
  assert.ok(computeOutputTokenBudget(500, 'bn') <= 960);

  // 2. NFD vs NFC Bengali RAG normalization & system default visibility
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(1, 'u1@p4.test', 'x', 'NORMAL_USER')").run();
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(2, 'u2@p4.test', 'x', 'NORMAL_USER')").run();
  const rag = new RAGEngine(db);
  const nfdTitle = 'ভালোবাসা'.normalize('NFD');
  const nfcQuery = 'ভালোবাসা'.normalize('NFC');
  db.prepare(
    `INSERT INTO rag_knowledge (ownerId, category, title, content, tags, isSystemDefault, isQuarantined)
     VALUES (1, 'STORYTELLING', ?, 'প্রথম দেখা ও অনুভূতির গল্প।', '[]', 0, 0)`
  ).run(nfdTitle);
  const nfcHits = rag.search(nfcQuery, { userId: 1, category: 'STORYTELLING', minScore: 1.0 });
  assert.equal(nfcHits.length, 1);
  // Existing seeded system defaults remain visible to User 2
  const sysDefaultHits = rag.search('choreography', { userId: 2, minScore: 1.0 });
  assert.ok(sysDefaultHits.some((h) => h.item.isSystemDefault));

  // 3. Stubbed Ollama caller to test prompt constraints, truncation retry, transforms, and fallback
  const calls: Array<{ payload: any }> = [];
  let responder: (payload: any, callIdx: number) => Promise<{ status: number; body: any }> = async () => ({
    status: 500,
    body: {},
  });

  const svc = new NarrationService(db, rag, undefined, {
    ollamaModel: 'qwen2.5:1.5b',
    ollamaCaller: async (payload) => {
      calls.push({ payload });
      return responder(payload, calls.length);
    },
  });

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
  const u1Cookie = makeSession(db, 1);
  const u2Cookie = makeSession(db, 2);

  try {
    // A. Old broken 34-word truncated output for "Getting Love of Your Life" MUST be marked TRUNCATED & rejected by approval
    calls.length = 0;
    responder = async () => ({
      status: 200,
      body: {
        message: {
          content:
            'TITLE: জীবনের ভালোবাসা\n\nআমাদের জীবনের এই বিশ্বাস ও ভালোবাসা অসঞ্চার কুলি তোমাদের মনের হাতে পাওয়া।\n\n"আপনার সঙ্গে একটি বিকল্প মান',
        },
        done_reason: 'length',
        prompt_eval_count: 150,
        eval_count: 234,
      },
    });
    const brokenRes = await fetch(`http://127.0.0.1:${port}/api/narration/generate-script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
      body: JSON.stringify({
        action: 'generate',
        topic: 'An emotional romantic Bengali story about finding the love of your life, with a heartfelt beginning, meaningful connection and memorable ending.',
        language: 'bn',
        targetDurationSec: 60,
        tone: 'Emotional / Romantic',
      }),
    });
    assert.equal(brokenRes.status, 200);
    const brokenOut = ((await brokenRes.json()) as any).result;
    assert.equal(brokenOut.generationStatus, 'TRUNCATED');
    assert.equal(brokenOut.validation.truncated, true);
    assert.equal(brokenOut.validation.retries, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].payload.options.num_predict, 650);
    assert.equal(calls[1].payload.options.num_predict, Math.round(650 * 1.25));

    // Approval must reject truncated Bengali script
    const savedTruncated = svc.createProject(1, {
      title: 'Getting Love of Your Life',
      topic: 'Romantic Bengali story',
      language: 'bn',
      targetDurationSec: 60,
      generatedScript: brokenOut.script,
      llmMetadata: { doneReason: 'length', generationStatus: 'TRUNCATED' },
    });
    const badApprove = await fetch(`http://127.0.0.1:${port}/api/narration/projects/${savedTruncated.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
      body: JSON.stringify({ approvedScript: brokenOut.script, isApproved: true }),
    });
    assert.equal(badApprove.status, 400);

    // B. Clean 118-word Bengali generation for "Getting Love of Your Life" succeeds with LLM_SUCCESS
    calls.length = 0;
    const clean118 = makeBnWords(118);
    responder = async () => ({
      status: 200,
      body: {
        message: { content: `TITLE: জীবনের ভালোবাসা\n\n${clean118}` },
        done_reason: 'stop',
        prompt_eval_count: 190,
        eval_count: 420,
      },
    });
    const okRes = await fetch(`http://127.0.0.1:${port}/api/narration/generate-script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
      body: JSON.stringify({
        action: 'generate',
        topic: 'An emotional romantic Bengali story about finding the love of your life.',
        language: 'bn',
        targetDurationSec: 60,
        tone: 'Emotional / Romantic',
      }),
    });
    assert.equal(okRes.status, 200);
    const okOut = ((await okRes.json()) as any).result;
    assert.equal(okOut.generationStatus, 'LLM_SUCCESS');
    assert.equal(okOut.fallbackUsed, false);
    assert.equal(okOut.wordCount, 118);
    assert.equal(okOut.outputTokens, 420);
    assert.equal(okOut.doneReason, 'stop');
    assert.ok(String(calls[0].payload.messages[0].content).includes('105-130 words'));

    // C. All transform actions (expand, shorten, change_tone, rewrite_section) include bn language & target range
    for (const action of ['expand', 'shorten', 'change_tone', 'rewrite_section'] as const) {
      calls.length = 0;
      const trRes = await fetch(`http://127.0.0.1:${port}/api/narration/generate-script`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
        body: JSON.stringify({
          action,
          topic: 'Getting Love of Your Life',
          sourceText: clean118,
          selectedSection: action === 'rewrite_section' ? clean118.slice(0, 80) : undefined,
          language: 'bn',
          targetDurationSec: 60,
          tone: 'Emotional / Romantic',
        }),
      });
      assert.equal(trRes.status, 200);
      const userPrompt = String(calls[0].payload.messages[1].content);
      assert.ok(userPrompt.includes('Standard Bengali'), `${action} prompt must specify Standard Bengali`);
      if (action === 'change_tone') {
        assert.ok(userPrompt.includes('105-130 words'), 'change_tone must include target word range');
      }
    }

    // D. Failed transformation returns 400 with preservesScript: true and leaves DB project intact
    responder = async () => {
      throw new Error('Ollama temporarily down');
    };
    const failTr = await fetch(`http://127.0.0.1:${port}/api/narration/generate-script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
      body: JSON.stringify({
        action: 'expand',
        topic: 'Getting Love of Your Life',
        sourceText: clean118,
        language: 'bn',
        targetDurationSec: 60,
      }),
    });
    assert.equal(failTr.status, 400);
    const failTrJson = (await failTr.json()) as any;
    assert.equal(failTrJson.preservesScript, true);

    // E. Failed generate falls back explicitly with fallbackUsed: true and FALLBACK_SUCCESS
    const failGen = await fetch(`http://127.0.0.1:${port}/api/narration/generate-script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
      body: JSON.stringify({
        action: 'generate',
        topic: 'Getting Love of Your Life',
        language: 'bn',
        targetDurationSec: 60,
      }),
    });
    assert.equal(failGen.status, 200);
    const failGenOut = ((await failGen.json()) as any).result;
    assert.equal(failGenOut.fallbackUsed, true);
    assert.equal(failGenOut.generationStatus, 'FALLBACK_SUCCESS');
    assert.equal(failGenOut.llmProvider, 'DETERMINISTIC_FALLBACK');

    // F. Cross-tenant isolation on all narration endpoints
    assert.equal(
      (await fetch(`http://127.0.0.1:${port}/api/narration/projects/${savedTruncated.id}`, { headers: { Cookie: u2Cookie } })).status,
      404
    );
    assert.equal(
      (await fetch(`http://127.0.0.1:${port}/api/narration/projects/${savedTruncated.id}/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: u2Cookie },
        body: '{}',
      })).status,
      404
    );
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});

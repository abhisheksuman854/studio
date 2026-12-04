import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { openDb } from '../db.js';
import { resolveSessionAuth } from '../authz.js';
import { createNarrationStudioRouter } from '../narration_studio.js';
import { RAGEngine, tokenizeUnicodeQuery } from '../providers/rag_engine.js';
import { NarrationService } from '../providers/narration_service.js';
import {
  APPROVED_PIPER_VOICES,
  getAvailableVoicesForLanguage,
  validateVoiceSelectionForLanguage,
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

test('Sprint 7.6 Phase 3 Workstream F: Unicode RAG tokenization, Bengali & mixed queries, punctuation, and tenant isolation', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(1, 'u1@p3.test', 'x', 'NORMAL_USER')").run();
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(2, 'u2@p3.test', 'x', 'NORMAL_USER')").run();
  const rag = new RAGEngine(db);

  // 3. Unicode punctuation & Bengali matra preservation
  const tokens = tokenizeUnicodeQuery('“জীবনের ভালোবাসা” — প্রথম দেখা! love story।');
  assert.ok(tokens.includes('জীবনের'));
  assert.ok(tokens.includes('ভালোবাসা'));
  assert.ok(tokens.includes('প্রথম'));
  assert.ok(tokens.includes('love'));
  assert.ok(tokens.includes('story'));

  // Empty / punctuation-only input safe handling
  assert.deepEqual(tokenizeUnicodeQuery('   । । ! ?   '), []);
  assert.equal(Array.isArray(rag.search('', { userId: 1 })), true);

  // Seed tenant-scoped Bengali knowledge for User 1 and private Bengali knowledge for User 2
  db.prepare(
    `INSERT INTO rag_knowledge (ownerId, category, title, content, tags, isSystemDefault, isQuarantined)
     VALUES (1, 'STORYTELLING', 'জীবনের ভালোবাসা ও সম্পর্ক', 'প্রথম দেখা থেকে গভীর ভালোবাসা ও বিশ্বাস গড়ে ওঠার গল্প।', '["ভালোবাসা","গল্প","রোমান্টিক"]', 0, 0)`
  ).run();
  db.prepare(
    `INSERT INTO rag_knowledge (ownerId, category, title, content, tags, isSystemDefault, isQuarantined)
     VALUES (2, 'STORYTELLING', 'গোপন প্রজেক্ট ভালোবাসা', 'অন্য ব্যবহারকারীর ব্যক্তিগত নোট।', '["ভালোবাসা"]', 0, 0)`
  ).run();

  // 1. Bengali query matches User 1 Bengali knowledge
  const bnHits = rag.search('জীবনের ভালোবাসা ও প্রথম দেখা', { userId: 1, category: 'STORYTELLING', minScore: 1.0 });
  assert.equal(bnHits.length, 1);
  assert.equal(bnHits[0].item.title, 'জীবনের ভালোবাসা ও সম্পর্ক');
  assert.ok(bnHits[0].matchedTokens.includes('ভালোবাসা'));

  // 2. Mixed Bengali-English query matching
  const mixedHits = rag.search('romantic ভালোবাসা গল্প', { userId: 1, category: 'STORYTELLING', minScore: 1.0 });
  assert.equal(mixedHits.length, 1);

  // 5. Cross-tenant isolation: User 1 must NOT see User 2 private Bengali row
  assert.ok(!bnHits.some((h) => h.item.title === 'গোপন প্রজেক্ট ভালোবাসা'));
  const u2HitsForU1Only = rag.search('সম্পর্ক', { userId: 2, category: 'STORYTELLING', minScore: 1.0 });
  assert.ok(!u2HitsForU1Only.some((h) => h.item.ownerId === 1));

  // Past-project Unicode matching in NarrationService.retrieveContext
  const svc = new NarrationService(db, rag);
  svc.createProject(1, {
    title: 'বৃষ্টি ও ভালোবাসা',
    topic: 'বর্ষার সন্ধ্যায় প্রথম ভালোবাসা',
    language: 'bn',
    approvedScript: 'বর্ষার সন্ধ্যায় দুজন মানুষের প্রথম দেখা হয়েছিল।',
    isApproved: true,
  });
  const ctx = svc.retrieveContext({
    ownerId: 1,
    action: 'generate',
    topic: 'বর্ষার সন্ধ্যায় প্রথম ভালোবাসা',
    language: 'bn',
  });
  assert.ok(ctx.sources.some((s) => s.sourceType === 'NARRATION_PROJECT' && s.title.includes('বৃষ্টি ও ভালোবাসা')));
});

test('Sprint 7.6 Phase 3 Workstream H: Piper voice filtering, presentation metadata, and synthesis compatibility', async () => {
  const installed = ['en_US_ljspeech_medium', 'bn_BD_google_medium'];

  // 1 & 2. Language filtering & honest presentation metadata
  const enVoices = getAvailableVoicesForLanguage('en', installed);
  assert.deepEqual(enVoices.voices.map((v) => v.id), ['en_US_ljspeech_medium']);
  assert.equal(enVoices.voices[0].presentation, 'female');

  const bnVoices = getAvailableVoicesForLanguage('bn', installed);
  assert.deepEqual(bnVoices.voices.map((v) => v.id), ['bn_BD_google_medium']);
  assert.equal(bnVoices.voices[0].presentation, 'unspecified');

  const mixedVoices = getAvailableVoicesForLanguage('en-bn', installed);
  assert.equal(mixedVoices.voices.length, 2);

  // 3 & 4. Unavailable presentation returns honest note and zero fabricated options
  const bnMale = getAvailableVoicesForLanguage('bn', installed, 'male');
  assert.equal(bnMale.presentationAvailable, false);
  assert.equal(bnMale.voices.length, 0);
  assert.ok(bnMale.presentationNote?.includes('No male narrator voice is installed'));

  // 6. Incompatible voice validation
  const badVoice = validateVoiceSelectionForLanguage('en_US_ljspeech_medium', 'bn', installed);
  assert.equal(badVoice.ok, false);
  const okVoice = validateVoiceSelectionForLanguage('bn_BD_google_medium', 'bn', installed);
  assert.equal(okVoice.ok, true);
  assert.equal(APPROVED_PIPER_VOICES.bn_BD_google_medium.language, 'bn');

  // HTTP capabilities & synthesize voice-language guard
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(1, 'u1@p3v.test', 'x', 'NORMAL_USER')").run();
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
    const capRes = await fetch(`http://127.0.0.1:${port}/api/narration/capabilities`, { headers: { Cookie: cookie } });
    assert.equal(capRes.status, 200);
    const capJson = (await capRes.json()) as any;
    assert.ok(capJson.voicesByLanguage?.bn);

    const proj = svc.createProject(1, {
      title: 'BN Voice Check',
      topic: 'ভালোবাসা',
      language: 'bn',
      approvedScript: 'ভালোবাসার একটি সুন্দর বাংলা গল্প যা সম্পূর্ণ হয়েছে।',
      isApproved: true,
    });
    const synthBadVoice = await fetch(`http://127.0.0.1:${port}/api/narration/projects/${proj.id}/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ voiceId: 'en_US_ljspeech_medium', audioMode: 'narration_only' }),
    });
    assert.equal(synthBadVoice.status, 400);
    const errJson = (await synthBadVoice.json()) as any;
    assert.ok(String(errJson.error).includes('incompatible'));
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});

test('Sprint 7.6 Phase 3.1: Title/content-only Bengali RAG without tags, sanitized capabilities with empty voices, and editedSinceGeneration', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(1, 'u1@p31.test', 'x', 'NORMAL_USER')").run();
  const rag = new RAGEngine(db);

  // Correction A: Bengali title-only and content-only rows with EMPTY tags, plus quarantined row
  db.prepare(
    `INSERT INTO rag_knowledge (ownerId, category, title, content, tags, isSystemDefault, isQuarantined)
     VALUES (1, 'STORYTELLING', 'বর্ষার সন্ধ্যায় প্রথম দেখা', 'একটি সাধারণ বর্ণনা।', '[]', 0, 0)`
  ).run();
  db.prepare(
    `INSERT INTO rag_knowledge (ownerId, category, title, content, tags, isSystemDefault, isQuarantined)
     VALUES (1, 'STORYTELLING', 'সাধারণ শিরোনাম', 'হৃদয়ের গভীর অনুভূতি ও নীরব প্রতিশ্রুতি।', '[]', 0, 0)`
  ).run();
  db.prepare(
    `INSERT INTO rag_knowledge (ownerId, category, title, content, tags, isSystemDefault, isQuarantined)
     VALUES (1, 'STORYTELLING', 'কোয়ারেন্টাইনড গল্প', 'বর্ষার সন্ধ্যায় নিষিদ্ধ তথ্য।', '[]', 0, 1)`
  ).run();

  const titleOnlyHits = rag.search('বর্ষার সন্ধ্যায়', { userId: 1, category: 'STORYTELLING', minScore: 1.0 });
  assert.equal(titleOnlyHits.length, 1);
  assert.equal(titleOnlyHits[0].item.title, 'বর্ষার সন্ধ্যায় প্রথম দেখা');

  const contentOnlyHits = rag.search('নীরব প্রতিশ্রুতি', { userId: 1, category: 'STORYTELLING', minScore: 1.0 });
  assert.equal(contentOnlyHits.length, 1);
  assert.equal(contentOnlyHits[0].item.title, 'সাধারণ শিরোনাম');

  // Negative test: unrelated Bengali term matches nothing
  const unrelatedHits = rag.search('মহাকাশ বিজ্ঞান', { userId: 1, category: 'STORYTELLING', minScore: 1.0 });
  assert.equal(unrelatedHits.length, 0);

  // Correction B: Sanitized capabilities & empty installed voices stays empty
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
  app.use(
    '/api/narration',
    createNarrationStudioRouter(db, {
      ragEngine: rag,
      narrationService: svc,
      piperAvailabilityCheck: () => ({
        available: false,
        piperBin: '/Users/secret/piper',
        voicesDir: '/Users/secret/voices',
        installedVoices: [],
        reason: 'Missing at /Users/secret',
      }),
    })
  );
  const srv = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => srv.once('listening', r));
  const port = (srv.address() as AddressInfo).port;
  const cookie = makeSession(db, 1);

  try {
    const capRes = await fetch(`http://127.0.0.1:${port}/api/narration/capabilities`, { headers: { Cookie: cookie } });
    assert.equal(capRes.status, 200);
    const capText = await capRes.text();
    const capJson = JSON.parse(capText);
    assert.equal(capJson.piper.piperBin, undefined);
    assert.equal(capJson.piper.voicesDir, undefined);
    assert.equal(capText.includes('/Users/secret'), false);
    assert.deepEqual(capJson.voices, []);
    assert.deepEqual(capJson.installedVoices, []);

    // Correction C: Manual edit persists editedSinceGeneration: true while keeping prior generation diagnostics
    const proj = svc.createProject(1, {
      title: 'Edit Tracking',
      topic: 'ভালোবাসা',
      language: 'bn',
      generatedScript: 'প্রথম খসড়া বাংলায় লেখা হয়েছে।',
      llmProvider: 'OLLAMA_LOCAL',
      llmModel: 'qwen2.5:1.5b',
      llmMetadata: {
        isLlmGenerated: true,
        promptTokens: 140,
        outputTokens: 90,
        doneReason: 'length',
        generationStatus: 'TRUNCATED',
      },
    });
    assert.equal(proj.llmMetadata.editedSinceGeneration, undefined);

    const patchRes = await fetch(`http://127.0.0.1:${port}/api/narration/projects/${proj.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        generatedScript: 'সম্পাদিত বাংলা গল্প যা সম্পূর্ণ বাক্যে শেষ হয়েছে।',
      }),
    });
    assert.equal(patchRes.status, 200);
    const updated = ((await patchRes.json()) as any).project;
    assert.equal(updated.llmMetadata.editedSinceGeneration, true);
    assert.equal(updated.llmMetadata.promptTokens, 140);
    assert.equal(updated.llmMetadata.outputTokens, 90);
    assert.equal(updated.llmMetadata.doneReason, undefined);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});

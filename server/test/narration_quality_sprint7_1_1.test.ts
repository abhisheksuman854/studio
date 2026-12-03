import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { RAGEngine } from '../providers/rag_engine.js';
import { NarrationService } from '../providers/narration_service.js';

function make135WordEnglishScript(topicHint: string): string {
  return [
    `TITLE: Rising Through ${topicHint}`,
    '',
    'Have you ever stood at the edge of something you poured your heart into, only to watch it fall apart in front of you? That moment feels final, as if every late night and quiet sacrifice suddenly meant nothing at all.',
    '',
    'Yet failure is rarely a verdict on your worth; it is the clearest mirror you will ever hold. When a plan breaks, it strips away guesswork and shows you exactly what needs to change—your timing, your preparation, or the courage to ask harder questions. Every person who builds something lasting has a drawer full of drafts nobody applauded.',
    '',
    'You do not have to leap back to the summit today. Just take the lesson, steady your breath, and take one honest step forward. Because the people who finish the journey are not the ones who never fell—they are the ones who refused to stay down.',
  ].join('\n');
}

test('Sprint 7.1.1 Scenarios A-H: RAG Relevance, Prompt Isolation, Duration/Formatting Validation & Fallback', async () => {
  const db = openDb(':memory:');
  try {
    const rag = new RAGEngine(db);

    const u1 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u1@studio.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);
    const u2 = Number(db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('u2@studio.test', 'h', 'NORMAL_USER')").run().lastInsertRowid);

    // Tenant 1 brand & character
    const b1 = Number(
      db.prepare("INSERT INTO brands(ownerId, name, niche, tone, contentRules) VALUES(?, 'Aarav Wellness', 'Mindfulness', 'Warm & Grounded', 'Never use hype claims')").run(u1).lastInsertRowid
    );
    const c1 = Number(
      db.prepare("INSERT INTO characters(ownerId, brandId, name, description, personality, appearance, voiceStyle) VALUES(?, ?, 'Meera', 'Storyteller and mentor', 'Calm, empathetic', 'Warm', 'Steady conversational')").run(u1, b1).lastInsertRowid
    );

    // Tenant 1 general motivational knowledge
    rag.addKnowledge(
      {
        category: 'VIRAL_HOOKS',
        title: 'Resilience & Overcoming Failure Principles',
        content: 'Failure teaches practical lessons when we reflect without shame. Encouraging listeners to keep moving forward starts with an honest opening question.',
        tags: ['motivation', 'failure', 'resilience', 'overcoming', 'growth'],
      },
      u1
    );

    // Tenant 2 secret knowledge (must NEVER leak to Tenant 1)
    rag.addKnowledge(
      {
        category: 'VIRAL_HOOKS',
        title: 'Tenant 2 Secret Motivation Vault',
        content: 'Secret motivational failure formula belonging exclusively to tenant 2.',
        tags: ['motivation', 'failure', 'overcoming', 'secret'],
      },
      u2
    );

    let capturedPrompts: Array<{ system: string; user: string }> = [];
    let nextResponses: string[] = [];
    const fakeOllama = async (payload: any) => {
      const msgs = payload.messages || [];
      capturedPrompts.push({
        system: String(msgs.find((m: any) => m.role === 'system')?.content || ''),
        user: String(msgs.find((m: any) => m.role === 'user')?.content || ''),
      });
      const content = nextResponses.shift() ?? make135WordEnglishScript('Failure');
      return { status: 200, body: { message: { content } } };
    };

    const svc = new NarrationService(db, rag, undefined, { ollamaModel: 'qwen2.5:1.5b', ollamaCaller: fakeOllama });

    // Scenario A & F: General motivational request excludes seeded dance/choreography docs AND Tenant 2 docs
    const motPrompt =
      'Create an engaging 60-second motivational narration about overcoming failure. Start with a powerful opening question. Explain how failure teaches us valuable lessons, and encourage listeners to keep moving forward. Use natural spoken English, emotional storytelling and a memorable closing line.';
    const resA = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: motPrompt,
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(resA.isLlmGenerated, true);
    assert.equal(resA.ragRelevance, 'RELEVANT');
    assert.ok(resA.ragSources.some((s) => s.title.includes('Resilience & Overcoming Failure')));
    assert.ok(!resA.ragSources.some((s) => /Kathak|Mayura|Alapadma|Flamenco|Afro-Fusion|Contemporary|Luxury Dance/i.test(s.title)));
    assert.ok(!resA.ragSources.some((s) => s.title.includes('Tenant 2 Secret')));
    assert.ok(!/Kathak|Mayura|Luxury Dance/i.test(capturedPrompts[0].system));
    assert.ok(!capturedPrompts[0].system.includes('Tenant 2 Secret'));

    // Scenario B: Kathak narration retrieves relevant Kathak knowledge
    capturedPrompts = [];
    const resB = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Create a narration about Kathak dance chakkars and learning through practice.',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(resB.ragRelevance, 'RELEVANT');
    assert.ok(resB.ragSources.some((s) => s.title.includes('Kathak Chakkars')));
    assert.ok(!resB.ragSources.some((s) => s.sourceType === 'BRAND' || s.sourceType === 'CHARACTER'));

    // Scenario C: Character biography retrieves selected character & excludes unrelated docs
    const resC = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Create a warm introduction narration for Meera.',
      characterId: c1,
      language: 'en',
      targetDurationSec: 45,
    });
    assert.equal(resC.ragRelevance, 'RELEVANT');
    assert.ok(resC.ragSources.some((s) => s.sourceType === 'CHARACTER' && s.title.includes('Meera')));
    assert.ok(!resC.ragSources.some((s) => /Kathak|Mayura|Luxury Dance/i.test(s.title)));

    // Scenario D: Brand promotion includes selected brand & excludes unrelated docs
    const resD = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Create a promotional narration introducing Aarav Wellness.',
      brandId: b1,
      language: 'en',
      targetDurationSec: 45,
    });
    assert.equal(resD.ragRelevance, 'RELEVANT');
    assert.ok(resD.ragSources.some((s) => s.sourceType === 'BRAND' && s.title.includes('Aarav Wellness')));
    assert.ok(!resD.ragSources.some((s) => /Kathak|Mayura|Luxury Dance/i.test(s.title)));

    // Scenario E: No relevant RAG context -> NO_RELEVANT_CONTEXT, LLM still generates cleanly
    const resE = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Explain how morning sunlight helps reset our circadian rhythm.',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(resE.ragStatus, 'NO_RELEVANT_CONTEXT');
    assert.ok(resE.ragRelevance === 'LOW_RELEVANCE' || resE.ragRelevance === 'NO_RELEVANT_CONTEXT');
    assert.equal(resE.ragSources.length, 0);
    assert.equal(resE.isLlmGenerated, true);

    const resEZero = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Explain how quantum entanglement works in simple terms.',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(resEZero.ragStatus, 'NO_RELEVANT_CONTEXT');
    assert.equal(resEZero.ragRelevance, 'NO_RELEVANT_CONTEXT');
    assert.equal(resEZero.ragSources.length, 0);

    // Scenario G: Validation catches unwanted FADE IN / Narrator (voiceover) and performs bounded 1-retry regeneration
    nextResponses = [
      'TITLE: Bad Draft\n\nFADE IN:\nNarrator (voiceover): Short broken draft.',
      make135WordEnglishScript('Courage'),
    ];
    const resG = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Write a 60-second narration about quiet courage in uncertain times.',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(resG.validation.retries, 1);
    assert.equal(resG.validation.passed, true);
    assert.ok(resG.wordCount >= 110 && resG.wordCount <= 180);
    assert.ok(!/FADE IN|Narrator \(voiceover\)/i.test(resG.script));

    // Duration targets check for 30s (63-73), 60s (125-145), 90s (188-218) + bounded retry on short script
    const { getTargetWordRange } = await import('../providers/narration_service.js');
    assert.deepEqual(getTargetWordRange(30, 'en'), [63, 73]);
    assert.deepEqual(getTargetWordRange(60, 'en'), [125, 145]);
    assert.deepEqual(getTargetWordRange(90, 'en'), [188, 218]);

    nextResponses = [
      'TITLE: Too Short\n\nThis draft only has twenty five words which is far too brief for a full sixty second narration script and needs expansion.',
      make135WordEnglishScript('Persistence'),
    ];
    const resDurationRetry = await svc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Staying persistent when progress feels invisible.',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(resDurationRetry.validation.retries, 1);
    assert.equal(resDurationRetry.validation.passed, true);
    assert.equal(resDurationRetry.validation.duration.passed, true);
    assert.equal(resDurationRetry.validation.duration.status, 'WITHIN_TARGET');
    assert.equal(resDurationRetry.validation.contentAcceptable, true);

    // Verify Sprint 7.1.2.1 separated validation: 178 words vs 125-145 target MUST fail duration.passed while keeping contentAcceptable=true
    const { validateGeneratedScript } = await import('../providers/narration_service.js');
    const long178 = Array.from({ length: 178 }, (_, i) => (i % 20 === 19 ? `step${i}.` : `token${i}`)).join(' ');
    const vLong = validateGeneratedScript(long178, {
      targetDurationSec: 60,
      language: 'en',
      topic: 'Overcoming failure',
      action: 'generate',
    });
    assert.equal(vLong.contentAcceptable, true);
    assert.equal(vLong.contentFormatting.passed, true);
    assert.equal(vLong.language.passed, true);
    assert.equal(vLong.duration.passed, false);
    assert.equal(vLong.duration.status, 'TOO_LONG');
    assert.equal(vLong.passed, false);

    // 121 words vs 94-109 (45s) MUST fail duration.passed (SLIGHTLY_LONG) while contentAcceptable=true
    const long121 = Array.from({ length: 121 }, (_, i) => (i % 15 === 14 ? `point${i}.` : `term${i}`)).join(' ');
    const vSlight = validateGeneratedScript(long121, {
      targetDurationSec: 45,
      language: 'en',
      topic: 'Morning focus',
      action: 'generate',
    });
    assert.equal(vSlight.contentAcceptable, true);
    assert.equal(vSlight.duration.passed, false);
    assert.equal(vSlight.duration.status, 'SLIGHTLY_LONG');
    assert.equal(vSlight.passed, false);

    // Scenario H: Ollama unavailable -> explicit DETERMINISTIC_FALLBACK
    const downSvc = new NarrationService(db, rag, undefined, {
      ollamaCaller: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    const resH = await downSvc.generateOrTransformScript({
      ownerId: u1,
      action: 'generate',
      topic: 'Overcoming failure',
      language: 'en',
      targetDurationSec: 60,
    });
    assert.equal(resH.isLlmGenerated, false);
    assert.equal(resH.llmProvider, 'DETERMINISTIC_FALLBACK');
  } finally {
    db.close();
  }
});

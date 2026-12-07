import { openDb } from '../server/db.js';
import { NarrationService } from '../server/providers/narration_service.js';
import { LearningProvenanceService } from '../server/providers/learning_provenance.js';
import { RAGEngine } from '../server/providers/rag_engine.js';
import { getLiveAdaptiveNarrationPolicy } from '../server/providers/adaptive_narration_coordinator.js';

async function main() {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO users (id, email, passwordHash) VALUES (1, ?, ?)').run('m1@auravo.local', 'hash');
  const rag = new RAGEngine(db);
  const service = new NarrationService(db, rag, undefined, { ollamaModel: 'qwen2.5:1.5b' });
  const learning = new LearningProvenanceService(db);

  const policy = await getLiveAdaptiveNarrationPolicy('qwen2.5:1.5b');
  console.log('=== ADAPTIVE POLICY ===');
  console.log(JSON.stringify(policy, null, 2));

  const cases = [
    { label: 'A. English', language: 'en', topic: 'A young person overcomes self-doubt and starts a small business.' },
    { label: 'B. Bengali', language: 'bn', topic: 'A daughter returns to her hometown and reconnects with her father.' },
    { label: 'C. Hindi', language: 'hi', topic: 'Two childhood friends meet again after many years.' },
    { label: 'D. Bhojpuri', language: 'bho', topic: 'A young man from a village expresses his love to someone special.' },
  ];

  for (const c of cases) {
    console.log(`\n=== ${c.label} (${c.language}) ===`);
    const out = await service.generateOrTransformScript({
      ownerId: 1,
      action: 'generate',
      topic: c.topic,
      language: c.language,
      targetDurationSec: 60,
      tone: 'emotional storytelling',
    });
    console.log(JSON.stringify({
      llmProvider: out.llmProvider,
      llmModel: out.llmModel,
      executionMode: out.executionMode,
      generationStatus: out.generationStatus,
      wordCount: out.wordCount,
      targetWordRange: out.targetWordRange,
      estimatedDurationSec: out.estimatedDurationSec,
      outputTokens: out.outputTokens,
      tokenBudgetUsed: out.tokenBudgetUsed,
      doneReason: out.doneReason,
      elapsedMs: out.elapsedMs,
      traceId: out.traceId,
      languageProfileVersion: out.languageProfileVersion,
      appliedRuleIds: out.appliedRuleIds,
      validationPassed: out.validation.passed,
      languagePassed: out.validation.language.passed,
      languageWarnings: out.validation.language.warnings,
      contentWarnings: out.validation.contentFormatting.warnings,
      qualityOverallAcceptable: out.qualityEvaluation?.overallAcceptableForDraft,
      nativeReviewStatus: out.qualityEvaluation?.nativeNaturalness.status,
      resourceSnapshot: out.resourceSnapshot,
    }, null, 2));
    console.log('--- SCRIPT ---');
    console.log(out.script);
  }

  // Phase 6: Verify Bhojpuri learning evidence retrieval in a subsequent generation
  const corr = learning.submitCorrection({
    ownerId: 1,
    language: 'bho',
    dialect: 'standard',
    originalText: 'आज हम बहुत खुश है',
    correctedText: 'आज हमनी के मन बहुते खुस बा',
    supportingEvidence: 'Natural Bhojpuri romantic expression',
    approveImmediately: true,
    approvalIdentity: 'user:1',
  })!;
  const bhoWithRule = await service.generateOrTransformScript({
    ownerId: 1,
    action: 'generate',
    topic: 'A young man from a village expresses his love to someone special.',
    language: 'bho',
    targetDurationSec: 60,
    tone: 'emotional storytelling',
  });
  const evalRes =
    bhoWithRule.traceId && cases[3]
      ? learning.evaluateImprovement({
          beforeTraceId: (await learning.listTraces(1, { language: 'bho' }))[1]?.traceId || '',
          afterTraceId: bhoWithRule.traceId,
          eventId: corr.eventId,
          ownerId: 1,
        })
      : null;
  const ledgerRows = learning.queryLedger(1, { language: 'bho' });
  console.log('\n=== PHASE D BHOJPURI RETRIEVAL & EFFECTIVENESS CHECK ===');
  console.log(JSON.stringify({
    approvedEventId: corr.eventId,
    ledgerCount: ledgerRows.length,
    ledgerSourceTitle: ledgerRows[0]?.sourceTitle,
    ledgerOriginalText: ledgerRows[0]?.originalText,
    ledgerCorrectedText: ledgerRows[0]?.correctedText,
    languageProfileVersion: bhoWithRule.languageProfileVersion,
    appliedRuleIds: bhoWithRule.appliedRuleIds,
    traceId: bhoWithRule.traceId,
    generationStatus: bhoWithRule.generationStatus,
    languagePassed: bhoWithRule.validation.language.passed,
    evaluationImproved: evalRes?.improved ?? false,
    evaluationNotes: evalRes?.notes ?? 'N/A',
    bnProfileVersion: learning.getOrInitProfile(1, 'bn', 'standard').profileVersion,
    hiProfileVersion: learning.getOrInitProfile(1, 'hi', 'standard').profileVersion,
  }, null, 2));
  console.log('--- BHOJPURI WITH RULE SCRIPT ---');
  console.log(bhoWithRule.script);

  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../db.js';
import { createLearningRoutes } from '../learning_routes.js';
import { LearningProvenanceService } from '../providers/learning_provenance.js';

function invokeRouter(
  router: express.Router,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  body?: Record<string, unknown>,
  userId = 1,
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req: any = {
      method,
      url,
      originalUrl: url,
      path: url,
      headers: { 'content-type': 'application/json' },
      body: body ?? {},
      userId,
    };
    const res: any = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
    };
    (router as any).handle(req, res, (err: any) => {
      if (err) reject(err);
      else resolve({ status: 404, body: { error: 'Not Found' } });
    });
  });
}

function seedUsers(db: ReturnType<typeof openDb>) {
  db.prepare('INSERT INTO users (id, email, passwordHash) VALUES (1, ?, ?)').run('bho_user@auravo.local', 'hash');
  db.prepare('INSERT INTO users (id, email, passwordHash) VALUES (2, ?, ?)').run('other_tenant@auravo.local', 'hash');
}

test('Section 7: Complete 9-step traceable Bhojpuri learning cycle leaves Bengali and Hindi profiles unaffected', async () => {
  const db = openDb(':memory:');
  seedUsers(db);
  const service = new LearningProvenanceService(db);

  try {
    // Initialize Bengali & Hindi baseline profiles to verify they remain untouched
    const bnBefore = service.getOrInitProfile(1, 'bn', 'standard');
    const hiBefore = service.getOrInitProfile(1, 'hi', 'standard');
    assert.equal(bnBefore.profileVersion, 'bn-v1.0.0');
    assert.equal(hiBefore.profileVersion, 'hi-v1.0.0');

    // 1. Generate a Bhojpuri script (with an unnatural Hindi-calque expression "हम बहुत खुश है")
    const beforeScript = 'आज हम बहुत खुश है, काहे कि हमार गाँव में मेला लागल बा।';
    const beforeTrace = service.recordGenerationTrace({
      ownerId: 1,
      language: 'bho',
      dialect: 'standard',
      modelName: 'qwen2.5:1.5b',
      modelVersion: '0.18.2',
      retrievedEvidenceIds: [],
      appliedRuleIds: [],
      attributionBreakdown: {
        directQuotations: [],
        adaptedExamples: [],
        generalGuidance: ['Target Bhojpuri narration style'],
        modelGenerated: beforeScript,
        unknownProvenance: ['Initial model prior'],
      },
      validationResults: { passed: true, script: 'Devanagari' },
      ttsProvider: 'none',
      ttsVoice: null,
      generatedScript: beforeScript,
    })!;
    assert.equal(beforeTrace.promptProfileVersion, 'bho-v1.0.0');

    // 2 & 3 & 4 & 5. Submit correction, approve it, create learning event, and incorporate into Bhojpuri profile
    const unnaturalExpr = 'हम बहुत खुश है';
    const naturalExpr = 'हमनी के मन बहुते खुस बा';
    const learningEvent = service.submitCorrection({
      ownerId: 1,
      language: 'bho',
      dialect: 'standard',
      learningCategory: 'lexical_expression',
      originalText: unnaturalExpr,
      correctedText: naturalExpr,
      supportingEvidence: 'Native Bhojpuri speaker prefers "हमनी के मन बहुते खुस बा" over Hindi-influenced "हम बहुत खुश है".',
      sourceTitle: 'Bhojpuri Narration Review #1',
      approveImmediately: true,
      approvalIdentity: 'user:1',
    })!;

    assert.equal(learningEvent.originalText, unnaturalExpr);
    assert.equal(learningEvent.correctedText, naturalExpr);
    assert.equal(learningEvent.verificationStatus, 'VERIFIED');
    assert.equal(learningEvent.learningMechanism, 'PROMPT_RULE_INJECTION');
    assert.equal(learningEvent.languageProfileVersion, 'bho-v1.0.1');

    // 6 & 7. Retrieve evidence & generate second Bhojpuri script applying the verified rule
    const retrieved = service.retrieveApplicableEvidence({
      ownerId: 1,
      language: 'bho',
      dialect: 'standard',
    });
    assert.equal(retrieved.profileVersion, 'bho-v1.0.1');
    assert.equal(retrieved.appliedRules.length, 1);
    assert.equal(retrieved.appliedRules[0].eventId, learningEvent.eventId);

    const afterScript = 'आज हमनी के मन बहुते खुस बा, काहे कि हमार गाँव में मेला लागल बा।';
    const afterTrace = service.recordGenerationTrace({
      ownerId: 1,
      language: 'bho',
      dialect: 'standard',
      modelName: 'qwen2.5:1.5b',
      modelVersion: '0.18.2',
      retrievedEvidenceIds: [learningEvent.eventId],
      appliedRuleIds: [learningEvent.eventId],
      attributionBreakdown: {
        directQuotations: [],
        adaptedExamples: [
          {
            eventId: learningEvent.eventId,
            originalText: unnaturalExpr,
            correctedText: naturalExpr,
          },
        ],
        generalGuidance: ['Apply verified Bhojpuri lexical rule'],
        modelGenerated: afterScript,
        unknownProvenance: [],
      },
      validationResults: { passed: true, script: 'Devanagari' },
      generatedScript: afterScript,
    })!;
    assert.equal(afterTrace.promptProfileVersion, 'bho-v1.0.1');
    assert.deepEqual(afterTrace.retrievedEvidenceIds, [learningEvent.eventId]);
    assert.deepEqual(afterTrace.appliedRuleIds, [learningEvent.eventId]);

    // 8. Evaluate whether the correction improved the result
    const evalResult = service.evaluateImprovement({
      beforeTraceId: beforeTrace.traceId,
      afterTraceId: afterTrace.traceId,
      eventId: learningEvent.eventId,
      ownerId: 1,
    });
    assert.equal(evalResult.hadOriginalBefore, true);
    assert.equal(evalResult.unnaturalExpressionRemoved, true);
    assert.equal(evalResult.correctedExpressionPresent, true);
    assert.equal(evalResult.afterUsedEvent, true);
    assert.equal(evalResult.improved, true);
    assert.equal(evalResult.score, 1.0);

    // 9. Verify both generation records & future usage appear in Explorer queries
    const allBhoTraces = service.listTraces(1, { language: 'bho' });
    assert.equal(allBhoTraces.length, 2);
    const eventDetail = service.getEventDetail(learningEvent.eventId, 1)!;
    assert.equal(eventDetail.futureUsage.length, 1);
    assert.equal(eventDetail.futureUsage[0].traceId, afterTrace.traceId);

    // Verify Bengali and Hindi profiles remained completely unaffected
    const bnAfter = service.getOrInitProfile(1, 'bn', 'standard');
    const hiAfter = service.getOrInitProfile(1, 'hi', 'standard');
    assert.equal(bnAfter.profileVersion, 'bn-v1.0.0');
    assert.equal(bnAfter.activeRules.length, 0);
    assert.equal(hiAfter.profileVersion, 'hi-v1.0.0');
    assert.equal(hiAfter.activeRules.length, 0);
  } finally {
    db.close();
  }
});

test('Governance: unknown provenance stays UNKNOWN, unverified rules are blocked, tenant isolation & rollback work', async () => {
  const db = openDb(':memory:');
  seedUsers(db);
  const service = new LearningProvenanceService(db);
  const router = createLearningRoutes(db);

  try {
    // 1. Unknown provenance must be recorded as UNKNOWN, never fabricated
    const unknownEvt = service.recordLearningEvent({
      ownerId: 1,
      language: 'bho',
      learningCategory: 'cultural_idiom',
      sourceType: 'PRETRAINED_MODEL_UNKNOWN_SOURCE',
    })!;
    assert.equal(unknownEvt.sourceIdentifier, 'UNKNOWN');
    assert.equal(unknownEvt.sourceTitle, 'UNKNOWN');
    assert.equal(unknownEvt.sourceLocation, 'UNKNOWN');
    assert.equal(unknownEvt.sourceLicence, 'UNKNOWN');
    assert.equal(unknownEvt.verificationStatus, 'UNVERIFIED');

    // 2. Automated/unverified approval must be rejected by governance gate
    assert.throws(
      () =>
        service.approveAndIncorporateEvent({
          eventId: unknownEvt.eventId,
          actorUserId: 1,
          approvalType: 'SYSTEM_AUTOMATED',
          approvalIdentity: 'auto',
        }),
      /Governance violation/,
    );

    // 3. Shared contribution without explicit consent must be rejected
    assert.throws(
      () =>
        service.recordLearningEvent({
          ownerId: 1,
          language: 'bho',
          learningCategory: 'lexical_expression',
          sourceType: 'USER_PROVIDED_REFERENCE',
          privacyScope: 'SHARED_CONSENTED',
          sharedConsentGranted: false,
        }),
      /Explicit user consent/,
    );

    // 4. Tenant isolation: User 2 cannot read or mutate User 1's personal learning event
    const corr = await invokeRouter(
      router,
      'POST',
      '/corrections',
      {
        language: 'bho',
        originalText: 'old phrase',
        correctedText: 'new phrase',
        approveImmediately: true,
      },
      1,
    );
    assert.equal(corr.status, 201);
    const evId = corr.body.event.eventId;

    const otherRead = await invokeRouter(router, 'GET', `/events/${evId}`, undefined, 2);
    assert.equal(otherRead.status, 404);

    // 5. Rollback removes rule from active profile & records audit history; export returns bundle
    const rolled = await invokeRouter(router, 'POST', `/events/${evId}/rollback`, { reason: 'Revert test' }, 1);
    assert.equal(rolled.status, 200);
    assert.equal(rolled.body.event.verificationStatus, 'ROLLED_BACK');
    assert.ok(rolled.body.event.auditHistory.some((a: any) => a.action === 'ROLLBACK'));

    const profileAfterRollback = service.getOrInitProfile(1, 'bho', 'standard');
    assert.equal(profileAfterRollback.activeRules.length, 0);

    const exported = await invokeRouter(router, 'GET', `/events/${evId}/export`, undefined, 1);
    assert.equal(exported.status, 200);
    assert.equal(exported.body.schema, 'auravo.learning.evidence/v1');
  } finally {
    db.close();
  }
});

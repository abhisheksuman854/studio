import crypto from 'node:crypto';
import type { DB } from '../db.js';

export const LEARNING_SOURCE_TYPES = [
  'USER_APPROVED_CORRECTION',
  'USER_PROVIDED_REFERENCE',
  'LICENSED_DATASET',
  'PUBLIC_SOURCE_REFERENCE',
  'EXISTING_APPLICATION_KNOWLEDGE',
  'PRETRAINED_MODEL_UNKNOWN_SOURCE',
  'AUTOMATED_INFERENCE',
  'HUMAN_LANGUAGE_REVIEW_APPROVAL',
] as const;

export type LearningSourceType = (typeof LEARNING_SOURCE_TYPES)[number];

export const LEARNING_MECHANISMS = [
  'PROMPT_RULE_INJECTION',
  'RAG_RETRIEVAL_EXAMPLE',
  'DETERMINISTIC_POST_RULE',
  'NO_WEIGHT_TRAINING_PROMPT_OR_RAG',
] as const;

export type LearningMechanism = (typeof LEARNING_MECHANISMS)[number];

export const VERIFICATION_STATUSES = [
  'UNVERIFIED',
  'PENDING_REVIEW',
  'VERIFIED',
  'DISPUTED',
  'DISABLED',
  'ROLLED_BACK',
] as const;

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const APPROVAL_TYPES = [
  'NONE',
  'USER_EXPLICIT',
  'HUMAN_LANGUAGE_REVIEW',
  'SYSTEM_AUTOMATED',
] as const;

export type ApprovalType = (typeof APPROVAL_TYPES)[number];

export interface ActiveProfileRule {
  eventId: string;
  language: string;
  dialect: string;
  learningCategory: string;
  originalText: string | null;
  correctedText: string | null;
  supportingEvidence: string;
  learningMechanism: LearningMechanism;
  profileVersion: string;
  sourceType: LearningSourceType;
  confidence: number;
}

export interface RecordLearningEventInput {
  ownerId: number;
  tenantId?: number | null;
  privacyScope?: 'PERSONAL' | 'SHARED_CONSENTED';
  sharedConsentGranted?: boolean;
  language: string;
  dialect?: string;
  learningCategory: string;
  sourceType: LearningSourceType;
  sourceIdentifier?: string;
  sourceTitle?: string;
  sourceLocation?: string;
  originalText?: string | null;
  correctedText?: string | null;
  supportingEvidence?: string;
  sourceLicence?: string;
  usagePermissions?: string;
  learningMechanism?: LearningMechanism;
  confidence?: number;
  relatedRegressionTest?: string | null;
  supersedesEventId?: string | null;
}

export interface SubmitCorrectionInput {
  ownerId: number;
  tenantId?: number | null;
  language: string;
  dialect?: string;
  learningCategory?: string;
  originalText: string;
  correctedText: string;
  supportingEvidence?: string;
  sourceTitle?: string;
  sourceLocation?: string;
  privacyScope?: 'PERSONAL' | 'SHARED_CONSENTED';
  sharedConsentGranted?: boolean;
  approveImmediately?: boolean;
  approvalIdentity?: string;
  relatedRegressionTest?: string | null;
}

export interface AttributionBreakdown {
  directQuotations: Array<{ eventId: string; excerpt: string; sourceTitle: string }>;
  adaptedExamples: Array<{ eventId: string; originalText: string | null; correctedText: string | null }>;
  generalGuidance: string[];
  modelGenerated: string;
  unknownProvenance: string[];
}

export interface RecordGenerationTraceInput {
  ownerId: number;
  tenantId?: number | null;
  narrationProjectId?: number | null;
  language: string;
  dialect?: string;
  modelName: string;
  modelVersion: string;
  retrievedEvidenceIds?: string[];
  appliedRuleIds?: string[];
  attributionBreakdown?: Partial<AttributionBreakdown>;
  validationResults?: Record<string, unknown>;
  ttsProvider?: string | null;
  ttsVoice?: string | null;
  capabilitySnapshot?: Record<string, unknown>;
  generatedScript: string;
}

export interface LedgerQueryFilters {
  language?: string;
  dialect?: string;
  learningCategory?: string;
  sourceType?: LearningSourceType;
  dateFrom?: string;
  dateTo?: string;
  verificationStatus?: VerificationStatus;
  minConfidence?: number;
  profileVersion?: string;
  includeDeleted?: boolean;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function safeStr(v: string | undefined | null, fallback = 'UNKNOWN'): string {
  const s = (v ?? '').trim();
  return s.length > 0 ? s : fallback;
}

function computeDiffSummary(originalText?: string | null, correctedText?: string | null): string | null {
  const orig = (originalText ?? '').trim();
  const corr = (correctedText ?? '').trim();
  if (!orig && !corr) return null;
  if (orig === corr) return 'NO_TEXT_CHANGE';
  if (!orig) return `ADDED: "${corr}"`;
  if (!corr) return `REMOVED: "${orig}"`;
  return `REPLACED "${orig}" -> "${corr}"`;
}

function bumpPatchVersion(current: string, language: string): string {
  const m = /-v(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!m) return `${language}-v1.0.1`;
  return `${language}-v${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

export class LearningProvenanceService {
  constructor(private readonly db: DB) {}

  getOrInitProfile(ownerId: number, language: string, dialect = 'standard'): {
    ownerId: number;
    language: string;
    dialect: string;
    profileVersion: string;
    activeRules: ActiveProfileRule[];
    updatedAt: string;
  } {
    const lang = language.trim().toLowerCase();
    const dial = dialect.trim().toLowerCase() || 'standard';
    let row = this.db
      .prepare('SELECT * FROM learning_language_profiles WHERE ownerId=? AND language=? AND dialect=?')
      .get(ownerId, lang, dial) as any;

    if (!row) {
      const initialVersion = `${lang}-v1.0.0`;
      const now = new Date().toISOString();
      this.db
        .prepare(
          'INSERT INTO learning_language_profiles (ownerId, language, dialect, profileVersion, activeRulesJson, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(ownerId, lang, dial, initialVersion, '[]', now);
      row = this.db
        .prepare('SELECT * FROM learning_language_profiles WHERE ownerId=? AND language=? AND dialect=?')
        .get(ownerId, lang, dial) as any;
    }

    return {
      ownerId: row.ownerId,
      language: row.language,
      dialect: row.dialect,
      profileVersion: row.profileVersion,
      activeRules: JSON.parse(row.activeRulesJson || '[]'),
      updatedAt: row.updatedAt,
    };
  }

  listProfiles(ownerId: number) {
    const rows = this.db
      .prepare('SELECT * FROM learning_language_profiles WHERE ownerId=? ORDER BY language ASC, dialect ASC')
      .all(ownerId) as any[];
    return rows.map((r) => ({
      ownerId: r.ownerId,
      language: r.language,
      dialect: r.dialect,
      profileVersion: r.profileVersion,
      activeRules: JSON.parse(r.activeRulesJson || '[]') as ActiveProfileRule[],
      updatedAt: r.updatedAt,
    }));
  }

  private appendAudit(params: {
    eventId: string;
    actorUserId: number;
    action: 'CREATE' | 'APPROVE' | 'INCORPORATE' | 'CORRECT' | 'DISABLE' | 'ROLLBACK' | 'DELETE' | 'CONSENT_SHARED' | 'EVALUATE';
    previousStatus?: string | null;
    newStatus?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  }) {
    this.db
      .prepare(
        'INSERT INTO learning_governance_audit (createdAt, eventId, actorUserId, action, previousStatus, newStatus, reason, metadataJson) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        new Date().toISOString(),
        params.eventId,
        params.actorUserId,
        params.action,
        params.previousStatus ?? null,
        params.newStatus ?? null,
        params.reason ?? null,
        JSON.stringify(params.metadata ?? {}),
      );
  }

  recordLearningEvent(input: RecordLearningEventInput) {
    const lang = input.language.trim().toLowerCase();
    const dialect = (input.dialect ?? 'standard').trim().toLowerCase() || 'standard';
    const privacyScope = input.privacyScope ?? 'PERSONAL';
    const sharedConsentGranted = privacyScope === 'SHARED_CONSENTED' && input.sharedConsentGranted === true;

    if (privacyScope === 'SHARED_CONSENTED' && !sharedConsentGranted) {
      throw new Error('Explicit user consent (sharedConsentGranted=true) is required for SHARED_CONSENTED contributions.');
    }

    const profile = this.getOrInitProfile(input.ownerId, lang, dialect);
    const eventId = `lrn_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();

    const supportingEvidence = safeStr(input.supportingEvidence, 'UNKNOWN');
    const sourceIdentifier = safeStr(input.sourceIdentifier, 'UNKNOWN');
    const sourceTitle = safeStr(input.sourceTitle, 'UNKNOWN');
    const sourceLocation = safeStr(input.sourceLocation, 'UNKNOWN');
    const sourceLicence = safeStr(input.sourceLicence, 'UNKNOWN');
    const diffSummary = computeDiffSummary(input.originalText, input.correctedText);
    const hashInput = `${input.originalText ?? ''}|${input.correctedText ?? ''}|${supportingEvidence}`;
    const sourceContentHash = sha256(hashInput);

    const verificationStatus: VerificationStatus =
      input.sourceType === 'PRETRAINED_MODEL_UNKNOWN_SOURCE' || input.sourceType === 'AUTOMATED_INFERENCE'
        ? 'UNVERIFIED'
        : 'PENDING_REVIEW';

    this.db
      .prepare(
        `INSERT INTO learning_evidence_ledger (
          eventId, createdAt, ownerId, tenantId, privacyScope, sharedConsentGranted,
          language, dialect, learningCategory, sourceType,
          sourceIdentifier, sourceTitle, sourceLocation, sourceContentHash,
          originalText, correctedText, diffSummary, supportingEvidence,
          sourceLicence, usagePermissions, learningMechanism, confidence,
          verificationStatus, approvalIdentity, approvalType, languageProfileVersion,
          relatedRegressionTest, supersedesEventId
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        eventId,
        now,
        input.ownerId,
        input.tenantId ?? null,
        privacyScope,
        sharedConsentGranted ? 1 : 0,
        lang,
        dialect,
        input.learningCategory.trim() || 'lexical_expression',
        input.sourceType,
        sourceIdentifier,
        sourceTitle,
        sourceLocation,
        sourceContentHash,
        input.originalText ?? null,
        input.correctedText ?? null,
        diffSummary,
        supportingEvidence,
        sourceLicence,
        input.usagePermissions ?? (sharedConsentGranted ? 'SHARED_WITH_ATTRIBUTION' : 'PERSONAL_ONLY'),
        input.learningMechanism ?? 'PROMPT_RULE_INJECTION',
        Math.min(1, Math.max(0, input.confidence ?? 0.65)),
        verificationStatus,
        null,
        'NONE',
        profile.profileVersion,
        input.relatedRegressionTest ?? null,
        input.supersedesEventId ?? null,
      );

    this.appendAudit({
      eventId,
      actorUserId: input.ownerId,
      action: 'CREATE',
      previousStatus: null,
      newStatus: verificationStatus,
      reason: `Recorded ${input.sourceType} event`,
    });

    if (sharedConsentGranted) {
      this.appendAudit({
        eventId,
        actorUserId: input.ownerId,
        action: 'CONSENT_SHARED',
        previousStatus: verificationStatus,
        newStatus: verificationStatus,
        reason: 'Explicit user consent granted for shared language knowledge',
      });
    }

    return this.getEventDetail(eventId, input.ownerId);
  }

  submitCorrection(input: SubmitCorrectionInput) {
    if (!input.originalText.trim() || !input.correctedText.trim()) {
      throw new Error('Both originalText and correctedText are required for a traceable correction.');
    }
    const created = this.recordLearningEvent({
      ownerId: input.ownerId,
      tenantId: input.tenantId,
      privacyScope: input.privacyScope ?? 'PERSONAL',
      sharedConsentGranted: input.sharedConsentGranted ?? false,
      language: input.language,
      dialect: input.dialect ?? 'standard',
      learningCategory: input.learningCategory ?? 'lexical_expression',
      sourceType: 'USER_APPROVED_CORRECTION',
      sourceIdentifier: `correction:${input.ownerId}:${Date.now()}`,
      sourceTitle: safeStr(input.sourceTitle, 'User-submitted script correction'),
      sourceLocation: safeStr(input.sourceLocation, 'UNKNOWN'),
      originalText: input.originalText,
      correctedText: input.correctedText,
      supportingEvidence: safeStr(
        input.supportingEvidence,
        `User replaced "${input.originalText}" with "${input.correctedText}".`,
      ),
      sourceLicence: 'USER_OWNED',
      usagePermissions: input.sharedConsentGranted ? 'SHARED_WITH_ATTRIBUTION' : 'PERSONAL_ONLY',
      learningMechanism: 'PROMPT_RULE_INJECTION',
      confidence: input.approveImmediately ? 0.95 : 0.75,
      relatedRegressionTest: input.relatedRegressionTest ?? null,
    });

    if (input.approveImmediately && created) {
      return this.approveAndIncorporateEvent({
        eventId: created.eventId,
        actorUserId: input.ownerId,
        approvalType: 'USER_EXPLICIT',
        approvalIdentity: input.approvalIdentity || `user:${input.ownerId}`,
      });
    }
    return created;
  }

  approveAndIncorporateEvent(params: {
    eventId: string;
    actorUserId: number;
    approvalType: ApprovalType;
    approvalIdentity: string;
    reason?: string;
  }) {
    const row = this.db
      .prepare('SELECT * FROM learning_evidence_ledger WHERE eventId=? AND ownerId=? AND deletedAt IS NULL')
      .get(params.eventId, params.actorUserId) as any;
    if (!row) {
      throw new Error('Learning event not found or not owned by user.');
    }

    // Governance gate: prevent unverified model guesses or automated inference without human/user approval
    if (params.approvalType === 'NONE' || params.approvalType === 'SYSTEM_AUTOMATED') {
      throw new Error('Governance violation: Unverified or system-only approvals cannot become authoritative language rules.');
    }
    if (
      row.sourceType === 'PRETRAINED_MODEL_UNKNOWN_SOURCE' &&
      params.approvalType !== 'HUMAN_LANGUAGE_REVIEW' &&
      params.approvalType !== 'USER_EXPLICIT'
    ) {
      throw new Error('Unknown-provenance model knowledge requires explicit human/user verification.');
    }

    const profile = this.getOrInitProfile(row.ownerId, row.language, row.dialect);
    const nextVersion = bumpPatchVersion(profile.profileVersion, row.language);

    const newRule: ActiveProfileRule = {
      eventId: row.eventId,
      language: row.language,
      dialect: row.dialect,
      learningCategory: row.learningCategory,
      originalText: row.originalText,
      correctedText: row.correctedText,
      supportingEvidence: row.supportingEvidence,
      learningMechanism: row.learningMechanism,
      profileVersion: nextVersion,
      sourceType: row.sourceType,
      confidence: Math.max(Number(row.confidence || 0.7), 0.9),
    };

    const filteredRules = profile.activeRules.filter((r) => r.eventId !== row.eventId);
    filteredRules.push(newRule);

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE learning_language_profiles SET profileVersion=?, activeRulesJson=?, updatedAt=? WHERE ownerId=? AND language=? AND dialect=?')
      .run(nextVersion, JSON.stringify(filteredRules), now, row.ownerId, row.language, row.dialect);

    this.db
      .prepare(
        'UPDATE learning_evidence_ledger SET verificationStatus=?, approvalIdentity=?, approvalType=?, confidence=?, languageProfileVersion=? WHERE eventId=? AND ownerId=?',
      )
      .run('VERIFIED', params.approvalIdentity, params.approvalType, newRule.confidence, nextVersion, row.eventId, row.ownerId);

    this.appendAudit({
      eventId: row.eventId,
      actorUserId: params.actorUserId,
      action: 'APPROVE',
      previousStatus: row.verificationStatus,
      newStatus: 'VERIFIED',
      reason: params.reason ?? `Approved by ${params.approvalIdentity}`,
      metadata: { approvalType: params.approvalType },
    });

    this.appendAudit({
      eventId: row.eventId,
      actorUserId: params.actorUserId,
      action: 'INCORPORATE',
      previousStatus: 'VERIFIED',
      newStatus: 'VERIFIED',
      reason: `Incorporated into ${row.language}/${row.dialect} profile ${nextVersion} via ${row.learningMechanism}`,
      metadata: { profileVersion: nextVersion, language: row.language, dialect: row.dialect },
    });

    return this.getEventDetail(row.eventId, params.actorUserId);
  }

  disableOrRollbackEvent(params: {
    eventId: string;
    actorUserId: number;
    action: 'DISABLE' | 'ROLLBACK' | 'DELETE';
    reason: string;
  }) {
    const row = this.db
      .prepare('SELECT * FROM learning_evidence_ledger WHERE eventId=? AND ownerId=?')
      .get(params.eventId, params.actorUserId) as any;
    if (!row) {
      throw new Error('Learning event not found or not owned by user.');
    }

    const nextStatus: VerificationStatus =
      params.action === 'DISABLE' ? 'DISABLED' : params.action === 'ROLLBACK' ? 'ROLLED_BACK' : row.verificationStatus;

    const profile = this.getOrInitProfile(row.ownerId, row.language, row.dialect);
    const remainingRules = profile.activeRules.filter((r) => r.eventId !== row.eventId);
    const nextVersion =
      remainingRules.length !== profile.activeRules.length
        ? bumpPatchVersion(profile.profileVersion, row.language)
        : profile.profileVersion;

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE learning_language_profiles SET profileVersion=?, activeRulesJson=?, updatedAt=? WHERE ownerId=? AND language=? AND dialect=?')
      .run(nextVersion, JSON.stringify(remainingRules), now, row.ownerId, row.language, row.dialect);

    if (params.action === 'DELETE') {
      this.db
        .prepare('UPDATE learning_evidence_ledger SET deletedAt=?, verificationStatus=? WHERE eventId=? AND ownerId=?')
        .run(now, 'DISABLED', row.eventId, row.ownerId);
    } else {
      this.db
        .prepare('UPDATE learning_evidence_ledger SET verificationStatus=? WHERE eventId=? AND ownerId=?')
        .run(nextStatus, row.eventId, row.ownerId);
    }

    this.appendAudit({
      eventId: row.eventId,
      actorUserId: params.actorUserId,
      action: params.action,
      previousStatus: row.verificationStatus,
      newStatus: params.action === 'DELETE' ? 'DELETED' : nextStatus,
      reason: params.reason,
      metadata: { nextProfileVersion: nextVersion },
    });

    return this.getEventDetail(row.eventId, params.actorUserId);
  }

  retrieveApplicableEvidence(params: {
    ownerId: number;
    language: string;
    dialect?: string;
    queryText?: string;
  }) {
    const lang = params.language.trim().toLowerCase();
    const dialect = (params.dialect ?? 'standard').trim().toLowerCase() || 'standard';

    const rows = this.db
      .prepare(
        `SELECT * FROM learning_evidence_ledger
         WHERE deletedAt IS NULL
           AND verificationStatus = 'VERIFIED'
           AND language = ?
           AND (dialect = ? OR dialect = 'standard')
           AND (ownerId = ? OR (privacyScope = 'SHARED_CONSENTED' AND sharedConsentGranted = 1))
         ORDER BY confidence DESC, createdAt DESC`,
      )
      .all(lang, dialect, params.ownerId) as any[];

    const profile = this.getOrInitProfile(params.ownerId, lang, dialect);
    return {
      profileVersion: profile.profileVersion,
      language: lang,
      dialect,
      evidenceEvents: rows,
      appliedRules: profile.activeRules,
    };
  }

  recordGenerationTrace(input: RecordGenerationTraceInput) {
    const lang = input.language.trim().toLowerCase();
    const dialect = (input.dialect ?? 'standard').trim().toLowerCase() || 'standard';
    const profile = this.getOrInitProfile(input.ownerId, lang, dialect);
    const traceId = `trc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();

    const breakdown: AttributionBreakdown = {
      directQuotations: input.attributionBreakdown?.directQuotations ?? [],
      adaptedExamples: input.attributionBreakdown?.adaptedExamples ?? [],
      generalGuidance: input.attributionBreakdown?.generalGuidance ?? [],
      modelGenerated: input.attributionBreakdown?.modelGenerated ?? input.generatedScript,
      unknownProvenance: input.attributionBreakdown?.unknownProvenance ?? [],
    };

    this.db
      .prepare(
        `INSERT INTO learning_generation_traces (
          traceId, createdAt, ownerId, tenantId, narrationProjectId,
          language, dialect, modelName, modelVersion, promptProfileVersion,
          retrievedEvidenceIdsJson, appliedRuleIdsJson, attributionBreakdownJson,
          validationResultsJson, ttsProvider, ttsVoice, capabilitySnapshotJson,
          generatedScript
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        traceId,
        now,
        input.ownerId,
        input.tenantId ?? null,
        input.narrationProjectId ?? null,
        lang,
        dialect,
        input.modelName,
        input.modelVersion,
        profile.profileVersion,
        JSON.stringify(input.retrievedEvidenceIds ?? []),
        JSON.stringify(input.appliedRuleIds ?? []),
        JSON.stringify(breakdown),
        JSON.stringify(input.validationResults ?? { passed: true }),
        input.ttsProvider ?? null,
        input.ttsVoice ?? null,
        JSON.stringify(input.capabilitySnapshot ?? {}),
        input.generatedScript,
      );

    return this.explainGeneration(traceId, input.ownerId);
  }

  evaluateImprovement(params: {
    beforeTraceId: string;
    afterTraceId: string;
    eventId: string;
    ownerId: number;
  }) {
    const event = this.db
      .prepare('SELECT * FROM learning_evidence_ledger WHERE eventId=? AND ownerId=?')
      .get(params.eventId, params.ownerId) as any;
    const beforeTrace = this.db
      .prepare('SELECT * FROM learning_generation_traces WHERE traceId=? AND ownerId=?')
      .get(params.beforeTraceId, params.ownerId) as any;
    const afterTrace = this.db
      .prepare('SELECT * FROM learning_generation_traces WHERE traceId=? AND ownerId=?')
      .get(params.afterTraceId, params.ownerId) as any;

    if (!event || !beforeTrace || !afterTrace) {
      throw new Error('Event or generation traces not found for evaluation.');
    }

    const orig = (event.originalText ?? '').trim();
    const corr = (event.correctedText ?? '').trim();
    const hadOriginalBefore = orig.length > 0 && beforeTrace.generatedScript.includes(orig);
    const unnaturalExpressionRemoved = orig.length > 0 && !afterTrace.generatedScript.includes(orig);
    const correctedExpressionPresent = corr.length > 0 && afterTrace.generatedScript.includes(corr);
    const afterUsedEvent =
      JSON.parse(afterTrace.retrievedEvidenceIdsJson || '[]').includes(event.eventId) ||
      JSON.parse(afterTrace.appliedRuleIdsJson || '[]').includes(event.eventId);

    const improved = unnaturalExpressionRemoved && correctedExpressionPresent && afterUsedEvent;
    const score = improved ? 1.0 : unnaturalExpressionRemoved ? 0.6 : 0.0;
    const notes = improved
      ? `Verified improvement: "${orig}" removed and replaced with "${corr}" using ${event.eventId}.`
      : `Partial or unverified improvement (removed=${unnaturalExpressionRemoved}, correctedPresent=${correctedExpressionPresent}, traceLinked=${afterUsedEvent}).`;

    this.db
      .prepare('UPDATE learning_generation_traces SET evaluationScore=?, evaluationNotes=? WHERE traceId=? AND ownerId=?')
      .run(score, notes, afterTrace.traceId, params.ownerId);

    this.appendAudit({
      eventId: event.eventId,
      actorUserId: params.ownerId,
      action: 'EVALUATE',
      previousStatus: event.verificationStatus,
      newStatus: event.verificationStatus,
      reason: notes,
      metadata: {
        beforeTraceId: beforeTrace.traceId,
        afterTraceId: afterTrace.traceId,
        improved,
        score,
      },
    });

    return {
      eventId: event.eventId,
      beforeTraceId: beforeTrace.traceId,
      afterTraceId: afterTrace.traceId,
      hadOriginalBefore,
      unnaturalExpressionRemoved,
      correctedExpressionPresent,
      afterUsedEvent,
      improved,
      score,
      notes,
    };
  }

  explainGeneration(traceId: string, ownerId: number) {
    const row = this.db
      .prepare('SELECT * FROM learning_generation_traces WHERE traceId=? AND ownerId=?')
      .get(traceId, ownerId) as any;
    if (!row) return null;

    const retrievedIds: string[] = JSON.parse(row.retrievedEvidenceIdsJson || '[]');
    const appliedIds: string[] = JSON.parse(row.appliedRuleIdsJson || '[]');
    const allIds = Array.from(new Set([...retrievedIds, ...appliedIds]));

    const linkedEvents =
      allIds.length > 0
        ? (this.db
            .prepare(
              `SELECT eventId, language, dialect, sourceType, sourceTitle, sourceLicence, learningMechanism, originalText, correctedText, supportingEvidence, verificationStatus
               FROM learning_evidence_ledger
               WHERE eventId IN (${allIds.map(() => '?').join(',')})`,
            )
            .all(...allIds) as any[])
        : [];

    return {
      traceId: row.traceId,
      createdAt: row.createdAt,
      language: row.language,
      dialect: row.dialect,
      modelName: row.modelName,
      modelVersion: row.modelVersion,
      promptProfileVersion: row.promptProfileVersion,
      retrievedEvidenceIds: retrievedIds,
      appliedRuleIds: appliedIds,
      linkedEvents,
      attributionBreakdown: JSON.parse(row.attributionBreakdownJson || '{}') as AttributionBreakdown,
      validationResults: JSON.parse(row.validationResultsJson || '{}'),
      ttsProvider: row.ttsProvider,
      ttsVoice: row.ttsVoice,
      capabilitySnapshot: JSON.parse(row.capabilitySnapshotJson || '{}'),
      generatedScript: row.generatedScript,
      evaluationScore: row.evaluationScore,
      evaluationNotes: row.evaluationNotes,
    };
  }

  listTraces(ownerId: number, filters: { language?: string; dialect?: string; limit?: number } = {}) {
    const clauses = ['ownerId = ?'];
    const args: any[] = [ownerId];
    if (filters.language) {
      clauses.push('language = ?');
      args.push(filters.language.trim().toLowerCase());
    }
    if (filters.dialect) {
      clauses.push('dialect = ?');
      args.push(filters.dialect.trim().toLowerCase());
    }
    const limit = Math.min(100, Math.max(1, filters.limit ?? 30));
    const rows = this.db
      .prepare(`SELECT * FROM learning_generation_traces WHERE ${clauses.join(' AND ')} ORDER BY createdAt DESC LIMIT ?`)
      .all(...args, limit) as any[];
    return rows.map((r) => this.explainGeneration(r.traceId, ownerId)!);
  }

  queryLedger(ownerId: number, filters: LedgerQueryFilters = {}) {
    const clauses = ['(ownerId = ? OR (privacyScope = \'SHARED_CONSENTED\' AND sharedConsentGranted = 1))'];
    const args: any[] = [ownerId];

    if (!filters.includeDeleted) {
      clauses.push('deletedAt IS NULL');
    }
    if (filters.language) {
      clauses.push('language = ?');
      args.push(filters.language.trim().toLowerCase());
    }
    if (filters.dialect) {
      clauses.push('dialect = ?');
      args.push(filters.dialect.trim().toLowerCase());
    }
    if (filters.learningCategory) {
      clauses.push('learningCategory = ?');
      args.push(filters.learningCategory.trim());
    }
    if (filters.sourceType) {
      clauses.push('sourceType = ?');
      args.push(filters.sourceType);
    }
    if (filters.verificationStatus) {
      clauses.push('verificationStatus = ?');
      args.push(filters.verificationStatus);
    }
    if (filters.profileVersion) {
      clauses.push('languageProfileVersion = ?');
      args.push(filters.profileVersion);
    }
    if (filters.minConfidence !== undefined && Number.isFinite(filters.minConfidence)) {
      clauses.push('confidence >= ?');
      args.push(filters.minConfidence);
    }
    if (filters.dateFrom) {
      clauses.push('createdAt >= ?');
      args.push(filters.dateFrom);
    }
    if (filters.dateTo) {
      clauses.push('createdAt <= ?');
      args.push(filters.dateTo);
    }

    const rows = this.db
      .prepare(`SELECT * FROM learning_evidence_ledger WHERE ${clauses.join(' AND ')} ORDER BY createdAt DESC`)
      .all(...args) as any[];

    return rows.map((r) => this.hydrateEvent(r, ownerId));
  }

  getEventDetail(eventId: string, ownerId: number) {
    const row = this.db
      .prepare(
        `SELECT * FROM learning_evidence_ledger
         WHERE eventId = ?
           AND (ownerId = ? OR (privacyScope = 'SHARED_CONSENTED' AND sharedConsentGranted = 1))`,
      )
      .get(eventId, ownerId) as any;
    if (!row) return null;
    return this.hydrateEvent(row, ownerId);
  }

  exportEvidenceRecord(eventId: string, ownerId: number) {
    const detail = this.getEventDetail(eventId, ownerId);
    if (!detail) return null;
    return {
      schema: 'auravo.learning.evidence/v1',
      exportedAt: new Date().toISOString(),
      event: detail,
    };
  }

  private hydrateEvent(row: any, ownerId: number) {
    const auditHistory = this.db
      .prepare('SELECT * FROM learning_governance_audit WHERE eventId=? ORDER BY id ASC')
      .all(row.eventId) as any[];

    const traces = this.db
      .prepare('SELECT traceId, createdAt, language, dialect, promptProfileVersion, retrievedEvidenceIdsJson, appliedRuleIdsJson, evaluationScore, evaluationNotes FROM learning_generation_traces WHERE ownerId=? ORDER BY createdAt DESC')
      .all(ownerId) as any[];

    const futureUsage = traces.filter((t) => {
      const ret: string[] = JSON.parse(t.retrievedEvidenceIdsJson || '[]');
      const app: string[] = JSON.parse(t.appliedRuleIdsJson || '[]');
      return ret.includes(row.eventId) || app.includes(row.eventId);
    });

    return {
      ...row,
      sharedConsentGranted: Boolean(row.sharedConsentGranted),
      auditHistory: auditHistory.map((a) => ({
        ...a,
        metadata: JSON.parse(a.metadataJson || '{}'),
      })),
      futureUsage: futureUsage.map((t) => ({
        traceId: t.traceId,
        createdAt: t.createdAt,
        language: t.language,
        dialect: t.dialect,
        promptProfileVersion: t.promptProfileVersion,
        evaluationScore: t.evaluationScore,
        evaluationNotes: t.evaluationNotes,
      })),
    };
  }
}

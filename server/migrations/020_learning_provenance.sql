-- 020_learning_provenance.sql
-- Auditable Learning Provenance, Evidence Ledger, Language Profiles, Generation Traces, and Governance Audit

CREATE TABLE IF NOT EXISTS learning_evidence_ledger (
  eventId TEXT PRIMARY KEY,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ownerId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenantId INTEGER,
  privacyScope TEXT NOT NULL DEFAULT 'PERSONAL' CHECK(privacyScope IN ('PERSONAL', 'SHARED_CONSENTED')),
  sharedConsentGranted INTEGER NOT NULL DEFAULT 0,
  language TEXT NOT NULL,
  dialect TEXT NOT NULL DEFAULT 'standard',
  learningCategory TEXT NOT NULL,
  sourceType TEXT NOT NULL CHECK(sourceType IN (
    'USER_APPROVED_CORRECTION',
    'USER_PROVIDED_REFERENCE',
    'LICENSED_DATASET',
    'PUBLIC_SOURCE_REFERENCE',
    'EXISTING_APPLICATION_KNOWLEDGE',
    'PRETRAINED_MODEL_UNKNOWN_SOURCE',
    'AUTOMATED_INFERENCE',
    'HUMAN_LANGUAGE_REVIEW_APPROVAL'
  )),
  sourceIdentifier TEXT NOT NULL DEFAULT 'UNKNOWN',
  sourceTitle TEXT NOT NULL DEFAULT 'UNKNOWN',
  sourceLocation TEXT NOT NULL DEFAULT 'UNKNOWN',
  sourceContentHash TEXT,
  originalText TEXT,
  correctedText TEXT,
  diffSummary TEXT,
  supportingEvidence TEXT NOT NULL DEFAULT 'UNKNOWN',
  sourceLicence TEXT NOT NULL DEFAULT 'UNKNOWN',
  usagePermissions TEXT NOT NULL DEFAULT 'PERSONAL_ONLY',
  learningMechanism TEXT NOT NULL CHECK(learningMechanism IN (
    'PROMPT_RULE_INJECTION',
    'RAG_RETRIEVAL_EXAMPLE',
    'DETERMINISTIC_POST_RULE',
    'NO_WEIGHT_TRAINING_PROMPT_OR_RAG'
  )),
  confidence REAL NOT NULL DEFAULT 0.5,
  verificationStatus TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK(verificationStatus IN (
    'UNVERIFIED',
    'PENDING_REVIEW',
    'VERIFIED',
    'DISPUTED',
    'DISABLED',
    'ROLLED_BACK'
  )),
  approvalIdentity TEXT,
  approvalType TEXT NOT NULL DEFAULT 'NONE' CHECK(approvalType IN (
    'NONE',
    'USER_EXPLICIT',
    'HUMAN_LANGUAGE_REVIEW',
    'SYSTEM_AUTOMATED'
  )),
  languageProfileVersion TEXT NOT NULL,
  relatedRegressionTest TEXT,
  supersedesEventId TEXT,
  deletedAt TEXT
);

CREATE INDEX IF NOT EXISTS idx_learning_ledger_owner_lang ON learning_evidence_ledger(ownerId, language, dialect);
CREATE INDEX IF NOT EXISTS idx_learning_ledger_status ON learning_evidence_ledger(verificationStatus);
CREATE INDEX IF NOT EXISTS idx_learning_ledger_source ON learning_evidence_ledger(sourceType);
CREATE INDEX IF NOT EXISTS idx_learning_ledger_profile ON learning_evidence_ledger(languageProfileVersion);

CREATE TABLE IF NOT EXISTS learning_language_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ownerId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  dialect TEXT NOT NULL DEFAULT 'standard',
  profileVersion TEXT NOT NULL,
  activeRulesJson TEXT NOT NULL DEFAULT '[]',
  updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(ownerId, language, dialect)
);

CREATE TABLE IF NOT EXISTS learning_generation_traces (
  traceId TEXT PRIMARY KEY,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ownerId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenantId INTEGER,
  narrationProjectId INTEGER,
  language TEXT NOT NULL,
  dialect TEXT NOT NULL DEFAULT 'standard',
  modelName TEXT NOT NULL,
  modelVersion TEXT NOT NULL,
  promptProfileVersion TEXT NOT NULL,
  retrievedEvidenceIdsJson TEXT NOT NULL DEFAULT '[]',
  appliedRuleIdsJson TEXT NOT NULL DEFAULT '[]',
  attributionBreakdownJson TEXT NOT NULL DEFAULT '{}',
  validationResultsJson TEXT NOT NULL DEFAULT '{}',
  ttsProvider TEXT,
  ttsVoice TEXT,
  capabilitySnapshotJson TEXT NOT NULL DEFAULT '{}',
  generatedScript TEXT NOT NULL,
  evaluationScore REAL,
  evaluationNotes TEXT
);

CREATE INDEX IF NOT EXISTS idx_learning_traces_owner_lang ON learning_generation_traces(ownerId, language, dialect);
CREATE INDEX IF NOT EXISTS idx_learning_traces_created ON learning_generation_traces(createdAt DESC);

CREATE TABLE IF NOT EXISTS learning_governance_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  eventId TEXT NOT NULL REFERENCES learning_evidence_ledger(eventId) ON DELETE CASCADE,
  actorUserId INTEGER NOT NULL,
  action TEXT NOT NULL CHECK(action IN (
    'CREATE',
    'APPROVE',
    'INCORPORATE',
    'CORRECT',
    'DISABLE',
    'ROLLBACK',
    'DELETE',
    'CONSENT_SHARED',
    'EVALUATE'
  )),
  previousStatus TEXT,
  newStatus TEXT,
  reason TEXT,
  metadataJson TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_learning_audit_event ON learning_governance_audit(eventId);

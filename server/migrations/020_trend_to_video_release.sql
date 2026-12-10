-- 020_trend_to_video_release.sql
-- Trend-to-Video automated research, cultural validation, and Admin-controlled publishing queue.

CREATE TABLE IF NOT EXISTS trend_research_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ownerId INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  selectedLanguage TEXT NOT NULL,
  selectedTopic TEXT NOT NULL,
  selectionReason TEXT NOT NULL DEFAULT '',
  rankingModelJson TEXT NOT NULL DEFAULT '{}',
  sourcesQueriedJson TEXT NOT NULL DEFAULT '[]',
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS trend_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  runId INTEGER NOT NULL,
  ownerId INTEGER NOT NULL,
  language TEXT NOT NULL,
  topic TEXT NOT NULL,
  category TEXT NOT NULL,
  sourceName TEXT NOT NULL,
  sourceUrl TEXT NOT NULL,
  observedAt TEXT NOT NULL,
  evidenceSummary TEXT NOT NULL,
  lifecycle TEXT NOT NULL DEFAULT 'emerging',
  shortFormReason TEXT NOT NULL DEFAULT '',
  competitionNotes TEXT NOT NULL DEFAULT '',
  culturalRiskNotes TEXT NOT NULL DEFAULT '',
  confidence TEXT NOT NULL DEFAULT 'medium',
  missingEvidence TEXT NOT NULL DEFAULT '',
  scoreBreakdownJson TEXT NOT NULL DEFAULT '{}',
  totalScore REAL NOT NULL DEFAULT 0,
  feasibleNow INTEGER NOT NULL DEFAULT 1,
  selected INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (runId) REFERENCES trend_research_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS trend_video_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ownerId INTEGER NOT NULL,
  runId INTEGER NOT NULL,
  topicId INTEGER NOT NULL,
  projectId INTEGER,
  characterId INTEGER,
  language TEXT NOT NULL,
  title TEXT NOT NULL,
  scriptText TEXT NOT NULL,
  scenesJson TEXT NOT NULL DEFAULT '[]',
  llmProvider TEXT NOT NULL DEFAULT 'deterministic',
  llmModel TEXT NOT NULL DEFAULT 'none',
  validationStatus TEXT NOT NULL DEFAULT 'REVIEW_REQUIRED',
  validationFindingsJson TEXT NOT NULL DEFAULT '[]',
  narrationProjectId INTEGER,
  audioWavUrl TEXT,
  audioMp3Url TEXT,
  subtitleSrtUrl TEXT,
  subtitleRenderMode TEXT NOT NULL DEFAULT 'NONE',
  videoId INTEGER,
  videoUrl TEXT,
  thumbnailUrl TEXT,
  publishingPackageJson TEXT NOT NULL DEFAULT '{}',
  provenanceJson TEXT NOT NULL DEFAULT '{}',
  adminApprovalStatus TEXT NOT NULL DEFAULT 'PENDING',
  approvedByAdminId INTEGER,
  approvedAt TEXT,
  approvalNotes TEXT,
  publishStatus TEXT NOT NULL DEFAULT 'NOT_PUBLISHED',
  publishedByAdminId INTEGER,
  publishedAt TEXT,
  publishedPlatform TEXT,
  publishedUrl TEXT,
  contentVersion INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (runId) REFERENCES trend_research_runs(id) ON DELETE CASCADE,
  FOREIGN KEY (topicId) REFERENCES trend_topics(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_trend_runs_owner ON trend_research_runs(ownerId, id DESC);
CREATE INDEX IF NOT EXISTS idx_trend_topics_run ON trend_topics(runId, totalScore DESC);
CREATE INDEX IF NOT EXISTS idx_trend_releases_owner ON trend_video_releases(ownerId, id DESC);
CREATE INDEX IF NOT EXISTS idx_trend_releases_approval ON trend_video_releases(adminApprovalStatus, id DESC);

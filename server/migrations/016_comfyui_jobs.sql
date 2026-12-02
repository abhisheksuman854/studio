CREATE TABLE IF NOT EXISTS comfyui_jobs (
  jobId TEXT PRIMARY KEY,
  ownerId INTEGER NOT NULL,
  characterId INTEGER,
  generationRequestId TEXT NOT NULL,
  state TEXT NOT NULL,
  stageDetail TEXT NOT NULL,
  promptId TEXT,
  workflowTemplateId TEXT NOT NULL,
  workflowVersion TEXT NOT NULL,
  workflowSha256 TEXT NOT NULL,
  provenanceJson TEXT NOT NULL,
  requestMetadataJson TEXT NOT NULL,
  resultJson TEXT,
  outputFilename TEXT,
  errorCode TEXT,
  errorMessage TEXT,
  retryable INTEGER NOT NULL DEFAULT 0,
  workerInterruptionStatus TEXT NOT NULL DEFAULT 'NOT_APPLICABLE',
  createdAt TEXT NOT NULL,
  startedAt TEXT,
  completedAt TEXT,
  FOREIGN KEY (ownerId) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_comfyui_jobs_owner_created ON comfyui_jobs(ownerId, createdAt DESC);
CREATE INDEX IF NOT EXISTS idx_comfyui_jobs_char_owner ON comfyui_jobs(characterId, ownerId);
CREATE UNIQUE INDEX IF NOT EXISTS idx_comfyui_jobs_owner_genreq ON comfyui_jobs(ownerId, generationRequestId);

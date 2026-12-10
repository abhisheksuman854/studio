import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';
import type { ResourceCoordinator } from '../coordinator/coordinator.js';
import {
  withResourceAdmission,
  WORKLOAD_PROFILES,
  ResourceAdmissionError,
  type AdmissionHostMetrics,
  type StructuredResourceErrorCode,
} from '../runtime/resource_admission.js';
import {
  ComfyUIAdapter,
  ComfyUIAdapterError,
  type ComfyUIAdapterErrorCode,
} from './comfyui_adapter.js';
import {
  buildApprovedWorkflow,
  validateOutputImageBuffer,
  type ApprovedWorkflowTemplateId,
  type BuiltWorkflowResult,
  type IdentityConditioningMode,
  type WorkflowTemplateMetadata,
} from './comfyui_workflows.js';

export type ComfyUIJobState =
  | 'QUEUED'
  | 'PREPARING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type WorkerInterruptionStatus =
  | 'NOT_APPLICABLE'
  | 'NOT_SUBMITTED'
  | 'INTERRUPTED'
  | 'REMOVED_FROM_QUEUE'
  | 'INTERRUPT_UNCONFIRMED'
  | 'INTERRUPT_FAILED';

export interface ComfyUIGenerationRequest {
  characterId?: number | null;
  generationRequestId?: string;
  name?: string;
  templateId?: ApprovedWorkflowTemplateId | string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  seed?: number;
  randomizeSeed?: boolean;
  steps?: number;
  cfg?: number;
  samplerName?: string;
  scheduler?: string;
  identityConditioning?: {
    mode?: IdentityConditioningMode;
    referenceImageFilename?: string;
    weight?: number;
  };
  rawWorkflowJson?: unknown;
}

export interface ComfyUIGenerationResult {
  imageUrl: string;
  filePath: string;
  fileSize: number;
  filename: string;
  width: number;
  height: number;
  seed: number;
  promptId: string;
  workflowTemplateId: ApprovedWorkflowTemplateId;
  workflowVersion: string;
  workflowSha256: string;
  provenance: WorkflowTemplateMetadata['modelProvenance'];
}

export interface ComfyUIJobSnapshot {
  jobId: string;
  generationRequestId: string;
  ownerId: number;
  characterId: number | null;
  state: ComfyUIJobState;
  stageDetail: string;
  promptId: string | null;
  workflowTemplateId: ApprovedWorkflowTemplateId;
  workflowVersion: string;
  workflowSha256: string;
  provenance: WorkflowTemplateMetadata['modelProvenance'];
  requestMetadata: {
    prompt: string;
    negativePrompt: string;
    width: number;
    height: number;
    seed: number;
    randomizeSeed: boolean;
    identityConditioning: {
      mode: IdentityConditioningMode;
      referenceImageFilename?: string;
      weight?: number;
    };
  };
  result: ComfyUIGenerationResult | null;
  errorCode:
    | ComfyUIAdapterErrorCode
    | StructuredResourceErrorCode
    | 'ADMISSION_FAILED'
    | 'INTERRUPTED_BY_RESTART'
    | 'INTERNAL_ERROR'
    | null;
  errorMessage: string | null;
  retryable: boolean;
  workerInterruptionStatus: WorkerInterruptionStatus;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

interface InternalJobRecord {
  snapshot: ComfyUIJobSnapshot;
  builtWorkflow: BuiltWorkflowResult;
  abortController: AbortController;
  isPromptRunningInWorker: boolean;
  executionPromise?: Promise<void>;
}

export interface ComfyUIImageJobServiceOptions {
  db?: DB;
  adapter?: ComfyUIAdapter;
  coordinator?: ResourceCoordinator;
  storageDir?: string;
  pollIntervalMs?: number;
  jobTimeoutMs?: number;
  admissionTimeoutMs?: number;
  hostMetrics?: AdmissionHostMetrics;
}

function isTerminalState(state: ComfyUIJobState): boolean {
  return state === 'COMPLETED' || state === 'FAILED' || state === 'CANCELLED';
}

export class ComfyUIImageJobService {
  private readonly db?: DB;
  private readonly adapter: ComfyUIAdapter;
  private readonly coordinator?: ResourceCoordinator;
  private readonly storageDir: string;
  private readonly pollIntervalMs: number;
  private readonly jobTimeoutMs: number;
  private readonly admissionTimeoutMs: number;
  private readonly hostMetrics?: AdmissionHostMetrics;
  private readonly jobs = new Map<string, InternalJobRecord>();
  private readonly hasTable: boolean;

  constructor(options: ComfyUIImageJobServiceOptions = {}) {
    this.db = options.db;
    this.adapter = options.adapter ?? new ComfyUIAdapter();
    this.coordinator = options.coordinator;
    this.storageDir = options.storageDir ?? path.resolve('./data/storage/images');
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    this.jobTimeoutMs = options.jobTimeoutMs ?? 180_000;
    this.admissionTimeoutMs = options.admissionTimeoutMs ?? 30_000;
    this.hostMetrics = options.hostMetrics;

    this.hasTable = Boolean(
      this.db &&
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='comfyui_jobs'").get()
    );

    if (this.hasTable) {
      this.recoverInterruptedJobs();
    }
  }

  getAdapter(): ComfyUIAdapter {
    return this.adapter;
  }

  /**
   * Startup recovery: any non-terminal job left in SQLite from a previous server
   * process is transitioned atomically to FAILED (INTERRUPTED_BY_RESTART).
   * Never marks interrupted jobs COMPLETED and never auto-resubmits them.
   */
  public recoverInterruptedJobs(): number {
    if (!this.db || !this.hasTable) return 0;
    const now = new Date().toISOString();
    const res = this.db.transaction(() => {
      return this.db!
        .prepare(
          `UPDATE comfyui_jobs
           SET state = 'FAILED',
               stageDetail = 'Interrupted by server restart before completion',
               errorCode = 'INTERRUPTED_BY_RESTART',
               errorMessage = 'Image generation job was interrupted by a server restart. Retry safely.',
               retryable = 1,
               completedAt = COALESCE(completedAt, ?)
           WHERE state IN ('QUEUED', 'PREPARING', 'RUNNING')`
        )
        .run(now);
    })();
    return res.changes;
  }

  /**
   * Safe retention cleanup for expired terminal jobs. Never removes active jobs.
   */
  public pruneOldTerminalJobs(maxAgeMs = 7 * 24 * 60 * 60 * 1000): number {
    if (!this.db || !this.hasTable) return 0;
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const res = this.db
      .prepare(
        `DELETE FROM comfyui_jobs
         WHERE state IN ('COMPLETED', 'FAILED', 'CANCELLED')
           AND completedAt IS NOT NULL
           AND completedAt < ?`
      )
      .run(cutoff);
    return res.changes;
  }

  private persistInsert(snapshot: ComfyUIJobSnapshot): void {
    if (!this.db || !this.hasTable) return;
    this.db
      .prepare(
        `INSERT INTO comfyui_jobs (
          jobId, ownerId, characterId, generationRequestId, state, stageDetail,
          promptId, workflowTemplateId, workflowVersion, workflowSha256,
          provenanceJson, requestMetadataJson, resultJson, outputFilename,
          errorCode, errorMessage, retryable, workerInterruptionStatus,
          createdAt, startedAt, completedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        snapshot.jobId,
        snapshot.ownerId,
        snapshot.characterId,
        snapshot.generationRequestId,
        snapshot.state,
        snapshot.stageDetail,
        snapshot.promptId,
        snapshot.workflowTemplateId,
        snapshot.workflowVersion,
        snapshot.workflowSha256,
        JSON.stringify(snapshot.provenance),
        JSON.stringify(snapshot.requestMetadata),
        snapshot.result ? JSON.stringify(snapshot.result) : null,
        snapshot.result?.filename ?? null,
        snapshot.errorCode,
        snapshot.errorMessage,
        snapshot.retryable ? 1 : 0,
        snapshot.workerInterruptionStatus,
        snapshot.createdAt,
        snapshot.startedAt,
        snapshot.completedAt
      );
  }

  private persistUpdate(snapshot: ComfyUIJobSnapshot): void {
    if (!this.db || !this.hasTable) return;
    this.db
      .prepare(
        `UPDATE comfyui_jobs
         SET state = ?,
             stageDetail = ?,
             promptId = ?,
             resultJson = ?,
             outputFilename = ?,
             errorCode = ?,
             errorMessage = ?,
             retryable = ?,
             workerInterruptionStatus = ?,
             startedAt = ?,
             completedAt = ?
         WHERE jobId = ? AND ownerId = ?`
      )
      .run(
        snapshot.state,
        snapshot.stageDetail,
        snapshot.promptId,
        snapshot.result ? JSON.stringify(snapshot.result) : null,
        snapshot.result?.filename ?? null,
        snapshot.errorCode,
        snapshot.errorMessage,
        snapshot.retryable ? 1 : 0,
        snapshot.workerInterruptionStatus,
        snapshot.startedAt,
        snapshot.completedAt,
        snapshot.jobId,
        snapshot.ownerId
      );
  }

  private rowToSnapshot(row: any): ComfyUIJobSnapshot {
    return {
      jobId: row.jobId,
      generationRequestId: row.generationRequestId,
      ownerId: row.ownerId,
      characterId: row.characterId ?? null,
      state: row.state as ComfyUIJobState,
      stageDetail: row.stageDetail,
      promptId: row.promptId ?? null,
      workflowTemplateId: row.workflowTemplateId as ApprovedWorkflowTemplateId,
      workflowVersion: row.workflowVersion,
      workflowSha256: row.workflowSha256,
      provenance: JSON.parse(row.provenanceJson),
      requestMetadata: JSON.parse(row.requestMetadataJson),
      result: row.resultJson ? JSON.parse(row.resultJson) : null,
      errorCode: row.errorCode ?? null,
      errorMessage: row.errorMessage ?? null,
      retryable: Boolean(row.retryable),
      workerInterruptionStatus: (row.workerInterruptionStatus || 'NOT_APPLICABLE') as WorkerInterruptionStatus,
      createdAt: row.createdAt,
      startedAt: row.startedAt ?? null,
      completedAt: row.completedAt ?? null,
    };
  }

  private findByGenerationRequestId(ownerId: number, generationRequestId: string): ComfyUIJobSnapshot | undefined {
    for (const rec of this.jobs.values()) {
      if (rec.snapshot.ownerId === ownerId && rec.snapshot.generationRequestId === generationRequestId) {
        return { ...rec.snapshot };
      }
    }
    if (this.db && this.hasTable) {
      const row = this.db
        .prepare('SELECT * FROM comfyui_jobs WHERE ownerId = ? AND generationRequestId = ?')
        .get(ownerId, generationRequestId);
      if (row) return this.rowToSnapshot(row);
    }
    return undefined;
  }

  /**
   * Validates the workflow synchronously, enforces duplicate-submission idempotency
   * for (ownerId, generationRequestId), creates a persisted QUEUED job, and starts async execution.
   */
  enqueueJob(ownerId: number, request: ComfyUIGenerationRequest): ComfyUIJobSnapshot {
    const generationRequestId = request.generationRequestId?.trim() || `genreq_${crypto.randomUUID()}`;

    // Prevent duplicate submission for an existing active or completed request
    const existing = this.findByGenerationRequestId(ownerId, generationRequestId);
    if (existing && (existing.state === 'QUEUED' || existing.state === 'PREPARING' || existing.state === 'RUNNING' || existing.state === 'COMPLETED')) {
      return existing;
    }

    const jobId = `comfy_${crypto.randomUUID()}`;
    const built = buildApprovedWorkflow({
      templateId: request.templateId,
      prompt: request.prompt,
      negativePrompt: request.negativePrompt,
      width: request.width,
      height: request.height,
      seed: request.seed,
      randomizeSeed: request.randomizeSeed,
      steps: request.steps,
      cfg: request.cfg,
      samplerName: request.samplerName,
      scheduler: request.scheduler,
      filenamePrefix: `auravo_${jobId.slice(0, 14)}`,
      identityConditioning: request.identityConditioning,
      rawWorkflowJson: request.rawWorkflowJson,
    });

    const snapshot: ComfyUIJobSnapshot = {
      jobId,
      generationRequestId:
        existing && isTerminalState(existing.state)
          ? `${generationRequestId}_retry_${crypto.randomBytes(3).toString('hex')}`
          : generationRequestId,
      ownerId,
      characterId: request.characterId ?? null,
      state: 'QUEUED',
      stageDetail: 'Queued for exclusive image-generation resource admission',
      promptId: null,
      workflowTemplateId: built.templateId,
      workflowVersion: built.workflowVersion,
      workflowSha256: built.workflowSha256,
      provenance: built.provenance,
      requestMetadata: {
        prompt: built.resolvedParams.prompt,
        negativePrompt: built.resolvedParams.negativePrompt,
        width: built.resolvedParams.width,
        height: built.resolvedParams.height,
        seed: built.resolvedParams.seed,
        randomizeSeed: Boolean(request.randomizeSeed),
        identityConditioning: built.resolvedParams.identityConditioning,
      },
      result: null,
      errorCode: null,
      errorMessage: null,
      retryable: false,
      workerInterruptionStatus: 'NOT_APPLICABLE',
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
    };

    this.persistInsert(snapshot);

    const record: InternalJobRecord = {
      snapshot,
      builtWorkflow: built,
      abortController: new AbortController(),
      isPromptRunningInWorker: false,
    };
    this.jobs.set(jobId, record);

    record.executionPromise = new Promise<void>((resolve) => {
      queueMicrotask(() => {
        this.runJob(record).then(resolve, () => resolve());
      });
    });

    return { ...snapshot };
  }

  getJob(jobId: string, ownerId?: number): ComfyUIJobSnapshot | undefined {
    const rec = this.jobs.get(jobId);
    if (rec) {
      if (ownerId !== undefined && rec.snapshot.ownerId !== ownerId) return undefined;
      return { ...rec.snapshot };
    }
    if (this.db && this.hasTable) {
      const row =
        ownerId !== undefined
          ? this.db.prepare('SELECT * FROM comfyui_jobs WHERE jobId = ? AND ownerId = ?').get(jobId, ownerId)
          : this.db.prepare('SELECT * FROM comfyui_jobs WHERE jobId = ?').get(jobId);
      if (row) return this.rowToSnapshot(row);
    }
    return undefined;
  }

  listJobs(ownerId: number, characterId?: number, limit = 20): ComfyUIJobSnapshot[] {
    if (this.db && this.hasTable) {
      const rows =
        characterId !== undefined
          ? this.db
              .prepare('SELECT * FROM comfyui_jobs WHERE ownerId = ? AND characterId = ? ORDER BY createdAt DESC LIMIT ?')
              .all(ownerId, characterId, limit)
          : this.db
              .prepare('SELECT * FROM comfyui_jobs WHERE ownerId = ? ORDER BY createdAt DESC LIMIT ?')
              .all(ownerId, limit);
      return rows.map((r) => this.rowToSnapshot(r));
    }

    return Array.from(this.jobs.values())
      .map((r) => r.snapshot)
      .filter((s) => s.ownerId === ownerId && (characterId === undefined || s.characterId === characterId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((s) => ({ ...s }));
  }

  async waitForJob(jobId: string): Promise<ComfyUIJobSnapshot | undefined> {
    const rec = this.jobs.get(jobId);
    if (!rec) return this.getJob(jobId);
    if (rec.executionPromise) {
      await rec.executionPromise;
    }
    return { ...rec.snapshot };
  }

  async cancelJob(jobId: string, ownerId?: number): Promise<ComfyUIJobSnapshot | undefined> {
    const rec = this.jobs.get(jobId);
    if (!rec) {
      // Check persisted DB record (e.g., already terminal after restart)
      const persisted = this.getJob(jobId, ownerId);
      return persisted;
    }
    if (ownerId !== undefined && rec.snapshot.ownerId !== ownerId) return undefined;

    const { snapshot } = rec;
    // Never overwrite COMPLETED, FAILED, or already CANCELLED terminal states
    if (isTerminalState(snapshot.state)) {
      return { ...snapshot };
    }

    snapshot.state = 'CANCELLED';
    snapshot.errorCode = 'COMFYUI_CANCELLED';
    snapshot.errorMessage = 'Image generation job was cancelled.';
    snapshot.retryable = true;
    snapshot.completedAt = new Date().toISOString();

    if (!snapshot.promptId) {
      snapshot.workerInterruptionStatus = 'NOT_SUBMITTED';
      snapshot.stageDetail = 'Cancelled before ComfyUI submission';
      this.persistUpdate(snapshot);
      rec.abortController.abort(new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Cancelled before submission'));
      return { ...snapshot };
    }

    snapshot.stageDetail = 'Cancelling job and interrupting ComfyUI worker';
    this.persistUpdate(snapshot);
    rec.abortController.abort(new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Cancelled by user'));

    try {
      let isRunning = rec.isPromptRunningInWorker;
      let inQueue = false;
      try {
        const qBefore = await this.adapter.getQueueStatus(2_000);
        if (qBefore.runningPromptIds.includes(snapshot.promptId)) {
          isRunning = true;
          inQueue = true;
        } else if (qBefore.pendingPromptIds.includes(snapshot.promptId)) {
          isRunning = false;
          inQueue = true;
        }
      } catch {
        // Fall back to last observed worker state if /queue probe fails
        inQueue = true;
      }

      if (!inQueue) {
        snapshot.workerInterruptionStatus = 'INTERRUPT_UNCONFIRMED';
        snapshot.stageDetail = 'Auravo job cancelled; prompt not found in active ComfyUI queue';
      } else {
        await this.adapter.cancelPrompt(snapshot.promptId, isRunning, 3_000);

        // Do not trust HTTP 200 alone: verify prompt is no longer queued/running in ComfyUI
        let stillPresent = false;
        let verifiedAbsent = false;
        try {
          const qAfter = await this.adapter.getQueueStatus(2_000);
          stillPresent = isRunning
            ? qAfter.runningPromptIds.includes(snapshot.promptId)
            : qAfter.pendingPromptIds.includes(snapshot.promptId);
          verifiedAbsent = !stillPresent;
        } catch {
          verifiedAbsent = false;
        }

        if (stillPresent || !verifiedAbsent) {
          snapshot.workerInterruptionStatus = 'INTERRUPT_UNCONFIRMED';
          snapshot.stageDetail =
            'Auravo job cancelled; ComfyUI accepted cancel request but worker interruption could not be confirmed';
        } else {
          snapshot.workerInterruptionStatus = isRunning ? 'INTERRUPTED' : 'REMOVED_FROM_QUEUE';
          snapshot.stageDetail = isRunning
            ? 'Cancelled and confirmed ComfyUI worker interruption'
            : 'Cancelled and confirmed removal from ComfyUI queue';
        }
      }
    } catch (err: any) {
      snapshot.workerInterruptionStatus = 'INTERRUPT_FAILED';
      snapshot.stageDetail = `Auravo job cancelled; ComfyUI worker interruption failed (${err?.message || 'worker unreachable'})`;
    }

    this.persistUpdate(snapshot);
    return { ...snapshot };
  }

  private async runJob(record: InternalJobRecord): Promise<void> {
    const { snapshot, builtWorkflow, abortController } = record;
    const ownerTag = `comfyui:${snapshot.jobId}`;

    const checkCancelled = () => {
      if (abortController.signal.aborted || snapshot.state === 'CANCELLED') {
        throw new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Image generation job was cancelled.', {
          retryable: true,
        });
      }
    };

    try {
      checkCancelled();
      snapshot.state = 'PREPARING';
      snapshot.startedAt = new Date().toISOString();
      snapshot.stageDetail = this.coordinator
        ? 'Checking live SDXL resource headroom & requesting exclusive admission'
        : 'Checking live SDXL resource headroom & ComfyUI worker health';
      this.persistUpdate(snapshot);

      await withResourceAdmission(
        this.coordinator,
        WORKLOAD_PROFILES.SDXL,
        ownerTag,
        async () => {

      checkCancelled();

      snapshot.stageDetail = 'Verifying ComfyUI loopback worker health';
      this.persistUpdate(snapshot);
      const health = await this.adapter.checkHealth(3_000, abortController.signal);
      if (!health.healthy) {
        throw new ComfyUIAdapterError(
          health.errorCode || 'COMFYUI_UNAVAILABLE',
          health.error || 'ComfyUI worker is unavailable.',
          { retryable: true }
        );
      }

      checkCancelled();

      snapshot.stageDetail = 'Submitting validated workflow to ComfyUI';
      this.persistUpdate(snapshot);
      const submission = await this.adapter.submitWorkflow(
        builtWorkflow.workflow,
        snapshot.generationRequestId,
        10_000,
        abortController.signal
      );

      // Re-check cancellation immediately after submission
      if (abortController.signal.aborted || (snapshot.state as ComfyUIJobState) === 'CANCELLED') {
        snapshot.promptId = submission.promptId;
        await this.adapter.cancelPrompt(submission.promptId, true, 2_000).catch(() => {});
        throw new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Cancelled during submission', { retryable: true });
      }

      snapshot.promptId = submission.promptId;
      snapshot.state = 'RUNNING';
      snapshot.stageDetail = 'Workflow accepted by ComfyUI worker';
      this.persistUpdate(snapshot);

      const deadline = Date.now() + this.jobTimeoutMs;
      let outputRef: { filename: string; subfolder: string; type: 'output' | 'temp' | 'input' } | null = null;

      while (true) {
        checkCancelled();
        if (Date.now() > deadline) {
          if (snapshot.promptId) {
            await this.adapter.cancelPrompt(snapshot.promptId, record.isPromptRunningInWorker, 2_000).catch(() => {});
          }
          throw new ComfyUIAdapterError(
            'COMFYUI_TIMEOUT',
            `ComfyUI job timed out after ${this.jobTimeoutMs}ms`,
            { retryable: true }
          );
        }

        const history = await this.adapter.getHistory(snapshot.promptId, 5_000, abortController.signal);
        if (history.found) {
          if (history.executionError) {
            throw new ComfyUIAdapterError(
              'COMFYUI_EXECUTION_FAILED',
              history.executionError,
              { retryable: false }
            );
          }
          if (history.completed) {
            if (history.images.length === 0) {
              throw new ComfyUIAdapterError(
                'COMFYUI_INVALID_RESPONSE',
                'ComfyUI completed execution without producing an output image.',
                { retryable: false }
              );
            }
            outputRef = history.images[0];
            break;
          }
        }

        const queue = await this.adapter.getQueueStatus(5_000, abortController.signal);
        if (queue.runningPromptIds.includes(snapshot.promptId)) {
          record.isPromptRunningInWorker = true;
          snapshot.stageDetail = 'Running inference in ComfyUI worker';
        } else if (queue.pendingPromptIds.includes(snapshot.promptId)) {
          record.isPromptRunningInWorker = false;
          snapshot.stageDetail = 'Waiting in ComfyUI worker queue';
        }

        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, this.pollIntervalMs);
          const onAbort = () => {
            clearTimeout(timer);
            reject(new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Cancelled while polling ComfyUI', { retryable: true }));
          };
          if (abortController.signal.aborted) {
            clearTimeout(timer);
            reject(new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Cancelled while polling ComfyUI', { retryable: true }));
            return;
          }
          abortController.signal.addEventListener('abort', onAbort, { once: true });
        });
      }

      checkCancelled();

      snapshot.stageDetail = 'Retrieving and validating generated image';
      this.persistUpdate(snapshot);
      const imageBytes = await this.adapter.fetchResultAsset(outputRef!, 10_000, abortController.signal);
      const validatedImg = validateOutputImageBuffer(imageBytes, outputRef!.filename);

      checkCancelled();

      fs.mkdirSync(this.storageDir, { recursive: true });
      const ext = validatedImg.format === 'jpeg' ? 'jpg' : validatedImg.format;
      const safeOutName = `comfy_${snapshot.jobId.replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}`;
      const targetFilePath = path.join(this.storageDir, safeOutName);
      fs.writeFileSync(targetFilePath, imageBytes);

      // Final race guard: do not overwrite if cancelled concurrently
      if ((snapshot.state as ComfyUIJobState) === 'CANCELLED') {
        throw new ComfyUIAdapterError('COMFYUI_CANCELLED', 'Cancelled before completion commit', { retryable: true });
      }

      snapshot.state = 'COMPLETED';
      snapshot.stageDetail = 'Image generation completed';
      snapshot.completedAt = new Date().toISOString();
      snapshot.result = {
        imageUrl: `/api/media/images/${safeOutName}`,
        filePath: targetFilePath,
        fileSize: imageBytes.byteLength,
        filename: safeOutName,
        width: validatedImg.width ?? builtWorkflow.resolvedParams.width,
        height: validatedImg.height ?? builtWorkflow.resolvedParams.height,
        seed: builtWorkflow.resolvedParams.seed,
        promptId: snapshot.promptId,
        workflowTemplateId: snapshot.workflowTemplateId,
        workflowVersion: snapshot.workflowVersion,
        workflowSha256: snapshot.workflowSha256,
        provenance: snapshot.provenance,
      };
      this.persistUpdate(snapshot);
        },
        {
          enforceHeadroom: true,
          hostMetrics: this.hostMetrics,
          timeoutMs: this.admissionTimeoutMs,
          signal: abortController.signal,
        }
      );
    } catch (err: any) {
      if (snapshot.state === 'CANCELLED' || err?.code === 'COMFYUI_CANCELLED') {
        snapshot.state = 'CANCELLED';
        if (snapshot.workerInterruptionStatus === 'NOT_APPLICABLE') {
          snapshot.workerInterruptionStatus = snapshot.promptId ? 'INTERRUPT_FAILED' : 'NOT_SUBMITTED';
        }
        if (!snapshot.stageDetail || !snapshot.stageDetail.toLowerCase().includes('cancel')) {
          snapshot.stageDetail = 'Cancelled';
        }
        snapshot.errorCode = 'COMFYUI_CANCELLED';
        snapshot.errorMessage = err?.message || 'Image generation job was cancelled.';
        snapshot.retryable = true;
      } else if (err instanceof ResourceAdmissionError) {
        snapshot.state = 'FAILED';
        snapshot.stageDetail = `Blocked (${err.code})`;
        snapshot.errorCode = err.code;
        snapshot.errorMessage = err.message;
        snapshot.retryable = err.retryable;
      } else if (err instanceof ComfyUIAdapterError) {
        snapshot.state = 'FAILED';
        snapshot.stageDetail = `Failed (${err.code})`;
        snapshot.errorCode = err.code;
        snapshot.errorMessage = err.message;
        snapshot.retryable = err.retryable;
      } else {
        snapshot.state = 'FAILED';
        snapshot.stageDetail = 'Failed during resource admission or execution';
        snapshot.errorCode = err?.name === 'ResourceCoordinatorError' ? 'ADMISSION_FAILED' : 'INTERNAL_ERROR';
        snapshot.errorMessage = err?.message || 'Unexpected ComfyUI job failure.';
        snapshot.retryable = err?.name === 'ResourceCoordinatorError';
      }
      snapshot.completedAt = snapshot.completedAt || new Date().toISOString();
      this.persistUpdate(snapshot);
    }
  }
}

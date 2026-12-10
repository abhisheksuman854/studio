import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';
import {
  ComfyUIAdapter,
  ComfyUIAdapterError,
  type ComfyUITransport,
  type ComfyUITransportRequest,
  type ComfyUITransportResponse,
} from '../providers/comfyui_adapter.js';
import {
  buildApprovedWorkflow,
  validateOutputImageBuffer,
  validateWorkflowGraph,
} from '../providers/comfyui_workflows.js';
import { ComfyUIImageJobService } from '../providers/comfyui_image_job_service.js';

function jsonResp(status: number, payload: unknown): ComfyUITransportResponse {
  const text = JSON.stringify(payload);
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => payload,
    arrayBuffer: async () => Buffer.from(text).buffer,
    text: async () => text,
  };
}

function binResp(status: number, bytes: Buffer): ComfyUITransportResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => ({}),
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    text: async () => '',
  };
}

// Valid minimal 512x512 PNG header + IHDR
function makeValidPngBuffer(width = 512, height = 512): Buffer {
  // Signature (8) + IHDR (25) + IDAT (16) + IEND (12) = 61; pad IDAT data to >= 64 bytes
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8;
  ihdr[17] = 2;

  const idatPayload = Buffer.alloc(16, 0x01);
  const idat = Buffer.alloc(12 + idatPayload.length);
  idat.writeUInt32BE(idatPayload.length, 0);
  idat.write('IDAT', 4, 'ascii');
  idatPayload.copy(idat, 8);

  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ihdr,
    idat,
    iend,
  ]);
}

class HardeningFakeTransport implements ComfyUITransport {
  public submitCalls = 0;
  public interruptCalls: Array<{ promptId?: string }> = [];
  public failInterrupt = false;
  public completeAfterPolls = 1;
  public pollCount = 0;
  public runningIds = new Set<string>();
  public outputBytes: Buffer = makeValidPngBuffer(1024, 1024);

  async request(req: ComfyUITransportRequest): Promise<ComfyUITransportResponse> {
    const url = new URL(req.url);
    if (url.pathname === '/system_stats') {
      return jsonResp(200, { system: { comfyui_version: '0.3.10' }, devices: [] });
    }
    if (url.pathname === '/prompt' && req.method === 'POST') {
      this.submitCalls += 1;
      const id = `prompt-${this.submitCalls}`;
      this.runningIds.add(id);
      return jsonResp(200, { prompt_id: id, number: this.submitCalls, node_errors: {} });
    }
    if (url.pathname === '/queue' && req.method === 'GET') {
      return jsonResp(200, {
        queue_running: Array.from(this.runningIds).map((id, i) => [String(i + 1), id]),
        queue_pending: [],
      });
    }
    if (url.pathname === '/interrupt' && req.method === 'POST') {
      const body = req.body ? JSON.parse(req.body) : {};
      this.interruptCalls.push({ promptId: body.prompt_id });
      if (this.failInterrupt) {
        throw new ComfyUIAdapterError('COMFYUI_UNAVAILABLE', 'Interrupt endpoint unreachable', { retryable: true });
      }
      if (body.prompt_id) this.runningIds.delete(body.prompt_id);
      return jsonResp(200, {});
    }
    if (url.pathname === '/queue' && req.method === 'POST') {
      return jsonResp(200, {});
    }
    if (url.pathname.startsWith('/history/')) {
      const promptId = decodeURIComponent(url.pathname.replace('/history/', ''));
      this.pollCount += 1;
      if (this.pollCount < this.completeAfterPolls) return jsonResp(200, {});
      return jsonResp(200, {
        [promptId]: {
          status: { status_str: 'success', completed: true, messages: [] },
          outputs: { '12': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } },
        },
      });
    }
    if (url.pathname === '/view') {
      return binResp(200, this.outputBytes);
    }
    return jsonResp(404, {});
  }
}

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

test('Sprint 6.5.4: Unauthenticated & Cross-Tenant Isolation (jobs, characters, reference images, media assets)', async () => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
  const storageImages = path.resolve('./data/storage/images');
  fs.mkdirSync(storageImages, { recursive: true });
  const testAssetName = `comfy_tenant_isolation_${Date.now()}.png`;
  const testAssetPath = path.join(storageImages, testAssetName);
  fs.writeFileSync(testAssetPath, makeValidPngBuffer(512, 512));

  try {
    // Create User 1 and User 2 directly in SQLite (since /register is single-owner)
    const u1 = Number(
      db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('u1@auravo.studio', 's:h').lastInsertRowid
    );
    const u2 = Number(
      db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('u2@auravo.studio', 's:h').lastInsertRowid
    );
    const c1 = makeSession(db, u1);
    const c2 = makeSession(db, u2);

    const b1 = Number(
      db.prepare('INSERT INTO brands(ownerId, name) VALUES(?, ?)').run(u1, 'Brand One').lastInsertRowid
    );
    const char1 = Number(
      db
        .prepare(
          `INSERT INTO characters(ownerId, brandId, name, description, appearance, clothingStyle, visualPrompt, negativePrompt, referenceImage, generationModel)
           VALUES(?, ?, 'Priya', 'Dancer', 'Dark hair', 'Silk sari', 'Portrait', 'blurry', '/storage/images/priya_test.png', 'SDXL')`
        )
        .run(u1, b1).lastInsertRowid
    );

    const req = async (cookie: string | null, method: string, p: string, body?: unknown) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cookie) headers.cookie = cookie;
      const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    };

    // 1. Unauthenticated requests rejected with 401
    assert.equal((await req(null, 'POST', '/api/characters/comfyui/jobs', { prompt: 'Test' })).status, 401);
    assert.equal((await req(null, 'GET', '/api/characters/comfyui/jobs')).status, 401);
    assert.equal((await req(null, 'GET', '/api/characters/comfyui/jobs/comfy_123')).status, 401);
    assert.equal((await req(null, 'POST', '/api/characters/comfyui/jobs/comfy_123/cancel', {})).status, 401);
    assert.equal((await fetch(`${base}/api/media/images/${testAssetName}`)).status, 401);

    // 2. User 2 cannot create a job for User 1's characterId
    const crossCreate = await req(c2, 'POST', '/api/characters/comfyui/jobs', {
      characterId: char1,
      prompt: 'Cross tenant hijack',
    });
    assert.equal(crossCreate.status, 404);

    // 3. User 2 cannot list User 1's character jobs
    const crossList = await req(c2, 'GET', `/api/characters/comfyui/jobs?characterId=${char1}`);
    assert.equal(crossList.status, 404);

    // 4. User 1 creates a job; User 2 cannot read or cancel it
    const u1JobRes = await req(c1, 'POST', '/api/characters/comfyui/jobs', {
      characterId: char1,
      prompt: 'User 1 portrait',
    });
    assert.equal(u1JobRes.status, 202);
    const jobId = u1JobRes.body.job.jobId;

    assert.equal((await req(c2, 'GET', `/api/characters/comfyui/jobs/${jobId}`)).status, 404);
    assert.equal((await req(c2, 'POST', `/api/characters/comfyui/jobs/${jobId}/cancel`, {})).status, 404);

    // 5. Persisted ComfyUI output asset owned by User 1 is blocked (403) for User 2
    db.prepare(
      `INSERT INTO comfyui_jobs (
        jobId, ownerId, characterId, generationRequestId, state, stageDetail,
        workflowTemplateId, workflowVersion, workflowSha256, provenanceJson, requestMetadataJson,
        outputFilename, createdAt
      ) VALUES (?, ?, ?, ?, 'COMPLETED', 'Done', 'sdxl_portrait_v1', '1.0.0', 'abc', '{}', '{}', ?, ?)`
    ).run('comfy_asset_test_1', u1, char1, 'genreq_asset_1', testAssetName, new Date().toISOString());

    const u2AssetResp = await fetch(`${base}/api/media/images/${testAssetName}`, { headers: { cookie: c2 } });
    assert.equal(u2AssetResp.status, 403);

    const u1AssetResp = await fetch(`${base}/api/media/images/${testAssetName}`, { headers: { cookie: c1 } });
    assert.equal(u1AssetResp.status, 200);

    // 6. User 2 cannot reference User 1's outputFilename in identityConditioning
    const crossRef = await req(c2, 'POST', '/api/characters/comfyui/jobs', {
      templateId: 'sdxl_ipadapter_plus_face_v1',
      prompt: 'Steal reference image',
      identityConditioning: {
        mode: 'IP_ADAPTER_PLUS_FACE_VIT_H',
        referenceImageFilename: testAssetName,
      },
    });
    assert.equal(crossRef.status, 403);
  } finally {
    srv.close();
    db.close();
    if (fs.existsSync(testAssetPath)) fs.unlinkSync(testAssetPath);
  }
});

test('Sprint 6.5.4: Durable SQLite persistence, interrupted-job recovery, and duplicate-submission prevention', async () => {
  const db = openDb(':memory:');
  const u1 = Number(
    db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('persist@auravo.studio', 's:h').lastInsertRowid
  );
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_persist_'));

  try {
    // Seed an interrupted RUNNING job from a "previous process"
    db.prepare(
      `INSERT INTO comfyui_jobs (
        jobId, ownerId, characterId, generationRequestId, state, stageDetail, promptId,
        workflowTemplateId, workflowVersion, workflowSha256, provenanceJson, requestMetadataJson,
        createdAt, startedAt
      ) VALUES ('comfy_interrupted_1', ?, NULL, 'req_old_1', 'RUNNING', 'Running inference', 'prompt-old-1',
        'sdxl_portrait_v1', '1.0.0', 'deadbeef', '{}', '{"prompt":"x","negativePrompt":"","width":1024,"height":1024,"seed":1,"randomizeSeed":false,"identityConditioning":{"mode":"NONE"}}',
        ?, ?)`
    ).run(u1, new Date().toISOString(), new Date().toISOString());

    const transport = new HardeningFakeTransport();
    const service = new ComfyUIImageJobService({
      db,
      adapter: new ComfyUIAdapter({ transport }),
      storageDir: tmpStorage,
      pollIntervalMs: 10,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });

    // Interrupted job must be FAILED (INTERRUPTED_BY_RESTART), never COMPLETED, and never auto-resubmitted
    const recovered = service.getJob('comfy_interrupted_1', u1);
    assert.equal(recovered?.state, 'FAILED');
    assert.equal(recovered?.errorCode, 'INTERRUPTED_BY_RESTART');
    assert.equal(recovered?.retryable, true);
    assert.equal(transport.submitCalls, 0);

    // Duplicate-submission prevention for same (ownerId, generationRequestId)
    const j1 = service.enqueueJob(u1, { generationRequestId: 'idempotent-req-1', prompt: 'Portrait A', seed: 10 });
    const j2 = service.enqueueJob(u1, { generationRequestId: 'idempotent-req-1', prompt: 'Portrait A', seed: 10 });
    assert.equal(j1.jobId, j2.jobId);

    const done = await service.waitForJob(j1.jobId);
    assert.equal(done?.state, 'COMPLETED');
    assert.equal(transport.submitCalls, 1);

    // Subsequent identical generationRequestId returns completed job without resubmitting
    const j3 = service.enqueueJob(u1, { generationRequestId: 'idempotent-req-1', prompt: 'Portrait A', seed: 10 });
    assert.equal(j3.jobId, j1.jobId);
    assert.equal(transport.submitCalls, 1);

    // Retention pruning removes expired terminal jobs only
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE comfyui_jobs SET completedAt = ? WHERE jobId = ?').run(oldDate, 'comfy_interrupted_1');
    const pruned = service.pruneOldTerminalJobs(7 * 24 * 60 * 60 * 1000);
    assert.equal(pruned, 1);
    assert.equal(service.getJob('comfy_interrupted_1', u1), undefined);
  } finally {
    db.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

test('Sprint 6.5.4: Real cancellation semantics (before submission, after submission, failed interrupt, terminal race)', async () => {
  const db = openDb(':memory:');
  const u1 = Number(
    db.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('cancel@auravo.studio', 's:h').lastInsertRowid
  );
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_cancel_'));

  try {
    // 1. Cancel before ComfyUI submission -> prevents submitWorkflow, sets NOT_SUBMITTED
    const t1 = new HardeningFakeTransport();
    const coord1 = new ResourceCoordinator();
    const s1 = new ComfyUIImageJobService({
      db,
      adapter: new ComfyUIAdapter({ transport: t1 }),
      coordinator: coord1,
      storageDir: tmpStorage,
      pollIntervalMs: 20,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j1 = s1.enqueueJob(u1, { prompt: 'Cancel before submit' });
    const c1 = await s1.cancelJob(j1.jobId, u1);
    assert.equal(c1?.state, 'CANCELLED');
    assert.equal(c1?.workerInterruptionStatus, 'NOT_SUBMITTED');
    await s1.waitForJob(j1.jobId);
    assert.equal(t1.submitCalls, 0);
    assert.equal(coord1.getActiveReservation(), null);

    // 2. Cancel after submission when /interrupt succeeds -> INTERRUPTED + promptId sent
    const t2 = new HardeningFakeTransport();
    t2.completeAfterPolls = 100;
    const coord2 = new ResourceCoordinator();
    const s2 = new ComfyUIImageJobService({
      db,
      adapter: new ComfyUIAdapter({ transport: t2 }),
      coordinator: coord2,
      storageDir: tmpStorage,
      pollIntervalMs: 15,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j2 = s2.enqueueJob(u1, { prompt: 'Cancel after submit' });
    for (let i = 0; i < 40; i++) {
      if (s2.getJob(j2.jobId, u1)?.state === 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const c2 = await s2.cancelJob(j2.jobId, u1);
    assert.equal(c2?.state, 'CANCELLED');
    assert.equal(c2?.workerInterruptionStatus, 'INTERRUPTED');
    assert.equal(t2.interruptCalls[0]?.promptId, 'prompt-1');
    await s2.waitForJob(j2.jobId);
    assert.equal(coord2.getActiveReservation(), null);

    // 3. Cancel when /interrupt fails -> INTERRUPT_FAILED reported accurately, reservation still released
    const t3 = new HardeningFakeTransport();
    t3.completeAfterPolls = 100;
    t3.failInterrupt = true;
    const coord3 = new ResourceCoordinator();
    const s3 = new ComfyUIImageJobService({
      db,
      adapter: new ComfyUIAdapter({ transport: t3 }),
      coordinator: coord3,
      storageDir: tmpStorage,
      pollIntervalMs: 15,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j3 = s3.enqueueJob(u1, { prompt: 'Cancel with failed interrupt' });
    for (let i = 0; i < 40; i++) {
      if (s3.getJob(j3.jobId, u1)?.state === 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const c3 = await s3.cancelJob(j3.jobId, u1);
    assert.equal(c3?.state, 'CANCELLED');
    assert.equal(c3?.workerInterruptionStatus, 'INTERRUPT_FAILED');
    assert.ok(c3?.stageDetail.includes('interruption failed'));
    await s3.waitForJob(j3.jobId);
    assert.equal(coord3.getActiveReservation(), null);

    // 4. Cancel on already COMPLETED job does NOT overwrite COMPLETED
    const t4 = new HardeningFakeTransport();
    const s4 = new ComfyUIImageJobService({
      db,
      adapter: new ComfyUIAdapter({ transport: t4 }),
      storageDir: tmpStorage,
      pollIntervalMs: 10,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j4 = s4.enqueueJob(u1, { prompt: 'Already done' });
    await s4.waitForJob(j4.jobId);
    const afterCancel = await s4.cancelJob(j4.jobId, u1);
    assert.equal(afterCancel?.state, 'COMPLETED');
  } finally {
    db.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

test('Sprint 6.5.4: Workflow graph slot validation, unauthorized model refs, and invalid output image rejection', async () => {
  // Invalid output slot index on SaveImage (0 outputs) or CheckpointLoaderSimple (max 3)
  assert.throws(
    () =>
      validateWorkflowGraph({
        '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sd_xl_base_1.0.safetensors' } },
        '2': { class_type: 'CLIPTextEncode', inputs: { text: 'hello', clip: ['1', 9] } },
      }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );

  // Unauthorized model references rejected
  assert.throws(
    () =>
      buildApprovedWorkflow({
        templateId: 'sdxl_portrait_v1',
        prompt: 'Portrait',
        checkpointName: 'unapproved_custom_model.safetensors',
      }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );
  assert.throws(
    () =>
      buildApprovedWorkflow({
        templateId: 'sdxl_portrait_v1',
        prompt: 'Portrait',
        vaeName: 'unapproved_vae.safetensors',
      }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );

  // Output image validation rejects non-image payloads & oversized PNG dimensions
  assert.throws(
    () => validateOutputImageBuffer(Buffer.from('<html>not an image</html>')),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_INVALID_RESPONSE'
  );
  assert.throws(
    () => validateOutputImageBuffer(makeValidPngBuffer(9000, 9000)),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_INVALID_RESPONSE'
  );

  // End-to-end job fails cleanly if ComfyUI /view returns non-image bytes
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_badimg_'));
  try {
    const tBad = new HardeningFakeTransport();
    tBad.outputBytes = Buffer.from('{"error":"not a png"}');
    const svc = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport: tBad }),
      storageDir: tmpStorage,
      pollIntervalMs: 10,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j = svc.enqueueJob(1, { prompt: 'Bad image test' });
    const res = await svc.waitForJob(j.jobId);
    assert.equal(res?.state, 'FAILED');
    assert.equal(res?.errorCode, 'COMFYUI_INVALID_RESPONSE');
    assert.equal(fs.readdirSync(tmpStorage).length, 0);
  } finally {
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

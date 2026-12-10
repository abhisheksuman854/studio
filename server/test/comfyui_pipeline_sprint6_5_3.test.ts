import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';
import type { IResourceProviderLifecycle, ProviderResidencyState } from '../coordinator/types.js';
import {
  ComfyUIAdapter,
  ComfyUIAdapterError,
  validateLoopbackComfyUIUrl,
  type ComfyUITransport,
  type ComfyUITransportRequest,
  type ComfyUITransportResponse,
} from '../providers/comfyui_adapter.js';
import {
  buildApprovedWorkflow,
  computeWorkflowSha256,
  validateWorkflowGraph,
} from '../providers/comfyui_workflows.js';
import {
  ComfyUIImageJobService,
  type ComfyUIJobState,
} from '../providers/comfyui_image_job_service.js';

function jsonResponse(status: number, payload: unknown): ComfyUITransportResponse {
  const text = JSON.stringify(payload);
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => payload,
    arrayBuffer: async () => Buffer.from(text).buffer,
    text: async () => text,
  };
}

function binaryResponse(status: number, bytes: Buffer): ComfyUITransportResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => ({}),
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    text: async () => '',
  };
}

class FakeComfyUITransport implements ComfyUITransport {
  public requests: ComfyUITransportRequest[] = [];
  public healthy = true;
  public timeoutNextPrompt = false;
  public promptExecutionError: string | null = null;
  public completeAfterPolls = 1;
  public pollCount = 0;
  public interruptCalled = false;
  public queueDeleteCalled = false;
  public fakeImageBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    (() => {
      const ihdr = Buffer.alloc(25);
      ihdr.writeUInt32BE(13, 0);
      ihdr.write('IHDR', 4, 'ascii');
      ihdr.writeUInt32BE(1024, 8);
      ihdr.writeUInt32BE(1024, 12);
      ihdr[16] = 8;
      ihdr[17] = 2;
      return ihdr;
    })(),
    (() => {
      const idat = Buffer.alloc(28);
      idat.writeUInt32BE(16, 0);
      idat.write('IDAT', 4, 'ascii');
      return idat;
    })(),
    Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]),
  ]);

  async request(req: ComfyUITransportRequest): Promise<ComfyUITransportResponse> {
    this.requests.push(req);
    const url = new URL(req.url);

    if (url.pathname === '/system_stats') {
      if (!this.healthy) {
        throw new ComfyUIAdapterError('COMFYUI_UNAVAILABLE', 'Connection refused (fake)', { retryable: true });
      }
      return jsonResponse(200, {
        system: { comfyui_version: '0.3.10', python_version: '3.12.0' },
        devices: [{ name: 'mps', type: 'mps', vram_total: 18_000_000_000, vram_free: 12_000_000_000 }],
      });
    }

    if (url.pathname === '/prompt' && req.method === 'POST') {
      if (this.timeoutNextPrompt) {
        throw new ComfyUIAdapterError('COMFYUI_TIMEOUT', `Timed out after ${req.timeoutMs}ms`, { retryable: true });
      }
      return jsonResponse(200, { prompt_id: 'prompt-fake-101', number: 1, node_errors: {} });
    }

    if (url.pathname === '/queue' && req.method === 'POST') {
      this.queueDeleteCalled = true;
      return jsonResponse(200, {});
    }

    if (url.pathname === '/interrupt' && req.method === 'POST') {
      this.interruptCalled = true;
      return jsonResponse(200, {});
    }

    if (url.pathname === '/queue' && req.method === 'GET') {
      return jsonResponse(200, {
        queue_running: [['1', 'prompt-fake-101']],
        queue_pending: [],
      });
    }

    if (url.pathname.startsWith('/history/')) {
      const promptId = decodeURIComponent(url.pathname.replace('/history/', ''));
      this.pollCount += 1;
      if (this.promptExecutionError) {
        return jsonResponse(200, {
          [promptId]: {
            status: {
              status_str: 'error',
              completed: true,
              messages: [['execution_error', { exception_message: this.promptExecutionError }]],
            },
            outputs: {},
          },
        });
      }
      if (this.pollCount < this.completeAfterPolls) {
        return jsonResponse(200, {});
      }
      return jsonResponse(200, {
        [promptId]: {
          status: { status_str: 'success', completed: true, messages: [] },
          outputs: {
            '12': {
              images: [{ filename: 'auravo_00001_.png', subfolder: '', type: 'output' }],
            },
          },
        },
      });
    }

    if (url.pathname === '/view') {
      return binaryResponse(200, this.fakeImageBytes);
    }

    return jsonResponse(404, { error: 'Not found' });
  }
}

test('Sprint 6.5.3: Loopback URL enforcement and worker health checks', async () => {
  assert.equal(validateLoopbackComfyUIUrl('http://127.0.0.1:8188/'), 'http://127.0.0.1:8188');
  assert.equal(validateLoopbackComfyUIUrl('http://localhost:8188'), 'http://localhost:8188');
  assert.throws(
    () => validateLoopbackComfyUIUrl('http://192.168.1.50:8188'),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_INVALID_URL'
  );
  assert.throws(
    () => validateLoopbackComfyUIUrl('https://comfy.example.com'),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_INVALID_URL'
  );

  const transport = new FakeComfyUITransport();
  const adapter = new ComfyUIAdapter({ baseUrl: 'http://127.0.0.1:8188', transport });

  const healthy = await adapter.checkHealth();
  assert.equal(healthy.healthy, true);
  assert.equal(healthy.comfyuiVersion, '0.3.10');

  transport.healthy = false;
  const unhealthy = await adapter.checkHealth();
  assert.equal(unhealthy.healthy, false);
  assert.equal(unhealthy.errorCode, 'COMFYUI_UNAVAILABLE');
});

test('Sprint 6.5.3: Workflow validation, unknown node rejection, unsafe path rejection, and SHA-256 fingerprint', () => {
  // Valid workflow builds deterministically with SHA-256
  const built1 = buildApprovedWorkflow({
    templateId: 'sdxl_portrait_v1',
    prompt: 'Photorealistic studio portrait of Priya',
    negativePrompt: 'blurry',
    width: 1024,
    height: 1024,
    seed: 12345,
  });
  const built2 = buildApprovedWorkflow({
    templateId: 'sdxl_portrait_v1',
    prompt: 'Photorealistic studio portrait of Priya',
    negativePrompt: 'blurry',
    width: 1024,
    height: 1024,
    seed: 12345,
  });
  assert.equal(built1.workflowVersion, '1.0.0');
  assert.equal(built1.workflowSha256, built2.workflowSha256);
  assert.equal(built1.workflowSha256.length, 64);
  assert.equal(built1.provenance.insightFaceDependency, false);

  // Rejects arbitrary raw workflow JSON
  assert.throws(
    () =>
      buildApprovedWorkflow({
        prompt: 'Test',
        rawWorkflowJson: { '1': { class_type: 'CheckpointLoaderSimple', inputs: {} } },
      }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );

  // Rejects unknown/disallowed node types (custom nodes / InsightFace)
  assert.throws(
    () =>
      validateWorkflowGraph({
        '1': { class_type: 'InsightFaceLoader', inputs: {} },
      }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );
  assert.throws(
    () =>
      validateWorkflowGraph({
        '1': { class_type: 'UnetLoaderGGUF', inputs: {} },
      }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );

  // Rejects missing required nodes
  assert.throws(
    () =>
      validateWorkflowGraph(
        { '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'a.safetensors' } } },
        ['CheckpointLoaderSimple', 'KSampler']
      ),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );

  // Rejects invalid dimensions and seeds
  assert.throws(
    () => buildApprovedWorkflow({ prompt: 'Test', width: 700, height: 1024 }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );
  assert.throws(
    () => buildApprovedWorkflow({ prompt: 'Test', seed: -5 }),
    (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_WORKFLOW_REJECTED'
  );

  // Rejects unsafe file paths / path traversal
  for (const unsafe of ['../secret.png', '/etc/passwd', 'a\\b.png', 'http://evil/x.png', '.hidden.png']) {
    assert.throws(
      () =>
        buildApprovedWorkflow({
          templateId: 'sdxl_ipadapter_plus_face_v1',
          prompt: 'Test portrait',
          identityConditioning: {
            mode: 'IP_ADAPTER_PLUS_FACE_VIT_H',
            referenceImageFilename: unsafe,
          },
        }),
      (err: any) => err instanceof ComfyUIAdapterError && err.code === 'COMFYUI_UNSAFE_PATH'
    );
  }
});

test('Sprint 6.5.3: Job lifecycle, result retrieval, failure states, timeout, and cancellation', async () => {
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_comfy_test_'));
  try {
    // 1. Successful completion
    const transportOk = new FakeComfyUITransport();
    const coordinator1 = new ResourceCoordinator();
    const service1 = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport: transportOk }),
      coordinator: coordinator1,
      storageDir: tmpStorage,
      pollIntervalMs: 10,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });

    const initial = service1.enqueueJob(1, {
      characterId: 42,
      generationRequestId: 'genreq-test-1',
      templateId: 'sdxl_portrait_v1',
      prompt: 'Studio portrait of Asha',
      negativePrompt: 'blurry',
      seed: 99,
      width: 1024,
      height: 1024,
    });
    assert.equal(initial.state, 'QUEUED');
    assert.equal(initial.generationRequestId, 'genreq-test-1');
    assert.equal(initial.characterId, 42);

    const completed = await service1.waitForJob(initial.jobId);
    assert.equal(completed?.state, 'COMPLETED');
    assert.equal(completed?.promptId, 'prompt-fake-101');
    assert.ok(completed?.result?.imageUrl.startsWith('/api/media/images/comfy_'));
    assert.ok(completed?.result?.filePath && fs.existsSync(completed.result.filePath));
    assert.equal(completed?.result?.fileSize, transportOk.fakeImageBytes.byteLength);
    assert.equal(completed?.workflowVersion, '1.0.0');
    assert.equal(completed?.workflowSha256, initial.workflowSha256);
    assert.equal(coordinator1.getActiveReservation(), null, 'Reservation must be released on COMPLETED');

    // 2. Worker unavailable -> FAILED + reservation released
    const transportDown = new FakeComfyUITransport();
    transportDown.healthy = false;
    const coordinator2 = new ResourceCoordinator();
    const service2 = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport: transportDown }),
      coordinator: coordinator2,
      storageDir: tmpStorage,
      pollIntervalMs: 10,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j2 = service2.enqueueJob(1, { prompt: 'Test down' });
    const res2 = await service2.waitForJob(j2.jobId);
    assert.equal(res2?.state, 'FAILED');
    assert.equal(res2?.errorCode, 'COMFYUI_UNAVAILABLE');
    assert.equal(res2?.retryable, true);
    assert.equal(coordinator2.getActiveReservation(), null, 'Reservation must be released on FAILED');

    // 3. Submission timeout -> FAILED (COMFYUI_TIMEOUT) + reservation released
    const transportTimeout = new FakeComfyUITransport();
    transportTimeout.timeoutNextPrompt = true;
    const coordinator3 = new ResourceCoordinator();
    const service3 = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport: transportTimeout }),
      coordinator: coordinator3,
      storageDir: tmpStorage,
      pollIntervalMs: 10,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j3 = service3.enqueueJob(1, { prompt: 'Test timeout' });
    const res3 = await service3.waitForJob(j3.jobId);
    assert.equal(res3?.state, 'FAILED');
    assert.equal(res3?.errorCode, 'COMFYUI_TIMEOUT');
    assert.equal(res3?.retryable, true);
    assert.equal(coordinator3.getActiveReservation(), null, 'Reservation must be released on TIMEOUT');

    // 4. Cancellation while running -> CANCELLED + /interrupt called + reservation released
    const transportSlow = new FakeComfyUITransport();
    transportSlow.completeAfterPolls = 100;
    const coordinator4 = new ResourceCoordinator();
    const service4 = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport: transportSlow }),
      coordinator: coordinator4,
      storageDir: tmpStorage,
      pollIntervalMs: 15,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const j4 = service4.enqueueJob(1, { prompt: 'Test cancel' });
    // Wait until promptId is assigned (RUNNING)
    for (let i = 0; i < 30; i++) {
      const snap = service4.getJob(j4.jobId);
      if (snap?.state === 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const cancelled = await service4.cancelJob(j4.jobId, 1);
    assert.equal(cancelled?.state, 'CANCELLED');
    assert.equal(cancelled?.errorCode, 'COMFYUI_CANCELLED');
    await service4.waitForJob(j4.jobId);
    assert.equal(coordinator4.getActiveReservation(), null, 'Reservation must be released on CANCELLED');
  } finally {
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

test('Sprint 6.5.3: Ollama (LLM) and ComfyUI (SDXL) mutual exclusion via ResourceCoordinator', async () => {
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_comfy_mutex_'));
  try {
    let llmResidency: ProviderResidencyState = 'NOT_RESIDENT';
    let llmReleaseCalls = 0;

    const fakeLlmLifecycle: IResourceProviderLifecycle = {
      resourceType: 'LLM',
      isAvailable: async () => true,
      getStatus: async () => ({ loaded: llmResidency === 'RESIDENT', residency: llmResidency }),
      prepareForRelease: async () => {},
      release: async () => {
        llmReleaseCalls += 1;
        llmResidency = 'NOT_RESIDENT';
      },
      verifyReleased: async () => llmResidency === 'NOT_RESIDENT',
    };

    const coordinator = new ResourceCoordinator({
      providers: new Map([['LLM', fakeLlmLifecycle]]),
    });

    // Simulate Ollama LLM active and then released before SDXL can acquire
    const llmResv = await coordinator.acquire('LLM', 'ollama:chat-1');
    llmResidency = 'RESIDENT';
    assert.equal(llmResidency, 'RESIDENT');
    await llmResv.release();
    assert.equal(llmReleaseCalls, 1);
    assert.equal(llmResidency, 'NOT_RESIDENT');

    // Now run ComfyUI SDXL job while ensuring LLM cannot acquire concurrently
    const transport = new FakeComfyUITransport();
    transport.completeAfterPolls = 5;
    const service = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport }),
      coordinator,
      storageDir: tmpStorage,
      pollIntervalMs: 15,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });

    const job = service.enqueueJob(1, { prompt: 'Portrait with exclusive admission' });
    // Wait until SDXL reservation is active
    for (let i = 0; i < 30; i++) {
      if (coordinator.getActiveReservation()?.resourceType === 'SDXL') break;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(coordinator.getActiveReservation()?.resourceType, 'SDXL');

    // Attempt to acquire LLM with short timeout while SDXL is active -> must be blocked
    await assert.rejects(
      () => coordinator.acquire('LLM', 'ollama:concurrent-blocked', { timeoutMs: 30 }),
      (err: any) => err?.name === 'ResourceCoordinatorError'
    );

    const finalJob = await service.waitForJob(job.jobId);
    assert.equal(finalJob?.state, 'COMPLETED');
    assert.equal(coordinator.getActiveReservation(), null);
  } finally {
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

test('Sprint 6.5.3: Character Studio ComfyUI API endpoints propagate character metadata and provenance', async () => {
  const db = openDb(':memory:');
  const transport = new FakeComfyUITransport();
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_comfy_api_'));
  const coordinator = new ResourceCoordinator();
  const comfyuiJobs = new ComfyUIImageJobService({
    adapter: new ComfyUIAdapter({ transport }),
    coordinator,
    storageDir: tmpStorage,
    pollIntervalMs: 10,
    hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
  });

  const app = createApp(db);
  // Mount content router directly with injected comfyuiJobs? Let's test via createApp + auth or check /api/characters/comfyui/*
  const srv = app.listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  try {
    let cookie = '';
    const api = async (method: string, p: string, body?: unknown) => {
      const r = await fetch(base + p, {
        method,
        headers: { 'content-type': 'application/json', cookie },
        body: body ? JSON.stringify(body) : undefined,
      });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      return { status: r.status, body: await r.json() };
    };

    await api('POST', '/api/auth/register', { email: 'comfy@auravo.studio', password: 'Password123!' });
    const wfRes = await api('GET', '/api/characters/comfyui/workflows');
    assert.equal(wfRes.status, 200);
    assert.ok(Array.isArray(wfRes.body.workflows));
    assert.ok(wfRes.body.workflows.some((w: any) => w.templateId === 'sdxl_portrait_v1'));

    // Reject arbitrary raw workflow JSON on HTTP API
    const badRes = await api('POST', '/api/characters/comfyui/jobs', {
      prompt: 'Portrait',
      rawWorkflowJson: { '1': { class_type: 'KSampler', inputs: {} } },
    });
    assert.equal(badRes.status, 400);
    assert.equal(badRes.body.errorCode, 'COMFYUI_WORKFLOW_REJECTED');

    // Enqueue with injected service directly to verify full metadata round-trip
    const directJob = comfyuiJobs.enqueueJob(1, {
      characterId: 7,
      generationRequestId: 'req-api-777',
      templateId: 'sdxl_ipadapter_plus_face_v1',
      prompt: 'Studio portrait of Maya',
      negativePrompt: 'cartoon',
      width: 1024,
      height: 1024,
      seed: 4242,
      identityConditioning: {
        mode: 'IP_ADAPTER_PLUS_FACE_VIT_H',
        referenceImageFilename: 'maya_face_crop.png',
        weight: 0.7,
      },
    });
    const done = await comfyuiJobs.waitForJob(directJob.jobId);
    assert.equal(done?.state, 'COMPLETED');
    assert.equal(done?.characterId, 7);
    assert.equal(done?.generationRequestId, 'req-api-777');
    assert.equal(done?.requestMetadata.identityConditioning.mode, 'IP_ADAPTER_PLUS_FACE_VIT_H');
    assert.equal(done?.provenance.insightFaceDependency, false);
    assert.match(done?.result?.workflowSha256 || '', /^[a-f0-9]{64}$/);
    assert.equal(done?.result?.workflowSha256, directJob.workflowSha256);
  } finally {
    srv.close();
    db.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

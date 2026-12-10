import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComfyUIAdapter } from '../providers/comfyui_adapter.js';
import { ComfyUIImageJobService } from '../providers/comfyui_image_job_service.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';

const GB = 1024 * 1024 * 1024;
const VALID_PNG = Buffer.concat([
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
    const idat = Buffer.alloc(256);
    idat.writeUInt32BE(244, 0);
    idat.write('IDAT', 4, 'ascii');
    return idat;
  })(),
  Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]),
]);

const HEALTHY_HOST = {
  totalRamBytes: 18 * GB,
  availableRamBytes: 12 * GB,
  freeDiskBytes: 50 * GB,
};

const LOW_MEM_HOST = {
  totalRamBytes: 18 * GB,
  availableRamBytes: 4.5 * GB,
  freeDiskBytes: 50 * GB,
};

function makeFakeAdapter(options?: { executionError?: string }) {
  return new ComfyUIAdapter({
    transport: {
      request: async (req) => {
        const url = req.url;
        const json = (payload: unknown) => ({
          status: 200,
          ok: true,
          json: async () => payload,
          arrayBuffer: async () => Buffer.from(JSON.stringify(payload)).buffer,
          text: async () => JSON.stringify(payload),
        });
        if (url.endsWith('/system_stats')) {
          return json({ system: { os: 'darwin' }, devices: [{ type: 'mps' }] });
        }
        if (url.endsWith('/prompt')) {
          return json({ prompt_id: 'p_adm_1', number: 1 });
        }
        if (url.includes('/history/')) {
          if (options?.executionError) {
            return json({
              p_adm_1: {
                status: {
                  completed: false,
                  status_str: 'error',
                  messages: [['execution_error', { exception_message: options.executionError }]],
                },
                outputs: {},
              },
            });
          }
          return json({
            p_adm_1: {
              status: { completed: true, status_str: 'success' },
              outputs: { '9': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } },
            },
          });
        }
        if (url.includes('/view')) {
          return {
            status: 200,
            ok: true,
            json: async () => ({}),
            arrayBuffer: async () => Uint8Array.from(VALID_PNG).buffer,
            text: async () => '',
          };
        }
        if (url.endsWith('/queue')) {
          return json({ queue_running: [], queue_pending: [] });
        }
        return { status: 404, ok: false, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' };
      },
    },
  });
}

async function waitForTerminal(svc: ComfyUIImageJobService, jobId: string) {
  for (let i = 0; i < 60; i++) {
    const snap = svc.getJob(jobId);
    if (snap && (snap.state === 'COMPLETED' || snap.state === 'FAILED' || snap.state === 'CANCELLED')) {
      return snap;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Job ${jobId} did not reach terminal state`);
}

test('Sprint 7.4.4 Workstream 1: ComfyUI live SDXL admission, mutual exclusion, duplicate prevention & lock release', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-comfy-adm-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // 1. Insufficient headroom rejects before acquiring coordinator lock
  {
    const coordinator = new ResourceCoordinator();
    const svc = new ComfyUIImageJobService({
      adapter: makeFakeAdapter(),
      coordinator,
      storageDir: tmpDir,
      hostMetrics: LOW_MEM_HOST,
      pollIntervalMs: 10,
    });
    const job = svc.enqueueJob(1, { prompt: 'Realistic studio portrait of an adult woman' });
    const done = await waitForTerminal(svc, job.jobId);
    assert.equal(done.state, 'FAILED');
    assert.equal(done.errorCode, 'TEMPORARY_RESOURCE_PRESSURE');
    assert.equal(coordinator.getState(), 'IDLE');
    assert.equal(coordinator.getSnapshot().activeReservation, null);
  }

  // 2. Successful admission executes and releases lock cleanly
  {
    const coordinator = new ResourceCoordinator();
    const svc = new ComfyUIImageJobService({
      adapter: makeFakeAdapter(),
      coordinator,
      storageDir: tmpDir,
      hostMetrics: HEALTHY_HOST,
      pollIntervalMs: 10,
    });
    const job = svc.enqueueJob(1, {
      prompt: 'Photorealistic portrait of Aria, natural lighting',
      generationRequestId: 'req_dup_guard_1',
    });
    // Duplicate active request returns the same jobId (prevents duplicate concurrent runs)
    const dup = svc.enqueueJob(1, {
      prompt: 'Photorealistic portrait of Aria, natural lighting',
      generationRequestId: 'req_dup_guard_1',
    });
    assert.equal(dup.jobId, job.jobId);

    const done = await waitForTerminal(svc, job.jobId);
    assert.equal(done.state, 'COMPLETED', `${done.errorCode}: ${done.errorMessage}`);
    assert.ok(done.result?.filename?.startsWith('comfy_'));
    assert.equal(coordinator.getState(), 'IDLE');
  }

  // 3. Concurrent LLM / CPU_VIDEO_RENDER reservation blocks SDXL until timeout
  {
    const coordinator = new ResourceCoordinator();
    const llmRes = await coordinator.acquire('LLM', 'ollama:qwen2.5:1.5b', { timeoutMs: 2000 });
    const svc = new ComfyUIImageJobService({
      adapter: makeFakeAdapter(),
      coordinator,
      storageDir: tmpDir,
      hostMetrics: HEALTHY_HOST,
      admissionTimeoutMs: 60,
      pollIntervalMs: 10,
    });
    const job = svc.enqueueJob(1, { prompt: 'Portrait blocked by active LLM' });
    const done = await waitForTerminal(svc, job.jobId);
    assert.equal(done.state, 'FAILED');
    assert.equal(done.errorCode, 'JOB_TIMEOUT');
    await llmRes.release();
    assert.equal(coordinator.getState(), 'IDLE');
  }

  // 4. Failed ComfyUI execution guarantees coordinator lock release
  {
    const coordinator = new ResourceCoordinator();
    const svc = new ComfyUIImageJobService({
      adapter: makeFakeAdapter({ executionError: 'Simulated OOM in node' }),
      coordinator,
      storageDir: tmpDir,
      hostMetrics: HEALTHY_HOST,
      pollIntervalMs: 10,
    });
    const job = svc.enqueueJob(1, { prompt: 'Portrait that fails in worker' });
    const done = await waitForTerminal(svc, job.jobId);
    assert.equal(done.state, 'FAILED');
    assert.equal(done.errorCode, 'COMFYUI_EXECUTION_FAILED');
    assert.equal(coordinator.getState(), 'IDLE');
    assert.equal(coordinator.getSnapshot().activeReservation, null);
  }
});

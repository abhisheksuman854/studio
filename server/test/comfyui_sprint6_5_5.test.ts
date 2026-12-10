import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDb } from '../db.js';
import {
  ComfyUIAdapter,
  ComfyUIAdapterError,
  MIN_SUPPORTED_COMFYUI_VERSION,
  type ComfyUITransport,
  type ComfyUITransportRequest,
  type ComfyUITransportResponse,
} from '../providers/comfyui_adapter.js';
import { validateOutputImageBuffer } from '../providers/comfyui_workflows.js';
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

function makePng(width: number, height: number, includeIend = true): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8;
  ihdr[17] = 2;
  const idat = Buffer.alloc(28);
  idat.writeUInt32BE(16, 0);
  idat.write('IDAT', 4, 'ascii');
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return includeIend ? Buffer.concat([sig, ihdr, idat, iend]) : Buffer.concat([sig, ihdr, idat]);
}

function makeJpeg(width: number, height: number, includeEoi = true): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  // SOF0 marker: FF C0, length 11 (0x000B), precision 8, height(2), width(2), components 3
  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(11, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3;
  // SOS + dummy scan data >= 64 bytes total
  const sos = Buffer.alloc(50, 0x11);
  sos[0] = 0xff;
  sos[1] = 0xda;
  sos.writeUInt16BE(12, 2);
  const eoi = Buffer.from([0xff, 0xd9]);
  return includeEoi ? Buffer.concat([soi, sof0, sos, eoi]) : Buffer.concat([soi, sof0, sos]);
}

function makeWebpVP8L(width: number, height: number, truncate = false): Buffer {
  const buf = Buffer.alloc(64);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(truncate ? 128 : 56, 4); // riffSize + 8 <= buf.length
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(36, 16);
  buf[20] = 0x2f; // VP8L signature byte
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[21] = wMinus1 & 0xff;
  buf[22] = ((wMinus1 >> 8) & 0x3f) | ((hMinus1 & 0x03) << 6);
  buf[23] = (hMinus1 >> 2) & 0xff;
  buf[24] = (hMinus1 >> 10) & 0x0f;
  return buf;
}

test('Sprint 6.5.5: ComfyUI cancellation contract (prompt_id scoping, queue delete, unconfirmed 200)', async () => {
  assert.equal(MIN_SUPPORTED_COMFYUI_VERSION, '0.3.0');
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_cancel_655_'));

  try {
    // Case A: HTTP 200 on /interrupt, but prompt_id remains in queue_running -> INTERRUPT_UNCONFIRMED
    let interruptPayloads: any[] = [];
    const stickyTransport: ComfyUITransport = {
      async request(req: ComfyUITransportRequest) {
        const u = new URL(req.url);
        if (u.pathname === '/system_stats') return jsonResp(200, { system: { comfyui_version: '0.3.10' } });
        if (u.pathname === '/prompt') return jsonResp(200, { prompt_id: 'sticky-p1', node_errors: {} });
        if (u.pathname === '/queue' && req.method === 'GET') {
          return jsonResp(200, { queue_running: [['1', 'sticky-p1']], queue_pending: [] });
        }
        if (u.pathname === '/interrupt' && req.method === 'POST') {
          interruptPayloads.push(JSON.parse(req.body || '{}'));
          return jsonResp(200, {}); // Returns 200 but does NOT remove sticky-p1!
        }
        if (u.pathname.startsWith('/history/')) return jsonResp(200, {});
        return jsonResp(404, {});
      },
    };

    const svcA = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport: stickyTransport }),
      storageDir: tmpStorage,
      pollIntervalMs: 15,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const jA = svcA.enqueueJob(1, { prompt: 'Sticky job' });
    for (let i = 0; i < 30; i++) {
      if (svcA.getJob(jA.jobId)?.state === 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const cA = await svcA.cancelJob(jA.jobId, 1);
    assert.equal(cA?.state, 'CANCELLED');
    assert.equal(cA?.workerInterruptionStatus, 'INTERRUPT_UNCONFIRMED');
    assert.equal(interruptPayloads[0]?.prompt_id, 'sticky-p1');
    await svcA.waitForJob(jA.jobId);

    // Case B: Queued job in queue_pending -> sends POST /queue { delete: [promptId] } and confirms REMOVED_FROM_QUEUE
    let queueDeletePayloads: any[] = [];
    const pendingSet = new Set<string>(['pending-p2']);
    const pendingTransport: ComfyUITransport = {
      async request(req: ComfyUITransportRequest) {
        const u = new URL(req.url);
        if (u.pathname === '/system_stats') return jsonResp(200, { system: { comfyui_version: '0.3.10' } });
        if (u.pathname === '/prompt') return jsonResp(200, { prompt_id: 'pending-p2', node_errors: {} });
        if (u.pathname === '/queue' && req.method === 'GET') {
          return jsonResp(200, {
            queue_running: [['0', 'unrelated-other-prompt']],
            queue_pending: Array.from(pendingSet).map((id, i) => [String(i + 1), id]),
          });
        }
        if (u.pathname === '/queue' && req.method === 'POST') {
          const body = JSON.parse(req.body || '{}');
          queueDeletePayloads.push(body);
          for (const id of body.delete || []) pendingSet.delete(id);
          return jsonResp(200, {});
        }
        if (u.pathname === '/interrupt') {
          throw new Error('Must NOT call /interrupt for a pending prompt when unrelated prompt is running');
        }
        if (u.pathname.startsWith('/history/')) return jsonResp(200, {});
        return jsonResp(404, {});
      },
    };

    const svcB = new ComfyUIImageJobService({
      adapter: new ComfyUIAdapter({ transport: pendingTransport }),
      storageDir: tmpStorage,
      pollIntervalMs: 15,
      hostMetrics: { totalRamBytes: 18 * 1024 ** 3, availableRamBytes: 12 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3 },
    });
    const jB = svcB.enqueueJob(1, { prompt: 'Pending job' });
    for (let i = 0; i < 30; i++) {
      if (svcB.getJob(jB.jobId)?.state === 'RUNNING') break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const cB = await svcB.cancelJob(jB.jobId, 1);
    assert.equal(cB?.state, 'CANCELLED');
    assert.equal(cB?.workerInterruptionStatus, 'REMOVED_FROM_QUEUE');
    assert.deepEqual(queueDeletePayloads[0]?.delete, ['pending-p2']);
    await svcB.waitForJob(jB.jobId);
  } finally {
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

test('Sprint 6.5.5: Output-image decoding validation (PNG/JPEG/WebP, truncation, pixel ceiling, mismatch)', () => {
  // Valid formats
  assert.deepEqual(validateOutputImageBuffer(makePng(1024, 1024), 'out.png'), { format: 'png', width: 1024, height: 1024 });
  assert.deepEqual(validateOutputImageBuffer(makeJpeg(1024, 1024), 'out.jpg'), { format: 'jpeg', width: 1024, height: 1024 });
  assert.deepEqual(validateOutputImageBuffer(makeWebpVP8L(768, 1024), 'out.webp'), { format: 'webp', width: 768, height: 1024 });

  // Truncated files rejected
  assert.throws(() => validateOutputImageBuffer(makePng(1024, 1024, false)), ComfyUIAdapterError);
  assert.throws(() => validateOutputImageBuffer(makeJpeg(1024, 1024, false)), ComfyUIAdapterError);
  assert.throws(() => validateOutputImageBuffer(makeWebpVP8L(1024, 1024, true)), ComfyUIAdapterError);

  // Oversized / decompression-bomb pixel count rejected
  assert.throws(() => validateOutputImageBuffer(makePng(5000, 5000)), ComfyUIAdapterError);
  assert.throws(() => validateOutputImageBuffer(makeJpeg(8192, 4096)), ComfyUIAdapterError);

  // Extension vs decoded format mismatch rejected
  assert.throws(() => validateOutputImageBuffer(makePng(512, 512), 'fake.jpg'), ComfyUIAdapterError);
  assert.throws(() => validateOutputImageBuffer(makeJpeg(512, 512), 'fake.png'), ComfyUIAdapterError);
});

test('Sprint 6.5.5: Migration 016 verification (fresh DB, legacy upgrade, rollback & retry, constraints)', () => {
  // 1. Fresh DB via openDb(':memory:')
  const fresh = openDb(':memory:');
  try {
    const mig = fresh.prepare("SELECT name FROM _migrations WHERE name='016_comfyui_jobs.sql'").get() as any;
    assert.equal(mig?.name, '016_comfyui_jobs.sql');

    const indexes = fresh
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='comfyui_jobs'")
      .all()
      .map((r: any) => r.name);
    assert.ok(indexes.includes('idx_comfyui_jobs_owner_created'));
    assert.ok(indexes.includes('idx_comfyui_jobs_char_owner'));
    assert.ok(indexes.includes('idx_comfyui_jobs_owner_genreq'));

    // Foreign key + unique (ownerId, generationRequestId)
    const u1 = Number(fresh.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('m1@auravo.studio', 's:h').lastInsertRowid);
    fresh
      .prepare(
        `INSERT INTO comfyui_jobs (
          jobId, ownerId, generationRequestId, state, stageDetail,
          workflowTemplateId, workflowVersion, workflowSha256, provenanceJson, requestMetadataJson, createdAt
        ) VALUES ('j1', ?, 'dup-1', 'QUEUED', 'q', 'sdxl_portrait_v1', '1.0.0', 'h', '{}', '{}', ?)`
      )
      .run(u1, new Date().toISOString());

    assert.throws(() => {
      fresh
        .prepare(
          `INSERT INTO comfyui_jobs (
            jobId, ownerId, generationRequestId, state, stageDetail,
            workflowTemplateId, workflowVersion, workflowSha256, provenanceJson, requestMetadataJson, createdAt
          ) VALUES ('j2', ?, 'dup-1', 'QUEUED', 'q', 'sdxl_portrait_v1', '1.0.0', 'h', '{}', '{}', ?)`
        )
        .run(u1, new Date().toISOString());
    });
  } finally {
    fresh.close();
  }

  // 2. Legacy 001..015 DB with existing data upgraded to 016 + rollback/retry check
  const tmpMigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo_mig016_'));
  try {
    const realMigDir = path.resolve('server/migrations');
    for (const f of fs.readdirSync(realMigDir).filter((x) => x.endsWith('.sql') && !x.startsWith('016_'))) {
      fs.copyFileSync(path.join(realMigDir, f), path.join(tmpMigDir, f));
    }

    const dbPath = path.join(tmpMigDir, 'legacy.sqlite');
    const legacyDb = openDb(dbPath, tmpMigDir);
    const uId = Number(legacyDb.prepare('INSERT INTO users(email, passwordHash) VALUES(?, ?)').run('legacy@auravo.studio', 's:h').lastInsertRowid);
    const bId = Number(legacyDb.prepare('INSERT INTO brands(ownerId, name) VALUES(?, ?)').run(uId, 'Legacy Brand').lastInsertRowid);
    legacyDb.close();

    // Simulate failed/interrupted 016 migration (syntax error) -> transaction must roll back
    fs.writeFileSync(path.join(tmpMigDir, '016_comfyui_jobs.sql'), 'CREATE TABLE comfyui_jobs (id TEXT); INVALID SQL STATEMENT;');
    assert.throws(() => openDb(dbPath, tmpMigDir));

    const checkDb = new Database(dbPath);
    assert.equal(checkDb.prepare("SELECT 1 FROM _migrations WHERE name='016_comfyui_jobs.sql'").get(), undefined);
    assert.equal(checkDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='comfyui_jobs'").get(), undefined);
    checkDb.close();

    // Now copy real 016 migration and retry -> succeeds & preserves prior user/brand data
    fs.copyFileSync(path.join(realMigDir, '016_comfyui_jobs.sql'), path.join(tmpMigDir, '016_comfyui_jobs.sql'));
    const upgraded = openDb(dbPath, tmpMigDir);
    assert.ok(upgraded.prepare("SELECT 1 FROM _migrations WHERE name='016_comfyui_jobs.sql'").get());
    assert.equal((upgraded.prepare('SELECT name FROM brands WHERE id=?').get(bId) as any)?.name, 'Legacy Brand');
    upgraded.close();
  } finally {
    fs.rmSync(tmpMigDir, { recursive: true, force: true });
  }
});

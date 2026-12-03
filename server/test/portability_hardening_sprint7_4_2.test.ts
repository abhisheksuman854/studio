import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { openDb } from '../db.js';
import { resolveSessionAuth } from '../authz.js';
import { createAdaptiveRouter } from '../adaptive_routes.js';
import { createConnectedWorkflowRouter, recoverInterruptedDeferredTasks } from '../connected_routes.js';
import { AdaptiveExecutionPlanner, type ProviderReadiness } from '../runtime/adaptive_planner.js';
import type { AuravoCapabilities } from '../runtime/capability_service.js';
import { RAGEngine } from '../providers/rag_engine.js';
import { NarrationService } from '../providers/narration_service.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';
import {
  buildPortableProjectPackageV2,
  decodePortablePackageInput,
  encodePortablePackageGzip,
  importPortableProjectPackageV2,
  inspectPortableProjectPackage,
  MAX_DECOMPRESSION_RATIO,
  MAX_SINGLE_EMBEDDED_ASSET_BYTES,
} from '../runtime/project_portability.js';

const GB = 1024 * 1024 * 1024;

function makeCaps(isHomePro = false): AuravoCapabilities {
  const now = new Date().toISOString();
  const ok = { status: 'AVAILABLE' as const, checkedAt: now };
  const noHw = { status: 'UNAVAILABLE_HARDWARE' as const, checkedAt: now };
  return {
    schemaVersion: '1.0.0',
    detectedAt: now,
    cached: true,
    host: {
      os: 'darwin',
      arch: 'arm64',
      cpuCores: isHomePro ? 12 : 8,
      totalRamBytes: isHomePro ? 18 * GB : 8 * GB,
      availableRamBytes: isHomePro ? 12 * GB : 4 * GB,
      swapUsedBytes: 0,
      freeDiskBytes: 50 * GB,
      modelCacheFreeDiskBytes: 50 * GB,
      ffmpegAvailable: true,
      ffmpegVersion: '6.1',
      pythonAvailable: true,
      pythonVersion: '3.11',
      pythonSource: 'venv',
      gpuBackends: ['mps'],
      mpsAvailable: true,
      cudaAvailable: false,
    },
    features: {
      characterLibrary: ok,
      vectorCharacterGeneration: ok,
      localSdxlPortraitGeneration: isHomePro ? ok : noHw,
      motionGeneration: ok,
      kineticPortraiture: isHomePro ? ok : noHw,
      facialAnimation: isHomePro ? ok : noHw,
      neuralPortraitAnimation: isHomePro ? ok : noHw,
      videoComposition: ok,
      videoExport: ok,
    },
  };
}

function makeReadiness(overrides: Partial<ProviderReadiness> = {}): ProviderReadiness {
  return {
    ollamaAvailable: false,
    ollamaModels: [],
    piperAvailable: true,
    piperVoiceCount: 1,
    comfyuiSdxlReady: false,
    ffmpegAvailable: true,
    ragAvailable: true,
    coordinatorBusy: false,
    activeWorkload: null,
    queueDepth: 0,
    freeDiskBytes: 50 * GB,
    hasSaveDiskSpace: true,
    hasMediaDiskSpace: true,
    ...overrides,
  };
}

function makePng(): Buffer {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function makeWav(): Buffer {
  const buf = Buffer.alloc(44);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(22050, 24);
  buf.writeUInt32LE(44100, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(0, 40);
  return buf;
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

function setupDbWithUsers(dbPath = ':memory:') {
  const db = openDb(dbPath);
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(1, 'u1@s742.test', 'x', 'NORMAL_USER')").run();
  db.prepare("INSERT INTO users(id, email, passwordHash, role) VALUES(2, 'u2@s742.test', 'x', 'NORMAL_USER')").run();
  db.prepare("INSERT INTO brands(id, ownerId, name, niche, tone, contentRules) VALUES(1, 1, 'B1', 'N', 'T', '')").run();
  db.prepare("INSERT INTO brands(id, ownerId, name, niche, tone, contentRules) VALUES(2, 2, 'B2', 'N', 'T', '')").run();
  return db;
}

// ============================================================================
// Phase 3 — Security Regression Tests
// ============================================================================
test('Sprint 7.4.2 Phase 3: Archive security, traversal, symlinks, MIME/XSS, corrupt gzip, caps, duplicate manifest & atomic cleanup', () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-s742-sec-'));
  const db = setupDbWithUsers(':memory:');
  const readiness = makeReadiness();

  try {
    const imgDir = path.join(storageRoot, 'img');
    fs.mkdirSync(imgDir, { recursive: true });
    fs.writeFileSync(path.join(imgDir, 'valid.png'), makePng());

    const ins = db
      .prepare("INSERT INTO projects(ownerId, brandId, name, metadata) VALUES(1, 1, 'BaseProj', ?)")
      .run(JSON.stringify({ revision: 1, assetRefs: [{ kind: 'IMAGE', logicalId: 'img/valid.png' }] }));
    const projId = Number(ins.lastInsertRowid);

    const basePkg = buildPortableProjectPackageV2(db, projId, 1, 'LIGHTWEIGHT', { storageRoot })!;
    assert.equal(basePkg.assetManifest[0].classification, 'EMBEDDED');

    // 1. Path traversal attempts
    for (const badPath of ['../secret.png', 'a/../../secret.png', '..\\secret.png', 'ok\0.png']) {
      const p = structuredClone(basePkg);
      p.assetManifest[0].packagePath = badPath;
      p.embeddedAssets[0].packagePath = badPath;
      assert.throws(() => inspectPortableProjectPackage(db, 1, p, readiness));
    }

    // 2. Absolute paths
    for (const absPath of ['/etc/passwd', 'C:\\Windows\\system32\\evil.png']) {
      const p = structuredClone(basePkg);
      p.assetManifest[0].logicalId = absPath;
      assert.throws(() => inspectPortableProjectPackage(db, 1, p, readiness));
    }

    // 3. Symlink & real-path containment on export
    const outsideTarget = path.join(os.tmpdir(), `s742-outside-${Date.now()}.png`);
    fs.writeFileSync(outsideTarget, makePng());
    fs.symlinkSync(outsideTarget, path.join(imgDir, 'sym_escape.png'));
    db.prepare('UPDATE projects SET metadata = ? WHERE id = ?').run(
      JSON.stringify({ revision: 1, assetRefs: [{ kind: 'IMAGE', logicalId: 'img/sym_escape.png' }] }),
      projId
    );
    const symPkg = buildPortableProjectPackageV2(db, projId, 1, 'LIGHTWEIGHT', { storageRoot })!;
    assert.equal(symPkg.assetManifest[0].classification, 'UNSUPPORTED');
    fs.unlinkSync(outsideTarget);

    // 4. Invalid MIME & signature combinations (including SVG with <script>)
    const scriptSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8');
    const svgPkg = structuredClone(basePkg);
    svgPkg.assetManifest[0].logicalId = 'img/xss.svg';
    svgPkg.assetManifest[0].mimeType = 'image/svg+xml';
    svgPkg.assetManifest[0].originalFilename = 'xss.svg';
    svgPkg.assetManifest[0].byteSize = scriptSvg.length;
    svgPkg.assetManifest[0].sha256 = crypto.createHash('sha256').update(scriptSvg).digest('hex');
    svgPkg.embeddedAssets[0].data = scriptSvg.toString('base64');
    assert.throws(() => importPortableProjectPackageV2(db, 1, svgPkg, readiness, { storageRoot }), /signature/i);

    // 5. Corrupt compressed packages
    const validGz = encodePortablePackageGzip(basePkg);
    assert.throws(() => decodePortablePackageInput(validGz.subarray(0, 12)));
    assert.throws(() => decodePortablePackageInput(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff])));
    const nonJsonGz = zlib.gzipSync(Buffer.from('not-json-at-all', 'utf8'));
    assert.throws(() => decodePortablePackageInput(nonJsonGz));

    // 6. Checksum & byteSize mismatch
    const badSha = structuredClone(basePkg);
    badSha.assetManifest[0].sha256 = 'a'.repeat(64);
    assert.throws(() => importPortableProjectPackageV2(db, 1, badSha, readiness, { storageRoot }), /checksum/i);

    const badSize = structuredClone(basePkg);
    badSize.assetManifest[0].byteSize = 999999;
    assert.throws(() => importPortableProjectPackageV2(db, 1, badSize, readiness, { storageRoot }), /Byte size mismatch/i);

    // 7. Oversized asset rejection (> MAX_SINGLE_EMBEDDED_ASSET_BYTES)
    const bigBuf = Buffer.concat([makePng(), Buffer.alloc(MAX_SINGLE_EMBEDDED_ASSET_BYTES + 100)]);
    const bigPkg = structuredClone(basePkg);
    bigPkg.embeddedAssets[0].data = bigBuf.toString('base64');
    bigPkg.assetManifest[0].byteSize = bigBuf.length;
    bigPkg.assetManifest[0].sha256 = crypto.createHash('sha256').update(bigBuf).digest('hex');
    assert.throws(() => inspectPortableProjectPackage(db, 1, bigPkg, readiness), /exceeds max asset byte limit/i);

    // 8. Excessive compression-ratio rejection
    const repetitive = Buffer.from(JSON.stringify({ ...basePkg, pad: 'X'.repeat(120_000) }), 'utf8');
    const gzBomb = zlib.gzipSync(repetitive, { level: 9 });
    if (repetitive.length / gzBomb.length > MAX_DECOMPRESSION_RATIO) {
      assert.throws(() => decodePortablePackageInput(gzBomb), /expansion ratio/i);
    }

    // 9. Duplicate asset names / conflicting manifest entries
    const dupManifestPkg = structuredClone(basePkg);
    dupManifestPkg.assetManifest.push({ ...dupManifestPkg.assetManifest[0] });
    assert.throws(() => inspectPortableProjectPackage(db, 1, dupManifestPkg, readiness), /duplicate/i);

    // 10. Existing project records & assets preserved and staging dirs cleaned up after failure
    const beforeProjCount = (db.prepare('SELECT COUNT(*) AS c FROM projects').get() as any).c;
    const stagingLeftovers = fs.readdirSync(storageRoot).filter((n) => n.startsWith('.import-staging-'));
    assert.equal(beforeProjCount, 1);
    assert.equal(stagingLeftovers.length, 0);
    assert.equal(fs.existsSync(path.join(imgDir, 'valid.png')), true);
  } finally {
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// Phase 4 — Cross-Device Revision & Conflict Tests
// ============================================================================
test('Sprint 7.4.2 Phase 4: Cross-device revision tracking, conflict detection, and resolution modes', () => {
  const srcStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-s742-src-'));
  const dstStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-s742-dst-'));
  const srcDb = setupDbWithUsers(':memory:');
  const dstDb = setupDbWithUsers(':memory:');
  const readiness = makeReadiness();

  try {
    // Source creates project at revision 5 with a character
    srcDb
      .prepare("INSERT INTO characters(id, ownerId, brandId, name, description) VALUES(10, 1, 1, 'Mira', 'Source Mira')")
      .run();
    // Destination ALREADY has a different character named 'Mira' — must NOT silently bind!
    dstDb
      .prepare("INSERT INTO characters(id, ownerId, brandId, name, description) VALUES(77, 1, 1, 'Mira', 'Different Local Mira')")
      .run();

    const ins = srcDb
      .prepare("INSERT INTO projects(ownerId, brandId, name, characterId, metadata) VALUES(1, 1, 'CrossDev', 10, ?)")
      .run(
        JSON.stringify({
          revision: 5,
          storyBrief: 'Rev 5 brief',
          scenes: [{ id: 's1', sceneNumber: 1, title: 'S1', characterIds: [10] }],
        })
      );
    const srcProjId = Number(ins.lastInsertRowid);
    const pkgRev5 = buildPortableProjectPackageV2(srcDb, srcProjId, 1, 'LIGHTWEIGHT', { storageRoot: srcStorage })!;

    // 1. First import -> NEW_PROJECT
    const insp1 = inspectPortableProjectPackage(dstDb, 1, pkgRev5, readiness);
    assert.equal(insp1.duplicateStatus, 'NEW_PROJECT');
    const imp1 = importPortableProjectPackageV2(dstDb, 1, pkgRev5, readiness, { storageRoot: dstStorage });
    assert.equal(imp1.duplicateStatus, 'NEW_PROJECT');

    // 10. Unresolved character ref must NOT bind to local Mira #77
    const importedRow = JSON.parse((dstDb.prepare('SELECT metadata FROM projects WHERE id = ?').get(imp1.projectId) as any).metadata);
    assert.deepEqual(importedRow.scenes[0].characterIds, []);
    assert.equal(importedRow.unlinkedCharacterRefs[0].resolutionStatus, 'REQUIRES_LOCAL_RESOLUTION');

    // 2. Repeated import of same package (even with exportRevision=5, local revision=1) -> SAME_REVISION!
    const inspSame = inspectPortableProjectPackage(dstDb, 1, pkgRev5, readiness);
    assert.equal(inspSame.duplicateStatus, 'SAME_REVISION');

    // 4. Newer incoming revision (exportRevision=7) when destination has NO local edits -> NEWER_INCOMING
    srcDb
      .prepare('UPDATE projects SET metadata = ? WHERE id = ?')
      .run(JSON.stringify({ portableProjectId: pkgRev5.portableProjectId, revision: 7, storyBrief: 'Rev 7 brief' }), srcProjId);
    const pkgRev7 = buildPortableProjectPackageV2(srcDb, srcProjId, 1, 'LIGHTWEIGHT', { storageRoot: srcStorage })!;
    const inspNewer = inspectPortableProjectPackage(dstDb, 1, pkgRev7, readiness);
    assert.equal(inspNewer.duplicateStatus, 'NEWER_INCOMING');

    // 3. Older incoming revision (exportRevision=3 < lastImportedSourceRevision=5) -> CONFLICT / OLDER_INCOMING
    const pkgRev3 = structuredClone(pkgRev5);
    pkgRev3.exportRevision = 3;
    pkgRev3.sourcePackageId = crypto.randomUUID();
    const inspOlder = inspectPortableProjectPackage(dstDb, 1, pkgRev3, readiness);
    assert.notEqual(inspOlder.duplicateStatus, 'NEWER_INCOMING');
    assert.notEqual(inspOlder.duplicateStatus, 'SAME_REVISION');

    // 5 & 6. Local edits on destination AFTER import, PLUS higher incoming exportRevision (10 > local revision 2):
    // Higher exportRevision alone MUST NOT authorize silent overwrite -> CONFLICT_LOCAL_EDITS!
    importedRow.revision = importedRow.revision + 1;
    importedRow.storyBrief = 'Local destination edit!';
    dstDb.prepare('UPDATE projects SET metadata = ? WHERE id = ?').run(JSON.stringify(importedRow), imp1.projectId);

    const pkgRev10 = structuredClone(pkgRev7);
    pkgRev10.exportRevision = 10;
    pkgRev10.sourcePackageId = crypto.randomUUID();
    const inspConflict = inspectPortableProjectPackage(dstDb, 1, pkgRev10, readiness);
    assert.equal(inspConflict.duplicateStatus, 'CONFLICT_LOCAL_EDITS');

    // 9. abort_on_conflict rejects without modifying local edits
    assert.throws(
      () =>
        importPortableProjectPackageV2(dstDb, 1, pkgRev10, readiness, {
          storageRoot: dstStorage,
          conflictResolution: 'abort_on_conflict',
        }),
      /CONFLICT_DUPLICATE_PROJECT/
    );

    // update_existing without confirmOverwrite rejects on CONFLICT_LOCAL_EDITS
    assert.throws(
      () =>
        importPortableProjectPackageV2(dstDb, 1, pkgRev10, readiness, {
          storageRoot: dstStorage,
          conflictResolution: 'update_existing',
          confirmOverwrite: false,
        }),
      /CONFLICT_LOCAL_EDITS/
    );

    // 8. import_as_new creates a separate copy with a new portableProjectId and preserves local edits on original
    const asNew = importPortableProjectPackageV2(dstDb, 1, pkgRev10, readiness, {
      storageRoot: dstStorage,
      conflictResolution: 'import_as_new',
    });
    assert.notEqual(asNew.projectId, imp1.projectId);
    assert.notEqual(asNew.portableProjectId, pkgRev10.portableProjectId);
    const origCheck = JSON.parse((dstDb.prepare('SELECT metadata FROM projects WHERE id = ?').get(imp1.projectId) as any).metadata);
    assert.equal(origCheck.storyBrief, 'Local destination edit!');

    // 7. update_existing with confirmOverwrite: true updates existing project cleanly
    const updated = importPortableProjectPackageV2(dstDb, 1, pkgRev10, readiness, {
      storageRoot: dstStorage,
      conflictResolution: 'update_existing',
      confirmOverwrite: true,
    });
    assert.equal(updated.projectId, imp1.projectId);
  } finally {
    fs.rmSync(srcStorage, { recursive: true, force: true });
    fs.rmSync(dstStorage, { recursive: true, force: true });
  }
});

// ============================================================================
// Phase 5 — Recovery, Rollback, Persistence & Tenant Isolation Tests
// ============================================================================
test('Sprint 7.4.2 Phase 5: Interrupted DB rollback + file cleanup, repeated recovery, tenant isolation & restart persistence', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-s742-rec-'));
  const dbPath = path.join(tmpDir, 'restart.db');
  const storageRoot = path.join(tmpDir, 'storage');

  // Build a valid v2 package with an embedded WAV
  const srcStorage = path.join(tmpDir, 'src_storage');
  fs.mkdirSync(path.join(srcStorage, 'narration', '1'), { recursive: true });
  fs.writeFileSync(path.join(srcStorage, 'narration', '1', 'clip.wav'), makeWav());
  const srcDb = setupDbWithUsers(':memory:');
  const srcProjId = Number(
    srcDb
      .prepare("INSERT INTO projects(ownerId, brandId, name, metadata) VALUES(1, 1, 'RecProj', ?)")
      .run(
        JSON.stringify({
          revision: 1,
          narration: {
            script: 'Resilient narration text.',
            approvedScript: 'Resilient narration text.',
            isApproved: true,
            audioWavUrl: '/api/media/narration/1/clip.wav',
          },
          assetRefs: [
            { kind: 'AUDIO', logicalId: 'narration/1/clip.wav', storageMode: 'LOGICAL_REFERENCE' },
            { kind: 'VIDEO', logicalId: 'video/missing_clip.mp4', storageMode: 'LOGICAL_REFERENCE' },
          ],
          pendingGenerations: [
            { id: 't_stuck', type: 'NARRATION_AUDIO', prompt: 'Voiceover', status: 'PENDING_DEFERRED' },
            { id: 't_portrait', type: 'CHARACTER_PORTRAIT', prompt: 'Portrait', status: 'PENDING_DEFERRED' },
          ],
        })
      ).lastInsertRowid
  );
  const pkg = buildPortableProjectPackageV2(srcDb, srcProjId, 1, 'LIGHTWEIGHT', { storageRoot: srcStorage })!;

  // 1. Simulate DB failure during import -> verify moved asset files are rolled back cleanly!
  const failDb = setupDbWithUsers(':memory:');
  failDb.exec('DROP TABLE projects;'); // Force DB write failure after file staging
  assert.throws(() =>
    importPortableProjectPackageV2(failDb, 1, pkg, makeReadiness(), { storageRoot })
  );
  const importsDir = path.join(storageRoot, 'imports');
  const leftoverFiles = fs.existsSync(importsDir) ? fs.readdirSync(importsDir, { recursive: true }) : [];
  assert.equal(leftoverFiles.filter((f) => String(f).endsWith('.wav')).length, 0);

  // 2. Real file-backed DB import + restart persistence + repeated recovery
  let db1 = setupDbWithUsers(dbPath);
  const imported = importPortableProjectPackageV2(db1, 1, pkg, makeReadiness(), { storageRoot });
  assert.deepEqual(imported.missingAssets, ['video/missing_clip.mp4']);
  assert.equal(imported.eligibleCount, 1);
  assert.equal(imported.blockedCount, 1);

  // Simulate crash leaving t_stuck in RUNNING
  const metaCrash = JSON.parse((db1.prepare('SELECT metadata FROM projects WHERE id = ?').get(imported.projectId) as any).metadata);
  metaCrash.pendingGenerations[0].status = 'RUNNING';
  db1.prepare('UPDATE projects SET metadata = ? WHERE id = ?').run(JSON.stringify(metaCrash), imported.projectId);
  db1.close();

  // Reopen DB on "restart" and test repeated recovery idempotency + HTTP API
  const db2 = openDb(dbPath);
  assert.equal(recoverInterruptedDeferredTasks(db2), 1);
  assert.equal(recoverInterruptedDeferredTasks(db2), 0); // Idempotent second call

  const capabilityService = { getCapabilities: async () => makeCaps(false) } as any;
  const coordinator = new ResourceCoordinator();
  const planner = new AdaptiveExecutionPlanner({
    capabilityService,
    coordinator,
    ollamaProbe: async () => ({ available: false, models: [] }),
    piperProbe: () => ({ available: true, voiceCount: 1 }),
    ragProbe: () => true,
  });
  const ragEngine = new RAGEngine(db2);
  const narrationService = new NarrationService(db2, ragEngine, coordinator);
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use((req, res, next) => {
    const auth = resolveSessionAuth(db2, req);
    if (!auth) return res.status(401).json({ error: 'Unauthorized' });
    (req as any).userId = auth.userId;
    (req as any).userRole = auth.role;
    next();
  });
  app.use('/api/adaptive', createAdaptiveRouter(db2, planner, { storageRoot }));
  app.use(
    '/api/workflow',
    createConnectedWorkflowRouter(db2, {
      ragEngine,
      coordinator,
      narrationService,
      planner,
      storageRoot,
      deferredTaskExecutor: async ({ projectId, task }) => ({
        outputAssetLogicalId: `narration/1/ok_${projectId}_${task.id}.wav`,
        outputMediaUrl: `/api/media/narration/1/ok_${projectId}_${task.id}.wav`,
        durationSec: 2.5,
      }),
    })
  );

  const srv = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => srv.once('listening', r));
  const port = (srv.address() as AddressInfo).port;
  try {
    const u1Cookie = makeSession(db2, 1);
    const u2Cookie = makeSession(db2, 2);

    // Cross-tenant access rejection
    const u2Get = await fetch(`http://127.0.0.1:${port}/api/workflow/projects/${imported.projectId}`, {
      headers: { Cookie: u2Cookie },
    });
    assert.equal(u2Get.status, 404);

    // Resume recovered task succeeds once, second attempt rejected (no duplicate resume)
    const r1 = await fetch(`http://127.0.0.1:${port}/api/workflow/projects/${imported.projectId}/tasks/t_stuck/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
      body: '{}',
    });
    assert.equal(r1.status, 200);
    const r2 = await fetch(`http://127.0.0.1:${port}/api/workflow/projects/${imported.projectId}/tasks/t_stuck/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: u1Cookie },
      body: '{}',
    });
    assert.equal(r2.status, 409);

    // Blocked portrait task returns 409 (no false success)
    const rBlocked = await fetch(
      `http://127.0.0.1:${port}/api/workflow/projects/${imported.projectId}/tasks/t_portrait/resume`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: u1Cookie }, body: '{}' }
    );
    assert.equal(rBlocked.status, 409);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    db2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createAdaptiveRouter } from '../adaptive_routes.js';
import { createConnectedWorkflowRouter, recoverInterruptedDeferredTasks } from '../connected_routes.js';
import { AdaptiveExecutionPlanner } from '../runtime/adaptive_planner.js';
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
} from '../runtime/project_portability.js';
import express from 'express';
import { resolveSessionAuth } from '../authz.js';

const GB = 1024 * 1024 * 1024;

function makeCaps(isHomePro: boolean): AuravoCapabilities {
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

function createMinimalWavBuffer(): Buffer {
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

function createMinimalPngBuffer(): Buffer {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function createTestServer(opts: {
  isHomePro?: boolean;
  piperAvailable?: boolean;
  sdxlReady?: boolean;
  storageRoot: string;
  deferredTaskExecutor?: any;
}) {
  const db = openDb(':memory:');
  db.prepare(
    "INSERT INTO users(id, email, passwordHash, role) VALUES(1, 'creator@auravo.test', 'x', 'NORMAL_USER')"
  ).run();
  db.prepare(
    "INSERT INTO users(id, email, passwordHash, role) VALUES(2, 'other@auravo.test', 'x', 'NORMAL_USER')"
  ).run();

  const caps = makeCaps(Boolean(opts.isHomePro));
  if (opts.sdxlReady !== undefined) {
    caps.features.localSdxlPortraitGeneration = {
      status: opts.sdxlReady ? 'AVAILABLE' : 'UNAVAILABLE_HARDWARE',
      checkedAt: new Date().toISOString(),
    };
  }
  const capabilityService = { getCapabilities: async () => caps } as any;
  const coordinator = new ResourceCoordinator();
  const planner = new AdaptiveExecutionPlanner({
    capabilityService,
    coordinator,
    ollamaProbe: async () => ({ available: true, models: ['llama3.2:1b'] }),
    piperProbe: () => ({ available: opts.piperAvailable !== false, voiceCount: opts.piperAvailable === false ? 0 : 1 }),
    ragProbe: () => true,
  });
  const ragEngine = new RAGEngine(db);
  const narrationService = new NarrationService(db, ragEngine, coordinator);

  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use((req, res, next) => {
    const auth = resolveSessionAuth(db, req);
    if (!auth) return res.status(401).json({ error: 'Unauthorized' });
    (req as any).userId = auth.userId;
    (req as any).userRole = auth.role;
    (req as any).user = auth;
    next();
  });
  app.use('/api/adaptive', createAdaptiveRouter(db, planner, { storageRoot: opts.storageRoot }));
  app.use(
    '/api/workflow',
    createConnectedWorkflowRouter(db, {
      ragEngine,
      coordinator,
      narrationService,
      planner,
      storageRoot: opts.storageRoot,
      deferredTaskExecutor: opts.deferredTaskExecutor,
    })
  );

  return { db, app, planner, coordinator };
}

test('Sprint 7.4: v1 backward compatibility + v2 export/gzip/inspect/import round-trip with asset classification', async () => {
  const officeStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-office-74-'));
  const homeStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-home-74-'));

  const office = createTestServer({ isHomePro: false, piperAvailable: false, storageRoot: officeStorage });
  const home = createTestServer({ isHomePro: true, piperAvailable: true, sdxlReady: false, storageRoot: homeStorage });

  const officeSrv = office.app.listen(0, '127.0.0.1');
  const homeSrv = home.app.listen(0, '127.0.0.1');
  await Promise.all([
    new Promise<void>((r) => officeSrv.once('listening', r)),
    new Promise<void>((r) => homeSrv.once('listening', r)),
  ]);

  try {
    const officePort = (officeSrv.address() as AddressInfo).port;
    const homePort = (homeSrv.address() as AddressInfo).port;
    const officeCookie = makeSession(office.db, 1);
    const homeCookie = makeSession(home.db, 1);

    // Seed an existing local character on Home Mac with the SAME display name to prove NO silent name-binding!
    office.db.prepare("INSERT INTO brands(id, ownerId, name, niche, tone, contentRules) VALUES(1, 1, 'B', 'N', 'T', '')").run();
    home.db.prepare("INSERT INTO brands(id, ownerId, name, niche, tone, contentRules) VALUES(1, 1, 'B', 'N', 'T', '')").run();
    home.db.prepare("INSERT INTO characters(id, ownerId, brandId, name, description) VALUES(99, 1, 1, 'Aarav', 'Different local character')").run();

    // Create a character with portrait on Office Mac
    const charDir = path.join(officeStorage, 'characters', '1');
    fs.mkdirSync(charDir, { recursive: true });
    fs.writeFileSync(path.join(charDir, 'aarav.png'), createMinimalPngBuffer());
    office.db
      .prepare("INSERT INTO characters(id, ownerId, brandId, name, description, referenceImage) VALUES(10, 1, 1, 'Aarav', 'Hero from Office', '/api/media/characters/1/aarav.png')")
      .run();

    // Create a narration WAV and an unsupported .exe reference on Office Mac
    const narDir = path.join(officeStorage, 'narration', '1');
    fs.mkdirSync(narDir, { recursive: true });
    fs.writeFileSync(path.join(narDir, 'voice.wav'), createMinimalWavBuffer());
    fs.writeFileSync(path.join(narDir, 'bad.exe'), Buffer.from('MZfakeexe'));

    // Create connected project on Office Mac with deferred tasks
    const createRes = await fetch(`http://127.0.0.1:${officePort}/api/workflow/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: officeCookie },
      body: JSON.stringify({
        name: 'Monsoon Handoff',
        storyBrief: 'A story carried across two Macs.',
        language: 'en',
        targetDurationSec: 45,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    const officeProjId = created.project.id;

    // Attach script, scene with character 10, assets (embedded wav, missing mp3, unsupported exe), and deferred tasks
    const meta = JSON.parse(
      (office.db.prepare('SELECT metadata FROM projects WHERE id = ?').get(officeProjId) as any).metadata
    );
    meta.narration = {
      ...meta.narration,
      script: 'When the monsoon arrives, the quiet courtyard awakens.',
      approvedScript: 'When the monsoon arrives, the quiet courtyard awakens.',
      isApproved: true,
      scriptVersion: 1,
      approvedScriptVersion: 1,
      audioWavUrl: '/api/media/narration/1/voice.wav',
    };
    meta.scenes = [
      {
        id: 'sc_1',
        sceneNumber: 1,
        title: 'Courtyard Rain',
        summary: 'Rain falls',
        narrationSegment: 'When the monsoon arrives',
        dialogue: '',
        characterIds: [10],
        location: 'Courtyard',
        visualDescription: 'Raindrops on stone',
        shotPlan: 'Medium shot',
        durationSec: 15,
        status: 'APPROVED',
        source: 'MANUAL',
        motion: { movement: 'Gentle breeze', gesture: '', posture: '', cameraFraming: 'medium', cameraMovement: 'push_in', shotDurationSec: 15, status: 'NOT_STARTED' },
      },
    ];
    meta.assetRefs = [
      { kind: 'AUDIO', logicalId: 'narration/1/voice.wav', storageMode: 'LOGICAL_REFERENCE' },
      { kind: 'AUDIO', logicalId: 'narration/1/missing.mp3', storageMode: 'LOGICAL_REFERENCE' },
      { kind: 'PLACEHOLDER', logicalId: 'placeholder/portrait_1', storageMode: 'LOGICAL_REFERENCE' },
      { kind: 'VIDEO', logicalId: 'narration/1/bad.exe', storageMode: 'LOGICAL_REFERENCE' },
    ];
    meta.pendingGenerations = [
      { id: 'task_audio_1', type: 'NARRATION_AUDIO', prompt: 'Synthesize voiceover', status: 'PENDING_DEFERRED' },
      { id: 'task_portrait_1', type: 'CHARACTER_PORTRAIT', prompt: 'Photorealistic Aarav portrait', status: 'PENDING_DEFERRED' },
    ];
    office.db.prepare('UPDATE projects SET metadata = ? WHERE id = ?').run(JSON.stringify(meta), officeProjId);

    // 1a. Verify v1 backward compatibility still works on default /export
    const v1Res = await fetch(`http://127.0.0.1:${officePort}/api/adaptive/projects/${officeProjId}/export`, {
      headers: { Cookie: officeCookie },
    });
    assert.equal(v1Res.status, 200);
    const v1Json = (await v1Res.json()) as any;
    assert.equal(v1Json.package.packageFormat, 'auravo.project.package/v1');

    // 1b. Export v2 gzipped package on Office Mac
    const v2Res = await fetch(
      `http://127.0.0.1:${officePort}/api/adaptive/projects/${officeProjId}/export?format=v2&includeAssets=1&encoding=gzip`,
      { headers: { Cookie: officeCookie } }
    );
    assert.equal(v2Res.status, 200);
    const v2Json = (await v2Res.json()) as any;
    assert.equal(v2Json.package.packageFormat, 'auravo.project.package/v2');
    assert.ok(v2Json.gzipBase64);
    assert.ok(v2Json.package.portableProjectId);

    const manifest = v2Json.package.assetManifest as any[];
    assert.equal(manifest.find((m) => m.logicalId === 'narration/1/voice.wav')?.classification, 'EMBEDDED');
    assert.equal(manifest.find((m) => m.logicalId === 'characters/1/aarav.png')?.classification, 'EMBEDDED');
    assert.equal(manifest.find((m) => m.logicalId === 'narration/1/missing.mp3')?.classification, 'MISSING');
    assert.equal(manifest.find((m) => m.logicalId === 'placeholder/portrait_1')?.classification, 'LOGICAL_REFERENCE');
    assert.equal(manifest.find((m) => m.logicalId === 'narration/1/bad.exe')?.classification, 'UNSUPPORTED');

    // 2. Inspect gzipped package on Home Mac before importing
    const inspectRes = await fetch(`http://127.0.0.1:${homePort}/api/adaptive/packages/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: homeCookie },
      body: JSON.stringify({ gzipBase64: v2Json.gzipBase64 }),
    });
    assert.equal(inspectRes.status, 200);
    const inspectData = (await inspectRes.json()) as any;
    assert.equal(inspectData.inspection.duplicateStatus, 'NEW_PROJECT');
    assert.equal(inspectData.inspection.assetSummary.embedded, 2);
    assert.equal(inspectData.inspection.assetSummary.missing, 1);
    assert.equal(inspectData.inspection.assetSummary.unsupported, 1);
    assert.equal(inspectData.inspection.assetSummary.checksumVerified, true);
    // NARRATION_AUDIO became eligible (piperAvailable=true), CHARACTER_PORTRAIT stayed blocked (sdxlReady=false)
    assert.equal(inspectData.inspection.deferredTasksSummary.eligibleCount, 1);
    assert.equal(inspectData.inspection.deferredTasksSummary.blockedCount, 1);

    // 3. Import package on Home Mac (also inject spoofed ownerId to confirm ignored)
    const importRes = await fetch(`http://127.0.0.1:${homePort}/api/adaptive/packages/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: homeCookie },
      body: JSON.stringify({ gzipBase64: v2Json.gzipBase64, ownerId: 999, role: 'ROOT_ADMIN' }),
    });
    assert.equal(importRes.status, 201);
    const imported = (await importRes.json()) as any;
    assert.equal(imported.extractedAssetCount, 2);
    assert.equal(imported.eligibleCount, 1);
    assert.equal(imported.blockedCount, 1);

    // Verify embedded WAV and portrait were extracted to Home Mac tenant storage & character was NOT silently bound to #99
    const homeProjRes = await fetch(`http://127.0.0.1:${homePort}/api/workflow/projects/${imported.projectId}`, {
      headers: { Cookie: homeCookie },
    });
    assert.equal(homeProjRes.status, 200);
    const homeProj = ((await homeProjRes.json()) as any).project;
    assert.ok(homeProj.metadata.narration.audioWavUrl.startsWith('/api/media/imports/1/'));
    assert.deepEqual(homeProj.metadata.scenes[0].characterIds, []);
    assert.equal(homeProj.metadata.unlinkedCharacterRefs[0].resolutionStatus, 'REQUIRES_LOCAL_RESOLUTION');
    assert.ok(homeProj.metadata.unlinkedCharacterRefs[0].importedPortraitUrl.startsWith('/api/media/imports/1/'));

    // Verify tenant isolation: user 2 cannot read imported project
    const otherCookie = makeSession(home.db, 2);
    const forbiddenRes = await fetch(`http://127.0.0.1:${homePort}/api/workflow/projects/${imported.projectId}`, {
      headers: { Cookie: otherCookie },
    });
    assert.equal(forbiddenRes.status, 404);

    // 4. Duplicate & revision conflict detection on second inspect
    const inspectDupRes = await fetch(`http://127.0.0.1:${homePort}/api/adaptive/packages/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: homeCookie },
      body: JSON.stringify({ package: v2Json.package }),
    });
    assert.equal(inspectDupRes.status, 200);
    const inspectDup = (await inspectDupRes.json()) as any;
    assert.equal(inspectDup.inspection.duplicateStatus, 'SAME_REVISION');
  } finally {
    officeSrv.closeAllConnections?.();
    homeSrv.closeAllConnections?.();
    await Promise.all([new Promise((r) => officeSrv.close(r)), new Promise((r) => homeSrv.close(r))]);
    fs.rmSync(officeStorage, { recursive: true, force: true });
    fs.rmSync(homeStorage, { recursive: true, force: true });
  }
});

test('Sprint 7.4: Security guards reject traversal, symlinks, decompression bombs, checksum & magic-byte tampering atomically', async () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-sec-74-'));
  const srvObj = createTestServer({ storageRoot });
  const readiness = (await srvObj.planner.probeReadiness(false)).readiness;

  try {
    srvObj.db.prepare("INSERT INTO brands(id, ownerId, name, niche, tone, contentRules) VALUES(1, 1, 'B', 'N', 'T', '')").run();
    const ins = srvObj.db
      .prepare("INSERT INTO projects(ownerId, brandId, name, metadata) VALUES(1, 1, 'SecProj', ?)")
      .run(JSON.stringify({ revision: 1, assetRefs: [{ kind: 'IMAGE', logicalId: 'img/ok.png' }] }));
    const projId = Number(ins.lastInsertRowid);

    const imgDir = path.join(storageRoot, 'img');
    fs.mkdirSync(imgDir, { recursive: true });
    fs.writeFileSync(path.join(imgDir, 'ok.png'), createMinimalPngBuffer());

    // Symlink outside storageRoot is rejected on export
    const outsideFile = path.join(os.tmpdir(), `outside-secret-${Date.now()}.png`);
    fs.writeFileSync(outsideFile, createMinimalPngBuffer());
    const symlinkPath = path.join(imgDir, 'escape.png');
    fs.symlinkSync(outsideFile, symlinkPath);
    srvObj.db
      .prepare('UPDATE projects SET metadata = ? WHERE id = ?')
      .run(JSON.stringify({ revision: 1, assetRefs: [{ kind: 'IMAGE', logicalId: 'img/escape.png' }] }), projId);
    const symPkg = buildPortableProjectPackageV2(srvObj.db, projId, 1, 'ESSENTIAL', { storageRoot });
    assert.ok(symPkg);
    assert.equal(symPkg.assetManifest[0].classification, 'UNSUPPORTED');
    fs.unlinkSync(outsideFile);

    // Restore valid asset & export clean v2 package
    srvObj.db
      .prepare('UPDATE projects SET metadata = ? WHERE id = ?')
      .run(JSON.stringify({ revision: 1, assetRefs: [{ kind: 'IMAGE', logicalId: 'img/ok.png' }] }), projId);
    const validPkg = buildPortableProjectPackageV2(srvObj.db, projId, 1, 'ESSENTIAL', { storageRoot })!;

    // 1. Path traversal in packagePath
    const traversalPkg = structuredClone(validPkg);
    traversalPkg.assetManifest[0].packagePath = '../evil.png';
    assert.throws(() => inspectPortableProjectPackage(srvObj.db, 1, traversalPkg, readiness));

    // 2. Checksum mismatch must fail atomically with zero DB rows created
    const beforeCount = (srvObj.db.prepare('SELECT COUNT(*) AS c FROM projects').get() as any).c;
    const tamperedShaPkg = structuredClone(validPkg);
    tamperedShaPkg.assetManifest[0].sha256 = '0'.repeat(64);
    assert.throws(() => importPortableProjectPackageV2(srvObj.db, 1, tamperedShaPkg, readiness, { storageRoot }), /checksum/i);
    const afterCount = (srvObj.db.prepare('SELECT COUNT(*) AS c FROM projects').get() as any).c;
    assert.equal(afterCount, beforeCount);

    // 3. Magic-byte / MIME mismatch (non-PNG bytes claiming image/png + matching SHA)
    const fakePngBuf = Buffer.from('MZnotreallyapngfile');
    const fakePkg = structuredClone(validPkg);
    fakePkg.embeddedAssets[0].data = fakePngBuf.toString('base64');
    fakePkg.assetManifest[0].byteSize = fakePngBuf.length;
    fakePkg.assetManifest[0].sha256 = crypto.createHash('sha256').update(fakePngBuf).digest('hex');
    assert.throws(() => importPortableProjectPackageV2(srvObj.db, 1, fakePkg, readiness, { storageRoot }), /signature/i);

    // 4. Decompression-bomb guard (> MAX_DECOMPRESSION_RATIO)
    const repetitive = Buffer.from(JSON.stringify({ ...validPkg, pad: 'A'.repeat(100_000) }), 'utf8');
    const gzBomb = zlib.gzipSync(repetitive, { level: 9 });
    if (repetitive.length / gzBomb.length > MAX_DECOMPRESSION_RATIO) {
      assert.throws(() => decodePortablePackageInput(gzBomb), /expansion ratio/i);
    }
    const cleanGz = encodePortablePackageGzip(validPkg);
    const decodedClean = decodePortablePackageInput(cleanGz) as any;
    assert.equal(decodedClean.packageFormat, 'auravo.project.package/v2');
  } finally {
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

test('Sprint 7.4: Deferred task resume is explicit, idempotent, blocks unsupported tasks, and recovers on restart', async () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-resume-74-'));
  let executedCount = 0;

  const srvObj = createTestServer({
    isHomePro: true,
    piperAvailable: true,
    sdxlReady: false,
    storageRoot,
    deferredTaskExecutor: async ({ projectId, task }: { projectId: number; task: any }) => {
      executedCount++;
      const outRel = `narration/1/resumed_${projectId}_${task.id}.wav`;
      const abs = path.join(storageRoot, outRel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, createMinimalWavBuffer());
      return {
        outputAssetLogicalId: outRel,
        outputMediaUrl: `/api/media/${outRel}`,
        durationSec: 4.2,
      };
    },
  });

  const srv = srvObj.app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => srv.once('listening', r));
  try {
    const port = (srv.address() as AddressInfo).port;
    const cookie = makeSession(srvObj.db, 1);
    srvObj.db.prepare("INSERT INTO brands(id, ownerId, name, niche, tone, contentRules) VALUES(1, 1, 'B', 'N', 'T', '')").run();

    const meta = {
      revision: 1,
      storyBrief: 'Test',
      narration: { script: 'Hello world narration.', approvedScript: 'Hello world narration.', isApproved: true, scriptVersion: 1, approvedScriptVersion: 1 },
      pendingGenerations: [
        { id: 't_audio', type: 'NARRATION_AUDIO', prompt: 'Voiceover', status: 'PENDING_DEFERRED' },
        { id: 't_portrait', type: 'CHARACTER_PORTRAIT', prompt: 'Portrait', status: 'PENDING_DEFERRED' },
        { id: 't_crashed', type: 'NARRATION_AUDIO', prompt: 'Interrupted', status: 'RUNNING' },
      ],
    };
    const ins = srvObj.db
      .prepare("INSERT INTO projects(ownerId, brandId, name, metadata) VALUES(1, 1, 'ResumeProj', ?)")
      .run(JSON.stringify(meta));
    const projId = Number(ins.lastInsertRowid);

    // 1. Restart recovery marks interrupted RUNNING task as FAILED so it is not stuck
    const recovered = recoverInterruptedDeferredTasks(srvObj.db);
    assert.equal(recovered, 1);

    // 2. Blocked task cannot resume when SDXL is not ready
    const blockedRes = await fetch(`http://127.0.0.1:${port}/api/workflow/projects/${projId}/tasks/t_portrait/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: '{}',
    });
    assert.equal(blockedRes.status, 409);
    const blockedJson = (await blockedRes.json()) as any;
    assert.equal(blockedJson.error, 'DEFERRED_TASK_BLOCKED_ON_DEVICE');

    // 3. Eligible NARRATION_AUDIO resumes and completes
    const okRes = await fetch(`http://127.0.0.1:${port}/api/workflow/projects/${projId}/tasks/t_audio/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: '{}',
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as any;
    assert.equal(okJson.status, 'COMPLETED');
    assert.equal(executedCount, 1);
    assert.ok(okJson.project.metadata.narration.audioWavUrl.includes('resumed_'));

    // 4. Re-resuming completed task is idempotent/rejected (no duplicate execution)
    const dupRes = await fetch(`http://127.0.0.1:${port}/api/workflow/projects/${projId}/tasks/t_audio/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: '{}',
    });
    assert.equal(dupRes.status, 409);
    assert.equal(executedCount, 1);

    // 5. Export updated v2 package back to Office Mac includes newly generated WAV as EMBEDDED
    const reExportRes = await fetch(
      `http://127.0.0.1:${port}/api/adaptive/projects/${projId}/export?format=v2&includeAssets=1`,
      { headers: { Cookie: cookie } }
    );
    assert.equal(reExportRes.status, 200);
    const reExportJson = (await reExportRes.json()) as any;
    const wavEntry = reExportJson.package.assetManifest.find((m: any) => m.logicalId.includes('resumed_'));
    assert.equal(wavEntry?.classification, 'EMBEDDED');
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(storageRoot, { recursive: true, force: true });
  }
});

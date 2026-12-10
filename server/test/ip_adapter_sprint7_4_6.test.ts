import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { CharacterGeneratorProvider, EVALUATION_ONLY_NOTICE } from '../providers/character_gen.js';
import { ResourceCoordinator } from '../coordinator/coordinator.js';
import { ResourceAdmissionError } from '../runtime/resource_admission.js';
import { verifyIpAdapterBundle, type IpAdapterBundleVerification, type SdxlBundleVerification } from '../runtime/model_manifest.js';

const GB = 1024 * 1024 * 1024;
const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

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

function makeVerifiedSdxl(): SdxlBundleVerification {
  const baseModel = {
    modelId: 'stable-diffusion-xl-base-1.0',
    upstreamRepo: 'stabilityai/stable-diffusion-xl-base-1.0',
    expectedRevision: '462165984030d82259a11f4367a4eed129e94a7b',
    detectedRevision: '462165984030d82259a11f4367a4eed129e94a7b',
    fileStatus: 'PRESENT' as const,
    hashStatus: 'VERIFIED' as const,
    provenanceStatus: 'VERIFIED' as const,
    licenceStatus: 'RESTRICTED' as const,
    licenceIdentifier: 'CreativeML Open RAIL++-M',
    commercialCleared: false,
    commercialReviewStatus: 'REVIEW_REQUIRED' as const,
    usageRestrictions: ['Attachment A'],
    missingFiles: [],
    hashMismatches: [],
    missingMetadataFiles: [],
    reasons: ['REVIEW_REQUIRED'],
  };
  return {
    manifestLoaded: true,
    manifestPath: 'approved_models.json',
    sdxlBase: baseModel,
    sdxlLightning: { ...baseModel, modelId: 'sdxl-lightning-4step', upstreamRepo: 'ByteDance/SDXL-Lightning' },
    fileStatus: 'PRESENT',
    hashStatus: 'VERIFIED',
    provenanceStatus: 'VERIFIED',
    licenceStatus: 'RESTRICTED',
    commercialCleared: false,
    commercialReviewStatus: 'REVIEW_REQUIRED',
    licenceIdentifier: 'CreativeML Open RAIL++-M',
    usageRestrictions: ['Attachment A'],
    allGatesCleared: false,
    failureReasons: ['REVIEW_REQUIRED'],
  };
}

function makeVerifiedIpAdapter(overrides?: Partial<IpAdapterBundleVerification>): IpAdapterBundleVerification {
  return {
    manifestLoaded: true,
    manifestPath: 'approved_models.json',
    ipAdapter: {
      modelId: 'ip-adapter-plus-face-sdxl-vit-h',
      upstreamRepo: 'h94/IP-Adapter',
      expectedRevision: '9bf28b38530e55ffa91c6d82e5161a982c22f284',
      detectedRevision: '9bf28b38530e55ffa91c6d82e5161a982c22f284',
      fileStatus: 'PRESENT',
      hashStatus: 'VERIFIED',
      provenanceStatus: 'VERIFIED',
      licenceStatus: 'RESTRICTED',
      licenceIdentifier: 'Apache-2.0',
      commercialCleared: false,
      commercialReviewStatus: 'REVIEW_REQUIRED',
      usageRestrictions: [],
      missingFiles: [],
      hashMismatches: [],
      missingMetadataFiles: [],
      reasons: [],
    },
    fileStatus: 'PRESENT',
    hashStatus: 'VERIFIED',
    provenanceStatus: 'VERIFIED',
    licenceStatus: 'RESTRICTED',
    commercialCleared: false,
    commercialReviewStatus: 'REVIEW_REQUIRED',
    adapterSha256: '677ad8860204f7d0bfba12d29e6c31ded9beefdf3e4bbd102518357d31a292c1',
    imageEncoderSha256: 'abc123encoderhash',
    allProvenanceCleared: true,
    failureReasons: [],
    ...overrides,
  };
}

test('Sprint 7.4.6: IP-Adapter Plus Face manifest checks (missing adapter, missing encoder, hash mismatch, pairing)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-ip-manifest-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const cacheDir = path.join(tmpDir, 'cache');
  const rev = '9bf28b38530e55ffa91c6d82e5161a982c22f284';
  const repoDir = path.join(cacheDir, 'models--h94--IP-Adapter');
  const snapDir = path.join(repoDir, 'snapshots', rev);
  fs.mkdirSync(path.join(repoDir, 'refs'), { recursive: true });
  fs.mkdirSync(path.join(snapDir, 'sdxl_models'), { recursive: true });
  fs.mkdirSync(path.join(snapDir, 'models', 'image_encoder'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'refs', 'main'), rev);

  const readmeBytes = Buffer.from('# IP-Adapter Apache-2.0');
  const adapterBytes = Buffer.from('adapter-weights-bytes');
  const encCfgBytes = Buffer.from('{"model_type":"clip_vision_model"}');
  const encBytes = Buffer.from('encoder-weights-bytes');
  const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

  fs.writeFileSync(path.join(snapDir, 'README.md'), readmeBytes);
  fs.writeFileSync(path.join(snapDir, 'sdxl_models', 'ip-adapter-plus-face_sdxl_vit-h.safetensors'), adapterBytes);
  fs.writeFileSync(path.join(snapDir, 'models', 'image_encoder', 'config.json'), encCfgBytes);
  fs.writeFileSync(path.join(snapDir, 'models', 'image_encoder', 'model.safetensors'), encBytes);

  const manifestPath = path.join(tmpDir, 'approved_models.json');
  const writeManifest = (files: any[], provenanceStatus = 'VERIFIED') => {
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        models: [
          {
            modelId: 'ip-adapter-plus-face-sdxl-vit-h',
            role: 'identity_adapter',
            upstreamRepo: 'h94/IP-Adapter',
            cacheRepoDir: 'models--h94--IP-Adapter',
            revision: rev,
            requiredMetadataFiles: ['README.md'],
            files,
            licence: {
              identifier: 'Apache-2.0',
              version: '2.0',
              dependencyClassification: 'FREE_OPEN_SOURCE_LOCAL',
              isPermissiveUnrestricted: true,
              commercialCleared: false,
              commercialReviewStatus: 'REVIEW_REQUIRED',
              usageRestrictions: [],
            },
            provenanceStatus,
          },
        ],
      })
    );
  };

  const fullFiles = [
    { path: 'models/image_encoder/config.json', format: 'json', sizeBytes: encCfgBytes.length, sha256: sha(encCfgBytes) },
    { path: 'models/image_encoder/model.safetensors', format: 'safetensors', sizeBytes: encBytes.length, sha256: sha(encBytes) },
    { path: 'sdxl_models/ip-adapter-plus-face_sdxl_vit-h.safetensors', format: 'safetensors', sizeBytes: adapterBytes.length, sha256: sha(adapterBytes) },
  ];

  // Valid bundle
  writeManifest(fullFiles, 'VERIFIED');
  const okRes = await verifyIpAdapterBundle({ manifestPath, cacheDirs: [cacheDir] });
  assert.equal(okRes.allProvenanceCleared, true);

  // Incorrect pairing (missing encoder entry in manifest)
  writeManifest([fullFiles[2]], 'VERIFIED');
  const pairingBad = await verifyIpAdapterBundle({ manifestPath, cacheDirs: [cacheDir] });
  assert.equal(pairingBad.allProvenanceCleared, false);

  // Unverified provenance flag
  writeManifest(fullFiles, 'UNVERIFIED');
  const unverifiedProv = await verifyIpAdapterBundle({ manifestPath, cacheDirs: [cacheDir] });
  assert.equal(unverifiedProv.allProvenanceCleared, false);
  assert.equal(unverifiedProv.provenanceStatus, 'UNVERIFIED');

  // Hash mismatch
  writeManifest(fullFiles, 'VERIFIED');
  fs.writeFileSync(path.join(snapDir, 'sdxl_models', 'ip-adapter-plus-face_sdxl_vit-h.safetensors'), Buffer.from('tampered'));
  const hashBad = await verifyIpAdapterBundle({ manifestPath, cacheDirs: [cacheDir] });
  assert.equal(hashBad.hashStatus, 'MISMATCH');
  assert.equal(hashBad.allProvenanceCleared, false);

  // Missing image encoder file
  fs.writeFileSync(path.join(snapDir, 'sdxl_models', 'ip-adapter-plus-face_sdxl_vit-h.safetensors'), adapterBytes);
  fs.rmSync(path.join(snapDir, 'models', 'image_encoder', 'model.safetensors'));
  const missingEnc = await verifyIpAdapterBundle({ manifestPath, cacheDirs: [cacheDir] });
  assert.equal(missingEnc.fileStatus, 'INCOMPLETE');
  assert.equal(missingEnc.allProvenanceCleared, false);

  // Missing adapter weights
  fs.rmSync(path.join(snapDir, 'sdxl_models', 'ip-adapter-plus-face_sdxl_vit-h.safetensors'));
  const missingAdapter = await verifyIpAdapterBundle({ manifestPath, cacheDirs: [cacheDir] });
  assert.equal(missingAdapter.fileStatus, 'INCOMPLETE');
  assert.equal(missingAdapter.allProvenanceCleared, false);
});

test('Sprint 7.4.6: IP-Adapter provider admission, RBAC, mutual exclusion, lock release, text-to-image regression & safeguards', async (t) => {
  const db = openDb(':memory:');
  const app = createApp(db);

  const rootId = 9701;
  const normalId = 9702;
  for (const [id, email, role] of [
    [rootId, 'root-ip@auravo.local', 'ROOT_ADMIN'],
    [normalId, 'user-ip@auravo.local', 'NORMAL_USER'],
  ] as const) {
    db.prepare(`INSERT INTO users (id, email, passwordHash, role, status) VALUES (?, ?, 's:h', ?, 'ACTIVE')`).run(id, email, role);
    db.prepare(`INSERT INTO brands (id, ownerId, name) VALUES (?, ?, ?)`).run(id, id, `Brand ${id}`);
  }
  const exp = Date.now() + 3600_000;
  const mkCookie = (uid: number) => {
    const tok = crypto.randomBytes(16).toString('hex');
    db.prepare('INSERT INTO sessions (userId, tokenHash, expiresAt) VALUES (?, ?, ?)').run(uid, hash(tok), exp);
    return `sid=${tok}`;
  };
  const cRoot = mkCookie(rootId);
  const cNormal = mkCookie(normalId);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-ip-prov-'));
  const validRefPath = path.join(tmpDir, 'ref_meera.png');
  const badRefPath = path.join(tmpDir, 'bad_ref.png');
  fs.writeFileSync(validRefPath, VALID_PNG);
  fs.writeFileSync(badRefPath, Buffer.from('not-an-image'));

  const createdFiles: string[] = [];
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  t.after(() => {
    server.closeAllConnections?.();
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const f of createdFiles) fs.rmSync(f, { force: true });
  });

  const evalCtx = {
    evaluationOnly: true,
    confirmedByAdmin: true,
    evaluationPurpose: 'Sprint 7.4.6 IP-Adapter consistency test',
    actorUserId: rootId,
    actorEmail: 'root-ip@auravo.local',
    actorRole: 'ROOT_ADMIN' as const,
  };

  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    // 1. Invalid reference image rejected
    const coordinator = new ResourceCoordinator();
    const prov = new CharacterGeneratorProvider(db, coordinator, {
      verifySdxlFn: async () => makeVerifiedSdxl(),
      verifyIpAdapterFn: async () => makeVerifiedIpAdapter(),
      hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 50 * GB },
      executeSdxlFn: async (params) => {
        fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
        fs.writeFileSync(params.outputPath, VALID_PNG);
        createdFiles.push(params.outputPath);
        return { ok: true, metadata: { timings: { total_seconds: 1.0 }, pixel_stats: { valid_render: true } } };
      },
    });

    await assert.rejects(
      () =>
        prov.generatePortraitPreview({
          name: 'Meera Bad Ref',
          appearance: 'Adult woman',
          clothingStyle: 'Blazer',
          referenceImagePath: badRefPath,
          evaluationContext: evalCtx,
        }),
      (err: any) => err instanceof ResourceAdmissionError && err.code === 'RUNTIME_EXECUTION_FAILURE'
    );
    assert.equal(coordinator.getState(), 'IDLE');

    // 2. Resource admission failure (< 7936 MB) rejects before acquiring coordinator lock
    const lowMemProv = new CharacterGeneratorProvider(db, coordinator, {
      verifySdxlFn: async () => makeVerifiedSdxl(),
      verifyIpAdapterFn: async () => makeVerifiedIpAdapter(),
      hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 4.5 * GB, freeDiskBytes: 50 * GB },
      executeSdxlFn: async () => ({ ok: true }),
    });
    await assert.rejects(
      () =>
        lowMemProv.generatePortraitPreview({
          name: 'Meera Low Mem',
          appearance: 'Adult woman',
          clothingStyle: 'Blazer',
          referenceImagePath: validRefPath,
          evaluationContext: evalCtx,
        }),
      (err: any) => err instanceof ResourceAdmissionError && err.code === 'TEMPORARY_RESOURCE_PRESSURE'
    );
    assert.equal(coordinator.getState(), 'IDLE');

    // 3. Exception during Python execution releases coordinator lock cleanly
    const failExecProv = new CharacterGeneratorProvider(db, coordinator, {
      verifySdxlFn: async () => makeVerifiedSdxl(),
      verifyIpAdapterFn: async () => makeVerifiedIpAdapter(),
      hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 50 * GB },
      executeSdxlFn: async () => {
        throw new Error('Simulated MPS OOM');
      },
    });
    await assert.rejects(() =>
      failExecProv.generatePortraitPreview({
        name: 'Meera OOM',
        appearance: 'Adult woman',
        clothingStyle: 'Blazer',
        referenceImagePath: validRefPath,
        evaluationContext: evalCtx,
      })
    );
    assert.equal(coordinator.getState(), 'IDLE');

    // 4. Mutual exclusion: active LLM reservation blocks SDXL_IPADAPTER until timeout
    const llmLock = await coordinator.acquire('LLM', 'ollama:test', { timeoutMs: 2000 });
    await assert.rejects(
      () =>
        new CharacterGeneratorProvider(db, coordinator, {
          verifySdxlFn: async () => makeVerifiedSdxl(),
          verifyIpAdapterFn: async () => makeVerifiedIpAdapter(),
          hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 50 * GB },
          executeSdxlFn: async () => ({ ok: true }),
          admissionTimeoutMs: 50,
        }).generatePortraitPreview({
          name: 'Blocked By LLM',
          appearance: 'Adult woman',
          clothingStyle: 'Blazer',
          referenceImagePath: validRefPath,
          evaluationContext: evalCtx,
        }),
      (err: any) => err instanceof ResourceAdmissionError && err.code === 'JOB_TIMEOUT'
    );
    await llmLock.release();
    assert.equal(coordinator.getState(), 'IDLE');

    // 5. Existing text-to-image regression works without IP-Adapter
    const t2iOnlyProv = new CharacterGeneratorProvider(db, coordinator, {
      verifySdxlFn: async () => makeVerifiedSdxl(),
      verifyIpAdapterFn: async () => makeVerifiedIpAdapter({ allProvenanceCleared: false, fileStatus: 'MISSING' }),
      hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 50 * GB },
      executeSdxlFn: async (params) => {
        fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
        fs.writeFileSync(params.outputPath, VALID_PNG);
        createdFiles.push(params.outputPath);
        return { ok: true, metadata: { timings: { total_seconds: 1.0 }, pixel_stats: { valid_render: true } } };
      },
    });
    const t2iPrev = await t2iOnlyProv.generatePortraitPreview({
      name: 'Meera T2I',
      appearance: 'Adult woman',
      clothingStyle: 'Blazer',
      evaluationContext: evalCtx,
    });
    assert.equal(t2iPrev.evaluationProvenance?.conditioningMethod, 'TEXT_TO_IMAGE');

    // 6. Successful IP-Adapter run persists full provenance and enforces publish/export blocks
    const ipPrev = await prov.generatePortraitPreview({
      name: 'Meera Smile',
      appearance: 'Adult woman',
      clothingStyle: 'Blazer',
      referenceCharacterId: 13,
      referenceImagePath: validRefPath,
      ipAdapterScale: 0.65,
      evaluationContext: evalCtx,
    });
    assert.equal(ipPrev.model, 'SDXL_LIGHTNING_IP_ADAPTER_PLUS_FACE_EVALUATION_ONLY');
    assert.equal(ipPrev.evaluationProvenance?.conditioningMethod, 'IP_ADAPTER_PLUS_FACE_SDXL_VIT_H');
    assert.equal(ipPrev.evaluationProvenance?.referenceCharacterId, 13);
    assert.equal(ipPrev.evaluationProvenance?.ipAdapterScale, 0.65);

    const saved = await prov.generateAndPersistCharacter({
      ownerId: rootId,
      brandId: rootId,
      name: 'Meera Smile Eval',
      appearance: 'Adult woman',
      clothingStyle: 'Blazer',
      referenceImage: ipPrev.previewImageUrl,
      referenceCharacterId: 13,
      identityReferenceImagePath: validRefPath,
      ipAdapterScale: 0.65,
      evaluationContext: evalCtx,
    });
    createdFiles.push(path.resolve('./data/storage/images', path.basename(saved.referenceImage)));
    assert.equal(saved.metadata.evaluationOnly, true);
    assert.equal(saved.metadata.commercialCleared, false);
    assert.equal(saved.metadata.evaluationNotice, EVALUATION_ONLY_NOTICE);
    assert.equal(saved.metadata.conditioningMethod, 'IP_ADAPTER_PLUS_FACE_SDXL_VIT_H');
    assert.equal(saved.metadata.referenceCharacterId, 13);

    // 7. Unauthorized role cannot invoke referenceCharacterId evaluation mode (403)
    const unauthEval = await fetch(`${base}/api/characters/preview-portrait`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cNormal },
      body: JSON.stringify({
        name: 'No Access',
        appearance: 'Adult woman',
        clothingStyle: 'Blazer',
        referenceCharacterId: 13,
        evaluationOnly: true,
        evaluationConfirmed: true,
        evaluationPurpose: 'Unauthorized evaluation attempt',
      }),
    });
    assert.equal(unauthEval.status, 403);

    // 8. Publishing & commercial export remain blocked for IP-Adapter evaluation character
    const contentId = Number(
      db.prepare(`INSERT INTO content_items (ownerId, brandId, title, topic, status) VALUES (?, ?, 'IP Eval', 'Test', 'DRAFT')`).run(
        rootId,
        rootId
      ).lastInsertRowid
    );
    db.prepare(`INSERT INTO projects (ownerId, brandId, name, characterId, status) VALUES (?, ?, 'IP Eval Proj', ?, 'ACTIVE')`).run(
      rootId,
      rootId,
      saved.id
    );
    const projId = Number((db.prepare('SELECT last_insert_rowid() AS id').get() as { id: number }).id);

    assert.equal(
      (
        await fetch(`${base}/api/content/${contentId}/approve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: cRoot },
          body: JSON.stringify({}),
        })
      ).status,
      403
    );
    assert.equal(
      (await fetch(`${base}/api/adaptive/projects/${projId}/export?format=v2`, { headers: { cookie: cRoot } })).status,
      403
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

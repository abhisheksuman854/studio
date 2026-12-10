import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { CharacterGeneratorProvider, EVALUATION_ONLY_NOTICE } from '../providers/character_gen.js';
import { ResourceAdmissionError } from '../runtime/resource_admission.js';
import type { SdxlBundleVerification } from '../runtime/model_manifest.js';

const GB = 1024 * 1024 * 1024;
const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function makeVerifiedProvenanceReviewRequired(): SdxlBundleVerification {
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
    usageRestrictions: ['Attachment A use restrictions'],
    missingFiles: [],
    hashMismatches: [],
    missingMetadataFiles: [],
    reasons: ['CreativeML Open RAIL++-M commercial review is REVIEW_REQUIRED.'],
  };
  return {
    manifestLoaded: true,
    manifestPath: 'server/manifests/approved_models.json',
    sdxlBase: baseModel,
    sdxlLightning: {
      ...baseModel,
      modelId: 'sdxl-lightning-4step',
      upstreamRepo: 'ByteDance/SDXL-Lightning',
      expectedRevision: 'c9a24f48e1c025556787b0c58dd67a091ece2e44',
      detectedRevision: 'c9a24f48e1c025556787b0c58dd67a091ece2e44',
    },
    fileStatus: 'PRESENT',
    hashStatus: 'VERIFIED',
    provenanceStatus: 'VERIFIED',
    licenceStatus: 'RESTRICTED',
    commercialCleared: false,
    commercialReviewStatus: 'REVIEW_REQUIRED',
    licenceIdentifier: 'CreativeML Open RAIL++-M',
    usageRestrictions: ['Attachment A use restrictions'],
    allGatesCleared: false,
    failureReasons: ['CreativeML Open RAIL++-M commercial review is REVIEW_REQUIRED.'],
  };
}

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

test('Sprint 7.4.5B: Evaluation-only SDXL mode, RBAC, provenance, publishing & export safeguards', async (t) => {
  const db = openDb(':memory:');
  const app = createApp(db);

  const rootId = 9801;
  const sysId = 9802;
  const normalId = 9803;
  const tenantAdminId = 9804;
  for (const [id, email, role] of [
    [rootId, 'root-eval@auravo.local', 'ROOT_ADMIN'],
    [sysId, 'sys-eval@auravo.local', 'SYSTEM_ADMIN'],
    [normalId, 'user-eval@auravo.local', 'NORMAL_USER'],
    [tenantAdminId, 'tadmin-eval@auravo.local', 'TENANT_ADMIN'],
  ] as const) {
    db.prepare(`INSERT INTO users (id, email, passwordHash, role, status) VALUES (?, ?, 's:h', ?, 'ACTIVE')`).run(
      id,
      email,
      role
    );
    db.prepare(`INSERT INTO brands (id, ownerId, name) VALUES (?, ?, ?)`).run(id, id, `Brand ${id}`);
  }

  const exp = Date.now() + 3600_000;
  const makeCookie = (uid: number) => {
    const tok = crypto.randomBytes(16).toString('hex');
    db.prepare('INSERT INTO sessions (userId, tokenHash, expiresAt) VALUES (?, ?, ?)').run(uid, hash(tok), exp);
    return `sid=${tok}`;
  };
  const cRoot = makeCookie(rootId);
  const cSys = makeCookie(sysId);
  const cNormal = makeCookie(normalId);
  const cTenant = makeCookie(tenantAdminId);

  const createdFiles: string[] = [];
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  t.after(() => {
    server.closeAllConnections?.();
    server.close();
    db.close();
    for (const f of createdFiles) fs.rmSync(f, { force: true });
  });

  // 1. Provider-level gate checks
  const evalProvider = new CharacterGeneratorProvider(db, undefined, {
    verifySdxlFn: async () => makeVerifiedProvenanceReviewRequired(),
    hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 50 * GB },
    executeSdxlFn: async (params) => {
      fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
      fs.writeFileSync(params.outputPath, VALID_PNG);
      createdFiles.push(params.outputPath);
      return { ok: true, metadata: { timings: { total_seconds: 1.2 }, pixel_stats: { valid_render: true } } };
    },
  });

  // Normal mode MUST remain blocked when commercialCleared=false
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(
      () =>
        evalProvider.generatePortraitPreview({
          name: 'Blocked Normal',
          appearance: 'Adult woman',
          clothingStyle: 'Studio attire',
        }),
      (err: any) => err instanceof ResourceAdmissionError && err.code === 'LICENCE_RESTRICTED'
    );

    // Evaluation mode still blocks when live memory headroom < 7936 MB
    const lowMemProvider = new CharacterGeneratorProvider(db, undefined, {
      verifySdxlFn: async () => makeVerifiedProvenanceReviewRequired(),
      hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 4.5 * GB, freeDiskBytes: 50 * GB },
      executeSdxlFn: async () => ({ ok: true }),
    });
    await assert.rejects(
      () =>
        lowMemProvider.generatePortraitPreview({
          name: 'Low Mem Eval',
          appearance: 'Adult woman',
          clothingStyle: 'Studio attire',
          evaluationContext: {
            evaluationOnly: true,
            confirmedByAdmin: true,
            evaluationPurpose: 'Internal SDXL anatomy quality check',
            actorUserId: rootId,
            actorEmail: 'root-eval@auravo.local',
            actorRole: 'ROOT_ADMIN',
          },
        }),
      (err: any) => err instanceof ResourceAdmissionError && err.code === 'TEMPORARY_RESOURCE_PRESSURE'
    );

    // Evaluation mode still blocks when provenanceStatus !== VERIFIED
    const unverifiedProvProvider = new CharacterGeneratorProvider(db, undefined, {
      verifySdxlFn: async () => ({ ...makeVerifiedProvenanceReviewRequired(), provenanceStatus: 'UNVERIFIED' }),
      hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 50 * GB },
      executeSdxlFn: async () => ({ ok: true }),
    });
    await assert.rejects(
      () =>
        unverifiedProvProvider.generatePortraitPreview({
          name: 'Unverified Prov Eval',
          appearance: 'Adult woman',
          clothingStyle: 'Studio attire',
          evaluationContext: {
            evaluationOnly: true,
            confirmedByAdmin: true,
            evaluationPurpose: 'Internal SDXL anatomy quality check',
            actorUserId: rootId,
            actorEmail: 'root-eval@auravo.local',
            actorRole: 'ROOT_ADMIN',
          },
        }),
      (err: any) => err instanceof ResourceAdmissionError && err.code === 'UNVERIFIED_PROVENANCE'
    );

    // Authorized ROOT_ADMIN evaluation run succeeds and retains full provenance
    const preview = await evalProvider.generatePortraitPreview({
      name: 'Meera Eval',
      appearance: 'Adult South Asian woman, natural skin texture, dark hair',
      clothingStyle: 'Minimalist linen blouse',
      seed: 777,
      evaluationContext: {
        evaluationOnly: true,
        confirmedByAdmin: true,
        evaluationPurpose: 'Internal SDXL portrait anatomy evaluation',
        actorUserId: rootId,
        actorEmail: 'root-eval@auravo.local',
        actorRole: 'ROOT_ADMIN',
      },
    });
    assert.equal(preview.model, 'SDXL_LIGHTNING_LOCAL_EVALUATION_ONLY');
    assert.equal(preview.evaluationProvenance?.evaluationOnly, true);
    assert.equal(preview.evaluationProvenance?.commercialCleared, false);
    assert.equal(preview.evaluationProvenance?.evaluationNotice, EVALUATION_ONLY_NOTICE);
    assert.equal(preview.evaluationProvenance?.responsibleAdmin.email, 'root-eval@auravo.local');
    assert.ok(preview.evaluationProvenance?.outputSha256);

    const savedChar = await evalProvider.generateAndPersistCharacter({
      ownerId: rootId,
      brandId: rootId,
      name: 'Meera Eval',
      appearance: 'Adult South Asian woman',
      clothingStyle: 'Linen blouse',
      referenceImage: preview.previewImageUrl,
      evaluationContext: {
        evaluationOnly: true,
        confirmedByAdmin: true,
        evaluationPurpose: 'Internal SDXL portrait anatomy evaluation',
        actorUserId: rootId,
        actorEmail: 'root-eval@auravo.local',
        actorRole: 'ROOT_ADMIN',
      },
    });
    createdFiles.push(path.resolve('./data/storage/images', path.basename(savedChar.referenceImage)));
    assert.equal(savedChar.metadata.evaluationOnly, true);
    assert.equal(savedChar.metadata.commercialCleared, false);
    assert.equal(savedChar.metadata.evaluationNotice, EVALUATION_ONLY_NOTICE);

    // 2. API RBAC enforcement: NORMAL_USER and TENANT_ADMIN rejected (403)
    for (const c of [cNormal, cTenant]) {
      const r1 = await fetch(`${base}/api/characters/preview-portrait`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: c },
        body: JSON.stringify({
          name: 'Blocked User',
          appearance: 'Adult woman',
          clothingStyle: 'Studio outfit',
          evaluationOnly: true,
          evaluationConfirmed: true,
          evaluationPurpose: 'Trying unauthorized evaluation bypass',
        }),
      });
      assert.equal(r1.status, 403);
    }

    // Admin without confirmation or purpose -> 400
    const badConfirm = await fetch(`${base}/api/characters/preview-portrait`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cSys },
      body: JSON.stringify({
        name: 'Missing Confirm',
        appearance: 'Adult woman',
        clothingStyle: 'Studio outfit',
        evaluationOnly: true,
        evaluationConfirmed: false,
        evaluationPurpose: 'short',
      }),
    });
    assert.equal(badConfirm.status, 400);

    // 3. Media access: NORMAL_USER / TENANT_ADMIN blocked (403), cross-tenant blocked (403), owning ROOT_ADMIN allowed (200)
    const evalImgUrl = `${base}/api/media/images/${path.basename(savedChar.referenceImage)}`;
    assert.equal((await fetch(evalImgUrl, { headers: { cookie: cNormal } })).status, 403);
    assert.equal((await fetch(evalImgUrl, { headers: { cookie: cTenant } })).status, 403);
    assert.equal((await fetch(evalImgUrl, { headers: { cookie: cSys } })).status, 403);
    assert.equal((await fetch(evalImgUrl, { headers: { cookie: cRoot } })).status, 200);
    // Even if an ordinary user owns the row, evaluation-only asset download is still denied & audited
    db.prepare(`UPDATE users SET role = 'NORMAL_USER' WHERE id = ?`).run(rootId);
    assert.equal((await fetch(evalImgUrl, { headers: { cookie: cRoot } })).status, 403);
    db.prepare(`UPDATE users SET role = 'ROOT_ADMIN' WHERE id = ?`).run(rootId);

    // 4. Publishing approval & schedule reject evaluation-only assets (403)
    const contentId = Number(
      db.prepare(`INSERT INTO content_items (ownerId, brandId, title, topic, status) VALUES (?, ?, 'Eval Item', 'Test', 'DRAFT')`).run(
        rootId,
        rootId
      ).lastInsertRowid
    );
    db.prepare(`INSERT INTO projects (ownerId, brandId, name, characterId, status) VALUES (?, ?, 'Eval Proj', ?, 'ACTIVE')`).run(
      rootId,
      rootId,
      savedChar.id
    );
    const projId = Number((db.prepare('SELECT last_insert_rowid() AS id').get() as { id: number }).id);

    const approveRes = await fetch(`${base}/api/content/${contentId}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cRoot },
      body: JSON.stringify({}),
    });
    assert.equal(approveRes.status, 403);

    const schedRes = await fetch(`${base}/api/content/${contentId}/schedule`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cRoot },
      body: JSON.stringify({ platform: 'YOUTUBE', scheduledAt: '2026-12-20T10:00:00Z' }),
    });
    assert.equal(schedRes.status, 403);

    // 5. Commercial export (both v2 and v1) rejects evaluation-only project (403)
    const expV2 = await fetch(`${base}/api/adaptive/projects/${projId}/export?format=v2`, {
      headers: { cookie: cRoot },
    });
    assert.equal(expV2.status, 403);
    const expV1 = await fetch(`${base}/api/adaptive/projects/${projId}/export?format=v1`, {
      headers: { cookie: cRoot },
    });
    assert.equal(expV1.status, 403);

    // 6. Audit logs recorded denials and accesses
    const auditRows = db.prepare('SELECT action FROM rbac_audit_logs').all() as Array<{ action: string }>;
    const actions = new Set(auditRows.map((r) => r.action));
    assert.ok(actions.has('SDXL_EVALUATION_DENIED'));
    assert.ok(actions.has('SDXL_EVALUATION_ASSET_DENIED'));
    assert.ok(actions.has('SDXL_EVALUATION_ASSET_ACCESSED'));
    assert.ok(actions.has('SDXL_EVALUATION_PUBLISH_BLOCKED'));
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

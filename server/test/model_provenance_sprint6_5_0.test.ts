import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../db.js';
import { createApp } from '../app.js';
import { CharacterGeneratorProvider } from '../providers/character_gen.js';
import {
  clearManifestHashCache,
  verifySdxlBundle,
  type ApprovedModelsManifest,
  type SdxlBundleVerification,
} from '../runtime/model_manifest.js';
import {
  CapabilityService,
  evaluateCapabilitiesFromSnapshot,
  type HardwareProbeSnapshot,
} from '../runtime/capability_service.js';
import { ResourceAdmissionError } from '../runtime/resource_admission.js';
import type { PythonRuntimeResolution } from '../runtime/python_runtime.js';
import { CAPABILITY_BADGE_STYLE, getFeatureGate } from '../../web/product_views.js';

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

function sha256Of(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function makePy(overrides: Partial<PythonRuntimeResolution> = {}): PythonRuntimeResolution {
  return {
    available: true,
    status: 'AVAILABLE',
    executablePath: '/opt/mock/bin/python3',
    redactedPath: '/opt/mock/bin/python3',
    version: '3.13.14',
    arch: 'arm64',
    source: 'AURAVO_MANAGED_VENV',
    requiredModules: ['torch', 'diffusers', 'PIL'],
    presentModules: ['torch', 'diffusers', 'PIL'],
    missingModules: [],
    mpsAvailable: true,
    cudaAvailable: false,
    diagnosticReason: 'Python 3.13.14 (AURAVO_MANAGED_VENV) verified',
    ...overrides,
  };
}

function createTempCacheWithManifest(options: {
  includeFiles?: boolean;
  corruptHash?: boolean;
  baseRevisionInRefs?: string | null;
  includeMetadataFiles?: boolean;
  manifestProvenance?: 'VERIFIED' | 'UNVERIFIED';
  manifestCommercialCleared?: boolean;
  manifestReviewStatus?: 'CLEARED' | 'REVIEW_REQUIRED' | 'RESTRICTED';
  manifestUsageRestrictions?: string[];
  manifestExpectedRevision?: string | null;
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-s650-'));
  const cacheDir = path.join(root, 'cache');
  const manifestPath = path.join(root, 'approved_models.json');

  const baseRev = 'rev_base_123456';
  const lightRev = 'rev_light_abcdef';

  const baseRepo = path.join(cacheDir, 'models--stabilityai--stable-diffusion-xl-base-1.0');
  const lightRepo = path.join(cacheDir, 'models--ByteDance--SDXL-Lightning');
  const baseSnap = path.join(baseRepo, 'snapshots', baseRev);
  const lightSnap = path.join(lightRepo, 'snapshots', lightRev);

  fs.mkdirSync(path.join(baseSnap, 'unet'), { recursive: true });
  fs.mkdirSync(path.join(baseSnap, 'vae'), { recursive: true });
  fs.mkdirSync(lightSnap, { recursive: true });

  const baseModelIdx = '{"_class_name":"StableDiffusionXLPipeline"}';
  const baseVaeWeights = 'fake-vae-weights-content';
  const lightUnetWeights = options.corruptHash ? 'tampered-unet-bytes' : 'clean-lightning-unet-bytes';

  if (options.includeFiles !== false) {
    fs.writeFileSync(path.join(baseSnap, 'model_index.json'), baseModelIdx);
    fs.writeFileSync(path.join(baseSnap, 'vae', 'diffusion_pytorch_model.fp16.safetensors'), baseVaeWeights);
    fs.writeFileSync(path.join(lightSnap, 'sdxl_lightning_4step_unet.safetensors'), lightUnetWeights);
  }

  if (options.baseRevisionInRefs !== null) {
    fs.mkdirSync(path.join(baseRepo, 'refs'), { recursive: true });
    fs.writeFileSync(path.join(baseRepo, 'refs', 'main'), options.baseRevisionInRefs ?? baseRev);
    fs.mkdirSync(path.join(lightRepo, 'refs'), { recursive: true });
    fs.writeFileSync(path.join(lightRepo, 'refs', 'main'), lightRev);
  }

  if (options.includeMetadataFiles) {
    fs.writeFileSync(path.join(baseSnap, 'LICENSE.md'), 'CreativeML Open RAIL++-M');
    fs.writeFileSync(path.join(baseSnap, 'README.md'), '# SDXL Base 1.0');
    fs.writeFileSync(path.join(lightSnap, 'LICENSE'), 'CreativeML Open RAIL++-M');
    fs.writeFileSync(path.join(lightSnap, 'README.md'), '# SDXL Lightning');
  }

  const manifest: ApprovedModelsManifest = {
    schemaVersion: 1,
    models: [
      {
        modelId: 'stable-diffusion-xl-base-1.0',
        role: 'base_pipeline',
        upstreamRepo: 'stabilityai/stable-diffusion-xl-base-1.0',
        cacheRepoDir: 'models--stabilityai--stable-diffusion-xl-base-1.0',
        revision: options.manifestExpectedRevision !== undefined ? options.manifestExpectedRevision : baseRev,
        requiredMetadataFiles: ['LICENSE.md', 'README.md'],
        files: [
          {
            path: 'model_index.json',
            format: 'json',
            sizeBytes: Buffer.byteLength(baseModelIdx),
            sha256: sha256Of(baseModelIdx),
          },
          {
            path: 'vae/diffusion_pytorch_model.fp16.safetensors',
            format: 'safetensors',
            sizeBytes: Buffer.byteLength(baseVaeWeights),
            sha256: sha256Of(baseVaeWeights),
          },
        ],
        licence: {
          identifier: 'CreativeML Open RAIL++-M',
          version: 'Open RAIL++-M',
          dependencyClassification: 'FREE_OPEN_SOURCE_LOCAL',
          isPermissiveUnrestricted: false,
          commercialCleared: options.manifestCommercialCleared ?? false,
          commercialReviewStatus: options.manifestReviewStatus ?? 'REVIEW_REQUIRED',
          usageRestrictions: options.manifestUsageRestrictions ?? [],
        },
        provenanceStatus: options.manifestProvenance ?? 'UNVERIFIED',
      },
      {
        modelId: 'sdxl-lightning-4step',
        role: 'distilled_unet',
        upstreamRepo: 'ByteDance/SDXL-Lightning',
        cacheRepoDir: 'models--ByteDance--SDXL-Lightning',
        revision: lightRev,
        requiredMetadataFiles: ['LICENSE', 'README.md'],
        files: [
          {
            path: 'sdxl_lightning_4step_unet.safetensors',
            format: 'safetensors',
            sizeBytes: Buffer.byteLength('clean-lightning-unet-bytes'),
            sha256: sha256Of('clean-lightning-unet-bytes'),
          },
        ],
        licence: {
          identifier: 'CreativeML Open RAIL++-M',
          version: 'Open RAIL++-M',
          dependencyClassification: 'FREE_OPEN_SOURCE_LOCAL',
          isPermissiveUnrestricted: false,
          commercialCleared: options.manifestCommercialCleared ?? false,
          commercialReviewStatus: options.manifestReviewStatus ?? 'REVIEW_REQUIRED',
          usageRestrictions: options.manifestUsageRestrictions ?? [],
        },
        provenanceStatus: options.manifestProvenance ?? 'UNVERIFIED',
      },
    ],
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return { root, cacheDir, manifestPath };
}

function makeSnapshot(sdxlManifest: SdxlBundleVerification, overrides: Partial<HardwareProbeSnapshot> = {}): HardwareProbeSnapshot {
  return {
    os: 'darwin',
    arch: 'arm64',
    cpuCores: 11,
    totalRamBytes: 18 * GB,
    availableRamBytes: 12 * GB,
    swapUsedBytes: 0,
    freeDiskBytes: 80 * GB,
    modelCacheFreeDiskBytes: 80 * GB,
    ffmpegAvailable: true,
    ffmpegVersion: 'ffmpeg version 7.1.1',
    motionPython: makePy({ requiredModules: ['torch', 'PIL', 'numpy'], presentModules: ['torch', 'PIL', 'numpy'] }),
    sdxlPython: makePy(),
    sdxlWeightsPresent: sdxlManifest.fileStatus === 'PRESENT',
    sdxlLicencePresent: sdxlManifest.licenceStatus !== 'UNVERIFIED',
    sdxlManifest,
    appleVisionAvailable: true,
    neuralWeightsPresent: false,
    neuralLicenceCleared: false,
    neuralImplemented: false,
    activeHeavyReservations: 0,
    ...overrides,
  };
}

test('Sprint 6.5.0 - Local Model Provenance, Capability Accuracy & Runtime Safety', async (t) => {
  clearManifestHashCache();

  await t.test('1. Missing model files -> UNAVAILABLE_MODEL', async () => {
    const env = createTempCacheWithManifest({ includeFiles: false, includeMetadataFiles: true, manifestProvenance: 'VERIFIED', manifestCommercialCleared: true, manifestReviewStatus: 'CLEARED' });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      assert.equal(verification.fileStatus, 'MISSING');
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_MODEL');
      assert.equal(caps.features.localSdxlPortraitGeneration.gates?.fallbackProviderId, 'AURAVO_LOCAL_VECTOR_V1');
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('2. Incorrect SHA-256 -> HASH_MISMATCH + UNAVAILABLE_PROVENANCE', async () => {
    const env = createTempCacheWithManifest({ includeFiles: true, corruptHash: true, includeMetadataFiles: true, manifestProvenance: 'VERIFIED', manifestCommercialCleared: true, manifestReviewStatus: 'CLEARED' });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      assert.equal(verification.fileStatus, 'PRESENT');
      assert.equal(verification.hashStatus, 'MISMATCH');
      assert.equal(verification.provenanceStatus, 'HASH_MISMATCH');
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_PROVENANCE');
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('3. Missing or mismatched snapshot revision -> MISSING_REVISION + UNAVAILABLE_PROVENANCE', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      baseRevisionInRefs: 'unexpected_other_revision',
      includeMetadataFiles: true,
      manifestProvenance: 'VERIFIED',
      manifestCommercialCleared: true,
      manifestReviewStatus: 'CLEARED',
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      assert.equal(verification.fileStatus, 'PRESENT');
      assert.equal(verification.hashStatus, 'VERIFIED');
      assert.equal(verification.provenanceStatus, 'MISSING_REVISION');
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_PROVENANCE');
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('4. Unverified provenance (hashes ok, metadata/manifest unverified) -> UNAVAILABLE_PROVENANCE', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      includeMetadataFiles: false,
      manifestProvenance: 'UNVERIFIED',
      manifestCommercialCleared: false,
      manifestReviewStatus: 'REVIEW_REQUIRED',
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      assert.equal(verification.fileStatus, 'PRESENT');
      assert.equal(verification.hashStatus, 'VERIFIED');
      assert.equal(verification.provenanceStatus, 'UNVERIFIED');
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_PROVENANCE');
      assert.equal(caps.features.localSdxlPortraitGeneration.gates?.hardwareCompatible, true);
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('5. Licence review required (provenance verified, commercialReviewStatus REVIEW_REQUIRED) -> UNAVAILABLE_LICENCE', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      includeMetadataFiles: true,
      manifestProvenance: 'VERIFIED',
      manifestCommercialCleared: false,
      manifestReviewStatus: 'REVIEW_REQUIRED',
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      assert.equal(verification.provenanceStatus, 'VERIFIED');
      assert.equal(verification.commercialCleared, false);
      assert.equal(verification.commercialReviewStatus, 'REVIEW_REQUIRED');
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_LICENCE');
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('6. Restricted licence -> UNAVAILABLE_LICENCE', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      includeMetadataFiles: true,
      manifestProvenance: 'VERIFIED',
      manifestCommercialCleared: false,
      manifestReviewStatus: 'RESTRICTED',
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      assert.equal(verification.provenanceStatus, 'VERIFIED');
      assert.equal(verification.licenceStatus, 'RESTRICTED');
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_LICENCE');
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('7 & 10. Fully verified manifest + sufficient current memory -> AVAILABLE', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      includeMetadataFiles: true,
      manifestProvenance: 'VERIFIED',
      manifestCommercialCleared: true,
      manifestReviewStatus: 'CLEARED',
      manifestUsageRestrictions: [],
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      assert.equal(verification.allGatesCleared, true);
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification, { availableRamBytes: 11 * GB }));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'AVAILABLE');
      assert.equal(caps.features.localSdxlPortraitGeneration.gates?.resourceReady, true);
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('8. Hardware incompatibility (< 12 GB RAM, no CUDA) -> UNAVAILABLE_HARDWARE (not headroom)', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      includeMetadataFiles: true,
      manifestProvenance: 'VERIFIED',
      manifestCommercialCleared: true,
      manifestReviewStatus: 'CLEARED',
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification, { totalRamBytes: 8 * GB, availableRamBytes: 4 * GB }));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_HARDWARE');
      assert.equal(caps.features.localSdxlPortraitGeneration.gates?.hardwareCompatible, false);
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('9. Insufficient current memory headroom on 18 GB host -> UNAVAILABLE_RESOURCE_HEADROOM (not UNAVAILABLE_HARDWARE)', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      includeMetadataFiles: true,
      manifestProvenance: 'VERIFIED',
      manifestCommercialCleared: true,
      manifestReviewStatus: 'CLEARED',
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      const caps = evaluateCapabilitiesFromSnapshot(makeSnapshot(verification, { totalRamBytes: 18 * GB, availableRamBytes: 5764 * MB }));
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_RESOURCE_HEADROOM');
      assert.equal(caps.features.localSdxlPortraitGeneration.gates?.hardwareCompatible, true);
      assert.equal(caps.features.localSdxlPortraitGeneration.gates?.resourceReady, false);
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('11 & 12. Missing Python deps -> UNAVAILABLE_DEPENDENCY while safe fallbacks remain available', async () => {
    const env = createTempCacheWithManifest({
      includeFiles: true,
      includeMetadataFiles: true,
      manifestProvenance: 'VERIFIED',
      manifestCommercialCleared: true,
      manifestReviewStatus: 'CLEARED',
    });
    try {
      const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
      const caps = evaluateCapabilitiesFromSnapshot(
        makeSnapshot(verification, {
          sdxlPython: makePy({ available: false, status: 'MISSING_MODULES', missingModules: ['diffusers'], diagnosticReason: 'Missing diffusers' }),
        }),
      );
      assert.equal(caps.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_DEPENDENCY');
      assert.equal(caps.features.characterLibrary.status, 'AVAILABLE');
      assert.equal(caps.features.vectorCharacterGeneration.status, 'AVAILABLE');
      assert.equal(caps.features.kineticPortraiture.status, 'AVAILABLE');
      assert.equal(caps.features.videoExport.status, 'AVAILABLE');
    } finally {
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('13. /api/capabilities returns separate sdxlBase & sdxlLightning records + gate breakdown', async () => {
    const env = createTempCacheWithManifest({ includeFiles: true, includeMetadataFiles: false, manifestProvenance: 'UNVERIFIED' });
    const verification = await verifySdxlBundle({ cacheDirs: [env.cacheDir], manifestPath: env.manifestPath });
    const svc = new CapabilityService({ probeFn: async () => makeSnapshot(verification) });
    const db = openDb(':memory:');
    const app = createApp(db, { providers: { capabilityService: svc } });
    const srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as any).port;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/capabilities?refresh=1`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.features.localSdxlPortraitGeneration.status, 'UNAVAILABLE_PROVENANCE');
      assert.equal(body.features.localSdxlPortraitGeneration.gates.hashStatus, 'VERIFIED');
      assert.equal(body.features.localSdxlPortraitGeneration.gates.provenanceStatus, 'UNVERIFIED');
      assert.equal(body.models.sdxlBase.modelId, 'stable-diffusion-xl-base-1.0');
      assert.equal(body.models.sdxlLightning.modelId, 'sdxl-lightning-4step');
    } finally {
      srv.close();
      db.close();
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  });

  await t.test('14. Frontend CAPABILITY_BADGE_STYLE & getFeatureGate expose distinct restriction labels cleanly', () => {
    for (const status of [
      'UNAVAILABLE_PROVENANCE',
      'UNAVAILABLE_LICENCE',
      'UNAVAILABLE_RESOURCE_HEADROOM',
      'UNAVAILABLE_HARDWARE',
      'FALLBACK_AVAILABLE',
    ]) {
      assert.ok(CAPABILITY_BADGE_STYLE[status], `Missing badge style for ${status}`);
      assert.ok(CAPABILITY_BADGE_STYLE[status].label.length > 0);
    }

    const provGate = getFeatureGate(
      {
        features: {
          localSdxlPortraitGeneration: {
            status: 'UNAVAILABLE_PROVENANCE',
            reason: 'SHA or snapshot provenance unverified',
            gates: { fallbackProviderId: 'AURAVO_LOCAL_VECTOR_V1', provenanceStatus: 'UNVERIFIED' },
          },
          vectorCharacterGeneration: { status: 'FALLBACK_AVAILABLE' },
        },
      },
      'localSdxlPortraitGeneration',
    );
    assert.equal(provGate.allowed, false);
    assert.equal(provGate.status, 'UNAVAILABLE_PROVENANCE');
    assert.equal(provGate.normalizedState, 'UNAVAILABLE');
    assert.equal(provGate.gates?.fallbackProviderId, 'AURAVO_LOCAL_VECTOR_V1');

    const fallbackGate = getFeatureGate(
      { features: { vectorCharacterGeneration: { status: 'FALLBACK_AVAILABLE' } } },
      'vectorCharacterGeneration',
    );
    assert.equal(fallbackGate.allowed, true);
    assert.equal(fallbackGate.normalizedState, 'FALLBACK_AVAILABLE');
  });

  await t.test('15. No accidental SDXL admission when provenance or licence checks fail', async () => {
    const db = openDb(':memory:');
    let acquired = 0;
    const mockCoord = {
      async acquire() {
        acquired++;
        return { id: 'should-never-run', async release() {} };
      },
    };
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      // Case A: unverified provenance
      const envProv = createTempCacheWithManifest({ includeFiles: true, includeMetadataFiles: false, manifestProvenance: 'UNVERIFIED' });
      const provFailProvider = new CharacterGeneratorProvider(db, mockCoord, {
        verifySdxlFn: () => verifySdxlBundle({ cacheDirs: [envProv.cacheDir], manifestPath: envProv.manifestPath }),
        hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 80 * GB },
      });
      await assert.rejects(
        () => provFailProvider.generatePortraitPreview({ name: 'Test', appearance: 'calm', clothingStyle: 'sari' }),
        (e: any) => e instanceof ResourceAdmissionError && e.code === 'UNVERIFIED_PROVENANCE',
      );
      assert.equal(acquired, 0);
      fs.rmSync(envProv.root, { recursive: true, force: true });

      // Case B: licence review required
      const envLic = createTempCacheWithManifest({
        includeFiles: true,
        includeMetadataFiles: true,
        manifestProvenance: 'VERIFIED',
        manifestCommercialCleared: false,
        manifestReviewStatus: 'REVIEW_REQUIRED',
      });
      const licFailProvider = new CharacterGeneratorProvider(db, mockCoord, {
        verifySdxlFn: () => verifySdxlBundle({ cacheDirs: [envLic.cacheDir], manifestPath: envLic.manifestPath }),
        hostMetrics: { totalRamBytes: 18 * GB, availableRamBytes: 12 * GB, freeDiskBytes: 80 * GB },
      });
      await assert.rejects(
        () => licFailProvider.generatePortraitPreview({ name: 'Test', appearance: 'calm', clothingStyle: 'sari' }),
        (e: any) => e instanceof ResourceAdmissionError && e.code === 'LICENCE_RESTRICTED',
      );
      assert.equal(acquired, 0);
      fs.rmSync(envLic.root, { recursive: true, force: true });
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      db.close();
    }
  });
});

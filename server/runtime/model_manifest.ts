import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type FileExistenceStatus = 'PRESENT' | 'INCOMPLETE' | 'MISSING';
export type HashVerificationStatus = 'VERIFIED' | 'MISMATCH' | 'UNVERIFIED';
export type SourceProvenanceStatus =
  | 'VERIFIED'
  | 'UNVERIFIED'
  | 'MISSING_REVISION'
  | 'MISSING_METADATA'
  | 'HASH_MISMATCH';
export type LicenceVerificationStatus = 'VERIFIED' | 'RESTRICTED' | 'UNVERIFIED';
export type CommercialReviewStatus = 'CLEARED' | 'REVIEW_REQUIRED' | 'RESTRICTED';

export interface ManifestFileEntry {
  path: string;
  format: string;
  sizeBytes: number;
  sha256: string;
}

export interface ManifestLicenceInfo {
  identifier: string;
  version: string;
  dependencyClassification: string;
  isPermissiveUnrestricted: boolean;
  commercialCleared: boolean;
  commercialReviewStatus: CommercialReviewStatus;
  usageRestrictions: string[];
}

export interface ApprovedModelEntry {
  modelId: string;
  role: string;
  upstreamRepo: string;
  cacheRepoDir: string;
  revision: string | null;
  requiredMetadataFiles?: string[];
  files: ManifestFileEntry[];
  licence: ManifestLicenceInfo;
  provenanceStatus: SourceProvenanceStatus;
  capabilityStatus?: string;
}

export interface ApprovedModelsManifest {
  schemaVersion: number;
  auditDate?: string;
  models: ApprovedModelEntry[];
}

export interface SingleModelVerification {
  modelId: string;
  upstreamRepo: string;
  expectedRevision: string | null;
  detectedRevision: string | null;
  fileStatus: FileExistenceStatus;
  hashStatus: HashVerificationStatus;
  provenanceStatus: SourceProvenanceStatus;
  licenceStatus: LicenceVerificationStatus;
  licenceIdentifier: string | null;
  commercialCleared: boolean;
  commercialReviewStatus: CommercialReviewStatus;
  usageRestrictions: string[];
  missingFiles: string[];
  hashMismatches: Array<{
    path: string;
    expectedSha256: string;
    actualSha256: string | null;
    expectedSizeBytes: number;
    actualSizeBytes: number | null;
  }>;
  missingMetadataFiles: string[];
  reasons: string[];
}

export interface SdxlBundleVerification {
  manifestLoaded: boolean;
  manifestPath: string | null;
  sdxlBase: SingleModelVerification;
  sdxlLightning: SingleModelVerification;
  fileStatus: FileExistenceStatus;
  hashStatus: HashVerificationStatus;
  provenanceStatus: SourceProvenanceStatus;
  licenceStatus: LicenceVerificationStatus;
  commercialCleared: boolean;
  commercialReviewStatus: CommercialReviewStatus;
  licenceIdentifier: string | null;
  usageRestrictions: string[];
  allGatesCleared: boolean;
  failureReasons: string[];
}

interface HashCacheRecord {
  sizeBytes: number;
  mtimeMs: number;
  sha256: string;
}

const fileHashCache = new Map<string, HashCacheRecord>();

export function clearManifestHashCache(): void {
  fileHashCache.clear();
}

export function getDefaultManifestPath(): string {
  return path.resolve(process.cwd(), 'server', 'manifests', 'approved_models.json');
}

export function loadApprovedModelsManifest(manifestPath = getDefaultManifestPath()): ApprovedModelsManifest | null {
  try {
    if (!fs.existsSync(manifestPath)) return null;
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as ApprovedModelsManifest;
    if (!parsed || !Array.isArray(parsed.models)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function computeFileSha256Cached(targetPath: string): Promise<{
  sha256: string;
  sizeBytes: number;
}> {
  const real = fs.realpathSync(targetPath);
  const stat = fs.statSync(real);
  const cached = fileHashCache.get(real);
  if (cached && cached.sizeBytes === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return { sha256: cached.sha256, sizeBytes: stat.size };
  }

  const sha256 = await new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(real, { highWaterMark: 1024 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });

  fileHashCache.set(real, { sizeBytes: stat.size, mtimeMs: stat.mtimeMs, sha256 });
  return { sha256, sizeBytes: stat.size };
}

function resolveSnapshotForEntry(
  cacheDirs: string[],
  entry: ApprovedModelEntry,
): {
  repoDir: string | null;
  snapshotDir: string | null;
  detectedRevision: string | null;
} {
  for (const baseCache of cacheDirs) {
    if (!baseCache || !fs.existsSync(baseCache)) continue;
    const repoDir = path.join(baseCache, entry.cacheRepoDir);
    if (!fs.existsSync(repoDir)) continue;

    // Prefer refs/main or explicit revision snapshot when present
    let detectedRevision: string | null = null;
    const refsMainPath = path.join(repoDir, 'refs', 'main');
    if (fs.existsSync(refsMainPath)) {
      try {
        detectedRevision = fs.readFileSync(refsMainPath, 'utf8').trim() || null;
      } catch {
        detectedRevision = null;
      }
    }

    const snapshotsDir = path.join(repoDir, 'snapshots');
    if (!fs.existsSync(snapshotsDir)) {
      return { repoDir, snapshotDir: null, detectedRevision };
    }

    if (entry.revision) {
      const exactSnap = path.join(snapshotsDir, entry.revision);
      if (fs.existsSync(exactSnap) && fs.statSync(exactSnap).isDirectory()) {
        return {
          repoDir,
          snapshotDir: exactSnap,
          detectedRevision: detectedRevision ?? entry.revision,
        };
      }
    }

    const snapEntries = fs.readdirSync(snapshotsDir).filter((e) => !e.startsWith('.'));
    for (const snapRev of snapEntries) {
      const candidate = path.join(snapshotsDir, snapRev);
      if (fs.statSync(candidate).isDirectory()) {
        return {
          repoDir,
          snapshotDir: candidate,
          detectedRevision: detectedRevision ?? snapRev,
        };
      }
    }

    return { repoDir, snapshotDir: null, detectedRevision };
  }

  return { repoDir: null, snapshotDir: null, detectedRevision: null };
}

export async function verifySingleManifestModel(
  entry: ApprovedModelEntry,
  cacheDirs: string[],
): Promise<SingleModelVerification> {
  const reasons: string[] = [];
  const { repoDir, snapshotDir, detectedRevision } = resolveSnapshotForEntry(cacheDirs, entry);

  if (!repoDir || !snapshotDir) {
    return {
      modelId: entry.modelId,
      upstreamRepo: entry.upstreamRepo,
      expectedRevision: entry.revision,
      detectedRevision,
      fileStatus: repoDir ? 'INCOMPLETE' : 'MISSING',
      hashStatus: 'UNVERIFIED',
      provenanceStatus: entry.revision ? 'MISSING_REVISION' : 'UNVERIFIED',
      licenceStatus: entry.licence.commercialReviewStatus === 'RESTRICTED' ? 'RESTRICTED' : 'UNVERIFIED',
      licenceIdentifier: entry.licence.identifier || null,
      commercialCleared: false,
      commercialReviewStatus: entry.licence.commercialReviewStatus,
      usageRestrictions: entry.licence.usageRestrictions || [],
      missingFiles: entry.files.map((f) => f.path),
      hashMismatches: [],
      missingMetadataFiles: entry.requiredMetadataFiles ?? [],
      reasons: [`${entry.upstreamRepo}: model snapshot files are absent from local cache.`],
    };
  }

  const missingFiles: string[] = [];
  const hashMismatches: SingleModelVerification['hashMismatches'] = [];
  let verifiedFileCount = 0;

  if (entry.files.length === 0) {
    reasons.push(`${entry.upstreamRepo}: manifest declares zero verified files.`);
  }

  for (const fileSpec of entry.files) {
    const filePath = path.join(snapshotDir, fileSpec.path);
    if (!fs.existsSync(filePath)) {
      missingFiles.push(fileSpec.path);
      continue;
    }
    try {
      const { sha256, sizeBytes } = await computeFileSha256Cached(filePath);
      if (
        (typeof fileSpec.sizeBytes === 'number' && sizeBytes !== fileSpec.sizeBytes) ||
        (fileSpec.sha256 && sha256 !== fileSpec.sha256.toLowerCase())
      ) {
        hashMismatches.push({
          path: fileSpec.path,
          expectedSha256: fileSpec.sha256,
          actualSha256: sha256,
          expectedSizeBytes: fileSpec.sizeBytes,
          actualSizeBytes: sizeBytes,
        });
      } else {
        verifiedFileCount++;
      }
    } catch {
      hashMismatches.push({
        path: fileSpec.path,
        expectedSha256: fileSpec.sha256,
        actualSha256: null,
        expectedSizeBytes: fileSpec.sizeBytes,
        actualSizeBytes: null,
      });
    }
  }

  const fileStatus: FileExistenceStatus =
    entry.files.length === 0 || missingFiles.length === entry.files.length
      ? 'MISSING'
      : missingFiles.length > 0
      ? 'INCOMPLETE'
      : 'PRESENT';

  if (missingFiles.length > 0) {
    reasons.push(`${entry.upstreamRepo}: missing cached file(s): ${missingFiles.slice(0, 3).join(', ')}.`);
  }

  const hashStatus: HashVerificationStatus =
    hashMismatches.length > 0
      ? 'MISMATCH'
      : entry.files.length > 0 && verifiedFileCount === entry.files.length
      ? 'VERIFIED'
      : 'UNVERIFIED';

  if (hashMismatches.length > 0) {
    reasons.push(
      `${entry.upstreamRepo}: SHA-256 or byte size mismatch on ${hashMismatches[0].path}.`,
    );
  }

  // Check metadata files (any one of LICENSE / LICENSE.md satisfies licence file presence when non-empty)
  const requiredMeta = entry.requiredMetadataFiles ?? ['LICENSE', 'README.md'];
  const missingMetadataFiles = requiredMeta.filter((metaName) => {
    if (metaName === 'LICENSE' || metaName === 'LICENSE.md') {
      return (
        !fs.existsSync(path.join(snapshotDir, 'LICENSE')) &&
        !fs.existsSync(path.join(snapshotDir, 'LICENSE.md'))
      );
    }
    return !fs.existsSync(path.join(snapshotDir, metaName));
  });

  // Provenance check combines: expected revision match, non-empty verified files, manifest declaration, metadata
  let provenanceStatus: SourceProvenanceStatus;
  const revisionMatches =
    Boolean(entry.revision) &&
    Boolean(detectedRevision) &&
    detectedRevision === entry.revision;

  if (hashStatus === 'MISMATCH') {
    provenanceStatus = 'HASH_MISMATCH';
  } else if (!entry.revision || !revisionMatches) {
    provenanceStatus = 'MISSING_REVISION';
    reasons.push(
      entry.revision
        ? `${entry.upstreamRepo}: cached snapshot revision (${detectedRevision || 'none'}) does not match manifest (${entry.revision}).`
        : `${entry.upstreamRepo}: manifest revision is null/unverified.`,
    );
  } else if (fileStatus !== 'PRESENT' || hashStatus !== 'VERIFIED') {
    provenanceStatus = 'UNVERIFIED';
  } else if (entry.provenanceStatus !== 'VERIFIED') {
    provenanceStatus = 'UNVERIFIED';
    reasons.push(`${entry.upstreamRepo}: upstream provenance status in manifest is ${entry.provenanceStatus}.`);
  } else if (missingMetadataFiles.length > 0) {
    provenanceStatus = 'MISSING_METADATA';
    reasons.push(
      `${entry.upstreamRepo}: local snapshot lacks required metadata (${missingMetadataFiles.join(', ')}).`,
    );
  } else {
    provenanceStatus = 'VERIFIED';
  }

  // Licence check stays cleanly separated from provenance
  let licenceStatus: LicenceVerificationStatus;
  const hasLicenceFile =
    fs.existsSync(path.join(snapshotDir, 'LICENSE')) ||
    fs.existsSync(path.join(snapshotDir, 'LICENSE.md'));

  if (entry.licence.commercialReviewStatus === 'RESTRICTED') {
    licenceStatus = 'RESTRICTED';
    reasons.push(`${entry.upstreamRepo}: restricted licence (${entry.licence.identifier}).`);
  } else if (
    !entry.licence.commercialCleared ||
    entry.licence.commercialReviewStatus !== 'CLEARED'
  ) {
    licenceStatus = hasLicenceFile ? 'RESTRICTED' : 'UNVERIFIED';
    reasons.push(
      `${entry.upstreamRepo}: ${entry.licence.identifier} commercial review is ${entry.licence.commercialReviewStatus}${!hasLicenceFile ? ' and local LICENSE file is absent' : ''}.`,
    );
  } else if (!hasLicenceFile) {
    licenceStatus = 'UNVERIFIED';
    reasons.push(`${entry.upstreamRepo}: local LICENSE file missing despite cleared review flag.`);
  } else {
    licenceStatus = 'VERIFIED';
  }

  return {
    modelId: entry.modelId,
    upstreamRepo: entry.upstreamRepo,
    expectedRevision: entry.revision,
    detectedRevision,
    fileStatus,
    hashStatus,
    provenanceStatus,
    licenceStatus,
    licenceIdentifier: entry.licence.identifier || null,
    commercialCleared: Boolean(entry.licence.commercialCleared && hasLicenceFile),
    commercialReviewStatus: entry.licence.commercialReviewStatus,
    usageRestrictions: entry.licence.usageRestrictions || [],
    missingFiles,
    hashMismatches,
    missingMetadataFiles,
    reasons,
  };
}

function makeMissingModelResult(modelId: string, upstreamRepo: string): SingleModelVerification {
  return {
    modelId,
    upstreamRepo,
    expectedRevision: null,
    detectedRevision: null,
    fileStatus: 'MISSING',
    hashStatus: 'UNVERIFIED',
    provenanceStatus: 'UNVERIFIED',
    licenceStatus: 'UNVERIFIED',
    licenceIdentifier: null,
    commercialCleared: false,
    commercialReviewStatus: 'REVIEW_REQUIRED',
    usageRestrictions: [],
    missingFiles: [],
    hashMismatches: [],
    missingMetadataFiles: [],
    reasons: [`Manifest entry missing for ${upstreamRepo}.`],
  };
}

export async function verifySdxlBundle(options?: {
  cacheDirs?: string[];
  manifestPath?: string;
}): Promise<SdxlBundleVerification> {
  const home = os.homedir();
  const cacheDirs = options?.cacheDirs ?? [
    process.env.AURAVO_MODEL_CACHE || path.join(home, '.local', 'share', 'auravo', 'models', 'phase2b', 'cache'),
    path.join(home, '.cache', 'huggingface', 'hub'),
  ];
  const manifestPath = options?.manifestPath ?? getDefaultManifestPath();
  const manifest = loadApprovedModelsManifest(manifestPath);

  if (!manifest) {
    const baseMissing = makeMissingModelResult(
      'stable-diffusion-xl-base-1.0',
      'stabilityai/stable-diffusion-xl-base-1.0',
    );
    const lightMissing = makeMissingModelResult('sdxl-lightning-4step', 'ByteDance/SDXL-Lightning');
    return {
      manifestLoaded: false,
      manifestPath,
      sdxlBase: baseMissing,
      sdxlLightning: lightMissing,
      fileStatus: 'MISSING',
      hashStatus: 'UNVERIFIED',
      provenanceStatus: 'UNVERIFIED',
      licenceStatus: 'UNVERIFIED',
      commercialCleared: false,
      commercialReviewStatus: 'REVIEW_REQUIRED',
      licenceIdentifier: null,
      usageRestrictions: [],
      allGatesCleared: false,
      failureReasons: [`Approved model manifest missing or invalid at ${manifestPath}.`],
    };
  }

  const baseEntry = manifest.models.find((m) => m.modelId === 'stable-diffusion-xl-base-1.0');
  const lightEntry = manifest.models.find((m) => m.modelId === 'sdxl-lightning-4step');

  const sdxlBase = baseEntry
    ? await verifySingleManifestModel(baseEntry, cacheDirs)
    : makeMissingModelResult('stable-diffusion-xl-base-1.0', 'stabilityai/stable-diffusion-xl-base-1.0');
  const sdxlLightning = lightEntry
    ? await verifySingleManifestModel(lightEntry, cacheDirs)
    : makeMissingModelResult('sdxl-lightning-4step', 'ByteDance/SDXL-Lightning');

  const fileStatus: FileExistenceStatus =
    sdxlBase.fileStatus === 'PRESENT' && sdxlLightning.fileStatus === 'PRESENT'
      ? 'PRESENT'
      : sdxlBase.fileStatus === 'MISSING' && sdxlLightning.fileStatus === 'MISSING'
      ? 'MISSING'
      : 'INCOMPLETE';

  const hashStatus: HashVerificationStatus =
    sdxlBase.hashStatus === 'MISMATCH' || sdxlLightning.hashStatus === 'MISMATCH'
      ? 'MISMATCH'
      : sdxlBase.hashStatus === 'VERIFIED' && sdxlLightning.hashStatus === 'VERIFIED'
      ? 'VERIFIED'
      : 'UNVERIFIED';

  let provenanceStatus: SourceProvenanceStatus;
  if (sdxlBase.provenanceStatus === 'HASH_MISMATCH' || sdxlLightning.provenanceStatus === 'HASH_MISMATCH') {
    provenanceStatus = 'HASH_MISMATCH';
  } else if (sdxlBase.provenanceStatus === 'MISSING_REVISION' || sdxlLightning.provenanceStatus === 'MISSING_REVISION') {
    provenanceStatus = 'MISSING_REVISION';
  } else if (sdxlBase.provenanceStatus === 'MISSING_METADATA' || sdxlLightning.provenanceStatus === 'MISSING_METADATA') {
    provenanceStatus = 'MISSING_METADATA';
  } else if (sdxlBase.provenanceStatus === 'VERIFIED' && sdxlLightning.provenanceStatus === 'VERIFIED') {
    provenanceStatus = 'VERIFIED';
  } else {
    provenanceStatus = 'UNVERIFIED';
  }

  const commercialReviewStatus: CommercialReviewStatus =
    sdxlBase.commercialReviewStatus === 'RESTRICTED' || sdxlLightning.commercialReviewStatus === 'RESTRICTED'
      ? 'RESTRICTED'
      : sdxlBase.commercialReviewStatus === 'CLEARED' && sdxlLightning.commercialReviewStatus === 'CLEARED'
      ? 'CLEARED'
      : 'REVIEW_REQUIRED';

  const licenceStatus: LicenceVerificationStatus =
    sdxlBase.licenceStatus === 'RESTRICTED' || sdxlLightning.licenceStatus === 'RESTRICTED'
      ? 'RESTRICTED'
      : sdxlBase.licenceStatus === 'VERIFIED' && sdxlLightning.licenceStatus === 'VERIFIED'
      ? 'VERIFIED'
      : 'UNVERIFIED';

  const commercialCleared = Boolean(sdxlBase.commercialCleared && sdxlLightning.commercialCleared);
  const failureReasons = Array.from(new Set([...sdxlBase.reasons, ...sdxlLightning.reasons]));
  const usageRestrictions = Array.from(
    new Set([...sdxlBase.usageRestrictions, ...sdxlLightning.usageRestrictions]),
  );

  const allGatesCleared =
    fileStatus === 'PRESENT' &&
    hashStatus === 'VERIFIED' &&
    provenanceStatus === 'VERIFIED' &&
    licenceStatus === 'VERIFIED' &&
    commercialCleared &&
    commercialReviewStatus === 'CLEARED';

  return {
    manifestLoaded: true,
    manifestPath,
    sdxlBase,
    sdxlLightning,
    fileStatus,
    hashStatus,
    provenanceStatus,
    licenceStatus,
    commercialCleared,
    commercialReviewStatus,
    licenceIdentifier: sdxlBase.licenceIdentifier || sdxlLightning.licenceIdentifier || 'CreativeML Open RAIL++-M',
    usageRestrictions,
    allGatesCleared,
    failureReasons,
  };
}

export interface IpAdapterBundleVerification {
  manifestLoaded: boolean;
  manifestPath: string | null;
  ipAdapter: SingleModelVerification;
  fileStatus: FileExistenceStatus;
  hashStatus: HashVerificationStatus;
  provenanceStatus: SourceProvenanceStatus;
  licenceStatus: LicenceVerificationStatus;
  commercialCleared: boolean;
  commercialReviewStatus: CommercialReviewStatus;
  adapterSha256: string | null;
  imageEncoderSha256: string | null;
  allProvenanceCleared: boolean;
  failureReasons: string[];
}

export async function verifyIpAdapterBundle(options?: {
  manifestPath?: string;
  cacheDirs?: string[];
}): Promise<IpAdapterBundleVerification> {
  const manifestPath = options?.manifestPath ?? getDefaultManifestPath();
  const home = os.homedir();
  const cacheDirs = options?.cacheDirs ?? [
    process.env.AURAVO_MODEL_CACHE || path.join(home, '.local', 'share', 'auravo', 'models', 'phase2b', 'cache'),
    path.join(home, '.cache', 'huggingface', 'hub'),
  ];
  const manifest = loadApprovedModelsManifest(manifestPath);

  if (!manifest) {
    const missing = makeMissingModelResult('ip-adapter-plus-face-sdxl-vit-h', 'h94/IP-Adapter');
    return {
      manifestLoaded: false,
      manifestPath,
      ipAdapter: missing,
      fileStatus: 'MISSING',
      hashStatus: 'UNVERIFIED',
      provenanceStatus: 'UNVERIFIED',
      licenceStatus: 'UNVERIFIED',
      commercialCleared: false,
      commercialReviewStatus: 'REVIEW_REQUIRED',
      adapterSha256: null,
      imageEncoderSha256: null,
      allProvenanceCleared: false,
      failureReasons: [`Approved model manifest missing or invalid at ${manifestPath}.`],
    };
  }

  const entry = manifest.models.find((m) => m.modelId === 'ip-adapter-plus-face-sdxl-vit-h');
  if (!entry) {
    const missing = makeMissingModelResult('ip-adapter-plus-face-sdxl-vit-h', 'h94/IP-Adapter');
    return {
      manifestLoaded: true,
      manifestPath,
      ipAdapter: missing,
      fileStatus: 'MISSING',
      hashStatus: 'UNVERIFIED',
      provenanceStatus: 'UNVERIFIED',
      licenceStatus: 'UNVERIFIED',
      commercialCleared: false,
      commercialReviewStatus: 'REVIEW_REQUIRED',
      adapterSha256: null,
      imageEncoderSha256: null,
      allProvenanceCleared: false,
      failureReasons: ['ip-adapter-plus-face-sdxl-vit-h entry missing from approved_models.json.'],
    };
  }

  const adapterFile = entry.files.find((f) => f.path === 'sdxl_models/ip-adapter-plus-face_sdxl_vit-h.safetensors');
  const encoderFile = entry.files.find((f) => f.path === 'models/image_encoder/model.safetensors');
  const verification = await verifySingleManifestModel(entry, cacheDirs);
  const reasons = [...verification.reasons];

  if (!adapterFile || !encoderFile) {
    reasons.push('h94/IP-Adapter manifest entry must include both ip-adapter-plus-face_sdxl_vit-h.safetensors and models/image_encoder/model.safetensors.');
  }

  const allProvenanceCleared =
    verification.fileStatus === 'PRESENT' &&
    verification.hashStatus === 'VERIFIED' &&
    verification.provenanceStatus === 'VERIFIED' &&
    Boolean(adapterFile) &&
    Boolean(encoderFile);

  return {
    manifestLoaded: true,
    manifestPath,
    ipAdapter: verification,
    fileStatus: verification.fileStatus,
    hashStatus: verification.hashStatus,
    provenanceStatus: verification.provenanceStatus,
    licenceStatus: verification.licenceStatus,
    commercialCleared: verification.commercialCleared,
    commercialReviewStatus: verification.commercialReviewStatus,
    adapterSha256: adapterFile?.sha256 ?? null,
    imageEncoderSha256: encoderFile?.sha256 ?? null,
    allProvenanceCleared,
    failureReasons: reasons,
  };
}

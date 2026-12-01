import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolvePythonRuntime, type PythonRuntimeResolution } from './python_runtime.js';
import {
  verifySdxlBundle,
  type CommercialReviewStatus,
  type FileExistenceStatus,
  type HashVerificationStatus,
  type LicenceVerificationStatus,
  type SdxlBundleVerification,
  type SingleModelVerification,
  type SourceProvenanceStatus,
} from './model_manifest.js';
import { getRequiredMemoryHeadroomBytes, WORKLOAD_PROFILES } from './resource_admission.js';

const execFileAsync = promisify(execFile);

export type CapabilityStatus =
  | 'AVAILABLE'
  | 'AVAILABLE_WITH_LIMITATIONS'
  | 'FALLBACK_AVAILABLE'
  | 'UNAVAILABLE_HARDWARE'
  | 'UNAVAILABLE_DEPENDENCY'
  | 'UNAVAILABLE_MODEL'
  | 'UNAVAILABLE_PROVENANCE'
  | 'UNAVAILABLE_LICENCE'
  | 'UNAVAILABLE_RESOURCE'
  | 'UNAVAILABLE_RESOURCE_HEADROOM'
  | 'NOT_IMPLEMENTED';

export interface FeatureCapabilityGates {
  fileStatus?: FileExistenceStatus | 'NOT_APPLICABLE';
  hashStatus?: HashVerificationStatus | 'NOT_APPLICABLE';
  provenanceStatus?: SourceProvenanceStatus | 'NOT_APPLICABLE';
  licenceStatus?: LicenceVerificationStatus | 'NOT_APPLICABLE';
  commercialCleared?: boolean | null;
  commercialReviewStatus?: CommercialReviewStatus | 'NOT_APPLICABLE';
  hardwareCompatible?: boolean;
  resourceReady?: boolean;
  requiredHeadroomBytes?: number | null;
  availableHeadroomBytes?: number | null;
  fallbackProviderId?: string | null;
}

export interface FeatureCapability {
  status: CapabilityStatus;
  providerId?: string;
  reason?: string;
  limitations?: string[];
  requiredTier?: string;
  checkedAt: string;
  gates?: FeatureCapabilityGates;
}

export interface ProviderAvailability {
  providerId: string;
  status: CapabilityStatus;
  reason?: string;
  limitations?: string[];
}

export interface RuntimeProvider {
  getAvailability(): Promise<ProviderAvailability>;
}

export interface AuravoCapabilities {
  schemaVersion: string;
  detectedAt: string;
  cached: boolean;
  host: {
    os: string;
    arch: string;
    cpuCores: number;
    totalRamBytes: number;
    availableRamBytes: number | null;
    swapUsedBytes: number | null;
    freeDiskBytes: number | null;
    modelCacheFreeDiskBytes: number | null;
    ffmpegAvailable: boolean;
    ffmpegVersion: string | null;
    pythonAvailable: boolean;
    pythonVersion: string | null;
    pythonSource: string;
    gpuBackends: string[];
    mpsAvailable: boolean;
    cudaAvailable: boolean;
  };
  features: {
    characterLibrary: FeatureCapability;
    vectorCharacterGeneration: FeatureCapability;
    localSdxlPortraitGeneration: FeatureCapability;
    motionGeneration: FeatureCapability;
    kineticPortraiture: FeatureCapability;
    facialAnimation: FeatureCapability;
    neuralPortraitAnimation: FeatureCapability;
    videoComposition: FeatureCapability;
    videoExport: FeatureCapability;
  };
  models?: {
    sdxlBase: SingleModelVerification;
    sdxlLightning: SingleModelVerification;
  };
}

export type SdxlModelStatus = 'VERIFIED' | 'NOT_FOUND' | 'INCOMPLETE';
export type SdxlLicenceStatus = 'VERIFIED' | 'UNVERIFIED' | 'RESTRICTED';

export interface HardwareProbeSnapshot {
  os: string;
  arch: string;
  cpuCores: number;
  totalRamBytes: number;
  availableRamBytes: number | null;
  swapUsedBytes: number | null;
  freeDiskBytes: number | null;
  modelCacheFreeDiskBytes: number | null;
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  motionPython: PythonRuntimeResolution;
  sdxlPython: PythonRuntimeResolution;
  sdxlWeightsPresent: boolean;
  sdxlLicencePresent: boolean;
  sdxlModelStatus?: SdxlModelStatus;
  sdxlLicenceStatus?: SdxlLicenceStatus;
  sdxlManifest?: SdxlBundleVerification | null;
  appleVisionAvailable: boolean;
  neuralWeightsPresent: boolean;
  neuralLicenceCleared: boolean;
  neuralImplemented: boolean;
  activeHeavyReservations?: number;
}

const GB = 1024 * 1024 * 1024;
const DEFAULT_CACHE_TTL_MS = 30_000;

function safeStatFsFreeBytes(targetPath: string): number | null {
  try {
    const resolved = path.resolve(targetPath);
    const checkPath = fs.existsSync(resolved) ? resolved : path.dirname(resolved);
    if (!fs.existsSync(checkPath)) return null;
    const stats = fs.statfsSync(checkPath);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

async function probeFfmpeg(timeoutMs = 2000): Promise<{ available: boolean; version: string | null }> {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: timeoutMs });
    const firstLine = stdout.split('\n')[0]?.trim() || null;
    return { available: true, version: firstLine };
  } catch {
    return { available: false, version: null };
  }
}

async function probeMemoryAndSwap(timeoutMs = 1500): Promise<{ availableRamBytes: number | null; swapUsedBytes: number | null }> {
  let availableRamBytes: number | null = os.freemem();
  let swapUsedBytes: number | null = null;

  if (process.platform === 'darwin') {
    try {
      const { stdout: vmOut } = await execFileAsync('vm_stat', [], { timeout: timeoutMs });
      const pageSizeMatch = /page size of (\d+) bytes/i.exec(vmOut);
      const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 16384;
      const getPages = (label: string) => {
        const m = new RegExp(`Pages ${label}:\\s+(\\d+)\\.`, 'i').exec(vmOut);
        return m ? Number(m[1]) : 0;
      };
      // Match resource_admission.ts conservative headroom: free + speculative + 75% of inactive.
      const freePages = getPages('free') + getPages('speculative') + Math.floor(getPages('inactive') * 0.75);
      if (freePages > 0) {
        availableRamBytes = freePages * pageSize;
      }
    } catch {
      // keep os.freemem()
    }

    try {
      const { stdout: swapOut } = await execFileAsync('sysctl', ['vm.swapusage'], { timeout: timeoutMs });
      const usedMatch = /used\s*=\s*([\d.]+)M/i.exec(swapOut);
      if (usedMatch) {
        swapUsedBytes = Math.round(Number(usedMatch[1]) * 1024 * 1024);
      }
    } catch {
      swapUsedBytes = null;
    }
  }

  return { availableRamBytes, swapUsedBytes };
}

function findSnapshotDir(repoDir: string): string | null {
  try {
    const snapshots = path.join(repoDir, 'snapshots');
    if (!fs.existsSync(snapshots)) return null;
    const entries = fs.readdirSync(snapshots).filter((e) => !e.startsWith('.'));
    for (const entry of entries) {
      const candidate = path.join(snapshots, entry);
      if (fs.statSync(candidate).isDirectory()) return candidate;
    }
  } catch {
    // ignore
  }
  return null;
}

export function inspectSdxlCacheDirectory(cacheDirs?: string[]): {
  weightsPresent: boolean;
  licencePresent: boolean;
  modelStatus: SdxlModelStatus;
  licenceStatus: SdxlLicenceStatus;
} {
  const home = os.homedir();
  const dirs = cacheDirs ?? [
    process.env.AURAVO_MODEL_CACHE || path.join(home, '.local', 'share', 'auravo', 'models', 'phase2b', 'cache'),
    path.join(home, '.cache', 'huggingface', 'hub'),
  ];

  let sawAnyRepo = false;
  let baseComplete = false;
  let lightningComplete = false;
  let licenceMetadataFound = false;

  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;

    const baseRepoDir = path.join(dir, 'models--stabilityai--stable-diffusion-xl-base-1.0');
    const lightningRepoDir = path.join(dir, 'models--ByteDance--SDXL-Lightning');

    if (fs.existsSync(baseRepoDir)) {
      sawAnyRepo = true;
      const snap = findSnapshotDir(baseRepoDir);
      if (
        snap &&
        fs.existsSync(path.join(snap, 'model_index.json')) &&
        fs.existsSync(path.join(snap, 'unet')) &&
        fs.existsSync(path.join(snap, 'vae'))
      ) {
        baseComplete = true;
        if (
          fs.existsSync(path.join(snap, 'LICENSE')) ||
          fs.existsSync(path.join(snap, 'LICENSE.md')) ||
          fs.existsSync(path.join(snap, 'README.md'))
        ) {
          licenceMetadataFound = true;
        }
      }
    }

    if (fs.existsSync(lightningRepoDir)) {
      sawAnyRepo = true;
      const snap = findSnapshotDir(lightningRepoDir);
      if (snap && fs.existsSync(path.join(snap, 'sdxl_lightning_4step_unet.safetensors'))) {
        lightningComplete = true;
        if (
          fs.existsSync(path.join(snap, 'LICENSE')) ||
          fs.existsSync(path.join(snap, 'LICENSE.md')) ||
          fs.existsSync(path.join(snap, 'README.md'))
        ) {
          licenceMetadataFound = true;
        }
      }
    }
  }

  if (baseComplete && lightningComplete) {
    return {
      weightsPresent: true,
      licencePresent: licenceMetadataFound,
      modelStatus: 'VERIFIED',
      licenceStatus: licenceMetadataFound ? 'RESTRICTED' : 'UNVERIFIED',
    };
  }

  return {
    weightsPresent: false,
    licencePresent: licenceMetadataFound,
    modelStatus: sawAnyRepo ? 'INCOMPLETE' : 'NOT_FOUND',
    licenceStatus: licenceMetadataFound ? 'RESTRICTED' : 'UNVERIFIED',
  };
}

export async function collectHostProbeSnapshot(timeoutMs = 5000): Promise<HardwareProbeSnapshot> {
  const storageDir = path.resolve('./data/storage');
  const modelCacheDir = process.env.AURAVO_MODEL_CACHE || path.join(os.homedir(), '.local', 'share', 'auravo');
  const landmarkBin = path.resolve('./server/bin/detect_face_landmarks');

  const [memSwap, ffmpeg, motionPython, sdxlPython, sdxlManifest] = await Promise.all([
    probeMemoryAndSwap(Math.min(timeoutMs, 1500)),
    probeFfmpeg(Math.min(timeoutMs, 2000)),
    resolvePythonRuntime({ requiredModules: ['torch', 'PIL', 'numpy'], probeGpu: true, timeoutMs }),
    resolvePythonRuntime({ requiredModules: ['torch', 'diffusers', 'PIL'], probeGpu: true, timeoutMs }),
    verifySdxlBundle(),
  ]);

  const sdxlCheck = inspectSdxlCacheDirectory();
  const manifestComplete =
    sdxlManifest.manifestLoaded &&
    sdxlManifest.fileStatus === 'PRESENT' &&
    sdxlManifest.hashStatus === 'VERIFIED' &&
    sdxlManifest.provenanceStatus === 'VERIFIED';

  const derivedModelStatus: SdxlModelStatus = sdxlManifest.manifestLoaded
    ? manifestComplete
      ? 'VERIFIED'
      : sdxlManifest.fileStatus === 'MISSING'
      ? 'NOT_FOUND'
      : 'INCOMPLETE'
    : sdxlCheck.modelStatus;

  const derivedLicenceStatus: SdxlLicenceStatus = sdxlManifest.manifestLoaded
    ? sdxlManifest.licenceStatus
    : sdxlCheck.licenceStatus;

  return {
    os: process.platform,
    arch: process.arch,
    cpuCores: os.cpus().length,
    totalRamBytes: os.totalmem(),
    availableRamBytes: memSwap.availableRamBytes,
    swapUsedBytes: memSwap.swapUsedBytes,
    freeDiskBytes: safeStatFsFreeBytes(storageDir),
    modelCacheFreeDiskBytes: safeStatFsFreeBytes(modelCacheDir),
    ffmpegAvailable: ffmpeg.available,
    ffmpegVersion: ffmpeg.version,
    motionPython,
    sdxlPython,
    sdxlWeightsPresent: sdxlManifest.manifestLoaded
      ? sdxlManifest.fileStatus === 'PRESENT'
      : sdxlCheck.weightsPresent,
    sdxlLicencePresent: sdxlManifest.manifestLoaded
      ? sdxlManifest.licenceStatus !== 'UNVERIFIED'
      : sdxlCheck.licencePresent,
    sdxlModelStatus: derivedModelStatus,
    sdxlLicenceStatus: derivedLicenceStatus,
    sdxlManifest,
    appleVisionAvailable: process.platform === 'darwin' && fs.existsSync(landmarkBin),
    neuralWeightsPresent: false,
    neuralLicenceCleared: false,
    neuralImplemented: false,
  };
}

export function evaluateCapabilitiesFromSnapshot(
  snap: HardwareProbeSnapshot,
  checkedAt = new Date().toISOString(),
  cached = false,
): AuravoCapabilities {
  const mpsAvailable = Boolean(snap.motionPython.mpsAvailable || snap.sdxlPython.mpsAvailable);
  const cudaAvailable = Boolean(snap.motionPython.cudaAvailable || snap.sdxlPython.cudaAvailable);
  const gpuBackends: string[] = [];
  if (mpsAvailable) gpuBackends.push('mps');
  if (cudaAvailable) gpuBackends.push('cuda');
  if (gpuBackends.length === 0) gpuBackends.push('cpu');

  const lowDisk = snap.freeDiskBytes !== null && snap.freeDiskBytes < 1 * GB;
  const lowMem = snap.availableRamBytes !== null && snap.availableRamBytes < 512 * 1024 * 1024;
  const heavyBusy = (snap.activeHeavyReservations ?? 0) > 0;

  // 1. Character Library & Vector Generation
  const characterLibrary: FeatureCapability = {
    status: 'AVAILABLE',
    providerId: 'sqlite_character_library',
    requiredTier: 'TIER_1_STANDARD',
    checkedAt,
  };

  const vectorCharacterGeneration: FeatureCapability = {
    status: 'AVAILABLE',
    providerId: 'AURAVO_LOCAL_VECTOR_V1',
    limitations: ['Generates stylized 2D vector portraits via @resvg/resvg-js'],
    requiredTier: 'TIER_1_STANDARD',
    checkedAt,
  };

  // 2. FFmpeg Kinetic Portraiture, Video Composition & Export
  const makeFfmpegCapability = (providerId: string): FeatureCapability => {
    if (!snap.ffmpegAvailable) {
      return {
        status: 'UNAVAILABLE_DEPENDENCY',
        providerId,
        reason: 'FFmpeg executable is not available on this machine.',
        requiredTier: 'TIER_1_STANDARD',
        checkedAt,
      };
    }
    if (lowDisk) {
      return {
        status: 'UNAVAILABLE_RESOURCE',
        providerId,
        reason: 'Insufficient free disk space (< 1 GB) for safe video rendering.',
        requiredTier: 'TIER_1_STANDARD',
        checkedAt,
      };
    }
    if (lowMem) {
      return {
        status: 'AVAILABLE_WITH_LIMITATIONS',
        providerId,
        reason: 'System available memory is tight; high-resolution exports may be constrained.',
        limitations: ['Tight available memory (< 512 MB)'],
        requiredTier: 'TIER_1_STANDARD',
        checkedAt,
      };
    }
    return {
      status: 'AVAILABLE',
      providerId,
      requiredTier: 'TIER_1_STANDARD',
      checkedAt,
    };
  };

  // 3. Motion Generation (2D Kinematic PyTorch)
  let motionGeneration: FeatureCapability;
  if (!snap.motionPython.available) {
    motionGeneration = {
      status: 'UNAVAILABLE_DEPENDENCY',
      providerId: 'motion_gen_2d_kinematic',
      reason: snap.motionPython.diagnosticReason,
      requiredTier: 'TIER_1_STANDARD',
      checkedAt,
    };
  } else if (heavyBusy || lowMem) {
    motionGeneration = {
      status: 'UNAVAILABLE_RESOURCE',
      providerId: 'motion_gen_2d_kinematic',
      reason: heavyBusy
        ? 'Another heavy generation job is active.'
        : 'Insufficient available memory for PyTorch motion generation.',
      requiredTier: 'TIER_1_STANDARD',
      checkedAt,
    };
  } else {
    motionGeneration = {
      status: 'AVAILABLE_WITH_LIMITATIONS',
      providerId: 'motion_gen_2d_kinematic',
      reason: '2D kinematic PyTorch grid_sample deformation is available.',
      limitations: ['2D articulated grid_sample motion only; not full-body 3D neural animation'],
      requiredTier: 'TIER_1_STANDARD',
      checkedAt,
    };
  }

  // 4. Local SDXL Portrait Generation (strictly separates hardware, python, files, hashes/provenance, licence/review, and headroom)
  const sdxlRequiredHeadroomBytes = getRequiredMemoryHeadroomBytes(WORKLOAD_PROFILES.SDXL);
  const sdxlHardwareCompatible = snap.totalRamBytes >= 12 * GB || cudaAvailable;
  const sdxlCacheLowDisk =
    snap.modelCacheFreeDiskBytes !== null &&
    snap.modelCacheFreeDiskBytes < WORKLOAD_PROFILES.SDXL.estimatedDiskMB * 2 * 1024 * 1024;
  const sdxlMemHeadroomLow =
    snap.availableRamBytes !== null && snap.availableRamBytes < sdxlRequiredHeadroomBytes;
  const sdxlResourceReady = !heavyBusy && !lowDisk && !sdxlCacheLowDisk && !sdxlMemHeadroomLow;

  const manifest = snap.sdxlManifest ?? null;
  let localSdxlPortraitGeneration: FeatureCapability;

  if (manifest && manifest.manifestLoaded) {
    const baseGates: FeatureCapabilityGates = {
      fileStatus: manifest.fileStatus,
      hashStatus: manifest.hashStatus,
      provenanceStatus: manifest.provenanceStatus,
      licenceStatus: manifest.licenceStatus,
      commercialCleared: manifest.commercialCleared,
      commercialReviewStatus: manifest.commercialReviewStatus,
      hardwareCompatible: sdxlHardwareCompatible,
      resourceReady: sdxlResourceReady,
      requiredHeadroomBytes: sdxlRequiredHeadroomBytes,
      availableHeadroomBytes: snap.availableRamBytes,
      fallbackProviderId: 'AURAVO_LOCAL_VECTOR_V1',
    };

    if (!sdxlHardwareCompatible) {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_HARDWARE',
        providerId: 'sdxl_lightning_local',
        reason: 'Local SDXL portrait generation requires >= 12 GB unified RAM or CUDA GPU.',
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    } else if (!snap.sdxlPython.available) {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_DEPENDENCY',
        providerId: 'sdxl_lightning_local',
        reason: snap.sdxlPython.diagnosticReason,
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    } else if (manifest.fileStatus !== 'PRESENT') {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_MODEL',
        providerId: 'sdxl_lightning_local',
        reason:
          manifest.failureReasons[0] ||
          (manifest.fileStatus === 'INCOMPLETE'
            ? 'Local SDXL model cache is incomplete.'
            : 'Local SDXL model weights are not cached on this machine.'),
        limitations: manifest.usageRestrictions,
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    } else if (manifest.hashStatus !== 'VERIFIED' || manifest.provenanceStatus !== 'VERIFIED') {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_PROVENANCE',
        providerId: 'sdxl_lightning_local',
        reason:
          manifest.failureReasons[0] ||
          `SDXL provenance unverified (${manifest.provenanceStatus}); hashes: ${manifest.hashStatus}.`,
        limitations: manifest.usageRestrictions,
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    } else if (
      manifest.licenceStatus !== 'VERIFIED' ||
      !manifest.commercialCleared ||
      manifest.commercialReviewStatus !== 'CLEARED'
    ) {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_LICENCE',
        providerId: 'sdxl_lightning_local',
        reason:
          manifest.failureReasons[0] ||
          `SDXL licence (${manifest.licenceIdentifier || 'unknown'}) requires commercial review (${manifest.commercialReviewStatus}).`,
        limitations: manifest.usageRestrictions,
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    } else if (heavyBusy || lowDisk || sdxlCacheLowDisk) {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_RESOURCE',
        providerId: 'sdxl_lightning_local',
        reason: heavyBusy
          ? 'Another heavy generation reservation is currently active.'
          : 'Insufficient free disk space for safe SDXL execution.',
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    } else if (sdxlMemHeadroomLow) {
      const needMB = Math.round(sdxlRequiredHeadroomBytes / (1024 * 1024));
      const availMB = Math.round((snap.availableRamBytes ?? 0) / (1024 * 1024));
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_RESOURCE_HEADROOM',
        providerId: 'sdxl_lightning_local',
        reason: `Hardware meets >= 12 GB floor, but current conservative memory headroom (~${availMB} MB) is below required SDXL admission floor (~${needMB} MB).`,
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    } else {
      localSdxlPortraitGeneration = {
        status: manifest.usageRestrictions.length > 0 ? 'AVAILABLE_WITH_LIMITATIONS' : 'AVAILABLE',
        providerId: 'sdxl_lightning_local',
        limitations:
          manifest.usageRestrictions.length > 0
            ? manifest.usageRestrictions
            : ['All SDXL provenance, licence, hardware, and memory headroom gates verified.'],
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: baseGates,
      };
    }
  } else {
    const sdxlModelStatus: SdxlModelStatus =
      snap.sdxlModelStatus ?? (snap.sdxlWeightsPresent ? 'VERIFIED' : 'NOT_FOUND');
    const sdxlLicenceStatus: SdxlLicenceStatus =
      snap.sdxlLicenceStatus ?? (snap.sdxlLicencePresent ? 'RESTRICTED' : 'UNVERIFIED');
    const fallbackGates: FeatureCapabilityGates = {
      fileStatus:
        sdxlModelStatus === 'VERIFIED'
          ? 'PRESENT'
          : sdxlModelStatus === 'INCOMPLETE'
          ? 'INCOMPLETE'
          : 'MISSING',
      hashStatus: 'UNVERIFIED',
      provenanceStatus: sdxlModelStatus === 'VERIFIED' ? 'UNVERIFIED' : 'UNVERIFIED',
      licenceStatus: sdxlLicenceStatus,
      commercialCleared: null,
      commercialReviewStatus: sdxlLicenceStatus === 'UNVERIFIED' ? 'REVIEW_REQUIRED' : 'RESTRICTED',
      hardwareCompatible: sdxlHardwareCompatible,
      resourceReady: sdxlResourceReady,
      requiredHeadroomBytes: sdxlRequiredHeadroomBytes,
      availableHeadroomBytes: snap.availableRamBytes,
      fallbackProviderId: 'AURAVO_LOCAL_VECTOR_V1',
    };

    if (!sdxlHardwareCompatible) {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_HARDWARE',
        providerId: 'sdxl_lightning_local',
        reason: 'Local SDXL portrait generation requires >= 12 GB unified RAM or CUDA GPU.',
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: fallbackGates,
      };
    } else if (!snap.sdxlPython.available) {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_DEPENDENCY',
        providerId: 'sdxl_lightning_local',
        reason: snap.sdxlPython.diagnosticReason,
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: fallbackGates,
      };
    } else if (sdxlModelStatus !== 'VERIFIED') {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_MODEL',
        providerId: 'sdxl_lightning_local',
        reason:
          sdxlModelStatus === 'INCOMPLETE'
            ? 'Local SDXL model cache is incomplete (missing base/lightning checkpoints).'
            : 'Local SDXL model weights are not cached on this machine.',
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: fallbackGates,
      };
    } else if (sdxlLicenceStatus === 'UNVERIFIED') {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_LICENCE',
        providerId: 'sdxl_lightning_local',
        reason: 'SDXL model licence metadata is missing or unverified.',
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: fallbackGates,
      };
    } else if (heavyBusy || lowDisk || sdxlCacheLowDisk || lowMem) {
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_RESOURCE',
        providerId: 'sdxl_lightning_local',
        reason: 'Insufficient memory or disk headroom to launch SDXL inference safely.',
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: fallbackGates,
      };
    } else if (sdxlMemHeadroomLow) {
      const needMB = Math.round(sdxlRequiredHeadroomBytes / (1024 * 1024));
      const availMB = Math.round((snap.availableRamBytes ?? 0) / (1024 * 1024));
      localSdxlPortraitGeneration = {
        status: 'UNAVAILABLE_RESOURCE_HEADROOM',
        providerId: 'sdxl_lightning_local',
        reason: `Hardware meets >= 12 GB floor, but current conservative memory headroom (~${availMB} MB) is below required SDXL admission floor (~${needMB} MB).`,
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: fallbackGates,
      };
    } else {
      localSdxlPortraitGeneration = {
        status: 'AVAILABLE_WITH_LIMITATIONS',
        providerId: 'sdxl_lightning_local',
        limitations: ['Model weights governed by CreativeML Open RAIL++-M (restricted licence)'],
        requiredTier: 'TIER_2_ENHANCED',
        checkedAt,
        gates: fallbackGates,
      };
    }
  }

  // 5. Experimental 2D Facial Animation (Living Character)
  let facialAnimation: FeatureCapability;
  if (!snap.appleVisionAvailable) {
    facialAnimation = {
      status: 'UNAVAILABLE_HARDWARE',
      providerId: 'living_character_2d_experimental',
      reason: 'Experimental 2D facial landmark pipeline requires macOS Apple Vision.',
      requiredTier: 'TIER_1_STANDARD',
      checkedAt,
    };
  } else if (!snap.motionPython.available) {
    facialAnimation = {
      status: 'UNAVAILABLE_DEPENDENCY',
      providerId: 'living_character_2d_experimental',
      reason: snap.motionPython.diagnosticReason,
      requiredTier: 'TIER_1_STANDARD',
      checkedAt,
    };
  } else {
    facialAnimation = {
      status: 'AVAILABLE_WITH_LIMITATIONS',
      providerId: 'living_character_2d_experimental',
      reason: 'Experimental 2D grid_sample facial animation only; natural blinking failed visual acceptance.',
      limitations: ['Experimental only', 'Natural blink visual gate not passed'],
      requiredTier: 'TIER_1_STANDARD',
      checkedAt,
    };
  }

  // 6. Neural Portrait Animation (Future Optional Tier 2+)
  let neuralPortraitAnimation: FeatureCapability;
  if (snap.totalRamBytes < 16 * GB && !cudaAvailable) {
    neuralPortraitAnimation = {
      status: 'UNAVAILABLE_HARDWARE',
      providerId: 'neural_portrait_unconfigured',
      reason: 'Neural portrait animation requires >= 16 GB unified memory or >= 8 GB CUDA VRAM.',
      requiredTier: 'TIER_2_ENHANCED',
      checkedAt,
    };
  } else if (!snap.neuralImplemented) {
    neuralPortraitAnimation = {
      status: 'NOT_IMPLEMENTED',
      providerId: 'neural_portrait_unconfigured',
      reason: 'No commercially cleared neural portrait animation provider is implemented yet.',
      requiredTier: 'TIER_2_ENHANCED',
      checkedAt,
    };
  } else if (!snap.neuralWeightsPresent) {
    neuralPortraitAnimation = {
      status: 'UNAVAILABLE_MODEL',
      providerId: 'neural_portrait_unconfigured',
      reason: 'Required neural portrait animation weights are not installed.',
      requiredTier: 'TIER_2_ENHANCED',
      checkedAt,
    };
  } else if (!snap.neuralLicenceCleared) {
    neuralPortraitAnimation = {
      status: 'UNAVAILABLE_LICENCE',
      providerId: 'neural_portrait_unconfigured',
      reason: 'Required model weights or detectors lack commercial licence clearance.',
      requiredTier: 'TIER_2_ENHANCED',
      checkedAt,
    };
  } else {
    neuralPortraitAnimation = {
      status: 'AVAILABLE',
      providerId: 'neural_portrait_unconfigured',
      requiredTier: 'TIER_2_ENHANCED',
      checkedAt,
    };
  }

  const primaryPython = snap.motionPython.available ? snap.motionPython : snap.sdxlPython;

  return {
    schemaVersion: '1.0',
    detectedAt: checkedAt,
    cached,
    host: {
      os: snap.os,
      arch: snap.arch,
      cpuCores: snap.cpuCores,
      totalRamBytes: snap.totalRamBytes,
      availableRamBytes: snap.availableRamBytes,
      swapUsedBytes: snap.swapUsedBytes,
      freeDiskBytes: snap.freeDiskBytes,
      modelCacheFreeDiskBytes: snap.modelCacheFreeDiskBytes,
      ffmpegAvailable: snap.ffmpegAvailable,
      ffmpegVersion: snap.ffmpegVersion,
      pythonAvailable: primaryPython.available,
      pythonVersion: primaryPython.version,
      pythonSource: primaryPython.source,
      gpuBackends,
      mpsAvailable,
      cudaAvailable,
    },
    features: {
      characterLibrary,
      vectorCharacterGeneration,
      localSdxlPortraitGeneration,
      motionGeneration,
      kineticPortraiture: makeFfmpegCapability('kinetic_portraiture_ffmpeg'),
      facialAnimation,
      neuralPortraitAnimation,
      videoComposition: makeFfmpegCapability('video_studio_ffmpeg'),
      videoExport: makeFfmpegCapability('video_studio_ffmpeg_export'),
    },
    ...(manifest?.manifestLoaded
      ? {
          models: {
            sdxlBase: manifest.sdxlBase,
            sdxlLightning: manifest.sdxlLightning,
          },
        }
      : {}),
  };
}

export class CapabilityService {
  private cache: { value: AuravoCapabilities; expiresAt: number } | null = null;
  private readonly ttlMs: number;
  private readonly probeFn: () => Promise<HardwareProbeSnapshot>;

  constructor(options?: { ttlMs?: number; probeFn?: () => Promise<HardwareProbeSnapshot> }) {
    this.ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
    this.probeFn = options?.probeFn ?? (() => collectHostProbeSnapshot(5000));
  }

  public async getCapabilities(forceRefresh = false): Promise<AuravoCapabilities> {
    const now = Date.now();
    if (!forceRefresh && this.cache && now < this.cache.expiresAt) {
      return { ...this.cache.value, cached: true };
    }
    const snapshot = await this.probeFn();
    const evaluated = evaluateCapabilitiesFromSnapshot(snapshot, new Date(now).toISOString(), false);
    this.cache = { value: evaluated, expiresAt: now + this.ttlMs };
    return evaluated;
  }

  public clearCache(): void {
    this.cache = null;
  }
}

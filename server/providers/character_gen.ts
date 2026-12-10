import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DB } from '../db.js';
import { Resvg } from '@resvg/resvg-js';
import { resolvePythonRuntime } from '../runtime/python_runtime.js';
import {
  withResourceAdmission,
  WORKLOAD_PROFILES,
  ResourceAdmissionError,
  type AdmissionHostMetrics,
} from '../runtime/resource_admission.js';
import {
  verifySdxlBundle,
  verifyIpAdapterBundle,
  type SdxlBundleVerification,
  type IpAdapterBundleVerification,
} from '../runtime/model_manifest.js';

const execFileAsync = promisify(execFile);

export interface CharacterEntity {
  id: number;
  ownerId: number;
  brandId: number;
  name: string;
  description: string;
  age: number;
  personality: string;
  appearance: string;
  clothingStyle: string;
  visualPrompt: string;
  negativePrompt: string;
  voiceStyle: string;
  referenceImage: string;
  generationModel: string;
  generationParameters: Record<string, any>;
  identityTokens: string[];
  metadata: Record<string, any>;
  createdAt: string;
  updatedAt?: string;
}

export const EVALUATION_ONLY_NOTICE =
  'EVALUATION ONLY — CreativeML Open RAIL++-M — NOT APPROVED FOR COMMERCIAL DISTRIBUTION.';

export interface EvaluationContext {
  evaluationOnly: boolean;
  confirmedByAdmin: boolean;
  evaluationPurpose: string;
  actorUserId: number;
  actorEmail: string;
  actorRole: 'ROOT_ADMIN' | 'SYSTEM_ADMIN';
}

export interface EvaluationProvenanceRecord {
  evaluationOnly: true;
  commercialCleared: false;
  commercialReviewStatus: 'REVIEW_REQUIRED';
  evaluationNotice: string;
  modelRepository: string;
  modelRevisions: {
    sdxlBase: string | null;
    sdxlLightning: string | null;
  };
  modelLicenceIdentifier: string;
  generatedAt: string;
  prompt: string;
  negativePrompt: string;
  seed: number;
  steps: number;
  width: number;
  height: number;
  outputSha256: string;
  responsibleAdmin: {
    userId: number;
    email: string;
    role: 'ROOT_ADMIN' | 'SYSTEM_ADMIN';
  };
  evaluationPurpose: string;
  conditioningMethod?: 'TEXT_TO_IMAGE' | 'IP_ADAPTER_PLUS_FACE_SDXL_VIT_H';
  referenceCharacterId?: number;
  referenceImageSha256?: string;
  adapterRepository?: string;
  adapterRevision?: string | null;
  adapterSha256?: string | null;
  imageEncoderRevision?: string | null;
  imageEncoderSha256?: string | null;
  ipAdapterScale?: number;
}

export interface CharacterGenerateOptions {
  ownerId: number;
  brandId: number;
  name: string;
  role?: string;
  region?: string;
  age?: number;
  appearance: string;
  clothingStyle: string;
  personality?: string;
  voiceStyle?: string;
  customPrompt?: string;
  negativePrompt?: string;
  seed?: number;
  referenceImage?: string;
  referenceCharacterId?: number;
  identityReferenceImagePath?: string;
  ipAdapterScale?: number;
  aiWorkerUrl?: string;
  apiKey?: string;
  testMock?: boolean;
  evaluationContext?: EvaluationContext;
}

export interface PortraitPreviewOptions {
  name: string;
  role?: string;
  region?: string;
  appearance: string;
  clothingStyle: string;
  visualPrompt?: string;
  negativePrompt?: string;
  seed?: number;
  testMock?: boolean;
  referenceCharacterId?: number;
  referenceImagePath?: string;
  ipAdapterScale?: number;
  evaluationContext?: EvaluationContext;
}

export interface PortraitPreviewResult {
  previewImageUrl: string;
  filePath: string;
  prompt: string;
  negativePrompt: string;
  seed: number;
  identityTokens: string[];
  model: string;
  fileSize: number;
  dimensions: [number, number];
  timings?: Record<string, number>;
  pixelStats?: Record<string, any>;
  outputSha256?: string;
  evaluationProvenance?: EvaluationProvenanceRecord;
}

export function extractIdentityTokens(appearance: string, costume: string): string[] {
  const tokens: string[] = [];
  const rawClauses = `${appearance}, ${costume}`
    .split(/[,;•\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 3 && !['wearing', 'with', 'and', 'looks', 'style'].includes(s));

  for (const clause of rawClauses) {
    if (!tokens.includes(clause)) {
      tokens.push(clause);
    }
  }
  return tokens.slice(0, 8);
}

export function injectSceneIdentity(
  sceneVisualPrompt: string,
  characterOrTokens: CharacterEntity | string[],
  name?: string
): string {
  const tokens: string[] = Array.isArray(characterOrTokens)
    ? characterOrTokens
    : characterOrTokens.identityTokens || [];
  const charName = name || (Array.isArray(characterOrTokens) ? '' : characterOrTokens.name);
  const tokenString = tokens.length > 0 ? tokens.join(', ') : '';

  let enrichedPrompt = sceneVisualPrompt;
  if (charName && !enrichedPrompt.toLowerCase().includes(charName.toLowerCase())) {
    enrichedPrompt = `ultra-detailed portrait featuring ${charName} (${tokenString}), ${enrichedPrompt}`;
  } else {
    enrichedPrompt = `ultra-detailed portrait, consistent face of ${charName || 'dancer'}, ${tokenString}, ${enrichedPrompt}`;
  }

  return enrichedPrompt;
}

/**
 * Execute local SDXL generation via Python script using Apple MPS denoising and CPU FP32 VAE decoding.
 */
async function executeLocalSDXL(params: {
  prompt: string;
  negativePrompt: string;
  outputPath: string;
  seed: number;
  width?: number;
  height?: number;
  steps?: number;
  referenceImagePath?: string;
  ipAdapterScale?: number;
}): Promise<{ ok: boolean; metadata?: any; error?: string }> {
  const scriptPath = path.resolve('./server/scripts/generate_sdxl_character.py');
  const cacheDir = process.env.AURAVO_MODEL_CACHE || path.join(os.homedir(), '.local', 'share', 'auravo', 'models', 'phase2b', 'cache');
  const requiredMods = params.referenceImagePath ? ['torch', 'diffusers', 'transformers', 'PIL'] : ['torch', 'diffusers', 'PIL'];
  const pyRes = await resolvePythonRuntime({ requiredModules: requiredMods, probeGpu: true });
  const pythonBin = pyRes.executablePath;

  if (!pyRes.available || !pythonBin || !fs.existsSync(scriptPath)) {
    return { ok: false, error: pyRes.diagnosticReason || 'Local Python SDXL runtime or generator script not available.' };
  }

  const cliArgs = [
    scriptPath,
    '--prompt', params.prompt,
    '--negative-prompt', params.negativePrompt,
    '--output-path', params.outputPath,
    '--seed', String(params.seed),
    '--width', String(params.width || 1024),
    '--height', String(params.height || 1024),
    '--steps', String(params.steps || 4),
    '--cache-dir', cacheDir,
  ];
  if (params.referenceImagePath) {
    cliArgs.push('--reference-image', params.referenceImagePath);
    cliArgs.push('--ip-adapter-scale', String(params.ipAdapterScale ?? 0.6));
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      pythonBin,
      cliArgs,
      {
        env: {
          ...process.env,
          DYLD_LIBRARY_PATH: '/opt/homebrew/opt/expat/lib',
          HF_HUB_DISABLE_XET: '1',
          HF_HUB_OFFLINE: '1',
        },
        timeout: 240000,
        maxBuffer: 10 * 1024 * 1024,
      }
    );

    const lines = stdout.trim().split('\n');
    let parsed: any = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        parsed = JSON.parse(lines[i]);
        if (parsed && parsed.ok) break;
      } catch (_) { }
    }

    if (!parsed || !parsed.ok) {
      return { ok: false, error: `Invalid generator output: ${stdout.slice(-500)} (stderr: ${stderr.slice(-300)})` };
    }

    if (!fs.existsSync(params.outputPath) || fs.statSync(params.outputPath).size < 10000) {
      return { ok: false, error: 'Generated image file is missing or invalid (<10KB).' };
    }

    return { ok: true, metadata: parsed };
  } catch (err: any) {
    return { ok: false, error: err.message || 'Execution error during local SDXL synthesis' };
  }
}

/**
 * Generate a deterministic synthetic test PNG for unit testing in CI / test environments
 * when GPU execution is disabled or running fast automated unit test suites.
 */
function generateTestMockImage(targetFilePath: string, name: string): void {
  const svg = `<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
    <rect width="1024" height="1024" fill="#0f172a" />
    <circle cx="512" cy="512" r="300" fill="#1e293b" stroke="#38bdf8" stroke-width="8" />
    <text x="512" y="520" font-family="sans-serif" font-size="42" font-weight="bold" fill="#f8fafc" text-anchor="middle">
      TEST MOCK: ${name.replace(/[^a-zA-Z0-9 ]/g, '')}
    </text>
  </svg>`;
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 1024 } });
  fs.writeFileSync(targetFilePath, resvg.render().asPng());
}

function validateReferenceImageFile(filePath: string): { sha256: string } {
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new ResourceAdmissionError('RUNTIME_EXECUTION_FAILURE', `Reference portrait file not found: ${filePath}`, false);
  }
  const buf = fs.readFileSync(filePath);
  if (buf.byteLength < 64) {
    throw new ResourceAdmissionError('RUNTIME_EXECUTION_FAILURE', 'Reference portrait file is empty or too small.', false);
  }
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (!isPng && !isJpeg) {
    throw new ResourceAdmissionError('RUNTIME_EXECUTION_FAILURE', 'Reference portrait must be a valid PNG or JPEG image.', false);
  }
  return { sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}

export class CharacterGeneratorProvider {
  private db: DB;
  private coordinator?: any;
  private verifySdxlFn: () => Promise<SdxlBundleVerification>;
  private verifyIpAdapterFn: () => Promise<IpAdapterBundleVerification>;
  private hostMetrics?: AdmissionHostMetrics;
  private executeSdxlFn: typeof executeLocalSDXL;
  private admissionTimeoutMs?: number;

  constructor(
    db: DB,
    coordinator?: any,
    options?: {
      verifySdxlFn?: () => Promise<SdxlBundleVerification>;
      verifyIpAdapterFn?: () => Promise<IpAdapterBundleVerification>;
      hostMetrics?: AdmissionHostMetrics;
      executeSdxlFn?: typeof executeLocalSDXL;
      admissionTimeoutMs?: number;
    },
  ) {
    this.db = db;
    this.coordinator = coordinator;
    this.verifySdxlFn = options?.verifySdxlFn ?? (() => verifySdxlBundle());
    this.verifyIpAdapterFn = options?.verifyIpAdapterFn ?? (() => verifyIpAdapterBundle());
    this.hostMetrics = options?.hostMetrics;
    this.executeSdxlFn = options?.executeSdxlFn ?? executeLocalSDXL;
    this.admissionTimeoutMs = options?.admissionTimeoutMs;
  }

  private async runLocalSdxlWithAdmission(params: {
    prompt: string;
    negativePrompt: string;
    outputPath: string;
    seed: number;
    width?: number;
    height?: number;
    steps?: number;
    ownerId: string;
    referenceImagePath?: string;
    ipAdapterScale?: number;
    evaluationContext?: EvaluationContext;
  }): Promise<{
    ok: boolean;
    metadata?: any;
    error?: string;
    verification: SdxlBundleVerification;
    ipAdapterVerification?: IpAdapterBundleVerification;
    referenceImageSha256?: string;
  }> {
    const verification = await this.verifySdxlFn();
    if (!verification.manifestLoaded || verification.fileStatus !== 'PRESENT') {
      throw new ResourceAdmissionError(
        'MISSING_MODEL',
        verification.failureReasons[0] || 'Local SDXL model weights are missing or incomplete.',
        false,
      );
    }
    if (verification.hashStatus !== 'VERIFIED' || verification.provenanceStatus !== 'VERIFIED') {
      throw new ResourceAdmissionError(
        'UNVERIFIED_PROVENANCE',
        verification.failureReasons[0] || 'Local SDXL model SHA-256 or upstream provenance is unverified.',
        false,
      );
    }

    let ipAdapterVerification: IpAdapterBundleVerification | undefined;
    let referenceImageSha256: string | undefined;
    if (params.referenceImagePath) {
      referenceImageSha256 = validateReferenceImageFile(params.referenceImagePath).sha256;
      ipAdapterVerification = await this.verifyIpAdapterFn();
      if (!ipAdapterVerification.manifestLoaded || ipAdapterVerification.fileStatus !== 'PRESENT') {
        throw new ResourceAdmissionError(
          'MISSING_MODEL',
          ipAdapterVerification.failureReasons[0] || 'IP-Adapter Plus Face weights or image encoder are missing.',
          false,
        );
      }
      if (
        ipAdapterVerification.hashStatus !== 'VERIFIED' ||
        ipAdapterVerification.provenanceStatus !== 'VERIFIED' ||
        !ipAdapterVerification.allProvenanceCleared
      ) {
        throw new ResourceAdmissionError(
          'UNVERIFIED_PROVENANCE',
          ipAdapterVerification.failureReasons[0] || 'IP-Adapter Plus Face or image encoder provenance is unverified.',
          false,
        );
      }
    }

    const evalCtx = params.evaluationContext;
    if (evalCtx?.evaluationOnly) {
      if (evalCtx.actorRole !== 'ROOT_ADMIN' && evalCtx.actorRole !== 'SYSTEM_ADMIN') {
        throw new ResourceAdmissionError(
          'LICENCE_RESTRICTED',
          'Evaluation-only SDXL mode is restricted to ROOT_ADMIN or SYSTEM_ADMIN.',
          false,
        );
      }
      if (!evalCtx.confirmedByAdmin || evalCtx.evaluationPurpose.trim().length < 10) {
        throw new ResourceAdmissionError(
          'LICENCE_RESTRICTED',
          'Evaluation-only SDXL mode requires explicit admin confirmation and a documented purpose (>= 10 chars).',
          false,
        );
      }
      if (
        verification.licenceStatus === 'UNVERIFIED' ||
        verification.commercialReviewStatus === 'RESTRICTED'
      ) {
        throw new ResourceAdmissionError(
          'LICENCE_RESTRICTED',
          verification.failureReasons[0] || 'Model licence cannot be used even in internal evaluation mode.',
          false,
        );
      }
    } else if (
      verification.licenceStatus !== 'VERIFIED' ||
      !verification.commercialCleared ||
      verification.commercialReviewStatus !== 'CLEARED'
    ) {
      throw new ResourceAdmissionError(
        'LICENCE_RESTRICTED',
        verification.failureReasons[0] || 'Local SDXL licence or commercial review is incomplete.',
        false,
      );
    }

    const workloadProfile = params.referenceImagePath ? WORKLOAD_PROFILES.SDXL_IPADAPTER : WORKLOAD_PROFILES.SDXL;
    const execResult = await withResourceAdmission(
      this.coordinator,
      workloadProfile,
      params.ownerId,
      () => this.executeSdxlFn(params),
      { enforceHeadroom: true, hostMetrics: this.hostMetrics, timeoutMs: this.admissionTimeoutMs },
    );
    return { ...execResult, verification, ipAdapterVerification, referenceImageSha256 };
  }

  private buildEvaluationProvenance(
    evalCtx: EvaluationContext,
    verification: SdxlBundleVerification,
    params: {
      prompt: string;
      negativePrompt: string;
      seed: number;
      width: number;
      height: number;
      steps: number;
      outputSha256: string;
      referenceCharacterId?: number;
      referenceImageSha256?: string;
      ipAdapterVerification?: IpAdapterBundleVerification;
      ipAdapterScale?: number;
    }
  ): EvaluationProvenanceRecord {
    return {
      evaluationOnly: true,
      commercialCleared: false,
      commercialReviewStatus: 'REVIEW_REQUIRED',
      evaluationNotice: EVALUATION_ONLY_NOTICE,
      modelRepository: `${verification.sdxlBase.upstreamRepo} + ${verification.sdxlLightning.upstreamRepo}`,
      modelRevisions: {
        sdxlBase: verification.sdxlBase.detectedRevision,
        sdxlLightning: verification.sdxlLightning.detectedRevision,
      },
      modelLicenceIdentifier: verification.licenceIdentifier || 'CreativeML Open RAIL++-M',
      generatedAt: new Date().toISOString(),
      prompt: params.prompt,
      negativePrompt: params.negativePrompt,
      seed: params.seed,
      steps: params.steps,
      width: params.width,
      height: params.height,
      outputSha256: params.outputSha256,
      responsibleAdmin: {
        userId: evalCtx.actorUserId,
        email: evalCtx.actorEmail,
        role: evalCtx.actorRole,
      },
      evaluationPurpose: evalCtx.evaluationPurpose.trim(),
      ...(params.ipAdapterVerification
        ? {
            conditioningMethod: 'IP_ADAPTER_PLUS_FACE_SDXL_VIT_H' as const,
            referenceCharacterId: params.referenceCharacterId,
            referenceImageSha256: params.referenceImageSha256,
            adapterRepository: params.ipAdapterVerification.ipAdapter.upstreamRepo,
            adapterRevision: params.ipAdapterVerification.ipAdapter.detectedRevision,
            adapterSha256: params.ipAdapterVerification.adapterSha256,
            imageEncoderRevision: params.ipAdapterVerification.ipAdapter.detectedRevision,
            imageEncoderSha256: params.ipAdapterVerification.imageEncoderSha256,
            ipAdapterScale: params.ipAdapterScale ?? 0.6,
          }
        : { conditioningMethod: 'TEXT_TO_IMAGE' as const }),
    };
  }

  public extractIdentityTokens(appearance: string, costume: string): string[] {
    return extractIdentityTokens(appearance, costume);
  }

  /**
   * Generates a live portrait preview without saving to the database.
   * Allows full inspection of generated image, seed, prompt, and numerical metrics.
   */
  async generatePortraitPreview(options: PortraitPreviewOptions): Promise<PortraitPreviewResult> {
    const storageDir = path.resolve('./data/storage/images');
    fs.mkdirSync(storageDir, { recursive: true });

    const previewTimestamp = Date.now();
    const filename = `preview_${options.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${previewTimestamp}.png`;
    const targetFilePath = path.join(storageDir, filename);
    const publicUrl = `/api/media/images/${filename}`;

    const identityTokens = this.extractIdentityTokens(options.appearance, options.clothingStyle);
    const tokenString = identityTokens.join(', ');

    const visualPrompt = options.visualPrompt ||
      `Photorealistic portrait of ${options.name}, ${options.appearance}, wearing ${options.clothingStyle}. ${options.role ? `Role: ${options.role}.` : ''} High contrast studio rim lighting, cinematic 8k resolution.`;

    const negativePrompt = options.negativePrompt ||
      'blurry, distorted, bad anatomy, deformed eyes, extra limbs, low resolution, cartoonish, 3d render, plastic skin, oversaturated';

    const seed = options.seed !== undefined ? options.seed : Math.floor(Math.random() * 1000000);

    const isTestMode = options.testMock || process.env.NODE_ENV === 'test' || process.env.AURAVO_TEST_MOCK_GEN === '1';

    let modelUsed = 'SDXL_LIGHTNING_LOCAL_MPS_CPU_VAE';
    let timings: Record<string, number> = {};
    let pixelStats: Record<string, any> = {};
    let evaluationProvenance: EvaluationProvenanceRecord | undefined;

    if (!isTestMode) {
      const result = await this.runLocalSdxlWithAdmission({
        prompt: visualPrompt,
        negativePrompt,
        outputPath: targetFilePath,
        seed,
        width: 1024,
        height: 1024,
        steps: 4,
        ownerId: `char_preview_${previewTimestamp}`,
        referenceImagePath: options.referenceImagePath,
        ipAdapterScale: options.ipAdapterScale,
        evaluationContext: options.evaluationContext,
      });

      if (!result.ok) {
        throw new Error(`Local SDXL image generation failed: ${result.error}`);
      }

      timings = result.metadata?.timings || {};
      pixelStats = result.metadata?.pixel_stats || {};
      const outputSha256 = crypto.createHash('sha256').update(fs.readFileSync(targetFilePath)).digest('hex');
      if (options.evaluationContext?.evaluationOnly) {
        modelUsed = result.ipAdapterVerification
          ? 'SDXL_LIGHTNING_IP_ADAPTER_PLUS_FACE_EVALUATION_ONLY'
          : 'SDXL_LIGHTNING_LOCAL_EVALUATION_ONLY';
        evaluationProvenance = this.buildEvaluationProvenance(options.evaluationContext, result.verification, {
          prompt: visualPrompt,
          negativePrompt,
          seed,
          width: 1024,
          height: 1024,
          steps: 4,
          outputSha256,
          referenceCharacterId: options.referenceCharacterId,
          referenceImageSha256: result.referenceImageSha256,
          ipAdapterVerification: result.ipAdapterVerification,
          ipAdapterScale: options.ipAdapterScale,
        });
      }
    } else {
      modelUsed = 'SDXL_LIGHTNING_TEST_MOCK';
      generateTestMockImage(targetFilePath, options.name);
      pixelStats = { min: 15, max: 248, mean: 120.5, std: 45.2, unique_colors: 15000, valid_render: true };
      timings = { denoise_seconds: 0.1, vae_seconds: 0.1, total_seconds: 0.2 };
    }

    const fileBuf = fs.readFileSync(targetFilePath);
    const fileSize = fileBuf.byteLength;
    const outputSha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');

    return {
      previewImageUrl: publicUrl,
      filePath: targetFilePath,
      prompt: visualPrompt,
      negativePrompt,
      seed,
      identityTokens,
      model: modelUsed,
      fileSize,
      dimensions: [1024, 1024],
      timings,
      pixelStats,
      outputSha256,
      ...(evaluationProvenance ? { evaluationProvenance } : {}),
    };
  }

  /**
   * Generates a persistent AI character portrait, locks identity tokens,
   * and saves the Character record with generation metadata into SQLite.
   */
  async generateAndPersistCharacter(options: CharacterGenerateOptions): Promise<CharacterEntity> {
    const storageDir = path.resolve('./data/storage/images');
    fs.mkdirSync(storageDir, { recursive: true });

    const charTimestamp = Date.now();
    const filename = `char_${options.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${charTimestamp}.png`;
    const targetFilePath = path.join(storageDir, filename);
    const publicUrl = `/storage/images/${filename}`;

    const identityTokens = this.extractIdentityTokens(options.appearance, options.clothingStyle);
    const seed = options.seed !== undefined ? options.seed : Math.floor(Math.random() * 1000000);

    const visualPrompt = options.customPrompt ||
      `Photorealistic vertical portrait of ${options.name}, ${options.appearance}, wearing ${options.clothingStyle}. High contrast stage lighting, cinematic 8k resolution.`;

    const negativePrompt = options.negativePrompt ||
      'blurry, distorted, bad anatomy, deformed eyes, extra limbs, low resolution, cartoonish, 3d render, plastic skin';

    let generationModel = 'SDXL_LIGHTNING_LOCAL_MPS_CPU_VAE';
    const generationParams: Record<string, any> = {
      model: 'ByteDance/SDXL-Lightning (4-step MPS + CPU VAE)',
      aspectRatio: '1:1',
      resolution: '1024x1024',
      seed,
      steps: 4,
      guidanceScale: 0,
      tokens: identityTokens,
    };

    let generatedSuccessfully = false;
    let evaluationProvenance: EvaluationProvenanceRecord | undefined;

    // If an existing valid reference image was passed from a preview, reuse it
    if (options.referenceImage) {
      let refPath = '';
      if (options.referenceImage.startsWith('/api/media/images/')) {
        refPath = path.join(storageDir, options.referenceImage.replace('/api/media/images/', ''));
      } else if (options.referenceImage.startsWith('/storage/images/')) {
        refPath = path.join(storageDir, options.referenceImage.replace('/storage/images/', ''));
      } else if (fs.existsSync(options.referenceImage)) {
        refPath = options.referenceImage;
      }

      if (refPath && fs.existsSync(refPath)) {
        fs.copyFileSync(refPath, targetFilePath);
        generatedSuccessfully = true;
        if (options.evaluationContext?.evaluationOnly) {
          const verification = await this.verifySdxlFn();
          const outputSha256 = crypto.createHash('sha256').update(fs.readFileSync(targetFilePath)).digest('hex');
          let ipAdapterVerification: IpAdapterBundleVerification | undefined;
          let referenceImageSha256: string | undefined;
          if (options.identityReferenceImagePath && fs.existsSync(options.identityReferenceImagePath)) {
            ipAdapterVerification = await this.verifyIpAdapterFn();
            referenceImageSha256 = validateReferenceImageFile(options.identityReferenceImagePath).sha256;
            generationModel = 'SDXL_LIGHTNING_IP_ADAPTER_PLUS_FACE_EVALUATION_ONLY';
          } else {
            generationModel = 'SDXL_LIGHTNING_LOCAL_EVALUATION_ONLY';
          }
          evaluationProvenance = this.buildEvaluationProvenance(options.evaluationContext, verification, {
            prompt: visualPrompt,
            negativePrompt,
            seed,
            width: 1024,
            height: 1024,
            steps: 4,
            outputSha256,
            referenceCharacterId: options.referenceCharacterId,
            referenceImageSha256,
            ipAdapterVerification,
            ipAdapterScale: options.ipAdapterScale,
          });
        }
      }
    }

    const isTestMode = options.testMock || process.env.NODE_ENV === 'test' || process.env.AURAVO_TEST_MOCK_GEN === '1';

    if (!generatedSuccessfully) {
      if (!isTestMode) {
        // Attempt local SDXL generation with unified admission; fall back cleanly on admission/model failure
        let result: {
          ok: boolean;
          metadata?: any;
          error?: string;
          verification?: SdxlBundleVerification;
          ipAdapterVerification?: IpAdapterBundleVerification;
          referenceImageSha256?: string;
        } = {
          ok: false,
          error: 'SDXL unavailable',
        };
        try {
          result = await this.runLocalSdxlWithAdmission({
            prompt: visualPrompt,
            negativePrompt,
            outputPath: targetFilePath,
            seed,
            width: 1024,
            height: 1024,
            steps: 4,
            ownerId: `char_persist_${options.ownerId}_${charTimestamp}`,
            referenceImagePath: options.identityReferenceImagePath,
            ipAdapterScale: options.ipAdapterScale,
            evaluationContext: options.evaluationContext,
          });
        } catch (err: any) {
          if (err instanceof ResourceAdmissionError) {
            result = { ok: false, error: `${err.code}: ${err.message}` };
          } else {
            throw err;
          }
        }

        if (result.ok) {
          generatedSuccessfully = true;
          generationParams.timings = result.metadata?.timings;
          generationParams.pixelStats = result.metadata?.pixel_stats;
          const outputSha256 = crypto.createHash('sha256').update(fs.readFileSync(targetFilePath)).digest('hex');
          generationParams.sha256 = result.metadata?.sha256 || outputSha256;
          if (options.evaluationContext?.evaluationOnly && result.verification) {
            generationModel = result.ipAdapterVerification
              ? 'SDXL_LIGHTNING_IP_ADAPTER_PLUS_FACE_EVALUATION_ONLY'
              : 'SDXL_LIGHTNING_LOCAL_EVALUATION_ONLY';
            evaluationProvenance = this.buildEvaluationProvenance(options.evaluationContext, result.verification, {
              prompt: visualPrompt,
              negativePrompt,
              seed,
              width: 1024,
              height: 1024,
              steps: 4,
              outputSha256,
              referenceCharacterId: options.referenceCharacterId,
              referenceImageSha256: result.referenceImageSha256,
              ipAdapterVerification: result.ipAdapterVerification,
              ipAdapterScale: options.ipAdapterScale,
            });
          }
        } else {
          // If remote Colab worker is specified, try fallback
          const workerUrl = options.aiWorkerUrl || process.env.NEURAL_DANCE_GPU_URL;
          if (workerUrl) {
            try {
              const cleanUrl = workerUrl.replace(/\/+$/, '');
              const headers: Record<string, string> = { 'Content-Type': 'application/json' };
              if (options.apiKey || process.env.AI_WORKER_SECRET) {
                headers['Authorization'] = `Bearer ${options.apiKey || process.env.AI_WORKER_SECRET}`;
              }
              const resp = await fetch(`${cleanUrl}/api/generate-character`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ prompt: visualPrompt, negativePrompt, seed, aspectRatio: '1:1' }),
              });
              if (resp.ok) {
                const arrayBuf = await resp.arrayBuffer();
                if (arrayBuf.byteLength > 1000) {
                  fs.writeFileSync(targetFilePath, Buffer.from(arrayBuf));
                  generatedSuccessfully = true;
                  generationModel = 'SDXL_LIGHTNING_T4_GPU';
                }
              }
            } catch (err: any) {
              console.warn('[CharacterGenerator] GPU worker failed:', err.message);
            }
          }

          if (!generatedSuccessfully) {
            throw new Error(`AI Character Generation failed: ${result.error}. Placeholder mockups are prohibited.`);
          }
        }
      } else {
        // Fast test mock execution
        generationModel = 'SDXL_LIGHTNING_TEST_MOCK';
        generateTestMockImage(targetFilePath, options.name);
        generatedSuccessfully = true;
      }
    }

    if (evaluationProvenance) {
      generationParams.evaluationOnly = true;
      generationParams.commercialCleared = false;
      generationParams.evaluationNotice = EVALUATION_ONLY_NOTICE;
      generationParams.evaluationProvenance = evaluationProvenance;
    }

    // Persist Character Entity into SQLite
    const row = this.db.prepare(`
      INSERT INTO characters (
        ownerId, brandId, name, description, age, personality, appearance,
        clothingStyle, visualPrompt, negativePrompt, voiceStyle,
        referenceImage, generationModel, generationParameters, identityTokens, metadata, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
      options.ownerId,
      options.brandId,
      options.name,
      `${options.role || 'Soloist'} — ${options.personality || 'Captivating presence'}`,
      options.age || 24,
      options.personality || 'Fierce, elegant, captivating presence',
      options.appearance,
      options.clothingStyle,
      visualPrompt,
      negativePrompt,
      options.voiceStyle || 'Samantha',
      publicUrl,
      generationModel,
      JSON.stringify(generationParams),
      JSON.stringify(identityTokens),
      JSON.stringify({
        region: options.region,
        modelType: generationModel,
        ...(evaluationProvenance ? evaluationProvenance : {}),
      })
    );

    return this.getCharacterById(Number(row.lastInsertRowid), options.ownerId)!;
  }

  getCharacterById(id: number, ownerId: number): CharacterEntity | undefined {
    const raw = this.db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(id, ownerId) as any;
    if (!raw) return undefined;

    return {
      ...raw,
      generationParameters: typeof raw.generationParameters === 'string' ? JSON.parse(raw.generationParameters || '{}') : raw.generationParameters,
      identityTokens: typeof raw.identityTokens === 'string' ? JSON.parse(raw.identityTokens || '[]') : raw.identityTokens,
      metadata: typeof raw.metadata === 'string' ? JSON.parse(raw.metadata || '{}') : raw.metadata,
    };
  }

  listCharacters(brandId: number, ownerId: number): CharacterEntity[] {
    const rows = this.db.prepare('SELECT * FROM characters WHERE brandId=? AND ownerId=? ORDER BY id DESC').all(brandId, ownerId) as any[];
    return rows.map((raw) => ({
      ...raw,
      generationParameters: typeof raw.generationParameters === 'string' ? JSON.parse(raw.generationParameters || '{}') : raw.generationParameters,
      identityTokens: typeof raw.identityTokens === 'string' ? JSON.parse(raw.identityTokens || '[]') : raw.identityTokens,
      metadata: typeof raw.metadata === 'string' ? JSON.parse(raw.metadata || '{}') : raw.metadata,
    }));
  }

  public injectSceneIdentity(sceneVisualPrompt: string, character: CharacterEntity): { visualPrompt: string; negativePrompt: string } {
    const tokens = character.identityTokens || [];
    const tokenString = tokens.length > 0 ? tokens.join(', ') : character.appearance;

    let enrichedPrompt = sceneVisualPrompt;
    if (!enrichedPrompt.toLowerCase().includes(character.name.toLowerCase())) {
      enrichedPrompt = `Featuring ${character.name} (${tokenString}). ${enrichedPrompt}`;
    } else {
      enrichedPrompt = `${enrichedPrompt}, highly consistent face of ${character.name}, ${tokenString}`;
    }

    if (character.clothingStyle && !enrichedPrompt.toLowerCase().includes(character.clothingStyle.toLowerCase())) {
      enrichedPrompt = `${enrichedPrompt}, dressed in ${character.clothingStyle}`;
    }

    return {
      visualPrompt: enrichedPrompt,
      negativePrompt: character.negativePrompt || 'blurry, cartoon, 3d, deformed eyes, face distortion',
    };
  }
}

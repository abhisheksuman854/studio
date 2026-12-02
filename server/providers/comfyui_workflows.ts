import crypto from 'node:crypto';
import { ComfyUIAdapterError } from './comfyui_adapter.js';

export type ApprovedWorkflowTemplateId =
  | 'sdxl_portrait_v1'
  | 'sdxl_lightning_portrait_v1'
  | 'sdxl_ipadapter_plus_face_v1';

export type IdentityConditioningMode = 'NONE' | 'IP_ADAPTER_PLUS_FACE_VIT_H';

export interface WorkflowTemplateMetadata {
  templateId: ApprovedWorkflowTemplateId;
  version: string;
  label: string;
  description: string;
  modelFamily: string;
  defaultCheckpoint: string;
  defaultVae: string;
  defaultSteps: number;
  defaultCfg: number;
  defaultSampler: string;
  defaultScheduler: string;
  supportsIdentityConditioning: boolean;
  requiredNodes: readonly string[];
  modelProvenance: {
    baseModel: string;
    baseLicence: string;
    vae: string;
    vaeLicence: string;
    identityAdapter?: string;
    identityAdapterLicence?: string;
    imageEncoder?: string;
    imageEncoderLicence?: string;
    insightFaceDependency: false;
  };
}

export const ALLOWED_COMFYUI_NODE_TYPES = new Set<string>([
  'CheckpointLoaderSimple',
  'VAELoader',
  'CLIPTextEncode',
  'EmptyLatentImage',
  'KSampler',
  'VAEDecode',
  'SaveImage',
  'LoadImage',
  'CLIPVisionLoader',
  'IPAdapterModelLoader',
  'IPAdapterApply',
]);

export const NODE_OUTPUT_SLOT_COUNTS: Record<string, number> = {
  CheckpointLoaderSimple: 3, // MODEL, CLIP, VAE
  VAELoader: 1,              // VAE
  CLIPTextEncode: 1,         // CONDITIONING
  EmptyLatentImage: 1,       // LATENT
  KSampler: 1,               // LATENT
  VAEDecode: 1,              // IMAGE
  SaveImage: 0,              // sink node
  LoadImage: 2,              // IMAGE, MASK
  CLIPVisionLoader: 1,       // CLIP_VISION
  IPAdapterModelLoader: 1,   // IPADAPTER
  IPAdapterApply: 1,         // MODEL
};

export const APPROVED_CHECKPOINT_FILENAMES = new Set<string>([
  'sd_xl_base_1.0.safetensors',
  'sdxl_lightning_4step.safetensors',
]);

export const APPROVED_VAE_FILENAMES = new Set<string>([
  'sdxl_vae_fp16_fix.safetensors',
]);

export const MAX_OUTPUT_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MIN_OUTPUT_IMAGE_BYTES = 64;
export const MAX_OUTPUT_IMAGE_DIMENSION = 4096;
export const MAX_OUTPUT_PIXEL_COUNT = 16_777_216; // 4096 x 4096 decompression-bomb ceiling

export const ALLOWED_SAMPLERS = new Set<string>([
  'euler',
  'euler_ancestral',
  'dpmpp_2m',
  'dpmpp_2m_sde',
  'dpmpp_sde',
  'ddim',
]);

export const ALLOWED_SCHEDULERS = new Set<string>([
  'normal',
  'karras',
  'exponential',
  'sgm_uniform',
  'simple',
]);

export const APPROVED_WORKFLOW_TEMPLATES: Record<ApprovedWorkflowTemplateId, WorkflowTemplateMetadata> = {
  sdxl_portrait_v1: {
    templateId: 'sdxl_portrait_v1',
    version: '1.0.0',
    label: 'SDXL Base 1.0 Portrait',
    description: 'Standard SDXL Base 1.0 portrait workflow with FP16-safe VAE.',
    modelFamily: 'SDXL_BASE_1_0',
    defaultCheckpoint: 'sd_xl_base_1.0.safetensors',
    defaultVae: 'sdxl_vae_fp16_fix.safetensors',
    defaultSteps: 28,
    defaultCfg: 6.5,
    defaultSampler: 'dpmpp_2m',
    defaultScheduler: 'karras',
    supportsIdentityConditioning: false,
    requiredNodes: [
      'CheckpointLoaderSimple',
      'VAELoader',
      'CLIPTextEncode',
      'EmptyLatentImage',
      'KSampler',
      'VAEDecode',
      'SaveImage',
    ],
    modelProvenance: {
      baseModel: 'stabilityai/stable-diffusion-xl-base-1.0',
      baseLicence: 'CreativeML Open RAIL++-M',
      vae: 'madebyollin/sdxl-vae-fp16-fix',
      vaeLicence: 'MIT',
      insightFaceDependency: false,
    },
  },
  sdxl_lightning_portrait_v1: {
    templateId: 'sdxl_lightning_portrait_v1',
    version: '1.0.0',
    label: 'SDXL-Lightning 4-Step Portrait',
    description: 'Fast 4-step distilled SDXL-Lightning portrait workflow with FP16-safe VAE.',
    modelFamily: 'SDXL_LIGHTNING',
    defaultCheckpoint: 'sdxl_lightning_4step.safetensors',
    defaultVae: 'sdxl_vae_fp16_fix.safetensors',
    defaultSteps: 4,
    defaultCfg: 1.5,
    defaultSampler: 'euler',
    defaultScheduler: 'sgm_uniform',
    supportsIdentityConditioning: false,
    requiredNodes: [
      'CheckpointLoaderSimple',
      'VAELoader',
      'CLIPTextEncode',
      'EmptyLatentImage',
      'KSampler',
      'VAEDecode',
      'SaveImage',
    ],
    modelProvenance: {
      baseModel: 'ByteDance/SDXL-Lightning (on SDXL Base 1.0)',
      baseLicence: 'CreativeML Open RAIL++-M',
      vae: 'madebyollin/sdxl-vae-fp16-fix',
      vaeLicence: 'MIT',
      insightFaceDependency: false,
    },
  },
  sdxl_ipadapter_plus_face_v1: {
    templateId: 'sdxl_ipadapter_plus_face_v1',
    version: '1.0.0',
    label: 'SDXL IP-Adapter Plus Face (Zero-InsightFace)',
    description: 'Commercially cleared SDXL Base 1.0 + IP-Adapter-Plus-Face ViT-H using pre-cropped reference face (no InsightFace).',
    modelFamily: 'SDXL_BASE_1_0_IPADAPTER',
    defaultCheckpoint: 'sd_xl_base_1.0.safetensors',
    defaultVae: 'sdxl_vae_fp16_fix.safetensors',
    defaultSteps: 28,
    defaultCfg: 6.0,
    defaultSampler: 'dpmpp_2m',
    defaultScheduler: 'karras',
    supportsIdentityConditioning: true,
    requiredNodes: [
      'CheckpointLoaderSimple',
      'VAELoader',
      'CLIPTextEncode',
      'EmptyLatentImage',
      'CLIPVisionLoader',
      'IPAdapterModelLoader',
      'LoadImage',
      'IPAdapterApply',
      'KSampler',
      'VAEDecode',
      'SaveImage',
    ],
    modelProvenance: {
      baseModel: 'stabilityai/stable-diffusion-xl-base-1.0',
      baseLicence: 'CreativeML Open RAIL++-M',
      vae: 'madebyollin/sdxl-vae-fp16-fix',
      vaeLicence: 'MIT',
      identityAdapter: 'h94/IP-Adapter (ip-adapter-plus-face_sdxl_vit-h)',
      identityAdapterLicence: 'Apache-2.0',
      imageEncoder: 'laion/CLIP-ViT-H-14-laion2B-s32B-b79K',
      imageEncoderLicence: 'MIT',
      insightFaceDependency: false,
    },
  },
};

export interface WorkflowBuildParams {
  templateId?: string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  seed?: number;
  randomizeSeed?: boolean;
  steps?: number;
  cfg?: number;
  samplerName?: string;
  scheduler?: string;
  filenamePrefix?: string;
  checkpointName?: string;
  vaeName?: string;
  identityConditioning?: {
    mode?: IdentityConditioningMode;
    referenceImageFilename?: string;
    weight?: number;
  };
  rawWorkflowJson?: unknown; // Explicitly rejected if supplied
}

export interface ComfyUINode {
  class_type: string;
  inputs: Record<string, any>;
}

export type ComfyUIWorkflowGraph = Record<string, ComfyUINode>;

export interface BuiltWorkflowResult {
  templateId: ApprovedWorkflowTemplateId;
  workflowVersion: string;
  workflowSha256: string;
  workflow: ComfyUIWorkflowGraph;
  resolvedParams: {
    prompt: string;
    negativePrompt: string;
    width: number;
    height: number;
    seed: number;
    steps: number;
    cfg: number;
    samplerName: string;
    scheduler: string;
    filenamePrefix: string;
    identityConditioning: {
      mode: IdentityConditioningMode;
      referenceImageFilename?: string;
      weight?: number;
    };
  };
  provenance: WorkflowTemplateMetadata['modelProvenance'];
}

/**
 * Rejects path traversal, absolute paths, Windows separators, null bytes, and URLs.
 */
export function assertSafeWorkflowFilename(value: string, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new ComfyUIAdapterError('COMFYUI_UNSAFE_PATH', `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 160) {
    throw new ComfyUIAdapterError('COMFYUI_UNSAFE_PATH', `${fieldName} must be 1..160 characters.`);
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.includes('://') ||
    trimmed.startsWith('.')
  ) {
    throw new ComfyUIAdapterError(
      'COMFYUI_UNSAFE_PATH',
      `Unsafe file path rejected in ${fieldName}: "${trimmed}".`
    );
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    throw new ComfyUIAdapterError(
      'COMFYUI_UNSAFE_PATH',
      `Invalid characters in ${fieldName}: "${trimmed}".`
    );
  }
  return trimmed;
}

function canonicalizeJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson((value as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function computeWorkflowSha256(workflow: ComfyUIWorkflowGraph): string {
  return crypto.createHash('sha256').update(canonicalizeJson(workflow)).digest('hex');
}

/**
 * Validates a ComfyUI workflow graph against the strict node allowlist,
 * required node types, input types, and internal node references.
 */
export function validateWorkflowGraph(
  workflow: unknown,
  requiredNodeTypes: readonly string[] = []
): ComfyUIWorkflowGraph {
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      'Workflow graph must be a non-null JSON object.'
    );
  }

  const graph = workflow as Record<string, any>;
  const nodeIds = Object.keys(graph);
  if (nodeIds.length === 0) {
    throw new ComfyUIAdapterError('COMFYUI_WORKFLOW_REJECTED', 'Workflow graph cannot be empty.');
  }

  const presentTypes = new Set<string>();

  for (const nodeId of nodeIds) {
    const node = graph[nodeId];
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Workflow node "${nodeId}" must be an object.`
      );
    }
    if (typeof node.class_type !== 'string' || !node.class_type.trim()) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Workflow node "${nodeId}" is missing a valid class_type.`
      );
    }
    if (!ALLOWED_COMFYUI_NODE_TYPES.has(node.class_type)) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Disallowed or unknown ComfyUI node type "${node.class_type}" at node "${nodeId}".`
      );
    }
    if (!node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Workflow node "${nodeId}" (${node.class_type}) must have an inputs object.`
      );
    }

    presentTypes.add(node.class_type);

    // Validate node link references [targetNodeId, slotIndex]
    for (const [inputKey, inputVal] of Object.entries(node.inputs)) {
      if (Array.isArray(inputVal)) {
        if (
          inputVal.length !== 2 ||
          typeof inputVal[0] !== 'string' ||
          typeof inputVal[1] !== 'number' ||
          !Number.isInteger(inputVal[1]) ||
          inputVal[1] < 0
        ) {
          throw new ComfyUIAdapterError(
            'COMFYUI_WORKFLOW_REJECTED',
            `Invalid node reference at ${nodeId}.inputs.${inputKey}.`
          );
        }
        if (!Object.prototype.hasOwnProperty.call(graph, inputVal[0])) {
          throw new ComfyUIAdapterError(
            'COMFYUI_WORKFLOW_REJECTED',
            `Node "${nodeId}" references missing node "${inputVal[0]}".`
          );
        }
        const targetNode = graph[inputVal[0]];
        const maxSlots = NODE_OUTPUT_SLOT_COUNTS[targetNode?.class_type] ?? 0;
        if (inputVal[1] >= maxSlots) {
          throw new ComfyUIAdapterError(
            'COMFYUI_WORKFLOW_REJECTED',
            `Node "${nodeId}" references invalid output slot ${inputVal[1]} on "${targetNode?.class_type}" (max ${maxSlots}).`
          );
        }
      } else if (
        inputVal !== null &&
        typeof inputVal !== 'string' &&
        typeof inputVal !== 'number' &&
        typeof inputVal !== 'boolean'
      ) {
        throw new ComfyUIAdapterError(
          'COMFYUI_WORKFLOW_REJECTED',
          `Unsupported input value type at ${nodeId}.inputs.${inputKey}.`
        );
      }
    }

    if (node.class_type === 'CLIPTextEncode' && typeof node.inputs.text !== 'string') {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `CLIPTextEncode node "${nodeId}" must have string text input.`
      );
    }
  }

  for (const reqType of requiredNodeTypes) {
    if (!presentTypes.has(reqType)) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Workflow is missing required node type "${reqType}".`
      );
    }
  }

  return graph as ComfyUIWorkflowGraph;
}

export function listApprovedWorkflowTemplates(): WorkflowTemplateMetadata[] {
  return Object.values(APPROVED_WORKFLOW_TEMPLATES);
}

/**
 * Validates parameters and builds an approved, versioned, SHA-256 fingerprinted
 * ComfyUI workflow graph. Rejects arbitrary user workflow JSON.
 */
export function buildApprovedWorkflow(params: WorkflowBuildParams): BuiltWorkflowResult {
  if (params.rawWorkflowJson !== undefined) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      'Arbitrary raw workflow JSON is prohibited; select an approved workflow template.'
    );
  }

  const templateId = (params.templateId || 'sdxl_portrait_v1') as ApprovedWorkflowTemplateId;
  const meta = APPROVED_WORKFLOW_TEMPLATES[templateId];
  if (!meta) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Unknown or unapproved workflow template "${params.templateId}".`
    );
  }

  const prompt = typeof params.prompt === 'string' ? params.prompt.trim() : '';
  if (!prompt || prompt.length > 2000) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      'Prompt must be a non-empty string (max 2000 chars).'
    );
  }

  const negativePrompt =
    typeof params.negativePrompt === 'string' ? params.negativePrompt.trim().slice(0, 2000) : '';

  const width = params.width ?? 1024;
  const height = params.height ?? 1024;
  for (const [dimName, dimVal] of [
    ['width', width],
    ['height', height],
  ] as const) {
    if (
      typeof dimVal !== 'number' ||
      !Number.isInteger(dimVal) ||
      dimVal < 512 ||
      dimVal > 1536 ||
      dimVal % 64 !== 0
    ) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Invalid ${dimName}=${dimVal}; must be an integer multiple of 64 between 512 and 1536.`
      );
    }
  }

  let seed: number;
  if (params.randomizeSeed || params.seed === undefined) {
    seed = crypto.randomInt(0, 2147483647);
  } else {
    if (!Number.isInteger(params.seed) || params.seed < 0 || params.seed > 2147483647) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Invalid seed=${params.seed}; must be an integer between 0 and 2147483647.`
      );
    }
    seed = params.seed;
  }

  const steps = params.steps ?? meta.defaultSteps;
  if (!Number.isInteger(steps) || steps < 1 || steps > 50) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Invalid steps=${steps}; must be an integer between 1 and 50.`
    );
  }

  const cfg = params.cfg ?? meta.defaultCfg;
  if (typeof cfg !== 'number' || !Number.isFinite(cfg) || cfg < 0 || cfg > 20) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Invalid cfg=${cfg}; must be a finite number between 0 and 20.`
    );
  }

  const samplerName = params.samplerName ?? meta.defaultSampler;
  if (!ALLOWED_SAMPLERS.has(samplerName)) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Disallowed sampler "${samplerName}".`
    );
  }

  const scheduler = params.scheduler ?? meta.defaultScheduler;
  if (!ALLOWED_SCHEDULERS.has(scheduler)) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Disallowed scheduler "${scheduler}".`
    );
  }

  const checkpointName = assertSafeWorkflowFilename(
    params.checkpointName || meta.defaultCheckpoint,
    'checkpointName'
  );
  if (!APPROVED_CHECKPOINT_FILENAMES.has(checkpointName)) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Unapproved checkpoint model reference "${checkpointName}".`
    );
  }
  const vaeName = assertSafeWorkflowFilename(params.vaeName || meta.defaultVae, 'vaeName');
  if (!APPROVED_VAE_FILENAMES.has(vaeName)) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Unapproved VAE model reference "${vaeName}".`
    );
  }
  const filenamePrefix = assertSafeWorkflowFilename(
    params.filenamePrefix || `auravo_${templateId}`,
    'filenamePrefix'
  );

  const requestedMode: IdentityConditioningMode =
    params.identityConditioning?.mode || (meta.supportsIdentityConditioning ? 'IP_ADAPTER_PLUS_FACE_VIT_H' : 'NONE');

  if (requestedMode !== 'NONE' && !meta.supportsIdentityConditioning) {
    throw new ComfyUIAdapterError(
      'COMFYUI_WORKFLOW_REJECTED',
      `Template "${templateId}" does not support identity conditioning mode "${requestedMode}".`
    );
  }

  let referenceImageFilename: string | undefined;
  let ipAdapterWeight: number | undefined;

  if (meta.supportsIdentityConditioning) {
    if (!params.identityConditioning?.referenceImageFilename) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Template "${templateId}" requires identityConditioning.referenceImageFilename.`
      );
    }
    referenceImageFilename = assertSafeWorkflowFilename(
      params.identityConditioning.referenceImageFilename,
      'identityConditioning.referenceImageFilename'
    );
    ipAdapterWeight = params.identityConditioning.weight ?? 0.65;
    if (typeof ipAdapterWeight !== 'number' || !Number.isFinite(ipAdapterWeight) || ipAdapterWeight < 0 || ipAdapterWeight > 1.2) {
      throw new ComfyUIAdapterError(
        'COMFYUI_WORKFLOW_REJECTED',
        `Invalid identityConditioning.weight=${ipAdapterWeight}; must be between 0 and 1.2.`
      );
    }
  }

  const workflow: ComfyUIWorkflowGraph = {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: checkpointName },
    },
    '2': {
      class_type: 'VAELoader',
      inputs: { vae_name: vaeName },
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: prompt, clip: ['1', 1] },
    },
    '4': {
      class_type: 'CLIPTextEncode',
      inputs: { text: negativePrompt, clip: ['1', 1] },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: { width, height, batch_size: 1 },
    },
  };

  let modelSourceRef: [string, number] = ['1', 0];

  if (templateId === 'sdxl_ipadapter_plus_face_v1') {
    workflow['6'] = {
      class_type: 'CLIPVisionLoader',
      inputs: { clip_name: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors' },
    };
    workflow['7'] = {
      class_type: 'IPAdapterModelLoader',
      inputs: { ipadapter_file: 'ip-adapter-plus-face_sdxl_vit-h.safetensors' },
    };
    workflow['8'] = {
      class_type: 'LoadImage',
      inputs: { image: referenceImageFilename! },
    };
    workflow['9'] = {
      class_type: 'IPAdapterApply',
      inputs: {
        ipadapter: ['7', 0],
        clip_vision: ['6', 0],
        image: ['8', 0],
        model: ['1', 0],
        weight: ipAdapterWeight!,
        noise: 0.0,
        weight_type: 'original',
        start_at: 0.0,
        end_at: 1.0,
      },
    };
    modelSourceRef = ['9', 0];
  }

  workflow['10'] = {
    class_type: 'KSampler',
    inputs: {
      model: modelSourceRef,
      positive: ['3', 0],
      negative: ['4', 0],
      latent_image: ['5', 0],
      seed,
      steps,
      cfg,
      sampler_name: samplerName,
      scheduler,
      denoise: 1.0,
    },
  };
  workflow['11'] = {
    class_type: 'VAEDecode',
    inputs: { samples: ['10', 0], vae: ['2', 0] },
  };
  workflow['12'] = {
    class_type: 'SaveImage',
    inputs: { images: ['11', 0], filename_prefix: filenamePrefix },
  };

  const validated = validateWorkflowGraph(workflow, meta.requiredNodes);
  const workflowSha256 = computeWorkflowSha256(validated);

  return {
    templateId,
    workflowVersion: meta.version,
    workflowSha256,
    workflow: validated,
    resolvedParams: {
      prompt,
      negativePrompt,
      width,
      height,
      seed,
      steps,
      cfg,
      samplerName,
      scheduler,
      filenamePrefix,
      identityConditioning: {
        mode: requestedMode,
        referenceImageFilename,
        weight: ipAdapterWeight,
      },
    },
    provenance: meta.modelProvenance,
  };
}

/**
 * Validates fetched ComfyUI output image bytes before persisting to approved storage:
 * enforces size limits, structural chunk/marker decoding (PNG/JPEG/WebP),
 * dimension & decoded pixel-count limits (decompression-bomb protection),
 * and extension consistency.
 */
export function validateOutputImageBuffer(
  buf: Buffer,
  expectedFilename?: string
): { format: 'png' | 'jpeg' | 'webp'; width: number; height: number } {
  if (!Buffer.isBuffer(buf) || buf.byteLength < MIN_OUTPUT_IMAGE_BYTES) {
    throw new ComfyUIAdapterError(
      'COMFYUI_INVALID_RESPONSE',
      'ComfyUI output file is empty or too small to be a valid image.',
      { retryable: false }
    );
  }
  if (buf.byteLength > MAX_OUTPUT_IMAGE_BYTES) {
    throw new ComfyUIAdapterError(
      'COMFYUI_INVALID_RESPONSE',
      `ComfyUI output file exceeds maximum allowed size (${MAX_OUTPUT_IMAGE_BYTES} bytes).`,
      { retryable: false }
    );
  }

  const assertDimensions = (width: number, height: number, label: string) => {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > MAX_OUTPUT_IMAGE_DIMENSION ||
      height > MAX_OUTPUT_IMAGE_DIMENSION ||
      width * height > MAX_OUTPUT_PIXEL_COUNT
    ) {
      throw new ComfyUIAdapterError(
        'COMFYUI_INVALID_RESPONSE',
        `Invalid ${label} dimensions (${width}x${height}); exceeds allowed pixel ceiling.`,
        { retryable: false }
      );
    }
  };

  const assertExtensionMatches = (actualFormat: 'png' | 'jpeg' | 'webp') => {
    if (!expectedFilename) return;
    const ext = expectedFilename.split('.').pop()?.toLowerCase();
    if (!ext) return;
    const expectedFormat =
      ext === 'png' ? 'png' : ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : ext === 'webp' ? 'webp' : null;
    if (expectedFormat && expectedFormat !== actualFormat) {
      throw new ComfyUIAdapterError(
        'COMFYUI_INVALID_RESPONSE',
        `Image format mismatch: filename "${expectedFilename}" implies ${expectedFormat}, but bytes decoded as ${actualFormat}.`,
        { retryable: false }
      );
    }
  };

  // 1. PNG structural validation (Signature + IHDR + IDAT + IEND)
  const isPng =
    buf.byteLength >= 33 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;

  if (isPng) {
    let offset = 8;
    let width = 0;
    let height = 0;
    let sawIhdr = false;
    let sawIdat = false;
    let sawIend = false;

    while (offset + 12 <= buf.byteLength) {
      const chunkLen = buf.readUInt32BE(offset);
      const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
      const chunkEnd = offset + 12 + chunkLen;
      if (chunkEnd > buf.byteLength) {
        throw new ComfyUIAdapterError(
          'COMFYUI_INVALID_RESPONSE',
          `Truncated PNG chunk "${chunkType}" at offset ${offset}.`,
          { retryable: false }
        );
      }
      if (chunkType === 'IHDR') {
        if (chunkLen !== 13 || sawIhdr) {
          throw new ComfyUIAdapterError('COMFYUI_INVALID_RESPONSE', 'Malformed PNG IHDR chunk.', { retryable: false });
        }
        width = buf.readUInt32BE(offset + 8);
        height = buf.readUInt32BE(offset + 12);
        sawIhdr = true;
      } else if (chunkType === 'IDAT') {
        sawIdat = true;
      } else if (chunkType === 'IEND') {
        sawIend = true;
        break;
      }
      offset = chunkEnd;
    }

    if (!sawIhdr || !sawIdat || !sawIend) {
      throw new ComfyUIAdapterError(
        'COMFYUI_INVALID_RESPONSE',
        'Incomplete or truncated PNG structure (missing IHDR, IDAT, or IEND).',
        { retryable: false }
      );
    }
    assertDimensions(width, height, 'PNG');
    assertExtensionMatches('png');
    return { format: 'png', width, height };
  }

  // 2. JPEG structural validation (SOI + SOFn dimensions + EOI)
  if (buf.byteLength >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    let width = 0;
    let height = 0;
    let sawSof = false;
    let sawEoi = false;

    while (offset + 1 < buf.byteLength) {
      if (buf[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < buf.byteLength && buf[offset] === 0xff) offset += 1;
      if (offset >= buf.byteLength) break;
      const marker = buf[offset];
      offset += 1;

      if (marker === 0xd9) {
        sawEoi = true;
        break;
      }
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buf.byteLength) {
        throw new ComfyUIAdapterError('COMFYUI_INVALID_RESPONSE', 'Truncated JPEG marker segment.', { retryable: false });
      }
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.byteLength) {
        throw new ComfyUIAdapterError('COMFYUI_INVALID_RESPONSE', 'Malformed or truncated JPEG segment.', { retryable: false });
      }

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (segLen < 7) {
          throw new ComfyUIAdapterError('COMFYUI_INVALID_RESPONSE', 'Malformed JPEG SOF segment.', { retryable: false });
        }
        height = buf.readUInt16BE(offset + 3);
        width = buf.readUInt16BE(offset + 5);
        sawSof = true;
      }
      if (marker === 0xda) {
        // Start of Scan: check trailing EOI at end of buffer
        sawEoi = buf[buf.byteLength - 2] === 0xff && buf[buf.byteLength - 1] === 0xd9;
        break;
      }
      offset += segLen;
    }

    if (!sawSof || !sawEoi) {
      throw new ComfyUIAdapterError(
        'COMFYUI_INVALID_RESPONSE',
        'Incomplete or truncated JPEG structure (missing SOF or EOI).',
        { retryable: false }
      );
    }
    assertDimensions(width, height, 'JPEG');
    assertExtensionMatches('jpeg');
    return { format: 'jpeg', width, height };
  }

  // 3. WebP structural validation (RIFF + WEBP + VP8/VP8L/VP8X dimensions)
  const isWebp =
    buf.byteLength >= 30 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (isWebp) {
    const riffSize = buf.readUInt32LE(4);
    if (riffSize + 8 > buf.byteLength) {
      throw new ComfyUIAdapterError('COMFYUI_INVALID_RESPONSE', 'Truncated WebP RIFF container.', { retryable: false });
    }
    const chunkTag = buf.subarray(12, 16).toString('ascii');
    let width = 0;
    let height = 0;
    if (chunkTag === 'VP8X' && buf.byteLength >= 30) {
      width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    } else if (chunkTag === 'VP8L' && buf.byteLength >= 25 && buf[20] === 0x2f) {
      const b1 = buf[21];
      const b2 = buf[22];
      const b3 = buf[23];
      const b4 = buf[24];
      width = 1 + (((b2 & 0x3f) << 8) | b1);
      height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
    } else if (chunkTag === 'VP8 ' && buf.byteLength >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = buf.readUInt16LE(26) & 0x3fff;
      height = buf.readUInt16LE(28) & 0x3fff;
    } else {
      throw new ComfyUIAdapterError('COMFYUI_INVALID_RESPONSE', 'Unsupported or malformed WebP bitstream.', { retryable: false });
    }
    assertDimensions(width, height, 'WebP');
    assertExtensionMatches('webp');
    return { format: 'webp', width, height };
  }

  throw new ComfyUIAdapterError(
    'COMFYUI_INVALID_RESPONSE',
    'ComfyUI output file failed image decoding validation (expected valid PNG, JPEG, or WebP).',
    { retryable: false }
  );
}

import http from 'node:http';
import type { CapabilityService, AuravoCapabilities } from './capability_service.js';
import type { ResourceCoordinator } from '../coordinator/coordinator.js';
import { checkPiperAvailability } from '../providers/piper_tts.js';

export type ExecutionProfileId = 'ESSENTIAL' | 'LIGHTWEIGHT' | 'BALANCED' | 'ADVANCED';

export type PlannedOperationId =
  | 'project_editing'
  | 'project_export'
  | 'storyboard'
  | 'narration_script'
  | 'narration_audio'
  | 'character_portrait_image'
  | 'motion_generation'
  | 'video_rendering';

export type PlanDecisionStatus =
  | 'SUPPORTED'
  | 'SUPPORTED_WITH_LIMITATIONS'
  | 'QUEUED_OR_BUSY'
  | 'FALLBACK_AVAILABLE'
  | 'PREPARATION_ONLY'
  | 'UNAVAILABLE_WITH_ALTERNATIVE'
  | 'UNSUPPORTED';

export interface ProviderReadiness {
  ollamaAvailable: boolean;
  ollamaModels: string[];
  piperAvailable: boolean;
  piperVoiceCount: number;
  comfyuiSdxlReady: boolean;
  ffmpegAvailable: boolean;
  ragAvailable: boolean;
  coordinatorBusy: boolean;
  activeWorkload: string | null;
  queueDepth: number;
  freeDiskBytes: number | null;
  hasSaveDiskSpace: boolean;
  hasMediaDiskSpace: boolean;
}

export interface ExecutionPlanDecision {
  operation: string;
  status: PlanDecisionStatus;
  strategy: string;
  activeProfile: ExecutionProfileId;
  requiredCapability: string;
  canRunNow: boolean;
  hasFallback: boolean;
  canPrepareNowAndGenerateLater: boolean;
  explanation: string;
  alternativeWorkflow?: string;
  resourceLimitation?: string;
  missingComponent?: string;
}

export interface AdaptiveWorkspaceSummary {
  activeProfile: ExecutionProfileId;
  profileLabel: string;
  profileDescription: string;
  storageReadyForSave: boolean;
  storageReadyForExport: boolean;
  readyCapabilities: Array<{ id: string; label: string; status: PlanDecisionStatus; summary: string }>;
  limitedOrDeferredCapabilities: Array<{
    id: string;
    label: string;
    status: PlanDecisionStatus;
    reason: string;
    alternative: string;
    canPrepareNow: boolean;
  }>;
  plans: Record<PlannedOperationId, ExecutionPlanDecision>;
}

export interface AdaptivePlannerDeps {
  capabilityService: CapabilityService;
  coordinator?: ResourceCoordinator;
  ollamaProbe?: () => Promise<{ available: boolean; models: string[] }>;
  piperProbe?: () => { available: boolean; voiceCount: number };
  ragProbe?: () => boolean;
}

function defaultOllamaProbe(timeoutMs = 800): Promise<{ available: boolean; models: string[] }> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: '127.0.0.1',
        port: 11434,
        path: '/api/tags',
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          if ((res.statusCode || 500) >= 200 && (res.statusCode || 500) < 300) {
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              const models = Array.isArray(parsed?.models)
                ? parsed.models.map((m: any) => String(m?.name || m?.model || '')).filter(Boolean)
                : [];
              resolve({ available: true, models });
              return;
            } catch {
              resolve({ available: false, models: [] });
              return;
            }
          }
          resolve({ available: false, models: [] });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ available: false, models: [] });
    });
    req.on('error', () => resolve({ available: false, models: [] }));
  });
}

const MB = 1024 * 1024;
const GB = 1024 * MB;
export const MIN_SAVE_DISK_BYTES = 50 * MB;
export const MIN_MEDIA_DISK_BYTES = 1 * GB;

export class AdaptiveExecutionPlanner {
  constructor(private readonly deps: AdaptivePlannerDeps) {}

  async probeReadiness(refreshCapabilities = false): Promise<{
    capabilities: AuravoCapabilities;
    readiness: ProviderReadiness;
    activeProfile: ExecutionProfileId;
  }> {
    const [capabilities, ollama] = await Promise.all([
      this.deps.capabilityService.getCapabilities(refreshCapabilities),
      this.deps.ollamaProbe ? this.deps.ollamaProbe() : defaultOllamaProbe(),
    ]);

    const piper = this.deps.piperProbe
      ? this.deps.piperProbe()
      : (() => {
          const p = checkPiperAvailability();
          return { available: p.available, voiceCount: p.installedVoices.length };
        })();

    const snap = this.deps.coordinator?.getSnapshot();
    const sdxlStatus = capabilities.features?.localSdxlPortraitGeneration?.status;
    const comfyuiSdxlReady = sdxlStatus === 'AVAILABLE';
    const ffmpegAvailable = Boolean(capabilities.host?.ffmpegAvailable);
    const ragAvailable = this.deps.ragProbe ? this.deps.ragProbe() : true;
    const freeDiskBytes = capabilities.host?.freeDiskBytes ?? null;

    const hasSaveDiskSpace = freeDiskBytes === null || freeDiskBytes >= MIN_SAVE_DISK_BYTES;
    const hasMediaDiskSpace = freeDiskBytes === null || freeDiskBytes >= MIN_MEDIA_DISK_BYTES;

    const readiness: ProviderReadiness = {
      // Do not infer usability merely because provider process responds: require at least one installed model
      ollamaAvailable: ollama.available && ollama.models.length > 0,
      ollamaModels: ollama.models,
      piperAvailable: piper.available && piper.voiceCount > 0,
      piperVoiceCount: piper.voiceCount,
      comfyuiSdxlReady,
      ffmpegAvailable,
      ragAvailable,
      coordinatorBusy: Boolean(snap?.activeReservation),
      activeWorkload: snap?.activeReservation?.resourceType || null,
      queueDepth: snap?.queue.length ?? 0,
      freeDiskBytes,
      hasSaveDiskSpace,
      hasMediaDiskSpace,
    };

    const activeProfile = this.selectProfile(capabilities, readiness);
    return { capabilities, readiness, activeProfile };
  }

  /**
   * Capability-driven profile selection (no arbitrary 32 GB RAM threshold).
   */
  selectProfile(capabilities: AuravoCapabilities, readiness: ProviderReadiness): ExecutionProfileId {
    const availableRam = capabilities.host?.availableRamBytes;
    const hasHealthyMemory =
      availableRam === null || availableRam === undefined || availableRam >= 2 * GB;
    const videoReady =
      readiness.ffmpegAvailable &&
      (capabilities.features?.videoExport?.status === 'AVAILABLE' ||
        capabilities.features?.kineticPortraiture?.status === 'AVAILABLE');

    if (
      readiness.comfyuiSdxlReady &&
      readiness.ollamaAvailable &&
      readiness.piperAvailable &&
      videoReady &&
      readiness.hasMediaDiskSpace &&
      hasHealthyMemory
    ) {
      return 'ADVANCED';
    }

    if (
      readiness.comfyuiSdxlReady &&
      readiness.hasMediaDiskSpace &&
      (readiness.ollamaAvailable || readiness.piperAvailable || videoReady)
    ) {
      return 'BALANCED';
    }

    if ((readiness.ollamaAvailable || readiness.piperAvailable) && readiness.hasMediaDiskSpace) {
      return 'LIGHTWEIGHT';
    }

    return 'ESSENTIAL';
  }

  private normalizeOperation(operation: string): PlannedOperationId | string {
    if (operation === 'project_authoring') return 'project_editing';
    if (operation === 'motion_animation') return 'motion_generation';
    if (operation === 'video_render') return 'video_rendering';
    return operation;
  }

  planOperation(
    rawOperation: PlannedOperationId | string,
    state: { capabilities: AuravoCapabilities; readiness: ProviderReadiness; activeProfile: ExecutionProfileId },
    opts?: { requestedModel?: string }
  ): ExecutionPlanDecision {
    const operation = this.normalizeOperation(rawOperation);
    const { capabilities, readiness, activeProfile } = state;

    switch (operation) {
      case 'project_editing': {
        if (!readiness.hasSaveDiskSpace) {
          return {
            operation,
            status: 'SUPPORTED_WITH_LIMITATIONS',
            strategy: 'SESSION_EDIT_LOW_DISK',
            activeProfile,
            requiredCapability: 'Local storage space',
            canRunNow: true,
            hasFallback: true,
            canPrepareNowAndGenerateLater: false,
            resourceLimitation: 'Free storage space is too low to safely save changes.',
            explanation: 'You can continue editing in this session, but saving to your library requires freeing local storage space first.',
            alternativeWorkflow: 'Free up local storage space before saving your project.',
          };
        }
        return {
          operation,
          status: 'SUPPORTED',
          strategy: 'DIRECT_WORKSPACE',
          activeProfile,
          requiredCapability: 'Workspace editor',
          canRunNow: true,
          hasFallback: false,
          canPrepareNowAndGenerateLater: true,
          explanation: 'Story briefs, script editing, character bios, scene plans, and subtitle editing are ready.',
        };
      }

      case 'project_export': {
        if (!readiness.hasSaveDiskSpace) {
          return {
            operation,
            status: 'UNAVAILABLE_WITH_ALTERNATIVE',
            strategy: 'FREE_STORAGE_REQUIRED',
            activeProfile,
            requiredCapability: 'Writable storage space',
            canRunNow: false,
            hasFallback: false,
            canPrepareNowAndGenerateLater: true,
            resourceLimitation: 'Insufficient free storage space for safe package export.',
            missingComponent: 'Available storage space',
            explanation: 'Project package export is blocked because available storage space is too low to write a complete package safely.',
            alternativeWorkflow: 'Free up local storage space and retry export; your existing saved project remains intact.',
          };
        }
        return {
          operation,
          status: 'SUPPORTED',
          strategy: 'PORTABLE_PACKAGE_EXPORT',
          activeProfile,
          requiredCapability: 'Workspace storage',
          canRunNow: true,
          hasFallback: false,
          canPrepareNowAndGenerateLater: true,
          explanation: 'Portable project package export is ready (exports scripts, scenes, metadata, and logical asset references).',
        };
      }

      case 'storyboard':
        return {
          operation,
          status: readiness.comfyuiSdxlReady ? 'SUPPORTED' : 'PREPARATION_ONLY',
          strategy: readiness.comfyuiSdxlReady ? 'STORYBOARD_WITH_IMAGES' : 'TEXT_STORYBOARD_PLACEHOLDERS',
          activeProfile,
          requiredCapability: 'Scene & shot planning',
          canRunNow: true,
          hasFallback: true,
          canPrepareNowAndGenerateLater: true,
          explanation: readiness.comfyuiSdxlReady
            ? 'Scene planning, shot lists, and storyboard image generation are ready.'
            : 'Scene descriptions, shot lists, and visual placeholders can be prepared now; final images can be generated later on a capable device.',
          alternativeWorkflow: 'Write scene descriptions, shot notes, and visual prompts as placeholders.',
        };

      case 'narration_script': {
        const model = opts?.requestedModel || process.env.AURAVO_OLLAMA_MODEL || 'qwen2.5:1.5b';
        const modelReady =
          readiness.ollamaAvailable &&
          readiness.ollamaModels.some((m) => m === model || m.startsWith(model.split(':')[0]));

        if (readiness.ollamaAvailable && modelReady) {
          if (readiness.coordinatorBusy) {
            return {
              operation,
              status: 'QUEUED_OR_BUSY',
              strategy: 'WAIT_FOR_RESOURCE',
              activeProfile,
              requiredCapability: 'Local AI text assistant',
              canRunNow: false,
              hasFallback: true,
              canPrepareNowAndGenerateLater: true,
              resourceLimitation: 'Another creative task is currently active.',
              explanation: 'Another creative task is currently running. Your script request can wait or use a starter draft.',
              alternativeWorkflow: 'Use a clearly labeled starter draft and edit directly in Narration Studio.',
            };
          }
          return {
            operation,
            status: 'SUPPORTED',
            strategy: 'LOCAL_OLLAMA_LLM',
            activeProfile,
            requiredCapability: 'Local AI text assistant',
            canRunNow: true,
            hasFallback: true,
            canPrepareNowAndGenerateLater: true,
            explanation: readiness.ragAvailable
              ? 'Local AI script writer and saved project knowledge are ready.'
              : 'Local AI script writer is ready (running without saved knowledge).',
          };
        }

        return {
          operation,
          status: 'FALLBACK_AVAILABLE',
          strategy: 'DETERMINISTIC_FALLBACK',
          activeProfile,
          requiredCapability: 'Local AI text assistant',
          canRunNow: true,
          hasFallback: true,
          canPrepareNowAndGenerateLater: true,
          missingComponent: 'Local AI text assistant',
          explanation: 'Local AI text generation is unavailable on this device right now. A clearly labeled deterministic starter draft is available for manual editing.',
          alternativeWorkflow: 'Use the starter draft or write your script directly, then save your project.',
        };
      }

      case 'narration_audio': {
        if (!readiness.piperAvailable || !readiness.ffmpegAvailable) {
          return {
            operation,
            status: 'UNAVAILABLE_WITH_ALTERNATIVE',
            strategy: 'SAVE_SCRIPT_AND_SUBTITLES_LATER',
            activeProfile,
            requiredCapability: 'Offline voice pack & audio processor',
            canRunNow: false,
            hasFallback: false,
            canPrepareNowAndGenerateLater: true,
            missingComponent: !readiness.piperAvailable ? 'Offline voice pack' : 'Audio processor',
            explanation: 'Spoken audio synthesis is unavailable because the required offline voice pack or audio processor is not ready. You can still write, edit, and save your script.',
            alternativeWorkflow: 'Prepare and save your script now, then generate spoken audio when the voice pack is available.',
          };
        }
        if (readiness.coordinatorBusy) {
          return {
            operation,
            status: 'QUEUED_OR_BUSY',
            strategy: 'WAIT_FOR_RESOURCE',
            activeProfile,
            requiredCapability: 'Offline voice pack',
            canRunNow: false,
            hasFallback: false,
            canPrepareNowAndGenerateLater: true,
            resourceLimitation: 'Another generation task is currently running.',
            explanation: 'Audio synthesis is temporarily busy and will run once the active task finishes.',
            alternativeWorkflow: 'Continue refining your script while waiting.',
          };
        }
        return {
          operation,
          status: 'SUPPORTED',
          strategy: 'LOCAL_PIPER_TTS',
          activeProfile,
          requiredCapability: 'Offline voice pack & audio processor',
          canRunNow: true,
          hasFallback: false,
          canPrepareNowAndGenerateLater: true,
          explanation: 'Offline spoken audio synthesis and subtitle timing are ready on this device.',
        };
      }

      case 'character_portrait_image': {
        if (readiness.comfyuiSdxlReady) {
          if (readiness.coordinatorBusy) {
            return {
              operation,
              status: 'QUEUED_OR_BUSY',
              strategy: 'WAIT_FOR_RESOURCE',
              activeProfile,
              requiredCapability: 'Local portrait image studio',
              canRunNow: false,
              hasFallback: true,
              canPrepareNowAndGenerateLater: true,
              resourceLimitation: 'Another generation task is currently running.',
              explanation: 'Portrait generation is queued until the active task completes.',
              alternativeWorkflow: 'Prepare character bios and storyboard placeholders while waiting.',
            };
          }
          return {
            operation,
            status: 'SUPPORTED',
            strategy: 'LOCAL_COMFYUI_SDXL',
            activeProfile,
            requiredCapability: 'Local portrait image studio',
            canRunNow: true,
            hasFallback: true,
            canPrepareNowAndGenerateLater: true,
            explanation: 'Local high-resolution portrait generation is ready on this device.',
          };
        }

        return {
          operation,
          status: 'UNAVAILABLE_WITH_ALTERNATIVE',
          strategy: 'VECTOR_OR_STORYBOARD_PLACEHOLDER',
          activeProfile,
          requiredCapability: 'Local portrait image studio',
          canRunNow: false,
          hasFallback: true,
          canPrepareNowAndGenerateLater: true,
          missingComponent: 'Local image generation studio',
          explanation: 'Photorealistic image generation is unavailable on this device. You can prepare character descriptions, vector previews, and storyboard placeholders now and generate images later on a capable device.',
          alternativeWorkflow: 'Save character biography, visual prompt, and storyboard placeholder in your project.',
        };
      }

      case 'motion_generation':
      case 'video_rendering': {
        const videoOk =
          readiness.ffmpegAvailable &&
          (capabilities.features?.videoExport?.status === 'AVAILABLE' ||
            capabilities.features?.kineticPortraiture?.status === 'AVAILABLE');
        if (!videoOk) {
          return {
            operation,
            status: 'UNAVAILABLE_WITH_ALTERNATIVE',
            strategy: 'STORYBOARD_AND_SCRIPT_EXPORT',
            activeProfile,
            requiredCapability: 'Video export engine',
            canRunNow: false,
            hasFallback: false,
            canPrepareNowAndGenerateLater: true,
            missingComponent: 'Video export engine',
            explanation: 'Video rendering is unavailable on this device right now. You can still plan scenes, shot lists, and scripts and export your project.',
            alternativeWorkflow: 'Prepare scene descriptions and shot plans now for later rendering.',
          };
        }
        if (readiness.coordinatorBusy) {
          return {
            operation,
            status: 'QUEUED_OR_BUSY',
            strategy: 'WAIT_FOR_RESOURCE',
            activeProfile,
            requiredCapability: 'Video export engine',
            canRunNow: false,
            hasFallback: false,
            canPrepareNowAndGenerateLater: true,
            resourceLimitation: 'Another generation task is currently running.',
            explanation: 'Video export will run once the active task finishes.',
          };
        }
        return {
          operation,
          status: 'SUPPORTED',
          strategy: 'LOCAL_FFMPEG_RENDER',
          activeProfile,
          requiredCapability: 'Video export engine',
          canRunNow: true,
          hasFallback: false,
          canPrepareNowAndGenerateLater: true,
          explanation: 'Scene composition and MP4 video export are ready on this device.',
        };
      }

      default:
        return {
          operation,
          status: 'UNSUPPORTED',
          strategy: 'NONE',
          activeProfile,
          requiredCapability: 'Unknown',
          canRunNow: false,
          hasFallback: false,
          canPrepareNowAndGenerateLater: false,
          explanation: `The operation "${operation}" is not supported.`,
        };
    }
  }

  async getWorkspaceSummary(refreshCapabilities = false): Promise<AdaptiveWorkspaceSummary> {
    const state = await this.probeReadiness(refreshCapabilities);
    const ops: PlannedOperationId[] = [
      'project_editing',
      'project_export',
      'storyboard',
      'narration_script',
      'narration_audio',
      'character_portrait_image',
      'motion_generation',
      'video_rendering',
    ];

    const plans = {} as Record<PlannedOperationId, ExecutionPlanDecision>;
    for (const op of ops) {
      plans[op] = this.planOperation(op, state);
    }

    const profileDescriptions: Record<ExecutionProfileId, { label: string; desc: string }> = {
      ESSENTIAL: {
        label: 'Essential',
        desc: 'Text-first creative workspace for stories, scripts, character bios, scene plans, shot lists, and subtitles.',
      },
      LIGHTWEIGHT: {
        label: 'Lightweight',
        desc: 'Includes Essential tools plus available lightweight narration or offline voice capabilities on this device.',
      },
      BALANCED: {
        label: 'Balanced',
        desc: 'Includes local portrait image generation alongside narration and video workflows.',
      },
      ADVANCED: {
        label: 'Advanced',
        desc: 'All local creative workflows (text, voice, portrait image generation, and video export) are verified and ready.',
      },
    };

    const readyCapabilities: AdaptiveWorkspaceSummary['readyCapabilities'] = [];
    const limitedOrDeferredCapabilities: AdaptiveWorkspaceSummary['limitedOrDeferredCapabilities'] = [];

    const labels: Record<PlannedOperationId, string> = {
      project_editing: 'Story, Script & Character Editing',
      project_export: 'Portable Project Package Export',
      storyboard: 'Scene & Storyboard Planning',
      narration_script: 'AI Narration Script Writer',
      narration_audio: 'Offline Spoken Audio & Subtitles',
      character_portrait_image: 'Photorealistic Portrait Generation',
      motion_generation: 'Motion & Camera Animation',
      video_rendering: 'Video Composition & Export',
    };

    for (const op of ops) {
      const p = plans[op];
      if (p.status === 'SUPPORTED') {
        readyCapabilities.push({ id: op, label: labels[op], status: p.status, summary: p.explanation });
      } else {
        limitedOrDeferredCapabilities.push({
          id: op,
          label: labels[op],
          status: p.status,
          reason: p.explanation,
          alternative: p.alternativeWorkflow || 'Prepare your project details now and run this step later.',
          canPrepareNow: p.canPrepareNowAndGenerateLater,
        });
      }
    }

    return {
      activeProfile: state.activeProfile,
      profileLabel: profileDescriptions[state.activeProfile].label,
      profileDescription: profileDescriptions[state.activeProfile].desc,
      storageReadyForSave: state.readiness.hasSaveDiskSpace,
      storageReadyForExport: state.readiness.hasSaveDiskSpace,
      readyCapabilities,
      limitedOrDeferredCapabilities,
      plans,
    };
  }
}

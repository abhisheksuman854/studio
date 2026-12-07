import { execFile } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import { promisify } from 'node:util';
import type { ResourceCoordinator } from '../coordinator/coordinator.js';
import { measureLiveHostMetrics } from '../runtime/resource_admission.js';

const execFileAsync = promisify(execFile);

export type NarrationExecutionMode = 'LOW_RESOURCE' | 'BALANCED' | 'HIGH_CAPABILITY';

export type NarrationAdmissionState =
  | 'READY'
  | 'READY_WITH_REDUCED_CONTEXT'
  | 'WAITING_FOR_RESOURCES'
  | 'MODEL_NOT_INSTALLED'
  | 'LANGUAGE_NOT_VERIFIED'
  | 'RESOURCE_UNAVAILABLE';

export type MemoryPressureLevel = 'NORMAL' | 'WARN' | 'CRITICAL' | 'UNKNOWN';

export interface AdaptiveNarrationPolicy {
  mode: NarrationExecutionMode;
  admissionState: NarrationAdmissionState;
  admitLocalLlm: boolean;
  admissionBlockReason: string | null;
  userFriendlySummary: string;
  reason: string;
  modelName: string;
  modelInstalled: boolean | null;
  memoryPressure: MemoryPressureLevel;
  estimatedModelFootprintMB: number;
  estimatedKvCacheMB: number;
  numCtx: number;
  maxPromptChars: number;
  maxRetries: number;
  allowSecondPassRefinement: boolean;
  singleTaskOnly: boolean;
  repeatPenalty: number;
  temperature: number;
  timeoutMs: number;
  hostSnapshot: {
    totalRamMB: number;
    availableRamMB: number | null;
    freeDiskMB: number | null;
    concurrentTasks: number;
  };
}

const MB = 1024 * 1024;

export function estimateModelMemoryMB(modelName: string, numCtx: number): {
  modelFootprintMB: number;
  kvCacheMB: number;
} {
  const lower = modelName.toLowerCase();
  let baseWeightsMB = 1100; // qwen2.5:1.5b Q4_K_M (~986 MB file -> ~1.3 GB resident)
  if (lower.includes('3b')) baseWeightsMB = 2200;
  else if (lower.includes('7b') || lower.includes('8b')) baseWeightsMB = 5200;
  else if (lower.includes('14b')) baseWeightsMB = 9500;
  else if (lower.includes('0.5b')) baseWeightsMB = 550;

  const kvCacheMB = Math.round((numCtx / 1024) * 140);
  return {
    modelFootprintMB: Math.round(baseWeightsMB * 1.2),
    kvCacheMB,
  };
}

export async function probeMacMemoryPressure(): Promise<MemoryPressureLevel> {
  if (process.platform !== 'darwin') return 'UNKNOWN';
  try {
    const { stdout } = await execFileAsync('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], {
      timeout: 800,
    });
    const lvl = Number(stdout.trim());
    if (lvl === 1) return 'NORMAL';
    if (lvl === 2) return 'WARN';
    if (lvl >= 4) return 'CRITICAL';
    return lvl === 0 ? 'NORMAL' : 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

export async function probeInstalledOllamaModels(timeoutMs = 800): Promise<{
  reachable: boolean;
  models: string[];
}> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 11434,
        path: '/api/tags',
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const names = Array.isArray(parsed?.models)
              ? parsed.models.map((m: any) => String(m?.name || '')).filter(Boolean)
              : [];
            resolve({ reachable: res.statusCode === 200, models: names });
          } catch {
            resolve({ reachable: false, models: [] });
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ reachable: false, models: [] });
    });
    req.on('error', () => resolve({ reachable: false, models: [] }));
    req.end();
  });
}

export function selectNarrationExecutionPolicy(params: {
  modelName: string;
  totalRamBytes: number;
  availableRamBytes: number | null;
  freeDiskBytes: number | null;
  concurrentWorkloads?: number;
  memoryPressure?: MemoryPressureLevel;
  ollamaReachable?: boolean;
  installedOllamaModels?: string[];
  languageCode?: string;
  languageScriptStatus?: string;
}): AdaptiveNarrationPolicy {
  const totalRamMB = Math.round(params.totalRamBytes / MB);
  const availableRamMB = params.availableRamBytes !== null ? Math.round(params.availableRamBytes / MB) : null;
  const freeDiskMB = params.freeDiskBytes !== null ? Math.round(params.freeDiskBytes / MB) : null;
  const concurrent = params.concurrentWorkloads ?? 0;
  const pressure = params.memoryPressure ?? 'UNKNOWN';

  // Determine execution mode from available RAM + total hardware
  let mode: NarrationExecutionMode = 'BALANCED';
  let numCtx = 2560;
  let maxPromptChars = 4500;
  let maxRetries = 1;
  let allowSecondPassRefinement = true;
  let repeatPenalty = 1.13;
  let temperature = 0.48;
  let timeoutMs = 90_000;

  if (totalRamMB <= 9216 || (availableRamMB !== null && availableRamMB < 3500) || concurrent > 0) {
    mode = 'LOW_RESOURCE';
    numCtx = 1536;
    maxPromptChars = 2400;
    maxRetries = 1;
    allowSecondPassRefinement = false;
    repeatPenalty = 1.15;
    temperature = 0.45;
    timeoutMs = 90_000;
  } else if (totalRamMB >= 16384 && (availableRamMB === null || availableRamMB >= 7500)) {
    mode = 'HIGH_CAPABILITY';
    numCtx = 4096;
    maxPromptChars = 8000;
    maxRetries = 2;
    allowSecondPassRefinement = true;
    repeatPenalty = 1.12;
    temperature = 0.5;
    timeoutMs = 120_000;
  }

  const est = estimateModelMemoryMB(params.modelName, numCtx);
  const minSafeAvailableRamMB = 700;
  const minSafeFreeDiskMB = 512;

  const modelInstalled =
    params.installedOllamaModels !== undefined
      ? params.installedOllamaModels.some(
          (m) => m === params.modelName || m.startsWith(`${params.modelName}:`),
        )
      : null;

  let admissionState: NarrationAdmissionState =
    mode === 'LOW_RESOURCE' ? 'READY_WITH_REDUCED_CONTEXT' : 'READY';
  let admitLocalLlm = true;
  let admissionBlockReason: string | null = null;
  let userFriendlySummary =
    mode === 'LOW_RESOURCE'
      ? 'Ready with reduced context for smooth performance on standard hardware.'
      : 'Ready for local narration generation.';

  if (params.ollamaReachable === false) {
    admissionState = 'RESOURCE_UNAVAILABLE';
    admitLocalLlm = false;
    admissionBlockReason =
      'Local AI service (Ollama) is currently offline. You can write or paste your own script, save projects, and use installed TTS voices.';
    userFriendlySummary = admissionBlockReason;
  } else if (modelInstalled === false) {
    admissionState = 'MODEL_NOT_INSTALLED';
    admitLocalLlm = false;
    admissionBlockReason = `Model "${params.modelName}" is not installed locally. You can still write or edit scripts manually and use available TTS voices.`;
    userFriendlySummary = admissionBlockReason;
  } else if (concurrent > 0) {
    admissionState = 'WAITING_FOR_RESOURCES';
    admitLocalLlm = false;
    admissionBlockReason =
      'Another local AI task is currently running. Your draft and manual editing remain available while waiting.';
    userFriendlySummary = admissionBlockReason;
  } else if (
    pressure === 'CRITICAL' ||
    (availableRamMB !== null && availableRamMB < minSafeAvailableRamMB)
  ) {
    admissionState = 'WAITING_FOR_RESOURCES';
    admitLocalLlm = false;
    admissionBlockReason =
      'Local AI generation is paused right now to keep your device responsive. You can write or paste your own script, save projects, and run TTS.';
    userFriendlySummary = admissionBlockReason;
  } else if (freeDiskMB !== null && freeDiskMB < minSafeFreeDiskMB) {
    admissionState = 'RESOURCE_UNAVAILABLE';
    admitLocalLlm = false;
    admissionBlockReason =
      'Available storage is too low for temporary generation files. Manual script editing and saved projects remain available.';
    userFriendlySummary = admissionBlockReason;
  } else if (params.languageScriptStatus === 'NOT_IMPLEMENTED') {
    admissionState = 'RESOURCE_UNAVAILABLE';
    admitLocalLlm = false;
    admissionBlockReason = `Automated script generation is not implemented for "${params.languageCode || 'this language'}". Manual script writing and saving remain available.`;
    userFriendlySummary = admissionBlockReason;
  } else if (params.languageScriptStatus === 'SCRIPT_GENERATION_UNVERIFIED') {
    admissionState = 'LANGUAGE_NOT_VERIFIED';
    admitLocalLlm = true; // Experimental generation allowed if user initiates, but UI/validator never certifies it
    userFriendlySummary =
      'Experimental: automated generation for this language is unverified and may fail quality checks. Manual script writing and saving are fully supported.';
  }

  return {
    mode,
    admissionState,
    admitLocalLlm,
    admissionBlockReason,
    userFriendlySummary,
    reason:
      admissionBlockReason ||
      (mode === 'LOW_RESOURCE'
        ? `Using bounded single-task LOW_RESOURCE mode (numCtx=${numCtx}, est. ${est.modelFootprintMB + est.kvCacheMB} MB).`
        : `Using ${mode} mode (numCtx=${numCtx}).`),
    modelName: params.modelName,
    modelInstalled,
    memoryPressure: pressure,
    estimatedModelFootprintMB: est.modelFootprintMB,
    estimatedKvCacheMB: est.kvCacheMB,
    numCtx,
    maxPromptChars,
    maxRetries,
    allowSecondPassRefinement,
    singleTaskOnly: true,
    repeatPenalty,
    temperature,
    timeoutMs,
    hostSnapshot: {
      totalRamMB,
      availableRamMB,
      freeDiskMB,
      concurrentTasks: concurrent,
    },
  };
}

export async function getLiveAdaptiveNarrationPolicy(
  modelName: string,
  options?: {
    coordinator?: ResourceCoordinator;
    languageCode?: string;
    languageScriptStatus?: string;
    probeOllama?: boolean;
  },
): Promise<AdaptiveNarrationPolicy> {
  const [metrics, pressure, ollamaProbe] = await Promise.all([
    measureLiveHostMetrics().catch(() => ({
      totalRamBytes: os.totalmem(),
      availableRamBytes: os.freemem(),
      freeDiskBytes: null,
    })),
    probeMacMemoryPressure(),
    options?.probeOllama === false
      ? Promise.resolve({ reachable: true, models: [modelName] })
      : probeInstalledOllamaModels(800),
  ]);

  let concurrentWorkloads = 0;
  if (options?.coordinator) {
    try {
      const snap = options.coordinator.getSnapshot();
      if (snap.coordinatorState !== 'IDLE') concurrentWorkloads = 1;
    } catch {}
  }

  return selectNarrationExecutionPolicy({
    modelName,
    totalRamBytes: metrics.totalRamBytes,
    availableRamBytes: metrics.availableRamBytes,
    freeDiskBytes: metrics.freeDiskBytes,
    concurrentWorkloads,
    memoryPressure: pressure,
    ollamaReachable: ollamaProbe.reachable,
    installedOllamaModels: ollamaProbe.models,
    languageCode: options?.languageCode,
    languageScriptStatus: options?.languageScriptStatus,
  });
}

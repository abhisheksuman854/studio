import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { ResourceType } from '../coordinator/types.js';

const execFileAsync = promisify(execFile);

export type StructuredResourceErrorCode =
  | 'INSUFFICIENT_HARDWARE'
  | 'TEMPORARY_RESOURCE_PRESSURE'
  | 'MISSING_DEPENDENCY'
  | 'MISSING_MODEL'
  | 'UNVERIFIED_PROVENANCE'
  | 'LICENCE_RESTRICTED'
  | 'RUNTIME_EXECUTION_FAILURE'
  | 'RESERVATION_FAILED'
  | 'JOB_CANCELLED'
  | 'JOB_TIMEOUT'
  | 'TERMINATION_UNCONFIRMED';

export class ResourceAdmissionError extends Error {
  public readonly code: StructuredResourceErrorCode;
  public readonly retryable: boolean;

  constructor(code: StructuredResourceErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'ResourceAdmissionError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface WorkloadProfile {
  id: string;
  resourceType: ResourceType;
  minTotalRamMB: number;
  estimatedPeakRamMB: number;
  estimatedDiskMB: number;
}

export const WORKLOAD_PROFILES: Record<string, WorkloadProfile> = {
  SDXL: {
    id: 'SDXL',
    resourceType: 'SDXL',
    minTotalRamMB: 12288,
    estimatedPeakRamMB: 6144,
    estimatedDiskMB: 512,
  },
  SDXL_IPADAPTER: {
    id: 'SDXL_IPADAPTER',
    resourceType: 'SDXL',
    minTotalRamMB: 12288,
    estimatedPeakRamMB: 6144,
    estimatedDiskMB: 512,
  },
  MOTION_2D: {
    id: 'MOTION_2D',
    resourceType: 'CPU_VIDEO_RENDER',
    minTotalRamMB: 4096,
    estimatedPeakRamMB: 768,
    estimatedDiskMB: 256,
  },
  KINETIC_VIDEO: {
    id: 'KINETIC_VIDEO',
    resourceType: 'CPU_VIDEO_RENDER',
    minTotalRamMB: 4096,
    estimatedPeakRamMB: 512,
    estimatedDiskMB: 512,
  },
  VIDEO_COMPOSE: {
    id: 'VIDEO_COMPOSE',
    resourceType: 'CPU_VIDEO_RENDER',
    minTotalRamMB: 4096,
    estimatedPeakRamMB: 512,
    estimatedDiskMB: 512,
  },
  LIVING_CHARACTER_2D: {
    id: 'LIVING_CHARACTER_2D',
    resourceType: 'CPU_VIDEO_RENDER',
    minTotalRamMB: 4096,
    estimatedPeakRamMB: 1024,
    estimatedDiskMB: 256,
  },
};

export interface AdmissionHostMetrics {
  totalRamBytes: number;
  availableRamBytes: number | null;
  freeDiskBytes: number | null;
}

export interface AdmissionOptions {
  hostMetrics?: AdmissionHostMetrics;
  memorySafetyMultiplier?: number;
  osReserveMB?: number;
  enforceHeadroom?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const MB = 1024 * 1024;

export const DEFAULT_MEMORY_SAFETY_MULTIPLIER = 1.25;
export const DEFAULT_OS_RESERVE_MB = 256;

export function getRequiredMemoryHeadroomBytes(
  profile: WorkloadProfile,
  memorySafetyMultiplier = DEFAULT_MEMORY_SAFETY_MULTIPLIER,
  osReserveMB = DEFAULT_OS_RESERVE_MB,
): number {
  const requiredMB = profile.estimatedPeakRamMB * memorySafetyMultiplier + osReserveMB;
  return Math.round(requiredMB * MB);
}

export async function measureLiveHostMetrics(): Promise<AdmissionHostMetrics> {
  const totalRamBytes = os.totalmem();
  let availableRamBytes: number | null = os.freemem();

  if (process.platform === 'darwin') {
    try {
      const { stdout: vmOut } = await execFileAsync('vm_stat', [], { timeout: 1000 });
      const pageSizeMatch = /page size of (\d+) bytes/i.exec(vmOut);
      const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 16384;
      const getPages = (label: string) => {
        const m = new RegExp(`Pages ${label}:\\s+(\\d+)\\.`, 'i').exec(vmOut);
        return m ? Number(m[1]) : 0;
      };
      // Conservative estimate: free + speculative + 75% of inactive (not all inactive pages are immediately reclaimable).
      const availPages = getPages('free') + getPages('speculative') + Math.floor(getPages('inactive') * 0.75);
      if (availPages > 0) {
        availableRamBytes = availPages * pageSize;
      }
    } catch {
      // fallback to os.freemem()
    }
  }
  // Note: Linux and Windows fall back to os.freemem(); not physically validated on those OSes.

  let freeDiskBytes: number | null = null;
  try {
    const storageDir = path.resolve('./data/storage');
    const target = fs.existsSync(storageDir) ? storageDir : process.cwd();
    const st = fs.statfsSync(target);
    freeDiskBytes = Number(st.bavail) * Number(st.bsize);
  } catch {
    freeDiskBytes = null;
  }

  return { totalRamBytes, availableRamBytes, freeDiskBytes };
}

export async function withResourceAdmission<T>(
  coordinator: any,
  profile: WorkloadProfile,
  ownerId: string,
  work: () => Promise<T>,
  options: AdmissionOptions = {},
): Promise<T> {
  if (options.signal?.aborted) {
    throw new ResourceAdmissionError('JOB_CANCELLED', `${profile.id} aborted before admission.`, false);
  }

  const metrics = options.hostMetrics ?? (await measureLiveHostMetrics());
  const multiplier = options.memorySafetyMultiplier ?? 1.25;
  const osReserveMB = options.osReserveMB ?? 256;

  // 1. Static hardware floor
  if (metrics.totalRamBytes < profile.minTotalRamMB * MB) {
    throw new ResourceAdmissionError(
      'INSUFFICIENT_HARDWARE',
      `${profile.id} requires at least ${profile.minTotalRamMB} MB total RAM (host has ${Math.round(metrics.totalRamBytes / MB)} MB).`,
      false,
    );
  }

  // 2. Dynamic memory & disk headroom
  if (options.enforceHeadroom) {
    const requiredAvailableMB = profile.estimatedPeakRamMB * multiplier + osReserveMB;
    if (metrics.availableRamBytes !== null && metrics.availableRamBytes < requiredAvailableMB * MB) {
      throw new ResourceAdmissionError(
        'TEMPORARY_RESOURCE_PRESSURE',
        `Insufficient available memory for ${profile.id}: need ~${Math.round(requiredAvailableMB)} MB, ~${Math.round(metrics.availableRamBytes / MB)} MB available.`,
        true,
      );
    }
    const requiredDiskMB = profile.estimatedDiskMB * 2;
    if (metrics.freeDiskBytes !== null && metrics.freeDiskBytes < requiredDiskMB * MB) {
      throw new ResourceAdmissionError(
        'TEMPORARY_RESOURCE_PRESSURE',
        `Insufficient free disk space for ${profile.id}: need ~${requiredDiskMB} MB, ~${Math.round(metrics.freeDiskBytes / MB)} MB free.`,
        true,
      );
    }
  }

  // 3. Acquire coordinator reservation if coordinator supports acquire()
  let reservation: { id?: string; release?: () => Promise<any> } | null = null;
  if (coordinator && typeof coordinator.acquire === 'function') {
    try {
      reservation = await coordinator.acquire(profile.resourceType, ownerId, {
        timeoutMs: options.timeoutMs ?? 60_000,
        metadata: { workload: profile.id },
      });
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (msg.includes('CANCEL')) {
        throw new ResourceAdmissionError('JOB_CANCELLED', msg, false);
      }
      if (msg.includes('TIMEOUT') || msg.includes('timed out')) {
        throw new ResourceAdmissionError('JOB_TIMEOUT', msg, true);
      }
      throw new ResourceAdmissionError('RESERVATION_FAILED', msg, true);
    }
  }

  // 4. Execute workload with guaranteed reservation release (unless child termination is unconfirmed)
  let terminationUnconfirmed = false;
  try {
    return await work();
  } catch (err: any) {
    if (err?.code === 'TERMINATION_UNCONFIRMED') {
      terminationUnconfirmed = true;
    }
    throw err;
  } finally {
    if (!terminationUnconfirmed) {
      if (reservation && typeof reservation.release === 'function') {
        try {
          await reservation.release();
        } catch {
          // coordinator handles recovery if release fails
        }
      } else if (reservation?.id && coordinator && typeof coordinator.release === 'function') {
        try {
          await coordinator.release(reservation.id, ownerId);
        } catch {
          // ignore
        }
      }
    }
  }
}

export interface ManagedChildOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  killGraceMs?: number;
  sigkillConfirmMs?: number;
  signal?: AbortSignal;
  spawnFn?: typeof spawn;
  useProcessGroup?: boolean;
}

export interface ManagedChildResult {
  code: number | null;
  stdout: string;
  stderr: string;
  escalatedToSigkill: boolean;
}

function signalManagedProcess(child: ChildProcess, sig: NodeJS.Signals, useProcessGroup: boolean): void {
  if (useProcessGroup && process.platform !== 'win32' && typeof child.pid === 'number' && child.pid > 0) {
    try {
      process.kill(-child.pid, sig);
      return;
    } catch {
      // fall through to direct child.kill if process group no longer exists
    }
  }
  try {
    child.kill(sig);
  } catch {
    // ignore if already exited
  }
}

/**
 * Spawns a child process with bounded timeout, AbortSignal cancellation,
 * graceful SIGTERM -> SIGKILL escalation, confirmed close after SIGKILL,
 * POSIX process-group signaling, and single-settlement guarantees.
 */
export function runManagedChildProcess(
  command: string,
  args: string[],
  options: ManagedChildOptions = {},
): Promise<ManagedChildResult> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const killGraceMs = options.killGraceMs ?? 1500;
  const sigkillConfirmMs = options.sigkillConfirmMs ?? 1500;
  const spawnImpl = options.spawnFn ?? spawn;
  const useProcessGroup = options.useProcessGroup ?? (process.platform !== 'win32' && !options.spawnFn);

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      return reject(new ResourceAdmissionError('JOB_CANCELLED', 'Child process cancelled before start.', false));
    }

    let child: ChildProcess;
    try {
      child = spawnImpl(command, args, {
        cwd: options.cwd ?? process.cwd(),
        env: options.env ?? process.env,
        ...(useProcessGroup ? { detached: true } : {}),
      });
    } catch (err: any) {
      return reject(new ResourceAdmissionError('RUNTIME_EXECUTION_FAILURE', `Spawn failed: ${err?.message || err}`, false));
    }

    let settled = false;
    let stdout = '';
    let stderr = '';
    let escalatedToSigkill = false;
    let terminationReason: { code: 'JOB_TIMEOUT' | 'JOB_CANCELLED'; msg: string } | null = null;
    let killTimer: NodeJS.Timeout | null = null;
    let postKillTimer: NodeJS.Timeout | null = null;
    let timeoutTimer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      if (postKillTimer) clearTimeout(postKillTimer);
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const terminateChild = (reasonCode: 'JOB_TIMEOUT' | 'JOB_CANCELLED', msg: string) => {
      if (settled || terminationReason) return;
      terminationReason = { code: reasonCode, msg };
      signalManagedProcess(child, 'SIGTERM', useProcessGroup);
      killTimer = setTimeout(() => {
        if (settled) return;
        escalatedToSigkill = true;
        signalManagedProcess(child, 'SIGKILL', useProcessGroup);
        // Await confirmed 'close' event after SIGKILL before settling
        postKillTimer = setTimeout(() => {
          settle(() =>
            reject(
              new ResourceAdmissionError(
                'TERMINATION_UNCONFIRMED',
                `${msg} (process did not confirm exit within ${sigkillConfirmMs}ms after SIGKILL)`,
                false,
              ),
            ),
          );
        }, sigkillConfirmMs);
      }, killGraceMs);
    };

    const onAbort = () => {
      terminateChild('JOB_CANCELLED', `Process "${command}" was cancelled.`);
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    timeoutTimer = setTimeout(() => {
      terminateChild('JOB_TIMEOUT', `Process "${command}" timed out after ${timeoutMs}ms.`);
    }, timeoutMs);

    child.stdout?.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr?.on('data', (d) => {
      stderr += d.toString();
    });

    child.on('error', (err) => {
      settle(() =>
        reject(new ResourceAdmissionError('RUNTIME_EXECUTION_FAILURE', `Child process error: ${err.message}`, false)),
      );
    });

    child.on('close', (code, signal) => {
      if (terminationReason) {
        const { code: rCode, msg } = terminationReason;
        settle(() => reject(new ResourceAdmissionError(rCode, msg, rCode === 'JOB_TIMEOUT')));
        return;
      }
      if (options.signal?.aborted) {
        settle(() => reject(new ResourceAdmissionError('JOB_CANCELLED', `Process "${command}" cancelled (${signal || code}).`, false)));
        return;
      }
      if (code !== 0) {
        settle(() =>
          reject(
            new ResourceAdmissionError(
              'RUNTIME_EXECUTION_FAILURE',
              `Process "${command}" exited with code ${code}: ${stderr.slice(0, 500)}`,
              false,
            ),
          ),
        );
        return;
      }
      settle(() => resolve({ code, stdout, stderr, escalatedToSigkill }));
    });
  });
}

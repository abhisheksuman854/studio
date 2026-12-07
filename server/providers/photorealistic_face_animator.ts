import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Character Animation Foundation — Phase 1
 *
 * Provider boundary for genuine photorealistic eye gaze and facial performance.
 *
 * Non-negotiable policy:
 * - Never draw artificial eyelids over eyes, squeeze/scale eye regions, or paste moving pupils.
 * - Never use vector/SVG/cartoon placeholders or claim 2D warps are photorealistic.
 * - Never silently fall back to legacy 2D grid_sample or FFmpeg zoompan when photorealistic
 *   animation is requested.
 * - Exclude all non-commercial / InsightFace-dependent pipelines (InsightFace, IP-Adapter-FaceID,
 *   InstantID, PuLID, PhotoMaker, FLUX.1-dev, SDXL-Turbo).
 */

export const FORBIDDEN_NON_COMMERCIAL_DEPENDENCIES = [
  'insightface',
  'ip-adapter-faceid',
  'instantid',
  'pulid',
  'photomaker',
  'flux.1-dev',
  'sdxl-turbo',
] as const;

export const MIN_PHOTOREALISTIC_RAM_BYTES = 16 * 1024 * 1024 * 1024; // 16 GB unified memory

export interface EyeGazeControl {
  /** Normalized horizontal gaze: -1.0 (character's left) to +1.0 (character's right). */
  horizontal: number;
  /** Normalized vertical gaze: -1.0 (down) to +1.0 (up). */
  vertical: number;
}

export interface EyelidControl {
  /** Left upper eyelid descent: 0.0 (open) to 1.0 (closed). */
  leftUpper: number;
  /** Right upper eyelid descent: 0.0 (open) to 1.0 (closed). */
  rightUpper: number;
  /** Left lower eyelid subtle engagement: 0.0 (relaxed) to 1.0 (raised). */
  leftLower: number;
  /** Right lower eyelid subtle engagement: 0.0 (relaxed) to 1.0 (raised). */
  rightLower: number;
}

export interface BlinkControl {
  /** Left eye blink closure: 0.0 (open) to 1.0 (closed). */
  left: number;
  /** Right eye blink closure: 0.0 (open) to 1.0 (closed). */
  right: number;
  /** Use anatomically asymmetric fast-close / smooth-reopen timing curve. */
  naturalCurve: boolean;
}

export type PhotorealisticExpressionPreset =
  | 'neutral'
  | 'gentle_smile'
  | 'happy'
  | 'surprised'
  | 'thinking'
  | 'soft_warmth';

export interface ExpressionControl {
  preset: PhotorealisticExpressionPreset;
  /** Expression intensity: 0.0 to 1.5. */
  intensity: number;
}

export interface HeadMovementControl {
  /** Head yaw in degrees (-25 to +25). */
  yawDeg: number;
  /** Head pitch in degrees (-20 to +20). */
  pitchDeg: number;
  /** Head roll/tilt in degrees (-15 to +15). */
  rollDeg: number;
}

export interface FacialPerformanceFrameControls {
  eyeGaze: EyeGazeControl;
  eyelid: EyelidControl;
  blink: BlinkControl;
  expression: ExpressionControl;
  headMovement: HeadMovementControl;
}

export interface FacialPerformanceKeyframe extends FacialPerformanceFrameControls {
  /** Time offset in seconds (0 <= timeSec <= durationSec). */
  timeSec: number;
  /** Human-readable phase label for inspection and UI timeline. */
  phase: string;
}

export interface FacialPerformanceSpec {
  title: string;
  durationSec: number;
  fps: number;
  preserveIdentity: true;
  keyframes: FacialPerformanceKeyframe[];
}

export type PhotorealisticProviderAvailabilityStatus =
  | 'AVAILABLE'
  | 'UNAVAILABLE_HARDWARE'
  | 'NOT_IMPLEMENTED'
  | 'UNAVAILABLE_MODEL'
  | 'UNAVAILABLE_LICENCE';

export interface PhotorealisticProviderStatus {
  available: boolean;
  status: PhotorealisticProviderAvailabilityStatus;
  providerId: string;
  isPhotorealistic: true;
  licenceStatus: 'COMMERCIAL_CLEARED' | 'UNCONFIGURED' | 'RESTRICTED';
  blockerReason: string | null;
  hostRamBytes: number;
  minRequiredRamBytes: number;
  forbiddenDependenciesExcluded: readonly string[];
}

export interface PhotorealisticPreviewRequest {
  sourceImagePath: string;
  controls: FacialPerformanceFrameControls;
  outputPath?: string;
}

export interface PhotorealisticPerformanceRequest {
  sourceImagePath: string;
  spec: FacialPerformanceSpec;
  outputVideoPath?: string;
}

export interface PhotorealisticRenderResult {
  providerId: string;
  isPhotorealistic: true;
  outputPath: string;
  relativeUrl: string;
  durationSec?: number;
  fps?: number;
  frameCount?: number;
}

export class PhotorealisticProviderUnavailableError extends Error {
  public readonly status: PhotorealisticProviderAvailabilityStatus;
  public readonly providerStatus: PhotorealisticProviderStatus;

  constructor(providerStatus: PhotorealisticProviderStatus) {
    super(
      providerStatus.blockerReason ||
        `Photorealistic facial animation provider unavailable (${providerStatus.status}).`,
    );
    this.name = 'PhotorealisticProviderUnavailableError';
    this.status = providerStatus.status;
    this.providerStatus = providerStatus;
  }
}

export interface IPhotorealisticFaceAnimatorProvider {
  readonly providerId: string;
  probeAvailability(hostMetrics?: {
    totalRamBytes?: number;
    cudaAvailable?: boolean;
  }): PhotorealisticProviderStatus;
  renderPreviewFrame(req: PhotorealisticPreviewRequest): Promise<PhotorealisticRenderResult>;
  renderPerformance(req: PhotorealisticPerformanceRequest): Promise<PhotorealisticRenderResult>;
}

/**
 * Clamp a numeric value cleanly into [min, max].
 */
export function clampControl(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Normalize and bound separated facial performance controls.
 */
export function normalizeFrameControls(
  input: Partial<FacialPerformanceFrameControls> = {},
): FacialPerformanceFrameControls {
  return {
    eyeGaze: {
      horizontal: clampControl(input.eyeGaze?.horizontal ?? 0, -1, 1),
      vertical: clampControl(input.eyeGaze?.vertical ?? 0, -1, 1),
    },
    eyelid: {
      leftUpper: clampControl(input.eyelid?.leftUpper ?? 0, 0, 1),
      rightUpper: clampControl(input.eyelid?.rightUpper ?? 0, 0, 1),
      leftLower: clampControl(input.eyelid?.leftLower ?? 0, 0, 1),
      rightLower: clampControl(input.eyelid?.rightLower ?? 0, 0, 1),
    },
    blink: {
      left: clampControl(input.blink?.left ?? 0, 0, 1),
      right: clampControl(input.blink?.right ?? 0, 0, 1),
      naturalCurve: input.blink?.naturalCurve ?? true,
    },
    expression: {
      preset: input.expression?.preset ?? 'neutral',
      intensity: clampControl(input.expression?.intensity ?? 0, 0, 1.5),
    },
    headMovement: {
      yawDeg: clampControl(input.headMovement?.yawDeg ?? 0, -25, 25),
      pitchDeg: clampControl(input.headMovement?.pitchDeg ?? 0, -20, 20),
      rollDeg: clampControl(input.headMovement?.rollDeg ?? 0, -15, 15),
    },
  };
}

/**
 * Build the Phase 1 10-second, 7-phase photorealistic eye gaze and facial performance spec:
 * 1. Natural forward gaze
 * 2. Smooth gaze shift towards the left
 * 3. Smooth gaze shift towards the right
 * 4. Return to forward gaze
 * 5. Anatomically natural blink
 * 6. Subtle expression change
 * 7. Return to neutral expression
 */
export function buildDefaultTenSecondPerformanceSpec(fps = 30): FacialPerformanceSpec {
  const kf = (
    timeSec: number,
    phase: string,
    overrides: Partial<FacialPerformanceFrameControls> = {},
  ): FacialPerformanceKeyframe => ({
    timeSec,
    phase,
    ...normalizeFrameControls(overrides),
  });

  return {
    title: 'Phase 1 — 10s Photorealistic Eye Gaze & Facial Performance',
    durationSec: 10.0,
    fps,
    preserveIdentity: true,
    keyframes: [
      kf(0.0, '1. Natural forward gaze (start)'),
      kf(1.2, '1. Natural forward gaze (hold)'),
      kf(2.0, '2. Smooth gaze shift left', {
        eyeGaze: { horizontal: -0.65, vertical: 0.02 },
        headMovement: { yawDeg: -2.0, pitchDeg: 0, rollDeg: 0 },
      }),
      kf(2.8, '2. Gaze hold left', {
        eyeGaze: { horizontal: -0.65, vertical: 0.02 },
        headMovement: { yawDeg: -2.0, pitchDeg: 0, rollDeg: 0 },
      }),
      kf(3.6, '3. Smooth gaze shift right', {
        eyeGaze: { horizontal: 0.65, vertical: 0.02 },
        headMovement: { yawDeg: 2.0, pitchDeg: 0, rollDeg: 0 },
      }),
      kf(4.4, '3. Gaze hold right', {
        eyeGaze: { horizontal: 0.65, vertical: 0.02 },
        headMovement: { yawDeg: 2.0, pitchDeg: 0, rollDeg: 0 },
      }),
      kf(5.1, '4. Return to forward gaze', {
        eyeGaze: { horizontal: 0, vertical: 0 },
        headMovement: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
      }),
      kf(5.6, '5. Pre-blink steady gaze'),
      kf(5.72, '5. Anatomically natural blink (peak closure)', {
        blink: { left: 1.0, right: 1.0, naturalCurve: true },
        eyelid: { leftUpper: 1.0, rightUpper: 1.0, leftLower: 0.18, rightLower: 0.18 },
      }),
      kf(5.95, '5. Natural blink reopen complete'),
      kf(6.3, '6. Subtle expression change (onset)', {
        expression: { preset: 'gentle_smile', intensity: 0.25 },
        eyelid: { leftUpper: 0, rightUpper: 0, leftLower: 0.12, rightLower: 0.12 },
      }),
      kf(7.4, '6. Subtle expression hold', {
        expression: { preset: 'gentle_smile', intensity: 0.45 },
        eyelid: { leftUpper: 0, rightUpper: 0, leftLower: 0.18, rightLower: 0.18 },
        headMovement: { yawDeg: 0, pitchDeg: 1.5, rollDeg: 1.0 },
      }),
      kf(8.4, '7. Return to neutral expression (release)', {
        expression: { preset: 'gentle_smile', intensity: 0.15 },
      }),
      kf(10.0, '7. Neutral expression & forward gaze (end)'),
    ],
  };
}

/**
 * Cosine smoothstep interpolation for temporal consistency across frames.
 */
export function smoothstep01(t: number): number {
  const c = clampControl(t, 0, 1);
  return 0.5 - 0.5 * Math.cos(Math.PI * c);
}

/**
 * Validate timeline monotonicity and temporal consistency bounds.
 */
export function validatePerformanceTimeline(spec: FacialPerformanceSpec): {
  valid: boolean;
  totalFrames: number;
  errors: string[];
} {
  const errors: string[] = [];
  if (spec.durationSec <= 0 || spec.durationSec > 30) {
    errors.push(`Invalid durationSec: ${spec.durationSec} (must be > 0 and <= 30)`);
  }
  if (!Number.isInteger(spec.fps) || spec.fps < 15 || spec.fps > 60) {
    errors.push(`Invalid fps: ${spec.fps} (must be integer in 15..60)`);
  }
  if (!Array.isArray(spec.keyframes) || spec.keyframes.length < 2) {
    errors.push('Performance timeline requires at least 2 keyframes');
  } else {
    let prevTime = -Infinity;
    for (let i = 0; i < spec.keyframes.length; i++) {
      const kf = spec.keyframes[i];
      if (kf.timeSec < 0 || kf.timeSec > spec.durationSec) {
        errors.push(`Keyframe ${i} timeSec=${kf.timeSec} outside [0, ${spec.durationSec}]`);
      }
      if (kf.timeSec <= prevTime) {
        errors.push(`Keyframe ${i} timeSec=${kf.timeSec} is not strictly increasing (prev=${prevTime})`);
      }
      prevTime = kf.timeSec;
    }
  }
  return {
    valid: errors.length === 0,
    totalFrames: Math.max(0, Math.round(spec.durationSec * spec.fps)),
    errors,
  };
}

/**
 * Default Fail-Closed Neural Portrait Animation Provider.
 *
 * Detects hardware/model/licence readiness honestly. Never silently substitutes
 * 2D grid_sample warps, eyelid overlays, or FFmpeg zoompan.
 */
export class FailClosedPhotorealisticFaceProvider implements IPhotorealisticFaceAnimatorProvider {
  public readonly providerId = 'neural_portrait_unconfigured';

  probeAvailability(hostMetrics?: {
    totalRamBytes?: number;
    cudaAvailable?: boolean;
  }): PhotorealisticProviderStatus {
    const totalRamBytes = hostMetrics?.totalRamBytes ?? os.totalmem();
    const cudaAvailable = hostMetrics?.cudaAvailable ?? false;

    if (totalRamBytes < MIN_PHOTOREALISTIC_RAM_BYTES && !cudaAvailable) {
      const ramGb = (totalRamBytes / (1024 * 1024 * 1024)).toFixed(1);
      return {
        available: false,
        status: 'UNAVAILABLE_HARDWARE',
        providerId: this.providerId,
        isPhotorealistic: true,
        licenceStatus: 'UNCONFIGURED',
        blockerReason: `Host has ${ramGb} GB unified memory without CUDA; photorealistic neural portrait animation requires >= 16 GB unified memory (or >= 8 GB CUDA VRAM). Legacy 2D warp is excluded by policy.`,
        hostRamBytes: totalRamBytes,
        minRequiredRamBytes: MIN_PHOTOREALISTIC_RAM_BYTES,
        forbiddenDependenciesExcluded: FORBIDDEN_NON_COMMERCIAL_DEPENDENCIES,
      };
    }

    return {
      available: false,
      status: 'NOT_IMPLEMENTED',
      providerId: this.providerId,
      isPhotorealistic: true,
      licenceStatus: 'UNCONFIGURED',
      blockerReason:
        'No commercially cleared local neural portrait animation model (free of InsightFace/non-commercial weights) is installed and verified yet.',
      hostRamBytes: totalRamBytes,
      minRequiredRamBytes: MIN_PHOTOREALISTIC_RAM_BYTES,
      forbiddenDependenciesExcluded: FORBIDDEN_NON_COMMERCIAL_DEPENDENCIES,
    };
  }

  async renderPreviewFrame(req: PhotorealisticPreviewRequest): Promise<PhotorealisticRenderResult> {
    if (!fs.existsSync(req.sourceImagePath)) {
      throw new Error(`Source character image not found: ${path.basename(req.sourceImagePath)}`);
    }
    const status = this.probeAvailability();
    throw new PhotorealisticProviderUnavailableError(status);
  }

  async renderPerformance(req: PhotorealisticPerformanceRequest): Promise<PhotorealisticRenderResult> {
    if (!fs.existsSync(req.sourceImagePath)) {
      throw new Error(`Source character image not found: ${path.basename(req.sourceImagePath)}`);
    }
    const validation = validatePerformanceTimeline(req.spec);
    if (!validation.valid) {
      throw new Error(`Invalid performance timeline: ${validation.errors.join('; ')}`);
    }
    const status = this.probeAvailability();
    throw new PhotorealisticProviderUnavailableError(status);
  }
}

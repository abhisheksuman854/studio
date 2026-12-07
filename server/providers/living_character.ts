import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type { DB } from '../db.js';
import { resolveDiskPath } from './kinetic_portraiture.js';
import { resolvePythonRuntime } from '../runtime/python_runtime.js';
import { withResourceAdmission, WORKLOAD_PROFILES, runManagedChildProcess } from '../runtime/resource_admission.js';

export interface FacialLandmarks {
  detected: boolean;
  imageWidth: number;
  imageHeight: number;
  boundingBox: number[];
  leftEye: { x: number; y: number }[];
  rightEye: { x: number; y: number }[];
  leftPupil?: { x: number; y: number };
  rightPupil?: { x: number; y: number };
  outerLips: { x: number; y: number }[];
  innerLips: { x: number; y: number }[];
  leftEyebrow: { x: number; y: number }[];
  rightEyebrow: { x: number; y: number }[];
  faceContour: { x: number; y: number }[];
}

export const LIVING_BEHAVIORS = [
  { id: 'neutral', label: 'Neutral Rest', description: 'Calm resting baseline with natural respiration micro-drift' },
  { id: 'blink', label: 'Natural Blink', description: 'Smooth intermittent eye blinking with rolling eyelid descent' },
  { id: 'look_left', label: 'Look Left', description: 'Attentive eye glance to the left with rigid iris translation' },
  { id: 'look_right', label: 'Look Right', description: 'Attentive eye glance to the right with rigid iris translation' },
  { id: 'look_up', label: 'Look Up', description: 'Subtle upward glance within physiological eye bounds' },
  { id: 'look_down', label: 'Look Down', description: 'Gentle downward glance within anatomical aperture' },
  { id: 'gentle_smile', label: 'Gentle Smile', description: 'Warm natural parabolic lip curve with volumetric cheek lift' },
  { id: 'happy', label: 'Happy / Delighted', description: 'Warm smile with subtle Duchenne lower eyelid engagement' },
  { id: 'surprised', label: 'Surprised', description: 'Elevated eyebrows, slightly widened eye aperture, soft jaw opening' },
  { id: 'thinking', label: 'Thinking', description: 'Asymmetric eyebrow raise, slight upward-left glance and thoughtful pose' },
  { id: 'cohesive_sequence', label: 'Full Cohesive Sequence', description: 'Multi-action narrative sequence: idle -> blink -> glance -> smile -> return' },
];

export const LIVING_EXPRESSIONS = [
  { id: 'neutral', label: 'Neutral Rest', description: 'Calm resting baseline with zero facial distortion' },
  { id: 'gentle_smile', label: 'Gentle Smile', description: 'Subtle mouth corner elevation and warm cheek engagement' },
  { id: 'happy', label: 'Happy / Delighted', description: 'Warm open expression with eye narrowing and cheek lift' },
  { id: 'surprised', label: 'Surprised', description: 'Elevated eyebrows, slightly widened eye aperture and open mouth' },
  { id: 'thinking', label: 'Thinking', description: 'Asymmetric eyebrow raise, subtle lip compression and glancing gaze' },
];

export const LIVING_GAZE_PRESETS = [
  { id: 'center', label: 'Center (Forward)', x: 0.0, y: 0.0 },
  { id: 'look_left', label: 'Glance Left', x: -0.75, y: -0.1 },
  { id: 'look_right', label: 'Glance Right', x: 0.75, y: -0.1 },
  { id: 'look_up', label: 'Look Up', x: 0.0, y: -0.6 },
  { id: 'look_down', label: 'Look Down', x: 0.0, y: 0.6 },
];

export const LIVING_HEAD_PRESETS = [
  { id: 'subtle_breathing', label: 'Subtle Respiration Drift', amplitudePx: 1.8, periodSec: 3.5 },
  { id: 'active_listening', label: 'Active Listening Micro-tilt', amplitudePx: 2.2, tiltDeg: 0.35 },
  { id: 'still', label: 'Still Baseline', amplitudePx: 0.0, periodSec: 0.0 },
];

export class LivingCharacterProvider {
  public readonly isPhotorealistic = false as const;
  public readonly qualityTier = 'LEGACY_EXPERIMENTAL_2D' as const;
  private db: DB;
  private coordinator?: any;
  private pythonPath: string;
  private scriptPath: string;
  private storageDir: string;

  constructor(db: DB, coordinator?: any) {
    this.db = db;
    this.coordinator = coordinator;
    
    const envBin = process.env.AURAVO_PYTHON_BIN?.trim();
    this.pythonPath = envBin || 'python3';
    this.scriptPath = path.resolve(process.cwd(), 'server', 'scripts', 'generate_facial_motion.py');
    this.storageDir = path.resolve(process.cwd(), 'data', 'storage', 'living');
    fs.mkdirSync(this.storageDir, { recursive: true });
  }

  private async getResolvedPython(): Promise<string> {
    const res = await resolvePythonRuntime({ requiredModules: ['torch', 'PIL', 'numpy'] });
    return res.executablePath || this.pythonPath;
  }

  /**
   * Extract facial landmarks for any character image
   */
  async detectLandmarks(imageDiskPath: string): Promise<FacialLandmarks> {
    const binPath = path.resolve(process.cwd(), 'server', 'bin', 'detect_face_landmarks');
    if (!fs.existsSync(binPath)) {
      throw new Error(`Landmark detector binary not found at ${binPath}`);
    }

    const res = await runManagedChildProcess(binPath, [imageDiskPath], { timeoutMs: 15_000 });
    const idx = res.stdout.indexOf('{');
    if (idx === -1) {
      throw new Error(`Invalid landmark output: ${res.stdout}`);
    }
    return JSON.parse(res.stdout.slice(idx));
  }

  /**
   * Render a single preview frame with specific facial deformations
   */
  async renderPreviewFrame(options: {
    imageDiskPath: string;
    blinkL?: number;
    blinkR?: number;
    gazeX?: number;
    gazeY?: number;
    expression?: string;
    exprIntensity?: number;
    headX?: number;
    headY?: number;
    headTiltDeg?: number;
  }): Promise<{ imagePath: string; relativeUrl: string }> {
    const frameId = `living_frame_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.png`;
    const outputPath = path.join(this.storageDir, frameId);

    const pyCode = `
import sys
from PIL import Image
from server.scripts.generate_facial_motion import LivingCharacterEngine

engine = LivingCharacterEngine("${options.imageDiskPath}")
img = engine.render_frame(
    blink_l=${options.blinkL || 0.0},
    blink_r=${options.blinkR || 0.0},
    gaze_x=${options.gazeX || 0.0},
    gaze_y=${options.gazeY || 0.0},
    expression="${options.expression || 'neutral'}",
    expr_intensity=${options.exprIntensity ?? 1.0},
    head_x=${options.headX || 0.0},
    head_y=${options.headY || 0.0},
    head_tilt_deg=${options.headTiltDeg || 0.0}
)
img.save("${outputPath}", "PNG")
print("OK")
`;

    const pyBin = await this.getResolvedPython();
    return withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.LIVING_CHARACTER_2D,
      `living_preview_${Date.now()}`,
      async () => {
        await runManagedChildProcess(pyBin, ['-c', pyCode], {
          cwd: process.cwd(),
          timeoutMs: 30_000,
        });
        if (!fs.existsSync(outputPath)) {
          throw new Error('Render frame failed: output image was not created');
        }
        return {
          imagePath: outputPath,
          relativeUrl: `/data/storage/living/${frameId}`,
        };
      },
      { enforceHeadroom: true },
    );
  }

  /**
   * Render a complete living interaction sequence to MP4
   */
  async renderSequence(options: {
    imageDiskPath: string;
    durationSec?: number;
    fps?: number;
    outputFileName?: string;
  }): Promise<{
    mp4Path: string;
    relativeUrl: string;
    durationSec: number;
    fps: number;
    sha256: string;
  }> {
    const duration = options.durationSec || 6.0;
    const fps = options.fps || 30;
    const fileName = options.outputFileName || `living_seq_${Date.now()}.mp4`;
    const mp4Path = path.join(this.storageDir, fileName);
    const tempFramesDir = path.join(this.storageDir, `frames_${Date.now()}`);

    const args = [
      this.scriptPath,
      '--image', options.imageDiskPath,
      '--action', 'render_sequence',
      '--output_dir', tempFramesDir,
      '--duration', duration.toString(),
      '--fps', fps.toString(),
    ];

    const pyBin = await this.getResolvedPython();
    return withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.LIVING_CHARACTER_2D,
      `living_seq_${Date.now()}`,
      async () => {
        try {
          await runManagedChildProcess(pyBin, args, {
            cwd: process.cwd(),
            timeoutMs: 180_000,
          });
          const expectedMp4 = path.join(tempFramesDir, 'sprint6_0_exported_living_character.mp4');
          if (!fs.existsSync(expectedMp4)) {
            throw new Error('Sequence generation failed: output MP4 missing');
          }
          fs.renameSync(expectedMp4, mp4Path);
          const hash = crypto.createHash('sha256');
          hash.update(fs.readFileSync(mp4Path));
          const sha256 = hash.digest('hex');
          return {
            mp4Path,
            relativeUrl: `/data/storage/living/${fileName}`,
            durationSec: duration,
            fps,
            sha256,
          };
        } finally {
          try {
            if (fs.existsSync(tempFramesDir)) {
              fs.rmSync(tempFramesDir, { recursive: true, force: true });
            }
          } catch (_) {}
        }
      },
      { enforceHeadroom: true },
    );
  }

  /**
   * List all saved living character clips for a character owned by the user
   */
  listLivingClips(characterId: number, userId: number): any[] {
    const char = this.db.prepare('SELECT id FROM characters WHERE id=? AND ownerId=?').get(characterId, userId);
    if (!char) {
      throw new Error('Character not found or not owned by user');
    }
    const rows = this.db.prepare(`
      SELECT * FROM character_animations
      WHERE characterId=? AND ownerId=? AND preset='living_character'
      ORDER BY id DESC
    `).all(characterId, userId) as any[];

    return rows.map((r) => {
      let meta: any = {};
      try { meta = JSON.parse(r.metadata || '{}'); } catch (_) {}
      return {
        id: r.id,
        characterId: r.characterId,
        title: r.title,
        behavior: meta.behavior || 'neutral',
        intensity: meta.intensity ?? 1.0,
        durationSec: r.durationSec,
        fps: r.fps,
        width: r.width,
        height: r.height,
        videoUrl: r.videoUrl,
        thumbnailUrl: r.thumbnailUrl,
        sha256: r.sha256,
        createdAt: r.createdAt,
      };
    });
  }

  /**
   * Generate an articulated living character clip and store as a reusable animation asset
   */
  async generateLivingClip(options: {
    characterId: number;
    userId: number;
    behavior: string;
    intensity?: number;
    durationSec?: number;
    fps?: number;
    force?: boolean;
  }): Promise<{
    animationId: number;
    videoUrl: string;
    thumbnailUrl: string;
    durationSec: number;
    fps: number;
    width: number;
    height: number;
    sha256: string;
    behavior: string;
    intensity: number;
    reused: boolean;
  }> {
    const { characterId, userId, behavior } = options;
    const intensity = options.intensity ?? 1.0;
    const duration = Math.max(1.0, Math.min(10.0, options.durationSec || 2.5));
    const fps = options.fps || 30;

    // Validate behavior
    const validBehavior = LIVING_BEHAVIORS.find((b) => b.id === behavior);
    if (!validBehavior) {
      throw new Error(`Unsupported living character behavior: ${behavior}`);
    }

    // Verify character ownership
    const character = this.db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any;
    if (!character) {
      throw new Error('Character not found or not owned by user');
    }

    const refImage = character.referenceImage;
    const imageDiskPath = resolveDiskPath(refImage);
    if (!fs.existsSync(imageDiskPath)) {
      throw new Error(`Character reference image not found on disk: ${refImage}`);
    }

    const sourceImageSha256 = crypto.createHash('sha256').update(fs.readFileSync(imageDiskPath)).digest('hex');

    // Deduplication check: check if an identical clip already exists and is valid on disk
    if (!options.force) {
      const existing = this.db.prepare(`
        SELECT * FROM character_animations
        WHERE characterId=? AND ownerId=? AND preset='living_character'
        ORDER BY id DESC
      `).all(characterId, userId) as any[];

      for (const row of existing) {
        try {
          const m = JSON.parse(row.metadata || '{}');
          if (
            m.behavior === behavior &&
            Math.abs((m.intensity ?? 1.0) - intensity) < 0.05 &&
            Math.abs(row.durationSec - duration) < 0.1 &&
            m.sourceImage === refImage &&
            m.sourceImageSha256 === sourceImageSha256 &&
            m.version === 'sprint_6_1_4'
          ) {
            const diskVideo = resolveDiskPath(row.videoUrl);
            if (fs.existsSync(diskVideo)) {
              return {
                animationId: row.id,
                videoUrl: row.videoUrl,
                thumbnailUrl: row.thumbnailUrl || '',
                durationSec: row.durationSec,
                fps: row.fps,
                width: row.width,
                height: row.height,
                sha256: row.sha256,
                behavior,
                intensity,
                reused: true,
                cached: true,
              };
            }
          }
        } catch (_) {}
      }
    }

    // Generate new living character clip
    const timestamp = Date.now();
    const clipFileName = `living_clip_${characterId}_${behavior}_${timestamp}.mp4`;
    const thumbFileName = `living_thumb_${characterId}_${behavior}_${timestamp}.png`;
    const finalMp4Path = path.join(this.storageDir, clipFileName);
    const finalThumbPath = path.join(this.storageDir, thumbFileName);
    const tempFramesDir = path.join(this.storageDir, `frames_clip_${timestamp}`);

    const args = [
      this.scriptPath,
      '--image', imageDiskPath,
      '--action', 'render_clip',
      '--behavior', behavior,
      '--intensity', intensity.toString(),
      '--duration', duration.toString(),
      '--fps', fps.toString(),
      '--output_dir', tempFramesDir,
      '--output_clip', finalMp4Path,
    ];

    const pyBin = await this.getResolvedPython();
    await withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.LIVING_CHARACTER_2D,
      `living_clip_${characterId}_${Date.now()}`,
      async () => {
        try {
          await runManagedChildProcess(pyBin, args, { cwd: process.cwd(), timeoutMs: 180_000 });
          if (!fs.existsSync(finalMp4Path)) {
            throw new Error('Clip generation failed: output MP4 missing');
          }
        } finally {
          try { fs.rmSync(tempFramesDir, { recursive: true, force: true }); } catch (_) {}
        }
      },
      { enforceHeadroom: true },
    );

    // Extract thumbnail at ~0.5s or frame 0
    try {
      await runManagedChildProcess('ffmpeg', [
        '-y',
        '-ss', Math.min(0.5, duration / 2.0).toString(),
        '-i', finalMp4Path,
        '-vframes', '1',
        finalThumbPath,
      ], { timeoutMs: 15_000 });
    } catch (_) {}

    // SHA-256 and file size
    const hash = crypto.createHash('sha256');
    const fileBytes = fs.readFileSync(finalMp4Path);
    hash.update(fileBytes);
    const sha256 = hash.digest('hex');
    const fileSize = fileBytes.length;

    // Get dimensions from source portrait
    let width = 1024;
    let height = 1024;
    try {
      const probeRes = spawn('ffprobe', [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height',
        '-of', 'json',
        finalMp4Path,
      ]);
      let stdout = '';
      probeRes.stdout.on('data', (d) => { stdout += d.toString(); });
      await new Promise((r) => probeRes.on('close', r));
      const pData = JSON.parse(stdout);
      if (pData?.streams?.[0]) {
        width = pData.streams[0].width;
        height = pData.streams[0].height;
      }
    } catch (_) {}

    const videoUrl = `/storage/living/${clipFileName}`;
    const thumbnailUrl = fs.existsSync(finalThumbPath) ? `/storage/living/${thumbFileName}` : '';

    const ins = this.db.prepare(`
      INSERT INTO character_animations (
        ownerId, brandId, characterId, title, preset, description,
        durationSec, fps, width, height, videoUrl, thumbnailUrl, sha256, fileSize,
        modelUsed, metadata, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
      userId,
      character.brandId,
      character.id,
      `${character.name} - ${validBehavior.label}`,
      'living_character',
      `Living character clip: ${validBehavior.label} (intensity ${intensity}x, ${duration}s)`,
      duration,
      fps,
      width,
      height,
      videoUrl,
      thumbnailUrl,
      sha256,
      fileSize,
      'procedural_vision_living_v6_1',
      JSON.stringify({
        behavior,
        intensity,
        durationSec: duration,
        fps,
        sourceImage: refImage,
        sourceImageSha256,
        version: 'sprint_6_1_4',
      })
    );

    return {
      animationId: Number(ins.lastInsertRowid),
      videoUrl,
      thumbnailUrl,
      durationSec: duration,
      fps,
      width,
      height,
      sha256,
      behavior,
      intensity,
      reused: false,
    };
  }
}

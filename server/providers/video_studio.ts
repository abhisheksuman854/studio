import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DB } from '../db.js';
import { LocalTTSProvider } from './tts.js';
import { resolvePythonRuntime } from '../runtime/python_runtime.js';
import { withResourceAdmission, WORKLOAD_PROFILES, runManagedChildProcess } from '../runtime/resource_admission.js';

const execFileAsync = promisify(execFile);

export type AspectRatioType = '9:16' | '16:9' | '1:1';
export type CanvasStyleType = 'stage_matte' | 'blurred_backdrop' | 'cinematic_letterbox' | 'full_bleed';

export interface AspectRatioPreset {
  id: AspectRatioType;
  label: string;
  width: number;
  height: number;
  description: string;
}

export const ASPECT_RATIO_PRESETS: readonly AspectRatioPreset[] = [
  {
    id: '9:16',
    label: '9:16 Vertical',
    width: 1080,
    height: 1920,
    description: 'Optimized for TikTok, Instagram Reels, and YouTube Shorts',
  },
  {
    id: '16:9',
    label: '16:9 Landscape',
    width: 1920,
    height: 1080,
    description: 'Optimized for YouTube, TV screens, and desktop displays',
  },
  {
    id: '1:1',
    label: '1:1 Square',
    width: 1080,
    height: 1080,
    description: 'Optimized for Instagram feeds and social carousels',
  },
] as const;

export const CANVAS_STYLES: readonly { id: CanvasStyleType; label: string; description: string }[] = [
  {
    id: 'stage_matte',
    label: 'Stage Matte (Slate)',
    description: 'Deep midnight slate studio borders preserving exact character aspect ratio',
  },
  {
    id: 'blurred_backdrop',
    label: 'Blurred Backdrop',
    description: 'Modern ambient aesthetic with blurred character background behind focused center stage',
  },
  {
    id: 'cinematic_letterbox',
    label: 'Cinematic Letterbox',
    description: 'Classic matte black cinematic bars with centered performance',
  },
  {
    id: 'full_bleed',
    label: 'Full Bleed (Cropped)',
    description: 'Completely fills the canvas without letterboxing by cropping outer edges',
  },
] as const;

export interface VideoCompositionOptions {
  ownerId?: number;
  characterId: number;
  animationId: number;
  title: string;
  description?: string;
  aspectRatio: AspectRatioType;
  canvasStyle?: CanvasStyleType;
  titleOverlay?: string;
  subtitleText?: string;
  characterBadge?: boolean;
  narrationText?: string;
  narrationVoice?: string;
  narrationAudioUrl?: string;
  subtitleSrtUrl?: string;
  bgmTrack?: string;
  voiceVolume?: number;
  bgmVolume?: number;
  outputVideoPath?: string;
  testMock?: boolean;
}

export interface VideoProbeMetadata {
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  videoCodec: string;
  hasAudio: boolean;
  audioCodec?: string;
  audioChannels?: number;
  fileSizeBytes: number;
  sha256: string;
}

export interface ComposedVideoResult {
  videoPath: string;
  videoUrl: string;
  thumbnailUrl: string;
  contactSheetUrl?: string;
  width: number;
  height: number;
  aspectRatio: AspectRatioType;
  resolution: string;
  durationSec: number;
  fps: number;
  sha256: string;
  fileSize: number;
  compositionConfig: Record<string, any>;
  audioConfig: Record<string, any>;
  subtitleConfig: Record<string, any>;
  renderStats: {
    renderTimeMs: number;
    hasAudio: boolean;
    audioChannels: number;
    canvasStyle: CanvasStyleType;
  };
}

export function computeFileSha256(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function getFfmpegPath(): string {
  const candidates = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg', 'ffmpeg'];
  for (const c of candidates) {
    if (c === 'ffmpeg') return c;
    if (fs.existsSync(c)) return c;
  }
  return 'ffmpeg';
}

export function getFfprobePath(): string {
  const candidates = ['/opt/homebrew/bin/ffprobe', '/usr/local/bin/ffprobe', '/usr/bin/ffprobe', 'ffprobe'];
  for (const c of candidates) {
    if (c === 'ffprobe') return c;
    if (fs.existsSync(c)) return c;
  }
  return 'ffprobe';
}

export function getPythonPath(): string {
  const home = process.env.HOME || '';
  const candidates = [
    path.join(home, '.pyenv/versions/3.10.6/bin/python3'),
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    '/usr/bin/python3',
    'python3',
  ];
  for (const c of candidates) {
    if (c === 'python3') return c;
    if (fs.existsSync(c)) return c;
  }
  return 'python3';
}

export function resolveApprovedStorageFile(rawUrl: string, allowedFolder: 'audio' | 'subtitles' | 'videos' | 'living' | 'images'): string {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw new Error(`INVALID_STORAGE_PATH: Unsafe path "${rawUrl}"`);
  }
  const filename = path.basename(cleaned);
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) {
    throw new Error(`INVALID_STORAGE_PATH: Invalid filename "${filename}"`);
  }
  const rootDir = path.resolve('./data/storage', allowedFolder);
  const fullPath = path.resolve(rootDir, filename);
  if (!fullPath.startsWith(rootDir + path.sep)) {
    throw new Error(`INVALID_STORAGE_PATH: Path escapes approved storage root`);
  }
  return fullPath;
}

export interface SrtCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export function parseSrtCues(srtContent: string): SrtCue[] {
  const blocks = String(srtContent || '').replace(/\r\n/g, '\n').trim().split(/\n\n+/);
  const cues: SrtCue[] = [];
  const toSec = (ts: string) => {
    const m = ts.trim().match(/^(\d+):(\d+):(\d+)[,.](\d+)$/);
    if (!m) return 0;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
  };
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 3) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [startRaw, endRaw] = lines[timeLineIdx].split('-->');
    const text = lines.slice(timeLineIdx + 1).join(' ').trim();
    const startSec = toSec(startRaw);
    const endSec = toSec(endRaw);
    if (text && endSec > startSec) {
      cues.push({ index: cues.length, startSec, endSec, text });
    }
  }
  return cues;
}

async function renderSrtPngOverlaysWithChrome(
  cues: SrtCue[],
  width: number,
  height: number,
  workDir: string
): Promise<Array<{ pngPath: string; startSec: number; endSec: number }>> {
  const chromeBin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!fs.existsSync(chromeBin) || cues.length === 0) return [];
  fs.mkdirSync(workDir, { recursive: true });
  const results: Array<{ pngPath: string; startSec: number; endSec: number }> = [];
  const escapeHtml = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

  for (const cue of cues) {
    const htmlPath = path.join(workDir, `sub_${String(cue.index).padStart(3, '0')}.html`);
    const pngPath = path.join(workDir, `sub_${String(cue.index).padStart(3, '0')}.png`);
    const html = `<!doctype html><html><body style="margin:0;width:${width}px;height:${height}px;display:flex;align-items:flex-end;justify-content:center;padding:0 72px ${Math.round(height * 0.16)}px 72px;box-sizing:border-box;background:transparent;"><div style="font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;font-weight:800;font-size:${Math.round(width * 0.048)}px;line-height:1.25;text-align:center;color:#FFFFFF;background:rgba(12,16,24,0.78);padding:18px 30px;border-radius:18px;border:2px solid rgba(250,204,21,0.55);text-shadow:0 3px 10px rgba(0,0,0,0.9);max-width:${width - 144}px;">${escapeHtml(cue.text)}</div></body></html>`;
    fs.writeFileSync(htmlPath, html, 'utf8');
    await execFileAsync(chromeBin, [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--window-size=${width},${height}`,
      '--default-background-color=00000000',
      `--screenshot=${pngPath}`,
      `file://${htmlPath}`,
    ], { timeout: 15_000 });
    results.push({ pngPath, startSec: cue.startSec, endSec: cue.endSec });
  }
  return results;
}

export async function validateComposedVideo(
  videoPath: string,
  expected: {
    width?: number;
    height?: number;
    minDuration?: number;
    expectAudio?: boolean;
  } = {}
): Promise<VideoProbeMetadata> {
  if (!fs.existsSync(videoPath)) {
    throw new Error(`COMPOSED_VIDEO_MISSING: Output video file not found on disk at "${videoPath}"`);
  }
  const stat = fs.statSync(videoPath);
  if (stat.size < 1000) {
    throw new Error(`COMPOSED_VIDEO_EMPTY: Video output file size too small (${stat.size} bytes)`);
  }

  const ffprobeBin = getFfprobePath();
  let probeRaw: string;
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      [
        '-v', 'error',
        '-show_entries', 'stream=codec_name,codec_type,width,height,r_frame_rate,duration,channels',
        '-show_entries', 'format=duration,size',
        '-of', 'json',
        videoPath,
      ],
      { maxBuffer: 10 * 1024 * 1024 }
    );
    probeRaw = stdout;
  } catch (err: any) {
    throw new Error(`COMPOSED_VIDEO_PROBE_FAILED: ffprobe inspection failed: ${err.message}`);
  }

  const parsed = JSON.parse(probeRaw);
  const streams = parsed.streams || [];
  const videoStream = streams.find((s: any) => s.codec_type === 'video');
  if (!videoStream) {
    throw new Error('COMPOSED_VIDEO_NO_VIDEO_STREAM: Output contains no video stream');
  }

  const audioStream = streams.find((s: any) => s.codec_type === 'audio');
  const durStr = parsed.format?.duration || videoStream.duration;
  const durationSec = parseFloat(durStr || '0');
  const width = videoStream.width || 0;
  const height = videoStream.height || 0;

  // Compute FPS
  let fps = 30;
  if (videoStream.r_frame_rate) {
    const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
    if (den && den > 0) fps = Math.round(num / den);
  }

  if (expected.width && expected.width !== width) {
    throw new Error(`COMPOSED_VIDEO_WIDTH_MISMATCH: Expected width ${expected.width}, got ${width}`);
  }
  if (expected.height && expected.height !== height) {
    throw new Error(`COMPOSED_VIDEO_HEIGHT_MISMATCH: Expected height ${expected.height}, got ${height}`);
  }
  if (expected.minDuration && durationSec < expected.minDuration - 0.2) {
    throw new Error(`COMPOSED_VIDEO_DURATION_TOO_SHORT: Expected duration >= ${expected.minDuration}s, got ${durationSec}s`);
  }
  if (expected.expectAudio && !audioStream) {
    throw new Error('COMPOSED_VIDEO_AUDIO_MISSING: Audio stream was requested but is missing from output container');
  }

  const sha256 = computeFileSha256(videoPath);

  return {
    width,
    height,
    durationSec,
    fps,
    videoCodec: videoStream.codec_name || 'h264',
    hasAudio: !!audioStream,
    audioCodec: audioStream?.codec_name,
    audioChannels: audioStream?.channels,
    fileSizeBytes: stat.size,
    sha256,
  };
}

export class VideoStudioProvider {
  private db: DB;
  private coordinator: any;
  private ttsProvider: LocalTTSProvider;

  constructor(db: DB, coordinator?: any, ttsProvider?: LocalTTSProvider) {
    this.db = db;
    this.coordinator = coordinator;
    this.ttsProvider = ttsProvider || new LocalTTSProvider();
  }

  public getSupportedAspectRatios(): readonly AspectRatioPreset[] {
    return ASPECT_RATIO_PRESETS;
  }

  public getSupportedCanvasStyles() {
    return CANVAS_STYLES;
  }

  public async composeVideo(options: VideoCompositionOptions): Promise<ComposedVideoResult> {
    const startTime = Date.now();
    const timestamp = Date.now();

    // 1. Validate Target Aspect Ratio
    const preset = ASPECT_RATIO_PRESETS.find((p) => p.id === options.aspectRatio);
    if (!preset) {
      throw new Error(`INVALID_ASPECT_RATIO: Unsupported aspect ratio "${options.aspectRatio}". Supported: 9:16, 16:9, 1:1`);
    }
    const targetW = preset.width;
    const targetH = preset.height;
    const canvasStyle: CanvasStyleType = options.canvasStyle || 'stage_matte';

    // 2. Validate Character & Animation
    const character = this.db.prepare('SELECT id, name, brandId, referenceImage FROM characters WHERE id=?').get(options.characterId) as any;
    if (!character) {
      throw new Error(`CHARACTER_NOT_FOUND: Character ID ${options.characterId} does not exist`);
    }

    const animation = this.db.prepare('SELECT * FROM character_animations WHERE id=?').get(options.animationId) as any;
    if (!animation) {
      throw new Error(`ANIMATION_NOT_FOUND: Animation ID ${options.animationId} does not exist`);
    }
    if (animation.characterId !== character.id) {
      throw new Error(`ANIMATION_CHARACTER_MISMATCH: Animation ID ${options.animationId} does not belong to Character "${character.name}"`);
    }

    const animFilename = path.basename(animation.videoUrl);
    const videosCandidate = path.resolve('./data/storage/videos', animFilename);
    const livingCandidate = path.resolve('./data/storage/living', animFilename);
    const animDiskPath = fs.existsSync(videosCandidate) ? videosCandidate : livingCandidate;
    if (!fs.existsSync(animDiskPath)) {
      throw new Error(`ANIMATION_FILE_MISSING: Source animation video file "${animFilename}" not found on disk`);
    }

    // 3. Prepare Output Paths
    const videosDir = path.resolve('./data/storage/videos');
    const audioDir = path.resolve('./data/storage/audio');
    fs.mkdirSync(videosDir, { recursive: true });
    fs.mkdirSync(audioDir, { recursive: true });

    const safeTitleSlug = options.title.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 30);
    const outFilename = `composed_${safeTitleSlug}_${timestamp}.mp4`;
    const outputPath = options.outputVideoPath || path.join(videosDir, outFilename);
    const videoUrl = `/api/media/videos/${outFilename}`;
    const thumbFilename = `thumb_${safeTitleSlug}_${timestamp}.png`;
    const thumbPath = path.join(videosDir, thumbFilename);
    const thumbUrl = `/api/media/videos/${thumbFilename}`;
    const contactSheetFilename = `contact_${safeTitleSlug}_${timestamp}.png`;
    const contactSheetPath = path.join(videosDir, contactSheetFilename);
    const contactSheetUrl = `/api/media/videos/${contactSheetFilename}`;

    // 4. Unified resource coordinator admission reservation
    const ownerId = `video_studio_${options.characterId}_${timestamp}`;
    return withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.VIDEO_COMPOSE,
      ownerId,
      async () => {
    let tempNarrationPath: string | null = null;
    let shouldDeleteTempNarration = false;
    let tempOverlayPath: string | null = null;
    let subtitleOverlays: Array<{ pngPath: string; startSec: number; endSec: number }> = [];
    let resolvedSrtPath: string | null = null;
    let subtitleRenderMode: 'BURNED_OVERLAY' | 'SOFT_MOV_TEXT' | 'SIDECAR_SRT' | 'NONE' = 'NONE';
    const subWorkDir = path.join(videosDir, `sub_work_${timestamp}`);

    try {
      // 5. Narration Audio Resolution (Narration Studio handoff OR LocalTTS fallback)
      let narrationDuration = 0;
      if (options.narrationAudioUrl?.trim()) {
        const audioDiskPath = resolveApprovedStorageFile(options.narrationAudioUrl, 'audio');
        if (!fs.existsSync(audioDiskPath)) {
          throw new Error(`NARRATION_AUDIO_MISSING: Narration audio file not found at "${options.narrationAudioUrl}"`);
        }
        tempNarrationPath = audioDiskPath;
        const { stdout: probeAudioRaw } = await execFileAsync(getFfprobePath(), [
          '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', audioDiskPath,
        ]);
        narrationDuration = parseFloat(String(probeAudioRaw || '').trim()) || 0;
      } else {
        const narrationText = options.narrationText?.trim();
        if (narrationText) {
          try {
            const ttsRes = await this.ttsProvider.synthesize(
              narrationText,
              options.narrationVoice || 'Samantha'
            );
            tempNarrationPath = ttsRes.filePath;
            shouldDeleteTempNarration = true;
            narrationDuration = ttsRes.durationSec;
          } catch (err: any) {
            console.warn('[VideoStudio] TTS synthesis failed:', err);
          }
        }
      }

      if (options.subtitleSrtUrl?.trim()) {
        resolvedSrtPath = resolveApprovedStorageFile(options.subtitleSrtUrl, 'subtitles');
        if (!fs.existsSync(resolvedSrtPath)) {
          throw new Error(`SUBTITLE_SRT_MISSING: Subtitle SRT file not found at "${options.subtitleSrtUrl}"`);
        }
        const cues = parseSrtCues(fs.readFileSync(resolvedSrtPath, 'utf8'));
        subtitleOverlays = await renderSrtPngOverlaysWithChrome(cues, targetW, targetH, subWorkDir);
        subtitleRenderMode = subtitleOverlays.length > 0 ? 'BURNED_OVERLAY' : 'SOFT_MOV_TEXT';
      }

      // 6. Calculate total target duration
      // If narration is present and longer than source animation, loop animation to match narration
      const animDuration = Number(animation.durationSec) || 2.0;
      const targetDuration = Math.max(animDuration, narrationDuration, 1.5);

      // 7. Generate Typography Overlay (Header Title, Subtitle, Character Badge)
      const hasTitle = !!options.titleOverlay?.trim();
      const hasSubtitle = !!options.subtitleText?.trim();
      const hasBadge = options.characterBadge !== false;
      const needsOverlay = hasTitle || hasSubtitle || hasBadge;

      if (needsOverlay) {
        tempOverlayPath = path.join(videosDir, `ovr_${timestamp}_${Math.random().toString(36).slice(2, 6)}.png`);
        const pyRes = await resolvePythonRuntime({ requiredModules: ['PIL'] });
        const pythonBin = pyRes.executablePath || getPythonPath();
        const overlayScript = path.resolve('./server/scripts/generate_video_overlay.py');

        const args = [
          overlayScript,
          '--width', String(targetW),
          '--height', String(targetH),
          '--output', tempOverlayPath,
        ];
        if (hasTitle) args.push('--title', options.titleOverlay!.trim());
        if (hasSubtitle) args.push('--subtitle', options.subtitleText!.trim());
        if (hasBadge) args.push('--character-name', character.name);

        await runManagedChildProcess(pythonBin, args, { timeoutMs: 30_000 });
      }

      // 8. Background Music resolution
      let bgmPath: string | null = null;
      if (options.bgmTrack && options.bgmTrack !== 'none') {
        const candidateBgm = path.resolve(audioDir, options.bgmTrack.endsWith('.mp3') ? options.bgmTrack : `${options.bgmTrack}.mp3`);
        if (fs.existsSync(candidateBgm) && fs.statSync(candidateBgm).size > 0) {
          bgmPath = candidateBgm;
        } else {
          // Fallback to auravo ambient lounge if it exists
          const ambientPath = path.resolve(audioDir, 'auravo_ambient_lounge.mp3');
          if (fs.existsSync(ambientPath)) {
            bgmPath = ambientPath;
          }
        }
      }

      // 9. Assemble FFmpeg filter complex & command arguments
      const ffmpegBin = getFfmpegPath();
      const ffmpegArgs: string[] = ['-y'];

      // Input 0: Source Animation (stream looped to fill targetDuration)
      ffmpegArgs.push('-stream_loop', '-1', '-i', animDiskPath);

      // Input 1 (optional): Overlay PNG
      let overlayInputIdx = -1;
      if (tempOverlayPath && fs.existsSync(tempOverlayPath)) {
        overlayInputIdx = 1;
        ffmpegArgs.push('-i', tempOverlayPath);
      }

      // Audio Inputs
      let voiceInputIdx = -1;
      let bgmInputIdx = -1;
      let currentInputIdx = overlayInputIdx !== -1 ? 2 : 1;

      if (tempNarrationPath && fs.existsSync(tempNarrationPath) && fs.statSync(tempNarrationPath).size > 1024) {
        voiceInputIdx = currentInputIdx++;
        ffmpegArgs.push('-i', tempNarrationPath);
      }

      let srtInputIdx = -1;
      const overlayPngIndices: number[] = [];
      if (bgmPath && fs.existsSync(bgmPath) && fs.statSync(bgmPath).size > 0) {
        bgmInputIdx = currentInputIdx++;
        ffmpegArgs.push('-stream_loop', '-1', '-i', bgmPath);
      }
      for (const subPng of subtitleOverlays) {
        overlayPngIndices.push(currentInputIdx++);
        ffmpegArgs.push('-i', subPng.pngPath);
      }
      if (resolvedSrtPath && fs.existsSync(resolvedSrtPath)) {
        srtInputIdx = currentInputIdx++;
        ffmpegArgs.push('-i', resolvedSrtPath);
      }

      // Build video filter graph
      const filterParts: string[] = [];

      if (canvasStyle === 'blurred_backdrop') {
        filterParts.push(
          `[0:v]split=2[fg_in][bg_in]`,
          `[bg_in]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},boxblur=25:5,setsar=1[bg_blur]`,
          `[fg_in]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,setsar=1[fg_scaled]`,
          `[bg_blur][fg_scaled]overlay=(${targetW}-w)/2:(${targetH}-h)/2,setsar=1[base_canvas]`
        );
      } else if (canvasStyle === 'cinematic_letterbox') {
        filterParts.push(
          `[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[base_canvas]`
        );
      } else if (canvasStyle === 'full_bleed') {
        filterParts.push(
          `[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}:(in_w-${targetW})/2:(in_h-${targetH})/2,setsar=1[base_canvas]`
        );
      } else {
        // Default: stage_matte (deep midnight slate #0f172a)
        filterParts.push(
          `[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=#0f172a,setsar=1[base_canvas]`
        );
      }

      let vLabel = 'base_canvas';
      if (overlayInputIdx !== -1) {
        filterParts.push(`[${overlayInputIdx}:v]setsar=1[ovr_in]`, `[${vLabel}][ovr_in]overlay=0:0[v_with_ovr]`);
        vLabel = 'v_with_ovr';
      }
      subtitleOverlays.forEach((subPng, idx) => {
        const nextLabel = `v_sub_${idx}`;
        const inputNum = overlayPngIndices[idx];
        filterParts.push(
          `[${vLabel}][${inputNum}:v]overlay=0:0:enable='between(t,${subPng.startSec.toFixed(3)},${subPng.endSec.toFixed(3)})'[${nextLabel}]`
        );
        vLabel = nextLabel;
      });
      filterParts.push(`[${vLabel}]scale=${targetW}:${targetH},setsar=1,format=yuv420p[vout]`);

      // Build audio filter graph
      const hasVoice = voiceInputIdx !== -1;
      const hasBgm = bgmInputIdx !== -1;
      const voiceVol = Math.max(0.1, Math.min(2.0, options.voiceVolume ?? 1.1));
      const bgmVol = Math.max(0.05, Math.min(1.0, options.bgmVolume ?? 0.25));

      if (hasVoice && hasBgm) {
        filterParts.push(
          `[${voiceInputIdx}:a]volume=${voiceVol},aformat=channel_layouts=stereo[voice_a]`,
          `[${bgmInputIdx}:a]volume=${bgmVol},aformat=channel_layouts=stereo[bgm_a]`,
          `[voice_a][bgm_a]amix=inputs=2:duration=first:dropout_transition=2,aformat=channel_layouts=stereo[aout]`
        );
      } else if (hasVoice) {
        filterParts.push(`[${voiceInputIdx}:a]volume=${voiceVol},aformat=channel_layouts=stereo[aout]`);
      } else if (hasBgm) {
        filterParts.push(`[${bgmInputIdx}:a]volume=${bgmVol},aformat=channel_layouts=stereo[aout]`);
      }

      ffmpegArgs.push('-filter_complex', filterParts.join(';'));
      ffmpegArgs.push('-map', '[vout]');

      if (hasVoice || hasBgm) {
        ffmpegArgs.push(
          '-map', '[aout]',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ac', '2'
        );
      } else {
        ffmpegArgs.push('-an');
      }

      if (srtInputIdx !== -1) {
        ffmpegArgs.push('-map', `${srtInputIdx}:s:0`, '-c:s', 'mov_text');
      }

      ffmpegArgs.push(
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-profile:v', 'main',
        '-pix_fmt', 'yuv420p',
        '-r', '30',
        '-g', '30',
        '-movflags', '+faststart',
        '-t', String(targetDuration),
        outputPath
      );

      // Execute bounded FFmpeg render
      await runManagedChildProcess(ffmpegBin, ['-nostdin', ...ffmpegArgs], { timeoutMs: 120_000 });

      // 10. Generate Thumbnail PNG (from mid-frame)
      const midSec = Math.max(0.5, targetDuration / 2);
      await runManagedChildProcess(ffmpegBin, [
        '-nostdin',
        '-y',
        '-ss', String(midSec),
        '-i', outputPath,
        '-vframes', '1',
        '-vf', 'scale=540:-1',
        thumbPath,
      ], { timeoutMs: 30_000 });

      // 11. Generate Multi-Frame Contact Sheet PNG (8 frames showing progression)
      try {
        await runManagedChildProcess(ffmpegBin, [
          '-nostdin',
          '-y',
          '-i', outputPath,
          '-vf', 'fps=4,scale=320:426,tile=4x2',
          '-vframes', '1',
          contactSheetPath,
        ], { timeoutMs: 30_000 });
      } catch (err) {
        console.warn('[VideoStudio] Contact sheet generation non-fatal failure:', err);
      }

      // 12. Validate Composed Video Output Container & Audio/Video Streams
      const probe = await validateComposedVideo(outputPath, {
        width: targetW,
        height: targetH,
        minDuration: 1.0,
        expectAudio: hasVoice || hasBgm,
      });

      const renderDurationMs = Date.now() - startTime;

      return {
        videoPath: outputPath,
        videoUrl,
        thumbnailUrl: thumbUrl,
        contactSheetUrl: fs.existsSync(contactSheetPath) ? contactSheetUrl : undefined,
        width: probe.width,
        height: probe.height,
        aspectRatio: options.aspectRatio,
        resolution: `${probe.width}x${probe.height}`,
        durationSec: probe.durationSec,
        fps: probe.fps,
        sha256: probe.sha256,
        fileSize: probe.fileSizeBytes,
        compositionConfig: {
          aspectRatio: options.aspectRatio,
          canvasStyle,
          titleOverlay: options.titleOverlay,
          subtitleText: options.subtitleText,
          characterBadge: hasBadge,
        },
        audioConfig: {
          narrationText: options.narrationText,
          narrationVoice: options.narrationVoice || 'Samantha',
          bgmTrack: options.bgmTrack,
          voiceVolume: voiceVol,
          bgmVolume: bgmVol,
          hasAudio: probe.hasAudio,
          audioCodec: probe.audioCodec,
        },
        subtitleConfig: {
          subtitleText: options.subtitleText,
          subtitleSrtUrl: options.subtitleSrtUrl || null,
          renderedInOverlay: hasSubtitle || subtitleOverlays.length > 0,
          subtitleRenderMode,
        },
        renderStats: {
          renderTimeMs: renderDurationMs,
          hasAudio: probe.hasAudio,
          audioChannels: probe.audioChannels || 0,
          canvasStyle,
        },
      };
    } finally {
      // Clean up temporary audio and overlay files (never delete persisted Narration Studio WAV)
      if (shouldDeleteTempNarration && tempNarrationPath && fs.existsSync(tempNarrationPath)) {
        try { fs.unlinkSync(tempNarrationPath); } catch (_) {}
      }
      if (tempOverlayPath && fs.existsSync(tempOverlayPath)) {
        try { fs.unlinkSync(tempOverlayPath); } catch (_) {}
      }
      if (fs.existsSync(subWorkDir)) {
        try { fs.rmSync(subWorkDir, { recursive: true, force: true }); } catch (_) {}
      }
    }
    },
    { enforceHeadroom: true },
    );
  }

  /**
   * Composes a 1080x1920 vertical storytelling video from an approved character portrait,
   * Narration Studio audio WAV, and SRT subtitles (burned via Chrome Headless RGBA overlays + soft mov_text).
   * Explicitly labeled as composed portrait storytelling, NOT neural facial animation.
   */
  public async composePortraitStoryVideo(options: {
    portraitImageUrl: string;
    narrationAudioUrl: string;
    subtitleSrtUrl: string;
    title: string;
    aspectRatio?: AspectRatioType;
  }): Promise<ComposedVideoResult & { subtitleRenderMode: 'BURNED_OVERLAY' | 'SOFT_MOV_TEXT' }> {
    const startTime = Date.now();
    const timestamp = Date.now();
    const aspectRatio = options.aspectRatio || '9:16';
    const targetW = aspectRatio === '16:9' ? 1920 : 1080;
    const targetH = aspectRatio === '9:16' ? 1920 : 1080;

    const portraitPath = resolveApprovedStorageFile(options.portraitImageUrl, 'images');
    const audioPath = resolveApprovedStorageFile(options.narrationAudioUrl, 'audio');
    const srtPath = resolveApprovedStorageFile(options.subtitleSrtUrl, 'subtitles');
    if (!fs.existsSync(portraitPath)) throw new Error(`PORTRAIT_MISSING: ${options.portraitImageUrl}`);
    if (!fs.existsSync(audioPath)) throw new Error(`NARRATION_AUDIO_MISSING: ${options.narrationAudioUrl}`);
    if (!fs.existsSync(srtPath)) throw new Error(`SUBTITLE_SRT_MISSING: ${options.subtitleSrtUrl}`);

    const { stdout: probeAudioRaw } = await execFileAsync(getFfprobePath(), [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', audioPath,
    ]);
    const targetDuration = Math.max(3.0, parseFloat(String(probeAudioRaw || '').trim()) || 10.0);

    const videosDir = path.resolve('./data/storage/videos');
    fs.mkdirSync(videosDir, { recursive: true });
    const slug = options.title.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 28) || 'trend_short';
    const outFilename = `trend_short_${slug}_${timestamp}.mp4`;
    const outputPath = path.join(videosDir, outFilename);
    const thumbFilename = `thumb_${slug}_${timestamp}.png`;
    const thumbPath = path.join(videosDir, thumbFilename);
    const contactFilename = `contact_${slug}_${timestamp}.png`;
    const contactPath = path.join(videosDir, contactFilename);
    const subWorkDir = path.join(videosDir, `sub_story_${timestamp}`);

    const cues = parseSrtCues(fs.readFileSync(srtPath, 'utf8'));
    const subtitleOverlays = await renderSrtPngOverlaysWithChrome(cues, targetW, targetH, subWorkDir);
    const subtitleRenderMode = subtitleOverlays.length > 0 ? 'BURNED_OVERLAY' : 'SOFT_MOV_TEXT';

    return withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.VIDEO_COMPOSE,
      `trend_story_${timestamp}`,
      async () => {
        try {
          const ffmpegBin = getFfmpegPath();
          const ffmpegArgs: string[] = [
            '-y',
            '-loop', '1', '-t', targetDuration.toFixed(3), '-i', portraitPath,
            '-i', audioPath,
          ];
          const overlayIndices: number[] = [];
          let nextIdx = 2;
          for (const sub of subtitleOverlays) {
            overlayIndices.push(nextIdx++);
            ffmpegArgs.push('-i', sub.pngPath);
          }
          const srtIdx = nextIdx++;
          ffmpegArgs.push('-i', srtPath);

          const filterParts: string[] = [
            `[0:v]split=2[fg_in][bg_in]`,
            `[bg_in]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},boxblur=28:6,eq=brightness=-0.12,setsar=1[bg_blur]`,
            `[fg_in]scale=${targetW}:-1:force_original_aspect_ratio=decrease,setsar=1[fg_scaled]`,
            `[bg_blur][fg_scaled]overlay=(${targetW}-w)/2:(${targetH}-h)/2-140,setsar=1[base_canvas]`,
          ];
          let vLabel = 'base_canvas';
          subtitleOverlays.forEach((sub, idx) => {
            const nextLabel = `v_sub_${idx}`;
            filterParts.push(
              `[${vLabel}][${overlayIndices[idx]}:v]overlay=0:0:enable='between(t,${sub.startSec.toFixed(3)},${sub.endSec.toFixed(3)})'[${nextLabel}]`
            );
            vLabel = nextLabel;
          });
          filterParts.push(`[${vLabel}]scale=${targetW}:${targetH},setsar=1,format=yuv420p[vout]`);
          filterParts.push(`[1:a]loudnorm=I=-14:TP=-1.5:LRA=11,aformat=channel_layouts=stereo[aout]`);

          ffmpegArgs.push(
            '-filter_complex', filterParts.join(';'),
            '-map', '[vout]',
            '-map', '[aout]',
            '-map', `${srtIdx}:s:0`,
            '-c:v', 'libx264',
            '-preset', 'fast',
            '-profile:v', 'main',
            '-pix_fmt', 'yuv420p',
            '-r', '30',
            '-c:a', 'aac',
            '-b:a', '192k',
            '-c:s', 'mov_text',
            '-movflags', '+faststart',
            '-shortest',
            outputPath
          );

          await runManagedChildProcess(ffmpegBin, ['-nostdin', ...ffmpegArgs], { timeoutMs: 120_000 });
          const midSec = Math.max(0.5, targetDuration / 2);
          await runManagedChildProcess(ffmpegBin, ['-nostdin', '-y', '-ss', String(midSec), '-i', outputPath, '-vframes', '1', '-vf', 'scale=540:-1', thumbPath], { timeoutMs: 30_000 });
          await runManagedChildProcess(ffmpegBin, ['-nostdin', '-y', '-i', outputPath, '-vf', 'fps=0.4,scale=270:480,tile=4x2', '-vframes', '1', contactPath], { timeoutMs: 30_000 }).catch(() => {});

          const probe = await validateComposedVideo(outputPath, {
            width: targetW,
            height: targetH,
            minDuration: 2.0,
            expectAudio: true,
          });

          return {
            videoPath: outputPath,
            videoUrl: `/api/media/videos/${outFilename}`,
            thumbnailUrl: `/api/media/videos/${thumbFilename}`,
            contactSheetUrl: fs.existsSync(contactPath) ? `/api/media/videos/${contactFilename}` : undefined,
            width: probe.width,
            height: probe.height,
            aspectRatio,
            resolution: `${probe.width}x${probe.height}`,
            durationSec: probe.durationSec,
            fps: probe.fps,
            sha256: probe.sha256,
            fileSize: probe.fileSizeBytes,
            compositionConfig: {
              mode: 'COMPOSED_PORTRAIT_STORYTELLING',
              portraitImageUrl: options.portraitImageUrl,
              aspectRatio,
            },
            audioConfig: {
              narrationAudioUrl: options.narrationAudioUrl,
              hasAudio: probe.hasAudio,
              audioCodec: probe.audioCodec,
            },
            subtitleConfig: {
              subtitleSrtUrl: options.subtitleSrtUrl,
              subtitleRenderMode,
            },
            subtitleRenderMode,
            renderStats: {
              renderTimeMs: Date.now() - startTime,
              hasAudio: probe.hasAudio,
              audioChannels: probe.audioChannels || 2,
              canvasStyle: 'blurred_backdrop',
            },
          };
        } finally {
          if (fs.existsSync(subWorkDir)) {
            try { fs.rmSync(subWorkDir, { recursive: true, force: true }); } catch (_) {}
          }
        }
      },
      { enforceHeadroom: false }
    );
  }

  /**
   * Composes a multi-scene 1080x1920 Visual Explainer video using Chrome Headless
   * motion-graphic scene cards + Piper narration WAV + burned-in SRT subtitles.
   * Does not pretend to be character animation.
   */
  public async composeVisualExplainerVideo(options: {
    scenes: Array<{
      sceneNumber: number;
      heading: string;
      narration: string;
      visualStat?: string;
      visualSubtext?: string;
      layout?: 'hook_stat' | 'comparison' | 'flow' | 'impact' | 'takeaway';
    }>;
    narrationAudioUrl: string;
    subtitleSrtUrl: string;
    title: string;
    aspectRatio?: AspectRatioType;
  }): Promise<ComposedVideoResult & { subtitleRenderMode: 'BURNED_OVERLAY' | 'SOFT_MOV_TEXT'; distinctVisualShots: number }> {
    const startTime = Date.now();
    const timestamp = Date.now();
    const aspectRatio = options.aspectRatio || '9:16';
    const targetW = 1080;
    const targetH = 1920;

    const audioPath = resolveApprovedStorageFile(options.narrationAudioUrl, 'audio');
    const srtPath = resolveApprovedStorageFile(options.subtitleSrtUrl, 'subtitles');
    if (!fs.existsSync(audioPath)) throw new Error(`NARRATION_AUDIO_MISSING: ${options.narrationAudioUrl}`);
    if (!fs.existsSync(srtPath)) throw new Error(`SUBTITLE_SRT_MISSING: ${options.subtitleSrtUrl}`);

    const { stdout: probeAudioRaw } = await execFileAsync(getFfprobePath(), [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', audioPath,
    ]);
    const totalDuration = Math.max(4.0, parseFloat(String(probeAudioRaw || '').trim()) || 25.0);

    const videosDir = path.resolve('./data/storage/videos');
    fs.mkdirSync(videosDir, { recursive: true });
    const slug = options.title.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 26) || 'explainer';
    const outFilename = `explainer_${slug}_${timestamp}.mp4`;
    const outputPath = path.join(videosDir, outFilename);
    const thumbFilename = `thumb_exp_${slug}_${timestamp}.png`;
    const thumbPath = path.join(videosDir, thumbFilename);
    const contactFilename = `contact_exp_${slug}_${timestamp}.png`;
    const contactPath = path.join(videosDir, contactFilename);
    const workDir = path.join(videosDir, `exp_work_${timestamp}`);
    const subWorkDir = path.join(workDir, 'subs');
    fs.mkdirSync(workDir, { recursive: true });

    const chromeBin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const escapeHtml = (s: string) =>
      String(s || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

    const palettes = [
      { bg: 'linear-gradient(160deg, #0b1120 0%, #172554 55%, #0f172a 100%)', accent: '#38bdf8', badge: 'HOOK' },
      { bg: 'linear-gradient(160deg, #111827 0%, #312e81 55%, #0f172a 100%)', accent: '#a78bfa', badge: 'THE SHIFT' },
      { bg: 'linear-gradient(160deg, #090d16 0%, #064e3b 55%, #0f172a 100%)', accent: '#34d399', badge: 'HOW IT WORKS' },
      { bg: 'linear-gradient(160deg, #18181b 0%, #7c2d12 55%, #0f172a 100%)', accent: '#fb923c', badge: 'REAL IMPACT' },
      { bg: 'linear-gradient(160deg, #0f172a 0%, #1e293b 55%, #020617 100%)', accent: '#facc15', badge: 'TAKEAWAY' },
    ];

    const sceneWordCounts = options.scenes.map((s) => Math.max(3, s.narration.split(/\s+/).filter(Boolean).length));
    const totalWords = sceneWordCounts.reduce((a, b) => a + b, 0);
    const sceneCards: Array<{ pngPath: string; durationSec: number }> = [];

    for (let i = 0; i < options.scenes.length; i++) {
      const sc = options.scenes[i];
      const pal = palettes[i % palettes.length];
      const dur = Math.max(2.0, totalDuration * (sceneWordCounts[i] / totalWords));
      const htmlPath = path.join(workDir, `scene_${i + 1}.html`);
      const pngPath = path.join(workDir, `scene_${i + 1}.png`);
      const progressDots = options.scenes
        .map((_, idx) => `<div style="width:${idx === i ? 54 : 18}px;height:10px;border-radius:99px;background:${idx === i ? pal.accent : 'rgba(255,255,255,0.22)'};"></div>`)
        .join('');

      const visualBlock = sc.layout === 'comparison'
        ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;width:100%;margin-top:36px;">
             <div style="background:rgba(255,255,255,0.06);border:2px solid rgba(248,113,113,0.45);border-radius:24px;padding:34px;">
               <div style="font-size:28px;font-weight:800;color:#fca5a5;margin-bottom:14px;">OLD WAY</div>
               <div style="font-size:36px;font-weight:700;color:#e2e8f0;line-height:1.3;">Manual search &amp; ad-heavy feeds</div>
             </div>
             <div style="background:rgba(56,189,248,0.12);border:2px solid ${pal.accent};border-radius:24px;padding:34px;">
               <div style="font-size:28px;font-weight:800;color:${pal.accent};margin-bottom:14px;">NEW WAY</div>
               <div style="font-size:36px;font-weight:700;color:#ffffff;line-height:1.3;">${escapeHtml(sc.visualStat || 'AI-guided discovery')}</div>
             </div>
           </div>`
        : sc.layout === 'flow'
          ? `<div style="display:flex;flex-direction:column;gap:20px;width:100%;margin-top:34px;">
               <div style="display:flex;align-items:center;gap:22px;background:rgba(255,255,255,0.07);border-left:8px solid ${pal.accent};border-radius:18px;padding:24px 28px;font-size:36px;font-weight:700;color:#f8fafc;">1. Intent Prompt</div>
               <div style="display:flex;align-items:center;gap:22px;background:rgba(255,255,255,0.07);border-left:8px solid ${pal.accent};border-radius:18px;padding:24px 28px;font-size:36px;font-weight:700;color:#f8fafc;">2. AI Shortlist</div>
               <div style="display:flex;align-items:center;gap:22px;background:rgba(255,255,255,0.07);border-left:8px solid ${pal.accent};border-radius:18px;padding:24px 28px;font-size:36px;font-weight:700;color:#f8fafc;">3. ${escapeHtml(sc.visualStat || 'New Brand Chosen')}</div>
             </div>`
          : `<div style="margin-top:36px;background:rgba(255,255,255,0.07);border:2px solid ${pal.accent};border-radius:30px;padding:48px 40px;width:100%;box-sizing:border-box;">
               <div style="font-size:88px;font-weight:900;color:${pal.accent};line-height:1.08;">${escapeHtml(sc.visualStat || sc.heading)}</div>
               <div style="font-size:38px;font-weight:600;color:#e2e8f0;margin-top:20px;line-height:1.32;">${escapeHtml(sc.visualSubtext || '')}</div>
             </div>`;

      const html = `<!doctype html><html><body style="margin:0;width:1080px;height:1920px;background:${pal.bg};font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;color:#ffffff;padding:110px 76px 430px 76px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="background:rgba(255,255,255,0.1);border:2px solid ${pal.accent};color:${pal.accent};padding:12px 26px;border-radius:99px;font-size:28px;font-weight:800;letter-spacing:1.5px;">${pal.badge}</span>
          <div style="display:flex;gap:12px;align-items:center;">${progressDots}</div>
        </div>
        <div style="display:flex;flex-direction:column;">
          <div style="font-size:66px;font-weight:900;line-height:1.15;letter-spacing:-0.5px;color:#ffffff;">${escapeHtml(sc.heading)}</div>
          ${visualBlock}
        </div>
        <div style="font-size:24px;color:rgba(226,232,240,0.65);font-weight:600;">Visual Explainer · Auravo Studio</div>
      </body></html>`;

      fs.writeFileSync(htmlPath, html, 'utf8');
      await execFileAsync(chromeBin, [
        '--headless=new', '--disable-gpu', '--no-sandbox',
        '--window-size=1080,1920', `--screenshot=${pngPath}`, `file://${htmlPath}`,
      ], { timeout: 15_000 });
      sceneCards.push({ pngPath, durationSec: dur });
    }

    const cues = parseSrtCues(fs.readFileSync(srtPath, 'utf8'));
    const subtitleOverlays = await renderSrtPngOverlaysWithChrome(cues, targetW, targetH, subWorkDir);
    const subtitleRenderMode = subtitleOverlays.length > 0 ? 'BURNED_OVERLAY' : 'SOFT_MOV_TEXT';

    return withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.VIDEO_COMPOSE,
      `visual_explainer_${timestamp}`,
      async () => {
        try {
          const ffmpegBin = getFfmpegPath();
          const concatTxtPath = path.join(workDir, 'scenes.txt');
          const concatLines = sceneCards.map((c) => `file '${c.pngPath.replaceAll("'", "'\\''")}'\nduration ${c.durationSec.toFixed(3)}`);
          concatLines.push(`file '${sceneCards[sceneCards.length - 1].pngPath.replaceAll("'", "'\\''")}'`);
          fs.writeFileSync(concatTxtPath, concatLines.join('\n') + '\n', 'utf8');

          const ffmpegArgs: string[] = [
            '-y',
            '-f', 'concat', '-safe', '0', '-i', concatTxtPath,
            '-i', audioPath,
          ];
          const overlayIndices: number[] = [];
          let nextIdx = 2;
          for (const sub of subtitleOverlays) {
            overlayIndices.push(nextIdx++);
            ffmpegArgs.push('-i', sub.pngPath);
          }
          const srtIdx = nextIdx++;
          ffmpegArgs.push('-i', srtPath);

          const filterParts: string[] = [`[0:v]fps=30,scale=${targetW}:${targetH},setsar=1[base_v]`];
          let vLabel = 'base_v';
          subtitleOverlays.forEach((sub, idx) => {
            const nextLabel = `v_sub_${idx}`;
            filterParts.push(
              `[${vLabel}][${overlayIndices[idx]}:v]overlay=0:0:enable='between(t,${sub.startSec.toFixed(3)},${sub.endSec.toFixed(3)})'[${nextLabel}]`
            );
            vLabel = nextLabel;
          });
          filterParts.push(`[${vLabel}]format=yuv420p[vout]`);
          filterParts.push(`[1:a]loudnorm=I=-14:TP=-1.5:LRA=11,aformat=channel_layouts=stereo[aout]`);

          ffmpegArgs.push(
            '-filter_complex', filterParts.join(';'),
            '-map', '[vout]',
            '-map', '[aout]',
            '-map', `${srtIdx}:s:0`,
            '-c:v', 'libx264',
            '-preset', 'fast',
            '-profile:v', 'main',
            '-pix_fmt', 'yuv420p',
            '-r', '30',
            '-c:a', 'aac',
            '-b:a', '192k',
            '-c:s', 'mov_text',
            '-movflags', '+faststart',
            '-t', totalDuration.toFixed(3),
            outputPath
          );

          await runManagedChildProcess(ffmpegBin, ['-nostdin', ...ffmpegArgs], { timeoutMs: 120_000 });
          const midSec = Math.max(0.5, totalDuration / 2);
          await runManagedChildProcess(ffmpegBin, ['-nostdin', '-y', '-ss', String(midSec), '-i', outputPath, '-vframes', '1', '-vf', 'scale=540:-1', thumbPath], { timeoutMs: 30_000 });
          await runManagedChildProcess(ffmpegBin, ['-nostdin', '-y', '-i', outputPath, '-vf', 'fps=0.35,scale=270:480,tile=4x2', '-vframes', '1', contactPath], { timeoutMs: 30_000 }).catch(() => {});

          const probe = await validateComposedVideo(outputPath, {
            width: targetW,
            height: targetH,
            minDuration: 3.0,
            expectAudio: true,
          });

          return {
            videoPath: outputPath,
            videoUrl: `/api/media/videos/${outFilename}`,
            thumbnailUrl: `/api/media/videos/${thumbFilename}`,
            contactSheetUrl: fs.existsSync(contactPath) ? `/api/media/videos/${contactFilename}` : undefined,
            width: probe.width,
            height: probe.height,
            aspectRatio,
            resolution: `${probe.width}x${probe.height}`,
            durationSec: probe.durationSec,
            fps: probe.fps,
            sha256: probe.sha256,
            fileSize: probe.fileSizeBytes,
            compositionConfig: {
              mode: 'VISUAL_EXPLAINER_MULTI_SCENE',
              distinctVisualShots: sceneCards.length,
              aspectRatio,
            },
            audioConfig: {
              narrationAudioUrl: options.narrationAudioUrl,
              hasAudio: probe.hasAudio,
              audioCodec: probe.audioCodec,
            },
            subtitleConfig: {
              subtitleSrtUrl: options.subtitleSrtUrl,
              subtitleRenderMode,
            },
            subtitleRenderMode,
            distinctVisualShots: sceneCards.length,
            renderStats: {
              renderTimeMs: Date.now() - startTime,
              hasAudio: probe.hasAudio,
              audioChannels: probe.audioChannels || 2,
              canvasStyle: 'visual_explainer',
            },
          };
        } finally {
          if (fs.existsSync(workDir)) {
            try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
          }
        }
      },
      { enforceHeadroom: false }
    );
  }
}

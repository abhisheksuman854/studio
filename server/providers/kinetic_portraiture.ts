import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db.js';
import { resolvePythonRuntime } from '../runtime/python_runtime.js';
import { withResourceAdmission, WORKLOAD_PROFILES, runManagedChildProcess } from '../runtime/resource_admission.js';
import {
  ASPECT_RATIO_PRESETS,
  CANVAS_STYLES,
  type AspectRatioType,
  type CanvasStyleType,
  computeFileSha256,
  getFfmpegPath,
  validateComposedVideo,
  type ComposedVideoResult,
  type VideoProbeMetadata,
} from './video_studio.js';

export type CameraPresetType =
  | 'push_in'
  | 'pull_out'
  | 'pan_right'
  | 'pan_left'
  | 'pan_up'
  | 'pan_down'
  | 'diagonal'
  | 'subtle_float';

export type TransitionType = 'crossfade' | 'fade_black' | 'wipe_left' | 'cut';

export interface CameraPresetInfo {
  id: CameraPresetType;
  label: string;
  description: string;
  icon: string;
}

export const CAMERA_PRESETS: readonly CameraPresetInfo[] = [
  {
    id: 'push_in',
    label: 'Push In',
    description: 'Gradual cinematic zoom-in focusing towards the character face',
    icon: '🔍',
  },
  {
    id: 'pull_out',
    label: 'Pull Out',
    description: 'Gradual widening camera zoom-out revealing the complete portrait',
    icon: '🔭',
  },
  {
    id: 'pan_right',
    label: 'Pan Right',
    description: 'Smooth horizontal camera sweep from left to right',
    icon: '➡️',
  },
  {
    id: 'pan_left',
    label: 'Pan Left',
    description: 'Smooth horizontal camera sweep from right to left',
    icon: '⬅️',
  },
  {
    id: 'pan_up',
    label: 'Pan Up',
    description: 'Ascending vertical camera tilt from torso to facial focus',
    icon: '⬆️',
  },
  {
    id: 'pan_down',
    label: 'Pan Down',
    description: 'Descending vertical camera tilt from facial focus to torso',
    icon: '⬇️',
  },
  {
    id: 'diagonal',
    label: 'Diagonal Movement',
    description: 'Dynamic diagonal float with subtle depth breathing',
    icon: '↗️',
  },
  {
    id: 'subtle_float',
    label: 'Subtle Float',
    description: 'Gentle organic framing drift preserving character centrality',
    icon: '✨',
  },
] as const;

export interface TransitionInfo {
  id: TransitionType;
  label: string;
  description: string;
  xfadeName: string;
}

export const TRANSITION_PRESETS: readonly TransitionInfo[] = [
  {
    id: 'crossfade',
    label: 'Smooth Crossfade',
    description: 'Soft dissolve blending one scene into the next',
    xfadeName: 'fade',
  },
  {
    id: 'fade_black',
    label: 'Fade Through Black',
    description: 'Cinematic dip to black between distinct narrative scenes',
    xfadeName: 'fadeblack',
  },
  {
    id: 'wipe_left',
    label: 'Wipe Left',
    description: 'Modern horizontal sliding wipe transition',
    xfadeName: 'wipeleft',
  },
  {
    id: 'cut',
    label: 'Instant Cut',
    description: 'Direct cut with zero transition duration',
    xfadeName: 'none',
  },
] as const;

export interface ExportPresetInfo {
  id: string;
  label: string;
  platform: string;
  aspectRatio: AspectRatioType;
  width: number;
  height: number;
}

export const EXPORT_PRESETS: readonly ExportPresetInfo[] = [
  {
    id: 'youtube_shorts',
    label: 'YouTube Shorts (9:16)',
    platform: 'YouTube',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
  },
  {
    id: 'instagram_reels',
    label: 'Instagram Reels (9:16)',
    platform: 'Instagram',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
  },
  {
    id: 'tiktok',
    label: 'TikTok Video (9:16)',
    platform: 'TikTok',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
  },
  {
    id: 'youtube_landscape',
    label: 'YouTube Landscape (16:9)',
    platform: 'YouTube',
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
  },
  {
    id: 'square_social',
    label: 'Square Social Feed (1:1)',
    platform: 'Social',
    aspectRatio: '1:1',
    width: 1080,
    height: 1080,
  },
] as const;

export type StoryTemplateType = 'character_intro' | 'product_presentation' | 'creative_story';

export interface StoryTemplateInfo {
  id: StoryTemplateType;
  title: string;
  badge: string;
  description: string;
  structure: string;
}

export const STORY_TEMPLATES: readonly StoryTemplateInfo[] = [
  {
    id: 'character_intro',
    title: 'Template A: Character Introduction',
    badge: 'Persona Spotlight',
    description: 'Establishes character identity, showcases persona qualities, and ends with a branded CTA.',
    structure: 'Introduction (Push In) → Role & Qualities (Pan Right) → Closing CTA (Pull Out)',
  },
  {
    id: 'product_presentation',
    title: 'Template B: Product / Brand Presentation',
    badge: 'Commercial Showcase',
    description: 'Presents the character as a brand ambassador, highlights core features, and drives engagement.',
    structure: 'Brand / Product Intro (Push In) → Feature Spotlight (Pan Left) → Closing Message (Pull Out)',
  },
  {
    id: 'creative_story',
    title: 'Template C: Creative Story',
    badge: 'Evocative Narrative',
    description: 'Builds an atmospheric narrative opening, explores an emotional turning point, and closes on horizon.',
    structure: 'Setting the Stage (Diagonal) → Narrative Moment (Subtle Float) → Horizon (Pull Out)',
  },
] as const;

export interface KineticSceneConfig {
  id: string;
  title: string;
  durationSec: number;
  cameraPreset: CameraPresetType;
  titleText?: string;
  subtitleText?: string;
  titlePlacement?: 'top' | 'center' | 'bottom';
  subtitlePlacement?: 'top' | 'center' | 'bottom';
  showTitle?: boolean;
  showSubtitle?: boolean;
  boxStyle?: 'pill' | 'box' | 'clean';
  transition: TransitionType;
  transitionDurationSec?: number;
  canvasStyle?: CanvasStyleType;
  characterImageOverride?: string;
  mediaType?: 'static_image' | 'living_character';
  livingClipUrl?: string;
  livingBehavior?: string;
  livingIntensity?: number;
}

export interface KineticTimelineComposeOptions {
  characterId: number;
  projectId?: number;
  templateId?: StoryTemplateType;
  title: string;
  description?: string;
  aspectRatio: AspectRatioType;
  canvasStyle?: CanvasStyleType;
  exportPreset?: string;
  scenes: KineticSceneConfig[];
  bgmTrack?: string;
  bgmVolume?: number;
  voiceVolume?: number;
  narrationText?: string;
  narrationVoice?: string;
  outputVideoPath?: string;
  signal?: AbortSignal;
}

export function resolveDiskPath(urlOrPath: string): string {
  if (fs.existsSync(urlOrPath)) return path.resolve(urlOrPath);

  // If URL begins with /api/media/ or /storage/
  const filename = path.basename(urlOrPath);
  const candidates = [
    path.resolve('./data/storage/images', filename),
    path.resolve('./data/storage/videos', filename),
    path.resolve('./data/storage/living', filename),
    path.resolve('./docs/sprint5_3_evidence', filename),
    path.resolve('./docs/sprint5_4_evidence', filename),
  ];

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return path.resolve(urlOrPath);
}

export interface KineticTimelineResult {
  videoPath: string;
  videoUrl: string;
  thumbnailUrl: string;
  contactSheetUrl: string;
  aspectRatio: AspectRatioType;
  canvasStyle: CanvasStyleType;
  width: number;
  height: number;
  durationSec: number;
  fps: number;
  fileSizeBytes: number;
  sha256: string;
  renderDurationMs: number;
  probe: VideoProbeMetadata;
  metadata: {
    characterId: number;
    characterName: string;
    title: string;
    templateId?: StoryTemplateType;
    exportPreset: string;
    scenes: KineticSceneConfig[];
    audioConfig: {
      bgmTrack?: string;
      bgmVolume?: number;
    };
  };
}

export class KineticPortraitureProvider {
  private db: DB;
  private coordinator: any;

  constructor(db: DB, coordinator?: any) {
    this.db = db;
    this.coordinator = coordinator;
  }

  public getMetadataPresets() {
    return {
      aspectRatios: ASPECT_RATIO_PRESETS,
      canvasStyles: CANVAS_STYLES,
      cameraPresets: CAMERA_PRESETS,
      transitions: TRANSITION_PRESETS,
      exportPresets: EXPORT_PRESETS,
      storyTemplates: STORY_TEMPLATES,
    };
  }

  public generateScenesFromTemplate(
    templateId: StoryTemplateType = 'character_intro',
    character: { name: string; appearance?: string; personality?: string }
  ): KineticSceneConfig[] {
    const rawName = character.name || 'Character';
    // Clean character name from any surrounding quotes
    const cleanName = rawName.split('"')[0].trim() || rawName;
    const personaSummary = character.appearance ? character.appearance.split(',')[0].trim() : 'Digital Persona';
    const qualitySummary = character.personality ? character.personality.split(',')[0].trim() : 'Artistic Consistency';

    switch (templateId) {
      case 'product_presentation':
        return [
          {
            id: 'scene-1',
            title: 'Scene 1: Brand & Character Intro',
            durationSec: 2.5,
            cameraPreset: 'push_in',
            titleText: `${cleanName} Presents`,
            subtitleText: 'Next-Generation Digital Identity & Creative Precision',
            titlePlacement: 'top',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transition: 'crossfade',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
          {
            id: 'scene-2',
            title: 'Scene 2: Feature & Value Spotlight',
            durationSec: 3.0,
            cameraPreset: 'pan_left',
            titleText: 'Engineered for Excellence',
            subtitleText: `${qualitySummary} • Built for High Dynamic Impact`,
            titlePlacement: 'top',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transition: 'crossfade',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
          {
            id: 'scene-3',
            title: 'Scene 3: Closing Call to Action',
            durationSec: 2.5,
            cameraPreset: 'pull_out',
            titleText: 'Experience the Vision',
            subtitleText: 'Powered by Auravo Studio • Zero-Cost Production',
            titlePlacement: 'bottom',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transition: 'fade_black',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
        ];

      case 'creative_story':
        return [
          {
            id: 'scene-1',
            title: 'Scene 1: Setting the Stage',
            durationSec: 2.5,
            cameraPreset: 'diagonal',
            titleText: 'The Journey Begins',
            subtitleText: `An evocative visual passage starring ${cleanName}`,
            titlePlacement: 'top',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'clean',
            transition: 'crossfade',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
          {
            id: 'scene-2',
            title: 'Scene 2: Narrative Moment',
            durationSec: 3.0,
            cameraPreset: 'subtle_float',
            titleText: 'A Moment in Time',
            subtitleText: `${personaSummary} • Where Art Meets Dynamic Motion`,
            titlePlacement: 'center',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'clean',
            transition: 'crossfade',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
          {
            id: 'scene-3',
            title: 'Scene 3: Horizon & Reflection',
            durationSec: 2.5,
            cameraPreset: 'pull_out',
            titleText: 'Beyond the Horizon',
            subtitleText: 'Original Fictional Universe • Auravo Studio',
            titlePlacement: 'bottom',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'clean',
            transition: 'fade_black',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
        ];

      case 'character_intro':
      default:
        return [
          {
            id: 'scene-1',
            title: 'Scene 1: Introduction',
            durationSec: 2.5,
            cameraPreset: 'push_in',
            titleText: `Meet ${cleanName}`,
            subtitleText: `${personaSummary} • Autonomous Digital Creator`,
            titlePlacement: 'top',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transition: 'crossfade',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
          {
            id: 'scene-2',
            title: 'Scene 2: In Focus',
            durationSec: 3.0,
            cameraPreset: 'pan_right',
            titleText: `${cleanName} in Focus`,
            subtitleText: `${qualitySummary} • Engineered with Character Consistency`,
            titlePlacement: 'top',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transition: 'crossfade',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
          {
            id: 'scene-3',
            title: 'Scene 3: Closing Statement',
            durationSec: 2.5,
            cameraPreset: 'pull_out',
            titleText: 'Crafted with Auravo Studio',
            subtitleText: 'Zero-Cost Local Creative Production Engine',
            titlePlacement: 'bottom',
            subtitlePlacement: 'bottom',
            showTitle: true,
            showSubtitle: true,
            boxStyle: 'pill',
            transition: 'fade_black',
            transitionDurationSec: 0.5,
            canvasStyle: 'stage_matte',
          },
        ];
    }
  }

  public getDefaultThreeScenes(characterName: string): KineticSceneConfig[] {
    return this.generateScenesFromTemplate('character_intro', { name: characterName });
  }

  /**
   * Builds the FFmpeg zoompan filter expression for a given camera preset
   */
  public buildCameraFilter(
    preset: CameraPresetType,
    totalFrames: number,
    targetW: number,
    targetH: number,
    isVideoInput: boolean = false
  ): string {
    const N = Math.max(30, totalFrames);
    if (isVideoInput) {
      switch (preset) {
        case 'push_in':
          return `zoompan=z='min(1.0+0.0015*on,1.18)':x='iw/2-(iw/zoom/2)':y='ih*0.35-(ih/zoom*0.35)':d=1:s=${targetW}x${targetH}:fps=30`;
        case 'pull_out':
          return `zoompan=z='max(1.18-0.0015*on,1.0)':x='iw/2-(iw/zoom/2)':y='ih*0.35-(ih/zoom*0.35)':d=1:s=${targetW}x${targetH}:fps=30`;
        case 'pan_right':
          return `zoompan=z=1.12:x='(iw-iw/zoom)*(0.15+0.7*on/${N})':y='ih*0.35-(ih/zoom*0.35)':d=1:s=${targetW}x${targetH}:fps=30`;
        case 'pan_left':
          return `zoompan=z=1.12:x='(iw-iw/zoom)*(0.85-0.7*on/${N})':y='ih*0.35-(ih/zoom*0.35)':d=1:s=${targetW}x${targetH}:fps=30`;
        case 'pan_up':
          return `zoompan=z=1.12:x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*(0.65-0.45*on/${N})':d=1:s=${targetW}x${targetH}:fps=30`;
        case 'pan_down':
          return `zoompan=z=1.12:x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*(0.20+0.45*on/${N})':d=1:s=${targetW}x${targetH}:fps=30`;
        case 'diagonal':
          return `zoompan=z='min(1.05+0.0007*on,1.14)':x='(iw-iw/zoom)*(0.25+0.5*on/${N})':y='(ih-ih/zoom)*(0.25+0.4*on/${N})':d=1:s=${targetW}x${targetH}:fps=30`;
        case 'subtle_float':
        default:
          return `zoompan=z='1.05+0.03*sin(2*PI*on/${N})':x='iw/2-(iw/zoom/2)':y='ih*0.35-(ih/zoom*0.35)':d=1:s=${targetW}x${targetH}:fps=30`;
      }
    }

    switch (preset) {
      case 'push_in':
        return `zoompan=z='min(zoom+0.0012,1.18)':x='iw/2-(iw/zoom/2)':y='ih*0.35-(ih/zoom*0.35)':d=${N}:s=${targetW}x${targetH}:fps=30`;
      case 'pull_out':
        return `zoompan=z='max(1.18-0.0012*on,1.0)':x='iw/2-(iw/zoom/2)':y='ih*0.35-(ih/zoom*0.35)':d=${N}:s=${targetW}x${targetH}:fps=30`;
      case 'pan_right':
        return `zoompan=z=1.12:x='if(lte(on,1),(iw-iw/zoom)*0.15,min(x+1.2,(iw-iw/zoom)*0.85))':y='ih*0.35-(ih/zoom*0.35)':d=${N}:s=${targetW}x${targetH}:fps=30`;
      case 'pan_left':
        return `zoompan=z=1.12:x='if(lte(on,1),(iw-iw/zoom)*0.85,max(x-1.2,(iw-iw/zoom)*0.15))':y='ih*0.35-(ih/zoom*0.35)':d=${N}:s=${targetW}x${targetH}:fps=30`;
      case 'pan_up':
        return `zoompan=z=1.12:x='iw/2-(iw/zoom/2)':y='if(lte(on,1),(ih-ih/zoom)*0.65,max(y-1.0,(ih-ih/zoom)*0.2))':d=${N}:s=${targetW}x${targetH}:fps=30`;
      case 'pan_down':
        return `zoompan=z=1.12:x='iw/2-(iw/zoom/2)':y='if(lte(on,1),(ih-ih/zoom)*0.2,min(y+1.0,(ih-ih/zoom)*0.65))':d=${N}:s=${targetW}x${targetH}:fps=30`;
      case 'diagonal':
        return `zoompan=z='min(1.05+0.0007*on,1.14)':x='(iw-iw/zoom)*(0.25+0.5*on/${N})':y='(ih-ih/zoom)*(0.25+0.4*on/${N})':d=${N}:s=${targetW}x${targetH}:fps=30`;
      case 'subtle_float':
      default:
        return `zoompan=z='1.05+0.03*sin(2*PI*on/${N})':x='iw/2-(iw/zoom/2)':y='ih*0.35-(ih/zoom*0.35)':d=${N}:s=${targetW}x${targetH}:fps=30`;
    }
  }

  /**
   * Renders a single scene to an MP4 video file with camera movement and text overlay
   */
  public async renderSingleScene(
    scene: KineticSceneConfig,
    imageDiskPath: string,
    characterName: string,
    targetW: number,
    targetH: number,
    canvasStyle: CanvasStyleType = 'stage_matte',
    outputClipPath?: string,
    opts?: { signal?: AbortSignal }
  ) {
    return this.renderSingleSceneImpl(
      scene,
      imageDiskPath,
      characterName,
      targetW,
      targetH,
      canvasStyle,
      outputClipPath,
      false,
      opts?.signal,
    );
  }

  private async renderSingleSceneImpl(
    scene: KineticSceneConfig,
    imageDiskPath: string,
    characterName: string,
    targetW: number,
    targetH: number,
    canvasStyle: CanvasStyleType = 'stage_matte',
    outputClipPath?: string,
    skipAdmission = false,
    signal?: AbortSignal
  ): Promise<{
    clipPath: string;
    clipUrl: string;
    durationSec: number;
    width: number;
    height: number;
    fps: number;
    sha256: string;
    fileSizeBytes: number;
    probe: VideoProbeMetadata;
  }> {
    const runRender = async () => {
    const videosDir = path.resolve('./data/storage/videos');
    fs.mkdirSync(videosDir, { recursive: true });

    const clipDuration = Math.max(1.0, Math.min(10.0, scene.durationSec || 2.5));
    const totalFrames = Math.round(clipDuration * 30);
    const timestamp = Date.now();
    const clipFilename = `scene_${scene.id}_${timestamp}_${Math.random().toString(36).slice(2, 6)}.mp4`;
    const finalClipPath = outputClipPath || path.join(videosDir, clipFilename);

    // 1. Generate text overlay PNG if title or subtitle is provided
    let tempOverlayPath: string | null = null;
    const hasTitle = !!scene.titleText?.trim();
    const hasSubtitle = !!scene.subtitleText?.trim();

    if (hasTitle || hasSubtitle || characterName) {
      tempOverlayPath = path.join(videosDir, `ovr_${scene.id}_${timestamp}.png`);
      const pyRes = await resolvePythonRuntime({ requiredModules: ['PIL'] });
      const pythonBin = pyRes.executablePath || 'python3';
      const overlayScript = path.resolve('./server/scripts/generate_video_overlay.py');

      const overlayArgs = [
        overlayScript,
        '--width', String(targetW),
        '--height', String(targetH),
        '--output', tempOverlayPath,
      ];
      if (hasTitle) overlayArgs.push('--title', scene.titleText!.trim());
      if (hasSubtitle) overlayArgs.push('--subtitle', scene.subtitleText!.trim());
      if (characterName) overlayArgs.push('--character-name', characterName);
      if (scene.titlePlacement) overlayArgs.push('--title-placement', scene.titlePlacement);
      if (scene.subtitlePlacement) overlayArgs.push('--subtitle-placement', scene.subtitlePlacement);
      overlayArgs.push('--show-title', scene.showTitle !== false ? '1' : '0');
      overlayArgs.push('--show-subtitle', scene.showSubtitle !== false ? '1' : '0');
      if (scene.boxStyle) overlayArgs.push('--box-style', scene.boxStyle);

      try {
        await runManagedChildProcess(pythonBin, overlayArgs, { timeoutMs: 30_000, signal });
      } catch (err: any) {
        if (err?.code === 'JOB_CANCELLED' || err?.code === 'JOB_TIMEOUT' || err?.code === 'TERMINATION_UNCONFIRMED') {
          throw err;
        }
        console.warn(`[Kinetic] Overlay generation warning for scene ${scene.id}:`, err);
        tempOverlayPath = null;
      }
    }

    // Determine input media type (static image or living character video clip)
    let isVideoInput = false;
    let inputSource = imageDiskPath;

    if (scene.mediaType === 'living_character' && scene.livingClipUrl) {
      const diskLivingPath = resolveDiskPath(scene.livingClipUrl);
      if (fs.existsSync(diskLivingPath)) {
        inputSource = diskLivingPath;
        isVideoInput = true;
      }
    }

    // 2. Build FFmpeg command with camera zoompan
    const cameraFilter = this.buildCameraFilter(scene.cameraPreset || 'push_in', totalFrames, targetW, targetH, isVideoInput);
    const ffmpegBin = getFfmpegPath();
    const ffmpegArgs: string[] = ['-y'];

    if (isVideoInput) {
      // Loop video input stream if clip duration exceeds source video duration
      ffmpegArgs.push('-stream_loop', '-1', '-i', inputSource);
    } else {
      // Input 0: Static image looped
      ffmpegArgs.push('-loop', '1', '-i', inputSource);
    }

    // Input 1: Optional Overlay PNG
    if (tempOverlayPath && fs.existsSync(tempOverlayPath)) {
      ffmpegArgs.push('-i', tempOverlayPath);
    }

    // Build filterchain
    let filterGraph = '';
    // Scale image cleanly with padding depending on canvasStyle
    if (canvasStyle === 'blurred_backdrop') {
      filterGraph += `[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},boxblur=20:5[bg];`;
      filterGraph += `[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease[fg];`;
      filterGraph += `[bg][fg]overlay=(W-w)/2:(H-h)/2[base];`;
      filterGraph += `[base]${cameraFilter}[vcam]`;
    } else if (canvasStyle === 'full_bleed') {
      filterGraph += `[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}[base];`;
      filterGraph += `[base]${cameraFilter}[vcam]`;
    } else {
      // Default: stage_matte
      filterGraph += `[0:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=0x0f172a[base];`;
      filterGraph += `[base]${cameraFilter}[vcam]`;
    }

    if (tempOverlayPath && fs.existsSync(tempOverlayPath)) {
      filterGraph += `;[vcam][1:v]overlay=0:0[vout]`;
      ffmpegArgs.push('-filter_complex', filterGraph, '-map', '[vout]');
    } else {
      ffmpegArgs.push('-filter_complex', filterGraph, '-map', '[vcam]');
    }

    ffmpegArgs.push(
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-t', String(clipDuration),
      finalClipPath
    );

    try {
      await runManagedChildProcess(ffmpegBin, ['-nostdin', ...ffmpegArgs], { timeoutMs: 90_000, signal });
    } finally {
      if (tempOverlayPath && fs.existsSync(tempOverlayPath)) {
        try { fs.unlinkSync(tempOverlayPath); } catch (_) {}
      }
    }

    const probe = await validateComposedVideo(finalClipPath, {
      width: targetW,
      height: targetH,
      minDuration: 0.5,
      expectAudio: false,
    });
    const filename = path.basename(finalClipPath);

    return {
      clipPath: finalClipPath,
      clipUrl: `/api/media/videos/${filename}`,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      sha256: probe.sha256,
      fileSizeBytes: probe.fileSizeBytes,
      probe,
    };
    };

    if (skipAdmission) {
      return runRender();
    }
    return withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.KINETIC_VIDEO,
      `kinetic_scene_${scene.id || 'preview'}_${Date.now()}`,
      runRender,
      { enforceHeadroom: true, signal },
    );
  }

  /**
   * Composes a complete three-scene timeline into a final MP4 video with transitions and optional audio
   */
  public async composeTimeline(options: KineticTimelineComposeOptions): Promise<KineticTimelineResult> {
    const startTime = Date.now();
    const timestamp = Date.now();

    // 1. Validate Aspect Ratio & Resolution
    const preset = ASPECT_RATIO_PRESETS.find((p) => p.id === options.aspectRatio);
    if (!preset) {
      throw new Error(`INVALID_ASPECT_RATIO: Unsupported aspect ratio "${options.aspectRatio}".`);
    }
    const targetW = preset.width;
    const targetH = preset.height;

    // 2. Validate Character
    const character = this.db.prepare('SELECT id, name, brandId, referenceImage FROM characters WHERE id=?').get(options.characterId) as any;
    if (!character) {
      throw new Error(`CHARACTER_NOT_FOUND: Character ID ${options.characterId} does not exist`);
    }

    const imageDiskPath = resolveDiskPath(character.referenceImage);
    if (!fs.existsSync(imageDiskPath)) {
      throw new Error(`CHARACTER_IMAGE_NOT_FOUND: Reference image for character "${character.name}" was not found on disk: ${imageDiskPath}`);
    }

    // 3. Support 1..5 user scenes (fall back to default 3 scenes only when empty)
    let scenes = options.scenes;
    if (!scenes || scenes.length === 0) {
      scenes = this.getDefaultThreeScenes(character.name);
    }
    const activeScenes = scenes.slice(0, 5);

    // 4. Output Paths
    const videosDir = path.resolve('./data/storage/videos');
    const audioDir = path.resolve('./data/storage/audio');
    fs.mkdirSync(videosDir, { recursive: true });
    fs.mkdirSync(audioDir, { recursive: true });

    const safeTitleSlug = (options.title || `kinetic_${character.name}`).toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 30);
    const outFilename = `kinetic_${safeTitleSlug}_${timestamp}.mp4`;
    const outputPath = options.outputVideoPath || path.join(videosDir, outFilename);
    const videoUrl = `/api/media/videos/${outFilename}`;
    const thumbFilename = `thumb_kinetic_${safeTitleSlug}_${timestamp}.png`;
    const thumbPath = path.join(videosDir, thumbFilename);
    const thumbUrl = `/api/media/videos/${thumbFilename}`;
    const contactSheetFilename = `contact_kinetic_${safeTitleSlug}_${timestamp}.png`;
    const contactSheetPath = path.join(videosDir, contactSheetFilename);
    const contactSheetUrl = `/api/media/videos/${contactSheetFilename}`;

    const tempClips: string[] = [];

    return withResourceAdmission(
      this.coordinator,
      WORKLOAD_PROFILES.KINETIC_VIDEO,
      `kinetic_${options.characterId}_${timestamp}`,
      async () => {
    try {
      // 5. Render Each Individual Scene Clip
      for (let i = 0; i < activeScenes.length; i++) {
        const sc = activeScenes[i];
        const sceneImage = sc.characterImageOverride ? resolveDiskPath(sc.characterImageOverride) : imageDiskPath;
        const sceneRes = await this.renderSingleSceneImpl(
          sc,
          sceneImage,
          character.name,
          targetW,
          targetH,
          sc.canvasStyle || options.canvasStyle || 'stage_matte',
          undefined,
          true,
          options.signal
        );
        tempClips.push(sceneRes.clipPath);
      }

      // 6. Concatenate Scenes (1..5) with Transitions via FFmpeg xfade / concat
      const ffmpegBin = getFfmpegPath();
      const concatArgs: string[] = ['-nostdin', '-y'];

      for (const clip of tempClips) {
        concatArgs.push('-i', clip);
      }

      // Audio handling
      let bgmPath: string | null = null;
      if (options.bgmTrack && options.bgmTrack !== 'none') {
        const candidateBgm = path.resolve(audioDir, options.bgmTrack.endsWith('.mp3') ? options.bgmTrack : `${options.bgmTrack}.mp3`);
        if (fs.existsSync(candidateBgm) && fs.statSync(candidateBgm).size > 0) {
          bgmPath = candidateBgm;
        } else {
          // Check for any fallback mp3 in audioDir
          const audioFiles = fs.readdirSync(audioDir).filter((f) => f.endsWith('.mp3'));
          if (audioFiles.length > 0) {
            bgmPath = path.join(audioDir, audioFiles[0]);
          }
        }
      }

      let audioInputIdx = -1;
      if (bgmPath && fs.existsSync(bgmPath) && fs.statSync(bgmPath).size > 0) {
        audioInputIdx = tempClips.length;
        concatArgs.push('-stream_loop', '-1', '-i', bgmPath);
      }

      // Build dynamic N-scene transition graph (supports 1..5 scenes accurately)
      const filterParts: string[] = [];
      let totalExpectedDuration = activeScenes[0].durationSec;

      if (activeScenes.length === 1) {
        filterParts.push(`[0:v]null[vout]`);
      } else {
        let prevLabel = '[0:v]';
        let cumDuration = activeScenes[0].durationSec;
        for (let i = 0; i < activeScenes.length - 1; i++) {
          const dCurr = activeScenes[i].durationSec;
          const dNext = activeScenes[i + 1].durationSec;
          const trans = activeScenes[i].transition || 'crossfade';
          const isLastStep = i === activeScenes.length - 2;
          const outLabel = isLastStep ? '[vout]' : `[v_step_${i}]`;

          if (trans === 'cut') {
            filterParts.push(`${prevLabel}[${i + 1}:v]concat=n=2:v=1:a=0${outLabel}`);
            cumDuration += dNext;
          } else {
            const tDur = Math.min(0.5, dCurr * 0.3, dNext * 0.3);
            const offset = Math.max(0.5, cumDuration - tDur);
            const xfadeName = trans === 'fade_black' ? 'fadeblack' : trans === 'wipe_left' ? 'wipeleft' : 'fade';
            filterParts.push(`${prevLabel}[${i + 1}:v]xfade=transition=${xfadeName}:duration=${tDur}:offset=${offset}${outLabel}`);
            cumDuration = offset + dNext;
          }
          prevLabel = outLabel;
        }
        totalExpectedDuration = cumDuration;
      }

      const filterComplex = filterParts.join(';');

      concatArgs.push('-filter_complex', filterComplex, '-map', '[vout]');

      if (audioInputIdx !== -1) {
        const bgmVol = options.bgmVolume !== undefined ? options.bgmVolume : 0.25;
        concatArgs.push(
          '-map', `${audioInputIdx}:a`,
          '-af', `volume=${bgmVol},afade=t=in:ss=0:d=0.5,afade=t=out:st=${Math.max(0, totalExpectedDuration - 1.0)}:d=1.0`,
          '-c:a', 'aac',
          '-b:a', '192k'
        );
      }

      concatArgs.push(
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        '-t', String(totalExpectedDuration),
        outputPath
      );

      await runManagedChildProcess(ffmpegBin, concatArgs, { timeoutMs: 120_000, signal: options.signal });

      // 7. Generate Thumbnail & Contact Sheet
      try {
        await runManagedChildProcess(ffmpegBin, [
          '-nostdin', '-y', '-ss', '00:00:01.000',
          '-i', outputPath,
          '-vframes', '1',
          '-q:v', '2',
          thumbPath,
        ], { timeoutMs: 30_000, signal: options.signal });
      } catch (_) {}

      try {
        await runManagedChildProcess(ffmpegBin, [
          '-nostdin', '-y',
          '-i', outputPath,
          '-vf', 'fps=1,scale=320:-1,tile=4x2',
          '-vframes', '1',
          contactSheetPath,
        ], { timeoutMs: 30_000, signal: options.signal });
      } catch (_) {}

      // 8. Probe & Validate Output Video
      const probe = await validateComposedVideo(outputPath, {
        width: targetW,
        height: targetH,
        minDuration: totalExpectedDuration - 1.0,
        expectAudio: audioInputIdx !== -1,
      });

      const renderDurationMs = Date.now() - startTime;

      return {
        videoPath: outputPath,
        videoUrl,
        thumbnailUrl: thumbUrl,
        contactSheetUrl,
        aspectRatio: options.aspectRatio,
        canvasStyle: options.canvasStyle || 'stage_matte',
        width: targetW,
        height: targetH,
        durationSec: probe.durationSec,
        fps: probe.fps,
        fileSizeBytes: probe.fileSizeBytes,
        sha256: probe.sha256,
        renderDurationMs,
        probe,
        metadata: {
          characterId: options.characterId,
          characterName: character.name,
          title: options.title,
          templateId: options.templateId || 'character_intro',
          exportPreset: options.exportPreset || 'youtube_shorts',
          scenes: activeScenes,
          audioConfig: {
            bgmTrack: options.bgmTrack,
            bgmVolume: options.bgmVolume,
          },
        },
      };
    } finally {
      // 9. Clean up temporary scene clips
      for (const tempClip of tempClips) {
        if (fs.existsSync(tempClip)) {
          try { fs.unlinkSync(tempClip); } catch (_) {}
        }
      }
    }
      },
      { enforceHeadroom: true, signal: options.signal },
    );
  }
}

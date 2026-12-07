import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './db.js';
import { uid } from './crud.js';
import {
  VideoStudioProvider,
  ASPECT_RATIO_PRESETS,
  CANVAS_STYLES,
  computeFileSha256,
} from './providers/video_studio.js';
import {
  KineticPortraitureProvider,
  CAMERA_PRESETS,
  TRANSITION_PRESETS,
  EXPORT_PRESETS,
  STORY_TEMPLATES,
  resolveDiskPath,
} from './providers/kinetic_portraiture.js';
import {
  LivingCharacterProvider,
  LIVING_BEHAVIORS,
  LIVING_EXPRESSIONS,
  LIVING_GAZE_PRESETS,
  LIVING_HEAD_PRESETS,
} from './providers/living_character.js';
import {
  FailClosedPhotorealisticFaceProvider,
  PhotorealisticProviderUnavailableError,
  buildDefaultTenSecondPerformanceSpec,
  normalizeFrameControls,
  validatePerformanceTimeline,
  type IPhotorealisticFaceAnimatorProvider,
} from './providers/photorealistic_face_animator.js';

export function createVideoStudioRouter(
  db: DB,
  coordinator?: any,
  photorealisticProvider: IPhotorealisticFaceAnimatorProvider = new FailClosedPhotorealisticFaceProvider(),
) {
  const router = Router();
  const videoStudio = new VideoStudioProvider(db, coordinator);
  const kineticProvider = new KineticPortraitureProvider(db, coordinator);
  const livingProvider = new LivingCharacterProvider(db, coordinator);

  // Photorealistic Eye Gaze & Facial Performance Endpoints (Character Animation Foundation, Phase 1)
  router.get('/photorealistic-face/status', (_req: Request, res: Response) => {
    const providerStatus = photorealisticProvider.probeAvailability();
    const defaultPerformance = buildDefaultTenSecondPerformanceSpec(30);
    res.json({
      ok: true,
      provider: providerStatus,
      defaultPerformance,
    });
  });

  router.post('/photorealistic-face/preview', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        eyeGaze: z.object({
          horizontal: z.number().min(-1).max(1).default(0),
          vertical: z.number().min(-1).max(1).default(0),
        }).optional(),
        eyelid: z.object({
          leftUpper: z.number().min(0).max(1).default(0),
          rightUpper: z.number().min(0).max(1).default(0),
          leftLower: z.number().min(0).max(1).default(0),
          rightLower: z.number().min(0).max(1).default(0),
        }).optional(),
        blink: z.object({
          left: z.number().min(0).max(1).default(0),
          right: z.number().min(0).max(1).default(0),
          naturalCurve: z.boolean().default(true),
        }).optional(),
        expression: z.object({
          preset: z.enum(['neutral', 'gentle_smile', 'happy', 'surprised', 'thinking', 'soft_warmth']).default('neutral'),
          intensity: z.number().min(0).max(1.5).default(0),
        }).optional(),
        headMovement: z.object({
          yawDeg: z.number().min(-25).max(25).default(0),
          pitchDeg: z.number().min(-20).max(20).default(0),
          rollDeg: z.number().min(-15).max(15).default(0),
        }).optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(parsed.data.characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const imageDiskPath = resolveDiskPath(character.referenceImage);
      const controls = normalizeFrameControls({
        eyeGaze: parsed.data.eyeGaze,
        eyelid: parsed.data.eyelid,
        blink: parsed.data.blink,
        expression: parsed.data.expression,
        headMovement: parsed.data.headMovement,
      });

      const result = await photorealisticProvider.renderPreviewFrame({
        sourceImagePath: imageDiskPath,
        controls,
      });

      res.json({ ok: true, characterId: character.id, controls, ...result });
    } catch (err: any) {
      if (err instanceof PhotorealisticProviderUnavailableError) {
        return res.status(503).json({
          ok: false,
          error: err.message,
          code: 'PHOTOREALISTIC_PROVIDER_UNAVAILABLE',
          provider: err.providerStatus,
        });
      }
      res.status(500).json({ error: err.message || 'Failed to render photorealistic preview frame' });
    }
  });

  router.post('/photorealistic-face/render-performance', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        fps: z.number().int().min(15).max(60).default(30),
        durationSec: z.number().min(1).max(30).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(parsed.data.characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const spec = buildDefaultTenSecondPerformanceSpec(parsed.data.fps);
      if (parsed.data.durationSec !== undefined && parsed.data.durationSec !== spec.durationSec) {
        spec.durationSec = parsed.data.durationSec;
        spec.keyframes = spec.keyframes
          .filter((k) => k.timeSec <= spec.durationSec)
          .map((k) => ({ ...k }));
      }
      const validation = validatePerformanceTimeline(spec);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.errors.join('; ') });
      }

      const imageDiskPath = resolveDiskPath(character.referenceImage);
      const result = await photorealisticProvider.renderPerformance({
        sourceImagePath: imageDiskPath,
        spec,
      });

      res.status(201).json({ ok: true, characterId: character.id, spec, ...result });
    } catch (err: any) {
      if (err instanceof PhotorealisticProviderUnavailableError) {
        return res.status(503).json({
          ok: false,
          error: err.message,
          code: 'PHOTOREALISTIC_PROVIDER_UNAVAILABLE',
          provider: err.providerStatus,
        });
      }
      res.status(500).json({ error: err.message || 'Failed to render photorealistic performance' });
    }
  });

  // Legacy Experimental 2D Living Character Endpoints (Non-Photorealistic)
  router.get('/living/presets', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      isPhotorealistic: false,
      qualityTier: livingProvider.qualityTier,
      behaviors: LIVING_BEHAVIORS,
      expressions: LIVING_EXPRESSIONS,
      gazePresets: LIVING_GAZE_PRESETS,
      headPresets: LIVING_HEAD_PRESETS,
    });
  });

  router.post('/living/generate-clip', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        behavior: z.enum([
          'neutral', 'blink', 'look_left', 'look_right', 'look_up', 'look_down',
          'gentle_smile', 'happy', 'surprised', 'thinking', 'cohesive_sequence'
        ]).default('gentle_smile'),
        intensity: z.number().min(0.1).max(2.0).optional().default(1.0),
        durationSec: z.number().min(1.0).max(10.0).optional().default(2.5),
        fps: z.number().int().min(15).max(60).optional().default(30),
        force: z.boolean().optional().default(false),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const result = await livingProvider.generateLivingClip({
        characterId: parsed.data.characterId,
        userId,
        behavior: parsed.data.behavior,
        intensity: parsed.data.intensity,
        durationSec: parsed.data.durationSec,
        fps: parsed.data.fps,
        force: parsed.data.force,
      });

      res.status(201).json({ ok: true, clip: result, ...result });
    } catch (err: any) {
      const statusCode = err.message?.includes('not found') ? 404 : 500;
      res.status(statusCode).json({ error: err.message || 'Failed to generate living character clip' });
    }
  });

  router.get('/living/clips/:characterId', (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const characterId = Number(req.params.characterId);
      const clips = livingProvider.listLivingClips(characterId, userId);
      res.json({ ok: true, characterId, clips });
    } catch (err: any) {
      const statusCode = err.message?.includes('not found') ? 404 : 500;
      res.status(statusCode).json({ error: err.message || 'Failed to list living clips' });
    }
  });

  router.post('/living/detect-landmarks', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(parsed.data.characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const imageDiskPath = resolveDiskPath(character.referenceImage);
      const landmarks = await livingProvider.detectLandmarks(imageDiskPath);
      res.json({ ok: true, characterId: character.id, landmarks });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to detect landmarks' });
    }
  });

  router.post('/living/preview-action', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        blinkL: z.number().min(0).max(1).optional(),
        blinkR: z.number().min(0).max(1).optional(),
        gazeX: z.number().min(-1).max(1).optional(),
        gazeY: z.number().min(-1).max(1).optional(),
        expression: z.enum(['neutral', 'gentle_smile', 'happy', 'surprised', 'thinking']).optional(),
        exprIntensity: z.number().min(0).max(1.5).optional(),
        headX: z.number().optional(),
        headY: z.number().optional(),
        headTiltDeg: z.number().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(parsed.data.characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const imageDiskPath = resolveDiskPath(character.referenceImage);
      const result = await livingProvider.renderPreviewFrame({
        imageDiskPath,
        blinkL: parsed.data.blinkL,
        blinkR: parsed.data.blinkR,
        gazeX: parsed.data.gazeX,
        gazeY: parsed.data.gazeY,
        expression: parsed.data.expression,
        exprIntensity: parsed.data.exprIntensity,
        headX: parsed.data.headX,
        headY: parsed.data.headY,
        headTiltDeg: parsed.data.headTiltDeg,
      });

      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to render living preview frame' });
    }
  });

  router.post('/living/generate-sequence', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        durationSec: z.number().min(1.0).max(10.0).default(6.0),
        fps: z.number().int().min(15).max(60).default(30),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(parsed.data.characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const imageDiskPath = resolveDiskPath(character.referenceImage);
      const result = await livingProvider.renderSequence({
        imageDiskPath,
        durationSec: parsed.data.durationSec,
        fps: parsed.data.fps,
      });

      res.status(201).json({ ok: true, characterId: character.id, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to render living sequence' });
    }
  });

  // Kinetic Portraiture Endpoints (Sprint 5.8 & 5.9)
  router.get('/kinetic/presets', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aspectRatios: ASPECT_RATIO_PRESETS,
      canvasStyles: CANVAS_STYLES,
      cameraPresets: CAMERA_PRESETS,
      transitions: TRANSITION_PRESETS,
      exportPresets: EXPORT_PRESETS,
      storyTemplates: STORY_TEMPLATES,
    });
  });

  router.post('/kinetic/preview-scene', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
        canvasStyle: z.enum(['stage_matte', 'blurred_backdrop', 'cinematic_letterbox', 'full_bleed']).default('stage_matte'),
        exportPreset: z.string().default('standard_preview'),
        scene: z.object({
          cameraPreset: z.enum(['push_in', 'pull_out', 'pan_right', 'pan_left', 'pan_up', 'pan_down', 'diagonal', 'subtle_float']),
          durationSec: z.number().min(1.0).max(10.0).default(2.5),
          titleText: z.string().max(100).optional(),
          subtitleText: z.string().max(200).optional(),
          titlePlacement: z.enum(['top', 'center', 'bottom']).optional(),
          subtitlePlacement: z.enum(['top', 'center', 'bottom']).optional(),
          showTitle: z.boolean().optional(),
          showSubtitle: z.boolean().optional(),
          boxStyle: z.enum(['pill', 'box', 'clean']).optional(),
          mediaType: z.enum(['image', 'static_image', 'living_character']).optional().default('image'),
          livingClipUrl: z.string().optional(),
          livingBehavior: z.string().optional(),
          livingIntensity: z.number().optional(),
        }),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const { characterId, aspectRatio, canvasStyle, exportPreset, scene } = parsed.data;

      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const imageDiskPath = resolveDiskPath(character.referenceImage);
      const aspectPreset = ASPECT_RATIO_PRESETS.find((a) => a.id === aspectRatio) || ASPECT_RATIO_PRESETS[0];
      const sceneConfig = {
        id: 'scene-preview',
        title: 'Scene Preview',
        cameraPreset: scene.cameraPreset,
        durationSec: scene.durationSec,
        titleText: scene.titleText,
        subtitleText: scene.subtitleText,
        titlePlacement: scene.titlePlacement,
        subtitlePlacement: scene.subtitlePlacement,
        showTitle: scene.showTitle,
        showSubtitle: scene.showSubtitle,
        boxStyle: scene.boxStyle,
        transition: 'crossfade' as const,
        mediaType: scene.mediaType,
        livingClipUrl: scene.livingClipUrl,
        livingBehavior: scene.livingBehavior,
        livingIntensity: scene.livingIntensity,
      };

      const result = await kineticProvider.renderSingleScene(
        sceneConfig,
        imageDiskPath,
        character.name,
        aspectPreset.width,
        aspectPreset.height,
        canvasStyle as any
      );

      res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error('[Kinetic] Scene preview error:', err);
      res.status(500).json({ error: err.message || 'Failed to render scene preview' });
    }
  });

  router.post('/kinetic/compose-timeline', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
        canvasStyle: z.enum(['stage_matte', 'blurred_backdrop', 'cinematic_letterbox', 'full_bleed']).default('stage_matte'),
        exportPreset: z.string().default('standard_preview'),
        templateId: z.enum(['character_intro', 'product_presentation', 'creative_story']).optional(),
        scenes: z.array(z.object({
          cameraPreset: z.enum(['push_in', 'pull_out', 'pan_right', 'pan_left', 'pan_up', 'pan_down', 'diagonal', 'subtle_float']),
          durationSec: z.number().min(1.0).max(10.0).default(2.5),
          titleText: z.string().max(100).optional(),
          subtitleText: z.string().max(200).optional(),
          titlePlacement: z.enum(['top', 'center', 'bottom']).optional(),
          subtitlePlacement: z.enum(['top', 'center', 'bottom']).optional(),
          showTitle: z.boolean().optional(),
          showSubtitle: z.boolean().optional(),
          boxStyle: z.enum(['pill', 'box', 'clean']).optional(),
          transitionToNext: z.enum(['crossfade', 'fade_black', 'wipe_left', 'cut']).optional().default('crossfade'),
          mediaType: z.enum(['image', 'static_image', 'living_character']).optional().default('image'),
          livingClipUrl: z.string().optional(),
          livingBehavior: z.string().optional(),
          livingIntensity: z.number().optional(),
        })).min(1).max(5),
        audioTrack: z.string().max(100).optional(),
        audioVolume: z.number().min(0.0).max(1.0).optional().default(0.25),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const { characterId, aspectRatio, canvasStyle, exportPreset, templateId, scenes, audioTrack, audioVolume } = parsed.data;

      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const sceneConfigs = scenes.map((s, idx) => ({
        id: `scene-${idx + 1}`,
        title: `Scene ${idx + 1}`,
        cameraPreset: s.cameraPreset,
        durationSec: s.durationSec,
        titleText: s.titleText,
        subtitleText: s.subtitleText,
        titlePlacement: s.titlePlacement,
        subtitlePlacement: s.subtitlePlacement,
        showTitle: s.showTitle,
        showSubtitle: s.showSubtitle,
        boxStyle: s.boxStyle,
        transition: s.transitionToNext || 'crossfade',
        transitionDurationSec: 0.5,
        canvasStyle: canvasStyle as any,
        mediaType: s.mediaType,
        livingClipUrl: s.livingClipUrl,
        livingBehavior: s.livingBehavior,
        livingIntensity: s.livingIntensity,
      }));

      const result = await kineticProvider.composeTimeline({
        characterId: character.id,
        templateId,
        title: `${character.name} Kinetic Portraiture`,
        aspectRatio,
        canvasStyle: canvasStyle as any,
        exportPreset,
        scenes: sceneConfigs,
        bgmTrack: audioTrack,
        bgmVolume: audioVolume,
      });

      res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error('[Kinetic] Timeline compose error:', err);
      res.status(500).json({ error: err.message || 'Failed to compose timeline' });
    }
  });

  router.post('/kinetic/export', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        projectId: z.number().int().optional().nullable(),
        title: z.string().min(1).max(200),
        description: z.string().max(1000).optional(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']),
        resolution: z.string(),
        width: z.number().int(),
        height: z.number().int(),
        durationSec: z.number(),
        fps: z.number().int(),
        videoUrl: z.string(),
        thumbnailUrl: z.string().optional(),
        sha256: z.string().length(64),
        fileSize: z.number().int(),
        scenes: z.array(z.any()),
        canvasStyle: z.string().optional().default('stage_matte'),
        exportPreset: z.string().optional().default('standard_preview'),
        templateId: z.string().optional(),
        audioTrack: z.string().optional(),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message });
      }

      const userId = uid(req);
      const {
        characterId,
        projectId,
        title,
        description,
        aspectRatio,
        resolution,
        width,
        height,
        durationSec,
        fps,
        videoUrl,
        thumbnailUrl,
        sha256,
        fileSize,
        scenes,
        canvasStyle,
        exportPreset,
        templateId,
        audioTrack,
      } = parsed.data;

      const character = db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      // Verify video file exists on disk
      const videoFilename = path.basename(videoUrl);
      const videoPath = path.resolve('./data/storage/videos', videoFilename);
      if (!fs.existsSync(videoPath)) {
        return res.status(400).json({ error: 'Referenced video file does not exist on disk' });
      }

      // Verify sha256
      const diskSha = computeFileSha256(videoPath);
      if (diskSha !== sha256) {
        return res.status(400).json({ error: 'SHA-256 digest mismatch with disk video asset' });
      }

      // Satisfy FK constraint on character_animations
      let animation = db.prepare('SELECT id FROM character_animations WHERE characterId=? AND ownerId=? LIMIT 1').get(characterId, userId) as any;
      if (!animation) {
        const animInfo = db.prepare(`
          INSERT INTO character_animations (
            ownerId, brandId, characterId, title, preset, description,
            durationSec, fps, width, height, videoUrl, thumbnailUrl, sha256, fileSize, modelUsed, metadata, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `).run(
          userId,
          character.brandId,
          character.id,
          `${character.name} - Kinetic Portraiture Anchor`,
          'kinetic_portraiture',
          'Kinetic portraiture video sequence',
          durationSec,
          fps,
          width,
          height,
          videoUrl,
          thumbnailUrl || '',
          sha256,
          fileSize,
          'ffmpeg_kinetic_engine',
          JSON.stringify({ type: 'kinetic_timeline', scenes })
        );
        animation = { id: animInfo.lastInsertRowid };
      }

      // Insert into character_videos
      const vInfo = db.prepare(`
        INSERT INTO character_videos (
          ownerId, brandId, characterId, animationId, title, description,
          aspectRatio, resolution, width, height, durationSec, fps,
          videoUrl, thumbnailUrl, sha256, fileSize,
          compositionConfig, audioConfig, subtitleConfig,
          createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `).run(
        userId,
        character.brandId,
        character.id,
        animation.id,
        title,
        description || '',
        aspectRatio,
        resolution,
        width,
        height,
        durationSec,
        fps,
        videoUrl,
        thumbnailUrl || '',
        sha256,
        fileSize,
        JSON.stringify({ scenes, canvasStyle, exportPreset, templateId: templateId || 'character_intro', engine: 'ffmpeg_kinetic_engine' }),
        JSON.stringify({ audioTrack: audioTrack || 'none' }),
        JSON.stringify({ scenes: scenes.map((s: any) => ({ title: s.titleText, subtitle: s.subtitleText })) })
      );

      const savedVideoId = Number(vInfo.lastInsertRowid);
      const savedVideo = db.prepare('SELECT * FROM character_videos WHERE id=?').get(savedVideoId) as any;

      // If projectId provided, update project record
      if (projectId) {
        const proj = db.prepare('SELECT * FROM projects WHERE id=? AND ownerId=?').get(projectId, userId) as any;
        if (proj) {
          db.prepare(`
            UPDATE projects
            SET videoId=?, animationId=?, status='COMPLETED', metadata=?, updatedAt=CURRENT_TIMESTAMP
            WHERE id=? AND ownerId=?
          `).run(
            savedVideoId,
            animation.id,
            JSON.stringify({
              ...(typeof proj.metadata === 'string' ? JSON.parse(proj.metadata || '{}') : proj.metadata || {}),
              kineticPortraiture: true,
              scenes,
              aspectRatio,
              canvasStyle,
              exportPreset,
              audioTrack,
              lastExportedAt: new Date().toISOString(),
            }),
            projectId,
            userId
          );
        }
      }

      res.status(201).json({
        ok: true,
        video: savedVideo,
        projectId: projectId || null,
      });
    } catch (err: any) {
      console.error('[Kinetic] Export error:', err);
      res.status(500).json({ error: err.message || 'Failed to export kinetic video asset' });
    }
  });

  // 1. List supported aspect ratios and canvas styling presets
  router.get('/presets', (_req: Request, res: Response) => {
    res.json({
      aspectRatios: ASPECT_RATIO_PRESETS,
      canvasStyles: CANVAS_STYLES,
    });
  });

  // 2. List animations available for a character (owner-scoped)
  router.get('/animations/:characterId', (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const characterId = Number(req.params.characterId);

      const character = db.prepare('SELECT id, name FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      const rows = db.prepare('SELECT * FROM character_animations WHERE characterId=? AND ownerId=? ORDER BY id DESC').all(characterId, userId) as any[];
      res.json({ ok: true, character, animations: rows });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch character animations' });
    }
  });

  // 3. Compose a final video from character animation
  router.post('/compose', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        animationId: z.number().int(),
        title: z.string().min(1).max(200),
        description: z.string().max(1000).optional(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']),
        canvasStyle: z.enum(['stage_matte', 'blurred_backdrop', 'cinematic_letterbox', 'full_bleed']).optional().default('stage_matte'),
        titleOverlay: z.string().max(200).optional(),
        subtitleText: z.string().max(500).optional(),
        characterBadge: z.boolean().optional().default(true),
        narrationText: z.string().max(1000).optional(),
        narrationVoice: z.string().max(50).optional().default('Samantha'),
        bgmTrack: z.string().max(100).optional().default('auravo_ambient_lounge'),
        voiceVolume: z.number().min(0.0).max(2.0).optional().default(1.1),
        bgmVolume: z.number().min(0.0).max(1.0).optional().default(0.25),
        testMock: z.boolean().optional(),
      });

      const p = schema.safeParse(req.body);
      if (!p.success) {
        return res.status(400).json({ error: p.error.errors[0].message });
      }

      const userId = uid(req);
      const {
        characterId,
        animationId,
        title,
        description,
        aspectRatio,
        canvasStyle,
        titleOverlay,
        subtitleText,
        characterBadge,
        narrationText,
        narrationVoice,
        bgmTrack,
        voiceVolume,
        bgmVolume,
        testMock,
      } = p.data;

      // Verify character ownership
      const character = db.prepare('SELECT id, name, brandId FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      // Verify animation ownership and character association
      const animation = db.prepare('SELECT * FROM character_animations WHERE id=? AND ownerId=?').get(animationId, userId) as any;
      if (!animation) {
        return res.status(404).json({ error: 'Animation not found or not owned by user' });
      }
      if (animation.characterId !== character.id) {
        return res.status(400).json({ error: 'Selected animation does not belong to the selected character' });
      }

      // Execute composition
      const result = await videoStudio.composeVideo({
        characterId,
        animationId,
        title,
        description,
        aspectRatio,
        canvasStyle,
        titleOverlay,
        subtitleText,
        characterBadge,
        narrationText,
        narrationVoice,
        bgmTrack,
        voiceVolume,
        bgmVolume,
        testMock,
      });

      res.json({ ok: true, result });
    } catch (err: any) {
      console.error('[VideoStudio] Composition error:', err);
      const isValidationErr = err.message && (
        err.message.includes('INVALID_') ||
        err.message.includes('_NOT_FOUND') ||
        err.message.includes('_MISMATCH') ||
        err.message.includes('_FILE_MISSING') ||
        err.message.includes('COMPOSED_VIDEO_')
      );
      const statusCode = isValidationErr ? 400 : 500;
      res.status(statusCode).json({ error: err.message || 'Video composition failed' });
    }
  });

  // 4. Save composed video to user's video library
  router.post('/save', (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int(),
        animationId: z.number().int(),
        title: z.string().min(1).max(200),
        description: z.string().max(1000).optional(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']),
        resolution: z.string().min(3),
        width: z.number().int().min(64),
        height: z.number().int().min(64),
        durationSec: z.number().min(0.5).max(300),
        fps: z.number().int().min(15).max(60).optional().default(30),
        videoUrl: z.string().min(1),
        thumbnailUrl: z.string().optional(),
        sha256: z.string().min(32),
        fileSize: z.number().int().min(1),
        compositionConfig: z.any().optional(),
        audioConfig: z.any().optional(),
        subtitleConfig: z.any().optional(),
      });

      const p = schema.safeParse(req.body);
      if (!p.success) {
        return res.status(400).json({ error: p.error.errors[0].message });
      }

      const userId = uid(req);
      const {
        characterId,
        animationId,
        title,
        description,
        aspectRatio,
        resolution,
        width,
        height,
        durationSec,
        fps,
        videoUrl,
        thumbnailUrl,
        sha256,
        fileSize,
        compositionConfig,
        audioConfig,
        subtitleConfig,
      } = p.data;

      // Verify character ownership
      const character = db.prepare('SELECT id, brandId FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any;
      if (!character) {
        return res.status(404).json({ error: 'Character not found or not owned by user' });
      }

      // Verify animation ownership
      const animation = db.prepare('SELECT id FROM character_animations WHERE id=? AND ownerId=?').get(animationId, userId) as any;
      if (!animation) {
        return res.status(404).json({ error: 'Animation not found or not owned by user' });
      }

      // Verify video file exists on disk
      const videoFilename = path.basename(videoUrl);
      const videoPath = path.resolve('./data/storage/videos', videoFilename);
      if (!fs.existsSync(videoPath)) {
        return res.status(400).json({ error: 'Referenced video file does not exist on disk' });
      }

      // Verify SHA-256 match
      const diskSha = computeFileSha256(videoPath);
      if (diskSha !== sha256) {
        return res.status(400).json({ error: 'SHA-256 digest mismatch with disk video asset' });
      }

      const info = db.prepare(`
        INSERT INTO character_videos (
          ownerId, brandId, characterId, animationId, title, description,
          aspectRatio, resolution, width, height, durationSec, fps,
          videoUrl, thumbnailUrl, sha256, fileSize,
          compositionConfig, audioConfig, subtitleConfig,
          createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `).run(
        userId,
        character.brandId,
        character.id,
        animation.id,
        title,
        description || '',
        aspectRatio,
        resolution,
        width,
        height,
        durationSec,
        fps,
        videoUrl,
        thumbnailUrl || '',
        sha256,
        fileSize,
        JSON.stringify(compositionConfig || {}),
        JSON.stringify(audioConfig || {}),
        JSON.stringify(subtitleConfig || {})
      );

      const savedRow = db.prepare('SELECT * FROM character_videos WHERE id=?').get(info.lastInsertRowid) as any;
      res.status(201).json({ ok: true, video: savedRow });
    } catch (err: any) {
      console.error('[VideoStudio] Save error:', err);
      res.status(500).json({ error: err.message || 'Failed to save composed video asset' });
    }
  });

  // 5. List saved videos (owner-scoped)
  router.get('/', (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const characterId = req.query.characterId ? Number(req.query.characterId) : null;

      let query = 'SELECT * FROM character_videos WHERE ownerId=?';
      const params: any[] = [userId];

      if (characterId) {
        query += ' AND characterId=?';
        params.push(characterId);
      }
      query += ' ORDER BY id DESC';

      const rows = db.prepare(query).all(...params) as any[];
      res.json({ ok: true, videos: rows });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch videos' });
    }
  });

  // 6. Get single saved video (owner-scoped)
  router.get('/:id', (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const row = db.prepare('SELECT * FROM character_videos WHERE id=? AND ownerId=?').get(req.params.id, userId) as any;
      if (!row) {
        return res.status(404).json({ error: 'Video not found' });
      }
      res.json({ ok: true, video: row });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to fetch video' });
    }
  });

  // 7. Delete saved video (owner-scoped)
  router.delete('/:id', (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const row = db.prepare('SELECT * FROM character_videos WHERE id=? AND ownerId=?').get(req.params.id, userId) as any;
      if (!row) {
        return res.status(404).json({ error: 'Video not found' });
      }

      if (row.videoUrl) {
        const fPath = path.resolve('./data/storage/videos', path.basename(row.videoUrl));
        if (fs.existsSync(fPath)) {
          try { fs.unlinkSync(fPath); } catch (_) {}
        }
      }
      if (row.thumbnailUrl) {
        const tPath = path.resolve('./data/storage/videos', path.basename(row.thumbnailUrl));
        if (fs.existsSync(tPath)) {
          try { fs.unlinkSync(tPath); } catch (_) {}
        }
      }

      db.prepare('DELETE FROM character_videos WHERE id=? AND ownerId=?').run(req.params.id, userId);
      res.status(204).end();
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to delete video' });
    }
  });

  return router;
}


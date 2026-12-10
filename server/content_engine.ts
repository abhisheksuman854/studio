import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Request, Response, Router } from 'express';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { uid } from './crud.js';
import type { DB } from './db.js';
import { resolveSessionAuth, recordRbacAudit } from './authz.js';
import { ResourceAdmissionError } from './runtime/resource_admission.js';
import { LocalImageProvider } from './providers/image.js';
import { LocalLLMProvider, createDefaultLLMProvider } from './providers/llm.js';
import { OriginalityEngine } from './providers/originality.js';
import { QualityGateEngine } from './providers/quality_gate.js';
import { PlatformAdaptationEngine } from './providers/platform_adaptation.js';
import { LocalTTSProvider } from './providers/tts.js';
import type { BrandContext, SupportedAudioMode, LLMProvider } from './providers/types.js';
import { resolveAudioMode, SUPPORTED_AUDIO_MODES, DEFAULT_AUDIO_MODE } from './providers/types.js';
import { FFmpegVideoProvider, generateSrtContent } from './providers/video.js';
import { AIDanceMotionProvider } from './providers/dance_motion.js';
import { NeuralDanceProvider, formatHumanReadableGpuError } from './providers/neural_dance.js';
import { CharacterGeneratorProvider, type EvaluationContext } from './providers/character_gen.js';
import { ComfyUIAdapterError } from './providers/comfyui_adapter.js';
import { ComfyUIImageJobService } from './providers/comfyui_image_job_service.js';
import { listApprovedWorkflowTemplates } from './providers/comfyui_workflows.js';
import { LivePortraitFaceAnimatorProvider } from './providers/face_animator.js';
import { RAGEngine } from './providers/rag_engine.js';

const execFileAsync = promisify(execFile);

export async function prepareMultiAngleBeatPortrait(
  baseImagePath: string,
  contentItemId: number,
  sceneOrder: number,
  targetDir: string
): Promise<string> {
  const outFile = path.join(targetDir, `beat_prep_${contentItemId}_${sceneOrder}.jpg`);
  if (fs.existsSync(outFile) && fs.existsSync(baseImagePath)) {
    const srcMtime = fs.statSync(baseImagePath).mtimeMs;
    const outMtime = fs.statSync(outFile).mtimeMs;
    if (outMtime >= srcMtime) return outFile;
  }

  const filters = [
    // 1. Medium shot (Intro hook): centered, warm rim light
    'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:(in_w-1080)/2:(in_h-1920)*0.22,eq=contrast=1.04:saturation=1.06',
    // 2. Tight intimate close-up (Mudra & gaze): 1.25x zoom on eyes & chest
    'scale=1350:2400:force_original_aspect_ratio=increase,crop=1080:1920:(in_w-1080)/2:(in_h-1920)*0.18,eq=contrast=1.06:saturation=1.08',
    // 3. Dynamic wide performance angle: showing dynamic attire and stage atmosphere
    'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:(in_w-1080)/2:(in_h-1920)*0.28,eq=contrast=1.05:saturation=1.06',
    // 4. Dramatic high-contrast theatrical angle: climax pose
    'scale=1180:2098:force_original_aspect_ratio=increase,crop=1080:1920:(in_w-1080)/2:(in_h-1920)*0.20,eq=contrast=1.08:saturation=1.08',
    // 5. Warm closing aesthetic: soft glow & elegant finishing pose
    'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:(in_w-1080)/2:(in_h-1920)*0.24,eq=contrast=1.04:saturation=1.05',
  ];

  const filter = filters[(sceneOrder - 1) % filters.length];
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i', baseImagePath,
      '-vf', filter,
      '-q:v', '2',
      outFile,
    ]);
    return outFile;
  } catch {
    return baseImagePath;
  }
}

/**
 * Retrieves the persisted audioMode for a content item from its latest VIDEO asset metadata or jobs record.
 */
export function getPersistedAudioMode(db: DB, contentItemId: number): string | undefined {
  try {
    const videoAsset = db.prepare("SELECT metadata FROM assets WHERE contentItemId=? AND type='VIDEO' ORDER BY id DESC").get(contentItemId) as any;
    if (videoAsset?.metadata) {
      const meta = typeof videoAsset.metadata === 'string' ? JSON.parse(videoAsset.metadata) : videoAsset.metadata;
      if (meta?.audioMode && (SUPPORTED_AUDIO_MODES as readonly string[]).includes(meta.audioMode)) {
        return meta.audioMode;
      }
    }
  } catch {}

  try {
    const job = db.prepare("SELECT inputPayload FROM jobs WHERE contentItemId=? ORDER BY createdAt DESC LIMIT 1").get(contentItemId) as any;
    if (job?.inputPayload) {
      const payload = typeof job.inputPayload === 'string' ? JSON.parse(job.inputPayload) : job.inputPayload;
      if (payload?.audioMode && (SUPPORTED_AUDIO_MODES as readonly string[]).includes(payload.audioMode)) {
        return payload.audioMode;
      }
    }
  } catch {}

  return undefined;
}

export const DANCER_ARCHETYPES = [
  {
    archetypeId: 'priya_desi',
    name: 'Priya "The Royal Desi Siren"',
    role: 'Bollywood & Indo-Classical Fusion',
    region: 'South Asian / Indian',
    regionFlag: '🇮🇳',
    age: 23,
    personality: 'Graceful, seductive, expressive eye movements, regal presence',
    appearance: 'Striking sculpted Indian features, captivating kohl-lined dark almond eyes, radiant warm golden skin, sleek dark wavy hair with maang tikka',
    clothingStyle: 'Embellished royal peacock-blue silk and gold embroidered stage corset with matching lehenga skirt and delicate jhumka earrings',
    visualPrompt: 'Chiaroscuro palace stage lighting, warm golden rim reflections, silk fabric ripples, cinematic Bollywood drama, 8k vertical',
    voiceStyle: 'Samantha',
    tagline: 'Regal Indian classical allure & expressive emotional mastery',
    avatarEmoji: '🪷',
    accentColor: '#3b82f6',
    portraitUrl: '/api/media/images/priya_portrait.jpg',
  },
  {
    archetypeId: 'elena_crimson',
    name: 'Elena "The Crimson Siren"',
    role: 'Flamenco & Latin Tango Soloist',
    region: 'Latina / Hispanic',
    regionFlag: '🇪🇸',
    age: 24,
    personality: 'Sensual, fierce, poised, magnetic eye contact',
    appearance: 'Striking sculpted Latin facial features, intense deep hazel eyes, dark voluminous wavy hair, athletic silhouette',
    clothingStyle: 'Midnight crimson liquid silk high-slit gown with gold accents and dramatic fabric movement',
    visualPrompt: 'High-contrast stage lighting, dramatic backlights, liquid silk ripples, golden haze, intense camera focus on eyes and posture',
    voiceStyle: 'Samantha',
    tagline: 'Passionate rhythm & intoxicating stage presence',
    avatarEmoji: '💃',
    accentColor: '#e11d48',
    portraitUrl: '/api/media/images/elena_portrait.jpg',
  },
  {
    archetypeId: 'mei_kpop',
    name: 'Mei "The Neon K-Pop Muse"',
    role: 'K-Pop Stage & High-Heels Soloist',
    region: 'East Asian',
    regionFlag: '🇯🇵',
    age: 22,
    personality: 'Fierce, captivating, sharp modern glamour, intense eye contact',
    appearance: 'Luminous porcelain complexion, captivating winged cat-eyes, glossy gradient lips, sleek jet-black bob haircut',
    clothingStyle: 'Futuristic metallic lavender and chrome stage corset top with matching high-waisted shorts and thigh-high boots',
    visualPrompt: 'Electric neon cyan and violet stage rim lighting, futuristic stage bokeh, high-energy sharp choreography hits, 8k vertical',
    voiceStyle: 'Moira',
    tagline: 'High-energy futuristic glamour & razor-sharp precision',
    avatarEmoji: '💜',
    accentColor: '#a855f7',
    portraitUrl: '/api/media/images/mei_portrait.jpg',
  },
  {
    archetypeId: 'maya_mystic',
    name: 'Maya "The Shadow Mystic"',
    role: 'Oriental Belly-Fusion & Contemporary',
    region: 'Middle Eastern / Arab',
    regionFlag: '🇦🇪',
    age: 25,
    personality: 'Enigmatic, hypnotic, serene, intense artistic focus',
    appearance: 'Exotic graceful bone structure, piercing almond amber eyes, waist-length braided dark hair with gold cuffs',
    clothingStyle: 'Flowing emerald green silk skirt, structured velvet bodice, delicate antique gold arm cuffs and temple jewelry',
    visualPrompt: 'Violet and emerald neon rim-lighting, stage fog, glossy black reflective floor, fluid body isolations',
    voiceStyle: 'Karen',
    tagline: 'Hypnotic fluid isolations & mystical stage aura',
    avatarEmoji: '🔮',
    accentColor: '#10b981',
    portraitUrl: '/api/media/images/maya_portrait.jpg',
  },
  {
    archetypeId: 'aria_diva',
    name: 'Aria "The Golden Diva"',
    role: 'Cabaret & Broadway Star',
    region: 'Western / American',
    regionFlag: '🇺🇸',
    age: 23,
    personality: 'Playful, confident, ultra-glamorous, seductive smile',
    appearance: 'High cheekbones, luminous golden complexion, warm sparkling eyes, vintage Hollywood platinum-blonde waves',
    clothingStyle: 'Embellished gold crystal fringe corset, sheer satin opera gloves, statement crystal earrings',
    visualPrompt: 'Warm amber spotlights, glittering crystal reflections, cinematic cabaret stage bokeh, slow-motion choreography',
    voiceStyle: 'Victoria',
    tagline: 'High-fashion allure & vintage Broadway glamour',
    avatarEmoji: '✨',
    accentColor: '#f59e0b',
    portraitUrl: '/api/media/images/aria_portrait.jpg',
  },
  {
    archetypeId: 'amara_afro',
    name: 'Amara "The Afro-Goddess Soloist"',
    role: 'Afro-Fusion & Royal Stage Soloist',
    region: 'African / Afro-Diaspora',
    regionFlag: '🇳🇬',
    age: 24,
    personality: 'Commanding, joyful, regal, magnetic stage presence',
    appearance: 'Radiant deep melanin complexion, high sculpted cheekbones, intense dark eyes, intricate cornrow braids crowned with polished gold cuffs',
    clothingStyle: 'Vibrant rich magenta satin and gold filigree stage bodice with matching flowing skirt and gold jewelry',
    visualPrompt: 'Dramatic golden stage rim lighting, vibrant purple and gold bokeh, powerful fluid stage movement, 8k vertical',
    voiceStyle: 'Victoria',
    tagline: 'Royal melanin beauty & intoxicating rhythmic power',
    avatarEmoji: '👑',
    accentColor: '#ec4899',
    portraitUrl: '/api/media/images/amara_portrait.jpg',
  },
  {
    archetypeId: 'zara_temptress',
    name: 'Zara "The Urban Temptress"',
    role: 'Commercial Stage & High-Heels Soloist',
    region: 'European / Modern Stage',
    regionFlag: '🇪🇺',
    age: 22,
    personality: 'Bold, commanding, fearless, sharp modern attitude',
    appearance: 'Sharp angular jawline, sultry cat-eye makeup, sleek high ponytail, powerful sculpted stage presence',
    clothingStyle: 'Glossy black leather & chrome corset top, tailored satin track trousers, 4-inch stage heels',
    visualPrompt: 'Strobe light flashes, neon cyan and magenta rim light, fast-cut cinematic camera angles, razor-sharp rhythm hits',
    voiceStyle: 'Moira',
    tagline: 'Razor-sharp choreography & modern fierce energy',
    avatarEmoji: '⚡',
    accentColor: '#8b5cf6',
    portraitUrl: '/api/media/images/zara_portrait.jpg',
  },
];

export function createContentEngineRouter(db: DB, providers?: { llm?: LLMProvider; ragEngine?: RAGEngine; coordinator?: any; comfyuiJobs?: ComfyUIImageJobService }): Router {
  const router = express.Router();

  const ragEngine = providers?.ragEngine ?? new RAGEngine(db);
  const llm = providers?.llm ?? createDefaultLLMProvider(ragEngine, { coordinator: providers?.coordinator });
  const tts = new LocalTTSProvider();
  const imageProvider = new LocalImageProvider();
  const videoProvider = new FFmpegVideoProvider();
  const characterGen = new CharacterGeneratorProvider(db, providers?.coordinator);
  const comfyuiJobs = providers?.comfyuiJobs ?? new ComfyUIImageJobService({ db, coordinator: providers?.coordinator });

  // RAG Choreography & Consistency Knowledge Store API (Tenant-Scoped)
  router.get('/rag/knowledge', (req: Request, res: Response) => {
    const userId = uid(req);
    const category = req.query.category as string | undefined;
    const items = ragEngine.listKnowledge(userId, category);
    res.json(items);
  });

  router.get('/rag/search', (req: Request, res: Response) => {
    const userId = uid(req);
    const q = (req.query.q as string) || '';
    const category = req.query.category as string | undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 4;
    const results = ragEngine.search(q, { userId, category, limit });
    res.json(results);
  });

  router.post('/rag/knowledge', (req: Request, res: Response) => {
    try {
      const userId = uid(req);

      // Prevent ordinary users from spoofing ownership, provenance, or promoting records to system defaults
      if ('ownerId' in req.body || 'isSystemDefault' in req.body || 'isQuarantined' in req.body || 'seedKey' in req.body) {
        return res.status(400).json({ error: 'Specifying ownerId, isSystemDefault, isQuarantined, or seedKey is forbidden' });
      }

      const schema = z.object({
        category: z.enum(['CHOREOGRAPHY', 'VIRAL_HOOKS', 'CHARACTER_CONSISTENCY', 'SAFETY_POLICY']),
        title: z.string().min(2).max(200),
        content: z.string().min(5).max(10000),
        tags: z.array(z.string().max(50)).max(20).default([]),
        metadata: z.record(z.any()).optional(),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const created = ragEngine.addKnowledge(p.data, userId);
      res.status(201).json({ ok: true, item: created });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to add knowledge item' });
    }
  });

  router.put('/rag/knowledge/:id', (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const id = Number(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: 'Invalid knowledge ID' });

      // Prevent altering ownership, provenance, or system default status
      if ('ownerId' in req.body || 'isSystemDefault' in req.body || 'isQuarantined' in req.body || 'seedKey' in req.body) {
        return res.status(400).json({ error: 'Modifying ownerId, isSystemDefault, isQuarantined, or seedKey is forbidden' });
      }

      const schema = z.object({
        category: z.enum(['CHOREOGRAPHY', 'VIRAL_HOOKS', 'CHARACTER_CONSISTENCY', 'SAFETY_POLICY']).optional(),
        title: z.string().min(2).max(200).optional(),
        content: z.string().min(5).max(10000).optional(),
        tags: z.array(z.string().max(50)).max(20).optional(),
        metadata: z.record(z.any()).optional(),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const result = ragEngine.updateKnowledge(id, userId, p.data);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      res.json({ ok: true, item: result.item });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to update knowledge item' });
    }
  });

  router.delete('/rag/knowledge/:id', (req: Request, res: Response) => {
    try {
      const userId = uid(req);
      const id = Number(req.params.id);
      if (isNaN(id)) return res.status(400).json({ error: 'Invalid knowledge ID' });

      const result = ragEngine.deleteKnowledge(id, userId);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      res.json({ ok: true, message: 'Knowledge item deleted' });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to delete knowledge item' });
    }
  });

  // Dancer Archetypes API
  router.get('/characters/archetypes', (_req: Request, res: Response) => {
    res.json(DANCER_ARCHETYPES);
  });

  // Generate & Persist AI Character Entity with Identity Tokens
  router.post('/characters/generate-entity', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        brandId: z.number().int(),
        name: z.string().min(1).max(100),
        role: z.string().optional(),
        region: z.string().optional(),
        age: z.number().int().min(18).max(90).optional(),
        appearance: z.string().min(3),
        clothingStyle: z.string().min(3),
        personality: z.string().optional(),
        voiceStyle: z.string().optional(),
        customPrompt: z.string().optional(),
        negativePrompt: z.string().optional(),
        seed: z.number().int().optional(),
        referenceImage: z.string().optional(),
        referenceCharacterId: z.number().int().positive().optional(),
        ipAdapterScale: z.number().min(0).max(1).optional(),
        testMock: z.boolean().optional(),
        evaluationOnly: z.boolean().optional(),
        evaluationConfirmed: z.boolean().optional(),
        evaluationPurpose: z.string().optional(),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const userId = uid(req);
      const brand = db.prepare('SELECT id FROM brands WHERE id=? AND ownerId=?').get(p.data.brandId, userId);
      if (!brand) return res.status(404).json({ error: 'Brand not found' });

      let identityReferenceImagePath: string | undefined;
      if (p.data.referenceCharacterId) {
        const refChar = characterGen.getCharacterById(p.data.referenceCharacterId, userId);
        if (!refChar) return res.status(404).json({ error: 'Reference character not found' });
        const rawRef = String(refChar.referenceImage || '');
        const rel = rawRef.startsWith('/api/media/')
          ? rawRef.slice('/api/media/'.length)
          : rawRef.startsWith('/storage/')
          ? rawRef.slice('/storage/'.length)
          : '';
        const storageRoot = path.resolve('./data/storage');
        const resolvedRef = rel ? path.resolve(storageRoot, rel) : '';
        if (!resolvedRef || !resolvedRef.startsWith(storageRoot + path.sep) || !fs.existsSync(resolvedRef)) {
          return res.status(400).json({ error: 'Reference character portrait image is missing on disk.' });
        }
        identityReferenceImagePath = resolvedRef;
      }

      let evaluationContext: EvaluationContext | undefined;
      if (p.data.evaluationOnly) {
        const authCtx = resolveSessionAuth(db, req);
        if (!authCtx) return res.status(401).json({ error: 'not signed in' });
        if (authCtx.role !== 'ROOT_ADMIN' && authCtx.role !== 'SYSTEM_ADMIN') {
          recordRbacAudit(db, {
            actorUserId: authCtx.userId,
            actorRole: authCtx.role,
            action: 'SDXL_EVALUATION_DENIED',
            targetType: 'character_entity',
            tenantId: authCtx.tenantId,
            details: { reason: 'Non-admin attempted evaluationOnly character creation' },
          });
          return res.status(403).json({
            error: 'forbidden: evaluation-only SDXL mode requires ROOT_ADMIN or SYSTEM_ADMIN',
          });
        }
        if (p.data.evaluationConfirmed !== true || !p.data.evaluationPurpose || p.data.evaluationPurpose.trim().length < 10) {
          return res.status(400).json({
            error: 'evaluationOnly mode requires evaluationConfirmed=true and evaluationPurpose (>= 10 characters).',
          });
        }
        evaluationContext = {
          evaluationOnly: true,
          confirmedByAdmin: true,
          evaluationPurpose: p.data.evaluationPurpose.trim(),
          actorUserId: authCtx.userId,
          actorEmail: authCtx.email,
          actorRole: authCtx.role,
        };
        recordRbacAudit(db, {
          actorUserId: authCtx.userId,
          actorRole: authCtx.role,
          action: 'SDXL_EVALUATION_REQUESTED',
          targetType: 'character_entity',
          tenantId: authCtx.tenantId,
          details: { name: p.data.name, evaluationPurpose: evaluationContext.evaluationPurpose },
        });
      }

      const entity = await characterGen.generateAndPersistCharacter({
        ownerId: userId,
        brandId: p.data.brandId,
        name: p.data.name,
        role: p.data.role,
        region: p.data.region,
        age: p.data.age,
        appearance: p.data.appearance,
        clothingStyle: p.data.clothingStyle,
        personality: p.data.personality,
        voiceStyle: p.data.voiceStyle,
        customPrompt: p.data.customPrompt,
        negativePrompt: p.data.negativePrompt,
        seed: p.data.seed,
        referenceImage: p.data.referenceImage,
        referenceCharacterId: p.data.referenceCharacterId,
        identityReferenceImagePath,
        ipAdapterScale: p.data.ipAdapterScale,
        testMock: p.data.testMock,
        evaluationContext,
      });

      res.status(201).json({ ok: true, character: entity });
    } catch (err: any) {
      if (err instanceof ResourceAdmissionError) {
        const status =
          err.code === 'TEMPORARY_RESOURCE_PRESSURE' ? 503 : err.code === 'LICENCE_RESTRICTED' ? 403 : 400;
        return res.status(status).json({ error: err.message, code: err.code });
      }
      res.status(500).json({ error: err.message || 'Failed to generate character entity' });
    }
  });

  // Get Character Identity & Scene Injection Data
  router.get('/characters/:id/identity', (req: Request, res: Response) => {
    const userId = uid(req);
    const char = characterGen.getCharacterById(Number(req.params.id), userId);
    if (!char) return res.status(404).json({ error: 'Character not found' });
    res.json(char);
  });

  // Animate Character Face with LivePortrait
  router.post('/characters/:id/animate-face', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        motionPreset: z.enum(['natural_speaking', 'dramatic_intro', 'subtle_gaze', 'expressive_recital']).default('natural_speaking'),
        durationSec: z.number().int().min(2).max(15).default(4),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const userId = uid(req);
      const char = characterGen.getCharacterById(Number(req.params.id), userId);
      if (!char) return res.status(404).json({ error: 'Character not found' });

      // Find source portrait file
      const imgDir = path.resolve('./data/storage/images');
      let sourcePath = '';
      if (char.referenceImage) {
        const filename = char.referenceImage.split('/').pop() || '';
        const candidate = path.join(imgDir, filename);
        if (fs.existsSync(candidate)) sourcePath = candidate;
      }
      if (!sourcePath) {
        const fallback = path.join(imgDir, 'priya_portrait.jpg');
        if (fs.existsSync(fallback)) sourcePath = fallback;
      }

      if (!sourcePath) {
        return res.status(400).json({ error: 'Character reference image not found on disk' });
      }

      const faceAnimator = new LivePortraitFaceAnimatorProvider();
      const vidDir = path.resolve('./data/storage/videos');
      fs.mkdirSync(vidDir, { recursive: true });
      const outputVideoPath = path.join(vidDir, `animated_face_${char.id}_${Date.now()}.mp4`);

      await faceAnimator.animateFace({
        sourceImagePath: sourcePath,
        motionPreset: p.data.motionPreset,
        durationSec: p.data.durationSec,
        outputVideoPath,
      });

      res.json({
        ok: true,
        characterId: char.id,
        videoUrl: `/api/media/videos/${path.basename(outputVideoPath)}`,
        motionPreset: p.data.motionPreset,
        durationSec: p.data.durationSec,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to animate character face' });
    }
  });

  // Generate / Preview Live Custom Character Portrait
  router.post('/characters/preview-portrait', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        name: z.string().default('Virtual Character'),
        role: z.string().optional(),
        region: z.string().optional(),
        appearance: z.string(),
        clothingStyle: z.string(),
        visualPrompt: z.string().optional(),
        negativePrompt: z.string().optional(),
        seed: z.number().int().optional(),
        referenceCharacterId: z.number().int().positive().optional(),
        ipAdapterScale: z.number().min(0).max(1).optional(),
        testMock: z.boolean().optional(),
        evaluationOnly: z.boolean().optional(),
        evaluationConfirmed: z.boolean().optional(),
        evaluationPurpose: z.string().optional(),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      let evaluationContext: EvaluationContext | undefined;
      if (p.data.evaluationOnly) {
        const authCtx = resolveSessionAuth(db, req);
        if (!authCtx) return res.status(401).json({ error: 'not signed in' });
        if (authCtx.role !== 'ROOT_ADMIN' && authCtx.role !== 'SYSTEM_ADMIN') {
          recordRbacAudit(db, {
            actorUserId: authCtx.userId,
            actorRole: authCtx.role,
            action: 'SDXL_EVALUATION_DENIED',
            targetType: 'portrait_preview',
            tenantId: authCtx.tenantId,
            details: { reason: 'Non-admin attempted evaluationOnly portrait preview' },
          });
          return res.status(403).json({
            error: 'forbidden: evaluation-only SDXL mode requires ROOT_ADMIN or SYSTEM_ADMIN',
          });
        }
        if (p.data.evaluationConfirmed !== true || !p.data.evaluationPurpose || p.data.evaluationPurpose.trim().length < 10) {
          return res.status(400).json({
            error: 'evaluationOnly mode requires evaluationConfirmed=true and evaluationPurpose (>= 10 characters).',
          });
        }
        evaluationContext = {
          evaluationOnly: true,
          confirmedByAdmin: true,
          evaluationPurpose: p.data.evaluationPurpose.trim(),
          actorUserId: authCtx.userId,
          actorEmail: authCtx.email,
          actorRole: authCtx.role,
        };
        recordRbacAudit(db, {
          actorUserId: authCtx.userId,
          actorRole: authCtx.role,
          action: 'SDXL_EVALUATION_REQUESTED',
          targetType: 'portrait_preview',
          tenantId: authCtx.tenantId,
          details: { name: p.data.name, evaluationPurpose: evaluationContext.evaluationPurpose },
        });
      }

      const userId = uid(req);
      let referenceImagePath: string | undefined;
      if (p.data.referenceCharacterId) {
        const refChar = characterGen.getCharacterById(p.data.referenceCharacterId, userId);
        if (!refChar) return res.status(404).json({ error: 'Reference character not found' });
        const rawRef = String(refChar.referenceImage || '');
        const rel = rawRef.startsWith('/api/media/')
          ? rawRef.slice('/api/media/'.length)
          : rawRef.startsWith('/storage/')
          ? rawRef.slice('/storage/'.length)
          : '';
        const storageRoot = path.resolve('./data/storage');
        const resolvedRef = rel ? path.resolve(storageRoot, rel) : '';
        if (!resolvedRef || !resolvedRef.startsWith(storageRoot + path.sep) || !fs.existsSync(resolvedRef)) {
          return res.status(400).json({ error: 'Reference character portrait image is missing on disk.' });
        }
        referenceImagePath = resolvedRef;
      }

      const preview = await characterGen.generatePortraitPreview({
        name: p.data.name,
        role: p.data.role,
        region: p.data.region,
        appearance: p.data.appearance,
        clothingStyle: p.data.clothingStyle,
        visualPrompt: p.data.visualPrompt,
        negativePrompt: p.data.negativePrompt,
        seed: p.data.seed,
        referenceCharacterId: p.data.referenceCharacterId,
        referenceImagePath,
        ipAdapterScale: p.data.ipAdapterScale,
        testMock: p.data.testMock,
        evaluationContext,
      });

      res.json({
        ok: true,
        portraitUrl: preview.previewImageUrl,
        prompt: preview.prompt,
        negativePrompt: preview.negativePrompt,
        seed: preview.seed,
        identityTokens: preview.identityTokens,
        model: preview.model,
        fileSize: preview.fileSize,
        dimensions: preview.dimensions,
        pixelStats: preview.pixelStats,
        timings: preview.timings,
        outputSha256: preview.outputSha256,
        ...(preview.evaluationProvenance ? { evaluationProvenance: preview.evaluationProvenance } : {}),
      });
    } catch (err: any) {
      if (err instanceof ResourceAdmissionError) {
        const status =
          err.code === 'TEMPORARY_RESOURCE_PRESSURE' ? 503 : err.code === 'LICENCE_RESTRICTED' ? 403 : 400;
        return res.status(status).json({ error: err.message, code: err.code });
      }
      res.status(500).json({ error: err.message || 'Failed to generate portrait preview' });
    }
  });

  // ComfyUI Worker Health Check (loopback-only)
  router.get('/characters/comfyui/health', async (_req: Request, res: Response) => {
    const health = await comfyuiJobs.getAdapter().checkHealth();
    res.status(health.healthy ? 200 : 503).json(health);
  });

  // Approved Repository-Owned ComfyUI Workflow Templates
  router.get('/characters/comfyui/workflows', (_req: Request, res: Response) => {
    res.json({ workflows: listApprovedWorkflowTemplates() });
  });

  // Enqueue Async ComfyUI Image Generation Job (with ResourceCoordinator admission)
  router.post('/characters/comfyui/jobs', (req: Request, res: Response) => {
    try {
      const schema = z.object({
        characterId: z.number().int().positive().nullable().optional(),
        generationRequestId: z.string().max(128).optional(),
        name: z.string().max(120).optional(),
        templateId: z.string().max(80).optional(),
        prompt: z.string().min(1).max(2000),
        negativePrompt: z.string().max(2000).optional(),
        width: z.number().int().optional(),
        height: z.number().int().optional(),
        seed: z.number().int().optional(),
        randomizeSeed: z.boolean().optional(),
        steps: z.number().int().optional(),
        cfg: z.number().optional(),
        samplerName: z.string().max(64).optional(),
        scheduler: z.string().max(64).optional(),
        identityConditioning: z
          .object({
            mode: z.enum(['NONE', 'IP_ADAPTER_PLUS_FACE_VIT_H']).optional(),
            referenceImageFilename: z.string().max(160).optional(),
            weight: z.number().optional(),
          })
          .optional(),
        rawWorkflowJson: z.unknown().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.errors[0].message, errorCode: 'INVALID_INPUT' });
      }

      const userId = uid(req);
      if (parsed.data.characterId) {
        const char = characterGen.getCharacterById(parsed.data.characterId, userId);
        if (!char) {
          return res.status(404).json({ error: 'Character not found', errorCode: 'INVALID_INPUT' });
        }
      }

      if (parsed.data.identityConditioning?.referenceImageFilename) {
        const refName = parsed.data.identityConditioning.referenceImageFilename.trim();
        const otherCharRef = db
          .prepare('SELECT ownerId FROM characters WHERE ownerId != ? AND referenceImage LIKE ?')
          .get(userId, `%${refName}%`);
        const otherJobRef = db
          .prepare("SELECT ownerId FROM comfyui_jobs WHERE ownerId != ? AND outputFilename = ?")
          .get(userId, refName);
        if (otherCharRef || otherJobRef) {
          return res.status(403).json({ error: 'Forbidden: reference image belongs to another user', errorCode: 'FORBIDDEN' });
        }
      }

      const job = comfyuiJobs.enqueueJob(userId, parsed.data);
      return res.status(202).json({ ok: true, job });
    } catch (err: any) {
      if (err instanceof ComfyUIAdapterError) {
        return res.status(400).json({ error: err.message, errorCode: err.code, retryable: err.retryable });
      }
      return res.status(500).json({ error: err?.message || 'Failed to enqueue ComfyUI job', errorCode: 'INTERNAL_ERROR' });
    }
  });

  // List ComfyUI Jobs for authenticated user (optionally filtered by characterId)
  router.get('/characters/comfyui/jobs', (req: Request, res: Response) => {
    const userId = uid(req);
    const rawCharId = req.query.characterId ? Number(req.query.characterId) : undefined;
    if (rawCharId !== undefined) {
      if (!Number.isInteger(rawCharId) || rawCharId <= 0) {
        return res.status(400).json({ error: 'Invalid characterId' });
      }
      const char = characterGen.getCharacterById(rawCharId, userId);
      if (!char) {
        return res.status(404).json({ error: 'Character not found' });
      }
    }
    const jobs = comfyuiJobs.listJobs(userId, rawCharId, 20);
    return res.json({ ok: true, jobs });
  });

  // Poll ComfyUI Job Status (genuine states: QUEUED, PREPARING, RUNNING, COMPLETED, FAILED, CANCELLED)
  router.get('/characters/comfyui/jobs/:jobId', (req: Request, res: Response) => {
    const userId = uid(req);
    const job = comfyuiJobs.getJob(req.params.jobId, userId);
    if (!job) {
      return res.status(404).json({ error: 'ComfyUI job not found' });
    }
    return res.json({ ok: true, job });
  });

  // Cancel ComfyUI Job
  router.post('/characters/comfyui/jobs/:jobId/cancel', async (req: Request, res: Response) => {
    const userId = uid(req);
    const job = await comfyuiJobs.cancelJob(req.params.jobId, userId);
    if (!job) {
      return res.status(404).json({ error: 'ComfyUI job not found' });
    }
    return res.json({ ok: true, job });
  });

  // Adopt a Dancer Archetype for Brand
  router.post('/characters/archetypes/adopt', (req: Request, res: Response) => {
    try {
      const schema = z.object({
        brandId: z.number().int(),
        archetypeId: z.string(),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const userId = uid(req);
      const brand = db.prepare('SELECT * FROM brands WHERE id=? AND ownerId=?').get(p.data.brandId, userId) as any;
      if (!brand) return res.status(404).json({ error: 'Brand not found' });

      const arc = DANCER_ARCHETYPES.find((a) => a.archetypeId === p.data.archetypeId);
      if (!arc) return res.status(404).json({ error: 'Archetype not found' });

      const existing = db.prepare('SELECT * FROM characters WHERE brandId=? AND ownerId=? AND name=?').get(brand.id, userId, arc.name) as any;
      if (existing) {
        return res.json({ ok: true, character: existing, alreadyAdopted: true });
      }

      const tokens = characterGen.extractIdentityTokens(arc.appearance, arc.clothingStyle);

      const row = db.prepare(`
        INSERT INTO characters(
          ownerId, brandId, name, description, age, personality, appearance,
          clothingStyle, visualPrompt, negativePrompt, voiceStyle,
          referenceImage, generationModel, generationParameters, identityTokens, metadata, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `).run(
        userId,
        brand.id,
        arc.name,
        `${arc.role} — ${arc.tagline}`,
        arc.age,
        arc.personality,
        arc.appearance,
        arc.clothingStyle,
        arc.visualPrompt,
        'nudity, deformed, bad anatomy, blur, low quality, distortion',
        arc.voiceStyle,
        arc.portraitUrl,
        'CURATED_LUXURY_ARCHETYPE',
        JSON.stringify({ archetypeId: arc.archetypeId, role: arc.role, region: arc.region }),
        JSON.stringify(tokens),
        JSON.stringify({ region: arc.region, flag: arc.regionFlag })
      );

      const created = db.prepare('SELECT * FROM characters WHERE id=?').get(row.lastInsertRowid);
      res.status(201).json({ ok: true, character: created });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to adopt archetype' });
    }
  });

  const getBrandContext = (brandId: number, userId: number): BrandContext => {
    const brand = db.prepare('SELECT * FROM brands WHERE id=? AND ownerId=?').get(brandId, userId) as any;
    if (!brand) throw new Error('Brand not found');

    let audienceProfile: any;
    if (brand.audienceProfileId) {
      audienceProfile = db.prepare('SELECT * FROM audience_profiles WHERE id=? AND ownerId=?').get(brand.audienceProfileId, userId);
    }

    const safeJson = (val: any) => {
      if (typeof val === 'string') {
        try { return JSON.parse(val); } catch { return []; }
      }
      return Array.isArray(val) ? val : [];
    };

    return {
      id: brand.id,
      name: brand.name,
      handle: brand.handle,
      niche: brand.niche,
      tone: brand.tone,
      language: brand.language,
      targetAgeMin: brand.targetAgeMin,
      targetAgeMax: brand.targetAgeMax,
      targetGender: brand.targetGender,
      preferredTopics: safeJson(brand.preferredTopics),
      prohibitedTopics: safeJson(brand.prohibitedTopics),
      visualStyle: brand.visualStyle,
      contentRules: brand.contentRules,
      audienceProfile: audienceProfile ? {
        name: audienceProfile.name,
        interests: safeJson(audienceProfile.interests),
        avoid: safeJson(audienceProfile.avoid),
        tone: audienceProfile.tone,
        preferredDurationSec: audienceProfile.preferredDurationSec,
      } : undefined,
    };
  };

  // Generate Ideas for Brand
  router.post('/ideas/generate', async (req: Request, res: Response) => {
    try {
      const schema = z.object({ brandId: z.number().int(), count: z.number().int().min(1).max(10).optional().default(5) });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const userId = uid(req);
      const brand = getBrandContext(p.data.brandId, userId);

      // Fetch historical fingerprints to check originality
      const history = db.prepare('SELECT title, premise FROM originality_fingerprints WHERE brandId=? AND ownerId=?').all(p.data.brandId, userId) as Array<{ title: string; premise: string }>;

      const rawIdeas = await llm.generateIdeas(brand, p.data.count);
      const savedIdeas: any[] = [];

      for (const idea of rawIdeas) {
        const origCheck = OriginalityEngine.evaluateAgainstHistory(idea.title, idea.premise, history);
        const finalOriginalityScore = Math.min(idea.originalityScore, origCheck.score);

        const isValidScore = typeof idea.potentialScore === 'number' && Number.isFinite(idea.potentialScore) && idea.potentialScore >= 0 && idea.potentialScore <= 100;
        const dbPotentialScore = isValidScore ? Math.round(idea.potentialScore!) : -1;

        const row = db.prepare(`
          INSERT INTO content_ideas(ownerId, brandId, title, premise, category, potentialScore, originalityScore, visualPotentialScore, difficulty, status, audienceFit, tags)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          userId,
          brand.id,
          idea.title,
          idea.premise,
          idea.category,
          dbPotentialScore,
          finalOriginalityScore,
          idea.visualPotentialScore,
          idea.difficulty,
          'DISCOVERED',
          idea.audienceFit,
          JSON.stringify(idea.tags)
        );

        const apiPotentialScore = isValidScore ? Math.round(idea.potentialScore!) : null;

        savedIdeas.push({
          id: row.lastInsertRowid,
          ...idea,
          potentialScore: apiPotentialScore,
          scoreSource: apiPotentialScore !== null ? (idea.scoreSource || 'model') : 'unavailable',
          originalityScore: finalOriginalityScore,
          repetitionWarning: origCheck.warning,
          status: 'DISCOVERED',
        });
      }

      res.status(201).json(savedIdeas);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to generate ideas' });
    }
  });

  // Get Ideas
  router.get('/ideas', (req: Request, res: Response) => {
    const userId = uid(req);
    const brandId = req.query.brandId ? Number(req.query.brandId) : null;
    let query = 'SELECT * FROM content_ideas WHERE ownerId=?';
    const params: any[] = [userId];

    if (brandId) {
      query += ' AND brandId=?';
      params.push(brandId);
    }
    query += ' ORDER BY id DESC LIMIT 50';

    const rows = db.prepare(query).all(...params) as any[];
    const parsed = rows.map((r) => {
      const isValidScore = typeof r.potentialScore === 'number' && Number.isFinite(r.potentialScore) && r.potentialScore >= 0 && r.potentialScore <= 100;
      const potentialScore = isValidScore ? Math.round(r.potentialScore) : null;

      return {
        ...r,
        potentialScore,
        scoreSource: potentialScore !== null ? 'stored' : 'unavailable',
        tags: typeof r.tags === 'string' ? JSON.parse(r.tags) : [],
      };
    });
    res.json(parsed);
  });

  // Accept Idea -> Create Content Item + Script + Scenes
  router.post('/ideas/:id/accept', async (req: Request, res: Response) => {
    try {
      const ideaId = Number(req.params.id);
      const userId = uid(req);
      const characterId = req.body?.characterId ? Number(req.body.characterId) : null;

      const idea = db.prepare('SELECT * FROM content_ideas WHERE id=? AND ownerId=?').get(ideaId, userId) as any;
      if (!idea) return res.status(404).json({ error: 'Idea not found' });

      const brand = getBrandContext(idea.brandId, userId);
      const char = characterId ? (db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(characterId, userId) as any) : null;

      // 1. Generate 5-scene story & script (scoped to authenticated tenant RAG context)
      const story = await llm.generateStory(brand, idea.title, idea.premise, char || undefined, userId);
      const isAiGenerated = story.metadata?.provider === 'ollama' ? 1 : 0;

      // 2. Create content item
      const itemRes = db.prepare(`
        INSERT INTO content_items(ownerId, brandId, title, topic, status, aiGenerated)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(userId, brand.id, idea.title, idea.category, 'DRAFT', isAiGenerated);
      const contentItemId = itemRes.lastInsertRowid as number;

      const scriptRes = db.prepare(`
        INSERT INTO scripts(ownerId, contentItemId, brandId, title, hook, premise, targetDurationSec, language, tone, endingType)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(userId, contentItemId, brand.id, story.title, story.hook, story.premise, story.targetDurationSec, story.language, story.tone, story.endingType);
      const scriptId = scriptRes.lastInsertRowid as number;

      // 3. Insert Scenes
      for (const sc of story.scenes) {
        db.prepare(`
          INSERT INTO scenes(scriptId, sceneOrder, durationSec, narration, dialogue, visualPrompt, voiceDirection, soundEffects, musicDirection, endingType)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(scriptId, sc.sceneOrder, sc.durationSec, sc.narration, sc.dialogue || null, sc.visualPrompt, sc.voiceDirection, sc.soundEffects || null, sc.musicDirection || null, sc.endingType || null);
      }

      // 4. Save originality fingerprint
      db.prepare(`
        INSERT INTO originality_fingerprints(ownerId, brandId, contentItemId, fingerprint, title, premise)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(userId, brand.id, contentItemId, `${idea.title} ${idea.premise}`, idea.title, idea.premise);

      // 5. Update idea status
      db.prepare('UPDATE content_ideas SET status=? WHERE id=?').run('APPROVED', ideaId);

      res.status(201).json({ contentItemId, scriptId, story });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to accept idea' });
    }
  });

  // Create Custom Story from User's Prompt/Premise
  router.post('/content/custom', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        brandId: z.number().int(),
        characterId: z.number().int().optional().nullable(),
        title: z.string().min(1).max(200),
        premise: z.string().min(1).max(2000),
        customScenes: z.array(z.object({
          sceneOrder: z.number().int(),
          durationSec: z.number().int().default(8),
          narration: z.string(),
          visualPrompt: z.string(),
          voiceDirection: z.string().optional(),
          endingType: z.string().optional(),
        })).optional(),
      });

      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const userId = uid(req);
      const brand = getBrandContext(p.data.brandId, userId);
      const char = p.data.characterId
        ? (db.prepare('SELECT * FROM characters WHERE id=? AND ownerId=?').get(p.data.characterId, userId) as any)
        : null;

      // 1. Create content item
      const itemRes = db.prepare(`
        INSERT INTO content_items(ownerId, brandId, title, topic, status, aiGenerated)
        VALUES (?, ?, ?, ?, ?, 1)
      `).run(userId, brand.id, p.data.title, 'Custom Story', 'DRAFT');
      const contentItemId = itemRes.lastInsertRowid as number;

      // 2. Generate or use custom scenes
      let story: any;
      if (p.data.customScenes && p.data.customScenes.length > 0) {
        const totalDuration = p.data.customScenes.reduce((acc, s) => acc + s.durationSec, 0);
        story = {
          title: p.data.title,
          hook: p.data.customScenes[0].narration,
          premise: p.data.premise,
          targetDurationSec: totalDuration,
          language: brand.language || 'English',
          tone: brand.tone || 'custom',
          endingType: 'Custom CTA',
          scenes: p.data.customScenes,
        };
      } else {
        story = await llm.generateStory(brand, p.data.title, p.data.premise, char || undefined, userId);
      }

      const scriptRes = db.prepare(`
        INSERT INTO scripts(ownerId, contentItemId, brandId, title, hook, premise, targetDurationSec, language, tone, endingType)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(userId, contentItemId, brand.id, story.title, story.hook, story.premise, story.targetDurationSec, story.language, story.tone, story.endingType);
      const scriptId = scriptRes.lastInsertRowid as number;

      for (const sc of story.scenes) {
        db.prepare(`
          INSERT INTO scenes(scriptId, sceneOrder, durationSec, narration, dialogue, visualPrompt, voiceDirection, soundEffects, musicDirection, endingType)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(scriptId, sc.sceneOrder, sc.durationSec, sc.narration, null, sc.visualPrompt, sc.voiceDirection || 'Confident, clear, engaging', null, null, sc.endingType || null);
      }

      // Save fingerprint
      db.prepare(`
        INSERT INTO originality_fingerprints(ownerId, brandId, contentItemId, fingerprint, title, premise)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(userId, brand.id, contentItemId, `${p.data.title} ${p.data.premise}`, p.data.title, p.data.premise);

      res.status(201).json({ contentItemId, scriptId, story });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to create custom story' });
    }
  });

  // Edit Scene
  router.patch('/scenes/:id', (req: Request, res: Response) => {
    const sceneId = Number(req.params.id);
    const schema = z.object({
      narration: z.string().optional(),
      visualPrompt: z.string().optional(),
      durationSec: z.number().int().min(1).max(60).optional(),
      voiceDirection: z.string().optional(),
    });
    const p = schema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

    const scene = db.prepare('SELECT * FROM scenes WHERE id=?').get(sceneId) as any;
    if (!scene) return res.status(404).json({ error: 'Scene not found' });

    const fields: string[] = [];
    const vals: any[] = [];
    if (p.data.narration !== undefined) { fields.push('narration=?'); vals.push(p.data.narration); }
    if (p.data.visualPrompt !== undefined) { fields.push('visualPrompt=?'); vals.push(p.data.visualPrompt); }
    if (p.data.durationSec !== undefined) { fields.push('durationSec=?'); vals.push(p.data.durationSec); }
    if (p.data.voiceDirection !== undefined) { fields.push('voiceDirection=?'); vals.push(p.data.voiceDirection); }

    if (fields.length > 0) {
      vals.push(sceneId);
      db.prepare(`UPDATE scenes SET ${fields.join(', ')} WHERE id=?`).run(...vals);
    }

    res.json({ ok: true });
  });

  // Get full content item details (script, scenes, assets, originality)
  router.get('/content/:id/full', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const userId = uid(req);

    const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId) as any;
    if (!item) return res.status(404).json({ error: 'Content item not found' });

    const brand = db.prepare('SELECT id, name, handle, tone, niche FROM brands WHERE id=?').get(item.brandId) as any;
    const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(id) as any;
    const scenes = script ? db.prepare('SELECT * FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) : [];
    const assets = db.prepare('SELECT * FROM assets WHERE contentItemId=? ORDER BY id ASC').all(id) as any[];

    const history = db.prepare('SELECT title, premise FROM originality_fingerprints WHERE brandId=? AND contentItemId!=?').all(item.brandId, id) as any[];
    const originalityReport = script ? OriginalityEngine.evaluateAgainstHistory(script.title, script.premise, history) : null;

    res.json({
      ...item,
      brand,
      script,
      scenes,
      assets,
      originalityReport,
    });
  });

  // Attach AI-Generated or Uploaded Video Clip to a Scene Beat
  router.post('/content/:id/scenes/:sceneId/attach-video', async (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const sceneId = Number(req.params.sceneId);
      const userId = uid(req);

      const schema = z.object({
        videoBase64: z.string().optional(),
        videoUrl: z.string().optional(),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const targetDir = path.resolve('./data/storage/videos');
      fs.mkdirSync(targetDir, { recursive: true });

      const outFile = path.join(targetDir, `clip_${contentItemId}_${sceneId}_${Date.now()}.mp4`);

      if (p.data.videoUrl) {
        const resp = await fetch(p.data.videoUrl);
        if (!resp.ok) throw new Error(`Failed to download video from URL (HTTP ${resp.status})`);
        const buf = await resp.arrayBuffer();
        fs.writeFileSync(outFile, Buffer.from(buf));
      } else if (p.data.videoBase64) {
        const cleanB64 = p.data.videoBase64.replace(/^data:video\/[a-zA-Z0-9]+;base64,/, '');
        fs.writeFileSync(outFile, Buffer.from(cleanB64, 'base64'));
      } else {
        return res.status(400).json({ error: 'Either videoBase64 or videoUrl must be provided' });
      }

      // Record in assets
      db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sceneId);
      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, filePath, mimeType)
        VALUES (?, ?, ?, 'SCENE_VIDEO', 'AIGenerated/Upload', ?, 'video/mp4')
      `).run(userId, contentItemId, sceneId, outFile);

      res.status(201).json({ ok: true, filePath: outFile });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to attach video clip' });
    }
  });

  // Attach Custom Music / Hindi Song Track to Content Item
  router.post('/content/:id/attach-music', async (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const userId = uid(req);

      const schema = z.object({
        audioBase64: z.string().optional(),
        audioUrl: z.string().optional(),
        filename: z.string().optional(),
      });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const targetDir = path.resolve('./data/storage/audio');
      fs.mkdirSync(targetDir, { recursive: true });

      const safeName = p.data.filename
        ? p.data.filename.replace(/[^a-zA-Z0-9_.-]/g, '_')
        : `custom_music_${contentItemId}_${Date.now()}.mp3`;
      const outFile = path.join(targetDir, safeName);

      if (p.data.audioUrl) {
        const resp = await fetch(p.data.audioUrl);
        if (!resp.ok) throw new Error(`Failed to download audio from URL (HTTP ${resp.status})`);
        const buf = await resp.arrayBuffer();
        fs.writeFileSync(outFile, Buffer.from(buf));
      } else if (p.data.audioBase64) {
        const cleanB64 = p.data.audioBase64.replace(/^data:audio\/[a-zA-Z0-9]+;base64,/, '');
        fs.writeFileSync(outFile, Buffer.from(cleanB64, 'base64'));
      } else {
        return res.status(400).json({ error: 'Either audioBase64 or audioUrl must be provided' });
      }

      // Also copy to hindi_music.mp3 as active default
      try {
        fs.copyFileSync(outFile, path.join(targetDir, 'hindi_music.mp3'));
      } catch {}

      // Record in assets
      db.prepare("DELETE FROM assets WHERE contentItemId=? AND type='MUSIC'").run(contentItemId);
      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, type, provider, filePath, mimeType)
        VALUES (?, ?, 'MUSIC', 'CustomUpload', ?, 'audio/mpeg')
      `).run(userId, contentItemId, outFile);

      res.status(201).json({ ok: true, filePath: outFile, filename: path.basename(outFile) });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to attach music track' });
    }
  });

  // Attach Dance Reference Video (via YouTube Short / Video link or file upload) & Auto-Sync to 5 Beats
  // NOTE (Phase 2C.0.4 Security Finding D): Reference video ingestion is disabled fail-closed
  // pending consent, provenance verification, and pose-only processing safeguards.
  router.post('/content/:id/attach-dance-reference', async (_req: Request, res: Response) => {
    return res.status(410).json({
      error: 'REFERENCE_VIDEO_UPLOAD_DISABLED',
      message: 'Reference video ingestion is temporarily disabled pending consent, provenance verification, and pose-only processing safeguards.',
    });
  });

  // Apply Dance Reference Slices to All Scene Beats
  router.post('/content/:id/apply-dance-reference', (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const userId = uid(req);
      const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(contentItemId) as any;
      if (!script) return res.status(404).json({ error: 'Script not found' });
      const scenes = db.prepare('SELECT * FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) as any[];

      let count = 0;
      for (const sc of scenes) {
        const slice = db.prepare("SELECT * FROM assets WHERE contentItemId=? AND sceneId=? AND type='REFERENCE_SLICE' ORDER BY id DESC").get(contentItemId, sc.id) as any;
        if (slice && fs.existsSync(slice.filePath)) {
          db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sc.id);
          db.prepare(`
            INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, filePath, mimeType)
            VALUES (?, ?, ?, 'SCENE_VIDEO', 'DanceReference/PhysicalVideo', ?, 'video/mp4')
          `).run(userId, contentItemId, sc.id, slice.filePath);
          count++;
        }
      }
      res.json({ ok: true, count, message: `Applied authentic dance reference moves to ${count} beats!` });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Apply Dance Reference Slice to a Single Beat
  router.post('/content/:id/scenes/:sceneId/use-reference-slice', (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const sceneId = Number(req.params.sceneId);
      const userId = uid(req);
      const slice = db.prepare("SELECT * FROM assets WHERE contentItemId=? AND sceneId=? AND type='REFERENCE_SLICE' ORDER BY id DESC").get(contentItemId, sceneId) as any;
      if (!slice || !fs.existsSync(slice.filePath)) {
        return res.status(404).json({ error: 'No reference dance slice found for this beat. Please attach a dance reference video first.' });
      }
      db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sceneId);
      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, filePath, mimeType)
        VALUES (?, ?, ?, 'SCENE_VIDEO', 'DanceReference/PhysicalVideo', ?, 'video/mp4')
      `).run(userId, contentItemId, sceneId, slice.filePath);
      res.json({ ok: true, message: 'Authentic dance reference clip applied to beat!' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Clear Scene Video Clip (revert to clean camera motion)
  router.delete('/content/:id/scenes/:sceneId/video', (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const sceneId = Number(req.params.sceneId);
      db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sceneId);
      res.json({ ok: true, message: 'Cleared scene video clip. Beat will now use smooth cinematic camera motion.' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Remove Dance Reference Video
  router.delete('/content/:id/dance-reference', (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      db.prepare("DELETE FROM assets WHERE contentItemId=? AND type='REFERENCE_VIDEO'").run(contentItemId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // 1-Click Auto Animate a Single Scene Beat
  router.post('/content/:id/scenes/:sceneId/auto-animate', async (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const sceneId = Number(req.params.sceneId);
      const userId = uid(req);

      const scene = db.prepare('SELECT * FROM scenes WHERE id=?').get(sceneId) as any;
      if (!scene) return res.status(404).json({ error: 'Scene not found' });

      const targetDir = path.resolve('./data/storage/videos');
      fs.mkdirSync(targetDir, { recursive: true });
      const outFile = path.join(targetDir, `clip_${contentItemId}_${sceneId}_${Date.now()}.mp4`);

      // Find scene's visual or fallback to character portrait
      const imgAsset = (db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' AND sceneId=? ORDER BY id DESC").get(contentItemId, sceneId)
        || db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' ORDER BY id DESC").get(contentItemId)) as any;
      const portraitPath = imgAsset?.filePath && fs.existsSync(imgAsset.filePath)
        ? imgAsset.filePath
        : path.resolve('./data/storage/images/rhea_bralette_portrait.jpg');

      const config = getNeuralConfig();
      const hasGpu = Boolean(config.gpuServerUrl && config.gpuServerUrl.trim());
      let providerUsed = 'AIDanceEngine/Auto';

      if (hasGpu) {
        try {
          const neuralProvider = new NeuralDanceProvider();
          const neuralRes = await neuralProvider.generateNeuralDanceVideo({
            sceneOrder: scene.sceneOrder || 1,
            durationSec: scene.durationSec || 5,
            portraitPath,
            visualPrompt: scene.visualPrompt || 'Bollywood expressive classical fusion dance in rain',
            outputPath: outFile,
            gpuServerUrl: config.gpuServerUrl,
            apiProvider: config.apiProvider,
            apiKey: config.apiKey,
          });
          providerUsed = neuralRes.providerUsed;
        } catch (e: any) {
          console.warn(`[Auto-Animate] Neural GPU failed for scene ${sceneId}, falling back to local motion:`, e.message);
          const danceProvider = new AIDanceMotionProvider();
          await danceProvider.generateDanceClip({
            sceneOrder: scene.sceneOrder || 1,
            durationSec: scene.durationSec || 9,
            portraitPath,
            choreographyType: scene.endingType || 'DANCE',
            outputPath: outFile,
          });
        }
      } else {
        const danceProvider = new AIDanceMotionProvider();
        await danceProvider.generateDanceClip({
          sceneOrder: scene.sceneOrder || 1,
          durationSec: scene.durationSec || 9,
          portraitPath,
          choreographyType: scene.endingType || 'DANCE',
          outputPath: outFile,
        });
      }

      // Record in assets
      db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sceneId);
      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, filePath, mimeType)
        VALUES (?, ?, ?, 'SCENE_VIDEO', ?, ?, 'video/mp4')
      `).run(userId, contentItemId, sceneId, providerUsed, outFile);

      res.status(200).json({ ok: true, filePath: outFile, providerUsed });
    } catch (err: any) {
      console.error('Auto animate error:', err);
      res.status(500).json({ error: err.message || 'Failed to auto-animate scene' });
    }
  });

  // 1-Click Auto Animate All Scenes for a Video Project
  router.post('/content/:id/auto-animate-all', async (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const userId = uid(req);

      const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(contentItemId) as any;
      if (!script) return res.status(400).json({ error: 'No script found for this video' });

      const scenes = db.prepare('SELECT * FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) as any[];
      const targetDir = path.resolve('./data/storage/videos');
      fs.mkdirSync(targetDir, { recursive: true });

      const config = getNeuralConfig();
      const neuralProvider = new NeuralDanceProvider();
      const danceProvider = new AIDanceMotionProvider();
      const results = [];
      const hasGpu = Boolean(config.gpuServerUrl && config.gpuServerUrl.trim());

      const gpuErrors: Array<{ sceneId: number; error: string }> = [];

      for (const sc of scenes) {
        const outFile = path.join(targetDir, `clip_${contentItemId}_${sc.id}_${Date.now()}.mp4`);
        const imgAsset = (db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' AND sceneId=? ORDER BY id DESC").get(contentItemId, sc.id)
          || db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' ORDER BY id DESC").get(contentItemId)) as any;

        // Resolve dancer persona portrait
        let basePortrait = path.resolve('./data/storage/images/zara_portrait.jpg');
        const fullContentText = `${script.title || ''} ${script.premise || ''} ${scenes.map((s) => s.visualPrompt).join(' ')}`.toLowerCase();
        if (fullContentText.includes('priya') || fullContentText.includes('saree')) {
          basePortrait = path.resolve('./data/storage/images/priya_portrait.jpg');
        } else if (fullContentText.includes('rhea') || fullContentText.includes('bralette')) {
          basePortrait = path.resolve('./data/storage/images/rhea_bralette_portrait.jpg');
        } else if (fullContentText.includes('zara')) {
          basePortrait = path.resolve('./data/storage/images/zara_portrait.jpg');
        } else if (fullContentText.includes('elena')) {
          basePortrait = path.resolve('./data/storage/images/elena_portrait.jpg');
        } else if (fullContentText.includes('mei')) {
          basePortrait = path.resolve('./data/storage/images/mei_portrait.jpg');
        } else if (fullContentText.includes('maya')) {
          basePortrait = path.resolve('./data/storage/images/maya_portrait.jpg');
        }

        const sourceImage = imgAsset?.filePath && fs.existsSync(imgAsset.filePath)
          ? imgAsset.filePath
          : basePortrait;

        // Prepare multi-angle framed composition for this specific beat
        const portraitPath = await prepareMultiAngleBeatPortrait(
          sourceImage,
          contentItemId,
          sc.sceneOrder || 1,
          path.resolve('./data/storage/images')
        );

        let providerUsed = 'AIDanceEngine/LocalCameraDrift';

        if (hasGpu) {
          try {
            const neuralRes = await neuralProvider.generateNeuralDanceVideo({
              sceneOrder: sc.sceneOrder || 1,
              durationSec: sc.durationSec || 5,
              portraitPath,
              visualPrompt: sc.visualPrompt || 'Bollywood expressive classical fusion dance in rain',
              outputPath: outFile,
              gpuServerUrl: config.gpuServerUrl,
              apiProvider: config.apiProvider,
              apiKey: config.apiKey,
            });
            providerUsed = neuralRes.providerUsed;
          } catch (e: any) {
            console.warn(`[Auto-Animate] Neural GPU failed for scene ${sc.id}:`, e.message);
            gpuErrors.push({ sceneId: sc.id, error: e.message });
            await danceProvider.generateDanceClip({
              sceneOrder: sc.sceneOrder || 1,
              durationSec: sc.durationSec || 9,
              portraitPath,
              choreographyType: sc.endingType || 'DANCE',
              outputPath: outFile,
            });
          }
        } else {
          await danceProvider.generateDanceClip({
            sceneOrder: sc.sceneOrder || 1,
            durationSec: sc.durationSec || 9,
            portraitPath,
            choreographyType: sc.endingType || 'DANCE',
            outputPath: outFile,
          });
        }

        db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sc.id);
        db.prepare(`
          INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, filePath, mimeType)
          VALUES (?, ?, ?, 'SCENE_VIDEO', ?, ?, 'video/mp4')
        `).run(userId, contentItemId, sc.id, providerUsed, outFile);

        results.push({ sceneId: sc.id, filePath: outFile, providerUsed });
      }

      if (gpuErrors.length > 0) {
        return res.status(200).json({
          ok: false,
          count: results.length,
          results,
          hasGpu,
          isGpuOffline: true,
          error: gpuErrors[0].error,
          fallbackNotice: 'Rendered Studio 2.5D Cinematic Master with smooth face-anchored camera motion as automatic fallback.',
          gpuErrors,
        });
      }

      res.status(200).json({
        ok: true,
        count: results.length,
        results,
        hasGpu,
        notice: hasGpu
          ? '✓ Generated authentic AI neural dance videos via Kaggle GPU!'
          : '✓ Generated 2.5D camera drift previews. Connect Free Kaggle GPU for genuine physical dance moves and hand gestures.',
      });
    } catch (err: any) {
      console.error('Auto animate all error:', err);
      res.status(500).json({ error: err.message || 'Failed to auto-animate all scenes' });
    }
  });

  const NEURAL_CONFIG_FILE = path.resolve('./data/neural_config.json');
  const getNeuralConfig = () => {
    try {
      if (fs.existsSync(NEURAL_CONFIG_FILE)) {
        return JSON.parse(fs.readFileSync(NEURAL_CONFIG_FILE, 'utf8'));
      }
    } catch {}
    return {
      gpuServerUrl: process.env.NEURAL_DANCE_GPU_URL || '',
      apiProvider: 'COLAB_GPU',
      apiKey: '',
    };
  };

  const saveNeuralConfig = (config: any) => {
    fs.mkdirSync(path.dirname(NEURAL_CONFIG_FILE), { recursive: true });
    fs.writeFileSync(NEURAL_CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
  };

  router.get('/settings/neural-dance-config', (_req: Request, res: Response) => {
    res.json(getNeuralConfig());
  });

  router.post('/settings/neural-dance-config', (req: Request, res: Response) => {
    const p = req.body;
    saveNeuralConfig({
      gpuServerUrl: p.gpuServerUrl || '',
      apiProvider: p.apiProvider || 'COLAB_GPU',
      apiKey: p.apiKey || '',
    });
    res.json({ ok: true });
  });

  const testHealthHandler = async (req: Request, res: Response) => {
    const queryUrl = (req.query.url as string) || (req.body?.gpuServerUrl as string);
    const config = getNeuralConfig();
    const targetUrl = queryUrl?.trim() || config.gpuServerUrl;

    if (!targetUrl) {
      return res.json({ connected: false, message: 'No Google Colab / GPU worker URL configured' });
    }
    const cleanUrl = targetUrl.replace(/\/+$/, '');
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const resp = await fetch(`${cleanUrl}/health`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return res.json({
          connected: false,
          statusCode: resp.status,
          message: formatHumanReadableGpuError(resp.status, errText, cleanUrl),
        });
      }
      const data = await resp.json();
      res.json({ connected: true, data });
    } catch (err: any) {
      const isTimeout = err.name === 'AbortError';
      const msg = isTimeout
        ? `Connection to GPU server timed out after 6s (${cleanUrl}). The Colab instance might be sleeping or busy.`
        : `Could not reach GPU server at ${cleanUrl}: ${err.message || 'Network error'}. Is Google Colab running?`;
      res.json({ connected: false, message: msg });
    }
  };

  router.get('/settings/neural-dance-health', testHealthHandler);
  router.post('/settings/neural-dance-health', testHealthHandler);



  // Neural Diffusion Video Generation (MimicMotion / LivePortrait / Cloud GPU)
  router.post('/content/:id/scenes/:sceneId/neural-dance-generate', async (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const sceneId = Number(req.params.sceneId);
      const userId = uid(req);

      const scene = db.prepare('SELECT * FROM scenes WHERE id=?').get(sceneId) as any;
      if (!scene) return res.status(404).json({ error: 'Scene not found' });

      const targetDir = path.resolve('./data/storage/videos');
      fs.mkdirSync(targetDir, { recursive: true });
      const outFile = path.join(targetDir, `neural_clip_${contentItemId}_${sceneId}_${Date.now()}.mp4`);

      const imgAsset = (db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' AND sceneId=? ORDER BY id DESC").get(contentItemId, sceneId)
        || db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' ORDER BY id DESC").get(contentItemId)) as any;
      const portraitPath = imgAsset?.filePath && fs.existsSync(imgAsset.filePath)
        ? imgAsset.filePath
        : path.resolve('./data/storage/images/rhea_bralette_portrait.jpg');

      const config = getNeuralConfig();
      const neuralProvider = new NeuralDanceProvider();

      const { filePath, providerUsed } = await neuralProvider.generateNeuralDanceVideo({
        sceneOrder: scene.sceneOrder || 1,
        durationSec: scene.durationSec || 5,
        portraitPath,
        visualPrompt: scene.visualPrompt || 'Bollywood expressive classical fusion dance in rain',
        outputPath: outFile,
        gpuServerUrl: config.gpuServerUrl,
        apiProvider: config.apiProvider,
        apiKey: config.apiKey,
      });

      db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sceneId);
      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, filePath, mimeType)
        VALUES (?, ?, ?, 'SCENE_VIDEO', ?, ?, 'video/mp4')
      `).run(userId, contentItemId, sceneId, providerUsed, outFile);

      res.status(200).json({ ok: true, filePath, providerUsed });
    } catch (err: any) {
      console.error('Neural dance generation error:', err);
      res.status(500).json({ error: err.message || 'Failed to generate neural dance video' });
    }
  });

  // LivePortrait Facial Expression & Head Motion Generator for Scene Beat
  router.post('/content/:id/scenes/:sceneId/liveportrait-generate', async (req: Request, res: Response) => {
    try {
      const contentItemId = Number(req.params.id);
      const sceneId = Number(req.params.sceneId);
      const userId = uid(req);

      const scene = db.prepare('SELECT * FROM scenes WHERE id=?').get(sceneId) as any;
      if (!scene) return res.status(404).json({ error: 'Scene not found' });

      const targetDir = path.resolve('./data/storage/videos');
      fs.mkdirSync(targetDir, { recursive: true });
      const outFile = path.join(targetDir, `liveportrait_clip_${contentItemId}_${sceneId}_${Date.now()}.mp4`);

      const imgAsset = (db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' AND sceneId=? ORDER BY id DESC").get(contentItemId, sceneId)
        || db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='IMAGE' ORDER BY id DESC").get(contentItemId)) as any;
      const portraitPath = imgAsset?.filePath && fs.existsSync(imgAsset.filePath)
        ? imgAsset.filePath
        : path.resolve('./data/storage/images/priya_portrait.jpg');

      const animator = new LivePortraitFaceAnimatorProvider();
      await animator.animateFace({
        sourceImagePath: portraitPath,
        motionPreset: scene.sceneOrder === 1 ? 'dramatic_intro' : 'natural_speaking',
        durationSec: scene.durationSec || 5,
        outputVideoPath: outFile,
      });

      db.prepare("DELETE FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").run(contentItemId, sceneId);
      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, filePath, mimeType)
        VALUES (?, ?, ?, 'SCENE_VIDEO', 'LivePortrait', ?, 'video/mp4')
      `).run(userId, contentItemId, sceneId, outFile);

      res.status(200).json({ ok: true, filePath: outFile, providerUsed: 'LivePortrait Expression Engine' });
    } catch (err: any) {
      console.error('LivePortrait generation error:', err);
      res.status(500).json({ error: err.message || 'Failed to generate facial animation' });
    }
  });

  // Render Full Vertical 9:16 Video
  router.post('/content/:id/render', async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const userId = uid(req);

      const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId) as any;
      if (!item) return res.status(404).json({ error: 'Content item not found' });

      const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(id) as any;
      if (!script) return res.status(400).json({ error: 'No script found for this content item. Create a script first.' });

      const scenes = db.prepare('SELECT * FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) as any[];
      if (scenes.length === 0) return res.status(400).json({ error: 'Script has no scenes.' });

      const brand = getBrandContext(item.brandId, userId);

      // Create storage directories
      const baseStorage = path.resolve('./data/storage');
      const imgDir = path.join(baseStorage, 'images');
      const audioDir = path.join(baseStorage, 'audio');
      const subDir = path.join(baseStorage, 'subtitles');
      const vidDir = path.join(baseStorage, 'videos');
      [imgDir, audioDir, subDir, vidDir].forEach((d) => fs.mkdirSync(d, { recursive: true }));

      // 1. Audio Track: Pure Music or Voiceover Narration
      const reqAudioMode = (req.body?.audioMode as string) || (req.query?.audioMode as string);
      const persistedAudioMode = getPersistedAudioMode(db, id);
      const resolvedAudio = resolveAudioMode(reqAudioMode, persistedAudioMode);
      if (resolvedAudio.error) {
        return res.status(400).json({ error: resolvedAudio.error });
      }
      const audioMode = resolvedAudio.mode;
      let audioPath = '';

      if (audioMode !== 'music_only') {
        const fullNarration = scenes.map((s) => s.narration).filter(Boolean).join('. ');
        if (fullNarration.trim()) {
          const mainAudioFile = path.join(audioDir, `narration_${id}_${Date.now()}.mp3`);
          const { filePath } = await tts.synthesize(fullNarration, 'Samantha', mainAudioFile);
          audioPath = filePath;

          db.prepare(`
            INSERT INTO assets(ownerId, contentItemId, type, provider, prompt, filePath, mimeType)
            VALUES (?, ?, 'AUDIO', 'LocalTTS', ?, ?, 'audio/mpeg')
          `).run(userId, id, fullNarration, audioPath);
        }
      }

      // 2. Generate Scene Images or Use Moving Dance Video Clips
      const renderedScenes: Array<{ imagePath?: string; videoClipPath?: string; narration: string; durationSec: number }> = [];

      // Find character portrait for this content item / brand
      let characterPortraitPath: string | undefined;
      const charCandidates = db.prepare('SELECT * FROM characters WHERE brandId=? AND ownerId=? ORDER BY id DESC').all(brand.id, userId) as any[];
      const fullContentText = `${item.title || ''} ${item.premise || ''} ${item.hook || ''} ${scenes.map(s => s.visualPrompt).join(' ')}`.toLowerCase();

      let matchedChar = charCandidates.find(c => fullContentText.includes(c.name.toLowerCase()));
      if (!matchedChar && charCandidates.length > 0) {
        matchedChar = charCandidates[0];
      }

      if (matchedChar) {
        const arc = DANCER_ARCHETYPES.find(a => a.name.toLowerCase() === matchedChar.name.toLowerCase());
        if (arc?.portraitUrl) {
          const filename = arc.portraitUrl.split('/').pop() || '';
          const arcPath = path.join(imgDir, filename);
          if (fs.existsSync(arcPath)) characterPortraitPath = arcPath;
        }
      }

      if (!characterPortraitPath) {
        if (fullContentText.includes('zara')) {
          characterPortraitPath = path.join(imgDir, 'zara_portrait.jpg');
        } else if (fullContentText.includes('priya') || fullContentText.includes('saree')) {
          characterPortraitPath = path.join(imgDir, 'priya_portrait.jpg');
        } else if (fullContentText.includes('rhea') || fullContentText.includes('bralette') || fullContentText.includes('backless')) {
          characterPortraitPath = path.join(imgDir, 'rhea_bralette_portrait.jpg');
        } else if (fullContentText.includes('elena') || fullContentText.includes('flamenco')) {
          characterPortraitPath = path.join(imgDir, 'elena_portrait.jpg');
        } else if (fullContentText.includes('mei') || fullContentText.includes('k-pop')) {
          characterPortraitPath = path.join(imgDir, 'mei_portrait.jpg');
        } else if (fullContentText.includes('maya') || fullContentText.includes('belly')) {
          characterPortraitPath = path.join(imgDir, 'maya_portrait.jpg');
        } else if (fullContentText.includes('aria')) {
          characterPortraitPath = path.join(imgDir, 'aria_portrait.jpg');
        } else if (fullContentText.includes('amara')) {
          characterPortraitPath = path.join(imgDir, 'amara_portrait.jpg');
        } else {
          characterPortraitPath = path.join(imgDir, 'zara_portrait.jpg');
        }
      }

      // Multi-angle choreography progression across 5 scene beats (strictly maintaining character facial & costume consistency)
      const getScenePortraitPath = (_sceneOrder: number): string | undefined => {
        return characterPortraitPath;
      };

      for (const sc of scenes) {
        const sceneVideoAsset = db.prepare("SELECT * FROM assets WHERE contentItemId=? AND sceneId=? AND type='SCENE_VIDEO'").get(id, sc.id) as any;
        const refSliceAsset = db.prepare("SELECT * FROM assets WHERE contentItemId=? AND sceneId=? AND type='REFERENCE_SLICE' ORDER BY id DESC").get(id, sc.id) as any;
        let videoClipPath: string | undefined;
        let imgPath: string | undefined;

        if (sceneVideoAsset && fs.existsSync(sceneVideoAsset.filePath)) {
          videoClipPath = sceneVideoAsset.filePath;
        } else if (refSliceAsset && fs.existsSync(refSliceAsset.filePath)) {
          videoClipPath = refSliceAsset.filePath;
        } else {
          const sceneImgFile = path.join(imgDir, `scene_${id}_${sc.sceneOrder}_${Date.now()}.png`);
          const scenePortrait = getScenePortraitPath(sc.sceneOrder);
          const { filePath: genImgPath } = await imageProvider.generateSceneImage(
            sc.visualPrompt,
            brand.visualStyle || 'cinematic',
            sceneImgFile,
            `BEAT ${sc.sceneOrder}: ${sc.endingType || 'DANCE'}`,
            sc.narration,
            scenePortrait
          );
          imgPath = genImgPath;

          db.prepare(`
            INSERT INTO assets(ownerId, contentItemId, sceneId, type, provider, prompt, filePath, mimeType)
            VALUES (?, ?, ?, 'IMAGE', 'LocalImageProvider', ?, ?, 'image/png')
          `).run(userId, id, sc.id, sc.visualPrompt, imgPath);
        }

        renderedScenes.push({
          imagePath: imgPath,
          videoClipPath: videoClipPath,
          narration: sc.narration,
          durationSec: sc.durationSec,
        });
      }

      // 3. Generate Subtitles
      const srtContent = generateSrtContent(renderedScenes);
      const srtFile = path.join(subDir, `subtitles_${id}.srt`);
      fs.writeFileSync(srtFile, srtContent, 'utf8');

      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, type, provider, filePath, mimeType)
        VALUES (?, ?, 'SUBTITLE', 'LocalSubtitles', ?, 'text/plain')
      `).run(userId, id, srtFile);

      // 4. Render Final 9:16 Video with FFmpeg
      const videoOutFile = path.join(vidDir, `short_${id}_master.mp4`);
      const musicAsset = db.prepare("SELECT * FROM assets WHERE contentItemId=? AND type='MUSIC' ORDER BY id DESC").get(id) as any;
      const customMusicPath = musicAsset?.filePath && fs.existsSync(musicAsset.filePath) ? musicAsset.filePath : undefined;

      const { filePath: finalVideoPath, durationSec: totalDuration } = await videoProvider.renderShort({
        scenes: renderedScenes,
        audioTrackPath: audioPath,
        musicTrackPath: customMusicPath,
        audioMode: audioMode as any,
        subtitlesSrtPath: srtFile,
        outputPath: videoOutFile,
        title: item.title,
      });

      db.prepare(`
        INSERT INTO assets(ownerId, contentItemId, type, provider, filePath, mimeType, metadata)
        VALUES (?, ?, 'VIDEO', 'FFmpeg', ?, 'video/mp4', ?)
      `).run(userId, id, finalVideoPath, JSON.stringify({ durationSec: totalDuration, resolution: '1080x1920', aspectRatio: '9:16', audioMode }));

      // 5. Update content item status to READY_FOR_REVIEW
      db.prepare("UPDATE content_items SET status='READY_FOR_REVIEW' WHERE id=?").run(id);

      res.json({
        ok: true,
        contentItemId: id,
        status: 'READY_FOR_REVIEW',
        videoPath: finalVideoPath,
        totalDuration,
      });
    } catch (err: any) {
      console.error('Render pipeline error:', err);
      res.status(500).json({ error: err.message || 'Rendering failed' });
    }
  });

  // Media Streaming Route
  router.get('/media/:type/:filename', (req: Request, res: Response) => {
    const { type, filename } = req.params;
    if (!['images', 'audio', 'videos', 'subtitles'].includes(type)) {
      return res.status(400).json({ error: 'Invalid media type' });
    }

    // Protect against path traversal
    const safeFilename = path.basename(filename);
    const filePath = path.resolve(`./data/storage/${type}/${safeFilename}`);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Media not found' });
    }

    const mimeMap: Record<string, string> = {
      images: 'image/png',
      audio: 'audio/mpeg',
      videos: 'video/mp4',
      subtitles: 'text/plain; charset=utf-8',
    };

    if (mimeMap[type]) {
      res.type(mimeMap[type]);
    }
    res.sendFile(filePath);
  });

  // Evaluate Quality Gate
  router.post('/content/:id/quality-gate', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const userId = uid(req);

      const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId) as any;
      if (!item) return res.status(404).json({ error: 'Content item not found' });

      const evalCharsSchedule = db
        .prepare(
          `SELECT id, referenceImage FROM characters
           WHERE ownerId=? AND (json_extract(metadata, '$.evaluationOnly') = 1 OR json_extract(generationParameters, '$.evaluationOnly') = 1)`
        )
        .all(userId) as any[];
      const scheduleAssets = db.prepare('SELECT * FROM assets WHERE contentItemId=?').all(id) as any[];
      const referencesEvalSchedule =
        evalCharsSchedule.length > 0 &&
        (scheduleAssets.some((a) => {
          const ref = String(a.filePath || a.url || '');
          return evalCharsSchedule.some((c) => {
            const cName = String(c.referenceImage || '').split('/').pop();
            return cName && ref.includes(cName);
          });
        }) ||
          evalCharsSchedule.some((c) =>
            Boolean(db.prepare('SELECT 1 FROM projects WHERE ownerId=? AND brandId=? AND characterId=?').get(userId, item.brandId, c.id))
          ));
      if (referencesEvalSchedule) {
        const authCtx = resolveSessionAuth(db, req);
        if (authCtx) {
          recordRbacAudit(db, {
            actorUserId: authCtx.userId,
            actorRole: authCtx.role,
            action: 'SDXL_EVALUATION_PUBLISH_BLOCKED',
            targetType: 'content_item',
            targetId: id,
            tenantId: authCtx.tenantId,
            details: { endpoint: 'schedule' },
          });
        }
        return res.status(403).json({
          error: 'EVALUATION_ONLY_NOT_PUBLISHABLE: Evaluation-only assets cannot be scheduled for commercial publication.',
        });
      }

      const brand = getBrandContext(item.brandId, userId);
      const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(id) as any;
      if (!script) return res.status(400).json({ error: 'Script missing' });

      const scenes = db.prepare('SELECT * FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) as any[];
      const assets = db.prepare('SELECT * FROM assets WHERE contentItemId=?').all(id) as any[];
      const history = db.prepare('SELECT title, premise FROM originality_fingerprints WHERE brandId=? AND contentItemId!=?').all(item.brandId, id) as any[];

      const reqAudioMode = (req.body?.audioMode as string) || (req.query?.audioMode as string);
      const persistedAudioMode = getPersistedAudioMode(db, id);
      const resolvedAudio = resolveAudioMode(reqAudioMode, persistedAudioMode);
      if (resolvedAudio.error) {
        return res.status(400).json({ error: resolvedAudio.error });
      }

      const report = QualityGateEngine.evaluate({
        brand,
        script,
        scenes,
        assets,
        history,
        audioMode: resolvedAudio.mode,
      });

      db.prepare(`
        INSERT INTO quality_reports(contentItemId, passed, safetyScore, checksJson)
        VALUES (?, ?, ?, ?)
      `).run(id, report.passed ? 1 : 0, report.safetyScore, JSON.stringify(report.checks));

      res.json(report);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Quality Gate evaluation failed' });
    }
  });

  // Approve for Publish
  router.post('/content/:id/approve', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const userId = uid(req);

      const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId) as any;
      if (!item) return res.status(404).json({ error: 'Content item not found' });

      // Block publishing approval if any linked asset or brand character is evaluation-only
      const assets = db.prepare('SELECT * FROM assets WHERE contentItemId=?').all(id) as any[];
      const evalChars = db
        .prepare(
          `SELECT id, name, referenceImage, metadata, generationParameters FROM characters
           WHERE ownerId=? AND (json_extract(metadata, '$.evaluationOnly') = 1 OR json_extract(generationParameters, '$.evaluationOnly') = 1)`
        )
        .all(userId) as any[];
      const referencesEvalAsset =
        evalChars.length > 0 &&
        (assets.some((a) => {
          const ref = String(a.filePath || a.url || '');
          return evalChars.some((c) => {
            const cName = String(c.referenceImage || '').split('/').pop();
            return cName && ref.includes(cName);
          });
        }) ||
          evalChars.some((c) =>
            Boolean(db.prepare('SELECT 1 FROM projects WHERE ownerId=? AND brandId=? AND characterId=?').get(userId, item.brandId, c.id))
          ));
      if (referencesEvalAsset) {
        const authCtx = resolveSessionAuth(db, req);
        if (authCtx) {
          recordRbacAudit(db, {
            actorUserId: authCtx.userId,
            actorRole: authCtx.role,
            action: 'SDXL_EVALUATION_PUBLISH_BLOCKED',
            targetType: 'content_item',
            targetId: id,
            tenantId: authCtx.tenantId,
            details: { endpoint: 'approve' },
          });
        }
        return res.status(403).json({
          error: 'EVALUATION_ONLY_NOT_PUBLISHABLE: Evaluation-only assets cannot be approved for commercial publication.',
        });
      }

      // Run quality gate verification before approving
      const brand = getBrandContext(item.brandId, userId);
      const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(id) as any;
      const scenes = script ? db.prepare('SELECT * FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) as any[] : [];
      const history = db.prepare('SELECT title, premise FROM originality_fingerprints WHERE brandId=? AND contentItemId!=?').all(item.brandId, id) as any[];

      if (script && scenes.length > 0) {
        const reqAudioMode = (req.body?.audioMode as string) || (req.query?.audioMode as string);
        const persistedAudioMode = getPersistedAudioMode(db, id);
        const resolvedAudio = resolveAudioMode(reqAudioMode, persistedAudioMode);
        if (resolvedAudio.error) {
          return res.status(400).json({ error: resolvedAudio.error });
        }

        const qg = QualityGateEngine.evaluate({
          brand,
          script,
          scenes,
          assets,
          history,
          audioMode: resolvedAudio.mode,
        });
        if (!qg.canPublish) {
          return res.status(400).json({ error: 'Cannot approve: Quality Gate checks failed.', qualityReport: qg });
        }
      }

      db.prepare("UPDATE content_items SET status='APPROVED_FOR_PUBLISH' WHERE id=?").run(id);
      res.json({ ok: true, status: 'APPROVED_FOR_PUBLISH' });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Approval failed' });
    }
  });

  // Reject Content
  router.post('/content/:id/reject', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const userId = uid(req);
    const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId);
    if (!item) return res.status(404).json({ error: 'Content item not found' });

    db.prepare("UPDATE content_items SET status='REJECTED' WHERE id=?").run(id);
    res.json({ ok: true, status: 'REJECTED' });
  });

  // Regenerate Single Scene with AI
  router.post('/content/:id/regenerate-scene', async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const userId = uid(req);
      const schema = z.object({ sceneId: z.number().int() });
      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId) as any;
      if (!item) return res.status(404).json({ error: 'Content item not found' });

      const scene = db.prepare('SELECT * FROM scenes WHERE id=?').get(p.data.sceneId) as any;
      if (!scene) return res.status(404).json({ error: 'Scene not found' });

      const brand = getBrandContext(item.brandId, userId);
      const variations = [
        { narration: `In a breathtaking burst of tempo, the performer executes a sudden spin, capturing the golden ambient glow.`, prompt: `Vertical 9:16, dynamic high-speed pirouette, glowing amber lighting, theatrical dust particles, cinematic 8k aesthetic.` },
        { narration: `The stage plunges into deep violet silhouette, leaving only the sound of rhythm and velvet footsteps.`, prompt: `Vertical 9:16, deep violet and cobalt stage silhouette, rim lit contours, high-contrast atmospheric mystery.` },
        { narration: `With effortless precision, every subtle hand motion mirrors the orchestra crescendo in the background.`, prompt: `Vertical 9:16, close-up on expressive dramatic stage gesture, silk costume accents, glowing incandescent chandeliers.` },
      ];

      const chosen = variations[Math.floor(Math.random() * variations.length)];
      db.prepare('UPDATE scenes SET narration=?, visualPrompt=? WHERE id=?').run(chosen.narration, chosen.prompt, scene.id);

      const updated = db.prepare('SELECT * FROM scenes WHERE id=?').get(scene.id);
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Scene regeneration failed' });
    }
  });

  // Get Platform Adaptations
  router.get('/content/:id/adaptations', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const userId = uid(req);

      const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId) as any;
      if (!item) return res.status(404).json({ error: 'Content item not found' });

      const evalCharsSchedule = db
        .prepare(
          `SELECT id, referenceImage FROM characters
           WHERE ownerId=? AND (json_extract(metadata, '$.evaluationOnly') = 1 OR json_extract(generationParameters, '$.evaluationOnly') = 1)`
        )
        .all(userId) as any[];
      const scheduleAssets = db.prepare('SELECT * FROM assets WHERE contentItemId=?').all(id) as any[];
      const referencesEvalSchedule =
        evalCharsSchedule.length > 0 &&
        (scheduleAssets.some((a) => {
          const ref = String(a.filePath || a.url || '');
          return evalCharsSchedule.some((c) => {
            const cName = String(c.referenceImage || '').split('/').pop();
            return cName && ref.includes(cName);
          });
        }) ||
          evalCharsSchedule.some((c) =>
            Boolean(db.prepare('SELECT 1 FROM projects WHERE ownerId=? AND brandId=? AND characterId=?').get(userId, item.brandId, c.id))
          ));
      if (referencesEvalSchedule) {
        const authCtx = resolveSessionAuth(db, req);
        if (authCtx) {
          recordRbacAudit(db, {
            actorUserId: authCtx.userId,
            actorRole: authCtx.role,
            action: 'SDXL_EVALUATION_PUBLISH_BLOCKED',
            targetType: 'content_item',
            targetId: id,
            tenantId: authCtx.tenantId,
            details: { endpoint: 'schedule' },
          });
        }
        return res.status(403).json({
          error: 'EVALUATION_ONLY_NOT_PUBLISHABLE: Evaluation-only assets cannot be scheduled for commercial publication.',
        });
      }

      const brand = getBrandContext(item.brandId, userId);
      const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(id) as any;
      if (!script) return res.status(400).json({ error: 'Script missing' });

      const scenes = db.prepare('SELECT sceneOrder, narration FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) as any[];

      const adapted = PlatformAdaptationEngine.adapt(brand, script, scenes);
      res.json(adapted);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Adaptation failed' });
    }
  });

  // Schedule to Publishing Calendar
  router.post('/content/:id/schedule', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const userId = uid(req);

      const schema = z.object({
        platform: z.enum(['YOUTUBE', 'INSTAGRAM', 'TIKTOK', 'ALL']),
        scheduledAt: z.string(), // ISO String or YYYY-MM-DD HH:mm
        customTitle: z.string().optional(),
        customCaption: z.string().optional(),
        customHashtags: z.array(z.string()).optional(),
      });

      const p = schema.safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: p.error.errors[0].message });

      const item = db.prepare('SELECT * FROM content_items WHERE id=? AND ownerId=?').get(id, userId) as any;
      if (!item) return res.status(404).json({ error: 'Content item not found' });

      const evalCharsSchedule = db
        .prepare(
          `SELECT id, referenceImage FROM characters
           WHERE ownerId=? AND (json_extract(metadata, '$.evaluationOnly') = 1 OR json_extract(generationParameters, '$.evaluationOnly') = 1)`
        )
        .all(userId) as any[];
      const scheduleAssets = db.prepare('SELECT * FROM assets WHERE contentItemId=?').all(id) as any[];
      const referencesEvalSchedule =
        evalCharsSchedule.length > 0 &&
        (scheduleAssets.some((a) => {
          const ref = String(a.filePath || a.url || '');
          return evalCharsSchedule.some((c) => {
            const cName = String(c.referenceImage || '').split('/').pop();
            return cName && ref.includes(cName);
          });
        }) ||
          evalCharsSchedule.some((c) =>
            Boolean(db.prepare('SELECT 1 FROM projects WHERE ownerId=? AND brandId=? AND characterId=?').get(userId, item.brandId, c.id))
          ));
      if (referencesEvalSchedule) {
        const authCtx = resolveSessionAuth(db, req);
        if (authCtx) {
          recordRbacAudit(db, {
            actorUserId: authCtx.userId,
            actorRole: authCtx.role,
            action: 'SDXL_EVALUATION_PUBLISH_BLOCKED',
            targetType: 'content_item',
            targetId: id,
            tenantId: authCtx.tenantId,
            details: { endpoint: 'schedule' },
          });
        }
        return res.status(403).json({
          error: 'EVALUATION_ONLY_NOT_PUBLISHABLE: Evaluation-only assets cannot be scheduled for commercial publication.',
        });
      }

      const brand = getBrandContext(item.brandId, userId);
      const script = db.prepare('SELECT * FROM scripts WHERE contentItemId=?').get(id) as any;
      const scenes = script ? db.prepare('SELECT sceneOrder, narration FROM scenes WHERE scriptId=? ORDER BY sceneOrder ASC').all(script.id) as any[] : [];

      const adapted = script ? PlatformAdaptationEngine.adapt(brand, script, scenes) : null;
      const platformsToSchedule = p.data.platform === 'ALL' ? ['YOUTUBE', 'INSTAGRAM', 'TIKTOK'] : [p.data.platform];
      const createdSchedules: any[] = [];

      for (const plt of platformsToSchedule) {
        const pltKey = plt.toLowerCase() as 'youtube' | 'instagram' | 'tiktok';
        const meta = adapted ? (adapted as any)[pltKey] : null;

        const title = p.data.customTitle || meta?.title || item.title;
        const caption = p.data.customCaption || meta?.caption || item.title;
        const hashtags = p.data.customHashtags || meta?.hashtags || [];

        const row = db.prepare(`
          INSERT INTO publishing_schedules(ownerId, brandId, contentItemId, platform, scheduledAt, status, customTitle, customCaption, customHashtags)
          VALUES (?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?)
        `).run(
          userId,
          brand.id,
          id,
          plt,
          p.data.scheduledAt,
          title,
          caption,
          JSON.stringify(hashtags)
        );

        createdSchedules.push({
          id: row.lastInsertRowid,
          platform: plt,
          scheduledAt: p.data.scheduledAt,
          title,
          caption,
          hashtags,
        });
      }

      db.prepare("UPDATE content_items SET status='SCHEDULED' WHERE id=?").run(id);

      res.status(201).json({
        ok: true,
        status: 'SCHEDULED',
        schedules: createdSchedules,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Scheduling failed' });
    }
  });

  // Get Calendar Schedules
  router.get('/schedules', (req: Request, res: Response) => {
    const userId = uid(req);
    const brandId = req.query.brandId ? Number(req.query.brandId) : null;

    let query = `
      SELECT s.*, b.name as brandName, b.handle as brandHandle, c.title as contentTitle
      FROM publishing_schedules s
      JOIN brands b ON s.brandId = b.id
      JOIN content_items c ON s.contentItemId = c.id
      WHERE s.ownerId = ?
    `;
    const params: any[] = [userId];

    if (brandId) {
      query += ' AND s.brandId = ?';
      params.push(brandId);
    }
    query += ' ORDER BY s.scheduledAt ASC';

    const rows = db.prepare(query).all(...params) as any[];
    const parsed = rows.map((r) => ({
      ...r,
      customHashtags: typeof r.customHashtags === 'string' ? JSON.parse(r.customHashtags) : [],
    }));
    res.json(parsed);
  });

  // Cancel Schedule
  router.delete('/schedules/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const userId = uid(req);
    const schedule = db.prepare('SELECT * FROM publishing_schedules WHERE id=? AND ownerId=?').get(id, userId);
    if (!schedule) return res.status(404).json({ error: 'Schedule not found' });

    db.prepare("UPDATE publishing_schedules SET status='CANCELLED' WHERE id=?").run(id);
    res.json({ ok: true });
  });

  return router;
}

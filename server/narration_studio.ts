import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { DB } from './db.js';
import { uid } from './crud.js';
import { RAGEngine } from './providers/rag_engine.js';
import {
  APPROVED_PIPER_VOICES,
  checkPiperAvailability,
  getAvailableVoicesForLanguage,
  sanitizePiperCapabilitiesForClient,
  synthesizeNarrationAudio,
  validateVoiceSelectionForLanguage,
} from './providers/piper_tts.js';
import { NarrationService, validateGeneratedScript } from './providers/narration_service.js';
import {
  ALL_LANGUAGE_CODES,
  buildLanguageRegistryCapabilities,
  getLanguageEntry,
} from './providers/language_registry.js';
import { getLiveAdaptiveNarrationPolicy } from './providers/adaptive_narration_coordinator.js';

export function createNarrationStudioRouter(
  db: DB,
  providers?: {
    ragEngine?: RAGEngine;
    coordinator?: any;
    narrationService?: NarrationService;
    piperAvailabilityCheck?: typeof checkPiperAvailability;
  }
): Router {
  const router = Router();
  const ragEngine = providers?.ragEngine ?? new RAGEngine(db);
  const narration = providers?.narrationService ?? new NarrationService(db, ragEngine, providers?.coordinator);
  const getPiperAvailability = providers?.piperAvailabilityCheck ?? checkPiperAvailability;

  router.get('/capabilities', async (req: Request, res: Response) => {
    const rawPiper = getPiperAvailability();
    const piper = sanitizePiperCapabilitiesForClient(rawPiper);
    const installedVoices = Object.values(APPROVED_PIPER_VOICES).filter((v) =>
      piper.installedVoices.includes(v.id)
    );
    const languages = buildLanguageRegistryCapabilities(piper.installedVoices);
    const voicesByLanguage: Record<string, ReturnType<typeof getAvailableVoicesForLanguage>> = {};
    for (const lang of languages) {
      voicesByLanguage[lang.code] = getAvailableVoicesForLanguage(lang.code, piper.installedVoices);
    }
    const llmModel = process.env.AURAVO_OLLAMA_MODEL || 'qwen2.5:1.5b';
    const requestedLang = typeof req.query?.language === 'string' && req.query.language ? req.query.language : 'en';
    const langEntry = getLanguageEntry(requestedLang);
    const adaptivePolicy = await getLiveAdaptiveNarrationPolicy(llmModel, {
      coordinator: providers?.coordinator,
      languageCode: requestedLang,
      languageScriptStatus: langEntry?.scriptStatus,
    });
    res.json({
      ok: true,
      piper,
      voices: installedVoices,
      installedVoices,
      languages,
      voicesByLanguage,
      llmModel,
      adaptivePolicy,
    });
  });

  router.get('/projects', (req: Request, res: Response) => {
    const userId = uid(req);
    const projects = narration.listProjects(userId);
    res.json({ ok: true, projects });
  });

  router.get('/projects/:id', (req: Request, res: Response) => {
    const userId = uid(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });
    const project = narration.getProject(id, userId);
    if (!project) return res.status(404).json({ error: 'Narration project not found' });
    res.json({ ok: true, project });
  });

  router.post('/projects', (req: Request, res: Response) => {
    const schema = z.object({
      title: z.string().min(1).max(160),
      topic: z.string().min(1).max(2000),
      brandId: z.number().int().positive().nullable().optional(),
      characterId: z.number().int().positive().nullable().optional(),
      sourceText: z.string().max(15000).nullable().optional(),
      referenceText: z.string().max(15000).nullable().optional(),
      language: z.enum(ALL_LANGUAGE_CODES).default('en'),
      targetDurationSec: z.number().int().min(10).max(600).default(60),
      format: z.string().max(64).default('narration'),
      audience: z.string().max(200).nullable().optional(),
      tone: z.string().max(200).nullable().optional(),
      callToAction: z.string().max(400).nullable().optional(),
      generatedScript: z.string().max(25000).nullable().optional(),
      approvedScript: z.string().max(25000).nullable().optional(),
      isApproved: z.boolean().optional(),
      scenes: z.array(z.any()).optional(),
      llmProvider: z.string().max(80).nullable().optional(),
      llmModel: z.string().max(80).nullable().optional(),
      llmMetadata: z.record(z.any()).optional(),
      ragSources: z.array(z.any()).optional(),
      ttsVoice: z.string().max(80).nullable().optional(),
      ttsSpeed: z.number().min(0.65).max(1.6).optional(),
      audioMode: z.enum(['narration_only', 'narration_and_music', 'music_only']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    if (parsed.data.brandId) {
      const b = db.prepare('SELECT 1 FROM brands WHERE id=? AND ownerId=?').get(parsed.data.brandId, userId);
      if (!b) return res.status(404).json({ error: 'Brand not found' });
    }
    if (parsed.data.characterId) {
      const c = db.prepare('SELECT 1 FROM characters WHERE id=? AND ownerId=?').get(parsed.data.characterId, userId);
      if (!c) return res.status(404).json({ error: 'Character not found' });
    }

    const project = narration.createProject(userId, {
      ...parsed.data,
      status: parsed.data.isApproved ? 'SCRIPT_APPROVED' : 'DRAFT',
    });
    res.status(201).json({ ok: true, project });
  });

  router.patch('/projects/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const schema = z.object({
      title: z.string().min(1).max(160).optional(),
      topic: z.string().min(1).max(2000).optional(),
      sourceText: z.string().max(15000).nullable().optional(),
      referenceText: z.string().max(15000).nullable().optional(),
      language: z.enum(ALL_LANGUAGE_CODES).optional(),
      targetDurationSec: z.number().int().min(10).max(600).optional(),
      format: z.string().max(64).optional(),
      audience: z.string().max(200).nullable().optional(),
      tone: z.string().max(200).nullable().optional(),
      callToAction: z.string().max(400).nullable().optional(),
      generatedScript: z.string().max(25000).nullable().optional(),
      approvedScript: z.string().max(25000).nullable().optional(),
      isApproved: z.boolean().optional(),
      scenes: z.array(z.any()).optional(),
      ttsVoice: z.string().max(80).nullable().optional(),
      ttsSpeed: z.number().min(0.65).max(1.6).optional(),
      audioMode: z.enum(['narration_only', 'narration_and_music', 'music_only']).optional(),
      musicVolume: z.number().min(0.05).max(0.8).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    if (parsed.data.isApproved) {
      const existing = narration.getProject(id, userId);
      if (!existing) return res.status(404).json({ error: 'Narration project not found' });
      const scriptToApprove = (parsed.data.approvedScript ?? parsed.data.generatedScript ?? existing.approvedScript ?? existing.generatedScript ?? '').trim();
      const val = validateGeneratedScript(scriptToApprove, {
        targetDurationSec: parsed.data.targetDurationSec ?? existing.targetDurationSec,
        language: parsed.data.language ?? existing.language,
        topic: parsed.data.topic ?? existing.topic,
        action: 'generate',
      });
      const severeLanguageRejection =
        (parsed.data.language ?? existing.language) === 'bn' &&
        (!/[\u0980-\u09FF]/.test(scriptToApprove) || Boolean(val.rejected && !val.truncated));
      if (!scriptToApprove || severeLanguageRejection || val.truncated) {
        return res.status(400).json({
          error: val.warnings[0] || 'Cannot approve an incomplete or language-invalid script.',
          validation: val,
        });
      }
    }
    const updated = narration.updateProject(id, userId, {
      ...parsed.data,
      status: parsed.data.isApproved ? 'SCRIPT_APPROVED' : undefined,
    });
    if (!updated) return res.status(404).json({ error: 'Narration project not found' });
    res.json({ ok: true, project: updated });
  });

  router.delete('/projects/:id', (req: Request, res: Response) => {
    const userId = uid(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });
    const deleted = narration.deleteProject(id, userId);
    if (!deleted) return res.status(404).json({ error: 'Narration project not found' });
    res.json({ ok: true });
  });

  router.post('/generate-script', async (req: Request, res: Response) => {
    const schema = z.object({
      action: z.enum(['generate', 'transform', 'rewrite_section', 'shorten', 'expand', 'change_tone']).default('generate'),
      topic: z.string().min(1).max(2000),
      sourceText: z.string().max(15000).optional(),
      selectedSection: z.string().max(5000).optional(),
      referenceText: z.string().max(15000).optional(),
      language: z.enum(ALL_LANGUAGE_CODES).default('en'),
      targetDurationSec: z.number().int().min(10).max(600).default(60),
      format: z.string().max(64).default('narration'),
      audience: z.string().max(200).optional(),
      tone: z.string().max(200).optional(),
      callToAction: z.string().max(400).optional(),
      brandId: z.number().int().positive().nullable().optional(),
      characterId: z.number().int().positive().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    if (parsed.data.brandId) {
      const b = db.prepare('SELECT 1 FROM brands WHERE id=? AND ownerId=?').get(parsed.data.brandId, userId);
      if (!b) return res.status(404).json({ error: 'Brand not found' });
    }
    if (parsed.data.characterId) {
      const c = db.prepare('SELECT 1 FROM characters WHERE id=? AND ownerId=?').get(parsed.data.characterId, userId);
      if (!c) return res.status(404).json({ error: 'Character not found' });
    }

    try {
      const result = await narration.generateOrTransformScript({
        ownerId: userId,
        ...parsed.data,
      });
      res.json({ ok: true, result });
    } catch (err: any) {
      const isNotImplemented = typeof err?.message === 'string' && err.message.includes('LANGUAGE_NOT_IMPLEMENTED');
      res.status(isNotImplemented ? 422 : 400).json({
        error: err?.message || 'Script generation failed.',
        code: isNotImplemented ? 'LANGUAGE_NOT_IMPLEMENTED' : undefined,
        preservesScript: true,
      });
    }
  });

  router.post('/projects/:id/synthesize', async (req: Request, res: Response) => {
    const userId = uid(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const project = narration.getProject(id, userId);
    if (!project) return res.status(404).json({ error: 'Narration project not found' });

    const schema = z.object({
      voiceId: z.string().max(80).optional(),
      speed: z.number().min(0.65).max(1.6).optional(),
      pauseMs: z.number().int().min(0).max(2000).optional(),
      audioMode: z.enum(['narration_only', 'narration_and_music', 'music_only']).optional(),
      musicVolume: z.number().min(0.05).max(0.8).optional(),
      normalizeAudio: z.boolean().optional(),
      fadeInSec: z.number().min(0).max(3).optional(),
      fadeOutSec: z.number().min(0).max(3).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const audioMode = parsed.data.audioMode || project.audioMode || 'narration_only';
    if (audioMode !== 'music_only' && !project.isApproved) {
      return res.status(400).json({
        error: 'Script must be explicitly approved before generating spoken narration audio.',
      });
    }

    const spokenText = (project.approvedScript || project.generatedScript || '').trim();
    if (audioMode !== 'music_only' && !spokenText) {
      return res.status(400).json({ error: 'Approved script is empty.' });
    }

    if (audioMode !== 'music_only') {
      const requestedVoice = parsed.data.voiceId || project.ttsVoice || (project.language === 'bn' ? 'bn_BD_google_medium' : 'en_US_ljspeech_medium');
      const piper = getPiperAvailability();
      const voiceCheck = validateVoiceSelectionForLanguage(requestedVoice, project.language, piper.installedVoices);
      if (!voiceCheck.ok) {
        return res.status(400).json({ error: voiceCheck.error });
      }
    }

    try {
      const audioRes = await synthesizeNarrationAudio({
        ownerId: userId,
        projectId: project.id,
        text: spokenText,
        language: project.language,
        voiceId: parsed.data.voiceId || project.ttsVoice || undefined,
        speed: parsed.data.speed ?? project.ttsSpeed,
        pauseMs: parsed.data.pauseMs,
        audioMode,
        musicTrackPath: project.musicTrackPath || undefined,
        musicVolume: parsed.data.musicVolume ?? project.musicVolume,
        normalizeAudio: parsed.data.normalizeAudio,
        fadeInSec: parsed.data.fadeInSec,
        fadeOutSec: parsed.data.fadeOutSec,
        coordinator: providers?.coordinator,
      });

      const estDur = project.llmMetadata?.estimatedDurationSec ?? null;
      const deviationSec = Number((audioRes.durationSec - project.targetDurationSec).toFixed(2));
      const withinTolerance = Math.abs(deviationSec) <= Math.max(8, Math.round(project.targetDurationSec * 0.2));
      const updated = narration.updateProject(project.id, userId, {
        ttsEngine: audioRes.ttsEngine,
        ttsVoice: audioRes.voiceId,
        ttsSpeed: parsed.data.speed ?? project.ttsSpeed,
        audioMode,
        audioWavUrl: audioRes.wavUrl,
        audioMp3Url: audioRes.mp3Url,
        audioDurationSec: audioRes.durationSec,
        subtitleSrtUrl: audioRes.srtUrl,
        segmentTimings: audioRes.segments,
        llmMetadata: {
          ...(project.llmMetadata || {}),
          audioDurationComparison: {
            requestedDurationSec: project.targetDurationSec,
            estimatedDurationSec: estDur,
            actualAudioDurationSec: audioRes.durationSec,
            deviationSec,
            withinTolerance,
          },
        },
        status: 'AUDIO_READY',
      });

      return res.json({ ok: true, project: updated, audio: audioRes });
    } catch (err: any) {
      narration.updateProject(project.id, userId, { status: 'FAILED' });
      return res.status(500).json({ error: err?.message || 'Audio synthesis failed' });
    }
  });

  router.get('/projects/:id/video-handoff', (req: Request, res: Response) => {
    const userId = uid(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });
    const handoff = narration.getVideoStudioHandoff(id, userId);
    if (!handoff) return res.status(404).json({ error: 'Narration project not found' });
    res.json({ ok: true, handoff });
  });

  return router;
}

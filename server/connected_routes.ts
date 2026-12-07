import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import type { DB } from './db.js';
import { uid } from './crud.js';
import type { RAGEngine } from './providers/rag_engine.js';
import { NarrationService } from './providers/narration_service.js';
import { ALL_LANGUAGE_CODES } from './providers/language_registry.js';
import type { AdaptiveExecutionPlanner } from './runtime/adaptive_planner.js';
import {
  ConnectedSceneSchema,
  SceneMotionSchema,
  computeWorkflowStages,
  deterministicScenesFromScript,
  parseConnectedMetadata,
  sceneDependencyFingerprint,
  type ConnectedWorkflowMetadata,
} from './runtime/connected_project.js';
import {
  isTaskEligibleOnReadiness,
  PendingGenerationTaskSchema,
  reassessDeferredTasks,
} from './runtime/project_portability.js';
import { synthesizeNarrationAudio } from './providers/piper_tts.js';
import path from 'node:path';
import fs from 'node:fs';

export function recoverInterruptedDeferredTasks(db: DB): number {
  let recovered = 0;
  try {
    const rows = db.prepare('SELECT id, ownerId, metadata FROM projects').all() as any[];
    for (const r of rows) {
      let raw: any;
      try {
        raw = JSON.parse(r.metadata || '{}');
      } catch {
        continue;
      }
      if (!Array.isArray(raw?.pendingGenerations)) continue;
      let changed = false;
      const nextTasks = raw.pendingGenerations.map((t: any) => {
        if (t && (t.status === 'RUNNING' || t.status === 'SUBMITTED')) {
          changed = true;
          recovered++;
          return {
            ...t,
            status: 'FAILED',
            error: 'Interrupted by server restart; ready to retry',
            updatedAt: new Date().toISOString(),
          };
        }
        return t;
      });
      if (changed) {
        db.prepare('UPDATE projects SET metadata = ? WHERE id = ? AND ownerId = ?').run(
          JSON.stringify({ ...raw, pendingGenerations: nextTasks }),
          r.id,
          r.ownerId
        );
      }
    }
  } catch {
    // ignore if projects table is not yet initialized in unit test
  }
  return recovered;
}

function checkRevisionConflict(
  req: Request,
  res: Response,
  meta: ConnectedWorkflowMetadata
): boolean {
  const bodyRev = typeof req.body?.expectedRevision === 'number' ? req.body.expectedRevision : undefined;
  const headerRevRaw = req.headers['x-expected-revision'];
  const headerRev = typeof headerRevRaw === 'string' && /^\d+$/.test(headerRevRaw) ? Number(headerRevRaw) : undefined;
  const expected = bodyRev ?? headerRev;
  if (expected !== undefined && expected !== meta.revision) {
    res.status(409).json({
      error: 'CONFLICT_STALE_REVISION',
      currentRevision: meta.revision,
      message: 'This project was updated elsewhere. Reload the latest version before saving.',
    });
    return true;
  }
  return false;
}

export function createConnectedWorkflowRouter(
  db: DB,
  deps: {
    ragEngine: RAGEngine;
    coordinator?: any;
    narrationService?: NarrationService;
    planner: AdaptiveExecutionPlanner;
    storageRoot?: string;
    deferredTaskExecutor?: (args: {
      projectId: number;
      ownerId: number;
      task: any;
      meta: ConnectedWorkflowMetadata;
    }) => Promise<{ outputAssetLogicalId?: string; outputMediaUrl?: string; durationSec?: number }>;
  }
): Router {
  const router = Router();
  const storageRoot = path.resolve(deps.storageRoot ?? './data/storage');
  const narrationSvc =
    deps.narrationService ?? new NarrationService(db, deps.ragEngine, deps.coordinator);
  recoverInterruptedDeferredTasks(db);

  const loadOwnedProject = (projectId: number, ownerId: number) => {
    const row = db
      .prepare('SELECT * FROM projects WHERE id = ? AND ownerId = ?')
      .get(projectId, ownerId) as any;
    if (!row) return null;
    const meta = parseConnectedMetadata(row.metadata);
    return { row, meta };
  };

  const buildProjectPayload = async (row: any, meta: ConnectedWorkflowMetadata, ownerId: number) => {
    const state = await deps.planner.probeReadiness(false);
    const sdxlReady = state.readiness.comfyuiSdxlReady;
    const videoPlanDecision = deps.planner.planOperation('video_rendering', state);
    const motionPlanDecision = deps.planner.planOperation('motion_generation', state);

    const stages = computeWorkflowStages(row.name, meta, {
      sdxlReady,
      motionReady: motionPlanDecision.status === 'SUPPORTED',
      videoReady: videoPlanDecision.status === 'SUPPORTED',
    });

    // Resolve tenant-owned assigned characters for scenes
    const allCharIds = Array.from(
      new Set(meta.scenes.flatMap((s) => s.characterIds).filter((id) => Number.isInteger(id) && id > 0))
    );
    const assignedCharacters =
      allCharIds.length > 0
        ? (db
            .prepare(
              `SELECT id, name, description, personality, appearance, voiceStyle, referenceImage FROM characters WHERE ownerId = ? AND id IN (${allCharIds.map(() => '?').join(',')})`
            )
            .all(ownerId, ...allCharIds) as any[])
        : [];

    const hasScript = Boolean(meta.narration.approvedScript || meta.narration.script || meta.script);
    const parsedTasks = (Array.isArray(meta.pendingGenerations) ? meta.pendingGenerations : [])
      .map((t) => PendingGenerationTaskSchema.safeParse(t))
      .filter((r) => r.success)
      .map((r) => r.data);
    const reassessedTasks = reassessDeferredTasks(parsedTasks, state.readiness, hasScript);

    return {
      id: row.id,
      brandId: row.brandId,
      name: row.name,
      description: row.description,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      metadata: meta,
      stages,
      assignedCharacters,
      deferredTasksSummary: {
        total: reassessedTasks.tasks.length,
        ...reassessedTasks.counts,
        tasks: reassessedTasks.tasks,
      },
      capabilities: {
        activeProfile: state.activeProfile,
        narrationScriptReady: deps.planner.planOperation('narration_script', state).status === 'SUPPORTED',
        narrationAudioReady: deps.planner.planOperation('narration_audio', state).status === 'SUPPORTED',
        imageGenerationReady: sdxlReady,
        motionPreparationOnly: !sdxlReady,
        videoRenderReady: videoPlanDecision.status === 'SUPPORTED',
      },
    };
  };

  // 1. List connected projects
  router.get('/projects', async (req: Request, res: Response) => {
    const userId = uid(req);
    const rows = db
      .prepare('SELECT * FROM projects WHERE ownerId = ? ORDER BY id DESC LIMIT 50')
      .all(userId) as any[];
    const items = [];
    for (const r of rows) {
      const meta = parseConnectedMetadata(r.metadata);
      items.push(await buildProjectPayload(r, meta, userId));
    }
    res.json({ ok: true, projects: items });
  });

  // 2. Get single connected project
  router.get('/projects/:id', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });
    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;
    res.json({ ok: true, project: await buildProjectPayload(found.row, found.meta, userId) });
  });

  // 3. Create connected project from brief
  router.post('/projects', async (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(1).max(160),
      storyBrief: z.string().min(1).max(8000),
      description: z.string().max(4000).optional(),
      language: z.enum(ALL_LANGUAGE_CODES).default('en'),
      audience: z.string().max(200).default('general creators'),
      format: z.string().max(64).default('narration'),
      tone: z.string().max(200).default('emotional storytelling'),
      targetDurationSec: z.number().int().min(15).max(300).default(60),
      brandId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    let brandId = parsed.data.brandId;
    if (brandId) {
      const ownBrand = db.prepare('SELECT id FROM brands WHERE id = ? AND ownerId = ?').get(brandId, userId);
      if (!ownBrand) return res.status(404).json({ error: 'Brand not found' });
    } else {
      const b = db.prepare('SELECT id FROM brands WHERE ownerId = ? ORDER BY id ASC LIMIT 1').get(userId) as { id: number } | undefined;
      if (b) {
        brandId = b.id;
      } else {
        const insB = db
          .prepare("INSERT INTO brands(ownerId, name, niche, tone, contentRules) VALUES(?, 'Personal Studio', 'Creative Storytelling', 'Natural', '')")
          .run(userId);
        brandId = Number(insB.lastInsertRowid);
      }
    }

    const meta = parseConnectedMetadata(
      JSON.stringify({
        storyBrief: parsed.data.storyBrief,
        language: parsed.data.language,
        audience: parsed.data.audience,
        format: parsed.data.format,
        tone: parsed.data.tone,
        targetDurationSec: parsed.data.targetDurationSec,
      })
    );

    const ins = db
      .prepare('INSERT INTO projects(ownerId, brandId, name, description, status, metadata) VALUES(?, ?, ?, ?, ?, ?)')
      .run(userId, brandId, parsed.data.name.trim(), parsed.data.description ?? parsed.data.storyBrief.slice(0, 240), 'ACTIVE', JSON.stringify(meta));

    const created = loadOwnedProject(Number(ins.lastInsertRowid), userId)!;
    res.status(201).json({ ok: true, project: await buildProjectPayload(created.row, created.meta, userId) });
  });

  // 4. Update brief / intent
  router.patch('/projects/:id/brief', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });
    const schema = z.object({
      name: z.string().min(1).max(160).optional(),
      storyBrief: z.string().min(1).max(8000).optional(),
      language: z.enum(ALL_LANGUAGE_CODES).optional(),
      audience: z.string().max(200).optional(),
      format: z.string().max(64).optional(),
      tone: z.string().max(200).optional(),
      targetDurationSec: z.number().int().min(15).max(300).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;
    if (checkRevisionConflict(req, res, found.meta)) return;

    const nextMeta: ConnectedWorkflowMetadata = {
      ...found.meta,
      revision: found.meta.revision + 1,
      storyBrief: parsed.data.storyBrief ?? found.meta.storyBrief,
      language: parsed.data.language ?? found.meta.language,
      audience: parsed.data.audience ?? found.meta.audience,
      format: parsed.data.format ?? found.meta.format,
      tone: parsed.data.tone ?? found.meta.tone,
      targetDurationSec: parsed.data.targetDurationSec ?? found.meta.targetDurationSec,
    };

    db.prepare('UPDATE projects SET name = ?, metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      parsed.data.name ?? found.row.name,
      JSON.stringify(nextMeta),
      id,
      userId
    );
    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 5. Generate narration script via existing NarrationService (Ollama + RAG + fallback)
  router.post('/projects/:id/narration/generate', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;
    if (checkRevisionConflict(req, res, found.meta)) return;

    if (found.meta.narration.isApproved && req.body?.confirmOverwriteApproved !== true) {
      return res.status(409).json({
        error: 'APPROVED_SCRIPT_EXISTS',
        message: 'An approved script already exists. Confirm before replacing it.',
      });
    }

    const gen = await narrationSvc.generateOrTransformScript({
      ownerId: userId,
      action: 'generate',
      topic: found.meta.storyBrief || found.row.name,
      language: found.meta.language,
      targetDurationSec: found.meta.targetDurationSec,
      format: found.meta.format,
      audience: found.meta.audience,
      tone: found.meta.tone,
    });

    const nextVersion = found.meta.narration.scriptVersion + 1;
    const prevScripts = [...found.meta.narration.previousScripts];
    if (found.meta.narration.script.trim()) {
      prevScripts.push({
        version: found.meta.narration.scriptVersion,
        script: found.meta.narration.script,
        savedAt: new Date().toISOString(),
      });
    }

    let narrationProjectId = found.meta.narration.narrationProjectId;
    db.transaction(() => {
      if (narrationProjectId) {
        narrationSvc.updateProject(narrationProjectId, userId, {
          title: gen.title || found.row.name,
          topic: found.meta.storyBrief || found.row.name,
          generatedScript: gen.script,
          isApproved: false,
          status: 'DRAFT',
        });
      } else {
        const np = narrationSvc.createProject(userId, {
          title: gen.title || found.row.name,
          topic: found.meta.storyBrief || found.row.name,
          brandId: found.row.brandId,
          language: found.meta.language,
          targetDurationSec: found.meta.targetDurationSec,
          format: found.meta.format,
          audience: found.meta.audience,
          tone: found.meta.tone,
          generatedScript: gen.script,
          isApproved: false,
          status: 'DRAFT',
        });
        narrationProjectId = np.id;
      }

      const nextMeta: ConnectedWorkflowMetadata = {
        ...found.meta,
        revision: found.meta.revision + 1,
        script: gen.script,
        narration: {
          ...found.meta.narration,
          narrationProjectId,
          script: gen.script,
          isApproved: false,
          approvedAt: null,
          scriptVersion: nextVersion,
          previousScripts: prevScripts.slice(-10),
          sourceType: gen.isLlmGenerated ? 'LOCAL_LLM' : 'DETERMINISTIC_FALLBACK',
        },
      };
      db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
        JSON.stringify(nextMeta),
        id,
        userId
      );
    })();

    const updated = loadOwnedProject(id, userId)!;
    res.json({
      ok: true,
      generation: {
        isLlmGenerated: gen.isLlmGenerated,
        llmProvider: gen.llmProvider,
        wordCount: gen.wordCount,
        estimatedDurationSec: gen.estimatedDurationSec,
        ragRelevance: gen.ragRelevance,
        validation: gen.validation,
      },
      project: await buildProjectPayload(updated.row, updated.meta, userId),
    });
  });

  // 6. Edit or approve narration script (preserves previous versions; marks scenes stale on change)
  router.patch('/projects/:id/narration', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const schema = z.object({
      script: z.string().max(25000).optional(),
      approve: z.boolean().optional(),
      audioWavUrl: z.string().max(500).nullable().optional(),
      audioMp3Url: z.string().max(500).nullable().optional(),
      subtitleSrtUrl: z.string().max(500).nullable().optional(),
      audioDurationSec: z.number().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;

    const nextScript = parsed.data.script !== undefined ? parsed.data.script : found.meta.narration.script;
    if (parsed.data.approve && !nextScript.trim()) {
      return res.status(400).json({ error: 'Cannot approve an empty narration script' });
    }

    // Validate safe media URLs if provided
    for (const url of [parsed.data.audioWavUrl, parsed.data.audioMp3Url, parsed.data.subtitleSrtUrl]) {
      if (url && (!url.startsWith('/api/media/') || url.includes('..'))) {
        return res.status(400).json({ error: 'Invalid media reference URL' });
      }
    }

    const scriptChanged = parsed.data.script !== undefined && parsed.data.script !== found.meta.narration.script;
    const prevScripts = [...found.meta.narration.previousScripts];
    if (scriptChanged && found.meta.narration.script.trim()) {
      prevScripts.push({
        version: found.meta.narration.scriptVersion,
        script: found.meta.narration.script,
        savedAt: new Date().toISOString(),
      });
    }

    const nextVersion = scriptChanged ? found.meta.narration.scriptVersion + 1 : found.meta.narration.scriptVersion;
    const nextApproved = parsed.data.approve === true ? true : scriptChanged ? false : found.meta.narration.isApproved;

    db.transaction(() => {
      let npId = found.meta.narration.narrationProjectId;
      if (npId) {
        narrationSvc.updateProject(npId, userId, {
          generatedScript: nextScript,
          approvedScript: nextApproved ? nextScript : null,
          isApproved: nextApproved,
          status: nextApproved ? 'SCRIPT_APPROVED' : 'DRAFT',
        });
      } else if (nextScript.trim()) {
        const np = narrationSvc.createProject(userId, {
          title: found.row.name,
          topic: found.meta.storyBrief || found.row.name,
          brandId: found.row.brandId,
          language: found.meta.language,
          targetDurationSec: found.meta.targetDurationSec,
          generatedScript: nextScript,
          approvedScript: nextApproved ? nextScript : null,
          isApproved: nextApproved,
          status: nextApproved ? 'SCRIPT_APPROVED' : 'DRAFT',
        });
        npId = np.id;
      }

      const nextMeta: ConnectedWorkflowMetadata = {
        ...found.meta,
        revision: found.meta.revision + 1,
        script: nextScript,
        narration: {
          ...found.meta.narration,
          narrationProjectId: npId,
          script: nextScript,
          approvedScript: nextApproved ? nextScript : found.meta.narration.approvedScript,
          isApproved: nextApproved,
          approvedAt: nextApproved ? new Date().toISOString() : null,
          scriptVersion: nextVersion,
          approvedScriptVersion: nextApproved ? nextVersion : found.meta.narration.approvedScriptVersion,
          previousScripts: prevScripts.slice(-10),
          sourceType: found.meta.narration.sourceType === 'NONE' ? 'MANUAL' : found.meta.narration.sourceType,
          audioWavUrl: parsed.data.audioWavUrl !== undefined ? parsed.data.audioWavUrl : found.meta.narration.audioWavUrl,
          audioMp3Url: parsed.data.audioMp3Url !== undefined ? parsed.data.audioMp3Url : found.meta.narration.audioMp3Url,
          subtitleSrtUrl: parsed.data.subtitleSrtUrl !== undefined ? parsed.data.subtitleSrtUrl : found.meta.narration.subtitleSrtUrl,
          audioDurationSec: parsed.data.audioDurationSec !== undefined ? parsed.data.audioDurationSec : found.meta.narration.audioDurationSec,
        },
      };

      db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
        JSON.stringify(nextMeta),
        id,
        userId
      );
    })();

    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 7. Convert approved script into structured scenes (deterministic parser; asks confirmation if scenes exist)
  router.post('/projects/:id/scenes/from-narration', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;

    if (!found.meta.narration.isApproved || !found.meta.narration.approvedScript?.trim()) {
      return res.status(400).json({ error: 'Approve your narration script before building scenes' });
    }

    if (found.meta.scenes.length > 0 && req.body?.confirmReplace !== true) {
      return res.status(409).json({
        error: 'SCENES_ALREADY_EXIST',
        message: 'Existing scenes will be replaced. Confirm to regenerate scenes from the approved script.',
      });
    }

    const scenes = deterministicScenesFromScript(
      found.meta.narration.approvedScript,
      found.meta.targetDurationSec
    );
    const nextMeta: ConnectedWorkflowMetadata = {
      ...found.meta,
      revision: found.meta.revision + 1,
      scenes,
      scenesVersion: found.meta.scenesVersion + 1,
      scenesGeneratedFromScriptVersion: found.meta.narration.scriptVersion,
    };

    db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      JSON.stringify(nextMeta),
      id,
      userId
    );
    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, parserUsed: 'DETERMINISTIC_PARSER', project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 8. Save / edit / reorder / delete scenes
  router.put('/projects/:id/scenes', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const schema = z.object({ scenes: z.array(ConnectedSceneSchema) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;

    // Verify every referenced characterId belongs to this tenant
    const allCharIds = Array.from(new Set(parsed.data.scenes.flatMap((s) => s.characterIds)));
    if (allCharIds.length > 0) {
      const ownedCount = (
        db
          .prepare(`SELECT COUNT(*) AS cnt FROM characters WHERE ownerId = ? AND id IN (${allCharIds.map(() => '?').join(',')})`)
          .get(userId, ...allCharIds) as { cnt: number }
      ).cnt;
      if (ownedCount !== allCharIds.length) {
        return res.status(403).json({ error: 'Forbidden: character reference does not belong to your account' });
      }
    }

    const oldById = new Map(found.meta.scenes.map((s) => [s.id, s]));
    const renumbered = parsed.data.scenes.map((s, idx) => {
      const prev = oldById.get(s.id);
      const changed = !prev || sceneDependencyFingerprint(prev) !== sceneDependencyFingerprint(s);
      const nextMotion =
        changed && s.motion && s.motion.status !== 'NOT_STARTED'
          ? { ...s.motion, status: 'READY_FOR_REVIEW' as const }
          : s.motion;
      return { ...s, sceneNumber: idx + 1, motion: nextMotion };
    });

    const nextMeta: ConnectedWorkflowMetadata = {
      ...found.meta,
      revision: found.meta.revision + 1,
      scenes: renumbered,
      scenesVersion: found.meta.scenesVersion + 1,
      scenesGeneratedFromScriptVersion:
        found.meta.scenesGeneratedFromScriptVersion ?? found.meta.narration.scriptVersion,
    };

    db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      JSON.stringify(nextMeta),
      id,
      userId
    );
    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 9. Assign existing or newly created character to a scene (strictly tenant-isolated)
  router.put('/projects/:id/scenes/:sceneId/characters', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const { sceneId } = req.params;
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const schema = z.object({
      characterIds: z.array(z.number().int().positive()).optional(),
      createCharacter: z
        .object({
          name: z.string().min(1).max(120),
          description: z.string().max(2000).default(''),
          personality: z.string().max(1000).default(''),
          voiceStyle: z.string().max(500).default(''),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;

    const sceneIdx = found.meta.scenes.findIndex((s) => s.id === sceneId);
    if (sceneIdx === -1) return res.status(404).json({ error: 'Scene not found' });

    const nextIds = [...(parsed.data.characterIds ?? found.meta.scenes[sceneIdx].characterIds)];
    if (nextIds.length > 0) {
      const ownedCount = (
        db
          .prepare(`SELECT COUNT(*) AS cnt FROM characters WHERE ownerId = ? AND id IN (${nextIds.map(() => '?').join(',')})`)
          .get(userId, ...nextIds) as { cnt: number }
      ).cnt;
      if (ownedCount !== new Set(nextIds).size) {
        return res.status(403).json({ error: 'Forbidden: character does not belong to your account' });
      }
    }

    db.transaction(() => {
      if (parsed.data.createCharacter) {
        const ch = parsed.data.createCharacter;
        const insChar = db
          .prepare(
            `INSERT INTO characters(ownerId, brandId, name, description, personality, appearance, voiceStyle, metadata)
             VALUES(?, ?, ?, ?, ?, '', ?, ?)`
          )
          .run(
            userId,
            found.row.brandId,
            ch.name.trim(),
            ch.description,
            ch.personality,
            ch.voiceStyle,
            JSON.stringify({ source: 'CONNECTED_WORKFLOW_PREPARATION', projectId: id, sceneId })
          );
        nextIds.push(Number(insChar.lastInsertRowid));
      }

      const uniqueIds = Array.from(new Set(nextIds));
      const nextScenes = found.meta.scenes.map((s, idx) =>
        idx === sceneIdx
          ? {
              ...s,
              characterIds: uniqueIds,
              motion:
                s.motion && s.motion.status !== 'NOT_STARTED'
                  ? { ...s.motion, status: 'READY_FOR_REVIEW' as const }
                  : s.motion,
            }
          : s
      );
      const nextMeta: ConnectedWorkflowMetadata = {
        ...found.meta,
        revision: found.meta.revision + 1,
        scenes: nextScenes,
        charactersVersion: found.meta.charactersVersion + 1,
        charactersSyncedFromScenesVersion: found.meta.scenesVersion,
      };
      db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
        JSON.stringify(nextMeta),
        id,
        userId
      );
    })();

    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 10. Prepare motion & shot instructions for a scene
  router.put('/projects/:id/scenes/:sceneId/motion', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const { sceneId } = req.params;
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const parsed = SceneMotionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;

    const sceneIdx = found.meta.scenes.findIndex((s) => s.id === sceneId);
    if (sceneIdx === -1) return res.status(404).json({ error: 'Scene not found' });

    const state = await deps.planner.probeReadiness(false);
    const motionSupported = deps.planner.planOperation('motion_generation', state).status === 'SUPPORTED';

    const nextScenes = found.meta.scenes.map((s, idx) =>
      idx === sceneIdx
        ? {
            ...s,
            motion: {
              ...parsed.data,
              status: motionSupported ? ('READY_FOR_REVIEW' as const) : ('PREPARATION_ONLY' as const),
            },
          }
        : s
    );

    const nextMeta: ConnectedWorkflowMetadata = {
      ...found.meta,
      revision: found.meta.revision + 1,
      scenes: nextScenes,
      motionVersion: found.meta.motionVersion + 1,
      motionSyncedFromScenesVersion: found.meta.scenesVersion,
      motionSyncedFromCharactersVersion: found.meta.charactersVersion,
    };
    db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      JSON.stringify(nextMeta),
      id,
      userId
    );
    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 11. Prepare / hand off connected Video Studio project (idempotent; preserves preparation-only state)
  router.post('/projects/:id/video-prepare', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const schema = z.object({
      title: z.string().min(1).max(200).optional(),
      aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;
    if (found.meta.scenes.length === 0) {
      return res.status(400).json({ error: 'Add or generate at least one scene before preparing a video project' });
    }

    const state = await deps.planner.probeReadiness(false);
    const sdxlReady = state.readiness.comfyuiSdxlReady;
    const videoDecision = deps.planner.planOperation('video_rendering', state);

    const missingCapabilities: string[] = [];
    const deferredNotes: string[] = [];
    if (!sdxlReady) {
      missingCapabilities.push('Photorealistic portrait/scene image generation');
      deferredNotes.push('Scene visual descriptions and character assignments are saved as placeholders for later image generation.');
    }
    if (!found.meta.narration.audioMp3Url && !found.meta.narration.audioWavUrl) {
      deferredNotes.push('Spoken audio has not been generated yet; script and timing segments are preserved.');
    }

    const videoTitle = parsed.data.title || found.meta.videoPlan.title || found.row.name;
    const nextPending = [...found.meta.pendingGenerations];
    if (!sdxlReady && !nextPending.some((t: any) => t.targetSlot === 'video_scenes_images')) {
      nextPending.push({
        id: `vid_prep_${crypto.randomBytes(4).toString('hex')}`,
        type: 'VIDEO_EXPORT',
        prompt: `${videoTitle} (${found.meta.scenes.length} scenes)`,
        targetSlot: 'video_scenes_images',
        status: 'PENDING_DEFERRED',
        createdAt: new Date().toISOString(),
      });
    }

    const nextMeta: ConnectedWorkflowMetadata = {
      ...found.meta,
      revision: found.meta.revision + 1,
      pendingGenerations: nextPending,
      videoPlan: {
        videoProjectId: found.meta.videoPlan.videoProjectId ?? id,
        title: videoTitle,
        aspectRatio: parsed.data.aspectRatio,
        status: sdxlReady && videoDecision.status === 'SUPPORTED' ? 'READY_FOR_REVIEW' : 'PREPARATION_ONLY',
        handoffReady: true,
        missingCapabilities,
        deferredNotes,
        preparedAt: new Date().toISOString(),
        preparedFromScriptVersion: found.meta.narration.scriptVersion,
        preparedFromScenesVersion: found.meta.scenesVersion,
        preparedFromCharactersVersion: found.meta.charactersVersion,
        preparedFromMotionVersion: found.meta.motionVersion,
      },
    };

    db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      JSON.stringify(nextMeta),
      id,
      userId
    );
    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 11b. Reconcile / confirm review of downstream stages without discarding user edits
  router.post('/projects/:id/reconcile', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const schema = z.object({
      stage: z.enum(['scenes', 'characters', 'motion', 'video', 'all']).default('all'),
      expectedRevision: z.number().int().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });
    if (checkRevisionConflict(req, res, found.meta)) return;

    const st = parsed.data.stage;
    const state = await deps.planner.probeReadiness(false);
    const motionSupported = deps.planner.planOperation('motion_generation', state).status === 'SUPPORTED';

    const nextMeta: ConnectedWorkflowMetadata = {
      ...found.meta,
      revision: found.meta.revision + 1,
    };

    if (st === 'scenes' || st === 'all') {
      nextMeta.scenesGeneratedFromScriptVersion = nextMeta.narration.scriptVersion;
    }
    if (st === 'characters' || st === 'all') {
      nextMeta.charactersSyncedFromScenesVersion = nextMeta.scenesVersion;
    }
    if (st === 'motion' || st === 'all') {
      nextMeta.motionSyncedFromScenesVersion = nextMeta.scenesVersion;
      nextMeta.motionSyncedFromCharactersVersion = nextMeta.charactersVersion;
      nextMeta.scenes = nextMeta.scenes.map((sc) =>
        sc.motion && sc.motion.status === 'READY_FOR_REVIEW'
          ? { ...sc, motion: { ...sc.motion, status: motionSupported ? ('APPROVED' as const) : ('PREPARATION_ONLY' as const) } }
          : sc
      );
    }
    if ((st === 'video' || st === 'all') && nextMeta.videoPlan.preparedAt) {
      nextMeta.videoPlan = {
        ...nextMeta.videoPlan,
        preparedFromScriptVersion: nextMeta.narration.scriptVersion,
        preparedFromScenesVersion: nextMeta.scenesVersion,
        preparedFromCharactersVersion: nextMeta.charactersVersion,
        preparedFromMotionVersion: nextMeta.motionVersion,
      };
    }

    db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      JSON.stringify(nextMeta),
      id,
      userId
    );
    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  // 12. Atomic project deletion: deletes ONLY exclusively-owned project & narration records; preserves shared characters & media
  router.delete('/projects/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });
    const userId = uid(req);

    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });

    const npId = found.meta.narration.narrationProjectId;
    db.transaction(() => {
      const delProj = db.prepare('DELETE FROM projects WHERE id = ? AND ownerId = ?').run(id, userId);
      if (delProj.changes === 0) throw new Error('Project not found');

      if (npId) {
        // Only delete linked narration_project if no other project owned by this user references it
        const otherRefs = db
          .prepare('SELECT id, metadata FROM projects WHERE ownerId = ?')
          .all(userId) as any[];
        const stillReferenced = otherRefs.some((r) => {
          try {
            const m = JSON.parse(r.metadata || '{}');
            return m?.narration?.narrationProjectId === npId;
          } catch {
            return false;
          }
        });
        if (!stillReferenced) {
          db.prepare('DELETE FROM narration_projects WHERE id = ? AND ownerId = ?').run(npId, userId);
        }
      }
    })();

    res.json({ ok: true, preservedSharedCharacters: true });
  });

  // 13. Explicitly resume an eligible deferred task (idempotent, ResourceCoordinator-locked)
  router.post('/projects/:id/tasks/:taskId/resume', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const taskId = String(req.params.taskId || '').trim();
    if (!Number.isInteger(id) || id <= 0 || !taskId) {
      return res.status(400).json({ error: 'Invalid project or task id' });
    }

    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });

    const tasks = Array.isArray(found.meta.pendingGenerations) ? [...found.meta.pendingGenerations] : [];
    const idx = tasks.findIndex((t: any) => t?.id === taskId);
    if (idx === -1) return res.status(404).json({ error: 'Deferred task not found' });

    const task = PendingGenerationTaskSchema.parse(tasks[idx]);
    if (task.status === 'SUBMITTED' || task.status === 'RUNNING') {
      return res.status(409).json({
        error: 'TASK_ALREADY_IN_PROGRESS',
        message: 'This task is already running.',
      });
    }
    if (task.status === 'COMPLETED' || task.status === 'CANCELLED') {
      return res.status(409).json({
        error: 'TASK_ALREADY_FINALIZED',
        message: `Task is already ${task.status}.`,
      });
    }

    const state = await deps.planner.probeReadiness(false);
    const hasScript = Boolean(
      found.meta.narration.approvedScript || found.meta.narration.script || found.meta.script
    );
    const eligibility = isTaskEligibleOnReadiness(task.type, state.readiness, hasScript);
    if (!eligibility.eligible) {
      return res.status(409).json({
        error: 'DEFERRED_TASK_BLOCKED_ON_DEVICE',
        message: eligibility.reason,
      });
    }

    const now = new Date().toISOString();
    const updateTaskState = (patch: Record<string, any>) => {
      const latest = loadOwnedProject(id, userId);
      if (!latest) return;
      const list = Array.isArray(latest.meta.pendingGenerations) ? [...latest.meta.pendingGenerations] : [];
      const tIdx = list.findIndex((t: any) => t?.id === taskId);
      if (tIdx === -1) return;
      list[tIdx] = { ...list[tIdx], ...patch, updatedAt: new Date().toISOString() };
      const nextMeta = { ...latest.meta, revision: latest.meta.revision + 1, pendingGenerations: list };
      db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
        JSON.stringify(nextMeta),
        id,
        userId
      );
    };

    // Transition ELIGIBLE -> SUBMITTED -> RUNNING before acquiring coordinator lock
    updateTaskState({ status: 'SUBMITTED', error: undefined });
    updateTaskState({ status: 'RUNNING', createdAt: task.createdAt || now });

    const workload = task.type === 'NARRATION_AUDIO' ? 'AUDIO_PROCESSING' : task.type === 'CHARACTER_PORTRAIT' ? 'SDXL' : 'CPU_VIDEO_RENDER';
    const ownerKey = `user:${userId}`;
    const lease = deps.coordinator
      ? await deps.coordinator.acquire(workload, ownerKey, {
          metadata: { projectId: id, taskId: task.id },
        })
      : null;

    try {
      let result: { outputAssetLogicalId?: string; outputMediaUrl?: string; durationSec?: number } = {};

      if (deps.deferredTaskExecutor) {
        result = await deps.deferredTaskExecutor({ projectId: id, ownerId: userId, task, meta: found.meta });
      } else if (task.type === 'NARRATION_AUDIO') {
        const scriptText = found.meta.narration.approvedScript || found.meta.narration.script || found.meta.script;
        const synth = await synthesizeNarrationAudio({
          ownerId: userId,
          projectId: id,
          text: scriptText,
          language: found.meta.language,
        });
        const relPath = synth.wavUrl.startsWith('/api/media/') ? synth.wavUrl.slice('/api/media/'.length) : synth.wavUrl;
        result = {
          outputAssetLogicalId: relPath,
          outputMediaUrl: synth.wavUrl,
          durationSec: synth.durationSec,
        };
      } else {
        throw new Error(`No automatic local executor configured for deferred task type ${task.type}`);
      }

      const latest = loadOwnedProject(id, userId);
      if (latest) {
        const list = Array.isArray(latest.meta.pendingGenerations) ? [...latest.meta.pendingGenerations] : [];
        const tIdx = list.findIndex((t: any) => t?.id === taskId);
        if (tIdx !== -1) {
          list[tIdx] = {
            ...list[tIdx],
            status: 'COMPLETED',
            completedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            outputAssetLogicalId: result.outputAssetLogicalId,
            outputMediaUrl: result.outputMediaUrl,
          };
        }
        const nextMeta: any = {
          ...latest.meta,
          revision: latest.meta.revision + 1,
          pendingGenerations: list,
        };
        if (task.type === 'NARRATION_AUDIO' && result.outputMediaUrl) {
          nextMeta.narration = {
            ...latest.meta.narration,
            audioWavUrl: result.outputMediaUrl,
            audioDurationSec: result.durationSec ?? latest.meta.narration.audioDurationSec,
          };
        }
        if (result.outputAssetLogicalId) {
          const existingRefs = Array.isArray(latest.meta.assetRefs) ? [...latest.meta.assetRefs] : [];
          if (!existingRefs.some((a: any) => a?.logicalId === result.outputAssetLogicalId)) {
            existingRefs.push({
              kind: task.type === 'NARRATION_AUDIO' ? 'AUDIO' : task.type === 'CHARACTER_PORTRAIT' ? 'IMAGE' : 'VIDEO',
              logicalId: result.outputAssetLogicalId,
              storageMode: 'LOGICAL_REFERENCE',
              label: `Generated: ${task.type}`,
            });
          }
          nextMeta.assetRefs = existingRefs;
        }
        db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
          JSON.stringify(nextMeta),
          id,
          userId
        );
      }

      const finalLoaded = loadOwnedProject(id, userId)!;
      return res.json({
        ok: true,
        taskId,
        status: 'COMPLETED',
        result,
        project: await buildProjectPayload(finalLoaded.row, finalLoaded.meta, userId),
      });
    } catch (err: any) {
      updateTaskState({
        status: 'FAILED',
        error: err?.message || 'Deferred task execution failed',
      });
      return res.status(500).json({
        error: 'DEFERRED_TASK_EXECUTION_FAILED',
        message: err?.message || 'Deferred task execution failed',
      });
    } finally {
      if (lease && deps.coordinator) {
        await deps.coordinator.release(lease.id, ownerKey).catch(() => {});
      }
    }
  });

  // 14. Cancel a deferred task
  router.post('/projects/:id/tasks/:taskId/cancel', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const taskId = String(req.params.taskId || '').trim();
    if (!Number.isInteger(id) || id <= 0 || !taskId) {
      return res.status(400).json({ error: 'Invalid project or task id' });
    }
    const userId = uid(req);
    const found = loadOwnedProject(id, userId);
    if (!found) return res.status(404).json({ error: 'Project not found' });

    const list = Array.isArray(found.meta.pendingGenerations) ? [...found.meta.pendingGenerations] : [];
    const idx = list.findIndex((t: any) => t?.id === taskId);
    if (idx === -1) return res.status(404).json({ error: 'Deferred task not found' });
    if (list[idx].status === 'RUNNING' || list[idx].status === 'SUBMITTED' || list[idx].status === 'COMPLETED') {
      return res.status(409).json({ error: `Cannot cancel task in state ${list[idx].status}` });
    }
    list[idx] = { ...list[idx], status: 'CANCELLED', updatedAt: new Date().toISOString() };
    const nextMeta = { ...found.meta, revision: found.meta.revision + 1, pendingGenerations: list };
    db.prepare('UPDATE projects SET metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      JSON.stringify(nextMeta),
      id,
      userId
    );
    const updated = loadOwnedProject(id, userId)!;
    res.json({ ok: true, project: await buildProjectPayload(updated.row, updated.meta, userId) });
  });

  return router;
}

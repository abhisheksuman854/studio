import crypto from 'node:crypto';
import { z } from 'zod';
import { ALL_LANGUAGE_CODES } from '../providers/language_registry.js';

export type StageState =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'READY_FOR_REVIEW'
  | 'APPROVED'
  | 'BLOCKED'
  | 'PREPARATION_ONLY';

export const SceneMotionSchema = z.object({
  movement: z.string().max(400).default(''),
  gesture: z.string().max(400).default(''),
  posture: z.string().max(400).default(''),
  cameraFraming: z.enum(['wide', 'medium', 'close_up', 'extreme_close_up', 'over_shoulder']).default('medium'),
  cameraMovement: z.enum(['static', 'push_in', 'pull_out', 'pan_left', 'pan_right', 'pan_up', 'subtle_float']).default('push_in'),
  shotDurationSec: z.number().min(1).max(120).default(10),
  referenceMotion: z.string().max(300).optional(),
  status: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'READY_FOR_REVIEW', 'APPROVED', 'BLOCKED', 'PREPARATION_ONLY']).default('NOT_STARTED'),
});

export const ConnectedSceneSchema = z.object({
  id: z.string().min(1).max(80),
  sceneNumber: z.number().int().min(1),
  title: z.string().min(1).max(200),
  summary: z.string().max(2000).default(''),
  narrationSegment: z.string().max(8000).default(''),
  dialogue: z.string().max(8000).default(''),
  characterIds: z.array(z.number().int().positive()).default([]),
  location: z.string().max(300).default(''),
  visualDescription: z.string().max(4000).default(''),
  shotPlan: z.string().max(2000).default(''),
  durationSec: z.number().min(1).max(300).default(10),
  status: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'READY_FOR_REVIEW', 'APPROVED', 'BLOCKED', 'PREPARATION_ONLY']).default('IN_PROGRESS'),
  source: z.enum(['MANUAL', 'DETERMINISTIC_PARSER', 'LOCAL_LLM']).default('MANUAL'),
  motion: SceneMotionSchema.default({}),
});

export type ConnectedScene = z.infer<typeof ConnectedSceneSchema>;

export const ConnectedNarrationSchema = z.object({
  narrationProjectId: z.number().int().positive().nullable().default(null),
  script: z.string().max(25000).default(''),
  approvedScript: z.string().max(25000).nullable().default(null),
  isApproved: z.boolean().default(false),
  approvedAt: z.string().nullable().default(null),
  scriptVersion: z.number().int().min(0).default(0),
  approvedScriptVersion: z.number().int().min(0).default(0),
  previousScripts: z.array(z.object({ version: z.number().int(), script: z.string(), savedAt: z.string() })).default([]),
  sourceType: z.enum(['NONE', 'MANUAL', 'LOCAL_LLM', 'DETERMINISTIC_FALLBACK']).default('NONE'),
  audioWavUrl: z.string().max(500).nullable().default(null),
  audioMp3Url: z.string().max(500).nullable().default(null),
  subtitleSrtUrl: z.string().max(500).nullable().default(null),
  audioDurationSec: z.number().nullable().default(null),
});

export const ConnectedVideoPlanSchema = z.object({
  videoProjectId: z.number().int().positive().nullable().default(null),
  title: z.string().max(200).default(''),
  aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
  status: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'READY_FOR_REVIEW', 'APPROVED', 'BLOCKED', 'PREPARATION_ONLY']).default('NOT_STARTED'),
  handoffReady: z.boolean().default(false),
  missingCapabilities: z.array(z.string()).default([]),
  deferredNotes: z.array(z.string()).default([]),
  preparedAt: z.string().nullable().default(null),
  preparedFromScriptVersion: z.number().int().nullable().default(null),
  preparedFromScenesVersion: z.number().int().nullable().default(null),
  preparedFromCharactersVersion: z.number().int().nullable().default(null),
  preparedFromMotionVersion: z.number().int().nullable().default(null),
});

export const ConnectedWorkflowMetadataSchema = z.object({
  portableProjectId: z.string().min(8).max(80).optional(),
  lastImportedSourceRevision: z.number().int().min(1).nullable().optional(),
  lastImportedBaseLocalRevision: z.number().int().min(1).nullable().optional(),
  lastImportedSourcePackageId: z.string().max(80).nullable().optional(),
  revision: z.number().int().min(1).default(1),
  storyBrief: z.string().max(8000).default(''),
  language: z.enum(ALL_LANGUAGE_CODES).default('en'),
  audience: z.string().max(200).default('general creators'),
  format: z.string().max(64).default('narration'),
  tone: z.string().max(200).default('emotional storytelling'),
  targetDurationSec: z.number().int().min(10).max(600).default(60),
  narration: ConnectedNarrationSchema.default({}),
  scenes: z.array(ConnectedSceneSchema).default([]),
  scenesVersion: z.number().int().min(0).default(0),
  scenesGeneratedFromScriptVersion: z.number().int().nullable().default(null),
  charactersVersion: z.number().int().min(0).default(0),
  charactersSyncedFromScenesVersion: z.number().int().nullable().default(null),
  motionVersion: z.number().int().min(0).default(0),
  motionSyncedFromScenesVersion: z.number().int().nullable().default(null),
  motionSyncedFromCharactersVersion: z.number().int().nullable().default(null),
  videoPlan: ConnectedVideoPlanSchema.default({}),
  // Sprint 7.0/7.0.1 portability compatibility fields
  script: z.string().max(25000).default(''),
  subtitles: z.array(z.object({ index: z.number().int(), startSec: z.number(), endSec: z.number(), text: z.string() })).default([]),
  characterRefs: z.array(z.any()).default([]),
  unlinkedCharacterRefs: z.array(z.any()).default([]),
  assetRefs: z.array(z.any()).default([]),
  pendingGenerations: z.array(z.any()).default([]),
});

export function sceneDependencyFingerprint(sc: Pick<ConnectedScene, 'title' | 'narrationSegment' | 'visualDescription' | 'characterIds'>): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ t: sc.title, n: sc.narrationSegment, v: sc.visualDescription, c: [...sc.characterIds].sort() }))
    .digest('hex')
    .slice(0, 12);
}

export type ConnectedWorkflowMetadata = z.infer<typeof ConnectedWorkflowMetadataSchema>;

export function parseConnectedMetadata(raw: string | null | undefined): ConnectedWorkflowMetadata {
  let obj: any = {};
  try {
    obj = raw ? JSON.parse(raw) : {};
  } catch {
    obj = {};
  }
  const parsed = ConnectedWorkflowMetadataSchema.parse(obj);
  // Sync legacy Sprint 7.0 `script` field if `narration.script` is empty
  if (!parsed.narration.script && parsed.script) {
    parsed.narration.script = parsed.script;
  }
  return parsed;
}

export function deterministicScenesFromScript(script: string, targetDurationSec: number): ConnectedScene[] {
  const paragraphs = (script || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const blocks =
    paragraphs.length > 1
      ? paragraphs
      : (script || '')
          .split(/(?<=[.!?।])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);

  if (blocks.length === 0) return [];
  const totalWords = blocks.reduce((acc, b) => acc + b.split(/\s+/).filter(Boolean).length, 0) || 1;

  return blocks.map((text, idx) => {
    const words = text.split(/\s+/).filter(Boolean).length;
    const dur = Math.max(4, Math.round((words / totalWords) * Math.max(15, targetDurationSec)));
    const title =
      idx === 0 ? 'Opening Hook' : idx === blocks.length - 1 ? 'Closing Reflection' : `Scene ${idx + 1}`;
    return {
      id: `scene_${crypto.randomBytes(4).toString('hex')}`,
      sceneNumber: idx + 1,
      title,
      summary: text.slice(0, 140),
      narrationSegment: text,
      dialogue: text,
      characterIds: [],
      location: '',
      visualDescription: `Visual scene supporting: ${text.slice(0, 120)}`,
      shotPlan: idx === 0 ? 'Slow push-in establishing shot' : 'Medium shot with gentle movement',
      durationSec: dur,
      status: 'READY_FOR_REVIEW',
      source: 'DETERMINISTIC_PARSER',
      motion: {
        movement: 'Natural subtle motion',
        gesture: 'Calm expressive gesture',
        posture: 'Upright, grounded',
        cameraFraming: idx === 0 ? 'wide' : 'medium',
        cameraMovement: idx === 0 ? 'push_in' : 'subtle_float',
        shotDurationSec: dur,
        status: 'NOT_STARTED',
      },
    };
  });
}

export interface WorkflowStageSummary {
  brief: StageState;
  narration: StageState;
  scenes: StageState;
  characters: StageState;
  motion: StageState;
  video: StageState;
  stale: {
    scenes: boolean;
    characters: boolean;
    motion: boolean;
    video: boolean;
  };
  staleReasons: {
    scenes?: string;
    characters?: string;
    motion?: string;
    video?: string;
  };
}

export function computeWorkflowStages(
  name: string,
  meta: ConnectedWorkflowMetadata,
  opts?: { sdxlReady?: boolean; motionReady?: boolean; videoReady?: boolean }
): WorkflowStageSummary {
  const brief: StageState = name.trim() && meta.storyBrief.trim() ? 'APPROVED' : 'IN_PROGRESS';

  let narration: StageState = 'NOT_STARTED';
  if (meta.narration.isApproved && meta.narration.approvedScript?.trim()) {
    narration = 'APPROVED';
  } else if (meta.narration.script.trim()) {
    narration = 'READY_FOR_REVIEW';
  }

  const staleReasons: WorkflowStageSummary['staleReasons'] = {};

  const scenesStale =
    meta.scenes.length > 0 &&
    meta.scenesGeneratedFromScriptVersion !== null &&
    meta.narration.scriptVersion > meta.scenesGeneratedFromScriptVersion;
  if (scenesStale) {
    staleReasons.scenes = 'The narration script was updated after these scenes were created.';
  }

  let scenes: StageState = 'NOT_STARTED';
  if (meta.scenes.length > 0) {
    scenes = scenesStale ? 'READY_FOR_REVIEW' : 'APPROVED';
  }

  const anyAssigned = meta.scenes.some((s) => s.characterIds.length > 0);
  const charsStale =
    anyAssigned &&
    (scenesStale ||
      (meta.charactersSyncedFromScenesVersion !== null &&
        meta.scenesVersion > meta.charactersSyncedFromScenesVersion));
  if (charsStale) {
    staleReasons.characters = scenesStale
      ? 'Upstream script changes may affect character assignments in these scenes.'
      : 'Scene content or ordering changed after characters were assigned.';
  }

  let characters: StageState = 'NOT_STARTED';
  if (meta.scenes.length > 0) {
    if (!anyAssigned) {
      characters = 'IN_PROGRESS';
    } else if (charsStale) {
      characters = 'READY_FOR_REVIEW';
    } else {
      characters = opts?.sdxlReady ? 'APPROVED' : 'PREPARATION_ONLY';
    }
  }

  const anyMotionPrepared = meta.scenes.some((s) => s.motion && s.motion.status !== 'NOT_STARTED');
  const anyMotionNeedsReview = meta.scenes.some((s) => s.motion && s.motion.status === 'READY_FOR_REVIEW');
  const motionStale =
    anyMotionPrepared &&
    (scenesStale ||
      charsStale ||
      anyMotionNeedsReview ||
      (meta.motionSyncedFromScenesVersion !== null && meta.scenesVersion > meta.motionSyncedFromScenesVersion) ||
      (meta.motionSyncedFromCharactersVersion !== null && meta.charactersVersion > meta.motionSyncedFromCharactersVersion));
  if (motionStale) {
    staleReasons.motion = charsStale
      ? 'Character assignments or scenes changed after motion plans were saved.'
      : 'Scenes changed after motion plans were saved.';
  }

  let motion: StageState = 'NOT_STARTED';
  if (meta.scenes.length > 0) {
    const allHaveMotion = meta.scenes.every(
      (s) => s.motion && (s.motion.movement.trim() || s.motion.cameraMovement)
    );
    if (!anyMotionPrepared || !allHaveMotion) {
      motion = 'IN_PROGRESS';
    } else if (motionStale) {
      motion = 'READY_FOR_REVIEW';
    } else {
      motion = opts?.motionReady ? 'APPROVED' : 'PREPARATION_ONLY';
    }
  }

  const vp = meta.videoPlan;
  const videoStale =
    Boolean(vp.preparedAt) &&
    (scenesStale ||
      charsStale ||
      motionStale ||
      (vp.preparedFromScriptVersion !== null && meta.narration.scriptVersion > vp.preparedFromScriptVersion) ||
      (vp.preparedFromScenesVersion !== null && meta.scenesVersion > vp.preparedFromScenesVersion) ||
      (vp.preparedFromCharactersVersion !== null && meta.charactersVersion > vp.preparedFromCharactersVersion) ||
      (vp.preparedFromMotionVersion !== null && meta.motionVersion > vp.preparedFromMotionVersion));
  if (videoStale) {
    staleReasons.video = 'Upstream script, scenes, characters, or motion plans changed after video preparation.';
  }

  let video: StageState = 'NOT_STARTED';
  if (vp.preparedAt) {
    if (videoStale) {
      video = 'READY_FOR_REVIEW';
    } else {
      video = vp.videoProjectId && opts?.videoReady ? 'APPROVED' : 'PREPARATION_ONLY';
    }
  } else if (meta.scenes.length > 0 && narration === 'APPROVED') {
    video = 'READY_FOR_REVIEW';
  }

  return {
    brief,
    narration,
    scenes,
    characters,
    motion,
    video,
    stale: {
      scenes: scenesStale,
      characters: charsStale,
      motion: motionStale,
      video: videoStale,
    },
    staleReasons,
  };
}

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { z } from 'zod';
import type { DB } from '../db.js';
import type { ExecutionProfileId, ProviderReadiness } from './adaptive_planner.js';

export const PROJECT_PACKAGE_FORMAT = 'auravo.project.package/v1';
export const PROJECT_PACKAGE_SCHEMA_VERSION = '1.0.0';
export const PROJECT_PACKAGE_V2_FORMAT = 'auravo.project.package/v2';
export const PROJECT_PACKAGE_V2_SCHEMA_VERSION = '2.0.0';
export const MAX_PORTABLE_PACKAGE_BYTES = 5 * 1024 * 1024; // 5 MB (v1)
export const MAX_PORTABLE_V2_COMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_PORTABLE_V2_UNCOMPRESSED_BYTES = 40 * 1024 * 1024; // 40 MB
export const MAX_SINGLE_EMBEDDED_ASSET_BYTES = 12 * 1024 * 1024; // 12 MB
export const MAX_EMBEDDED_ASSET_COUNT = 32;
export const MAX_DECOMPRESSION_RATIO = 20;

export const DeferredTaskStatusSchema = z.enum([
  'PENDING_DEFERRED',
  'ELIGIBLE',
  'SUBMITTED',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type DeferredTaskStatus = z.infer<typeof DeferredTaskStatusSchema>;

const ALLOWED_TASK_TRANSITIONS: Record<DeferredTaskStatus, DeferredTaskStatus[]> = {
  PENDING_DEFERRED: ['ELIGIBLE', 'CANCELLED'],
  ELIGIBLE: ['SUBMITTED', 'PENDING_DEFERRED', 'CANCELLED'],
  SUBMITTED: ['RUNNING', 'FAILED', 'CANCELLED'],
  RUNNING: ['COMPLETED', 'FAILED', 'CANCELLED'],
  COMPLETED: [],
  FAILED: ['PENDING_DEFERRED', 'ELIGIBLE', 'CANCELLED'],
  CANCELLED: [],
};

export function validateDeferredTaskTransition(from: DeferredTaskStatus, to: DeferredTaskStatus): boolean {
  return ALLOWED_TASK_TRANSITIONS[from]?.includes(to) ?? false;
}

export const PendingGenerationTaskSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum(['CHARACTER_PORTRAIT', 'NARRATION_AUDIO', 'MOTION_CLIP', 'VIDEO_EXPORT']),
  prompt: z.string().max(4000),
  targetSlot: z.string().max(120).optional(),
  status: DeferredTaskStatusSchema.default('PENDING_DEFERRED'),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  completedAt: z.string().optional(),
  error: z.string().max(1000).optional(),
  outputAssetLogicalId: z.string().max(300).optional(),
  outputMediaUrl: z.string().max(500).optional(),
});

export const PortableSceneSchema = z
  .object({
    index: z.number().int().min(0).optional(),
    sceneNumber: z.number().int().min(1).optional(),
    title: z.string().max(200),
    description: z.string().max(4000).default(''),
    dialogue: z.string().max(8000).default(''),
    shotNotes: z.string().max(2000).default(''),
    durationSec: z.number().min(1).max(600).default(10),
  })
  .passthrough();

export function isUnsafeAssetPath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string') return true;
  if (rawPath.startsWith('/') || rawPath.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(rawPath)) return true;
  if (rawPath.includes('..') || rawPath.includes('\0')) return true;
  return false;
}

export const PortableAssetRefSchema = z.object({
  kind: z.enum(['IMAGE', 'AUDIO', 'VIDEO', 'SUBTITLE', 'PLACEHOLDER']),
  logicalId: z
    .string()
    .min(1)
    .max(200)
    .refine((v) => !isUnsafeAssetPath(v), 'Unsafe or host-absolute asset reference path rejected'),
  storageMode: z.enum(['LOGICAL_REFERENCE', 'EMBEDDED', 'MISSING']).default('LOGICAL_REFERENCE'),
  label: z.string().max(200).optional(),
});

export const UnlinkedCharacterRefSchema = z.object({
  sourceCharacterId: z.number().int().positive().optional(),
  name: z.string().min(1).max(160),
  bio: z.string().max(4000).optional(),
  importedPortraitUrl: z.string().max(500).nullable().optional(),
  resolutionStatus: z.enum(['REQUIRES_LOCAL_RESOLUTION', 'RESOLVED']).default('REQUIRES_LOCAL_RESOLUTION'),
  resolvedCharacterId: z.number().int().positive().optional(),
});

export const AdaptiveProjectMetadataSchema = z
  .object({
    portableProjectId: z.string().min(8).max(80).optional(),
    lastImportedSourceRevision: z.number().int().min(1).nullable().optional(),
    lastImportedBaseLocalRevision: z.number().int().min(1).nullable().optional(),
    lastImportedSourcePackageId: z.string().max(80).nullable().optional(),
    revision: z.number().int().min(1).optional(),
    storyBrief: z.string().max(8000).default(''),
    script: z.string().max(25000).default(''),
    language: z.enum(['en', 'bn', 'en-bn']).default('en'),
    tone: z.string().max(200).default('emotional storytelling'),
    targetDurationSec: z.number().int().min(10).max(600).default(60),
    scenes: z.array(PortableSceneSchema).default([]),
    subtitles: z.array(z.object({ index: z.number().int(), startSec: z.number(), endSec: z.number(), text: z.string() })).default([]),
    characterRefs: z
      .array(
        z.object({
          id: z.number().int().optional(),
          name: z.string(),
          bio: z.string().optional(),
          portraitLogicalId: z.string().max(240).optional(),
          importedPortraitUrl: z.string().max(500).nullable().optional(),
          resolutionStatus: z.enum(['REQUIRES_LOCAL_RESOLUTION', 'RESOLVED']).optional(),
        })
      )
      .default([]),
    unlinkedCharacterRefs: z.array(UnlinkedCharacterRefSchema).default([]),
    assetRefs: z.array(PortableAssetRefSchema).default([]),
    pendingGenerations: z.array(PendingGenerationTaskSchema).default([]),
    narration: z.record(z.any()).optional(),
    videoPlan: z.record(z.any()).optional(),
    scenesVersion: z.number().int().optional(),
    scenesGeneratedFromScriptVersion: z.number().int().nullable().optional(),
    charactersVersion: z.number().int().optional(),
    charactersSyncedFromScenesVersion: z.number().int().nullable().optional(),
    motionVersion: z.number().int().optional(),
    motionSyncedFromScenesVersion: z.number().int().nullable().optional(),
    motionSyncedFromCharactersVersion: z.number().int().nullable().optional(),
  })
  .passthrough();

export type AdaptiveProjectMetadata = z.infer<typeof AdaptiveProjectMetadataSchema>;

export const PortableProjectPackageSchema = z.object({
  packageFormat: z.literal(PROJECT_PACKAGE_FORMAT),
  schemaVersion: z.string().regex(/^1\.\d+\.\d+$/, 'Unsupported package schemaVersion; major version 1 required'),
  exportedAt: z.string(),
  sourceProfile: z.enum(['ESSENTIAL', 'LIGHTWEIGHT', 'BALANCED', 'ADVANCED']),
  assetPackagingMode: z.literal('LOGICAL_REFERENCES_ONLY').default('LOGICAL_REFERENCES_ONLY'),
  missingAssets: z.array(z.string()).default([]),
  project: z.object({
    sourceProjectId: z.number().int().positive().optional(),
    name: z.string().min(1).max(160),
    description: z.string().max(4000).nullable().optional(),
    status: z.string().max(64).default('ACTIVE'),
    metadata: AdaptiveProjectMetadataSchema,
  }),
});

export type PortableProjectPackage = z.infer<typeof PortableProjectPackageSchema>;

export function buildPortableProjectPackage(
  db: DB,
  projectId: number,
  ownerId: number,
  sourceProfile: ExecutionProfileId,
  storageRoot = path.resolve('./data/storage')
): PortableProjectPackage | null {
  const row = db
    .prepare('SELECT id, ownerId, brandId, name, description, characterId, status, metadata FROM projects WHERE id = ? AND ownerId = ?')
    .get(projectId, ownerId) as any;
  if (!row) return null;

  let rawMeta: Record<string, any> = {};
  try {
    rawMeta = JSON.parse(row.metadata || '{}');
  } catch {
    rawMeta = {};
  }

  // Strip unsafe host paths before Zod parse, then classify remaining logical references
  const rawAssetRefs = Array.isArray(rawMeta.assetRefs)
    ? rawMeta.assetRefs.filter((a: any) => a && typeof a.logicalId === 'string' && !isUnsafeAssetPath(a.logicalId))
    : [];

  const parsedMeta = AdaptiveProjectMetadataSchema.parse({
    ...rawMeta,
    assetRefs: rawAssetRefs,
  });

  // Deterministic ordering
  parsedMeta.scenes.sort((a, b) => (a.index ?? a.sceneNumber ?? 0) - (b.index ?? b.sceneNumber ?? 0));
  parsedMeta.subtitles.sort((a, b) => a.index - b.index);

  // Also resolve characterRefs from connected scenes if characterRefs is empty
  if (parsedMeta.characterRefs.length === 0) {
    const sceneCharIds = Array.from(
      new Set(
        parsedMeta.scenes.flatMap((s: any) => (Array.isArray(s.characterIds) ? s.characterIds : [])).filter((id: any) => Number.isInteger(id) && id > 0)
      )
    );
    if (sceneCharIds.length > 0) {
      const chars = db
        .prepare(`SELECT id, name, description FROM characters WHERE ownerId = ? AND id IN (${sceneCharIds.map(() => '?').join(',')})`)
        .all(ownerId, ...sceneCharIds) as any[];
      for (const ch of chars) {
        parsedMeta.characterRefs.push({ id: ch.id, name: ch.name, bio: ch.description || '' });
      }
    }
  }

  if (row.characterId && parsedMeta.characterRefs.length === 0) {
    const ch = db
      .prepare('SELECT id, name, description FROM characters WHERE id = ? AND ownerId = ?')
      .get(row.characterId, ownerId) as any;
    if (ch) {
      parsedMeta.characterRefs.push({ id: ch.id, name: ch.name, bio: ch.description || '' });
    }
  }

  const missingAssets: string[] = [];
  const resolvedRoot = path.resolve(storageRoot);
  parsedMeta.assetRefs = parsedMeta.assetRefs.map((ref) => {
    if (ref.kind === 'PLACEHOLDER') {
      return { ...ref, storageMode: 'LOGICAL_REFERENCE' as const };
    }
    // Verify logical relative media path stays within storageRoot and check existence
    const candidate = path.resolve(resolvedRoot, ref.logicalId);
    if (!candidate.startsWith(resolvedRoot + path.sep)) {
      missingAssets.push(ref.logicalId);
      return { ...ref, storageMode: 'MISSING' as const };
    }
    const exists = fs.existsSync(candidate);
    if (!exists) missingAssets.push(ref.logicalId);
    return {
      ...ref,
      storageMode: exists ? ('LOGICAL_REFERENCE' as const) : ('MISSING' as const),
    };
  });

  return {
    packageFormat: PROJECT_PACKAGE_FORMAT,
    schemaVersion: PROJECT_PACKAGE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    sourceProfile,
    assetPackagingMode: 'LOGICAL_REFERENCES_ONLY',
    missingAssets,
    project: {
      sourceProjectId: Number(row.id),
      name: String(row.name),
      description: row.description ?? null,
      status: String(row.status || 'ACTIVE'),
      metadata: parsedMeta,
    },
  };
}

export function importPortableProjectPackage(
  db: DB,
  ownerId: number,
  rawPackage: unknown
): { projectId: number; name: string; pendingCount: number; missingAssets: string[] } {
  const serializedSize = Buffer.byteLength(JSON.stringify(rawPackage ?? ''), 'utf8');
  if (serializedSize > MAX_PORTABLE_PACKAGE_BYTES) {
    throw new Error('Portable project package exceeds maximum allowed size (5 MB)');
  }

  // Strip any attacker-supplied auth/ownership fields before validation; ownership ALWAYS comes from server `ownerId`
  const pkg = PortableProjectPackageSchema.parse(rawPackage);

  // Reject unsupported deferred-task states on import (cannot import pre-claimed RUNNING/SUBMITTED tasks)
  for (const task of pkg.project.metadata.pendingGenerations) {
    if (task.status === 'RUNNING' || task.status === 'SUBMITTED') {
      throw new Error(`Invalid deferred task state "${task.status}" on import; must be PENDING_DEFERRED, ELIGIBLE, COMPLETED, FAILED, or CANCELLED`);
    }
  }

  // Resolve or create a tenant-owned brand strictly scoped by authenticated `ownerId`
  let brand = db.prepare('SELECT id FROM brands WHERE ownerId = ? ORDER BY id ASC LIMIT 1').get(ownerId) as { id: number } | undefined;
  if (!brand) {
    const insBrand = db
      .prepare("INSERT INTO brands(ownerId, name, niche, tone, contentRules) VALUES(?, 'Personal Studio', 'Creative Storytelling', 'Natural', '')")
      .run(ownerId);
    brand = { id: Number(insBrand.lastInsertRowid) };
  }

  // Rebind imported connected workflow metadata cleanly (strip cross-tenant numeric IDs while preserving structure & versions)
  const importedMeta: any = { ...pkg.project.metadata, revision: 1 };
  if (importedMeta.narration && typeof importedMeta.narration === 'object') {
    importedMeta.narration = { ...importedMeta.narration, narrationProjectId: null };
  }
  if (importedMeta.videoPlan && typeof importedMeta.videoPlan === 'object') {
    importedMeta.videoPlan = {
      ...importedMeta.videoPlan,
      videoProjectId: null,
      status: importedMeta.videoPlan.status === 'APPROVED' ? 'READY_FOR_REVIEW' : importedMeta.videoPlan.status,
    };
  }

  // Always insert a NEW project owned by `ownerId` (never overwrite existing project IDs)
  const ins = db
    .prepare(
      `INSERT INTO projects (ownerId, brandId, name, description, status, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      ownerId,
      brand.id,
      pkg.project.name,
      pkg.project.description ?? null,
      pkg.project.status || 'ACTIVE',
      JSON.stringify(importedMeta)
    );

  return {
    projectId: Number(ins.lastInsertRowid),
    name: pkg.project.name,
    pendingCount: pkg.project.metadata.pendingGenerations.filter((p) => p.status === 'PENDING_DEFERRED').length,
    missingAssets: pkg.missingAssets,
  };
}

export function writePackageAtomically(
  targetPath: string,
  pkg: PortableProjectPackage | PortableProjectPackageV2
): void {
  const tmpPath = `${targetPath}.tmp.${process.pid}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(pkg, null, 2), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

// ============================================================================
// Sprint 7.4 — Portable Project Package v2 (auravo.project.package/v2)
// ============================================================================

export const AssetClassificationSchema = z.enum([
  'EMBEDDED',
  'LOGICAL_REFERENCE',
  'MISSING',
  'UNSUPPORTED',
]);
export type AssetClassification = z.infer<typeof AssetClassificationSchema>;

export const PortableV2AssetManifestEntrySchema = z.object({
  logicalId: z
    .string()
    .min(1)
    .max(240)
    .refine((v) => !isUnsafeAssetPath(v), 'Unsafe or host-absolute asset logicalId rejected'),
  assetType: z.enum(['IMAGE', 'AUDIO', 'VIDEO', 'SUBTITLE', 'PLACEHOLDER']),
  classification: AssetClassificationSchema,
  mimeType: z.string().max(120).optional(),
  originalFilename: z.string().max(200).optional(),
  packagePath: z
    .string()
    .max(240)
    .refine((v) => !isUnsafeAssetPath(v), 'Unsafe or host-absolute packagePath rejected')
    .optional(),
  byteSize: z.number().int().min(0).optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  durationSec: z.number().min(0).optional(),
  label: z.string().max(200).optional(),
  reason: z.string().max(300).optional(),
});
export type PortableV2AssetManifestEntry = z.infer<typeof PortableV2AssetManifestEntrySchema>;

export const PortableV2EmbeddedAssetSchema = z.object({
  packagePath: z
    .string()
    .min(1)
    .max(240)
    .refine((v) => !isUnsafeAssetPath(v), 'Unsafe embedded asset packagePath rejected'),
  encoding: z.literal('base64').default('base64'),
  data: z.string().min(1),
});

export const PortableProjectPackageV2Schema = z.object({
  packageFormat: z.literal(PROJECT_PACKAGE_V2_FORMAT),
  schemaVersion: z.string().regex(/^2\.\d+\.\d+$/, 'Unsupported package schemaVersion; major version 2 required'),
  portableProjectId: z.string().min(8).max(80),
  sourcePackageId: z.string().min(8).max(80),
  exportRevision: z.number().int().min(1),
  lastImportedSourceRevision: z.number().int().min(1).nullable().optional(),
  exportedAt: z.string(),
  sourceProfile: z.enum(['ESSENTIAL', 'LIGHTWEIGHT', 'BALANCED', 'ADVANCED']),
  assetPackagingMode: z.enum(['EMBEDDED_AND_LOGICAL', 'LOGICAL_REFERENCES_ONLY']).default('EMBEDDED_AND_LOGICAL'),
  assetManifest: z.array(PortableV2AssetManifestEntrySchema).default([]),
  embeddedAssets: z.array(PortableV2EmbeddedAssetSchema).max(MAX_EMBEDDED_ASSET_COUNT).default([]),
  missingAssets: z.array(z.string()).default([]),
  project: z.object({
    sourceProjectId: z.number().int().positive().optional(),
    name: z.string().min(1).max(160),
    description: z.string().max(4000).nullable().optional(),
    status: z.string().max(64).default('ACTIVE'),
    metadata: AdaptiveProjectMetadataSchema,
  }),
});
export type PortableProjectPackageV2 = z.infer<typeof PortableProjectPackageV2Schema>;

const ALLOWED_EMBED_MIMES: Record<string, { assetType: 'IMAGE' | 'AUDIO' | 'SUBTITLE'; ext: string }> = {
  'image/png': { assetType: 'IMAGE', ext: '.png' },
  'image/jpeg': { assetType: 'IMAGE', ext: '.jpg' },
  'image/webp': { assetType: 'IMAGE', ext: '.webp' },
  'image/svg+xml': { assetType: 'IMAGE', ext: '.svg' },
  'audio/wav': { assetType: 'AUDIO', ext: '.wav' },
  'audio/x-wav': { assetType: 'AUDIO', ext: '.wav' },
  'audio/mpeg': { assetType: 'AUDIO', ext: '.mp3' },
  'text/plain': { assetType: 'SUBTITLE', ext: '.srt' },
  'application/x-subrip': { assetType: 'SUBTITLE', ext: '.srt' },
};

function detectMimeFromExtension(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.srt' || ext === '.txt') return 'text/plain';
  return null;
}

export function verifyMagicBytesAndMime(buf: Buffer, mimeType: string): boolean {
  if (!buf || buf.length === 0) return false;
  if (mimeType === 'image/png') {
    return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'image/svg+xml') {
    const text = buf.toString('utf8', 0, Math.min(buf.length, 4096)).trim().toLowerCase();
    if (!text.includes('<svg')) return false;
    if (/<script\b|javascript:|on\w+\s*=/.test(text)) return false;
    return true;
  }
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WAVE'
    );
  }
  if (mimeType === 'audio/mpeg') {
    if (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') return true;
    return buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
  }
  if (mimeType === 'text/plain' || mimeType === 'application/x-subrip') {
    return !buf.includes(0);
  }
  return false;
}

export function encodePortablePackageGzip(pkg: PortableProjectPackage | PortableProjectPackageV2): Buffer {
  const json = Buffer.from(JSON.stringify(pkg), 'utf8');
  return zlib.gzipSync(json, { level: 6 });
}

export function decodePortablePackageInput(rawInput: unknown): unknown {
  if (Buffer.isBuffer(rawInput)) {
    const isGzip = rawInput.length >= 2 && rawInput[0] === 0x1f && rawInput[1] === 0x8b;
    if (isGzip) {
      if (rawInput.length > MAX_PORTABLE_V2_COMPRESSED_BYTES) {
        throw new Error('Compressed package exceeds maximum allowed size (25 MB)');
      }
      const uncompressed = zlib.gunzipSync(rawInput, {
        maxOutputLength: MAX_PORTABLE_V2_UNCOMPRESSED_BYTES,
      });
      if (rawInput.length > 0 && uncompressed.length / rawInput.length > MAX_DECOMPRESSION_RATIO) {
        throw new Error('Package rejected: suspicious decompression expansion ratio');
      }
      return JSON.parse(uncompressed.toString('utf8'));
    }
    if (rawInput.length > MAX_PORTABLE_V2_UNCOMPRESSED_BYTES) {
      throw new Error('Package exceeds maximum allowed uncompressed size (40 MB)');
    }
    return JSON.parse(rawInput.toString('utf8'));
  }

  if (rawInput && typeof rawInput === 'object' && typeof (rawInput as any).gzipBase64 === 'string') {
    const compressed = Buffer.from((rawInput as any).gzipBase64, 'base64');
    return decodePortablePackageInput(compressed);
  }

  if (typeof rawInput === 'string') {
    if (Buffer.byteLength(rawInput, 'utf8') > MAX_PORTABLE_V2_UNCOMPRESSED_BYTES) {
      throw new Error('Package exceeds maximum allowed size');
    }
    return JSON.parse(rawInput);
  }

  const serializedSize = Buffer.byteLength(JSON.stringify(rawInput ?? ''), 'utf8');
  if (serializedSize > MAX_PORTABLE_V2_UNCOMPRESSED_BYTES) {
    throw new Error('Package exceeds maximum allowed size (40 MB)');
  }
  return rawInput;
}

function resolveMediaUrlToRelative(urlOrPath: string): string | null {
  if (!urlOrPath || typeof urlOrPath !== 'string') return null;
  let rel = urlOrPath.trim();
  if (rel.startsWith('/api/media/')) rel = rel.slice('/api/media/'.length);
  if (isUnsafeAssetPath(rel)) return null;
  return rel;
}

function safeReadStorageFile(
  storageRoot: string,
  relPath: string
): { ok: true; absPath: string; buf: Buffer } | { ok: false; reason: 'MISSING' | 'UNSAFE' | 'SYMLINK' } {
  if (isUnsafeAssetPath(relPath)) return { ok: false, reason: 'UNSAFE' };
  const resolvedRoot = path.resolve(storageRoot);
  const candidate = path.resolve(resolvedRoot, relPath);
  if (!candidate.startsWith(resolvedRoot + path.sep)) return { ok: false, reason: 'UNSAFE' };
  if (!fs.existsSync(candidate)) return { ok: false, reason: 'MISSING' };
  const lstat = fs.lstatSync(candidate);
  if (lstat.isSymbolicLink()) return { ok: false, reason: 'SYMLINK' };
  if (!lstat.isFile()) return { ok: false, reason: 'UNSAFE' };
  const realRoot = fs.realpathSync(resolvedRoot);
  const realCandidate = fs.realpathSync(candidate);
  if (!realCandidate.startsWith(realRoot + path.sep)) return { ok: false, reason: 'SYMLINK' };
  return { ok: true, absPath: realCandidate, buf: fs.readFileSync(realCandidate) };
}

export function buildPortableProjectPackageV2(
  db: DB,
  projectId: number,
  ownerId: number,
  sourceProfile: ExecutionProfileId,
  options?: { storageRoot?: string; includeAssets?: boolean }
): PortableProjectPackageV2 | null {
  const storageRoot = path.resolve(options?.storageRoot ?? './data/storage');
  const includeAssets = options?.includeAssets !== false;
  const row = db
    .prepare('SELECT id, ownerId, brandId, name, description, characterId, status, metadata FROM projects WHERE id = ? AND ownerId = ?')
    .get(projectId, ownerId) as any;
  if (!row) return null;

  let rawMeta: Record<string, any> = {};
  try {
    rawMeta = JSON.parse(row.metadata || '{}');
  } catch {
    rawMeta = {};
  }

  // Ensure stable portableProjectId persisted on the project
  let portableProjectId: string =
    typeof rawMeta.portableProjectId === 'string' && rawMeta.portableProjectId.length >= 8
      ? rawMeta.portableProjectId
      : crypto.randomUUID();
  if (rawMeta.portableProjectId !== portableProjectId) {
    rawMeta.portableProjectId = portableProjectId;
    db.prepare('UPDATE projects SET metadata = ? WHERE id = ? AND ownerId = ?').run(
      JSON.stringify(rawMeta),
      projectId,
      ownerId
    );
  }

  const rawAssetRefs = Array.isArray(rawMeta.assetRefs)
    ? rawMeta.assetRefs.filter((a: any) => a && typeof a.logicalId === 'string' && !isUnsafeAssetPath(a.logicalId))
    : [];
  const parsedMeta = AdaptiveProjectMetadataSchema.parse({
    ...rawMeta,
    portableProjectId,
    assetRefs: rawAssetRefs,
  });

  parsedMeta.scenes.sort((a, b) => (a.index ?? a.sceneNumber ?? 0) - (b.index ?? b.sceneNumber ?? 0));
  parsedMeta.subtitles.sort((a, b) => a.index - b.index);

  // Collect character refs with optional local portrait logicalId
  const charIdSet = new Set<number>();
  for (const sc of parsedMeta.scenes as any[]) {
    if (Array.isArray(sc.characterIds)) {
      for (const cid of sc.characterIds) {
        if (Number.isInteger(cid) && cid > 0) charIdSet.add(cid);
      }
    }
  }
  if (row.characterId && Number.isInteger(row.characterId)) charIdSet.add(Number(row.characterId));

  const charCandidates: Array<{ id?: number; name: string; bio?: string; portraitLogicalId?: string }> = [];
  if (charIdSet.size > 0) {
    const ids = Array.from(charIdSet);
    const chars = db
      .prepare(
        `SELECT id, name, description, referenceImage, metadata, generationParameters FROM characters WHERE ownerId = ? AND id IN (${ids.map(() => '?').join(',')})`
      )
      .all(ownerId, ...ids) as any[];
    for (const ch of chars) {
      let charMeta: Record<string, any> = {};
      let charGenParams: Record<string, any> = {};
      try {
        charMeta = typeof ch.metadata === 'string' ? JSON.parse(ch.metadata || '{}') : (ch.metadata || {});
      } catch {
        charMeta = {};
      }
      try {
        charGenParams =
          typeof ch.generationParameters === 'string'
            ? JSON.parse(ch.generationParameters || '{}')
            : (ch.generationParameters || {});
      } catch {
        charGenParams = {};
      }
      if (charMeta.evaluationOnly === true || charGenParams.evaluationOnly === true) {
        throw new Error(
          `EVALUATION_ONLY_EXPORT_BLOCKED: Character "${ch.name}" (#${ch.id}) is evaluation-only and cannot be exported in commercial packages.`
        );
      }
      const portraitRel = ch.referenceImage ? resolveMediaUrlToRelative(String(ch.referenceImage)) : null;
      charCandidates.push({
        id: Number(ch.id),
        name: String(ch.name),
        bio: ch.description ? String(ch.description) : '',
        portraitLogicalId: portraitRel ?? undefined,
      });
    }
  } else if (parsedMeta.characterRefs.length > 0) {
    for (const c of parsedMeta.characterRefs) {
      charCandidates.push(c);
    }
  }
  parsedMeta.characterRefs = charCandidates;

  // Gather all asset candidates (explicit assetRefs, narration media, character portraits)
  const candidateMap = new Map<string, { logicalId: string; assetType: 'IMAGE' | 'AUDIO' | 'VIDEO' | 'SUBTITLE' | 'PLACEHOLDER'; label?: string; durationSec?: number }>();
  for (const ref of parsedMeta.assetRefs) {
    candidateMap.set(ref.logicalId, { logicalId: ref.logicalId, assetType: ref.kind, label: ref.label });
  }
  const nar = parsedMeta.narration as any;
  if (nar && typeof nar === 'object') {
    for (const [field, type, label] of [
      ['audioWavUrl', 'AUDIO', 'Narration Audio (WAV)'],
      ['audioMp3Url', 'AUDIO', 'Narration Audio (MP3)'],
      ['subtitleSrtUrl', 'SUBTITLE', 'Narration Subtitles (SRT)'],
    ] as const) {
      const rel = typeof nar[field] === 'string' ? resolveMediaUrlToRelative(nar[field]) : null;
      if (rel && !candidateMap.has(rel)) {
        candidateMap.set(rel, {
          logicalId: rel,
          assetType: type,
          label,
          durationSec: typeof nar.audioDurationSec === 'number' ? nar.audioDurationSec : undefined,
        });
      }
    }
  }
  for (const ch of charCandidates) {
    if (ch.portraitLogicalId && !candidateMap.has(ch.portraitLogicalId)) {
      candidateMap.set(ch.portraitLogicalId, {
        logicalId: ch.portraitLogicalId,
        assetType: 'IMAGE',
        label: `Character Portrait: ${ch.name}`,
      });
    }
  }

  const assetManifest: PortableV2AssetManifestEntry[] = [];
  const embeddedAssets: Array<{ packagePath: string; encoding: 'base64'; data: string }> = [];
  const missingAssets: string[] = [];
  let embeddedTotalBytes = 0;

  for (const item of candidateMap.values()) {
    if (item.assetType === 'PLACEHOLDER') {
      assetManifest.push({
        logicalId: item.logicalId,
        assetType: 'PLACEHOLDER',
        classification: 'LOGICAL_REFERENCE',
        label: item.label,
        reason: 'Placeholder reference for deferred generation',
      });
      continue;
    }

    const readRes = safeReadStorageFile(storageRoot, item.logicalId);
    if (!readRes.ok) {
      missingAssets.push(item.logicalId);
      assetManifest.push({
        logicalId: item.logicalId,
        assetType: item.assetType,
        classification: readRes.reason === 'MISSING' ? 'MISSING' : 'UNSUPPORTED',
        originalFilename: path.basename(item.logicalId),
        label: item.label,
        reason:
          readRes.reason === 'SYMLINK'
            ? 'Symlinked asset rejected for portability safety'
            : readRes.reason === 'UNSAFE'
              ? 'Unsafe asset path rejected'
              : 'File not found in local storage',
      });
      continue;
    }

    const mime = detectMimeFromExtension(item.logicalId);
    const sha256 = crypto.createHash('sha256').update(readRes.buf).digest('hex');
    const byteSize = readRes.buf.length;

    if (!mime || !ALLOWED_EMBED_MIMES[mime] || !verifyMagicBytesAndMime(readRes.buf, mime)) {
      assetManifest.push({
        logicalId: item.logicalId,
        assetType: item.assetType,
        classification: 'UNSUPPORTED',
        mimeType: mime ?? 'application/octet-stream',
        originalFilename: path.basename(item.logicalId),
        byteSize,
        sha256,
        label: item.label,
        reason: 'Unsupported or mismatched file type/signature for embedding',
      });
      continue;
    }

    if (
      !includeAssets ||
      byteSize > MAX_SINGLE_EMBEDDED_ASSET_BYTES ||
      embeddedAssets.length >= MAX_EMBEDDED_ASSET_COUNT ||
      embeddedTotalBytes + byteSize > MAX_PORTABLE_PACKAGE_BYTES * 4
    ) {
      assetManifest.push({
        logicalId: item.logicalId,
        assetType: item.assetType,
        classification: 'LOGICAL_REFERENCE',
        mimeType: mime,
        originalFilename: path.basename(item.logicalId),
        byteSize,
        sha256,
        durationSec: item.durationSec,
        label: item.label,
        reason: includeAssets ? 'Asset exceeds single-file or package embedding limit; kept as logical reference' : 'Exported without binary embedding',
      });
      continue;
    }

    const pkgPath = `assets/${item.assetType.toLowerCase()}/${assetManifest.length + 1}_${path.basename(item.logicalId).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    embeddedAssets.push({
      packagePath: pkgPath,
      encoding: 'base64',
      data: readRes.buf.toString('base64'),
    });
    embeddedTotalBytes += byteSize;
    assetManifest.push({
      logicalId: item.logicalId,
      assetType: item.assetType,
      classification: 'EMBEDDED',
      mimeType: mime,
      originalFilename: path.basename(item.logicalId),
      packagePath: pkgPath,
      byteSize,
      sha256,
      durationSec: item.durationSec,
      label: item.label,
    });
  }

  return {
    packageFormat: PROJECT_PACKAGE_V2_FORMAT,
    schemaVersion: PROJECT_PACKAGE_V2_SCHEMA_VERSION,
    portableProjectId,
    sourcePackageId: crypto.randomUUID(),
    exportRevision: parsedMeta.revision ?? 1,
    lastImportedSourceRevision: parsedMeta.lastImportedSourceRevision ?? null,
    exportedAt: new Date().toISOString(),
    sourceProfile,
    assetPackagingMode: includeAssets ? 'EMBEDDED_AND_LOGICAL' : 'LOGICAL_REFERENCES_ONLY',
    assetManifest,
    embeddedAssets,
    missingAssets,
    project: {
      sourceProjectId: Number(row.id),
      name: String(row.name),
      description: row.description ?? null,
      status: String(row.status || 'ACTIVE'),
      metadata: parsedMeta,
    },
  };
}

export function isTaskEligibleOnReadiness(
  taskType: 'CHARACTER_PORTRAIT' | 'NARRATION_AUDIO' | 'MOTION_CLIP' | 'VIDEO_EXPORT',
  readiness: ProviderReadiness,
  hasScript: boolean
): { eligible: boolean; reason: string } {
  if (!readiness.hasMediaDiskSpace) {
    return { eligible: false, reason: 'Insufficient free disk space for media generation' };
  }
  if (taskType === 'NARRATION_AUDIO') {
    if (!readiness.piperAvailable) {
      return { eligible: false, reason: 'Local Piper voice engine is not ready on this device' };
    }
    if (!hasScript) {
      return { eligible: false, reason: 'Project does not have a narration script yet' };
    }
    return { eligible: true, reason: 'Ready to synthesize narration audio locally' };
  }
  if (taskType === 'CHARACTER_PORTRAIT') {
    if (!readiness.comfyuiSdxlReady) {
      return {
        eligible: false,
        reason: 'Photorealistic portrait generation requires a configured ComfyUI/SDXL workstation',
      };
    }
    return { eligible: true, reason: 'Ready for local ComfyUI/SDXL portrait generation' };
  }
  if (taskType === 'MOTION_CLIP' || taskType === 'VIDEO_EXPORT') {
    if (!readiness.ffmpegAvailable) {
      return { eligible: false, reason: 'FFmpeg media engine is not available on this device' };
    }
    return { eligible: true, reason: 'Ready for local FFmpeg rendering' };
  }
  return { eligible: false, reason: 'Unsupported deferred task type' };
}

export function reassessDeferredTasks(
  tasks: Array<z.infer<typeof PendingGenerationTaskSchema>>,
  readiness: ProviderReadiness,
  hasScript: boolean
) {
  let eligibleCount = 0;
  let blockedCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;

  const updated = tasks.map((t) => {
    const check = isTaskEligibleOnReadiness(t.type, readiness, hasScript);
    let nextStatus = t.status;
    if (t.status === 'PENDING_DEFERRED' && check.eligible) {
      nextStatus = 'ELIGIBLE';
    } else if (t.status === 'ELIGIBLE' && !check.eligible) {
      nextStatus = 'PENDING_DEFERRED';
    }
    if (nextStatus === 'ELIGIBLE') eligibleCount++;
    else if (nextStatus === 'PENDING_DEFERRED') blockedCount++;
    else if (nextStatus === 'COMPLETED') completedCount++;
    else if (nextStatus === 'FAILED') failedCount++;
    else if (nextStatus === 'CANCELLED') cancelledCount++;

    return {
      ...t,
      status: nextStatus,
      readinessReason: check.reason,
      eligibleOnThisDevice: check.eligible,
    };
  });

  return {
    tasks: updated,
    counts: { eligibleCount, blockedCount, completedCount, failedCount, cancelledCount },
  };
}

export interface PackageInspectionReport {
  packageFormat: string;
  schemaVersion: string;
  portableProjectId: string | null;
  exportRevision: number;
  exportedAt: string;
  sourceProfile: ExecutionProfileId;
  projectSummary: {
    name: string;
    description: string | null;
    language: string;
    targetDurationSec: number;
    sceneCount: number;
    characterCount: number;
    hasScript: boolean;
  };
  assetSummary: {
    total: number;
    embedded: number;
    logicalReference: number;
    missing: number;
    unsupported: number;
    checksumVerified: boolean;
  };
  duplicateStatus: 'NEW_PROJECT' | 'SAME_REVISION' | 'NEWER_INCOMING' | 'CONFLICT_LOCAL_EDITS';
  existingProject: { id: number; name: string; revision: number; updatedAt: string } | null;
  deferredTasksSummary: {
    total: number;
    eligibleCount: number;
    blockedCount: number;
    completedCount: number;
    tasks: ReturnType<typeof reassessDeferredTasks>['tasks'];
  };
}

function verifyV2EmbeddedAssets(pkg: PortableProjectPackageV2): Map<string, Buffer> {
  const embeddedByPkgPath = new Map<string, Buffer>();
  const dataByPkgPath = new Map<string, string>();
  for (const item of pkg.embeddedAssets) {
    if (isUnsafeAssetPath(item.packagePath)) {
      throw new Error(`Unsafe embedded asset path rejected: ${item.packagePath}`);
    }
    if (dataByPkgPath.has(item.packagePath)) {
      throw new Error(`Duplicate embedded asset path: ${item.packagePath}`);
    }
    dataByPkgPath.set(item.packagePath, item.data);
  }

  const seenLogicalIds = new Set<string>();
  const seenManifestPkgPaths = new Set<string>();
  let totalDecodedBytes = 0;
  for (const entry of pkg.assetManifest) {
    if (seenLogicalIds.has(entry.logicalId)) {
      throw new Error(`Duplicate logicalId in assetManifest: ${entry.logicalId}`);
    }
    seenLogicalIds.add(entry.logicalId);

    if (entry.classification !== 'EMBEDDED') continue;
    if (!entry.packagePath || !dataByPkgPath.has(entry.packagePath)) {
      throw new Error(`Embedded asset missing payload for ${entry.logicalId}`);
    }
    if (seenManifestPkgPaths.has(entry.packagePath)) {
      throw new Error(`Duplicate packagePath reference in assetManifest: ${entry.packagePath}`);
    }
    seenManifestPkgPaths.add(entry.packagePath);
    const buf = Buffer.from(dataByPkgPath.get(entry.packagePath)!, 'base64');
    if (buf.length > MAX_SINGLE_EMBEDDED_ASSET_BYTES) {
      throw new Error(`Embedded asset ${entry.logicalId} exceeds max asset byte limit`);
    }
    totalDecodedBytes += buf.length;
    if (totalDecodedBytes > MAX_PORTABLE_V2_UNCOMPRESSED_BYTES) {
      throw new Error('Total embedded asset payload exceeds safe limit');
    }
    if (entry.byteSize !== undefined && buf.length !== entry.byteSize) {
      throw new Error(`Byte size mismatch for embedded asset ${entry.logicalId}`);
    }
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    if (entry.sha256 && actualSha !== entry.sha256.toLowerCase()) {
      throw new Error(`SHA-256 checksum mismatch for embedded asset ${entry.logicalId}`);
    }
    const mime = entry.mimeType || detectMimeFromExtension(entry.logicalId);
    if (!mime || !ALLOWED_EMBED_MIMES[mime] || !verifyMagicBytesAndMime(buf, mime)) {
      throw new Error(`Invalid or unsupported file signature for embedded asset ${entry.logicalId}`);
    }
    embeddedByPkgPath.set(entry.packagePath, buf);
  }
  return embeddedByPkgPath;
}

function findExistingByPortableId(
  db: DB,
  ownerId: number,
  portableProjectId: string | null
): {
  id: number;
  name: string;
  revision: number;
  lastImportedSourceRevision: number | null;
  lastImportedBaseLocalRevision: number | null;
  lastImportedSourcePackageId: string | null;
  updatedAt: string;
} | null {
  if (!portableProjectId) return null;
  const rows = db
    .prepare('SELECT id, name, metadata, updatedAt FROM projects WHERE ownerId = ? ORDER BY id DESC')
    .all(ownerId) as any[];
  for (const r of rows) {
    try {
      const m = JSON.parse(r.metadata || '{}');
      if (m.portableProjectId === portableProjectId) {
        return {
          id: Number(r.id),
          name: String(r.name),
          revision: typeof m.revision === 'number' ? m.revision : 1,
          lastImportedSourceRevision:
            typeof m.lastImportedSourceRevision === 'number' ? m.lastImportedSourceRevision : null,
          lastImportedBaseLocalRevision:
            typeof m.lastImportedBaseLocalRevision === 'number' ? m.lastImportedBaseLocalRevision : null,
          lastImportedSourcePackageId:
            typeof m.lastImportedSourcePackageId === 'string' ? m.lastImportedSourcePackageId : null,
          updatedAt: String(r.updatedAt || ''),
        };
      }
    } catch {
      // ignore malformed metadata rows
    }
  }
  return null;
}

function classifyCrossDeviceRevision(
  existing: ReturnType<typeof findExistingByPortableId>,
  pkg: { exportRevision: number; sourcePackageId: string }
): PackageInspectionReport['duplicateStatus'] {
  if (!existing) return 'NEW_PROJECT';
  const baseLocalRev = existing.lastImportedBaseLocalRevision ?? 1;
  const hasLocalEdits =
    existing.lastImportedSourceRevision !== null
      ? existing.revision > baseLocalRev
      : existing.revision > 1;
  if (hasLocalEdits) {
    return 'CONFLICT_LOCAL_EDITS';
  }
  if (
    existing.lastImportedSourcePackageId === pkg.sourcePackageId ||
    existing.lastImportedSourceRevision === pkg.exportRevision
  ) {
    return 'SAME_REVISION';
  }
  if (
    existing.lastImportedSourceRevision !== null &&
    pkg.exportRevision > existing.lastImportedSourceRevision
  ) {
    return 'NEWER_INCOMING';
  }
  if (
    existing.lastImportedSourceRevision === null &&
    pkg.exportRevision > existing.revision
  ) {
    return 'NEWER_INCOMING';
  }
  return 'CONFLICT_LOCAL_EDITS';
}

export function inspectPortableProjectPackage(
  db: DB,
  ownerId: number,
  rawInput: unknown,
  readiness: ProviderReadiness
): PackageInspectionReport {
  const decoded = decodePortablePackageInput(rawInput);
  const isV2 = Boolean(decoded && typeof decoded === 'object' && (decoded as any).packageFormat === PROJECT_PACKAGE_V2_FORMAT);

  if (isV2) {
    const pkg = PortableProjectPackageV2Schema.parse(decoded);
    verifyV2EmbeddedAssets(pkg);

    for (const task of pkg.project.metadata.pendingGenerations) {
      if (task.status === 'RUNNING' || task.status === 'SUBMITTED') {
        throw new Error(`Invalid deferred task state "${task.status}" in package`);
      }
    }

    const existing = findExistingByPortableId(db, ownerId, pkg.portableProjectId);
    const duplicateStatus = classifyCrossDeviceRevision(existing, pkg);

    const hasScript = Boolean(
      (pkg.project.metadata.narration as any)?.approvedScript ||
        (pkg.project.metadata.narration as any)?.script ||
        pkg.project.metadata.script
    );
    const reassessed = reassessDeferredTasks(pkg.project.metadata.pendingGenerations, readiness, hasScript);

    return {
      packageFormat: pkg.packageFormat,
      schemaVersion: pkg.schemaVersion,
      portableProjectId: pkg.portableProjectId,
      exportRevision: pkg.exportRevision,
      exportedAt: pkg.exportedAt,
      sourceProfile: pkg.sourceProfile,
      projectSummary: {
        name: pkg.project.name,
        description: pkg.project.description ?? null,
        language: pkg.project.metadata.language,
        targetDurationSec: pkg.project.metadata.targetDurationSec,
        sceneCount: pkg.project.metadata.scenes.length,
        characterCount: pkg.project.metadata.characterRefs.length,
        hasScript,
      },
      assetSummary: {
        total: pkg.assetManifest.length,
        embedded: pkg.assetManifest.filter((a) => a.classification === 'EMBEDDED').length,
        logicalReference: pkg.assetManifest.filter((a) => a.classification === 'LOGICAL_REFERENCE').length,
        missing: pkg.assetManifest.filter((a) => a.classification === 'MISSING').length,
        unsupported: pkg.assetManifest.filter((a) => a.classification === 'UNSUPPORTED').length,
        checksumVerified: true,
      },
      duplicateStatus,
      existingProject: existing
        ? { id: existing.id, name: existing.name, revision: existing.revision, updatedAt: existing.updatedAt }
        : null,
      deferredTasksSummary: {
        total: reassessed.tasks.length,
        eligibleCount: reassessed.counts.eligibleCount,
        blockedCount: reassessed.counts.blockedCount,
        completedCount: reassessed.counts.completedCount,
        tasks: reassessed.tasks,
      },
    };
  }

  // v1 fallback inspection
  const pkgV1 = PortableProjectPackageSchema.parse(decoded);
  for (const task of pkgV1.project.metadata.pendingGenerations) {
    if (task.status === 'RUNNING' || task.status === 'SUBMITTED') {
      throw new Error(`Invalid deferred task state "${task.status}" in package`);
    }
  }
  const hasScript = Boolean(
    (pkgV1.project.metadata.narration as any)?.approvedScript ||
      (pkgV1.project.metadata.narration as any)?.script ||
      pkgV1.project.metadata.script
  );
  const reassessed = reassessDeferredTasks(pkgV1.project.metadata.pendingGenerations, readiness, hasScript);
  return {
    packageFormat: pkgV1.packageFormat,
    schemaVersion: pkgV1.schemaVersion,
    portableProjectId: pkgV1.project.metadata.portableProjectId ?? null,
    exportRevision: pkgV1.project.metadata.revision ?? 1,
    exportedAt: pkgV1.exportedAt,
    sourceProfile: pkgV1.sourceProfile,
    projectSummary: {
      name: pkgV1.project.name,
      description: pkgV1.project.description ?? null,
      language: pkgV1.project.metadata.language,
      targetDurationSec: pkgV1.project.metadata.targetDurationSec,
      sceneCount: pkgV1.project.metadata.scenes.length,
      characterCount: pkgV1.project.metadata.characterRefs.length,
      hasScript,
    },
    assetSummary: {
      total: pkgV1.project.metadata.assetRefs.length,
      embedded: 0,
      logicalReference: pkgV1.project.metadata.assetRefs.filter((a) => a.storageMode === 'LOGICAL_REFERENCE').length,
      missing: pkgV1.missingAssets.length,
      unsupported: 0,
      checksumVerified: false,
    },
    duplicateStatus: 'NEW_PROJECT',
    existingProject: null,
    deferredTasksSummary: {
      total: reassessed.tasks.length,
      eligibleCount: reassessed.counts.eligibleCount,
      blockedCount: reassessed.counts.blockedCount,
      completedCount: reassessed.counts.completedCount,
      tasks: reassessed.tasks,
    },
  };
}

export function importPortableProjectPackageV2(
  db: DB,
  ownerId: number,
  rawInput: unknown,
  readiness: ProviderReadiness,
  options?: {
    storageRoot?: string;
    conflictResolution?: 'import_as_new' | 'update_existing' | 'abort_on_conflict';
    confirmOverwrite?: boolean;
  }
): {
  projectId: number;
  portableProjectId: string;
  name: string;
  pendingCount: number;
  eligibleCount: number;
  blockedCount: number;
  missingAssets: string[];
  extractedAssetCount: number;
  duplicateStatus: PackageInspectionReport['duplicateStatus'];
} {
  const decoded = decodePortablePackageInput(rawInput);
  const isV1 = Boolean(decoded && typeof decoded === 'object' && (decoded as any).packageFormat === PROJECT_PACKAGE_FORMAT);
  if (isV1) {
    const v1Res = importPortableProjectPackage(db, ownerId, decoded);
    return {
      ...v1Res,
      portableProjectId: '',
      eligibleCount: 0,
      blockedCount: v1Res.pendingCount,
      extractedAssetCount: 0,
      duplicateStatus: 'NEW_PROJECT',
    };
  }

  const pkg = PortableProjectPackageV2Schema.parse(decoded);
  const verifiedPayloads = verifyV2EmbeddedAssets(pkg);

  for (const task of pkg.project.metadata.pendingGenerations) {
    if (task.status === 'RUNNING' || task.status === 'SUBMITTED') {
      throw new Error(`Invalid deferred task state "${task.status}" on import; must be PENDING_DEFERRED, ELIGIBLE, COMPLETED, FAILED, or CANCELLED`);
    }
  }

  const existing = findExistingByPortableId(db, ownerId, pkg.portableProjectId);
  const duplicateStatus = classifyCrossDeviceRevision(existing, pkg);

  const conflictResolution = options?.conflictResolution ?? 'import_as_new';
  if (existing && conflictResolution === 'abort_on_conflict') {
    throw new Error(`CONFLICT_DUPLICATE_PROJECT:${duplicateStatus}:Project "${existing.name}" already exists locally`);
  }
  if (existing && conflictResolution === 'update_existing' && duplicateStatus === 'CONFLICT_LOCAL_EDITS' && !options?.confirmOverwrite) {
    throw new Error(`CONFLICT_LOCAL_EDITS:Local project "${existing.name}" has unsynced edits; confirm overwrite or import as new copy`);
  }

  const storageRoot = path.resolve(options?.storageRoot ?? './data/storage');
  fs.mkdirSync(storageRoot, { recursive: true });
  const stagingDir = fs.mkdtempSync(path.join(storageRoot, '.import-staging-'));
  const targetPortableId =
    conflictResolution === 'import_as_new' && existing ? crypto.randomUUID() : pkg.portableProjectId;

  const logicalToNewMediaUrl = new Map<string, string>();
  const logicalToNewRelPath = new Map<string, string>();
  const movedFiles: string[] = [];
  let extractedAssetCount = 0;

  try {
    // 1. Write & verify all embedded assets in stagingDir first
    const stagedFiles: Array<{ tmpPath: string; finalRel: string; finalAbs: string }> = [];
    const targetSubdir = path.join('imports', String(ownerId), targetPortableId.replace(/[^a-zA-Z0-9_-]/g, '_'));
    const targetBaseAbs = path.resolve(storageRoot, targetSubdir);

    for (const entry of pkg.assetManifest) {
      if (entry.classification !== 'EMBEDDED' || !entry.packagePath) continue;
      const buf = verifiedPayloads.get(entry.packagePath);
      if (!buf) throw new Error(`Missing verified payload for ${entry.logicalId}`);

      const safeName = path.basename(entry.originalFilename || entry.logicalId).replace(/[^a-zA-Z0-9._-]/g, '_');
      const finalRel = path.posix.join(targetSubdir.split(path.sep).join('/'), `${stagedFiles.length + 1}_${safeName}`);
      const finalAbs = path.resolve(storageRoot, finalRel);
      if (!finalAbs.startsWith(targetBaseAbs + path.sep)) {
        throw new Error('Unsafe extracted target path rejected');
      }
      const tmpPath = path.join(stagingDir, `${stagedFiles.length + 1}_${safeName}`);
      fs.writeFileSync(tmpPath, buf);
      stagedFiles.push({ tmpPath, finalRel, finalAbs });
      logicalToNewRelPath.set(entry.logicalId, finalRel);
      logicalToNewMediaUrl.set(entry.logicalId, `/api/media/${finalRel}`);
    }

    // 2. Move staged files atomically into tenant-scoped storage
    if (stagedFiles.length > 0) {
      fs.mkdirSync(targetBaseAbs, { recursive: true });
      for (const f of stagedFiles) {
        fs.renameSync(f.tmpPath, f.finalAbs);
        movedFiles.push(f.finalAbs);
        extractedAssetCount++;
      }
    }

    // 3. Rebind metadata cleanly for destination tenant
    const hasScript = Boolean(
      (pkg.project.metadata.narration as any)?.approvedScript ||
        (pkg.project.metadata.narration as any)?.script ||
        pkg.project.metadata.script
    );
    const reassessed = reassessDeferredTasks(pkg.project.metadata.pendingGenerations, readiness, hasScript);

    const nextLocalRev = conflictResolution === 'update_existing' && existing ? existing.revision + 1 : 1;
    const importedMeta: any = {
      ...pkg.project.metadata,
      portableProjectId: targetPortableId,
      revision: nextLocalRev,
      lastImportedSourceRevision: pkg.exportRevision,
      lastImportedBaseLocalRevision: nextLocalRev,
      lastImportedSourcePackageId: pkg.sourcePackageId,
      pendingGenerations: reassessed.tasks.map(({ readinessReason: _r, eligibleOnThisDevice: _e, ...rest }) => rest),
    };

    // Rebind narration URLs if embedded
    if (importedMeta.narration && typeof importedMeta.narration === 'object') {
      const nextNar: any = { ...importedMeta.narration, narrationProjectId: null };
      for (const field of ['audioWavUrl', 'audioMp3Url', 'subtitleSrtUrl'] as const) {
        const rel = typeof nextNar[field] === 'string' ? resolveMediaUrlToRelative(nextNar[field]) : null;
        if (rel && logicalToNewMediaUrl.has(rel)) {
          nextNar[field] = logicalToNewMediaUrl.get(rel);
        } else if (nextNar[field]) {
          nextNar[field] = null;
        }
      }
      importedMeta.narration = nextNar;
    }

    // Update assetRefs to new tenant-scoped logical paths
    importedMeta.assetRefs = (pkg.project.metadata.assetRefs || []).map((ref) => {
      if (logicalToNewRelPath.has(ref.logicalId)) {
        return { ...ref, logicalId: logicalToNewRelPath.get(ref.logicalId)!, storageMode: 'EMBEDDED' as const };
      }
      return ref;
    });

    // Portable character identity: never silently bind by name; preserve imported portrait URL & mark for local resolution
    importedMeta.unlinkedCharacterRefs = (pkg.project.metadata.characterRefs || []).map((ch) => ({
      sourceCharacterId: ch.id,
      name: ch.name,
      bio: ch.bio || '',
      importedPortraitUrl: ch.portraitLogicalId ? (logicalToNewMediaUrl.get(ch.portraitLogicalId) ?? null) : null,
      resolutionStatus: 'REQUIRES_LOCAL_RESOLUTION' as const,
    }));
    if (Array.isArray(importedMeta.scenes)) {
      importedMeta.scenes = importedMeta.scenes.map((sc: any) => ({ ...sc, characterIds: [] }));
    }

    if (importedMeta.videoPlan && typeof importedMeta.videoPlan === 'object') {
      importedMeta.videoPlan = {
        ...importedMeta.videoPlan,
        videoProjectId: null,
        status: importedMeta.videoPlan.status === 'APPROVED' ? 'READY_FOR_REVIEW' : importedMeta.videoPlan.status,
      };
    }

    // Resolve or create tenant brand
    let brand = db.prepare('SELECT id FROM brands WHERE ownerId = ? ORDER BY id ASC LIMIT 1').get(ownerId) as { id: number } | undefined;
    if (!brand) {
      const insBrand = db
        .prepare("INSERT INTO brands(ownerId, name, niche, tone, contentRules) VALUES(?, 'Personal Studio', 'Creative Storytelling', 'Natural', '')")
        .run(ownerId);
      brand = { id: Number(insBrand.lastInsertRowid) };
    }

    let projectId: number;
    if (conflictResolution === 'update_existing' && existing) {
      db.prepare(
        `UPDATE projects SET name = ?, description = ?, status = ?, metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?`
      ).run(
        pkg.project.name,
        pkg.project.description ?? null,
        pkg.project.status || 'ACTIVE',
        JSON.stringify(importedMeta),
        existing.id,
        ownerId
      );
      projectId = existing.id;
    } else {
      const copyName = existing ? `${pkg.project.name} (Imported Copy)` : pkg.project.name;
      const ins = db
        .prepare(
          `INSERT INTO projects (ownerId, brandId, name, description, status, metadata)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          ownerId,
          brand.id,
          copyName,
          pkg.project.description ?? null,
          pkg.project.status || 'ACTIVE',
          JSON.stringify(importedMeta)
        );
      projectId = Number(ins.lastInsertRowid);
    }

    return {
      projectId,
      portableProjectId: targetPortableId,
      name: conflictResolution === 'update_existing' && existing ? pkg.project.name : existing ? `${pkg.project.name} (Imported Copy)` : pkg.project.name,
      pendingCount: reassessed.counts.blockedCount + reassessed.counts.eligibleCount,
      eligibleCount: reassessed.counts.eligibleCount,
      blockedCount: reassessed.counts.blockedCount,
      missingAssets: pkg.missingAssets,
      extractedAssetCount,
      duplicateStatus,
    };
  } catch (err) {
    for (const moved of movedFiles) {
      try {
        if (fs.existsSync(moved)) fs.unlinkSync(moved);
      } catch {}
    }
    throw err;
  } finally {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {}
  }
}

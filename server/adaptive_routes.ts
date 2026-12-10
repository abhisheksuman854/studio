import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { DB } from './db.js';
import { uid } from './crud.js';
import { resolveSessionAuth, hasPermission } from './authz.js';
import type { AdaptiveExecutionPlanner } from './runtime/adaptive_planner.js';
import {
  AdaptiveProjectMetadataSchema,
  buildPortableProjectPackage,
  buildPortableProjectPackageV2,
  encodePortablePackageGzip,
  importPortableProjectPackageV2,
  inspectPortableProjectPackage,
} from './runtime/project_portability.js';

export function createAdaptiveRouter(
  db: DB,
  planner: AdaptiveExecutionPlanner,
  options?: { storageRoot?: string }
): Router {
  const router = Router();
  const storageRoot = options?.storageRoot ?? './data/storage';

  // Customer-safe Adaptive Studio summary (no raw RAM, disk, paths, hashes, or internal coordinator jargon)
  router.get('/summary', async (req: Request, res: Response) => {
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const summary = await planner.getWorkspaceSummary(refresh);
      res.json({ ok: true, summary });
    } catch {
      res.status(503).json({ error: 'ADAPTIVE_PROBE_FAILED', message: 'Unable to determine workspace capabilities.' });
    }
  });

  // Plan a specific operation
  router.post('/plan', async (req: Request, res: Response) => {
    const schema = z.object({
      operation: z.string().min(1).max(80),
      requestedModel: z.string().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    try {
      const state = await planner.probeReadiness(false);
      const decision = planner.planOperation(parsed.data.operation, state, {
        requestedModel: parsed.data.requestedModel,
      });
      res.json({ ok: true, decision });
    } catch {
      res.status(503).json({ error: 'PLANNER_UNAVAILABLE' });
    }
  });

  // Admin-only full readiness & hardware diagnostics
  router.get('/admin-diagnostics', async (req: Request, res: Response) => {
    const authCtx = resolveSessionAuth(db, req);
    if (!authCtx || !hasPermission(authCtx, 'ADMIN_SYSTEM_DIAGNOSTICS')) {
      return res.status(403).json({ error: 'forbidden: ADMIN_SYSTEM_DIAGNOSTICS permission required' });
    }
    const state = await planner.probeReadiness(req.query.refresh === '1');
    res.json({ ok: true, ...state });
  });

  // List tenant-scoped creative projects (reusing existing `projects` table)
  router.get('/projects', (req: Request, res: Response) => {
    const userId = uid(req);
    const rows = db
      .prepare('SELECT id, ownerId, brandId, name, description, characterId, status, metadata, createdAt, updatedAt FROM projects WHERE ownerId = ? ORDER BY id DESC LIMIT 50')
      .all(userId) as any[];
    const projects = rows.map((r) => {
      let parsedMeta = {};
      try {
        parsedMeta = JSON.parse(r.metadata || '{}');
      } catch {}
      return {
        id: r.id,
        brandId: r.brandId,
        name: r.name,
        description: r.description,
        characterId: r.characterId,
        status: r.status,
        metadata: AdaptiveProjectMetadataSchema.parse(parsedMeta),
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });
    res.json({ ok: true, projects });
  });

  // Create or save a creative project (supports text-first Essential workflow + deferred generation tasks)
  router.post('/projects', async (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(1).max(160),
      description: z.string().max(4000).nullable().optional(),
      brandId: z.number().int().positive().optional(),
      characterId: z.number().int().positive().nullable().optional(),
      metadata: AdaptiveProjectMetadataSchema.optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const state = await planner.probeReadiness(false);
    if (!state.readiness.hasSaveDiskSpace) {
      return res.status(507).json({
        error: 'INSUFFICIENT_STORAGE',
        message: 'Available storage space is too low to save your project safely. Free up disk space and try again.',
      });
    }

    const userId = uid(req);
    let brandId = parsed.data.brandId;
    if (brandId) {
      const ownBrand = db.prepare('SELECT id FROM brands WHERE id = ? AND ownerId = ?').get(brandId, userId);
      if (!ownBrand) return res.status(404).json({ error: 'Brand not found' });
    } else {
      const existingBrand = db.prepare('SELECT id FROM brands WHERE ownerId = ? ORDER BY id ASC LIMIT 1').get(userId) as { id: number } | undefined;
      if (existingBrand) {
        brandId = existingBrand.id;
      } else {
        const insBrand = db
          .prepare("INSERT INTO brands(ownerId, name, niche, tone, contentRules) VALUES(?, 'Personal Studio', 'Creative Storytelling', 'Natural', '')")
          .run(userId);
        brandId = Number(insBrand.lastInsertRowid);
      }
    }

    if (parsed.data.characterId) {
      const ownChar = db.prepare('SELECT id FROM characters WHERE id = ? AND ownerId = ?').get(parsed.data.characterId, userId);
      if (!ownChar) return res.status(404).json({ error: 'Character not found' });
    }

    const meta = parsed.data.metadata ?? AdaptiveProjectMetadataSchema.parse({});
    const ins = db
      .prepare('INSERT INTO projects(ownerId, brandId, name, description, characterId, status, metadata) VALUES(?, ?, ?, ?, ?, ?, ?)')
      .run(userId, brandId, parsed.data.name, parsed.data.description ?? null, parsed.data.characterId ?? null, 'ACTIVE', JSON.stringify(meta));

    const created = db
      .prepare('SELECT id, brandId, name, description, characterId, status, metadata, createdAt, updatedAt FROM projects WHERE id = ? AND ownerId = ?')
      .get(Number(ins.lastInsertRowid), userId) as any;

    res.status(201).json({
      ok: true,
      project: { ...created, metadata: AdaptiveProjectMetadataSchema.parse(JSON.parse(created.metadata || '{}')) },
    });
  });

  // Update project metadata (scripts, scenes, shot plans, subtitles, deferred tasks)
  router.patch('/projects/:id', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const schema = z.object({
      name: z.string().min(1).max(160).optional(),
      description: z.string().max(4000).nullable().optional(),
      metadata: AdaptiveProjectMetadataSchema.optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const state = await planner.probeReadiness(false);
    if (!state.readiness.hasSaveDiskSpace) {
      return res.status(507).json({
        error: 'INSUFFICIENT_STORAGE',
        message: 'Available storage space is too low to save changes safely. Existing project data was left unchanged.',
      });
    }

    const userId = uid(req);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ? AND ownerId = ?').get(id, userId) as any;
    if (!existing) return res.status(404).json({ error: 'Project not found' });

    const nextMeta = parsed.data.metadata ?? AdaptiveProjectMetadataSchema.parse(JSON.parse(existing.metadata || '{}'));
    db.prepare('UPDATE projects SET name = ?, description = ?, metadata = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ? AND ownerId = ?').run(
      parsed.data.name ?? existing.name,
      parsed.data.description !== undefined ? parsed.data.description : existing.description,
      JSON.stringify(nextMeta),
      id,
      userId
    );

    const updated = db
      .prepare('SELECT id, brandId, name, description, characterId, status, metadata, createdAt, updatedAt FROM projects WHERE id = ? AND ownerId = ?')
      .get(id, userId) as any;
    res.json({
      ok: true,
      project: { ...updated, metadata: AdaptiveProjectMetadataSchema.parse(JSON.parse(updated.metadata || '{}')) },
    });
  });

  // Export portable project package (supports v1 default for backward compatibility, or ?format=v2)
  router.get('/projects/:id/export', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid project id' });

    const userId = uid(req);
    const state = await planner.probeReadiness(false);
    if (!state.readiness.hasSaveDiskSpace) {
      return res.status(507).json({
        error: 'INSUFFICIENT_STORAGE',
        message: 'Available storage space is too low to export a portable project package safely.',
      });
    }

    const format = req.query.format === 'v2' ? 'v2' : 'v1';
    if (format === 'v2') {
      const includeAssets = req.query.includeAssets !== '0' && req.query.includeAssets !== 'false';
      let pkgV2: ReturnType<typeof buildPortableProjectPackageV2> = null;
      try {
        pkgV2 = buildPortableProjectPackageV2(db, id, userId, state.activeProfile, {
          storageRoot,
          includeAssets,
        });
      } catch (err: any) {
        if (String(err?.message || '').startsWith('EVALUATION_ONLY_EXPORT_BLOCKED:')) {
          return res.status(403).json({
            error: 'EVALUATION_ONLY_EXPORT_BLOCKED',
            message: err.message,
          });
        }
        throw err;
      }
      if (!pkgV2) return res.status(404).json({ error: 'Project not found' });

      const safeSlug = pkgV2.project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'auravo-project';
      if (req.query.encoding === 'gzip') {
        const gz = encodePortablePackageGzip(pkgV2);
        if (req.query.download === '1') {
          res.setHeader('Content-Type', 'application/gzip');
          res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-v2.auravo-pkg.json.gz"`);
          return res.send(gz);
        }
        return res.json({
          ok: true,
          package: pkgV2,
          gzipBase64: gz.toString('base64'),
          filename: `${safeSlug}-v2.auravo-pkg.json.gz`,
        });
      }
      return res.json({
        ok: true,
        package: pkgV2,
        filename: `${safeSlug}-v2.auravo-pkg.json`,
      });
    }

    let pkg: ReturnType<typeof buildPortableProjectPackage> = null;
    try {
      const projRow = db.prepare('SELECT characterId, metadata FROM projects WHERE id = ? AND ownerId = ?').get(id, userId) as any;
      if (projRow) {
        const evalRows = db
          .prepare(
            `SELECT id, name FROM characters WHERE ownerId = ? AND (json_extract(metadata, '$.evaluationOnly') = 1 OR json_extract(generationParameters, '$.evaluationOnly') = 1)`
          )
          .all(userId) as Array<{ id: number; name: string }>;
        if (evalRows.length > 0 && evalRows.some((c) => c.id === projRow.characterId || String(projRow.metadata || '').includes(`"id":${c.id}`))) {
          return res.status(403).json({
            error: 'EVALUATION_ONLY_EXPORT_BLOCKED',
            message: 'Evaluation-only assets cannot be included in commercial export packages.',
          });
        }
      }
      pkg = buildPortableProjectPackage(db, id, userId, state.activeProfile, storageRoot);
    } catch (err: any) {
      if (String(err?.message || '').startsWith('EVALUATION_ONLY_EXPORT_BLOCKED:')) {
        return res.status(403).json({
          error: 'EVALUATION_ONLY_EXPORT_BLOCKED',
          message: err.message,
        });
      }
      throw err;
    }
    if (!pkg) return res.status(404).json({ error: 'Project not found' });

    res.json({ ok: true, package: pkg });
  });

  // Inspect portable package (v1, v2, or gzip) before importing
  router.post('/packages/inspect', async (req: Request, res: Response) => {
    const userId = uid(req);
    try {
      const state = await planner.probeReadiness(false);
      const input = req.body?.gzipBase64 ? { gzipBase64: req.body.gzipBase64 } : (req.body?.package ?? req.body);
      const report = inspectPortableProjectPackage(db, userId, input, state.readiness);
      res.json({
        ok: true,
        inspection: report,
        destinationReadiness: {
          activeProfile: state.activeProfile,
          piperAvailable: state.readiness.piperAvailable,
          comfyuiSdxlReady: state.readiness.comfyuiSdxlReady,
          ffmpegAvailable: state.readiness.ffmpegAvailable,
          hasMediaDiskSpace: state.readiness.hasMediaDiskSpace,
        },
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Invalid portable project package' });
    }
  });

  // Import portable project package (strictly bound to authenticated ownerId)
  const handleImport = async (req: Request, res: Response) => {
    const state = await planner.probeReadiness(false);
    if (!state.readiness.hasSaveDiskSpace) {
      return res.status(507).json({
        error: 'INSUFFICIENT_STORAGE',
        message: 'Available storage space is too low to import this project safely.',
      });
    }
    const userId = uid(req);
    try {
      const input = req.body?.gzipBase64 ? { gzipBase64: req.body.gzipBase64 } : (req.body?.package ?? req.body);
      const conflictResolution = req.body?.conflictResolution;
      const confirmOverwrite = req.body?.confirmOverwrite === true;
      const imported = importPortableProjectPackageV2(db, userId, input, state.readiness, {
        storageRoot,
        conflictResolution,
        confirmOverwrite,
      });
      res.status(201).json({
        ok: true,
        ...imported,
        destinationProfile: state.activeProfile,
      });
    } catch (err: any) {
      const msg = err?.message || 'Invalid portable project package';
      const status = msg.startsWith('CONFLICT_') ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  };

  router.post('/projects/import', handleImport);
  router.post('/packages/import', handleImport);

  return router;
}

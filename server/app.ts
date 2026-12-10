import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import type { DB } from './db.js';
import { crud, uid } from './crud.js';
import { createContentEngineRouter } from './content_engine.js';
import { createJobsRouter } from './jobs.js';
import { createExperimentsRouter } from './experiments.js';
import { createMotionStudioRouter } from './motion_studio.js';
import { createNarrationStudioRouter } from './narration_studio.js';
import { createVideoStudioRouter } from './video_studio.js';
import { createAdminRouter } from './admin_routes.js';
import {
  hasPermission,
  recordRbacAudit,
  requireAuth,
  resolveSessionAuth,
  type AuthenticatedRequest,
} from './authz.js';
import { CapabilityService } from './runtime/capability_service.js';
import { AdaptiveExecutionPlanner } from './runtime/adaptive_planner.js';
import { createAdaptiveRouter } from './adaptive_routes.js';
import { createConnectedWorkflowRouter } from './connected_routes.js';
import { RAGEngine } from './providers/rag_engine.js';

const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const hashPw = (pw: string) => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const checkPw = (pw: string, st: string) => { const [s, h] = st.split(':'); return crypto.timingSafeEqual(Buffer.from(h, 'hex'), crypto.scryptSync(pw, s, 64)); };
const cred = z.object({ email: z.string().email(), password: z.string().min(8) });
const str = z.string().max(2000).optional(), num = z.number().int().min(0).max(120).optional(), list = z.array(z.string().max(200)).max(50).default([]);

export function createApp(db: DB, opts: { secureCookie?: boolean; modelsDir?: string; providers?: { llm?: any; ragEngine?: any; coordinator?: any; capabilityService?: CapabilityService; adaptivePlanner?: AdaptiveExecutionPlanner; narrationService?: any } } = {}) {
  const capabilityService = opts.providers?.capabilityService ?? new CapabilityService();
  const adaptivePlanner = opts.providers?.adaptivePlanner ?? new AdaptiveExecutionPlanner({ capabilityService, coordinator: opts.providers?.coordinator });
  const app = express();
  app.use(express.json({ limit: '100mb' }));
  // CSRF: mutations must be JSON (cross-site forms can't send it without CORS preflight) + SameSite=Lax cookie.
  app.use((req, res, next) => (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.headers['content-type']?.startsWith('application/json') ? res.status(415).json({ error: 'JSON required' }) : next()));

  const fails = new Map<string, number>();
  const setCookie = (res: Response, userId: number) => {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(token), userId, Date.now() + 7 * 864e5);
    res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${opts.secureCookie ? '; Secure' : ''}`);
  };
  const auth = requireAuth(db);

  app.post('/api/auth/register', (req, res) => {
    if (req.body && (req.body.role !== undefined || req.body.tenantId !== undefined)) {
      return res.status(400).json({ error: 'cannot assign privileged role or tenant during public registration' });
    }
    const p = cred.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'valid email and 8+ char password required' });
    // Single-owner tool: only the first account may self-register as NORMAL_USER.
    if ((db.prepare('SELECT COUNT(*) c FROM users').get() as { c: number }).c > 0) return res.status(403).json({ error: 'registration closed' });
    const id = db.prepare("INSERT INTO users(email,passwordHash,role) VALUES(?,?,'NORMAL_USER')").run(p.data.email.toLowerCase(), hashPw(p.data.password)).lastInsertRowid as number;
    setCookie(res, id); res.status(201).json({ id, email: p.data.email, role: 'NORMAL_USER' });
  });
  app.post('/api/auth/login', (req, res) => {
    const p = cred.safeParse(req.body), key = req.ip ?? '';
    if ((fails.get(key) ?? 0) >= 10) return res.status(429).json({ error: 'too many attempts' });
    const u = p.success && (db.prepare('SELECT * FROM users WHERE email=?').get(p.data.email.toLowerCase()) as { id: number; passwordHash: string } | undefined);
    if (!p.success || !u || !checkPw(p.data.password, u.passwordHash)) { fails.set(key, (fails.get(key) ?? 0) + 1); return res.status(401).json({ error: 'invalid credentials' }); }
    fails.delete(key); setCookie(res, u.id); res.json({ id: u.id });
  });
  app.post('/api/auth/logout', (req, res) => { const t = /sid=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1]; if (t) db.prepare('DELETE FROM sessions WHERE tokenHash=?').run(hash(t)); res.json({ ok: true }); });
  app.get('/api/auth/me', auth, (req: AuthenticatedRequest, res) => {
    const ctx = req.auth!;
    res.json({
      id: ctx.userId,
      email: ctx.email,
      role: ctx.role,
      tenantId: ctx.tenantId,
      permissions: ctx.permissions,
    });
  });
  app.get('/api/health', (_q, res) => execFile('ffmpeg', ['-version'], (err, out) => res.json({ ok: true, ffmpeg: err ? null : out.split('\n')[0] })));
  app.get('/api/capabilities', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const capabilities = await capabilityService.getCapabilities(refresh);
      const authCtx = resolveSessionAuth(db, req);
      if (authCtx && !hasPermission(authCtx, 'ADMIN_SYSTEM_DIAGNOSTICS')) {
        // Customer-safe summary: strip host hardware, paths, and model hashes
        const safeFeatures: Record<string, any> = {};
        for (const [k, v] of Object.entries<any>(capabilities.features || {})) {
          const isOk = v?.status === 'AVAILABLE' || v?.status === 'AVAILABLE_WITH_LIMITATIONS' || v?.status === 'FALLBACK_AVAILABLE';
          safeFeatures[k] = {
            status: v?.status || 'NOT_IMPLEMENTED',
            reason: isOk
              ? 'Available on this device.'
              : 'Requires a compatible device or is not enabled on this machine.',
            limitations: [],
            checkedAt: v?.checkedAt,
          };
        }
        return res.json({
          schemaVersion: capabilities.schemaVersion,
          detectedAt: capabilities.detectedAt,
          cached: capabilities.cached,
          sanitizedForWorkspace: true,
          features: safeFeatures,
        });
      }
      res.json(capabilities);
    } catch {
      res.status(503).json({ error: 'CAPABILITY_PROBE_FAILED', message: 'Runtime capability probe failed.' });
    }
  });

  const resolveSessionUserId = (req: Request): number | null => {
    const t = /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1];
    const s = t && (db.prepare('SELECT userId FROM sessions WHERE tokenHash=? AND expiresAt>?').get(hash(t), Date.now()) as { userId: number } | undefined);
    return s ? s.userId : null;
  };

  // Secure, authenticated media asset serving with tenant isolation & directory traversal prevention
  const handleSecureMediaAsset = (req: Request, res: Response) => {
    const userId = resolveSessionUserId(req);
    if (!userId) return res.status(401).json({ error: 'unauthorized: sign in required to access media assets' });
    const folder = req.params.folder;
    const filename = req.params.filename;

    if (!folder || !filename || !/^[a-zA-Z0-9_-]+$/.test(folder) || !/^[a-zA-Z0-9_.-]+$/.test(filename) || filename.includes('..')) {
      return res.status(400).json({ error: 'invalid asset path' });
    }

    const safeStorageDir = path.resolve('./data/storage');
    const safePath = path.resolve(safeStorageDir, folder, filename);
    if (!safePath.startsWith(safeStorageDir)) {
      return res.status(403).json({ error: 'access denied: path outside storage root' });
    }

    if (!fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) {
      return res.status(404).json({ error: 'asset not found' });
    }

    // Tenant isolation: if asset belongs to another user, deny access
    const hasCharTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='characters'").get();
    const hasAnimTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='character_animations'").get();
    const hasVideoTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='character_videos'").get();
    const hasComfyJobsTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='comfyui_jobs'").get();
    const hasNarrationTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='narration_projects'").get();

    let belongsToOtherUser = false;
    if (hasCharTable) {
      const otherChar = db.prepare('SELECT ownerId FROM characters WHERE ownerId != ? AND referenceImage LIKE ?').get(userId, `%${filename}%`);
      if (otherChar) belongsToOtherUser = true;
    }
    if (!belongsToOtherUser && hasAnimTable) {
      const otherAnim = db.prepare('SELECT ownerId FROM character_animations WHERE ownerId != ? AND videoUrl LIKE ?').get(userId, `%${filename}%`);
      if (otherAnim) belongsToOtherUser = true;
    }
    if (!belongsToOtherUser && hasVideoTable) {
      const otherVid = db.prepare('SELECT ownerId FROM character_videos WHERE ownerId != ? AND (videoUrl LIKE ? OR thumbnailUrl LIKE ?)').get(userId, `%${filename}%`, `%${filename}%`);
      if (otherVid) belongsToOtherUser = true;
    }
    if (!belongsToOtherUser && hasComfyJobsTable) {
      const otherComfy = db.prepare('SELECT ownerId FROM comfyui_jobs WHERE ownerId != ? AND outputFilename = ?').get(userId, filename);
      if (otherComfy) belongsToOtherUser = true;
    }
    if (!belongsToOtherUser && hasNarrationTable) {
      const otherNarration = db
        .prepare(
          'SELECT ownerId FROM narration_projects WHERE ownerId != ? AND (audioWavUrl LIKE ? OR audioMp3Url LIKE ? OR subtitleSrtUrl LIKE ?)'
        )
        .get(userId, `%${filename}%`, `%${filename}%`, `%${filename}%`);
      if (otherNarration) belongsToOtherUser = true;
    }

    if (belongsToOtherUser) {
      return res.status(403).json({ error: 'forbidden: asset belongs to another user' });
    }

    // Evaluation-only assets are strictly restricted to ROOT_ADMIN / SYSTEM_ADMIN
    if (hasCharTable) {
      const evalChar = db
        .prepare(
          `SELECT id, ownerId FROM characters
           WHERE referenceImage LIKE ?
             AND (json_extract(metadata, '$.evaluationOnly') = 1 OR json_extract(generationParameters, '$.evaluationOnly') = 1)`
        )
        .get(`%${filename}%`) as { id: number; ownerId: number } | undefined;
      if (evalChar) {
        const authCtx = resolveSessionAuth(db, req);
        if (!authCtx || (authCtx.role !== 'ROOT_ADMIN' && authCtx.role !== 'SYSTEM_ADMIN')) {
          if (authCtx) {
            recordRbacAudit(db, {
              actorUserId: authCtx.userId,
              actorRole: authCtx.role,
              action: 'SDXL_EVALUATION_ASSET_DENIED',
              targetType: 'media_asset',
              targetId: filename,
              tenantId: authCtx.tenantId,
              details: { characterId: evalChar.id },
            });
          }
          return res.status(403).json({
            error: 'forbidden: evaluation-only assets are restricted to ROOT_ADMIN / SYSTEM_ADMIN',
          });
        }
        recordRbacAudit(db, {
          actorUserId: authCtx.userId,
          actorRole: authCtx.role,
          action: 'SDXL_EVALUATION_ASSET_ACCESSED',
          targetType: 'media_asset',
          targetId: filename,
          tenantId: authCtx.tenantId,
          details: { characterId: evalChar.id },
        });
      }
    }

    res.sendFile(safePath);
  };

  // Secure, authenticated imported-media serving scoped to /imports/<ownerId>/<portableProjectId>/<filename>
  const handleSecureImportedMediaAsset = (req: Request, res: Response) => {
    const userId = resolveSessionUserId(req);
    if (!userId) return res.status(401).json({ error: 'unauthorized: sign in required to access media assets' });

    const ownerParam = req.params.ownerId;
    const portableProjectId = req.params.portableProjectId;
    const filename = req.params.filename;

    if (
      !ownerParam ||
      !portableProjectId ||
      !filename ||
      !/^\d+$/.test(ownerParam) ||
      !/^[a-zA-Z0-9_-]+$/.test(portableProjectId) ||
      !/^[a-zA-Z0-9_.-]+$/.test(filename) ||
      filename === '.' ||
      filename === '..' ||
      filename.includes('..')
    ) {
      return res.status(400).json({ error: 'invalid asset path' });
    }

    // Tenant isolation checked before filesystem probing to prevent existence leaks
    if (Number(ownerParam) !== userId) {
      return res.status(403).json({ error: 'forbidden: asset belongs to another user' });
    }

    const importsRoot = path.resolve('./data/storage/imports', String(userId));
    const candidatePath = path.resolve(importsRoot, portableProjectId, filename);
    if (!candidatePath.startsWith(importsRoot + path.sep)) {
      return res.status(403).json({ error: 'access denied: path outside storage root' });
    }

    if (!fs.existsSync(importsRoot) || !fs.existsSync(candidatePath)) {
      return res.status(404).json({ error: 'asset not found' });
    }

    const realImportsRoot = fs.realpathSync(importsRoot);
    const lstat = fs.lstatSync(candidatePath);
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      return res.status(403).json({ error: 'access denied: invalid asset file' });
    }
    const realPath = fs.realpathSync(candidatePath);
    if (!realPath.startsWith(realImportsRoot + path.sep)) {
      return res.status(403).json({ error: 'access denied: path outside storage root' });
    }

    res.sendFile(realPath);
  };

  app.get('/api/media/imports/:ownerId/:portableProjectId/:filename', handleSecureImportedMediaAsset);
  app.get('/storage/imports/:ownerId/:portableProjectId/:filename', handleSecureImportedMediaAsset);
  app.get('/api/media/:folder/:filename', handleSecureMediaAsset);
  app.get('/storage/:folder/:filename', handleSecureMediaAsset);

  const api = express.Router(); api.use(auth);
  api.use('/audience-profiles', crud(db, { table: 'audience_profiles', json: ['interests', 'avoid'], schema: z.object({ name: z.string().min(1).max(100), ageMin: num, ageMax: num, country: str, language: str, interests: list, preferredDurationSec: str, tone: str, avoid: list }) }));
  api.use('/brands', crud(db, {
    table: 'brands', json: ['secondaryLanguages', 'prohibitedTopics', 'preferredTopics'],
    schema: z.object({ name: z.string().min(1).max(100), handle: str, description: str, targetAgeMin: num, targetAgeMax: num, targetGender: str, country: str, language: str, secondaryLanguages: list, niche: str, audienceProfileId: z.number().int().nullable().optional(), tone: str, visualStyle: str, contentRules: str, prohibitedTopics: list, preferredTopics: list, postingFrequency: str, active: z.boolean().optional() }),
    check: (d, u, x) => x.audienceProfileId != null && !d.prepare('SELECT 1 FROM audience_profiles WHERE id=? AND ownerId=?').get(x.audienceProfileId, u) ? 'audience profile not found' : null,
  }));
  api.use('/characters', crud(db, {
    table: 'characters',
    json: ['generationParameters', 'identityTokens', 'metadata'],
    schema: z.object({
      brandId: z.number().int(),
      name: z.string().min(1).max(100),
      description: str,
      age: num,
      personality: str,
      appearance: str,
      clothingStyle: str,
      visualPrompt: str,
      negativePrompt: str,
      voiceStyle: str,
      referenceImage: str,
      generationModel: str,
      generationParameters: z.any().optional(),
      identityTokens: z.any().optional(),
      metadata: z.any().optional(),
    }),
    check: (d, u, x) => x.brandId != null && !d.prepare('SELECT 1 FROM brands WHERE id=? AND ownerId=?').get(x.brandId, u) ? 'brand not found' : null,
  }));
  api.use('/content', crud(db, {
    table: 'content_items',
    schema: z.object({ brandId: z.number().int(), title: z.string().min(1).max(200), topic: str, status: z.enum(['DRAFT', 'APPROVED', 'REJECTED', 'READY_FOR_REVIEW', 'ARCHIVED']).optional(), aiGenerated: z.boolean().optional() }),
    check: (d, u, x) => x.brandId != null && !d.prepare('SELECT 1 FROM brands WHERE id=? AND ownerId=?').get(x.brandId, u) ? 'brand not found' : null,
  }));
  api.use('/projects', crud(db, {
    table: 'projects',
    json: ['metadata'],
    schema: z.object({
      brandId: z.number().int(),
      name: z.string().min(1).max(100),
      description: str,
      characterId: z.number().int().nullable().optional(),
      animationId: z.number().int().nullable().optional(),
      videoId: z.number().int().nullable().optional(),
      status: z.enum(['ACTIVE', 'COMPLETED', 'ARCHIVED']).optional(),
      metadata: z.any().optional(),
    }),
    check: (d, u, x) => {
      if (x.brandId != null && !d.prepare('SELECT 1 FROM brands WHERE id=? AND ownerId=?').get(x.brandId, u)) {
        return 'brand not found';
      }
      if (x.characterId != null && !d.prepare('SELECT 1 FROM characters WHERE id=? AND ownerId=?').get(x.characterId, u)) {
        return 'character not found';
      }
      if (x.animationId != null && !d.prepare('SELECT 1 FROM character_animations WHERE id=? AND ownerId=?').get(x.animationId, u)) {
        return 'animation not found';
      }
      if (x.videoId != null && !d.prepare('SELECT 1 FROM character_videos WHERE id=? AND ownerId=?').get(x.videoId, u)) {
        return 'video not found';
      }
      return null;
    },
  }));
  api.get('/dashboard/stats', (req: Request, res: Response) => {
    const userId = uid(req);
    const hasProjects = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='projects'").get();
    const hasCharacters = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='characters'").get();
    const hasAnimations = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='character_animations'").get();
    const hasVideos = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='character_videos'").get();

    const charCount = hasCharacters ? (db.prepare('SELECT COUNT(*) as c FROM characters WHERE ownerId=?').get(userId) as any)?.c || 0 : 0;
    const animCount = hasAnimations ? (db.prepare('SELECT COUNT(*) as c FROM character_animations WHERE ownerId=?').get(userId) as any)?.c || 0 : 0;
    const videoCount = hasVideos ? (db.prepare('SELECT COUNT(*) as c FROM character_videos WHERE ownerId=?').get(userId) as any)?.c || 0 : 0;
    const projectCount = hasProjects ? (db.prepare('SELECT COUNT(*) as c FROM projects WHERE ownerId=?').get(userId) as any)?.c || 0 : 0;

    const recentCharacters = hasCharacters ? db.prepare('SELECT id, name, referenceImage, createdAt FROM characters WHERE ownerId=? ORDER BY id DESC LIMIT 5').all(userId) : [];
    const recentAnimations = hasAnimations ? db.prepare('SELECT id, title, videoUrl, durationSec, preset, createdAt FROM character_animations WHERE ownerId=? ORDER BY id DESC LIMIT 5').all(userId) : [];
    const recentVideos = hasVideos ? db.prepare('SELECT id, title, videoUrl, thumbnailUrl, durationSec AS duration, resolution, createdAt FROM character_videos WHERE ownerId=? ORDER BY id DESC LIMIT 5').all(userId) : [];
    const recentProjects = hasProjects ? db.prepare('SELECT id, name, description, status, characterId, animationId, videoId, createdAt FROM projects WHERE ownerId=? ORDER BY id DESC LIMIT 5').all(userId) : [];

    res.json({
      ok: true,
      counts: {
        characters: charCount,
        animations: animCount,
        videos: videoCount,
        projects: projectCount,
      },
      recent: {
        characters: recentCharacters,
        animations: recentAnimations,
        videos: recentVideos,
        projects: recentProjects,
      }
    });
  });
  api.use('/', createContentEngineRouter(db, opts.providers));
  api.use('/', createJobsRouter(db));
  api.use('/experiments', createExperimentsRouter(db, { baseDir: opts.modelsDir }));
  api.use('/motion', createMotionStudioRouter(db, opts.providers?.coordinator));
  api.use('/narration', createNarrationStudioRouter(db, opts.providers));
  api.use('/videos', createVideoStudioRouter(db, opts.providers?.coordinator));
  api.use('/adaptive', createAdaptiveRouter(db, adaptivePlanner));
  api.use(
    '/workflow',
    createConnectedWorkflowRouter(db, {
      ragEngine: opts.providers?.ragEngine ?? new RAGEngine(db),
      coordinator: opts.providers?.coordinator,
      narrationService: opts.providers?.narrationService,
      planner: adaptivePlanner,
    })
  );
  api.use('/admin', createAdminRouter(db, { capabilityService, coordinator: opts.providers?.coordinator }));
  app.use('/api', api);
  app.use('/api', (_q, res) => res.status(404).json({ error: 'not found' }));

  const dist = path.resolve('web/dist');
  if (fs.existsSync(dist)) { app.use(express.static(dist)); app.get('*', (_q, res) => res.sendFile(path.join(dist, 'index.html'))); }
  app.use((e: Error, _q: Request, res: Response, _n: NextFunction) => { console.error(e); res.status(500).json({ error: 'internal error' }); });
  return app;
}

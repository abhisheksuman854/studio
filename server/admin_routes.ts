import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { DB } from './db.js';
import type { CapabilityService } from './runtime/capability_service.js';
import type { ResourceCoordinator } from './coordinator/coordinator.js';
import {
  recordRbacAudit,
  requireAnyPermission,
  requirePermission,
  type AuthenticatedRequest,
  type UserRole,
} from './authz.js';
import { checkPiperAvailability } from './providers/piper_tts.js';
import { ComfyUIAdapter } from './providers/comfyui_adapter.js';

function hashPw(pw: string): string {
  const s = crypto.randomBytes(16).toString('hex');
  return s + ':' + crypto.scryptSync(pw, s, 64).toString('hex');
}

export function createAdminRouter(
  db: DB,
  deps: { capabilityService: CapabilityService; coordinator?: ResourceCoordinator }
): Router {
  const router = Router();
  const comfyAdapter = new ComfyUIAdapter();

  router.get('/overview', requirePermission('ADMIN_SYSTEM_DIAGNOSTICS'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const caps = await deps.capabilityService.getCapabilities(false);
      const piper = checkPiperAvailability();
      const comfyHealth = await comfyAdapter.checkHealth(1500);
      const coordSnapshot = deps.coordinator ? deps.coordinator.getSnapshot() : null;
      const activeComfyJobs = db
        .prepare("SELECT COUNT(*) as c FROM comfyui_jobs WHERE state IN ('QUEUED','PREPARING','RUNNING')")
        .get() as { c: number } | undefined;

      res.json({
        ok: true,
        role: req.auth!.role,
        systemHealth: {
          ffmpegAvailable: caps.host.ffmpegAvailable,
          pythonAvailable: caps.host.pythonAvailable,
          mpsAvailable: caps.host.mpsAvailable,
          piperAvailable: piper.available,
          comfyuiHealthy: comfyHealth.healthy,
        },
        activeJobs: {
          comfyuiActive: activeComfyJobs?.c ?? 0,
        },
        coordinator: coordSnapshot,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to load admin overview' });
    }
  });

  router.get('/capabilities', requirePermission('ADMIN_SYSTEM_DIAGNOSTICS'), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const capabilities = await deps.capabilityService.getCapabilities(refresh);
      res.json(capabilities);
    } catch {
      res.status(503).json({ error: 'CAPABILITY_PROBE_FAILED', message: 'Runtime capability probe failed.' });
    }
  });

  router.get('/providers', requirePermission('ADMIN_PROVIDERS_VIEW'), async (_req: AuthenticatedRequest, res: Response) => {
    const piper = checkPiperAvailability();
    const comfyHealth = await comfyAdapter.checkHealth(1500);
    const caps = await deps.capabilityService.getCapabilities(false);

    res.json({
      ok: true,
      providers: {
        ollama: {
          endpoint: 'http://127.0.0.1:11434',
          defaultModel: process.env.AURAVO_OLLAMA_MODEL || 'qwen2.5:1.5b',
        },
        piperTts: piper,
        comfyui: comfyHealth,
        ffmpeg: {
          available: caps.host.ffmpegAvailable,
          version: caps.host.ffmpegVersion,
        },
      },
    });
  });

  router.get('/resources', requirePermission('ADMIN_RESOURCE_COORDINATOR'), (_req: AuthenticatedRequest, res: Response) => {
    const coordSnapshot = deps.coordinator ? deps.coordinator.getSnapshot() : null;
    const recentJobs = db
      .prepare(
        `SELECT jobId, ownerId, state, stageDetail, workflowTemplateId, errorCode, createdAt, completedAt
         FROM comfyui_jobs ORDER BY createdAt DESC LIMIT 20`
      )
      .all();
    res.json({ ok: true, coordinator: coordSnapshot, recentComfyJobs: recentJobs });
  });

  // Tenant administration (ROOT_ADMIN only)
  router.get('/tenants', requirePermission('ADMIN_TENANTS_MANAGE'), (_req: AuthenticatedRequest, res: Response) => {
    const tenants = db.prepare('SELECT id, name, ownerUserId, status, createdAt FROM tenants ORDER BY id DESC').all();
    res.json({ ok: true, tenants });
  });

  router.post('/tenants', requirePermission('ADMIN_TENANTS_MANAGE'), (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      name: z.string().min(2).max(120),
      ownerUserId: z.number().int().positive(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const owner = db.prepare('SELECT id FROM users WHERE id = ?').get(parsed.data.ownerUserId);
    if (!owner) return res.status(404).json({ error: 'Owner user not found' });

    const r = db
      .prepare('INSERT INTO tenants(name, ownerUserId) VALUES(?, ?)')
      .run(parsed.data.name.trim(), parsed.data.ownerUserId);
    const tenantId = Number(r.lastInsertRowid);
    db.prepare('UPDATE users SET tenantId = ? WHERE id = ? AND tenantId IS NULL').run(tenantId, parsed.data.ownerUserId);

    recordRbacAudit(db, {
      actorUserId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'TENANT_CREATE',
      targetType: 'tenant',
      targetId: tenantId,
      tenantId,
      details: { name: parsed.data.name.trim(), ownerUserId: parsed.data.ownerUserId },
    });

    res.status(201).json({
      ok: true,
      tenant: db.prepare('SELECT id, name, ownerUserId, status, createdAt FROM tenants WHERE id = ?').get(tenantId),
    });
  });

  // User list with search, pagination, and total count:
  // ROOT_ADMIN sees all; TENANT_ADMIN sees only users in their own tenantId
  router.get('/users', requireAnyPermission('TENANT_MANAGE_USERS', 'ADMIN_ALL_USERS'), (req: AuthenticatedRequest, res: Response) => {
    const isRoot = req.auth!.role === 'ROOT_ADMIN';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const whereParts: string[] = [];
    const params: any[] = [];
    if (!isRoot) {
      whereParts.push('COALESCE(tenantId, id) = ?');
      params.push(req.auth!.tenantId);
    }
    if (q) {
      whereParts.push('LOWER(email) LIKE ?');
      params.push(`%${q}%`);
    }
    const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const totalRow = db.prepare(`SELECT COUNT(*) as c FROM users ${whereClause}`).get(...params) as { c: number };
    const users = db
      .prepare(
        `SELECT id, email, role, tenantId, status, createdAt
         FROM users ${whereClause}
         ORDER BY id ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({ ok: true, total: totalRow?.c ?? 0, limit, offset, users });
  });

  // User detail view (tenant-scoped for TENANT_ADMIN, global for ROOT_ADMIN)
  router.get('/users/:id', requireAnyPermission('TENANT_MANAGE_USERS', 'ADMIN_ALL_USERS'), (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ error: 'Invalid user id' });

    const user = db
      .prepare('SELECT id, email, role, tenantId, status, createdAt FROM users WHERE id = ?')
      .get(targetId) as any;
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (req.auth!.role !== 'ROOT_ADMIN') {
      const effectiveTenant = user.tenantId ?? user.id;
      if (effectiveTenant !== req.auth!.tenantId) {
        return res.status(403).json({ error: 'forbidden: user belongs to another tenant' });
      }
    }

    const brandCount = (db.prepare('SELECT COUNT(*) as c FROM brands WHERE ownerId = ?').get(targetId) as any)?.c || 0;
    const charCount = (db.prepare('SELECT COUNT(*) as c FROM characters WHERE ownerId = ?').get(targetId) as any)?.c || 0;
    const projCount = (db.prepare('SELECT COUNT(*) as c FROM projects WHERE ownerId = ?').get(targetId) as any)?.c || 0;

    res.json({
      ok: true,
      user: {
        ...user,
        counts: { brands: brandCount, characters: charCount, projects: projCount },
      },
    });
  });

  // Create user: ROOT_ADMIN can create NORMAL_USER/TENANT_ADMIN/SYSTEM_ADMIN; TENANT_ADMIN can create NORMAL_USER in own tenant only
  router.post('/users', requireAnyPermission('TENANT_MANAGE_USERS', 'ADMIN_ALL_USERS'), (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(8),
      role: z.enum(['NORMAL_USER', 'TENANT_ADMIN', 'SYSTEM_ADMIN']).optional().default('NORMAL_USER'),
      tenantId: z.number().int().positive().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const isRoot = req.auth!.role === 'ROOT_ADMIN';
    const targetRole: UserRole = parsed.data.role;
    let targetTenantId: number | null = parsed.data.tenantId ?? null;

    if (!isRoot) {
      // TENANT_ADMIN restrictions: only NORMAL_USER inside own tenantId
      if (targetRole !== 'NORMAL_USER') {
        return res.status(403).json({ error: 'forbidden: Tenant Admin can only create NORMAL_USER accounts' });
      }
      if (targetTenantId !== null && targetTenantId !== req.auth!.tenantId) {
        return res.status(403).json({ error: 'forbidden: cannot create users in another tenant' });
      }
      targetTenantId = req.auth!.tenantId;
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      return res.status(409).json({ error: 'email already registered' });
    }

    const r = db
      .prepare('INSERT INTO users(email, passwordHash, role, tenantId) VALUES(?, ?, ?, ?)')
      .run(email, hashPw(parsed.data.password), targetRole, targetTenantId);
    const newId = Number(r.lastInsertRowid);

    recordRbacAudit(db, {
      actorUserId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_CREATE',
      targetType: 'user',
      targetId: newId,
      tenantId: targetTenantId ?? newId,
      details: { email, role: targetRole },
    });

    res.status(201).json({
      ok: true,
      user: db.prepare('SELECT id, email, role, tenantId, createdAt FROM users WHERE id = ?').get(newId),
    });
  });

  // Role assignment (ROOT_ADMIN only)
  router.patch('/users/:id/role', requirePermission('ADMIN_SYSTEM_ADMIN_MANAGE'), (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ error: 'Invalid user id' });

    const schema = z.object({
      role: z.enum(['NORMAL_USER', 'TENANT_ADMIN', 'SYSTEM_ADMIN']),
      tenantId: z.number().int().positive().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const target = db.prepare('SELECT id, email, role, tenantId FROM users WHERE id = ?').get(targetId) as any;
    if (!target) return res.status(404).json({ error: 'User not found' });

    if (target.role === 'ROOT_ADMIN') {
      return res.status(403).json({ error: 'forbidden: ROOT_ADMIN role cannot be modified via HTTP API' });
    }

    const nextTenantId = parsed.data.tenantId !== undefined ? parsed.data.tenantId : target.tenantId;
    db.prepare('UPDATE users SET role = ?, tenantId = ? WHERE id = ?').run(parsed.data.role, nextTenantId, targetId);

    recordRbacAudit(db, {
      actorUserId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_ROLE_CHANGE',
      targetType: 'user',
      targetId,
      tenantId: nextTenantId ?? targetId,
      details: { previousRole: target.role, newRole: parsed.data.role, email: target.email },
    });

    res.json({
      ok: true,
      user: db.prepare('SELECT id, email, role, tenantId, status, createdAt FROM users WHERE id = ?').get(targetId),
    });
  });

  // Assign user to tenant (ROOT_ADMIN only)
  router.patch('/users/:id/tenant', requirePermission('ADMIN_TENANTS_MANAGE'), (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ error: 'Invalid user id' });

    const schema = z.object({ tenantId: z.number().int().positive().nullable() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const target = db.prepare('SELECT id, email, tenantId FROM users WHERE id = ?').get(targetId) as any;
    if (!target) return res.status(404).json({ error: 'User not found' });

    if (parsed.data.tenantId !== null) {
      const tenantExists = db.prepare('SELECT id FROM tenants WHERE id = ?').get(parsed.data.tenantId);
      if (!tenantExists) return res.status(404).json({ error: 'Tenant not found' });
    }

    db.prepare('UPDATE users SET tenantId = ? WHERE id = ?').run(parsed.data.tenantId, targetId);

    recordRbacAudit(db, {
      actorUserId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_TENANT_CHANGE',
      targetType: 'user',
      targetId,
      tenantId: parsed.data.tenantId ?? targetId,
      details: { previousTenantId: target.tenantId ?? null, newTenantId: parsed.data.tenantId, email: target.email },
    });

    res.json({
      ok: true,
      user: db.prepare('SELECT id, email, role, tenantId, status, createdAt FROM users WHERE id = ?').get(targetId),
    });
  });

  // Update account status (ACTIVE | SUSPENDED)
  router.patch('/users/:id/status', requireAnyPermission('TENANT_MANAGE_USERS', 'ADMIN_ALL_USERS'), (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) return res.status(400).json({ error: 'Invalid user id' });

    const schema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0].message });

    const target = db.prepare('SELECT id, email, role, tenantId, status FROM users WHERE id = ?').get(targetId) as any;
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.id === req.auth!.userId) return res.status(400).json({ error: 'Cannot suspend your own active account' });
    if (target.role === 'ROOT_ADMIN') return res.status(403).json({ error: 'forbidden: cannot suspend ROOT_ADMIN' });

    if (req.auth!.role !== 'ROOT_ADMIN') {
      const effectiveTenant = target.tenantId ?? target.id;
      if (effectiveTenant !== req.auth!.tenantId || target.role !== 'NORMAL_USER') {
        return res.status(403).json({ error: 'forbidden: Tenant Admin can only manage NORMAL_USER accounts in own tenant' });
      }
    }

    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(parsed.data.status, targetId);
    if (parsed.data.status === 'SUSPENDED') {
      db.prepare('DELETE FROM sessions WHERE userId = ?').run(targetId);
    }

    recordRbacAudit(db, {
      actorUserId: req.auth!.userId,
      actorRole: req.auth!.role,
      action: 'USER_STATUS_CHANGE',
      targetType: 'user',
      targetId,
      tenantId: target.tenantId ?? targetId,
      details: { previousStatus: target.status, newStatus: parsed.data.status, email: target.email },
    });

    res.json({
      ok: true,
      user: db.prepare('SELECT id, email, role, tenantId, status, createdAt FROM users WHERE id = ?').get(targetId),
    });
  });

  // Audit logs (ROOT_ADMIN only)
  router.get('/audit-logs', requirePermission('ADMIN_AUDIT_LOGS'), (_req: AuthenticatedRequest, res: Response) => {
    const logs = db
      .prepare('SELECT id, actorUserId, actorRole, action, targetType, targetId, tenantId, detailsJson, createdAt FROM rbac_audit_logs ORDER BY id DESC LIMIT 100')
      .all();
    res.json({ ok: true, logs });
  });

  return router;
}

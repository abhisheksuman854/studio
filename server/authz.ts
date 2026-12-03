import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DB } from './db.js';

export type UserRole = 'ROOT_ADMIN' | 'SYSTEM_ADMIN' | 'TENANT_ADMIN' | 'NORMAL_USER';

export const VALID_ROLES: ReadonlySet<UserRole> = new Set([
  'ROOT_ADMIN',
  'SYSTEM_ADMIN',
  'TENANT_ADMIN',
  'NORMAL_USER',
]);

export type Permission =
  | 'WORKSPACE_USE'
  | 'TENANT_MANAGE_USERS'
  | 'TENANT_VIEW_SETTINGS'
  | 'ADMIN_SYSTEM_DIAGNOSTICS'
  | 'ADMIN_PROVIDERS_VIEW'
  | 'ADMIN_RESOURCE_COORDINATOR'
  | 'ADMIN_SYSTEM_TOOLS'
  | 'ADMIN_GLOBAL_CONFIG'
  | 'ADMIN_TENANTS_MANAGE'
  | 'ADMIN_SYSTEM_ADMIN_MANAGE'
  | 'ADMIN_AUDIT_LOGS'
  | 'ADMIN_ALL_USERS';

const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  ROOT_ADMIN: [
    'WORKSPACE_USE',
    'TENANT_MANAGE_USERS',
    'TENANT_VIEW_SETTINGS',
    'ADMIN_SYSTEM_DIAGNOSTICS',
    'ADMIN_PROVIDERS_VIEW',
    'ADMIN_RESOURCE_COORDINATOR',
    'ADMIN_SYSTEM_TOOLS',
    'ADMIN_GLOBAL_CONFIG',
    'ADMIN_TENANTS_MANAGE',
    'ADMIN_SYSTEM_ADMIN_MANAGE',
    'ADMIN_AUDIT_LOGS',
    'ADMIN_ALL_USERS',
  ],
  SYSTEM_ADMIN: [
    'WORKSPACE_USE',
    'ADMIN_SYSTEM_DIAGNOSTICS',
    'ADMIN_PROVIDERS_VIEW',
    'ADMIN_RESOURCE_COORDINATOR',
    'ADMIN_SYSTEM_TOOLS',
  ],
  TENANT_ADMIN: [
    'WORKSPACE_USE',
    'TENANT_MANAGE_USERS',
    'TENANT_VIEW_SETTINGS',
  ],
  NORMAL_USER: ['WORKSPACE_USE'],
};

export interface AuthContext {
  userId: number;
  email: string;
  role: UserRole;
  tenantId: number;
  permissions: readonly Permission[];
}

export interface AuthenticatedRequest extends Request {
  userId?: number;
  auth?: AuthContext;
}

export function normalizeRole(raw: unknown): UserRole {
  if (typeof raw === 'string' && VALID_ROLES.has(raw as UserRole)) {
    return raw as UserRole;
  }
  return 'NORMAL_USER';
}

export function getPermissionsForRole(role: UserRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role] ?? ROLE_PERMISSIONS.NORMAL_USER;
}

export function hasPermission(auth: AuthContext | undefined, perm: Permission): boolean {
  if (!auth) return false;
  return auth.permissions.includes(perm);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function resolveSessionAuth(db: DB, req: Request): AuthContext | null {
  const token = /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1];
  if (!token) return null;

  const session = db
    .prepare('SELECT userId FROM sessions WHERE tokenHash = ? AND expiresAt > ?')
    .get(hashSessionToken(token), Date.now()) as { userId: number } | undefined;
  if (!session) return null;

  const user = db
    .prepare('SELECT id, email, role, tenantId, status FROM users WHERE id = ?')
    .get(session.userId) as { id: number; email: string; role?: string; tenantId?: number | null; status?: string } | undefined;
  if (!user || user.status === 'SUSPENDED') return null;

  const role = normalizeRole(user.role);
  const tenantId = typeof user.tenantId === 'number' && user.tenantId > 0 ? user.tenantId : user.id;

  return {
    userId: user.id,
    email: user.email,
    role,
    tenantId,
    permissions: getPermissionsForRole(role),
  };
}

export function requireAuth(db: DB) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authCtx = resolveSessionAuth(db, req);
    if (!authCtx) {
      return res.status(401).json({ error: 'not signed in' });
    }
    req.userId = authCtx.userId;
    req.auth = authCtx;
    next();
  };
}

export function requirePermission(permission: Permission) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'authentication required' });
    }
    if (!hasPermission(req.auth, permission)) {
      return res.status(403).json({
        error: 'forbidden: insufficient permissions',
        requiredPermission: permission,
      });
    }
    next();
  };
}

export function requireAnyPermission(...permissions: Permission[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'authentication required' });
    }
    if (!permissions.some((p) => hasPermission(req.auth, p))) {
      return res.status(403).json({
        error: 'forbidden: insufficient permissions',
        requiredPermissions: permissions,
      });
    }
    next();
  };
}

export function recordRbacAudit(
  db: DB,
  entry: {
    actorUserId: number | null;
    actorRole: UserRole | 'BOOTSTRAP';
    action: string;
    targetType: string;
    targetId?: string | number | null;
    tenantId?: number | null;
    details?: Record<string, unknown>;
  }
): void {
  const hasTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rbac_audit_logs'").get();
  if (!hasTable) return;
  db.prepare(
    `INSERT INTO rbac_audit_logs (actorUserId, actorRole, action, targetType, targetId, tenantId, detailsJson)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.actorUserId,
    entry.actorRole,
    entry.action,
    entry.targetType,
    entry.targetId !== undefined && entry.targetId !== null ? String(entry.targetId) : null,
    entry.tenantId ?? null,
    JSON.stringify(entry.details || {})
  );
}

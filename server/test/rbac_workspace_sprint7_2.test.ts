import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';

function makeSession(db: any, userId: number): string {
  const token = crypto.randomBytes(16).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('INSERT INTO sessions(tokenHash, userId, expiresAt) VALUES(?,?,?)').run(
    tokenHash,
    userId,
    Date.now() + 86400_000
  );
  return `sid=${token}`;
}

test('Sprint 7.2: Role-Based Access Control, Tenant Isolation, Privilege Escalation Prevention & Audit Logging', async () => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const req = async (cookie: string | null, method: string, p: string, body?: unknown, extraHeaders?: Record<string, string>) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(extraHeaders || {}) };
    if (cookie) headers.cookie = cookie;
    const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  try {
    // 10. Public registration cannot create privileged accounts
    const badReg = await req(null, 'POST', '/api/auth/register', {
      email: 'hacker@auravo.studio',
      password: 'Password123!',
      role: 'ROOT_ADMIN',
    });
    assert.equal(badReg.status, 400);

    // First public registration creates NORMAL_USER only (never auto-elevated)
    const normalReg = await req(null, 'POST', '/api/auth/register', {
      email: 'normal@auravo.studio',
      password: 'Password123!',
    });
    assert.equal(normalReg.status, 201);
    assert.equal(normalReg.body.role, 'NORMAL_USER');

    const normalId = Number(normalReg.body.id);
    const rootId = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('root@auravo.studio', 's:h', 'ROOT_ADMIN')").run().lastInsertRowid
    );
    const sysId = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('sys@auravo.studio', 's:h', 'SYSTEM_ADMIN')").run().lastInsertRowid
    );

    const t1Id = Number(
      db.prepare("INSERT INTO tenants(name, ownerUserId) VALUES('Tenant Alpha', ?)").run(rootId).lastInsertRowid
    );
    const t2Id = Number(
      db.prepare("INSERT INTO tenants(name, ownerUserId) VALUES('Tenant Beta', ?)").run(rootId).lastInsertRowid
    );

    const ta1Id = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role, tenantId) VALUES('ta1@auravo.studio', 's:h', 'TENANT_ADMIN', ?)").run(t1Id).lastInsertRowid
    );
    const ta2Id = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role, tenantId) VALUES('ta2@auravo.studio', 's:h', 'TENANT_ADMIN', ?)").run(t2Id).lastInsertRowid
    );

    const cNormal = makeSession(db, normalId);
    const cRoot = makeSession(db, rootId);
    const cSys = makeSession(db, sysId);
    const cTa1 = makeSession(db, ta1Id);
    const cTa2 = makeSession(db, ta2Id);

    // Unauthenticated requests rejected (401)
    assert.equal((await req(null, 'GET', '/api/admin/overview')).status, 401);
    assert.equal((await req(null, 'GET', '/api/admin/capabilities')).status, 401);
    assert.equal((await req(null, 'GET', '/api/admin/users')).status, 401);

    // 1 & 2 & 3 & 11. Normal User cannot access Admin Console, diagnostics, or assign roles; client headers ignored
    assert.equal((await req(cNormal, 'GET', '/api/admin/overview', undefined, { 'x-user-role': 'ROOT_ADMIN' })).status, 403);
    assert.equal((await req(cNormal, 'GET', '/api/admin/capabilities')).status, 403);
    assert.equal((await req(cNormal, 'GET', '/api/admin/providers')).status, 403);
    assert.equal((await req(cNormal, 'GET', '/api/admin/resources')).status, 403);
    assert.equal((await req(cNormal, 'GET', '/api/admin/users')).status, 403);
    assert.equal((await req(cNormal, 'GET', '/api/admin/audit-logs')).status, 403);
    assert.equal((await req(cNormal, 'PATCH', `/api/admin/users/${normalId}/role`, { role: 'ROOT_ADMIN' })).status, 403);

    // Sanitized /api/capabilities for NORMAL_USER strips host hardware & model hashes
    const normCaps = await req(cNormal, 'GET', '/api/capabilities');
    assert.equal(normCaps.status, 200);
    assert.equal(normCaps.body.sanitizedForWorkspace, true);
    assert.equal(normCaps.body.host, undefined);
    assert.equal(normCaps.body.models, undefined);

    // 4 & 5 & 6. Tenant Admin can manage NORMAL_USERs inside own tenant only, cannot manage other tenants or global diagnostics
    const taCreate = await req(cTa1, 'POST', '/api/admin/users', {
      email: 'member1@alpha.studio',
      password: 'Password123!',
      role: 'NORMAL_USER',
    });
    assert.equal(taCreate.status, 201);
    assert.equal(taCreate.body.user.tenantId, t1Id);

    // Tenant Admin cannot create privileged roles or users in another tenant
    assert.equal(
      (await req(cTa1, 'POST', '/api/admin/users', { email: 'x@alpha.studio', password: 'Password123!', role: 'SYSTEM_ADMIN' })).status,
      403
    );
    assert.equal(
      (await req(cTa1, 'POST', '/api/admin/users', { email: 'x2@beta.studio', password: 'Password123!', tenantId: t2Id })).status,
      403
    );

    // Tenant Admin cannot see Tenant Beta users or global diagnostics
    const ta1List = await req(cTa1, 'GET', '/api/admin/users');
    assert.equal(ta1List.status, 200);
    assert.ok(ta1List.body.users.every((u: any) => (u.tenantId ?? u.id) === t1Id));
    assert.ok(!ta1List.body.users.some((u: any) => u.id === ta2Id));
    assert.equal((await req(cTa1, 'GET', '/api/admin/capabilities')).status, 403);
    assert.equal((await req(cTa1, 'GET', '/api/admin/tenants')).status, 403);

    // 7 & 8. System Admin can access diagnostics, providers, resources; cannot perform Root Admin-only operations
    assert.equal((await req(cSys, 'GET', '/api/admin/overview')).status, 200);
    const sysCaps = await req(cSys, 'GET', '/api/admin/capabilities');
    assert.equal(sysCaps.status, 200);
    assert.ok(sysCaps.body.host);
    assert.equal((await req(cSys, 'GET', '/api/admin/providers')).status, 200);
    assert.equal((await req(cSys, 'GET', '/api/admin/resources')).status, 200);

    // System Admin cannot manage tenants, all users, roles, or audit logs
    assert.equal((await req(cSys, 'GET', '/api/admin/tenants')).status, 403);
    assert.equal((await req(cSys, 'GET', '/api/admin/users')).status, 403);
    assert.equal((await req(cSys, 'PATCH', `/api/admin/users/${normalId}/role`, { role: 'SYSTEM_ADMIN' })).status, 403);
    assert.equal((await req(cSys, 'GET', '/api/admin/audit-logs')).status, 403);

    // 9 & 14. Root Admin can perform global operations and role changes are audited
    const roleRes = await req(cRoot, 'PATCH', `/api/admin/users/${normalId}/role`, { role: 'TENANT_ADMIN', tenantId: t1Id });
    assert.equal(roleRes.status, 200);
    assert.equal(roleRes.body.user.role, 'TENANT_ADMIN');

    const auditRes = await req(cRoot, 'GET', '/api/admin/audit-logs');
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.body.logs.some((l: any) => l.action === 'USER_ROLE_CHANGE' && l.targetId === String(normalId)));

    // 15 & 16. Existing Narration Studio workflow remains functional for normal/workspace users
    const narRes = await req(cNormal, 'POST', '/api/narration/projects', {
      title: 'Workspace Narration',
      topic: 'Motivation',
      language: 'en',
    });
    assert.equal(narRes.status, 201);
  } finally {
    srv.close();
    db.close();
  }
});

test('Sprint 7.2.1: User Management Search, Pagination, Detail, Tenant/Status Updates & Hardened Bootstrap', async () => {
  const db = openDb(':memory:');
  const srv = createApp(db).listen(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;

  const req = async (cookie: string | null, method: string, p: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  try {
    const rootId = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('root2@auravo.studio', 's:h', 'ROOT_ADMIN')").run().lastInsertRowid
    );
    const sysId = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role) VALUES('sys2@auravo.studio', 's:h', 'SYSTEM_ADMIN')").run().lastInsertRowid
    );
    const t1Id = Number(
      db.prepare("INSERT INTO tenants(name, ownerUserId) VALUES('Org One', ?)").run(rootId).lastInsertRowid
    );
    const t2Id = Number(
      db.prepare("INSERT INTO tenants(name, ownerUserId) VALUES('Org Two', ?)").run(rootId).lastInsertRowid
    );
    const ta1Id = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role, tenantId) VALUES('ta-org1@auravo.studio', 's:h', 'TENANT_ADMIN', ?)").run(t1Id).lastInsertRowid
    );
    const u1Id = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role, tenantId) VALUES('alice@org1.studio', 's:h', 'NORMAL_USER', ?)").run(t1Id).lastInsertRowid
    );
    const u2Id = Number(
      db.prepare("INSERT INTO users(email, passwordHash, role, tenantId) VALUES('bob@org2.studio', 's:h', 'NORMAL_USER', ?)").run(t2Id).lastInsertRowid
    );

    const cRoot = makeSession(db, rootId);
    const cSys = makeSession(db, sysId);
    const cTa1 = makeSession(db, ta1Id);
    const cU1 = makeSession(db, u1Id);

    // 1. Search, pagination, total count, and zero passwordHash leakage
    const page1 = await req(cRoot, 'GET', '/api/admin/users?limit=2&offset=0');
    assert.equal(page1.status, 200);
    assert.equal(page1.body.total, 5);
    assert.equal(page1.body.limit, 2);
    assert.equal(page1.body.offset, 0);
    assert.equal(page1.body.users.length, 2);
    assert.ok(page1.body.users.every((u: any) => u.passwordHash === undefined));

    const searchRes = await req(cRoot, 'GET', '/api/admin/users?q=alice@org1');
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.total, 1);
    assert.equal(searchRes.body.users[0].id, u1Id);

    // 2. Detail view & cross-tenant TENANT_ADMIN denial
    const detailRoot = await req(cRoot, 'GET', `/api/admin/users/${u1Id}`);
    assert.equal(detailRoot.status, 200);
    assert.equal(detailRoot.body.user.email, 'alice@org1.studio');
    assert.equal(detailRoot.body.user.passwordHash, undefined);
    assert.ok(detailRoot.body.user.counts);

    const detailTaOwn = await req(cTa1, 'GET', `/api/admin/users/${u1Id}`);
    assert.equal(detailTaOwn.status, 200);
    const detailTaCross = await req(cTa1, 'GET', `/api/admin/users/${u2Id}`);
    assert.equal(detailTaCross.status, 403);

    // 3. Tenant assignment (ROOT_ADMIN only)
    assert.equal((await req(cTa1, 'PATCH', `/api/admin/users/${u1Id}/tenant`, { tenantId: t2Id })).status, 403);
    assert.equal((await req(cSys, 'PATCH', `/api/admin/users/${u1Id}/tenant`, { tenantId: t2Id })).status, 403);
    const moveRes = await req(cRoot, 'PATCH', `/api/admin/users/${u1Id}/tenant`, { tenantId: t2Id });
    assert.equal(moveRes.status, 200);
    assert.equal(moveRes.body.user.tenantId, t2Id);
    // Move back to t1Id for status test
    assert.equal((await req(cRoot, 'PATCH', `/api/admin/users/${u1Id}/tenant`, { tenantId: t1Id })).status, 200);

    // 4. Status suspension invalidates sessions and rejects /api/auth/me with 401
    assert.equal((await req(cU1, 'GET', '/api/auth/me')).status, 200);
    const suspRes = await req(cTa1, 'PATCH', `/api/admin/users/${u1Id}/status`, { status: 'SUSPENDED' });
    assert.equal(suspRes.status, 200);
    assert.equal(suspRes.body.user.status, 'SUSPENDED');
    assert.equal((await req(cU1, 'GET', '/api/auth/me')).status, 401);

    const actRes = await req(cRoot, 'PATCH', `/api/admin/users/${u1Id}/status`, { status: 'ACTIVE' });
    assert.equal(actRes.status, 200);
    assert.equal(actRes.body.user.status, 'ACTIVE');
  } finally {
    srv.close();
    db.close();
  }

  // 5. Hardened bootstrap_root_admin.ts fail-closed & promotion checks on a temp SQLite DB
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravo-bootstrap-test-'));
  const tmpDbPath = path.join(tmpDir, 'studio.db');
  try {
    const tmpDb = openDb(tmpDbPath);
    tmpDb.prepare("INSERT INTO users(email, passwordHash, role) VALUES('existing@auravo.studio', 's:h', 'NORMAL_USER')").run();
    tmpDb.close();

    const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
    const scriptPath = path.resolve(process.cwd(), 'scripts/bootstrap_root_admin.ts');

    // Missing --confirm-root-admin must fail
    assert.throws(() => {
      execFileSync(tsxBin, [scriptPath, '--email', 'existing@auravo.studio'], {
        env: { ...process.env, AURAVO_DB_PATH: tmpDbPath, AURAVO_BOOTSTRAP_SECRET: 'super-secret-bootstrap-key-16' },
        stdio: 'pipe',
      });
    });

    // Missing or short AURAVO_BOOTSTRAP_SECRET must fail
    assert.throws(() => {
      execFileSync(tsxBin, [scriptPath, '--email', 'existing@auravo.studio', '--confirm-root-admin'], {
        env: { ...process.env, AURAVO_DB_PATH: tmpDbPath, AURAVO_BOOTSTRAP_SECRET: 'short' },
        stdio: 'pipe',
      });
    });

    // Valid promotion succeeds and writes rbac_audit_logs
    execFileSync(tsxBin, [scriptPath, '--email', 'existing@auravo.studio', '--confirm-root-admin'], {
      env: { ...process.env, AURAVO_DB_PATH: tmpDbPath, AURAVO_BOOTSTRAP_SECRET: 'super-secret-bootstrap-key-16' },
      stdio: 'pipe',
    });

    const checkDb = openDb(tmpDbPath);
    const promoted = checkDb.prepare("SELECT id, role FROM users WHERE email = 'existing@auravo.studio'").get() as { id: number; role: string };
    assert.equal(promoted.role, 'ROOT_ADMIN');
    const audit = checkDb
      .prepare("SELECT action, targetId FROM rbac_audit_logs WHERE action = 'BOOTSTRAP_PROMOTE_ROOT_ADMIN' AND targetId = ?")
      .get(String(promoted.id)) as { action: string; targetId: string } | undefined;
    assert.ok(audit);
    checkDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

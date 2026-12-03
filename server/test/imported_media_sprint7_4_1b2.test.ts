import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb } from '../db.js';
import { createApp } from '../app.js';

const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

test('Sprint 7.4.1B.2 — Imported media routing, tenant isolation, traversal & symlink security', async (t) => {
  const db = openDb(':memory:');
  const app = createApp(db);

  // Create two isolated test users directly in :memory: DB
  const u1Id = 9901;
  const u2Id = 9902;
  db.prepare(
    `INSERT INTO users (id, email, passwordHash, role, status) VALUES (?, ?, ?, 'NORMAL_USER', 'ACTIVE')`
  ).run(u1Id, 'u1-media-test@auravo.local', 'scrypt:salt:hash');
  db.prepare(
    `INSERT INTO users (id, email, passwordHash, role, status) VALUES (?, ?, ?, 'NORMAL_USER', 'ACTIVE')`
  ).run(u2Id, 'u2-media-test@auravo.local', 'scrypt:salt:hash');

  const tok1 = crypto.randomBytes(16).toString('hex');
  const tok2 = crypto.randomBytes(16).toString('hex');
  const exp = Date.now() + 60 * 60 * 1000;
  db.prepare('INSERT INTO sessions (userId, tokenHash, expiresAt) VALUES (?, ?, ?)').run(u1Id, hash(tok1), exp);
  db.prepare('INSERT INTO sessions (userId, tokenHash, expiresAt) VALUES (?, ?, ?)').run(u2Id, hash(tok2), exp);

  const c1 = `sid=${tok1}`;
  const c2 = `sid=${tok2}`;

  const projectUuid = '91a05215-2cc6-4803-ac8b-66555946884b';
  const u1Dir = path.resolve('./data/storage/imports', String(u1Id), projectUuid);
  const u1Root = path.resolve('./data/storage/imports', String(u1Id));
  const u2Root = path.resolve('./data/storage/imports', String(u2Id));
  const imagesDir = path.resolve('./data/storage/images');
  const testAssetPath = path.join(u1Dir, '1_char_aria_test.png');
  const symlinkPath = path.join(u1Dir, 'escape_link.png');
  const existingImgPath = path.join(imagesDir, 'test_existing_741b2.png');

  fs.mkdirSync(u1Dir, { recursive: true });
  fs.mkdirSync(imagesDir, { recursive: true });

  // Minimal valid 1x1 PNG header bytes
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  fs.writeFileSync(testAssetPath, pngBytes);
  fs.writeFileSync(existingImgPath, pngBytes);
  try {
    fs.symlinkSync(path.resolve('./package.json'), symlinkPath);
  } catch {
    // Ignore if symlink creation is disallowed on platform
  }

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${addr.port}`;

  t.after(() => {
    server.closeAllConnections?.();
    server.close();
    db.close();
    fs.rmSync(u1Root, { recursive: true, force: true });
    fs.rmSync(u2Root, { recursive: true, force: true });
    fs.rmSync(existingImgPath, { force: true });
  });

  const targetUrl = `${base}/api/media/imports/${u1Id}/${projectUuid}/1_char_aria_test.png`;

  // 1. Unauthorized access -> 401
  const unauthRes = await fetch(targetUrl);
  assert.equal(unauthRes.status, 401);

  // 2. Authorized owner access -> 200 + exact bytes
  const ownerRes = await fetch(targetUrl, { headers: { cookie: c1 } });
  assert.equal(ownerRes.status, 200);
  const bodyBuf = Buffer.from(await ownerRes.arrayBuffer());
  assert.deepEqual(bodyBuf, pngBytes);

  // 3. Cross-tenant access -> 403 (both existing and non-existing file under other user)
  const crossRes = await fetch(targetUrl, { headers: { cookie: c2 } });
  assert.equal(crossRes.status, 403);
  const crossMissingRes = await fetch(`${base}/api/media/imports/${u1Id}/${projectUuid}/nonexistent.png`, {
    headers: { cookie: c2 },
  });
  assert.equal(crossMissingRes.status, 403);

  // 4. Missing file for authorized owner -> 404
  const missingRes = await fetch(`${base}/api/media/imports/${u1Id}/${projectUuid}/does_not_exist.png`, {
    headers: { cookie: c1 },
  });
  assert.equal(missingRes.status, 404);

  // 5. Path traversal & malformed segment attempts -> 400 or 404 (never 200)
  const trav1 = await fetch(`${base}/api/media/imports/${u1Id}/${projectUuid}/..%2F..%2Fpackage.json`, {
    headers: { cookie: c1 },
  });
  assert.ok(trav1.status === 400 || trav1.status === 404);
  const trav2 = await fetch(`${base}/api/media/imports/${u1Id}/bad..proj/1_char_aria_test.png`, {
    headers: { cookie: c1 },
  });
  assert.equal(trav2.status, 400);
  const trav3 = await fetch(`${base}/api/media/imports/notanumber/${projectUuid}/1_char_aria_test.png`, {
    headers: { cookie: c1 },
  });
  assert.equal(trav3.status, 400);

  // 6. Symlink escape rejected -> 403
  if (fs.existsSync(symlinkPath)) {
    const symRes = await fetch(`${base}/api/media/imports/${u1Id}/${projectUuid}/escape_link.png`, {
      headers: { cookie: c1 },
    });
    assert.equal(symRes.status, 403);
  }

  // 7. Existing 2-segment media route preserved
  const existingUnauth = await fetch(`${base}/api/media/images/test_existing_741b2.png`);
  assert.equal(existingUnauth.status, 401);
  const existingAuth = await fetch(`${base}/api/media/images/test_existing_741b2.png`, {
    headers: { cookie: c1 },
  });
  assert.equal(existingAuth.status, 200);
});

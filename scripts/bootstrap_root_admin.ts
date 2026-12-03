import crypto from 'node:crypto';
import path from 'node:path';
import { openDb } from '../server/db.js';
import { recordRbacAudit } from '../server/authz.js';

function hashPassword(pw: string): string {
  const s = crypto.randomBytes(16).toString('hex');
  return s + ':' + crypto.scryptSync(pw, s, 64).toString('hex');
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

/**
 * Fail-closed Root Admin bootstrap CLI.
 * Never hardcodes credentials and never auto-promotes the first user.
 *
 * Required:
 *   - Flag: --confirm-root-admin
 *   - Env:  AURAVO_BOOTSTRAP_SECRET (min 16 chars)
 *   - Email: --email <addr> or AURAVO_BOOTSTRAP_ADMIN_EMAIL
 *   - Password (only when creating a brand-new user): AURAVO_BOOTSTRAP_ADMIN_PASSWORD (min 12 chars)
 */
function main() {
  const hasConfirm = process.argv.includes('--confirm-root-admin');
  const secret = process.env.AURAVO_BOOTSTRAP_SECRET || '';
  const email = (getArg('--email') || process.env.AURAVO_BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.AURAVO_BOOTSTRAP_ADMIN_PASSWORD || '';
  const dbPath = path.resolve(process.env.AURAVO_DB_PATH || './data/studio.db');

  if (!hasConfirm) {
    console.error('Refused: explicit --confirm-root-admin flag is required.');
    process.exit(1);
  }
  if (secret.length < 16) {
    console.error('Refused: AURAVO_BOOTSTRAP_SECRET env var must be set (minimum 16 characters).');
    process.exit(1);
  }
  if (!email || !email.includes('@')) {
    console.error('Refused: valid email must be supplied via --email or AURAVO_BOOTSTRAP_ADMIN_EMAIL.');
    process.exit(1);
  }

  const db = openDb(dbPath);
  try {
    const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email) as
      | { id: number; role: string }
      | undefined;

    if (existing) {
      db.prepare("UPDATE users SET role = 'ROOT_ADMIN', status = 'ACTIVE' WHERE id = ?").run(existing.id);
      recordRbacAudit(db, {
        actorUserId: existing.id,
        actorRole: 'BOOTSTRAP',
        action: 'BOOTSTRAP_PROMOTE_ROOT_ADMIN',
        targetType: 'user',
        targetId: existing.id,
        details: { email, previousRole: existing.role, newRole: 'ROOT_ADMIN' },
      });
      console.log(`Promoted existing user #${existing.id} (${email}) to ROOT_ADMIN.`);
      return;
    }

    if (password.length < 12) {
      console.error('Refused: AURAVO_BOOTSTRAP_ADMIN_PASSWORD (12+ chars) is required to create a new Root Admin.');
      process.exit(1);
    }

    const res = db
      .prepare("INSERT INTO users(email, passwordHash, role, status) VALUES(?, ?, 'ROOT_ADMIN', 'ACTIVE')")
      .run(email, hashPassword(password));
    const userId = Number(res.lastInsertRowid);
    recordRbacAudit(db, {
      actorUserId: userId,
      actorRole: 'BOOTSTRAP',
      action: 'BOOTSTRAP_CREATE_ROOT_ADMIN',
      targetType: 'user',
      targetId: userId,
      details: { email, role: 'ROOT_ADMIN' },
    });
    console.log(`Created ROOT_ADMIN user #${userId} (${email}).`);
  } finally {
    db.close();
  }
}

main();

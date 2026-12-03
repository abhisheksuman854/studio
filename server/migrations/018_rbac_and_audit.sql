-- Sprint 7.2: Role-Based Workspace & Admin Console Separation
-- Existing users default strictly to 'NORMAL_USER' (never auto-elevated).

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'NORMAL_USER';
ALTER TABLE users ADD COLUMN tenantId INTEGER;

CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ownerUserId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenantId);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE TABLE IF NOT EXISTS rbac_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actorUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actorRole TEXT NOT NULL,
  action TEXT NOT NULL,
  targetType TEXT NOT NULL,
  targetId TEXT,
  tenantId INTEGER,
  detailsJson TEXT NOT NULL DEFAULT '{}',
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rbac_audit_created ON rbac_audit_logs(createdAt DESC);
CREATE INDEX IF NOT EXISTS idx_rbac_audit_tenant ON rbac_audit_logs(tenantId, createdAt DESC);

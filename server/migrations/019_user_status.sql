-- Sprint 7.2.1: Account status support for User Management
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

-- Core tables every generated app has. Module tables go in later files (0002_customers.sql, ...).
-- Sync-ready columns on every business table: TEXT uuid id, created_at, updated_at, deleted_at, version.
-- Timestamps are ISO-8601 UTC strings. Money is INTEGER minor units (centavos/cents).

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX users_username ON users(username) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  detail TEXT
);
--> statement-breakpoint
CREATE INDEX audit_log_at ON audit_log(at);
--> statement-breakpoint
CREATE INDEX audit_log_entity ON audit_log(entity, entity_id);

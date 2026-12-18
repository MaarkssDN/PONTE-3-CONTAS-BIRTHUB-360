ALTER TABLE cards ADD COLUMN evidences TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cards_status_due ON cards(status, due);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cards_priority_changed ON cards(priority, changed DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS timeline_type_created ON timeline(type, created);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS key_grace(
  role TEXT PRIMARY KEY,
  digest TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS access_audit(
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS access_audit_created ON access_audit(created DESC);

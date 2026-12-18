ALTER TABLE cards ADD COLUMN due TEXT;
--> statement-breakpoint
CREATE INDEX timeline_latest ON timeline(created DESC, version DESC, id DESC);

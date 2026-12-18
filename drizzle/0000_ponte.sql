CREATE TABLE account_keys(role TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE cards(id TEXT PRIMARY KEY, origin TEXT NOT NULL, destination TEXT NOT NULL, reference TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, priority TEXT NOT NULL, action TEXT NOT NULL, evidence TEXT NOT NULL, assignee TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'enviado', version INTEGER NOT NULL DEFAULT 1, changed TEXT NOT NULL, event_key TEXT NOT NULL UNIQUE, UNIQUE(origin,reference));
--> statement-breakpoint
CREATE TABLE timeline(id TEXT PRIMARY KEY, card TEXT NOT NULL REFERENCES cards(id), actor TEXT NOT NULL, type TEXT NOT NULL, detail TEXT NOT NULL, created TEXT NOT NULL, version INTEGER NOT NULL, UNIQUE(card,version));
--> statement-breakpoint
CREATE INDEX cards_inbox ON cards(destination,changed);
--> statement-breakpoint
CREATE INDEX cards_outbox ON cards(origin,changed);
--> statement-breakpoint
CREATE INDEX timeline_card ON timeline(card,version);

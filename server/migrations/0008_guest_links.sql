-- Guest links: a read-only snapshot of one quest, viewable by anyone with the link until revoked or expired.
-- The token is the link itself; the snapshot is the export page as the sharer chose it, without the Bounty.
CREATE TABLE guest_link (
  token TEXT NOT NULL PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guild (id) ON DELETE CASCADE,
  quest_id TEXT NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX guest_link_quest_idx ON guest_link (guild_id, quest_id);

UPDATE meta SET value = '8' WHERE key = 'schema';

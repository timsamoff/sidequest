-- Guilds, memberships, invites, and entitlements. Times are milliseconds since the epoch.
-- Roles are guildmaster and member; a Guest (a quest shared by link) is not a member and has no row here.
CREATE TABLE guild (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT,
  personal_for TEXT UNIQUE REFERENCES "user" ("id") ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES "user" ("id"),
  created_at INTEGER NOT NULL
);

CREATE TABLE guild_member (
  guild_id TEXT NOT NULL REFERENCES guild (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('guildmaster', 'member')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX guild_member_user_idx ON guild_member (user_id);

-- The token itself is never stored, only its SHA-256 hash.
CREATE TABLE guild_invite (
  id TEXT NOT NULL PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guild (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES "user" ("id"),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  single_use INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER,
  used_by TEXT REFERENCES "user" ("id"),
  revoked_at INTEGER
);
CREATE INDEX guild_invite_guild_idx ON guild_invite (guild_id);

-- Independent of any payment provider, so web, App Store, and Google Play can all write here.
CREATE TABLE entitlement (
  id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  plan TEXT NOT NULL CHECK (plan IN ('free', 'paid')),
  status TEXT NOT NULL CHECK (status IN ('active', 'grace', 'lapsed', 'canceled')),
  source TEXT NOT NULL,
  source_ref TEXT,
  period_end INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX entitlement_user_idx ON entitlement (user_id);

UPDATE meta SET value = '3' WHERE key = 'schema';

-- Earlier usernames, display names, and emails; the admin page shows the latest earlier username and
-- name. changed_by is the account that made the change: the user themselves or an admin.
CREATE TABLE user_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('username', 'name', 'email')),
  old_value TEXT,
  new_value TEXT,
  changed_by TEXT,
  changed_at INTEGER NOT NULL
);
CREATE INDEX user_history_user_idx ON user_history (user_id, changed_at);

UPDATE meta SET value = '7' WHERE key = 'schema';

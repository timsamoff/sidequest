-- Purchases from a payment provider, keyed by the provider's order ID. A purchase waits here with no
-- user until an account with the same verified email claims it; entitlement rows need a user.
CREATE TABLE purchase (
  order_id TEXT NOT NULL PRIMARY KEY,
  source TEXT NOT NULL,
  email TEXT,
  product_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('paid', 'refunded')),
  amount INTEGER,
  currency TEXT,
  user_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX purchase_email_idx ON purchase (email);
CREATE INDEX purchase_user_idx ON purchase (user_id);
CREATE UNIQUE INDEX entitlement_source_ref_idx ON entitlement (source, source_ref);

UPDATE meta SET value = '4' WHERE key = 'schema';

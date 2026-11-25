-- Username plugin columns and Better Auth's database rate limiter. SQLite cannot add a UNIQUE column,
-- so a unique index enforces usernames instead; NULL usernames are allowed for link and Google accounts.
ALTER TABLE "user" ADD COLUMN "username" text;
ALTER TABLE "user" ADD COLUMN "displayUsername" text;
CREATE UNIQUE INDEX user_username_idx ON "user" ("username");

CREATE TABLE "rateLimit" ("id" text NOT NULL PRIMARY KEY, "key" text NOT NULL UNIQUE, "count" integer NOT NULL, "lastRequest" integer NOT NULL);

UPDATE meta SET value = '6' WHERE key = 'schema';

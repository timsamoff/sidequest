-- Better Auth admin plugin columns. An admin has role 'admin'; everyone else has NULL or 'user'.
ALTER TABLE "user" ADD COLUMN "role" text;
ALTER TABLE "user" ADD COLUMN "banned" integer DEFAULT 0;
ALTER TABLE "user" ADD COLUMN "banReason" text;
ALTER TABLE "user" ADD COLUMN "banExpires" date;
ALTER TABLE "session" ADD COLUMN "impersonatedBy" text;

UPDATE meta SET value = '5' WHERE key = 'schema';

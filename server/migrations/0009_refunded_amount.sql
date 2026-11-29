-- How much of a purchase has been refunded, tax included. A partly refunded purchase stays paid.
ALTER TABLE purchase ADD COLUMN refunded_amount INTEGER NOT NULL DEFAULT 0;

UPDATE meta SET value = '9' WHERE key = 'schema';

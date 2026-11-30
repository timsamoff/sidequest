-- Revoked guest links keep no copy of the quest they showed.
UPDATE guest_link SET html = '', title = '' WHERE revoked_at IS NOT NULL;

UPDATE meta SET value = '10' WHERE key = 'schema';

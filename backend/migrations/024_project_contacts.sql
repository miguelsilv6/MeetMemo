-- Contacts of a project (inquiry): a name and the phone numbers it has, so the
-- call data can show who is behind a call's "De" and "Para".
-- [{"name": "...", "numbers": ["912052349", ...]}, ...]
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS contacts JSONB NOT NULL DEFAULT '[]'::jsonb;

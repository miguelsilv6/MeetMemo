-- Targets of a project (inquiry): a name and the target numbers it has, so the
-- call data can show whose number a call's "Número do alvo" is.
-- [{"name": "...", "numbers": ["912052349", ...]}, ...]
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS targets JSONB NOT NULL DEFAULT '[]'::jsonb;

-- The place the user gave each control of a project (0 first). NULL: never
-- moved, so it comes after those that were, in creation order.
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE project_controls ADD COLUMN IF NOT EXISTS position INTEGER;

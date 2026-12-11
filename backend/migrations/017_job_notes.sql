-- The user's own notes ("Observações") on an audio: free text, empty by default.
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';

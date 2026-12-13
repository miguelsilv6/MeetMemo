-- When and by whom an audio's transcription was marked as concluded (null:
-- not concluded). The mark can be undone, which clears both.
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS concluded_at TIMESTAMPTZ;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS concluded_by TEXT;

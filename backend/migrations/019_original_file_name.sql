-- The audio's file name before its first rename (null: never renamed). The
-- name shown can be anything; the call record's GUID is checked against this
-- one, the name of the file as it was uploaded.
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS original_file_name VARCHAR(255);

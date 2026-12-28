-- A project's inquiry details for the Word export: NAI and the operator
-- (its NUIPC is the project's reference).
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS nai VARCHAR(100);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS operator VARCHAR(100);

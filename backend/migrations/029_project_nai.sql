-- The internal number of the inquiry (NAI), for the Word export; its NUIPC is
-- ``reference``. Each target's operator and IMEI are in ``targets``:
-- [{"name": "...", "numbers": [...], "operator": "...", "imei": "..."}, ...]
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE projects ADD COLUMN IF NOT EXISTS nai VARCHAR(100);

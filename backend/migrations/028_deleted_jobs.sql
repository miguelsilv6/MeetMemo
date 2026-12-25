-- Audios deleted, however that happened (by the user, with their project or
-- account, on expiry): kept until every file of theirs is gone from the disk,
-- so a crash or a failed delete never leaves one behind for good.
CREATE TABLE IF NOT EXISTS deleted_jobs (
    uuid UUID PRIMARY KEY,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION remember_deleted_job()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO deleted_jobs (uuid) VALUES (OLD.uuid) ON CONFLICT DO NOTHING;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS remember_deleted_job ON jobs;
CREATE TRIGGER remember_deleted_job
    AFTER DELETE ON jobs
    FOR EACH ROW EXECUTE FUNCTION remember_deleted_job();

-- The background exports were removed: exports are made when asked for.
DROP TABLE IF EXISTS export_jobs;

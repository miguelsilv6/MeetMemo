-- History of the changes to an audio's transcript: who changed what and when.
-- One row per save (an edit, a speaker rename) or per discarded transcript (a
-- re-transcription or reprocessing), with the segments before and after each
-- change. Rows are only ever added: an update is refused, and they go only
-- with the audio.
--
-- Idempotent on purpose: the application also executes this file at startup.

CREATE TABLE IF NOT EXISTS transcript_edits (
    id BIGSERIAL PRIMARY KEY,
    job_uuid UUID NOT NULL REFERENCES jobs (uuid) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('edit', 'speakers', 'retranscription')),
    edited_by TEXT,
    edited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    change_count INTEGER NOT NULL DEFAULT 0 CHECK (change_count >= 0),
    changes JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_transcript_edits_job ON transcript_edits (job_uuid, id);

CREATE OR REPLACE FUNCTION transcript_edits_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'transcript_edits rows cannot be changed';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS transcript_edits_no_update ON transcript_edits;
CREATE TRIGGER transcript_edits_no_update BEFORE UPDATE ON transcript_edits
    FOR EACH ROW EXECUTE FUNCTION transcript_edits_append_only();

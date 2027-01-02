-- The few small fields of transcription_data that lists and pages show, kept in
-- columns of their own: reading them from the JSON made PostgreSQL decompress
-- all of it (megabytes per hour of audio) for every audio on every page.
-- PostgreSQL keeps them in step with transcription_data by itself.
--
-- Idempotent on purpose: the application also executes this file at startup.

ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS detected_language TEXT
        GENERATED ALWAYS AS (transcription_data->>'language') STORED,
    ADD COLUMN IF NOT EXISTS language_probability FLOAT
        GENERATED ALWAYS AS ((transcription_data->>'language_probability')::float) STORED,
    ADD COLUMN IF NOT EXISTS language_detection JSONB
        GENERATED ALWAYS AS (transcription_data->'language_detection') STORED,
    ADD COLUMN IF NOT EXISTS channel_mode TEXT
        GENERATED ALWAYS AS (transcription_data->>'channel_mode') STORED;

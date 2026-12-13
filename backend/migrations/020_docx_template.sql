-- The Word template the administrator imported for the transcript export
-- (see utils/docx_template.py). One row at most; without it the export uses
-- the built-in layout.
--
-- Idempotent on purpose: the application also executes this file at startup.

CREATE TABLE IF NOT EXISTS docx_template (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    file_name TEXT NOT NULL,
    content BYTEA NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

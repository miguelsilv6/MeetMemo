-- The TAC database (IMEI → handset) the administrator downloaded from Osmocom,
-- replacing the copy that ships with the application (data/tacdb.csv). One
-- row at most; ``content`` is the CSV trimmed as that copy is, ``sha256`` the
-- hash of the file as downloaded.
--
-- Idempotent on purpose: the application also executes this file at startup.

CREATE TABLE IF NOT EXISTS tac_database (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    content TEXT NOT NULL,
    entries INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    source_url TEXT NOT NULL,
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

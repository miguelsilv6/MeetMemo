-- Errors for the administrator: the server's error logs and the errors the
-- browser reports (a page that crashed). Only the most recent are kept.
--
-- Idempotent on purpose: the application also executes this file at startup.

CREATE TABLE IF NOT EXISTS error_log (
    id BIGSERIAL PRIMARY KEY,
    logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source VARCHAR(10) NOT NULL,            -- 'server' or 'browser'
    logger VARCHAR(200),
    message TEXT NOT NULL,
    details TEXT,                           -- traceback or stack
    username VARCHAR(100),
    url TEXT
);

CREATE INDEX IF NOT EXISTS idx_error_log_logged_at ON error_log (logged_at DESC);

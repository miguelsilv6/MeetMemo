-- Users a project's owner (or the administrator) gave access to it: they see
-- and work on it, and its audios, as its owner does (but cannot delete it or
-- change who has access).
--
-- Idempotent on purpose: the application also executes this file at startup.

CREATE TABLE IF NOT EXISTS project_members (
    project_uuid UUID NOT NULL REFERENCES projects (uuid) ON DELETE CASCADE,
    user_uuid UUID NOT NULL REFERENCES users (uuid) ON DELETE CASCADE,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_uuid, user_uuid)
);

CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members (user_uuid);
-- The audit trail is read per user. Made by the next startup when the admin
-- schema (003) comes after this file.
DO $$
BEGIN
    IF to_regclass('settings_audit') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_settings_audit_actor
            ON settings_audit (actor, changed_at DESC);
    END IF;
END $$;

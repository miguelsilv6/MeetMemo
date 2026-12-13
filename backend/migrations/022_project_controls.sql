-- Controls: sub-groups of a project (inquiry) that its audios are sorted into.
-- Deleting a control leaves its audios in the project, without a control.
--
-- Idempotent on purpose: the application also executes this file at startup.

CREATE TABLE IF NOT EXISTS project_controls (
    uuid UUID PRIMARY KEY,
    project_uuid UUID NOT NULL REFERENCES projects(uuid) ON DELETE CASCADE,
    name VARCHAR(200) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_uuid, name)
);

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS control_uuid UUID
    REFERENCES project_controls(uuid) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_jobs_control_uuid ON jobs (control_uuid);

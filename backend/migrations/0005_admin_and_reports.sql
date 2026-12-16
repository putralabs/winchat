CREATE TABLE IF NOT EXISTS abuse_reports (
    id UUID PRIMARY KEY,
    reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
    handled_by UUID REFERENCES users(id) ON DELETE SET NULL,
    resolution_note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS abuse_reports_status_idx ON abuse_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS abuse_reports_reporter_idx ON abuse_reports (reporter_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS abuse_reports_open_message_idx
    ON abuse_reports (reporter_id, message_id)
    WHERE message_id IS NOT NULL AND status IN ('open', 'reviewing');
CREATE UNIQUE INDEX IF NOT EXISTS abuse_reports_open_user_idx
    ON abuse_reports (reporter_id, target_user_id)
    WHERE message_id IS NULL AND target_user_id IS NOT NULL AND status IN ('open', 'reviewing');

CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_settings (key, value)
VALUES
    ('registration_enabled', 'true'::jsonb),
    ('support_email', '""'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE conversation_members
    ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS conversation_members_hidden_idx
    ON conversation_members (user_id, hidden_at)
    WHERE hidden_at IS NOT NULL;

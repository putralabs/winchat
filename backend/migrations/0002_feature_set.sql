ALTER TABLE users
    ADD COLUMN IF NOT EXISTS presence_state TEXT NOT NULL DEFAULT 'online';

ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_presence_state_check;

ALTER TABLE users
    ADD CONSTRAINT users_presence_state_check
    CHECK (presence_state IN ('online', 'away', 'dnd'));

ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS client_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS messages_sender_client_idx
    ON messages (sender_id, client_id)
    WHERE client_id IS NOT NULL;

ALTER TABLE conversations
    ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS group_invites_conversation_idx
    ON group_invites (conversation_id, created_at DESC);

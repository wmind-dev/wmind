ALTER TABLE refresh_tokens ADD COLUMN session_id TEXT NOT NULL DEFAULT '';
ALTER TABLE refresh_tokens ADD COLUMN session_started_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
ALTER TABLE refresh_tokens ADD COLUMN last_active_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';

-- Legacy rotations were not linked. Never group by UA or expose token hashes.
UPDATE refresh_tokens
SET session_id = lower(hex(randomblob(16))),
    session_started_at = created_at,
    last_active_at = created_at,
    expires_at = CASE WHEN revoked_at IS NOT NULL AND revoked_at < expires_at
                      THEN revoked_at ELSE expires_at END;
CREATE INDEX idx_refresh_family ON refresh_tokens (user_id, session_id);
CREATE UNIQUE INDEX uq_refresh_live_session ON refresh_tokens (user_id, session_id)
    WHERE revoked_at IS NULL AND session_id <> '';

DROP INDEX uq_refresh_live_session;
DROP INDEX idx_refresh_family;
ALTER TABLE refresh_tokens DROP COLUMN last_active_at;
ALTER TABLE refresh_tokens DROP COLUMN session_started_at;
ALTER TABLE refresh_tokens DROP COLUMN session_id;

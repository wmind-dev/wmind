CREATE TABLE ai_sessions (
  uid TEXT PRIMARY KEY,
  owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('create','edit')),
  title TEXT NOT NULL,
  map_uid TEXT NOT NULL DEFAULT '',
  sheet_id TEXT NOT NULL DEFAULT '',
  version BIGINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL
);
CREATE INDEX idx_ai_sessions_owner ON ai_sessions(owner_id, updated_at DESC, uid);
CREATE INDEX idx_ai_sessions_recent ON ai_sessions(updated_at DESC, uid);

CREATE TABLE ai_turns (
  session_uid TEXT NOT NULL REFERENCES ai_sessions(uid) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  sequence BIGINT NOT NULL,
  request_digest TEXT NOT NULL,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','failed','cancelled','ready','pending_confirmation','applied')),
  payload TEXT NOT NULL DEFAULT 'null',
  map_version BIGINT NOT NULL DEFAULT 0,
  model TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  PRIMARY KEY(session_uid, request_id),
  UNIQUE(session_uid, sequence)
);

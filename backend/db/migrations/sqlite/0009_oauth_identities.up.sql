CREATE TABLE oauth_attempts (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  config_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  session_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX idx_oauth_attempts_expiry ON oauth_attempts(expires_at);
CREATE TABLE oauth_identities (
  provider TEXT NOT NULL,
  client_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(provider, client_id, subject),
  UNIQUE(provider, client_id, user_id)
);

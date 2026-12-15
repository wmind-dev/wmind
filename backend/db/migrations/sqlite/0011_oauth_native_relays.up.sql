CREATE TABLE oauth_native_relays (
  hash TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  pair_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  platform TEXT NOT NULL,
  config_id TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  browser_hash TEXT NOT NULL DEFAULT '',
  state_hash TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  factor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_oauth_native_relays_expiry ON oauth_native_relays(expires_at);

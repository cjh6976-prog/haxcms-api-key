CREATE TABLE IF NOT EXISTS hax_provider_metadata (
  name text PRIMARY KEY, value text NOT NULL
);
CREATE TABLE IF NOT EXISTS hax_provider_accounts (
  id text PRIMARY KEY, configuration jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS hax_provider_sessions (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES hax_provider_accounts(id),
  username text NOT NULL,
  expires_at bigint NOT NULL,
  authentication jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS hax_provider_session_expiry ON hax_provider_sessions(expires_at);

-- Void Atlas desk: accounts, sessions, credits, saved sets, teams, API keys, invitations.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  email TEXT,
  name TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  stripe_customer TEXT,
  stripe_subscription TEXT,
  plan_renews INTEGER,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (provider, provider_id)
);
CREATE INDEX users_email ON users (email);
CREATE INDEX users_customer ON users (stripe_customer);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

-- every change to a balance is one row; the balance is the sum
CREATE TABLE credit_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- grant, plan, reserve, settle, refund, admin
  ref TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX ledger_ref ON credit_ledger (kind, ref) WHERE ref IS NOT NULL;
CREATE INDEX ledger_user ON credit_ledger (user_id, created_at);

CREATE TABLE monthly_grants (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  period TEXT NOT NULL,          -- YYYY-MM
  PRIMARY KEY (user_id, period)
);

CREATE TABLE ask_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_write_tokens INTEGER,
  cache_read_tokens INTEGER,
  credits INTEGER,
  ok INTEGER NOT NULL
);
CREATE INDEX ask_user ON ask_log (user_id, created_at);

CREATE TABLE saved_sets (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

-- identifiers: a lower-case email, or provider:id (orcid:0000-0002-1825-0097, github:octocat)
CREATE TABLE invites (
  identifier TEXT PRIMARY KEY,
  note TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE TABLE team_members (
  team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  PRIMARY KEY (team_id, user_id)
);
CREATE TABLE team_invites (
  team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  identifier TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, identifier)
);
CREATE TABLE team_sets (
  team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (team_id, id)
);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL,
  last_used INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE rate (
  bucket TEXT PRIMARY KEY,       -- what is limited and the minute, e.g. ask:<user>:29012345
  minute INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE INDEX rate_minute ON rate (minute);

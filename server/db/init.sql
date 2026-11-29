CREATE TABLE IF NOT EXISTS users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  password_hash TEXT NOT NULL,
  preferred_language VARCHAR(5) NOT NULL DEFAULT 'en-US',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(5) NOT NULL DEFAULT 'en-US';

CREATE TABLE IF NOT EXISTS contacts (
  owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, contact_id),
  CONSTRAINT contacts_no_self CHECK (owner_id <> contact_id)
);

CREATE INDEX IF NOT EXISTS contacts_by_contact ON contacts(contact_id);
CREATE INDEX IF NOT EXISTS users_user_id_search ON users USING GIN (user_id gin_trgm_ops);

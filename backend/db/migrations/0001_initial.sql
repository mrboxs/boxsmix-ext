CREATE TABLE genre_cache (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  PRIMARY KEY (kind, id)
);

CREATE TABLE everynoise (
  artist_id TEXT PRIMARY KEY,
  genres TEXT NOT NULL CHECK (json_valid(genres) AND json_type(genres) = 'array')
);

CREATE TABLE sort_counts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL
);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE INDEX rate_limits_window ON rate_limits (window);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  edited_at INTEGER,
  revision TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  files TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files))
);
CREATE INDEX messages_timestamp ON messages (timestamp, id);

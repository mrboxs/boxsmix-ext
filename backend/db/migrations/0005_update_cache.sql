CREATE TABLE update_cache (
  feed TEXT PRIMARY KEY,
  payload TEXT CHECK (payload IS NULL OR json_valid(payload)),
  fetched_at INTEGER NOT NULL DEFAULT 0,
  next_check INTEGER NOT NULL
);

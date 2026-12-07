-- One crawl per team. The Captain's device holds the only write token; anyone with the code can watch.
CREATE TABLE crawls (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  captain_token_hash TEXT NOT NULL,
  team_name TEXT NOT NULL,
  captain_name TEXT NOT NULL,
  crew TEXT NOT NULL,                -- JSON array of display names, captain first (1-6)
  direction TEXT NOT NULL CHECK (direction IN ('CLOCKWISE', 'COUNTER_CLOCKWISE')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
  started_at TEXT NOT NULL,
  finished_at TEXT
);

-- venue_id / pavilion_id reference the static public/data/venues.json catalog.
CREATE TABLE check_ins (
  id TEXT PRIMARY KEY,               -- client-generated UUID so offline retries are idempotent
  crawl_id TEXT NOT NULL REFERENCES crawls(id) ON DELETE CASCADE,
  venue_id TEXT NOT NULL,
  pavilion_id TEXT NOT NULL,
  drink_name TEXT NOT NULL,
  drinkers TEXT NOT NULL,            -- JSON array of crew names who had this drink
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  price_cents INTEGER,
  notes TEXT,
  checked_in_at TEXT NOT NULL
);

CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  crawl_id TEXT NOT NULL REFERENCES crawls(id) ON DELETE CASCADE,
  check_in_id TEXT NOT NULL REFERENCES check_ins(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE rate_limits (key TEXT NOT NULL, ts INTEGER NOT NULL);

CREATE INDEX idx_checkins_crawl ON check_ins(crawl_id, checked_in_at);
CREATE INDEX idx_photos_crawl ON photos(crawl_id);
CREATE INDEX idx_rate_limits ON rate_limits(key, ts);

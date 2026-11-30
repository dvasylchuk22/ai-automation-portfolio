CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,          -- reddit:r/n8n | hn | youtube:<name> | rss:<name>
  kind TEXT NOT NULL,            -- post | video | article
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  body TEXT,
  engagement INTEGER DEFAULT 0,
  published_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', -- new | dropped | scored | low_score | review | published | rejected
  score REAL,
  score_reason TEXT,
  post_text TEXT,
  sent_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_items_title_norm ON items(title_norm);
CREATE INDEX IF NOT EXISTS idx_items_sent_at ON items(sent_at);

CREATE TABLE IF NOT EXISTS yt_channels (
  handle TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL
);

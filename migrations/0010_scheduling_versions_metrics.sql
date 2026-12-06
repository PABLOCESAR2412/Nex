-- Scheduled publishing: the account a scheduled piece is published to once it is due.
ALTER TABLE content_items ADD COLUMN publish_account_id TEXT REFERENCES social_accounts(id) ON DELETE SET NULL;
ALTER TABLE content_items ADD COLUMN schedule_status TEXT;
ALTER TABLE content_items ADD COLUMN schedule_error TEXT;
ALTER TABLE content_items ADD COLUMN schedule_claimed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_content_items_due
  ON content_items (scheduled_at)
  WHERE state = 'programada' AND publish_account_id IS NOT NULL;

-- Revision history for title, description, script and channels.
CREATE TABLE IF NOT EXISTS content_versions (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  script TEXT,
  channels TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_content_versions_content
  ON content_versions (content_id, created_at DESC);

-- Real Instagram metrics, refreshed by the scheduled task.
ALTER TABLE instagram_publish_jobs ADD COLUMN like_count INTEGER;
ALTER TABLE instagram_publish_jobs ADD COLUMN comments_count INTEGER;
ALTER TABLE instagram_publish_jobs ADD COLUMN permalink TEXT;
ALTER TABLE instagram_publish_jobs ADD COLUMN metrics_updated_at TEXT;

-- Session identifiers are now stored as SHA-256 hashes of the cookie token.
-- Existing raw-token sessions can no longer match, so everyone signs in again.
DELETE FROM sessions;

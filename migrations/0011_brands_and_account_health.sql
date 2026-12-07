CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  color TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_brands_user_name ON brands (user_id, lower(name)) WHERE archived_at IS NULL;
ALTER TABLE content_items ADD COLUMN brand_id TEXT REFERENCES brands(id) ON DELETE SET NULL;
ALTER TABLE social_accounts ADD COLUMN brand_id TEXT REFERENCES brands(id) ON DELETE SET NULL;
ALTER TABLE social_accounts ADD COLUMN last_checked_at TEXT;
ALTER TABLE social_accounts ADD COLUMN last_error TEXT;
ALTER TABLE instagram_oauth_states ADD COLUMN brand_id TEXT;
ALTER TABLE tiktok_oauth_states ADD COLUMN brand_id TEXT;
CREATE INDEX IF NOT EXISTS idx_content_items_brand ON content_items (user_id, brand_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_social_accounts_brand ON social_accounts (user_id, brand_id);

INSERT INTO brands (id, user_id, name)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))),
  u.id,
  'Mi estudio'
FROM users u
WHERE (
  EXISTS (SELECT 1 FROM content_items c WHERE c.user_id = u.id)
  OR EXISTS (SELECT 1 FROM social_accounts s WHERE s.user_id = u.id)
)
AND NOT EXISTS (
  SELECT 1 FROM brands b WHERE b.user_id = u.id AND lower(b.name) = 'mi estudio' AND b.archived_at IS NULL
);

UPDATE content_items
SET brand_id = (SELECT b.id FROM brands b WHERE b.user_id = content_items.user_id ORDER BY b.created_at LIMIT 1)
WHERE brand_id IS NULL;

UPDATE social_accounts
SET brand_id = (SELECT b.id FROM brands b WHERE b.user_id = social_accounts.user_id ORDER BY b.created_at LIMIT 1)
WHERE brand_id IS NULL;

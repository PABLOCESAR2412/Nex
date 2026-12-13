ALTER TABLE content_items ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE content_items ADD COLUMN source_client TEXT;

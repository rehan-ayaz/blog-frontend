-- Equality lookups of legacy/external media URLs must not scan the entire library.
-- Hash indexing supports long stored URLs without the btree entry-size limit.
-- Apply through the existing reviewed migration process; never during server startup.
CREATE INDEX IF NOT EXISTS media_url_lookup_idx ON media USING hash (url);

ALTER TABLE pages ADD COLUMN author_id integer REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX pages_author_id_idx ON pages(author_id) WHERE author_id IS NOT NULL;

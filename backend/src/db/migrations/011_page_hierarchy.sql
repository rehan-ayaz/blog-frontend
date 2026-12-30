ALTER TABLE pages
  ADD COLUMN parent_id integer,
  ADD CONSTRAINT pages_parent_fk FOREIGN KEY (parent_id) REFERENCES pages(id) ON DELETE SET NULL;

CREATE INDEX pages_parent_id_idx ON pages(parent_id) WHERE parent_id IS NOT NULL;

CREATE FUNCTION check_page_parent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(641082473);
  IF NEW.id = NEW.parent_id OR EXISTS (
    WITH RECURSIVE ancestors(id, parent_id) AS (
      SELECT id, parent_id FROM pages WHERE id = NEW.parent_id
      UNION
      SELECT p.id, p.parent_id FROM pages p JOIN ancestors a ON p.id = a.parent_id
    )
    SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'pages_parent_cycle',
      MESSAGE = 'A page cannot be assigned to itself or a descendant';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER pages_check_parent
  BEFORE INSERT OR UPDATE OF parent_id ON pages
  FOR EACH ROW EXECUTE FUNCTION check_page_parent();

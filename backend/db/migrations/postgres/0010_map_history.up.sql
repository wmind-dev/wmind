ALTER TABLE map_revisions ADD COLUMN title TEXT;

CREATE FUNCTION archive_previous_map() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE keep_count INTEGER;
BEGIN
  SELECT CASE WHEN jsonb_typeof(value)='number' THEN
    CASE WHEN value::text ~ '^([1-9]|[12][0-9]|30)$' THEN value::text::integer ELSE 10 END
    ELSE 10 END INTO keep_count FROM settings WHERE key='maps.history_limit';
  INSERT INTO map_revisions(map_id,version,document,created_by,created_at,title)
  VALUES(OLD.id,OLD.version,OLD.document,OLD.owner_id,OLD.updated_at,OLD.title)
  ON CONFLICT(map_id,version) DO NOTHING;
  DELETE FROM map_revisions WHERE map_id=OLD.id AND id IN (
    SELECT id FROM (
      SELECT id, row_number() OVER (ORDER BY version DESC) AS rank,
             sum(octet_length(document::text)) OVER (ORDER BY version DESC) AS bytes
      FROM map_revisions WHERE map_id=OLD.id
    ) ranked WHERE rank > COALESCE(keep_count,10) OR bytes > 67108864
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER archive_previous_map AFTER UPDATE OF version ON maps
FOR EACH ROW WHEN (NEW.version=OLD.version+1 AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL)
EXECUTE FUNCTION archive_previous_map();

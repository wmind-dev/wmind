ALTER TABLE map_revisions ADD COLUMN title TEXT;

CREATE TRIGGER archive_previous_map AFTER UPDATE OF version ON maps
WHEN NEW.version = OLD.version + 1 AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL
BEGIN
  INSERT INTO map_revisions(map_id,version,document,created_by,created_at,title)
  VALUES(OLD.id,OLD.version,OLD.document,OLD.owner_id,OLD.updated_at,OLD.title)
  ON CONFLICT(map_id,version) DO NOTHING;
  DELETE FROM map_revisions WHERE id IN (
    SELECT id FROM (
      SELECT id, row_number() OVER (ORDER BY version DESC) AS history_ordinal,
             sum(length(CAST(document AS BLOB))) OVER (ORDER BY version DESC) AS bytes
      FROM map_revisions WHERE map_id=OLD.id
    ) ranked WHERE history_ordinal > COALESCE((SELECT CASE WHEN json_type(value)='integer'
      AND CAST(value AS INTEGER) BETWEEN 1 AND 30 THEN CAST(value AS INTEGER) ELSE 10 END
      FROM settings WHERE key='maps.history_limit'),10) OR bytes > 67108864
  );
END;

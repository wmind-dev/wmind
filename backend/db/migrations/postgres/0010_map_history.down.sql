DROP TRIGGER archive_previous_map ON maps;
DROP FUNCTION archive_previous_map();
ALTER TABLE map_revisions DROP COLUMN title;

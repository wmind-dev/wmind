package backupformat

import (
	"context"
	"encoding/json"
	"os"
	"testing"
)

func TestLegacyRevisionSnapshotTitle(t *testing.T) {
	dir := t.TempDir()
	legacy := []string{"id", "map_id", "version", "document", "created_by", "created_at"}
	f, enc, e := Create(dir, "map_revisions", legacy)
	if e != nil {
		t.Fatal(e)
	}
	row := map[string]any{"id": 1, "map_id": 1, "version": 1, "document": map[string]any{"title": "legacy"}, "created_by": 1, "created_at": "old"}
	if e = enc.Encode(row); e != nil {
		t.Fatal(e)
	}
	if e = f.Close(); e != nil {
		t.Fatal(e)
	}
	if e = Read(context.Background(), dir, "map_revisions", append(legacy, "title"), func(row map[string]json.RawMessage) error {
		if string(row["title"]) != "null" {
			t.Fatal("legacy title not nullable")
		}
		return nil
	}); e != nil {
		t.Fatal(e)
	}
	if e = os.Rename(File(dir, "map_revisions"), File(dir, "maps")); e != nil {
		t.Fatal(e)
	}
	if e = Read(context.Background(), dir, "maps", append(legacy, "title"), nil); e == nil {
		t.Fatal("other tables must remain strict")
	}
}

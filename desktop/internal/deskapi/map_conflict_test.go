package deskapi

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/desktop/internal/syncstate"
)

func TestConflictPreviewAndExplicitResolution(t *testing.T) {
	f := newFixture(t)
	f.connect(t)
	const base = "/desktop/maps/preview"
	local := f.createMap(t, "preview", "mine")
	if r := f.do(t, http.MethodPost, base+"/upload", nil); r.status != http.StatusOK {
		t.Fatal(r)
	}
	record, err := f.store.Get(t.Context(), local.UID)
	if err != nil {
		t.Fatal(err)
	}
	record.State = syncstate.StateConflict
	if err := f.store.Put(t.Context(), record); err != nil {
		t.Fatal(err)
	}
	f.cloud.mu.Lock()
	f.cloud.maps["preview"]["version"] = 2
	f.cloud.maps["preview"]["title"] = "cloud"
	f.cloud.docs["preview"] = []byte("{\"title\":\"cloud\"}")
	f.cloud.mu.Unlock()

	preview := func() string {
		t.Helper()
		r := f.do(t, http.MethodGet, base+"/conflict", nil)
		if r.status != http.StatusOK {
			t.Fatalf("preview: %#v", r)
		}
		data := dataOf(t, r)
		token, _ := data["token"].(string)
		if token == "" || strings.Contains(string(r.Data), "document") || !strings.Contains(string(r.Data), "cloud") {
			t.Fatalf("expected only metadata and token: %s", r.Data)
		}
		return token
	}
	token := preview()
	if r := f.do(t, http.MethodPost, base+"/resolve", map[string]any{"token": token}); r.status != http.StatusBadRequest {
		t.Fatal("missing choice must not silently discard local work")
	}
	resolve := func(keep bool) int {
		return f.do(t, http.MethodPost, base+"/resolve", map[string]any{"token": token, "keepLocal": keep}).status
	}
	f.cloud.mu.Lock()
	f.cloud.maps["preview"]["version"] = 3
	f.cloud.mu.Unlock()
	if resolve(true) != http.StatusConflict {
		t.Fatal("stale cloud preview overwrote newer changes")
	}
	token = preview()
	if _, err := f.maps.UpdateMeta(t.Context(), local.UID, f.ownerID, "new name", time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if resolve(false) != http.StatusConflict {
		t.Fatal("stale local preview overwrote a local rename")
	}
	token = preview()
	if resolve(false) != http.StatusOK {
		t.Fatal("adopt cloud failed")
	}
	if m, err := f.maps.GetByUID(t.Context(), local.UID, f.ownerID); err != nil || m.Title != "cloud" {
		t.Fatalf("not adopted: %v %v", m, err)
	}
	if resolve(true) != http.StatusConflict {
		t.Fatal("resolved conflict accepted a stale decision")
	}
}

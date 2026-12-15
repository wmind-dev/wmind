package handler

import (
	"encoding/json"
	store "github.com/woliubang256/wmind/backend/internal/repository/aisessions"
	"testing"
)

func TestAISummaryStaysOutsideLegacyResult(t *testing.T) {
	v := store.Turn{Digest: "private", Payload: json.RawMessage(`{"reply":"done","operations":[],"reasoningSummary":"public"}`)}
	raw, err := json.Marshal(viewTurn(v))
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	if json.Unmarshal(raw, &out) != nil || out["reasoningSummary"] != "public" || out["digest"] != nil {
		t.Fatal(string(raw))
	}
	result := out["result"].(map[string]any)
	if len(result) != 2 || result["reply"] != "done" {
		t.Fatal(result)
	}
	if viewTurn(v).Summary != "public" {
		t.Fatal("mutated history")
	}
}

package httpapi_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/woliubang256/wmind/backend/internal/ai"
)

func TestAIConfigurationPermissionsAndFeatureGate(t *testing.T) {
	s := newAuthTestServer(t)
	user := s.registerUser("ai-user")
	admin := s.loginAs(testAdminEmail, testAdminPassword)
	for _, method := range []string{http.MethodGet, http.MethodPut} {
		if status, _ := s.do(method, "/api/v1/admin/ai", "", nil); status != 401 {
			t.Fatalf("anonymous config = %d", status)
		}
		if status, _ := s.do(method, "/api/v1/admin/ai", user, nil); status != 403 {
			t.Fatalf("user config = %d", status)
		}
	}
	if status, _ := s.do(http.MethodPost, "/api/v1/ai/generate", "", map[string]any{"prompt": "plan"}); status != 401 {
		t.Fatalf("anonymous generate = %d", status)
	}
	status, body := s.do(http.MethodGet, "/api/v1/admin/ai", admin, nil)
	if status != 200 || body.Data["enabled"] != false || body.Data["systemPrompt"] != ai.SystemPrompt || body.Data["reasoningEffort"] != "" {
		t.Fatalf("defaults = %d %#v", status, body.Data)
	}
	status, body = s.do(http.MethodPost, "/api/v1/ai/generate", user, map[string]any{"prompt": "plan"})
	if status != 403 || body.Error.Code != "AI_DISABLED" {
		t.Fatalf("disabled generate = %d %#v", status, body.Error)
	}
	status, body = s.do(http.MethodPut, "/api/v1/admin/ai", admin, map[string]any{"systemPrompt": "replace me"})
	if status != 400 {
		t.Fatalf("editable prompt accepted = %d", status)
	}
	status, body = s.do(http.MethodGet, "/api/v1/site/config", "", nil)
	if status != 200 || body.Data["aiEnabled"] != false {
		t.Fatal("public flag must default false")
	}
}

func TestAIGeneratesTreeWithoutCreatingEmptyMap(t *testing.T) {
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer fixture-private" {
			t.Error("wrong wire")
		}
		var req map[string]any
		if json.NewDecoder(r.Body).Decode(&req) != nil || req["reasoning_effort"] != "high" || req["model"] != "fixture-model" {
			t.Error("saved reasoning effort/model not sent to provider")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": `{"title":"计划","children":[{"title":"实施","children":[]}]}`}, "finish_reason": "stop"}}})
	}))
	defer provider.Close()
	s := newAuthTestServer(t)
	user := s.registerUser("ai-map-user")
	admin := s.loginAs(testAdminEmail, testAdminPassword)
	status, body := s.do(http.MethodPut, "/api/v1/admin/ai", admin, map[string]any{"enabled": true, "baseUrl": provider.URL + "/v1", "apiKey": "fixture-private", "model": "fixture-model", "reasoningEffort": "high"})
	if status != 200 || body.Data["apiKeySet"] != true || body.Data["apiKey"] != nil || body.Data["reasoningEffort"] != "high" {
		t.Fatalf("save = %d %#v", status, body.Data)
	}
	status, body = s.do(http.MethodGet, "/api/v1/admin/ai", admin, nil)
	if status != 200 || body.Data["reasoningEffort"] != "high" {
		t.Fatal("reasoning effort not retained")
	}
	status, _ = s.do(http.MethodPut, "/api/v1/admin/ai", admin, map[string]any{"reasoningEffort": "unsupported"})
	if status != 422 {
		t.Fatalf("invalid reasoning effort = %d", status)
	}
	status, _ = s.do(http.MethodPost, "/api/v1/ai/generate", user, map[string]any{"prompt": "plan", "reasoningEffort": "none"})
	if status != 400 {
		t.Fatalf("user reasoning override = %d", status)
	}
	status, body = s.do(http.MethodGet, "/api/v1/site/config", "", nil)
	raw, _ := json.Marshal(body.Data)
	if status != 200 || body.Data["aiEnabled"] != true || strings.Contains(string(raw), "fixture-private") || strings.Contains(string(raw), "fixture-model") || body.Data["reasoningEffort"] != nil {
		t.Fatal("public response wrong")
	}
	status, body = s.do(http.MethodPost, "/api/v1/ai/generate", user, map[string]any{"prompt": "生成计划", "sources": []any{map[string]any{"name": "附件.docx", "text": "要求"}}})
	if status != 200 || body.Data["title"] != "计划" {
		t.Fatalf("generate = %d %#v", status, body)
	}
	status, body = s.do(http.MethodGet, "/api/v1/admin/settings", admin, nil)
	if status != 200 || body.Data["ai.config"] != nil {
		t.Fatal("private config entered general settings")
	}
	status, body = s.do(http.MethodPut, "/api/v1/admin/ai", admin, map[string]any{"enabled": false, "baseUrl": provider.URL + "/v1", "model": "fixture-model"})
	if status != 200 || body.Data["apiKeySet"] != true {
		t.Fatal("disabling lost provider key")
	}
	status, body = s.do(http.MethodPost, "/api/v1/ai/generate", user, map[string]any{"prompt": "plan"})
	if status != 403 {
		t.Fatal("feature gate remained open")
	}
}

func TestAIHistoryEditPermissionAndLegacyArchive(t *testing.T) {
	calls := 0
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var data struct{ Messages []struct{ Content string } }
		if e := json.NewDecoder(r.Body).Decode(&data); e != nil {
			t.Error(e)
		}
		result := `{"operations":[{"op":"rename","id":"topic-1","title":"Second"}]}`
		if len(data.Messages) == 1 {
			result = `{"title":"Outline","children":[]}`
		}
		calls++
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": result}}}})
	}))
	defer provider.Close()
	s := newAuthTestServer(t)
	user := s.registerUser("history-owner")
	other := s.registerUser("history-other")
	admin := s.loginAs(testAdminEmail, testAdminPassword)
	base := "/api/v1/ai/sessions"
	mapUID := s.createMap(user, "History map", "One")
	input := map[string]any{"kind": "edit", "mapUid": mapUID, "sheetId": "sheet-1"}
	want := func(method, path, token string, body any, code int) {
		t.Helper()
		got, obj := s.do(method, path, token, body)
		if got != code {
			t.Fatalf("%s %s: %d want %d: %+v", method, path, got, code, obj.Error)
		}
	}
	want("POST", base, other, input, 404)
	status, body := s.do("POST", base, user, input)
	if status != 200 {
		t.Fatalf("create %d %+v", status, body.Error)
	}
	path := base + "/" + body.Data["uid"].(string)
	want("GET", path, other, nil, 404)
	want("GET", "/api/v1/admin/ai/sessions/"+body.Data["uid"].(string), user, nil, 403)
	want("GET", "/api/v1/admin/ai/sessions/"+body.Data["uid"].(string), admin, nil, 200)
	count := 0
	if e := s.db.QueryRow("SELECT count(*) FROM audit_logs WHERE action='ai.session.read'").Scan(&count); e != nil || count != 1 {
		t.Fatalf("audit: %d %v", count, e)
	}
	req := map[string]any{"requestId": "fixture-turn-1", "prompt": "Rename One", "expectedVersion": 0, "expectedMapVersion": 1, "selectedIds": []string{"topic-1"}}
	want("POST", path+"/messages", user, req, 403)
	want("PUT", "/api/v1/admin/ai", admin, map[string]any{"enabled": true, "baseUrl": provider.URL, "apiKey": "fixture-private", "model": "fixture-model"}, 200)
	want("POST", path+"/messages", user, req, 200)
	want("POST", path+"/messages", user, req, 200)
	if calls != 1 {
		t.Fatalf("duplicate model call: %d", calls)
	}
	req["requestId"] = "fixture-turn-2"
	req["expectedVersion"] = 1
	req["expectedMapVersion"] = 2
	want("POST", path+"/messages", user, req, 409)
	want("PATCH", path+"/messages/fixture-turn-1", other, map[string]string{"status": "applied"}, 404)
	want("PATCH", path+"/messages/fixture-turn-1", user, map[string]string{"status": "applied"}, 200)
	req["expectedMapVersion"] = 1
	req["context"] = map[string]any{"sheetId": "sheet-1", "selectedIds": []string{"topic-1"}, "nodes": []any{
		map[string]any{"id": "topic-1", "parent": nil, "title": "Unsynced label"}, map[string]any{"id": "local-new", "parent": "topic-1", "title": "Local new"},
	}}
	want("POST", path+"/messages", user, req, 200)
	if e := s.db.QueryRow("SELECT count(*) FROM ai_turns WHERE prompt LIKE '%Unsynced label%' OR payload LIKE '%Unsynced label%'").Scan(&count); e != nil || count != 0 {
		t.Fatalf("snapshot persistence: %d %v", count, e)
	}
	want("GET", path, user, nil, 200)
	want("POST", "/api/v1/ai/generate", user, map[string]any{"prompt": "Legacy result"}, 200)
	if e := s.db.QueryRow("SELECT count(*) FROM ai_sessions WHERE kind='create'").Scan(&count); e != nil || count != 1 {
		t.Fatalf("legacy archive: %d %v", count, e)
	}
}

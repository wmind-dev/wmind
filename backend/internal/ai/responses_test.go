package ai

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestResponseProtocolPersistsWithoutLeakingOrChangingLegacyWrites(t *testing.T) {
	s := testService(t, &memorySettings{})
	if sCfg := (Configuration{}).Public(); sCfg.Protocol != "chat" || sCfg.ReasoningSummary {
		t.Fatal(sCfg)
	}
	cfg := Configuration{Enabled: true, APIKey: "private-fixture", BaseURL: "https://example.test/v1/responses", Model: "a", Protocol: "responses", ReasoningSummary: true}
	if _, err := s.Save(t.Context(), cfg, false, nil); err != nil {
		t.Fatal(err)
	}
	cfg.APIKey, cfg.Protocol, cfg.ReasoningSummary = "", "", false
	got, err := s.Save(t.Context(), cfg, false, nil)
	if err != nil || !got.APIKeySet || got.Protocol != "responses" || !got.ReasoningSummary {
		t.Fatal(got, err)
	}
	encoded, _ := json.Marshal(got)
	if bytes.Contains(encoded, []byte("private-fixture")) {
		t.Fatal("shared key leaked")
	}
	cfg.Protocol = "invalid"
	if _, err := s.Save(t.Context(), cfg, false, nil); err == nil {
		t.Fatal("accepted unknown protocol")
	}
}
func TestResponsesTextAndVisionFollowTheSameRules(t *testing.T) {
	var pic bytes.Buffer
	_ = png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	source := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pic.Bytes())
	count := 0
	p := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count++
		var b struct {
			Input []struct {
				Role    string
				Content json.RawMessage
			}
			Reasoning map[string]string
			Messages  json.RawMessage
			Store     *bool
		}
		if r.URL.Path != "/v1/responses" || json.NewDecoder(r.Body).Decode(&b) != nil || b.Store == nil || *b.Store || b.Messages != nil || b.Reasoning["effort"] != "high" || len(b.Input) == 0 {
			t.Error("invalid Responses request")
			return
		}
		var text string
		if count == 1 {
			var parts []struct {
				Type  string
				Text  string
				Image string `json:"image_url"`
			}
			if json.Unmarshal(b.Input[0].Content, &parts) != nil || len(parts) != 4 || parts[2].Type != "input_image" || parts[2].Image != source || parts[3].Type != "input_text" || parts[3].Text != SystemPrompt {
				t.Error("lost image, text, or prompt order")
			}
			text = `{"title":"root","children":[]}`
		} else if count == 2 {
			var body string
			if json.Unmarshal(b.Input[0].Content, &body) != nil || !strings.HasSuffix(body, SystemPrompt) {
				t.Error("bad text suffix")
			}
			text = `{"title":"root","children":[]}`
		} else {
			if b.Reasoning["summary"] != "auto" || b.Input[len(b.Input)-1].Role != "user" {
				t.Error("missing summary opt-in")
			}
			text = `{"reply":"done","operations":[]}`
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "completed", "output": []any{
			map[string]any{"type": "reasoning", "encrypted_content": "private", "summary": []any{map[string]string{"type": "summary_text", "text": "public"}, map[string]string{"type": "reasoning_text", "text": "private"}}},
			map[string]any{"type": "message", "role": "assistant", "content": []any{map[string]string{"type": "output_text", "text": text}}},
		}})
	}))
	defer p.Close()
	s := testService(t, &memorySettings{})
	cfg := Configuration{Enabled: true, Protocol: "responses", ReasoningSummary: true, ReasoningEffort: "high", BaseURL: p.URL + "/v1/responses", APIKey: "key", Model: "model"}
	if _, err := s.Save(t.Context(), cfg, false, nil); err != nil {
		t.Fatal(err)
	}
	for _, in := range []GenerateInput{{Sources: []Source{{Name: "x.png", Images: []string{source}}}}, {Prompt: "make a tree"}} {
		if out, err := s.Generate(t.Context(), in); err != nil || out.Title != "root" {
			t.Fatal(out, err)
		}
	}
	plan, err := s.Edit(t.Context(), cfg, nil, nil, []ChatMessage{{Role: "user", Content: "hello"}}, false)
	if err != nil || plan.Reply != "done" || plan.ReasoningSummary != "public" || count != 3 {
		t.Fatal(plan, err, count)
	}
	if _, err := parseEditMode([]byte(`{"reply":"done","operations":[],"reasoningSummary":"not supplied by API"}`), nil, false); err == nil {
		t.Fatal("model-controlled summary")
	}
}
func TestResponsesRejectIncompleteRefusalAndUnexpectedResults(t *testing.T) {
	for _, raw := range []string{`{"status":"incomplete","output":[]}`, `{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"refusal","text":"bad"}]}]}`, `{"output":[{"type":"function_call"}]}`} {
		if _, err := parseResponse([]byte(raw), true); err == nil {
			t.Fatal("accepted unsupported output")
		}
	}
	raw := []byte(`{"output":[{"type":"reasoning","summary":[{"type":"summary_text","text":"public"}]},{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}]}`)
	got, err := parseResponse(raw, false)
	if err != nil || got.Summary != "" || got.Text != "OK" {
		t.Fatal(got, err)
	}
}

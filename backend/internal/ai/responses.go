package ai

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
)

// A full endpoint is itself an explicit protocol hint. No discovery call or
// automatic paid retry: one user action sends data to exactly one endpoint.
func (c Configuration) protocol() string {
	if c.Protocol != "" {
		return c.Protocol
	}
	if strings.HasSuffix(strings.TrimRight(c.BaseURL, "/"), "/responses") {
		return "responses"
	}
	return "chat"
}

type completionResult struct{ Text, Summary string }

func providerRequest(cfg Configuration, messages any, askSummary bool) (string, map[string]any) {
	base := strings.TrimRight(cfg.BaseURL, "/")
	payload := map[string]any{"model": cfg.Model, "stream": false}
	if cfg.protocol() != "responses" {
		payload["messages"] = messages
		if cfg.ReasoningEffort != "" {
			payload["reasoning_effort"] = cfg.ReasoningEffort
		}
		return endpoint(strings.TrimSuffix(base, "/responses")), payload
	}
	payload["input"] = messages
	payload["store"] = false
	reasoning := map[string]string{}
	if cfg.ReasoningEffort != "" {
		reasoning["effort"] = cfg.ReasoningEffort
	}
	if askSummary && cfg.ReasoningSummary {
		reasoning["summary"] = "auto"
	}
	if len(reasoning) > 0 {
		payload["reasoning"] = reasoning
	}
	return strings.TrimSuffix(strings.TrimSuffix(base, "/chat/completions"), "/responses") + "/responses", payload
}

// No raw reasoning, encrypted payloads, tool arguments or provider metadata.
func parseResponse(raw []byte, summary bool) (completionResult, error) {
	invalid := func() (completionResult, error) {
		return completionResult{}, apperr.New(apperr.CodeAIOutputInvalid, "")
	}
	type fragment struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	var response struct {
		Status string          `json:"status"`
		Error  json.RawMessage `json:"error"`
		Output []struct {
			Type    string          `json:"type"`
			Role    string          `json:"role"`
			Status  string          `json:"status"`
			Summary []fragment      `json:"summary"`
			Content json.RawMessage `json:"content"`
		} `json:"output"`
	}
	if json.Unmarshal(raw, &response) != nil || (response.Status != "" && response.Status != "completed") || (response.Error != nil && string(response.Error) != "null") {
		return invalid()
	}
	var text strings.Builder
	var summaries []string
	for _, item := range response.Output {
		switch item.Type {
		case "reasoning":
			if summary {
				for _, part := range item.Summary {
					if value := strings.TrimSpace(part.Text); part.Type == "summary_text" && value != "" && !strings.ContainsRune(value, '\x00') {
						summaries = append(summaries, value)
					}
				}
			}
		case "message":
			var content []fragment
			if item.Role != "assistant" || (item.Status != "" && item.Status != "completed") || json.Unmarshal(item.Content, &content) != nil {
				return invalid()
			}
			for _, part := range content {
				if part.Type != "output_text" {
					return invalid()
				}
				text.WriteString(part.Text)
			}
		default:
			return invalid()
		}
	}
	if text.Len() == 0 {
		return invalid()
	}
	public := strings.Join(summaries, "\n\n")
	if utf8.RuneCountInString(public) > 3000 {
		public = string([]rune(public)[:2999]) + "…"
	}
	return completionResult{Text: text.String(), Summary: public}, nil
}

package remoteproxy

import "testing"

func TestSessionPathsPinAIAccount(t *testing.T) {
	for _, path := range []string{"/api/v1/ai/sessions", "/api/v1/ai/sessions/session/messages", "/api/v1/ai/generate"} {
		if !IsAIPath(path) {
			t.Errorf("missing AI account check for %s", path)
		}
	}
	if IsAIPath("/api/v1/ai/sessions-extra") {
		t.Error("incorrect AI path match")
	}
}

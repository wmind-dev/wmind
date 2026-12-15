package deskapi

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/woliubang256/wmind/backend/desktop/internal/cloud"
)

// This handler runs under the existing same-origin desktop request gate. Pair
// data is only attached to the disconnected native session, never returned as tokens.
func (a *api) oauth(w http.ResponseWriter, r *http.Request) {
	a.connectionMu.Lock()
	defer a.connectionMu.Unlock()
	var input struct {
		Server   string `json:"serverUrl"`
		Provider string `json:"provider"`
		Code     string `json:"code"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input); err != nil {
		fail(w, 400, "OAuth request invalid")
		return
	}
	if r.PathValue("action") == "cancel" {
		a.pairing = nil
		writeJSON(w, 200, envelope{Data: map[string]bool{"cancelled": true}})
		return
	}
	if current := a.deps.Engine.Client(); current != nil && !current.Session().NeedsLogin {
		fail(w, 409, "Disconnect before starting another login")
		return
	}
	switch r.PathValue("action") {
	case "providers":
		writeJSON(w, 200, envelope{Data: cloud.OAuthProviders(r.Context(), input.Server)})
	case "start":
		a.mu.Lock()
		a.pending = nil
		a.mu.Unlock()
		a.pairing = nil
		p, code, err := cloud.BeginOAuth(r.Context(), input.Server, input.Provider)
		if err != nil {
			fail(w, 400, "OAuth pairing unavailable")
			return
		}
		a.pairing = p
		if a.pairingTimer != nil {
			a.pairingTimer.Stop()
		}
		a.pairingTimer = time.AfterFunc(5*time.Minute, func() {
			a.connectionMu.Lock()
			defer a.connectionMu.Unlock()
			if a.pairing == p {
				a.pairing = nil
			}
		})
		writeJSON(w, 200, envelope{Data: map[string]string{"userCode": code}})
	case "open":
		if a.pairing == nil {
			fail(w, 409, "No active OAuth pairing")
			return
		}
		location, err := a.pairing.OpenURL()
		if err != nil || a.deps.OpenExternal(location) != nil {
			fail(w, 400, "Cannot open OAuth pairing")
			return
		}
		writeJSON(w, 200, envelope{Data: map[string]bool{"opened": true}})
	case "finish":
		if a.pairing == nil {
			fail(w, 409, "No active OAuth pairing")
			return
		}
		status, client, err := a.pairing.Finish(r.Context(), strings.TrimSpace(input.Code))
		if err != nil {
			fail(w, 400, "OAuth pairing failed")
			return
		}
		if status == "success" {
			a.pairing = nil
			session := client.Session()
			if err := a.deps.Creds.Attach(client, session.UserEmail); err != nil {
				_ = client.Logout(r.Context())
				fail(w, 500, "Cannot save OAuth session")
				return
			}
			a.deps.Engine.Connect(session.ServerURL, client)
			a.resetHistoryLimit(r.Context())
			a.saveLastConnection(session.ServerURL, session.UserEmail)
		}
		writeJSON(w, 200, envelope{Data: map[string]string{"status": status}})
	default:
		fail(w, 404, "Unknown OAuth action")
	}
}

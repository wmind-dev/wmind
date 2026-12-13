package service

import (
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
)

func TestLoginSessionLastActiveAndStableIdentity(t *testing.T) {
	f := newAuthFixture(t, nil)
	session := registerAlice(t, f)
	ctx := t.Context()
	list := func(token string) LoginSession {
		user, sid, err := f.svc.AuthenticateSession(ctx, token)
		if err != nil {
			t.Fatal(err)
		}
		sessions, err := f.svc.ListLoginSessions(ctx, user.ID, sid)
		if err != nil || len(sessions) != 1 || !sessions[0].Current {
			t.Fatal("current device", err)
		}
		return sessions[0]
	}
	first := list(session.AccessToken)
	*f.now = f.now.Add(15 * time.Second)
	if list(session.AccessToken) != first {
		t.Fatal("rapid requests caused a write")
	}
	*f.now = f.now.Add(time.Minute)
	if !list(session.AccessToken).LastActiveAt.Equal(*f.now) {
		t.Fatal("no recent activity")
	}
	*f.now = f.now.Add(time.Minute)
	renewed, err := f.svc.Refresh(ctx, session.RefreshToken, SessionMeta{Platform: "desktop"})
	if err != nil {
		t.Fatal(err)
	}
	second := list(renewed.AccessToken)
	if second.ID != first.ID || second.Platform != "web" || second.CreatedAt != first.CreatedAt || second.LastActiveAt != *f.now {
		t.Fatal("fresh row changed identity")
	}
	legacy, _, err := f.svc.issuer.IssueWithSecurityVersion(session.User.UID, string(session.User.Role), "")
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.svc.Authenticate(ctx, legacy)
	requireCode(t, err, apperr.CodeAuthTokenExpired)
}

func TestDeviceLabelUsesOnlyKnownValues(t *testing.T) {
	for _, v := range []struct{ kind, agent, want string }{
		{"web", "Mozilla/5.0 (Windows NT 10.0) Chrome/115 Safari/1 Edg/114", "Edge · Windows"},
		{"web", "Mozilla/5.0 (iPhone; CPU iPhone OS 16 like Mac OS X) Safari/1", "Safari · iOS"},
		{"web", "Mozilla/5.0 (X11; Linux x86_64) Firefox/99.0", "Firefox · Linux"},
		{"web", "Mozilla/5.0 (Linux; Android 16; private-model-name) Chrome/120.0", "Chrome · Android"},
		{"desktop", "WmindDesktop (darwin)", "Wmind Desktop · macOS"},
		{"mobile", "my handset Android 12", "Wmind Mobile · Android"},
		{"web", "<private string>", ""},
	} {
		got := deviceLabel(v.kind, v.agent)
		if got != v.want || deviceLabel(v.kind, got) != v.want {
			t.Fatalf("label %q, expected %q", got, v.want)
		}
	}
}

package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/desktop/internal/localmode"
	"github.com/woliubang256/wmind/backend/internal/auth"
	"github.com/woliubang256/wmind/backend/internal/service"
)

func TestLocalSessionBoundToDatabase(t *testing.T) {
	paths, err := localmode.ResolvePaths(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	local, err := assembleLocal(t.Context(), paths, testLogger(), "1.0.0", localeInfo{})
	if err != nil {
		t.Fatal(err)
	}
	defer local.Close()
	secrets, err := localmode.LoadSecrets(paths.Secrets)
	if err != nil {
		t.Fatal(err)
	}
	issuer, err := auth.NewTokenIssuer(secrets.JWTSecret, localmode.AccessTokenTTL)
	if err != nil {
		t.Fatal(err)
	}
	claims, err := issuer.Parse(local.AccessToken)
	if err != nil || claims.SessionID == "" || claims.ExpiresAt.Sub(claims.IssuedAt.Time) != localmode.AccessTokenTTL {
		t.Fatal("missing or short-lived local session", err)
	}
	if rec := do(t, local, "/api/v1/auth/me", "empty", true, local.AccessToken); rec.Code != 200 {
		t.Fatalf("local login: %d", rec.Code)
	}
}

func TestDesktopDevicesThroughNativeProtocol(t *testing.T) {
	other, h, cleanup := newCloudServer(t)
	defer cleanup()
	local := newLocal(t)
	body, _ := json.Marshal(map[string]string{"serverUrl": h.serverURL, "identifier": harnessEmail, "password": harnessPassword})
	path := "/desktop/remote-api/auth/sessions"
	api := func(method, path, origin string, body []byte, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, appOrigin+path, bytes.NewReader(body))
		req.Header.Set("Origin", origin)
		req.Header.Set("Sec-Fetch-Mode", "cors")
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		req.Header.Set("Sec-Fetch-Dest", "empty")
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		local.serveApp(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s: %d, want %d", method, path, rec.Code, want)
		}
		return rec
	}
	api("POST", "/desktop/cloud/connect", windowsOrigin, body, 200)
	original := local.Engine.Client().Session()
	// Simulate a signed pre-upgrade JWT without sid, but with a valid native refresh token.
	issuer, err := auth.NewTokenIssuer(h.app.Config.Auth.JWTSecret, 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	legacy, _, err := issuer.Issue(original.UserUID, original.Role)
	if err != nil {
		t.Fatal(err)
	}
	local.Engine.Client().SetTokens(legacy, "")
	got := api("GET", path, windowsOrigin, nil, 200)
	if local.Engine.Client().Session().RefreshToken == original.RefreshToken {
		t.Fatal("desktop did not refresh legacy JWT")
	}
	if strings.Contains(got.Body.String(), "Token") || strings.Contains(got.Body.String(), "Hash") {
		t.Fatal("credentials returned to WebView")
	}
	var response struct {
		Data struct{ Sessions []service.LoginSession }
	}
	if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil || len(response.Data.Sessions) != 2 {
		t.Fatal("missing cloud sessions", err)
	}
	var target, self string
	for _, item := range response.Data.Sessions {
		if item.Platform != "desktop" || !strings.Contains(item.Device, "Wmind Desktop · ") {
			t.Fatal("incorrect native device", item.Device)
		}
		if item.Current {
			self = item.ID
		} else {
			target = item.ID
		}
	}
	if self == "" || target == "" {
		t.Fatal("not distinguished")
	}
	api("DELETE", path+"/"+target, "https://untrusted.invalid", nil, 403)
	if _, err := other.Me(t.Context()); err != nil {
		t.Fatal("untrusted caller revoked a session", err)
	}
	api("DELETE", path+"/"+target, appOrigin, nil, 204)
	if _, err := other.Me(t.Context()); err == nil || !other.Session().NeedsLogin {
		t.Fatal("revoked native client still signed in")
	}
	api("GET", path, appOrigin, nil, 200)
	if rec := do(t, local, "/api/v1/maps", "empty", true, local.AccessToken); rec.Code != 200 {
		t.Fatalf("cloud logout damaged local account: %d", rec.Code)
	}
}

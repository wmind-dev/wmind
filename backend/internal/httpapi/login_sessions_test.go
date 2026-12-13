package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/auth"
	"github.com/woliubang256/wmind/backend/internal/service"
)

func TestLoginSessionsOwnerAndTransport(t *testing.T) {
	s := newAuthTestServer(t)
	const root = "/api/v1/auth/sessions"
	const secretUA = "Private-serial-1234"
	req := func(method, path, token, client, origin string, body any, want int) *httptest.ResponseRecorder {
		t.Helper()
		raw := []byte(nil)
		if body != nil {
			raw, _ = json.Marshal(body)
		}
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if client != "" {
			r.Header.Set("X-Wmind-Client", client)
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		r.Header.Set("User-Agent", "Mozilla/5.0 (Linux; Android 16; "+secretUA+") Chrome/125.1")
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.router.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s = %d; want %d", method, path, w.Code, want)
		}
		return w
	}
	type login struct {
		Data struct{ AccessToken, RefreshToken string }
	}
	issue := func(kind string) (string, string) {
		t.Helper()
		w := req("POST", "/api/v1/auth/login", "", kind, "", s.encryptedLogin(testAdminEmail, testAdminPassword), 200)
		var res login
		if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
			t.Fatal(err)
		}
		if res.Data.AccessToken == "" || res.Data.RefreshToken == "" || len(w.Result().Cookies()) != 0 {
			t.Fatal("missing native credentials")
		}
		return res.Data.AccessToken, res.Data.RefreshToken
	}
	list := func(token, kind string) []service.LoginSession {
		t.Helper()
		w := req("GET", root, token, kind, "", nil, 200)
		if w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("cacheable sessions")
		}
		for _, bad := range []string{secretUA, "tokenHash", "userId", "refreshToken", "accessToken", "Chrome/125"} {
			if strings.Contains(w.Body.String(), bad) {
				t.Fatal("sensitive session metadata")
			}
		}
		var reply struct {
			Data struct{ Sessions []service.LoginSession }
		}
		if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
			t.Fatal(err)
		}
		return reply.Data.Sessions
	}
	desktop, refresh := issue("desktop")
	desktopRows := list(desktop, "desktop")
	if len(desktopRows) != 1 || !desktopRows[0].Current || desktopRows[0].Platform != "desktop" {
		t.Fatal("desktop identity")
	}
	target := desktopRows[0].ID
	mobile, _ := issue("mobile")
	rows := list(mobile, "mobile")
	if len(rows) != 2 {
		t.Fatal("missing mobile session")
	}
	for _, row := range rows {
		if row.Current != (row.Platform == "mobile") {
			t.Fatal("wrong current indicator")
		}
	}
	req("POST", "/api/v1/auth/refresh", "", "mobile", "http://example.com", map[string]string{"refreshToken": refresh}, 403)
	req("GET", root, "", "", "", nil, 401)
	req("DELETE", root+"/"+target, "", "", "", nil, 401)
	req("DELETE", root+"/"+target, desktop, "desktop", "", nil, 400)
	req("DELETE", root+"/"+target, mobile, "mobile", "http://example.com", nil, 403)
	req("DELETE", root+"/"+target, mobile, "", "https://untrusted.example", nil, 403)
	if got := len(list(desktop, "desktop")); got != 2 {
		t.Fatalf("failed deletes modified sessions: %d", got)
	}
	// An administrator cannot manage another user's device through this endpoint either.
	status, account := s.do("POST", "/api/v1/auth/register", "", map[string]string{"email": "other@example.test", "username": "other", "password": "correct-horse"})
	if status != 201 {
		t.Fatalf("registration %d", status)
	}
	userToken := account.Data["accessToken"].(string)
	ownerRows := list(userToken, "")
	if len(ownerRows) != 1 || !ownerRows[0].Current {
		t.Fatal("cross-user list")
	}
	req("DELETE", root+"/"+target, userToken, "", "", nil, 404)
	req("DELETE", root+"/"+ownerRows[0].ID, desktop, "desktop", "", nil, 404)
	req("DELETE", root+"/"+target, mobile, "mobile", "", nil, 204)
	req("DELETE", root+"/"+target, mobile, "mobile", "", nil, 404)
	req("GET", "/api/v1/auth/me", desktop, "desktop", "", nil, 401)
	req("POST", "/api/v1/auth/refresh", "", "desktop", "", map[string]string{"refreshToken": refresh}, 401)
	if len(list(mobile, "mobile")) != 1 || len(list(userToken, "")) != 1 {
		t.Fatal("unrelated devices affected")
	}
}

func TestWebLegacyJWTCanRefreshButCannotAccessDirectly(t *testing.T) {
	s := newAuthTestServer(t)
	status, account := s.do("POST", "/api/v1/auth/login", "", map[string]string{"identifier": testAdminEmail, "password": testAdminPassword})
	if status != 200 {
		t.Fatal(status)
	}
	issuer, err := auth.NewTokenIssuer("http-test-secret-that-is-long-enough", 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	claims, err := issuer.Parse(account.Data["accessToken"].(string))
	if err != nil {
		t.Fatal(err)
	}
	legacy, _, err := issuer.IssueWithSecurityVersion(claims.Subject, claims.Role, claims.SecurityVersion)
	if err != nil {
		t.Fatal(err)
	}
	if status, _ = s.do("GET", "/api/v1/auth/me", legacy, nil); status != 401 {
		t.Fatal("accepted legacy JWT")
	}
	if status, _ = s.do("GET", "/api/v1/auth/sessions", "", nil); status != 401 {
		t.Fatal("accepted cookie without JWT")
	}
	status, account = s.do("POST", "/api/v1/auth/refresh", "", nil)
	if status != 200 {
		t.Fatal("refresh failed", status)
	}
	access := account.Data["accessToken"].(string)
	next, err := issuer.Parse(access)
	if err != nil || next.SessionID == "" || next.SessionID != claims.SessionID {
		t.Fatal("rotation lost session ID", err)
	}
	if status, _ = s.do("GET", "/api/v1/auth/sessions", access, nil); status != 200 {
		t.Fatal("refreshed JWT rejected", status)
	}
	if status, _ = s.do("POST", "/api/v1/auth/logout", "", nil); status != 204 {
		t.Fatal(status)
	}
	if status, _ = s.do("GET", "/api/v1/auth/me", access, nil); status != 401 {
		t.Fatal("logout did not revoke access")
	}
}

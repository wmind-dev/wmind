package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/auth"
)

func TestSessionPolicyChangesAtNextIssueNotOnSettingsWrite(t *testing.T) {
	s := newAuthTestServer(t)
	issuer, err := auth.NewTokenIssuer("http-test-secret-that-is-long-enough", 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	type issued struct {
		AccessToken, RefreshToken string
		ExpiresIn                 int
		RefreshExpiresAt          time.Time
	}
	issue := func(platform, refresh string, accessTTL, refreshTTL int) issued {
		t.Helper()
		var input any
		path := "/api/v1/auth/login"
		if refresh == "" {
			input = s.encryptedLogin(testAdminEmail, testAdminPassword)
		} else {
			path = "/api/v1/auth/refresh"
			if platform != "web" {
				input = map[string]string{"refreshToken": refresh}
			}
		}
		raw, _ := json.Marshal(input)
		req := httptest.NewRequest("POST", path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		if platform != "web" {
			req.Header.Set("X-Wmind-Client", platform)
		} else if refresh != "" {
			req.AddCookie(&http.Cookie{Name: "wmind_refresh", Value: refresh})
		}
		rec := httptest.NewRecorder()
		s.router.ServeHTTP(rec, req)
		if rec.Code != 200 {
			t.Fatalf("session request %s => %d", platform, rec.Code)
		}
		var body struct{ Data issued }
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		data := body.Data
		jwt, err := issuer.Parse(data.AccessToken)
		if err != nil || jwt.ExpiresAt.Time.Sub(jwt.IssuedAt.Time) != time.Duration(accessTTL)*time.Second || data.ExpiresIn != accessTTL {
			t.Fatalf("%s: wrong JWT TTL or expiresIn %d", platform, data.ExpiresIn)
		}
		if platform == "web" {
			if data.RefreshToken != "" {
				t.Fatal("secret in browser JSON")
			}
			checked := 0
			for _, cookie := range rec.Result().Cookies() {
				if cookie.Name != "wmind_refresh" && cookie.Name != "wmind_media" {
					continue
				}
				if !cookie.HttpOnly || cookie.MaxAge > refreshTTL || cookie.MaxAge < refreshTTL-2 {
					t.Fatalf("%s max-age=%d", cookie.Name, cookie.MaxAge)
				}
				if cookie.Name == "wmind_refresh" {
					data.RefreshToken = cookie.Value
				}
				checked++
			}
			if checked != 2 {
				t.Fatal("missing session cookies")
			}
		} else {
			left := time.Until(data.RefreshExpiresAt).Seconds()
			if len(rec.Result().Cookies()) > 0 || left < float64(refreshTTL-2) || left > float64(refreshTTL) {
				t.Fatalf("native TTL=%v", left)
			}
		}
		if data.RefreshToken == "" || refresh == data.RefreshToken {
			t.Fatal("missing rotation")
		}
		return data
	}
	web := issue("web", "", 900, 604800)
	desktop := issue("desktop", "", 1800, 2592000)
	mobile := issue("mobile", "", 900, 2592000)
	status, _ := s.do("PUT", "/api/v1/admin/settings", web.AccessToken, map[string]int{
		"auth.web_access_seconds": 121, "auth.web_refresh_seconds": 4001,
		"auth.desktop_access_seconds": 181, "auth.desktop_refresh_seconds": 7001,
		"auth.mobile_access_seconds": 241, "auth.mobile_refresh_seconds": 8001,
	})
	if status != http.StatusOK {
		t.Fatalf("settings=%d", status)
	}
	for _, old := range []issued{web, desktop, mobile} {
		if code, _ := s.do("GET", "/api/v1/auth/me", old.AccessToken, nil); code != 200 {
			t.Fatalf("settings change revoked a client: %d", code)
		}
	}
	issue("web", web.RefreshToken, 121, 4001)
	// A different client header only affects transport, never the original policy.
	issue("mobile", desktop.RefreshToken, 181, 7001)
	issue("desktop", mobile.RefreshToken, 241, 8001)
	issue("web", "", 121, 4001)
}

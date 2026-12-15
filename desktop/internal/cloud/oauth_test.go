package cloud

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestOAuthExactHTTPSOpen(t *testing.T) {
	base := "https://wmind.example.test"
	id := "fixture-attempt-id"
	valid := base + oauthOpenPath + "?attempt=" + id
	if !validOAuthOpen(base, valid, id) {
		t.Fatal("valid exact site refused")
	}
	for _, loc := range []string{valid + "&token=no", valid + "#no", "http://wmind.example.test" + oauthOpenPath + "?attempt=" + id,
		"https://wmind.example.test.evil.invalid" + oauthOpenPath + "?attempt=" + id, "https://me@wmind.example.test" + oauthOpenPath + "?attempt=" + id,
		base + oauthOpenPath + "?attempt=different-attempt-id"} {
		if validOAuthOpen(base, loc, id) {
			t.Fatal("non-canonical URL accepted")
		}
	}
}

func TestOAuthNativeExchangeMFA(t *testing.T) {
	calls := 0
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Wmind-Client") != "desktop" || r.Header.Get("Cookie") != "" || r.Header.Get("Origin") != "" {
			t.Error("bad request boundary")
		}
		var req map[string]string
		_ = json.NewDecoder(r.Body).Decode(&req)
		if r.URL.Path != oauthRoot+"native/exchange" || req["verifier"] != "synthetic" || req["attemptId"] != "stub-attempt-id" {
			t.Error("wrong pairing request")
		}
		calls++
		if calls == 1 {
			_, _ = w.Write([]byte(`{"data":{"status":"mfa"}}`))
			return
		}
		if req["code"] != "123456" {
			t.Error("missing MFA code")
		}
		_, _ = w.Write([]byte(`{"data":{"status":"success","session":{"accessToken":"synthetic-access","refreshToken":"synthetic-refresh","user":{"uid":"fixture","email":"fixture@example.test"}}}}`))
	}))
	defer server.Close()
	c, err := New(server.URL, Session{})
	if err != nil {
		t.Fatal(err)
	}
	c.http = server.Client()
	a := &OAuthAttempt{client: c, verifier: "synthetic", attempt: "stub-attempt-id", expiration: time.Now().Add(time.Minute)}
	if _, _, err := a.Finish(context.Background(), "123456"); err == nil {
		t.Fatal("premature MFA code accepted")
	}
	if status, _, err := a.Finish(context.Background(), ""); err != nil || status != "mfa" {
		t.Fatalf("mfa %v %s", err, status)
	}
	if status, client, err := a.Finish(context.Background(), "123456"); err != nil || status != "success" || client.Session().UserUID != "fixture" {
		t.Fatalf("finish %v %s", err, status)
	}
}

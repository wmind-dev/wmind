package remoteproxy

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/woliubang256/wmind/backend/desktop/internal/cloud"
)

func TestProxyUsesNativeHeaderAndAdoptsSessionReplacement(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Wmind-Client") != "desktop" || r.Header.Get("Cookie") != "" {
			t.Error("proxy did not select native credential mode")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":{"accessToken":"new-access","refreshToken":"new-refresh","refreshExpiresAt":"2030-01-01T00:00:00Z","user":{"uid":"u"}}}`)
	}))
	defer upstream.Close()
	client, err := cloud.New(upstream.URL, cloud.Session{AccessToken: "old-access", RefreshToken: "old-refresh"})
	if err != nil {
		t.Fatal(err)
	}
	saved := ""
	client.SetSessionSaver(func(s cloud.Session) error { saved = s.RefreshToken; return nil })
	proxy, err := Handler(client, upstream.URL, Prefix, "/api/v1", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, Prefix+"users/me/password", strings.NewReader(`{}`))
	rec := httptest.NewRecorder()
	proxy.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || client.Session().AccessToken != "new-access" || client.Session().RefreshToken != "new-refresh" || saved != "new-refresh" {
		t.Fatalf("session replacement not adopted: status=%d session=%+v saved=%q", rec.Code, client.Session(), saved)
	}
	if strings.Contains(rec.Body.String(), "new-refresh") || strings.Contains(rec.Body.String(), "refreshExpiresAt") {
		t.Fatalf("native session credentials leaked to WebView: %s", rec.Body.String())
	}
}

func TestAIProxyPreservesLargeBodyAndBlocksOversizeOrRedirect(t *testing.T) {
	const size = 5 << 20
	calls := 0
	redirect := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/api/v1/ai/generate" || r.Header.Get("Cookie") != "" ||
			r.Header.Get("Authorization") != "Bearer remote-token" || r.Header.Get(AIScopeHeader) != "" {
			t.Error("wrong AI endpoint or unexpected local credentials")
		}
		n, err := io.Copy(io.Discard, r.Body)
		if err != nil || n != size {
			t.Fatalf("whole AI request required: %d %v", n, err)
		}
		if redirect {
			http.Redirect(w, r, "https://unexpected.invalid", http.StatusTemporaryRedirect)
		}
	}))
	defer upstream.Close()
	client, err := cloud.New(upstream.URL, cloud.Session{AccessToken: "remote-token"})
	if err != nil {
		t.Fatal(err)
	}
	proxy, err := Handler(client, upstream.URL, Prefix, "/api/v1", nil)
	if err != nil {
		t.Fatal(err)
	}
	send := func(n int) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, Prefix+"ai/generate", strings.NewReader(strings.Repeat("x", n)))
		req.Header.Set("Cookie", "wmind_desktop=local-cookie")
		req.Header.Set("Authorization", "Bearer local-token")
		req.Header.Set(AIScopeHeader, "private-local-context")
		rec := httptest.NewRecorder()
		proxy.ServeHTTP(rec, req)
		return rec
	}
	if got := send(size); got.Code != http.StatusOK || calls != 1 {
		t.Fatalf("large request: status=%d upstream calls=%d", got.Code, calls)
	}
	if got := send((12 << 20) + 1); got.Code != http.StatusRequestEntityTooLarge || calls != 1 {
		t.Fatalf("oversize request leaked upstream: status=%d upstream calls=%d", got.Code, calls)
	}
	redirect = true
	if got := send(size); got.Code != http.StatusBadGateway || got.Header().Get("Location") != "" || calls != 2 {
		t.Fatalf("redirect not blocked: status=%d upstream calls=%d", got.Code, calls)
	}
}

package httpapi_test

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/pquerna/otp/totp"
)

type googleFixtureTransport func(*http.Request) (*http.Response, error)

func (f googleFixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGoogleWebOAuthRoute(t *testing.T) {
	const origin = "https://wmind.example"
	const prefix = "/api/v1/auth/oauth/google"
	const adminConfig = "/api/v1/admin/oauth/google"
	s := newAuthTestServerWithOAuth(t, origin)
	token := s.loginAs(testAdminEmail, testAdminPassword)
	do := func(method, path string, body any, bearer, source string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		var raw []byte
		if body != nil {
			raw, _ = json.Marshal(body)
		}
		r := httptest.NewRequest(method, origin+path, bytes.NewReader(raw))
		r.Header.Set("Content-Type", "application/json")
		if source != "" {
			r.Header.Set("Origin", source)
		}
		if bearer != "" {
			r.Header.Set("Authorization", "Bearer "+bearer)
		}
		for _, c := range cookies {
			r.AddCookie(c)
		}
		out := httptest.NewRecorder()
		s.router.ServeHTTP(out, r)
		return out
	}
	want := func(r *httptest.ResponseRecorder, code int) {
		t.Helper()
		if r.Code != code {
			t.Fatalf("expected %d got %d: %s", code, r.Code, r.Body.String())
		}
	}
	data := func(r *httptest.ResponseRecorder) map[string]any {
		t.Helper()
		var v struct{ Data map[string]any }
		if err := json.Unmarshal(r.Body.Bytes(), &v); err != nil {
			t.Fatal(err)
		}
		return v.Data
	}
	cfg := map[string]any{"enabled": true, "clientId": "fixture", "secret": "fixture-only-value"}
	if data(do("GET", prefix, nil, "", ""))["available"] != false {
		t.Fatal("enabled by default")
	}
	want(do("PUT", adminConfig, cfg, "", origin), 401)
	want(do("PUT", adminConfig, cfg, token, "https://other.example"), 403)
	out := do("PUT", adminConfig, cfg, token, origin)
	want(out, 200)
	if strings.Contains(out.Body.String(), "fixture-only-value") {
		t.Fatal("secret exposed")
	}
	var stored string
	if err := s.db.QueryRow("SELECT value FROM settings WHERE key='auth.google_oauth_private'").Scan(&stored); err != nil || strings.Contains(stored, "fixture-only-value") {
		t.Fatal("secret not encrypted")
	}
	if data(out)["available"] != true || data(out)["callback"] != origin+prefix+"/callback" {
		t.Fatal("invalid config view")
	}
	if data(do("GET", prefix, nil, "", ""))["available"] != true {
		t.Fatal("enabled provider missing")
	}
	if strings.Contains(do("GET", "/api/v1/admin/settings", nil, token, "").Body.String(), "fixture-only-value") {
		t.Fatal("secret leaked by general config")
	}
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	var nonce string
	var exchanges int
	http.DefaultTransport = googleFixtureTransport(func(r *http.Request) (*http.Response, error) {
		var body []byte
		if r.URL.Hostname() == "127.0.0.1" {
			return old.RoundTrip(r)
		}
		switch r.URL.String() {
		case "https://oauth2.googleapis.com/token":
			exchanges++
			if err := r.ParseForm(); err != nil || r.Form.Get("redirect_uri") != origin+prefix+"/callback" || len(r.Form.Get("code_verifier")) != 43 {
				t.Fatal("invalid provider exchange")
			}
			j := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"iss": "https://accounts.google.com", "aud": "fixture", "sub": "subject", "nonce": nonce,
				"iat": time.Now().Unix(), "exp": time.Now().Add(time.Minute).Unix()})
			j.Header["kid"] = "local"
			raw, err := j.SignedString(key)
			if err != nil {
				t.Fatal(err)
			}
			body, _ = json.Marshal(map[string]string{"id_token": raw})
		case "https://www.googleapis.com/oauth2/v3/certs":
			body, _ = json.Marshal(map[string]any{"keys": []map[string]string{{"kid": "local", "kty": "RSA", "alg": "RS256", "use": "sig", "n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()), "e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes())}}})
		default:
			t.Fatalf("unexpected external request %s", r.URL.Host)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(string(body)))}, nil
	})
	step := func(reply *httptest.ResponseRecorder) (string, *http.Cookie) {
		t.Helper()
		want(reply, 200)
		redirect, ok := data(reply)["location"].(string)
		u, err := url.Parse(redirect)
		if !ok || err != nil || u.Host != "accounts.google.com" {
			t.Fatal("wrong provider redirect")
		}
		nonce = u.Query().Get("nonce")
		cookies := reply.Result().Cookies()
		if len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].Path != "/" || cookies[0].Domain != "" {
			t.Fatal("invalid browser cookie")
		}
		return prefix + "/callback?state=" + url.QueryEscape(u.Query().Get("state")) + "&code=fixture-code&next=https://other.example", cookies[0]
	}
	start, cookie := step(do("POST", prefix+"/start", struct{}{}, "", origin))
	out = do("GET", start, nil, "", "", cookie)
	want(out, 303)
	if out.Header().Get("Location") != "/login?google=failed" {
		t.Fatal("unbound login accepted")
	}
	payload := s.encryptedLogin(testAdminEmail, testAdminPassword)
	start, cookie = step(do("POST", prefix+"/bind", payload, token, origin))
	out = do("GET", start, nil, "", "", cookie)
	want(out, 303)
	if out.Header().Get("Location") != "/" {
		t.Fatalf("binding not completed: %s", out.Header().Get("Location"))
	}
	if data(do("GET", prefix+"/binding", nil, token, ""))["bound"] != true {
		t.Fatal("binding status missing")
	}
	start, cookie = step(do("POST", prefix+"/start", struct{}{}, "", origin))
	out = do("GET", start, nil, "", "", cookie)
	want(out, 303)
	if out.Header().Get("Location") != "/" {
		t.Fatal("login not completed")
	}
	found := false
	for _, c := range out.Result().Cookies() {
		if c.Name == "wmind_refresh" {
			found = c.HttpOnly && c.Secure && c.Value != ""
		}
	}
	if !found {
		t.Fatal("no regular secure Wmind session")
	}
	before := exchanges
	out = do("GET", start, nil, "", "", cookie)
	if out.Header().Get("Location") != "/login?google=failed" || before != exchanges {
		t.Fatal("replay reached provider")
	}
	setup := do("POST", "/api/v1/auth/2fa/setup", map[string]string{"password": testAdminPassword}, token, origin)
	want(setup, 200)
	factor, _ := totp.GenerateCode(data(setup)["secret"].(string), time.Now())
	withMFA := do("POST", "/api/v1/auth/2fa/enable", map[string]string{"password": testAdminPassword, "code": factor}, token, origin)
	want(withMFA, 200)
	recovery := data(withMFA)["recoveryCodes"].([]any)
	token = data(withMFA)["session"].(map[string]any)["accessToken"].(string)
	start, cookie = step(do("POST", prefix+"/start", struct{}{}, "", origin))
	out = do("GET", start, nil, "", "", cookie)
	if out.Header().Get("Location") != "/login?google=mfa" {
		t.Fatal("missing OAuth MFA")
	}
	var proof *http.Cookie
	for _, c := range out.Result().Cookies() {
		if c.Name == "wmind_refresh" {
			t.Fatal("MFA bypass")
		}
		if c.Name == "__Host-wmind_google_factor" {
			proof = c
		}
	}
	if proof == nil || !proof.Secure || !proof.HttpOnly {
		t.Fatal("MFA cookie missing")
	}
	resp := do("POST", prefix+"/verify", map[string]any{"code": recovery[0]}, "", origin, proof)
	want(resp, 200)
	if data(resp)["accessToken"] == nil {
		t.Fatal("MFA did not start ordinary session")
	}
	want(do("POST", prefix+"/verify", map[string]any{"code": recovery[0]}, "", origin, proof), 422)
	start, cookie = step(do("POST", prefix+"/start", struct{}{}, "", origin))
	pending := do("GET", start, nil, "", "", cookie)
	var pendingProof *http.Cookie
	for _, c := range pending.Result().Cookies() {
		if c.Name == "__Host-wmind_google_factor" {
			pendingProof = c
		}
	}
	if pendingProof == nil {
		t.Fatal("expected pending OAuth challenge")
	}
	payload = s.encryptedLogin(testAdminEmail, testAdminPassword)
	encoded, _ := json.Marshal(payload)
	var req map[string]any
	_ = json.Unmarshal(encoded, &req)
	req["code"] = recovery[1]
	want(do("POST", prefix+"/unbind", req, token, origin), 200)
	want(do("POST", prefix+"/verify", map[string]any{"code": recovery[2]}, "", origin, pendingProof), 422)
	if data(do("GET", prefix+"/binding", nil, token, ""))["bound"] != false {
		t.Fatal("unlink not reflected")
	}
	start, cookie = step(do("POST", prefix+"/start", struct{}{}, "", origin))
	before = exchanges
	want(do("PUT", adminConfig, map[string]any{"enabled": false, "clientId": "fixture"}, token, origin), 200)
	out = do("GET", start, nil, "", "", cookie)
	if out.Header().Get("Location") != "/login?google=failed" || before != exchanges {
		t.Fatal("disabled provider reached exchange")
	}
}

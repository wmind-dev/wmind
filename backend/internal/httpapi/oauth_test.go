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

func TestLinuxDOConfidentialWebOAuth(t *testing.T) {
	const origin = "https://wmind.example"
	const prefix = "/api/v1/auth/oauth/linuxdo"
	s := newAuthTestServerWithOAuth(t, origin)
	token := s.loginAs(testAdminEmail, testAdminPassword)
	do := func(method, path, bearer string, body any, cookie *http.Cookie) (*httptest.ResponseRecorder, map[string]any) {
		t.Helper()
		var raw []byte
		if body != nil {
			raw, _ = json.Marshal(body)
		}
		req := httptest.NewRequest(method, origin+path, bytes.NewReader(raw))
		req.Header.Set("Origin", origin)
		req.Header.Set("Content-Type", "application/json")
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		out := httptest.NewRecorder()
		s.router.ServeHTTP(out, req)
		var v struct{ Data map[string]any }
		_ = json.Unmarshal(out.Body.Bytes(), &v)
		return out, v.Data
	}
	_, unavailable := do("GET", prefix, "", nil, nil)
	if unavailable["available"] != false || unavailable["nativeAvailable"] != false {
		t.Fatal("Linux DO was not disabled by default")
	}
	adminCfg := map[string]any{"enabled": true, "clientId": "ld-fixture", "secret": "fixture-only"}
	cfg, data := do("PUT", "/api/v1/admin/oauth/linuxdo", token, adminCfg, nil)
	if cfg.Code != 200 || data["callback"] != origin+prefix+"/callback" || strings.Contains(cfg.Body.String(), "fixture-only") {
		t.Fatalf("config error %d", cfg.Code)
	}
	_, google := do("GET", "/api/v1/auth/oauth/google", "", nil, nil)
	if google["available"] != false {
		t.Fatal("Linux DO configuration also enabled Google")
	}

	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	active := true
	calls := 0
	http.DefaultTransport = googleFixtureTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Hostname() == "127.0.0.1" {
			return old.RoundTrip(r)
		}
		var body string
		switch r.URL.String() {
		case "https://connect.linux.do/oauth2/token":
			calls++
			if err := r.ParseForm(); err != nil || r.Method != "POST" || r.Form.Get("client_secret") != "fixture-only" ||
				r.Form.Get("client_id") != "ld-fixture" || r.Form.Get("redirect_uri") != origin+prefix+"/callback" ||
				r.Form.Has("code_verifier") || r.URL.RawQuery != "" {
				t.Fatal("incorrect confidential exchange")
			}
			body = `{"access_token":"fixture-access-token","token_type":"Bearer"}`
		case "https://connect.linux.do/api/user":
			if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer fixture-access-token" {
				t.Fatal("userinfo missing token")
			}
			if active {
				body = `{"id":42,"active":true,"username":"renamable","email":"admin@example.com","api_key":"must-not-be-stored"}`
			} else {
				body = `{"id":42,"active":false}`
			}
		default:
			t.Fatalf("unexpected endpoint %s", r.URL.Host)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	start := func(action, auth string, body any) (string, *http.Cookie) {
		t.Helper()
		reply, data := do("POST", prefix+action, auth, body, nil)
		if reply.Code != 200 {
			t.Fatalf("start %d: %s", reply.Code, reply.Body.String())
		}
		u, err := url.Parse(data["location"].(string))
		if err != nil || u.Scheme != "https" || u.Host != "connect.linux.do" || u.Path != "/oauth2/authorize" || u.Query().Get("scope") != "user" || u.Query().Has("code_challenge") {
			t.Fatal("incorrect Linux DO authorization endpoint")
		}
		c := reply.Result().Cookies()[0]
		if c.Name != "__Host-wmind_linuxdo_attempt" || !c.Secure || !c.HttpOnly {
			t.Fatal("cookie is not provider isolated")
		}
		return prefix + "/callback?state=" + u.Query().Get("state") + "&code=fake-code&next=https://untrusted.example", c
	}
	path, c := start("/start", "", struct{}{})
	unbound, _ := do("GET", path, "", nil, c)
	if unbound.Header().Get("Location") != "/login?linuxdo=failed" {
		t.Fatal("unbound login matched local user email")
	}
	path, c = start("/bind", token, s.encryptedLogin(testAdminEmail, testAdminPassword))
	before := calls
	swap, _ := do("GET", strings.Replace(path, "/linuxdo", "/google", 1), "", nil, c)
	if swap.Header().Get("Location") != "/login?google=failed" || calls != before {
		t.Fatal("cross-provider callback advanced")
	}
	bind, _ := do("GET", path, "", nil, c)
	if bind.Header().Get("Location") != "/" {
		t.Fatal("binding rejected")
	}
	var subject string
	if err := s.db.QueryRow("SELECT subject FROM oauth_identities WHERE provider='linuxdo'").Scan(&subject); err != nil || subject != "42" {
		t.Fatalf("unstable or no provider ID: %q %v", subject, err)
	}
	active = false
	path, c = start("/start", "", struct{}{})
	disabledUser, _ := do("GET", path, "", nil, c)
	if disabledUser.Header().Get("Location") != "/login?linuxdo=failed" {
		t.Fatal("inactive Linux DO profile accepted")
	}
	active = true
	path, c = start("/start", "", struct{}{})
	ok, _ := do("GET", path, "", nil, c)
	if ok.Header().Get("Location") != "/" {
		t.Fatal("linked login failed")
	}
	found := false
	for _, c := range ok.Result().Cookies() {
		if c.Name == "wmind_refresh" {
			found = c.Secure && c.HttpOnly && c.Value != ""
		}
	}
	if !found {
		t.Fatal("missing regular Wmind Web session")
	}
	before = calls
	replay, _ := do("GET", path, "", nil, c)
	if replay.Header().Get("Location") != "/login?linuxdo=failed" || calls != before {
		t.Fatal("replay reached provider")
	}
}

package httpapi_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
	"github.com/woliubang256/wmind/backend/internal/oauth"
)

func TestLinuxDONativePairingAndBackchannelMFA(t *testing.T) {
	const origin = "https://wmind.example"
	const prefix = "/api/v1/auth/oauth/native/"
	const provider = "/api/v1/auth/oauth/linuxdo"
	s := newAuthTestServerWithOAuth(t, origin)
	token := s.loginAs(testAdminEmail, testAdminPassword)
	call := func(method, path, platform, bearer string, body any, form url.Values, cookie *http.Cookie) *httptest.ResponseRecorder {
		var raw []byte
		if body != nil {
			raw, _ = json.Marshal(body)
		}
		if form != nil {
			raw = []byte(form.Encode())
		}
		req := httptest.NewRequest(method, origin+path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		if platform != "" {
			req.Header.Set("X-Wmind-Client", platform)
		} else if method != "GET" {
			req.Header.Set("Origin", origin)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		if form != nil {
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		out := httptest.NewRecorder()
		s.router.ServeHTTP(out, req)
		return out
	}
	body := func(out *httptest.ResponseRecorder, want int) map[string]any {
		t.Helper()
		if out.Code != want {
			t.Fatalf("HTTP %d, want %d: %s", out.Code, want, out.Body.String())
		}
		var result struct{ Data map[string]any }
		_ = json.Unmarshal(out.Body.Bytes(), &result)
		return result.Data
	}
	body(call("PUT", "/api/v1/admin/oauth/linuxdo", "", token, map[string]any{"enabled": true, "clientId": "fixture", "secret": "server-only"}, nil, nil), 200)
	if cap := body(call("GET", provider, "", "", nil, nil, nil), 200); cap["nativeAvailable"] != true {
		t.Fatalf("native capability missing: %v", cap)
	}
	if _, err := s.db.Exec("INSERT INTO oauth_identities (provider,client_id,subject,user_id) SELECT 'linuxdo','fixture','42',id FROM users WHERE email=?", testAdminEmail); err != nil {
		t.Fatal(err)
	}
	security := body(call("POST", "/api/v1/auth/2fa/setup", "", token, map[string]string{"password": testAdminPassword}, nil, nil), 200)
	code, _ := totp.GenerateCode(security["secret"].(string), time.Now())
	enabled := body(call("POST", "/api/v1/auth/2fa/enable", "", token, map[string]string{"password": testAdminPassword, "code": code}, nil, nil), 200)
	recovery := enabled["recoveryCodes"].([]any)[0].(string)
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = googleFixtureTransport(func(r *http.Request) (*http.Response, error) {
		var payload string
		switch r.URL.String() {
		case "https://connect.linux.do/oauth2/token":
			payload = `{"access_token":"local-only","token_type":"Bearer"}`
		case "https://connect.linux.do/api/user":
			if r.Header.Get("Authorization") != "Bearer local-only" {
				t.Fatal("missing fixture bearer")
			}
			payload = `{"id":42,"active":true}`
		default:
			t.Fatalf("unexpected network target %q", r.URL.Host)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(payload))}, nil
	})

	verifier := oauth.RelayRandom()
	startBody := map[string]string{"provider": "linuxdo", "platform": "mobile", "challenge": oauth.RelayProof(verifier)}
	body(call("POST", prefix+"start", "", "", startBody, nil, nil), 403)
	start := body(call("POST", prefix+"start", "mobile", "", startBody, nil, nil), 200)
	id, pair := start["attemptId"].(string), start["userCode"].(string)
	link := start["authorizationUrl"].(string)
	if !oauth.ValidPair(pair) || link != origin+prefix+"open?attempt="+id || strings.Contains(link, pair) {
		t.Fatal("pairing proof leaked or bad open URL")
	}
	params := func(proof, code string) map[string]string {
		return map[string]string{"attemptId": id, "verifier": proof, "code": code}
	}
	exchange := func(client, proof, code string) *httptest.ResponseRecorder {
		return call("POST", prefix+"exchange", client, "", params(proof, code), nil, nil)
	}
	if reply := body(exchange("mobile", verifier, ""), 200); reply["status"] != "pending" || reply["session"] != nil {
		t.Fatalf("premature exchange: %v", reply)
	}
	body(exchange("desktop", verifier, ""), 401)
	body(exchange("mobile", oauth.RelayRandom(), ""), 401)
	open := call("GET", prefix+"open?attempt="+id, "", "", nil, nil, nil)
	body(open, 200)
	pairCookie := open.Result().Cookies()[0]
	if !pairCookie.Secure || !pairCookie.HttpOnly || strings.Contains(open.Body.String(), pair) {
		t.Fatal("opening URL exposed pairing")
	}
	form := url.Values{"attempt": {id}, "code": {"AAAAAAAA"}}
	if pair == "AAAAAAAA" {
		form.Set("code", "BBBBBBBB")
	}
	body(call("POST", prefix+"open", "", "", nil, form, pairCookie), 403)
	form.Set("code", pair)
	browser := call("POST", prefix+"open", "", "", nil, form, pairCookie)
	body(browser, 303)
	leave, err := url.Parse(browser.Header().Get("Location"))
	if err != nil || leave.Host != "connect.linux.do" || leave.Query().Has("code_challenge") {
		t.Fatal("unexpected Linux DO authorize handoff")
	}
	callback := call("GET", provider+"/callback?state="+leave.Query().Get("state")+"&code=fixture-code", "", "", nil, nil, pairCookie)
	body(callback, 200)
	for _, c := range callback.Result().Cookies() {
		if c.Name == "wmind_refresh" || c.Name == "wmind_media" {
			t.Fatal("callback leaked a Wmind session to browser")
		}
	}
	if reply := body(exchange("mobile", verifier, ""), 200); reply["status"] != "mfa" || reply["session"] != nil {
		t.Fatalf("missing original MFA after provider approval: %v", reply)
	}
	body(exchange("mobile", verifier, "invalid-code"), 422)
	var wins atomic.Int32
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			out := exchange("mobile", verifier, recovery)
			if out.Code != 200 {
				if out.Code != 401 {
					t.Errorf("replay status %d", out.Code)
				}
				return
			}
			reply := body(out, 200)
			auth, ok := reply["session"].(map[string]any)
			if !ok || reply["status"] != "success" || auth["accessToken"] == nil || auth["refreshToken"] == nil {
				t.Errorf("not a native session")
				return
			}
			if len(out.Result().Cookies()) != 0 {
				t.Error("native exchange set browser credentials")
			}
			wins.Add(1)
		})
	}
	wg.Wait()
	if wins.Load() != 1 {
		t.Fatalf("issued %d native sessions", wins.Load())
	}
	body(exchange("mobile", verifier, recovery), 401)
}

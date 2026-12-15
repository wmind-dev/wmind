package oauth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGoogleAuthorizeAndSignedExchange(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	value := strings.Repeat("a", 43)
	g := Google{ClientID: "fixture", ClientSecret: "fixture-secret", Origin: "https://wmind.example"}
	a, err := g.Authorize(value, value, value)
	u, _ := url.Parse(a)
	if err != nil || u.Host != "accounts.google.com" || u.Query().Get("code_challenge_method") != "S256" ||
		u.Query().Get("code_challenge") == value || u.Query().Has("client_secret") {
		t.Fatalf("invalid authorize URL: %v", err)
	}
	claims := jwt.MapClaims{"sub": "subject-1", "iss": googleIssuer, "aud": g.ClientID, "iat": time.Now().Unix(),
		"exp": time.Now().Add(time.Minute).Unix(), "nonce": value}
	run := func(want bool) {
		t.Helper()
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
		tok.Header["kid"] = "fixture-key"
		raw, err := tok.SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		g.transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			var body []byte
			switch r.URL.String() {
			case googleToken:
				if err := r.ParseForm(); err != nil || r.Form.Get("code_verifier") != value ||
					r.Form.Get("redirect_uri") != "https://wmind.example"+callbackPath {
					t.Fatal("incorrect token request")
				}
				body, _ = json.Marshal(map[string]string{"id_token": raw})
			case googleKeys:
				body, _ = json.Marshal(map[string]any{"keys": []map[string]string{{"kid": "fixture-key", "kty": "RSA", "alg": "RS256", "use": "sig",
					"n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
					"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes())}}})
			default:
				t.Fatal("unexpected provider endpoint")
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(body))), Header: http.Header{}}, nil
		})
		got, err := g.Exchange(context.Background(), "fixture-code", value, value)
		if want && (err != nil || got != "subject-1") || !want && (err == nil || got != "") {
			t.Fatalf("got %q %v", got, err)
		}
	}
	run(true)
	for name, invalid := range map[string]any{"nonce": "wrong", "iss": "https://not-google.example", "aud": "wrong", "exp": time.Now().Add(-time.Hour).Unix()} {
		t.Run(name, func(t *testing.T) { saved := claims[name]; claims[name] = invalid; run(false); claims[name] = saved })
	}
	for _, origin := range []string{"http://wmind.example", "https://wmind.example/other", "https://user@wmind.example", "https://wmind.example?next=example"} {
		g.Origin = origin
		if _, err := g.Authorize(value, value, value); err == nil {
			t.Errorf("accepted invalid origin %q", origin)
		}
	}
}

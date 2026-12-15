// Package oauth holds provider verification; it does not issue Wmind sessions.
package oauth

import (
	"context"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

var ErrUnavailable = errors.New("OAuth provider unavailable")
var ErrIdentity = errors.New("OAuth identity verification failed")

const googleIssuer = "https://accounts.google.com"
const googleKeys = "https://www.googleapis.com/oauth2/v3/certs"
const googleToken = "https://oauth2.googleapis.com/token"
const callbackPath = "/api/v1/auth/oauth/google/callback"

type Google struct {
	Provider     string
	ClientID     string
	ClientSecret string
	Revision     string
	// Origin is a configured, exact public HTTPS origin; never derive it from
	// Host, X-Forwarded-Host, or any redirect supplied by the browser.
	Origin    string
	transport http.RoundTripper
}

func (g Google) redirect() (string, error) {
	u, err := url.Parse(g.Origin)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" ||
		u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.Path != "" ||
		u.String() != g.Origin || strings.ContainsAny(g.Origin, "#\\\t\r\n ") ||
		g.ClientID == "" || g.ClientSecret == "" {
		return "", ErrUnavailable
	}
	switch g.Name() {
	case "google":
		return g.Origin + callbackPath, nil
	case "linuxdo":
		return g.Origin + "/api/v1/auth/oauth/linuxdo/callback", nil
	default:
		return "", ErrUnavailable
	}
}

func (g Google) Name() string {
	if g.Provider == "" {
		return "google"
	}
	return g.Provider
}
func opaque(input string) bool {
	if len(input) < 43 || len(input) > 128 {
		return false
	}
	for _, c := range input {
		if !strings.ContainsRune("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~", c) {
			return false
		}
	}
	return true
}

func (g Google) Authorize(state, nonce, verifier string) (string, error) {
	redirect, err := g.redirect()
	if err != nil {
		return "", err
	}
	if !opaque(state) || !opaque(nonce) || !opaque(verifier) {
		return "", ErrIdentity
	}
	if g.Name() == "linuxdo" {
		q := url.Values{"client_id": {g.ClientID}, "redirect_uri": {redirect}, "response_type": {"code"}, "scope": {"user"}, "state": {state}}
		return linuxAuthorize + "?" + q.Encode(), nil
	}
	hash := sha256.Sum256([]byte(verifier))
	q := url.Values{"client_id": {g.ClientID}, "redirect_uri": {redirect},
		"response_type": {"code"}, "scope": {"openid"}, "state": {state}, "nonce": {nonce},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(hash[:])}, "code_challenge_method": {"S256"}}
	return googleIssuer + "/o/oauth2/v2/auth?" + q.Encode(), nil
}

type googleClaims struct {
	jwt.RegisteredClaims
	Nonce           string `json:"nonce"`
	AuthorizedParty string `json:"azp"`
}

func (g Google) Exchange(ctx context.Context, code, nonce, verifier string) (string, error) {
	redirect, err := g.redirect()
	if err != nil {
		return "", err
	}
	if !opaque(nonce) || !opaque(verifier) || len(code) == 0 || len(code) > 2048 {
		return "", ErrIdentity
	}
	form := url.Values{"grant_type": {"authorization_code"}, "client_id": {g.ClientID},
		"client_secret": {g.ClientSecret}, "redirect_uri": {redirect}, "code": {code}, "code_verifier": {verifier}}
	if g.Name() == "linuxdo" {
		form.Del("code_verifier") // Provider docs do not assert vendor PKCE support.
		return g.linuxSubject(ctx, form)
	}
	var result struct {
		IDToken string `json:"id_token"`
	}
	if err := g.request(ctx, googleToken, form, &result); err != nil {
		return "", err
	}
	var claims googleClaims
	_, err = jwt.ParseWithClaims(result.IDToken, &claims, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		if kid == "" || len(kid) > 128 {
			return nil, ErrIdentity
		}
		return g.key(ctx, kid)
	}, jwt.WithValidMethods([]string{"RS256"}), jwt.WithAudience(g.ClientID),
		jwt.WithIssuer(googleIssuer), jwt.WithExpirationRequired(), jwt.WithIssuedAt(), jwt.WithLeeway(30*time.Second))
	if err != nil || claims.Subject == "" || len(claims.Subject) > 255 || claims.IssuedAt == nil ||
		subtle.ConstantTimeCompare([]byte(claims.Nonce), []byte(nonce)) != 1 ||
		(claims.AuthorizedParty != "" && claims.AuthorizedParty != g.ClientID) ||
		(len(claims.Audience) != 1 && claims.AuthorizedParty != g.ClientID) {
		return "", ErrIdentity
	}
	return claims.Subject, nil
}

func (g Google) request(ctx context.Context, endpoint string, form url.Values, out any) error {
	return g.requestWithBearer(ctx, endpoint, form, "", out)
}
func (g Google) requestWithBearer(ctx context.Context, endpoint string, form url.Values, bearer string, out any) error {
	method := http.MethodGet
	var body io.Reader
	if form != nil {
		method = http.MethodPost
		body = strings.NewReader(form.Encode())
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return ErrUnavailable
	}
	if form != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	client := http.Client{Transport: g.transport, Timeout: 8 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return ErrUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ErrIdentity
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 65537))
	if err != nil || len(raw) > 65536 || json.Unmarshal(raw, out) != nil {
		return ErrIdentity
	}
	return nil
}

func (g Google) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	var data struct {
		Keys []struct{ Kid, Kty, Alg, Use, N, E string }
	}
	if err := g.request(ctx, googleKeys, nil, &data); err != nil {
		return nil, err
	}
	var key *rsa.PublicKey
	for _, k := range data.Keys {
		if k.Kid != kid {
			continue
		}
		if key != nil || k.Kty != "RSA" || k.Alg != "RS256" || k.Use != "sig" {
			return nil, ErrIdentity
		}
		n, ne := base64.RawURLEncoding.DecodeString(k.N)
		e, ee := base64.RawURLEncoding.DecodeString(k.E)
		if ne != nil || ee != nil || len(n) < 256 || len(n) > 512 || len(e) == 0 || len(e) > 4 {
			return nil, ErrIdentity
		}
		exponent := new(big.Int).SetBytes(e).Int64()
		modulus := new(big.Int).SetBytes(n)
		if exponent < 3 || exponent > 2147483647 || exponent%2 == 0 || modulus.BitLen() < 2048 {
			return nil, ErrIdentity
		}
		key = &rsa.PublicKey{N: modulus, E: int(exponent)}
	}
	if key == nil {
		return nil, ErrIdentity
	}
	return key, nil
}

// ConfigIdentity invalidates in-flight attempts when a credential or origin
// changes; it is not exposed in the public provider listing.
func (g Google) ConfigIdentity() (string, error) {
	if _, err := g.redirect(); err != nil {
		return "", err
	}
	encoded, _ := json.Marshal([]string{g.Name(), g.ClientID, g.ClientSecret, g.Origin, g.Revision})
	digest := sha256.Sum256(encoded)
	return base64.RawURLEncoding.EncodeToString(digest[:]), nil
}

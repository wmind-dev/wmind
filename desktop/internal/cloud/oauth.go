package cloud

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const oauthRoot = "/api/v1/auth/oauth/"
const oauthOpenPath = oauthRoot + "native/open"

var oauthID = regexp.MustCompile(`^[A-Za-z0-9_-]{16,120}$`)
var oauthCode = regexp.MustCompile(`^[A-Z2-7]{8}$`)
var errOAuth = errors.New("cloud: OAuth pairing unavailable")

func oauthClient(raw string) (*Client, error) {
	raw = strings.TrimSpace(raw)
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" ||
		u.RawQuery != "" || u.ForceQuery || u.RawPath != "" || (u.Path != "" && u.Path != "/") {
		return nil, errOAuth
	}
	return New("https://"+u.Host, Session{})
}
func providerOK(provider string) bool { return provider == "google" || provider == "linuxdo" }

func (c *Client) oauthAvailable(ctx context.Context, provider string) bool {
	if !providerOK(provider) {
		return false
	}
	var data struct {
		Available       bool `json:"available"`
		NativeAvailable bool `json:"nativeAvailable"`
	}
	status, _, err := c.send(ctx, http.MethodGet, oauthRoot+provider, nil, &data, "")
	return err == nil && status == 200 && data.Available && data.NativeAvailable
}
func OAuthProviders(ctx context.Context, server string) []string {
	found := []string{}
	c, err := oauthClient(server)
	if err != nil {
		return found
	}
	for _, name := range []string{"google", "linuxdo"} {
		if c.oauthAvailable(ctx, name) {
			found = append(found, name)
		}
	}
	return found
}

type OAuthAttempt struct {
	client                     *Client
	verifier, attempt, openURL string
	expiration                 time.Time
	mfa                        bool
}

func validOAuthOpen(base, location, id string) bool {
	if !oauthID.MatchString(id) || len(location) > 4096 {
		return false
	}
	u, err := url.Parse(location)
	return err == nil && u.Scheme == "https" && u.User == nil && u.RawPath == "" && u.Fragment == "" &&
		"https://"+u.Host == base && u.Path == oauthOpenPath && u.RawQuery == "attempt="+id
}
func BeginOAuth(ctx context.Context, server, provider string) (*OAuthAttempt, string, error) {
	c, err := oauthClient(server)
	if err != nil || !c.oauthAvailable(ctx, provider) {
		return nil, "", errOAuth
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, "", errOAuth
	}
	verifier := base64.RawURLEncoding.EncodeToString(b)
	hash := sha256.Sum256([]byte(verifier))
	var res struct {
		AttemptID        string `json:"attemptId"`
		AuthorizationURL string `json:"authorizationUrl"`
		UserCode         string `json:"userCode"`
		ExpiresIn        int    `json:"expiresIn"`
	}
	code, _, err := c.send(ctx, http.MethodPost, oauthRoot+"native/start", map[string]string{
		"provider": provider, "platform": "desktop", "challenge": base64.RawURLEncoding.EncodeToString(hash[:]),
	}, &res, "")
	if err != nil || code != 200 || !validOAuthOpen(c.baseURL, res.AuthorizationURL, res.AttemptID) || !oauthCode.MatchString(res.UserCode) || res.ExpiresIn != 300 {
		return nil, "", errOAuth
	}
	return &OAuthAttempt{client: c, verifier: verifier, attempt: res.AttemptID, openURL: res.AuthorizationURL, expiration: time.Now().Add(5 * time.Minute)}, res.UserCode, nil
}
func (a *OAuthAttempt) OpenURL() (string, error) {
	if time.Now().After(a.expiration) || !validOAuthOpen(a.client.baseURL, a.openURL, a.attempt) {
		return "", errOAuth
	}
	return a.openURL, nil
}
func (a *OAuthAttempt) Finish(ctx context.Context, factor string) (string, *Client, error) {
	if time.Now().After(a.expiration) || len(factor) > 80 || (factor != "" && !a.mfa) {
		return "", nil, errOAuth
	}
	input := map[string]string{"attemptId": a.attempt, "verifier": a.verifier}
	if factor != "" {
		input["code"] = factor
	}
	var res struct {
		Status  string      `json:"status"`
		Session loginResult `json:"session"`
	}
	status, _, err := a.client.send(ctx, http.MethodPost, oauthRoot+"native/exchange", input, &res, "")
	if err != nil || status != 200 {
		return "", nil, errOAuth
	}
	switch res.Status {
	case "pending":
		return "pending", nil, nil
	case "mfa":
		a.mfa = true
		return "mfa", nil, nil
	case "success":
		if res.Session.User.UID == "" || a.client.applySession(res.Session) != nil {
			return "", nil, errOAuth
		}
		return "success", a.client, nil
	}
	return "", nil, errOAuth
}

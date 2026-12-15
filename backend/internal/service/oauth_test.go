package service

import (
	"context"
	"errors"
	"net/url"
	"testing"

	"github.com/woliubang256/wmind/backend/internal/auth"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/oauth"
)

// The unit test uses the domain contract. Real single-consumption and unique
// binding are covered by both repository suites and the HTTP integration tests.
type oauthTestStore struct {
	attempts map[string]domain.OAuthAttempt
	owners   map[[3]string]int64
}

func (r *oauthTestStore) Create(_ context.Context, a domain.OAuthAttempt, _ int64) error {
	r.attempts[a.StateHash] = a
	return nil
}

func (r *oauthTestStore) Consume(_ context.Context, key domain.OAuthAttempt, now int64) (*domain.OAuthAttempt, error) {
	a, ok := r.attempts[key.StateHash]
	if !ok || a.ExpiresAt <= now || a.BrowserHash != key.BrowserHash || a.Provider != key.Provider ||
		a.ConfigID != key.ConfigID || a.SessionID != key.SessionID || a.UserID != key.UserID {
		return nil, domain.ErrNotFound
	}
	delete(r.attempts, a.StateHash)
	return &a, nil
}

func (r *oauthTestStore) Bind(_ context.Context, provider, client, subject string, id int64) error {
	for k, owner := range r.owners {
		if k[0] == provider && k[1] == client && (k[2] == subject || owner == id) {
			return errors.New("OAuth identity already bound")
		}
	}
	r.owners[[3]string{provider, client, subject}] = id
	return nil
}

func (r *oauthTestStore) Subject(_ context.Context, provider, client string, id int64) (string, error) {
	for k, owner := range r.owners {
		if k[0] == provider && k[1] == client && owner == id {
			return k[2], nil
		}
	}
	return "", domain.ErrNotFound
}

func (r *oauthTestStore) Owner(_ context.Context, provider, client, subject string) (int64, error) {
	owner, ok := r.owners[[3]string{provider, client, subject}]
	if !ok {
		return 0, domain.ErrNotFound
	}
	return owner, nil
}

func (r *oauthTestStore) Unbind(_ context.Context, provider, client, subject string, id int64) error {
	k := [3]string{provider, client, subject}
	if owner, ok := r.owners[k]; !ok || owner != id {
		return domain.ErrNotFound
	}
	delete(r.owners, k)
	return nil
}

func TestGoogleOAuthLinkedAccountUsesOriginalAuthentication(t *testing.T) {
	ctx := t.Context()
	f := newAuthFixture(t, nil)
	acct := registerAlice(t, f)
	id := acct.User.ID
	store := &oauthTestStore{attempts: make(map[string]domain.OAuthAttempt), owners: make(map[[3]string]int64)}
	enabled := true
	g := NewGoogleOAuth(f.svc, store, func(context.Context) (oauth.Google, bool) {
		return oauth.Google{ClientID: "test-client", ClientSecret: "fixture-secret", Origin: "https://wmind.example"}, enabled
	})
	exchanges := 0
	g.exchange = func(_ context.Context, _ oauth.Google, code, nonce, verifier string) (string, error) {
		exchanges++
		if code != "fixture-code" || len(nonce) != 43 || len(verifier) != 43 {
			t.Fatalf("unexpected provider exchange")
		}
		return "verified-sub", nil
	}
	state := func(start GoogleStart, err error) string {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		u, err := url.Parse(start.Location)
		if err != nil {
			t.Fatal(err)
		}
		return u.Query().Get("state")
	}
	start, err := g.StartLogin(ctx)
	if _, e := g.FinishLogin(ctx, state(start, err), start.Browser, "fixture-code"); !errors.Is(e, oauth.ErrIdentity) {
		t.Fatalf("unlinked login: %v", e)
	}
	sessions, err := f.tokens.ListSessions(ctx, id, *f.now)
	if err != nil || len(sessions) != 1 {
		t.Fatalf("unlinked login issued session: %v", err)
	}
	sid := sessions[0].SessionID

	bind, err := g.StartBinding(ctx, acct.User.UID, sid, "correct-horse", "")
	bindState := state(bind, err)
	if e := g.FinishBinding(ctx, bindState, bind.Browser, "fixture-code", acct.User.UID, "other-session"); !errors.Is(e, oauth.ErrIdentity) {
		t.Fatalf("wrong session bound: %v", e)
	}
	if e := g.FinishBinding(ctx, bindState, bind.Browser, "fixture-code", acct.User.UID, sid); e != nil {
		t.Fatalf("valid bind: %v", e)
	}
	if e := g.FinishBinding(ctx, bindState, bind.Browser, "fixture-code", acct.User.UID, sid); !errors.Is(e, oauth.ErrIdentity) {
		t.Fatalf("replayed bind: %v", e)
	}

	start, err = g.StartLogin(ctx)
	whenEnabled := state(start, err)
	enabled = false
	before := exchanges
	if _, e := g.FinishLogin(ctx, whenEnabled, start.Browser, "fixture-code"); !errors.Is(e, oauth.ErrUnavailable) || exchanges != before {
		t.Fatal("disabled provider reached exchange")
	}
	enabled = true
	start, err = g.StartLogin(ctx)
	res, err := g.FinishLogin(ctx, state(start, err), start.Browser, "fixture-code")
	if err != nil || res.User.ID != id || res.ExpiresIn != 900 || res.RefreshToken == "" {
		t.Fatalf("linked ordinary login failed: %v", err)
	}

	code := "test-recovery-code"
	sec := f.svc.twoFactor.(*authTestSecurityRepo)
	sec.states[id] = domain.TwoFactorState{Enabled: true, RecoveryHashes: []string{auth.HashRecoveryCode(code)}}
	start, err = g.StartLogin(ctx)
	res, err = g.FinishLogin(ctx, state(start, err), start.Browser, "fixture-code")
	if err != nil || res.ChallengeToken == "" || res.RefreshToken != "" || res.AccessToken != "" {
		t.Fatalf("MFA bypass or missing challenge: %v", err)
	}
	verified, err := f.svc.VerifyTwoFactorLogin(ctx, res.ChallengeToken, code, SessionMeta{Platform: "web"})
	if err != nil || verified.RefreshToken == "" || verified.ExpiresIn != 900 {
		t.Fatalf("original recovery flow failed: %v", err)
	}
	if _, err := f.svc.VerifyTwoFactorLogin(ctx, res.ChallengeToken, code, SessionMeta{Platform: "web"}); err == nil {
		t.Fatal("MFA challenge replay accepted")
	}
}

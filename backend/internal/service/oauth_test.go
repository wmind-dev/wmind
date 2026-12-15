package service

import (
	"context"
	"errors"
	"log/slog"
	"net/url"
	"testing"

	"github.com/woliubang256/wmind/backend/internal/auth"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/migrate"
	"github.com/woliubang256/wmind/backend/internal/oauth"
	"github.com/woliubang256/wmind/backend/internal/repository/sqlite"
)

func TestGoogleOAuthLinkedAccountUsesOriginalAuthentication(t *testing.T) {
	ctx := t.Context()
	f := newAuthFixture(t, nil)
	acct := registerAlice(t, f)
	id := acct.User.ID
	db, err := sqlite.Open(t.TempDir() + "/oauth.db")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrate.Up("sqlite", db, slog.Default()); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO users(id,uid,username,email,password_hash) VALUES(?,'owner','owner','owner@example.test','hash')", id); err != nil {
		t.Fatal(err)
	}
	store := sqlite.NewOAuthRepository(db)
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

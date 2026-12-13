package integration_test

import (
	"context"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/repository/sqlite"
	"github.com/woliubang256/wmind/backend/internal/service"
)

// Two real database connections. Hold one operation after its first read, before
// the security lock. No sleeps or ordering assumptions about Go scheduling.
func TestDeviceSessionsConcurrentRevocation(t *testing.T) {
	for _, order := range []string{"refresh-first", "kick-first", "cross-kick", "logout-first"} {
		t.Run(order, func(t *testing.T) {
			f := adminSessions(t)
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			other, err := f.auth[1].Login(ctx, service.LoginInput{Identifier: "sessionuser", Password: "session-test-password", Meta: service.SessionMeta{Platform: "desktop"}})
			if err != nil {
				t.Fatal(err)
			}
			uid := other.User.UID
			_, current, err := f.auth[0].AuthenticateSession(ctx, f.initial.AccessToken)
			if err != nil {
				t.Fatal(err)
			}
			_, target, err := f.auth[1].AuthenticateSession(ctx, other.AccessToken)
			if err != nil {
				t.Fatal(err)
			}
			media, err := f.auth[1].MediaToken(other)
			if err != nil {
				t.Fatal(err)
			}
			pause := pausedSessionTx{sqlite.NewTxManager(f.db), make(chan struct{}), make(chan struct{})}
			svc, err := service.NewAuthService(f.users, f.tokens, pause, service.AuthServiceConfig{Issuer: f.issuer, TwoFactor: f.factor, TwoFactorKey: "admin-session-test-encryption-secret"})
			if err != nil {
				t.Fatal(err)
			}
			done := make(chan error, 1)
			go func() {
				switch order {
				case "refresh-first":
					done <- svc.RevokeLoginSession(ctx, uid, current, target)
				case "cross-kick":
					done <- svc.RevokeLoginSession(ctx, uid, target, current)
				default:
					_, err := svc.Refresh(ctx, other.RefreshToken, service.SessionMeta{})
					done <- err
				}
			}()
			select {
			case <-pause.entered:
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			invalid := []*service.AuthResult{other}
			switch order {
			case "refresh-first":
				var fresh *service.AuthResult
				fresh, err = f.auth[1].Refresh(ctx, other.RefreshToken, service.SessionMeta{})
				if err == nil {
					_, sid, check := f.auth[1].AuthenticateSession(ctx, fresh.AccessToken)
					if check != nil || sid != target {
						t.Fatal("rotation changed family", check)
					}
					if _, check = f.auth[1].Authenticate(ctx, other.AccessToken); check != nil {
						t.Fatal("rotation invalidated in-flight JWT", check)
					}
					invalid = append(invalid, fresh)
				}
			case "logout-first":
				err = f.auth[1].Logout(ctx, other.RefreshToken)
			default:
				err = f.auth[1].RevokeLoginSession(ctx, uid, current, target)
			}
			close(pause.release)
			if err != nil {
				t.Fatal(err)
			}
			select {
			case pending := <-done:
				if (pending == nil) != (order == "refresh-first") {
					t.Fatal("stale operation outcome", pending)
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			for _, session := range invalid {
				if _, err = f.auth[1].Authenticate(ctx, session.AccessToken); err == nil {
					t.Fatal("accepted revoked JWT")
				}
				if _, err = f.auth[1].Refresh(ctx, session.RefreshToken, service.SessionMeta{}); err == nil {
					t.Fatal("accepted revoked refresh")
				}
			}
			if _, err = f.auth[0].AuthenticateMedia(ctx, media); err == nil {
				t.Fatal("revoked media accepted")
			}
			if _, err = f.auth[0].Authenticate(ctx, f.initial.AccessToken); err != nil {
				t.Fatal("caller was wrongly kicked", err)
			}
			if _, err = f.auth[0].Refresh(ctx, f.initial.RefreshToken, service.SessionMeta{}); err != nil {
				t.Fatal("other refresh wrongly rejected", err)
			}
		})
	}
}

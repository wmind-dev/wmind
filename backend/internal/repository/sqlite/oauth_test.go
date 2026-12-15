package sqlite

import (
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/migrate"
	"github.com/woliubang256/wmind/backend/internal/oauth"
)

func TestOAuthAtomicAttemptAndBinding(t *testing.T) {
	ctx := t.Context()
	db, err := Open(t.TempDir() + "/oauth.db")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrate.Up("sqlite", db, slog.Default()); err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec("INSERT INTO users(id,uid,username,email,password_hash) VALUES(1,'one','one','one@example.test','hash'),(2,'two','two','two@example.test','hash')")
	if err != nil {
		t.Fatal(err)
	}
	repo := NewOAuthRepository(db)
	now := time.Now()
	state, browser, attempt := oauth.NewAttempt("google", "config-a", "login-family", 1, now)
	if state == browser || attempt.StateHash == state || attempt.BrowserHash == browser {
		t.Fatal("opaque credentials stored or reused")
	}
	if err := repo.Create(ctx, attempt, now.Unix()); err != nil {
		t.Fatal(err)
	}
	k, _ := oauth.AttemptKey(state, browser, "google", "config-a", "login-family", 1)
	for _, bad := range []domain.OAuthAttempt{
		{StateHash: k.StateHash, BrowserHash: k.BrowserHash, Provider: k.Provider, ConfigID: "swapped", SessionID: k.SessionID, UserID: 1},
		{StateHash: k.StateHash, BrowserHash: k.BrowserHash, Provider: k.Provider, ConfigID: k.ConfigID, SessionID: k.SessionID, UserID: 2},
		{StateHash: k.StateHash, BrowserHash: "wrong", Provider: k.Provider, ConfigID: k.ConfigID, SessionID: k.SessionID, UserID: 1},
	} {
		if _, err := repo.Consume(ctx, bad, now.Unix()); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("wrong key: %v", err)
		}
	}
	var wins atomic.Int32
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			got, err := repo.Consume(ctx, k, now.Unix())
			if err == nil {
				if got.Nonce != attempt.Nonce || got.Verifier != attempt.Verifier {
					t.Error("misbound challenge")
				}
				wins.Add(1)
			} else if !errors.Is(err, domain.ErrNotFound) {
				t.Errorf("consume: %v", err)
			}
		})
	}
	wg.Wait()
	if wins.Load() != 1 {
		t.Fatalf("consume count %d", wins.Load())
	}
	if err := repo.Bind(ctx, "google", "client", "subject", 1); err != nil {
		t.Fatal(err)
	}
	if err := repo.Bind(ctx, "google", "client", "subject", 2); err == nil {
		t.Fatal("subject transferred to another account")
	}
	if err := repo.Unbind(ctx, "google", "client", "subject", 2); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("foreign unbind: %v", err)
	}
	if owner, err := repo.Owner(ctx, "google", "client", "subject"); err != nil || owner != 1 {
		t.Fatalf("wrong owner %d %v", owner, err)
	}
	if err := repo.Unbind(ctx, "google", "client", "subject", 1); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Owner(ctx, "google", "client", "subject"); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("binding still exists: %v", err)
	}
}

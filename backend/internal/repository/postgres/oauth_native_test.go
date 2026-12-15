package postgres

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/migrate"
	"github.com/woliubang256/wmind/backend/internal/oauth"
)

func TestNativeOAuthPostgresPairAndOneTimeClaim(t *testing.T) {
	dsn := os.Getenv("WMIND_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires isolated PostgreSQL")
	}
	ctx := t.Context()
	m, err := OpenForMigration(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := migrate.Up("postgres", m, slog.Default()); err != nil {
		t.Fatal(err)
	}
	_ = m.Close()
	db, err := Connect(ctx, dsn, 8)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	r, tx := NewOAuthRepository(db), NewTxManager(db)
	now := time.Now().Unix()
	proof, pair, browser, state := oauth.RelayProof(oauth.RelayRandom()), oauth.PairCode(), oauth.RelayRandom(), oauth.RelayRandom()
	relay := domain.OAuthRelay{Hash: oauth.RelayHash(oauth.RelayRandom()), Challenge: proof, PairHash: oauth.RelayHash(pair),
		Provider: "linuxdo", Platform: "mobile", ConfigID: "local", ExpiresAt: now + 300}
	if err := r.CreateRelay(ctx, relay, now); err != nil {
		t.Fatal(err)
	}
	browserHash, stateHash := oauth.RelayHash(browser), oauth.RelayHash(state)
	for range 4 {
		wrong, err := r.PairRelay(ctx, relay.Hash, oauth.RelayHash("invalid"), browserHash, now)
		if err != nil || wrong.BrowserHash != "" {
			t.Fatalf("wrong pair: %v", err)
		}
	}
	bound, err := r.PairRelay(ctx, relay.Hash, relay.PairHash, browserHash, now)
	if err != nil || bound.BrowserHash != browserHash || bound.Attempts != 5 {
		t.Fatalf("pair failed: %v", err)
	}
	if _, err := r.PairRelay(ctx, relay.Hash, relay.PairHash, browserHash, now); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("pair replay: %v", err)
	}
	if err := r.SetRelayState(ctx, relay.Hash, stateHash); err != nil {
		t.Fatal(err)
	}
	if err := r.FinishRelay(ctx, relay.Hash, oauth.RelayHash("other"), stateHash, "42", now); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("wrong browser claimed relay: %v", err)
	}
	if err := r.FinishRelay(ctx, relay.Hash, browserHash, stateHash, "42", now); err != nil {
		t.Fatal(err)
	}

	var valid atomic.Int32
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			err := tx.WithTx(ctx, func(ctx context.Context) error {
				a, err := r.LockRelay(ctx, relay.Hash, proof, now)
				if err != nil {
					return err
				}
				if a.Subject != "42" || a.Provider != "linuxdo" || a.Platform != "mobile" || a.StateHash != "" {
					t.Error("relay identity changed")
				}
				return r.DeleteRelay(ctx, relay.Hash)
			})
			if err == nil {
				valid.Add(1)
			} else if !errors.Is(err, domain.ErrNotFound) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if valid.Load() != 1 {
		t.Fatalf("expected one claim, got %d", valid.Load())
	}
}

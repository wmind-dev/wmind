package postgres

import (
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

func TestOAuthPostgresAtomicConsumeAndUniqueBinding(t *testing.T) {
	url := os.Getenv("WMIND_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated PostgreSQL")
	}
	ctx := t.Context()
	m, err := OpenForMigration(url)
	if err != nil {
		t.Fatal(err)
	}
	if err := migrate.Up("postgres", m, slog.Default()); err != nil {
		t.Fatal(err)
	}
	_ = m.Close()
	db, err := Connect(ctx, url, 8)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	r := NewOAuthRepository(db)
	now := time.Now()
	state, browser, a := oauth.NewAttempt("google", "cfg", "", 0, now)
	if err := r.Create(ctx, a, now.Unix()); err != nil {
		t.Fatal(err)
	}
	k, _ := oauth.AttemptKey(state, browser, "google", "cfg", "", 0)
	var count atomic.Int32
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			row, err := r.Consume(ctx, k, now.Unix())
			if err == nil {
				if row.Nonce != a.Nonce || row.Verifier != a.Verifier {
					t.Error("wrong attempt")
				}
				count.Add(1)
			} else if !errors.Is(err, domain.ErrNotFound) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if count.Load() != 1 {
		t.Fatalf("accepted %d callbacks", count.Load())
	}
	var owner int64
	uid := a.StateHash
	if err := db.QueryRow(ctx, "INSERT INTO users(uid,username,email,password_hash) VALUES($1,$1,$2,'fixture') RETURNING id", uid, uid+"@example.test").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(ctx, "DELETE FROM users WHERE id=$1", owner)
	if err := r.Bind(ctx, "google", "client", uid, owner); err != nil {
		t.Fatal(err)
	}
	if err := r.Bind(ctx, "google", "client", uid, owner); err == nil {
		t.Fatal("duplicate binding")
	}
	if err := r.Unbind(ctx, "google", "client", uid, owner+1); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("wrong owner: %v", err)
	}
	if got, err := r.Subject(ctx, "google", "client", owner); err != nil || got != uid {
		t.Fatalf("subject not selected: %v", err)
	}
}

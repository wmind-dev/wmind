package contracttest

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
	"github.com/woliubang256/wmind/backend/internal/settings"
)

// Exercise the real transaction and locking path in both dialects, without
// leaving policy changes behind for other tests sharing the contract database.
func sessionPolicy(t *testing.T, r Repos) {
	rollback := errors.New("rollback policy fixture")
	err := r.Tx.WithTx(t.Context(), func(ctx context.Context) error {
		cfg := settings.Config{Tx: r.Tx, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
		a, err := settings.New(r.Settings, cfg)
		if err != nil {
			return err
		}
		b, err := settings.New(r.Settings, cfg)
		if err != nil {
			return err
		}
		if _, err = a.Update(ctx, map[string]any{"auth.desktop_access_seconds": 95, "auth.desktop_refresh_seconds": 3650}, nil); err != nil {
			return err
		}
		if _, err = b.Update(ctx, map[string]any{"auth.desktop_access_seconds": 3650}, nil); !apperr.Is(err, apperr.CodeSettingsInvalid) {
			return errors.New("stale snapshot allowed equal lifetimes")
		}
		if err = b.Load(ctx); err != nil {
			return err
		}
		access, refresh := b.SessionTTLs("desktop")
		if access != 95*time.Second || refresh != 3650*time.Second {
			return errors.New("policy did not persist")
		}
		return rollback
	})
	if err != rollback {
		t.Fatal("session policy transaction", err)
	}
}

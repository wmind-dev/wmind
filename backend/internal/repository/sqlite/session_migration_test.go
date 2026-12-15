package sqlite

import (
	"database/sql"
	"log/slog"
	"testing"
	"time"

	migration "github.com/golang-migrate/migrate/v4"
	sqlitemigration "github.com/golang-migrate/migrate/v4/database/sqlite"
	"github.com/golang-migrate/migrate/v4/source/iofs"

	"github.com/woliubang256/wmind/backend/db/migrations"
	"github.com/woliubang256/wmind/backend/internal/migrate"
)

func TestLegacyLoginSessions(t *testing.T) {
	db, err := Open(t.TempDir() + "/old.db")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	migrateFixtureTo(t, db, 6)
	_, err = db.Exec(`
 INSERT INTO users(id,uid,username,email,password_hash) VALUES(1,'owner','owner','owner@example.com','hash');
 INSERT INTO refresh_tokens(user_id,token_hash,device,expires_at,revoked_at) VALUES
 (1,'a','same','2099-01-01T00:00:00.000Z',NULL),
 (1,'b','same','2099-01-01T00:00:00.000Z',NULL),
 (1,'rotated','same','2099-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');`)
	if err != nil {
		t.Fatal(err)
	}
	if err = migrate.Up("sqlite", db, slog.Default()); err != nil {
		t.Fatal(err)
	}
	repo := NewRefreshTokenRepository(db)
	now := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	rows, err := repo.ListSessions(t.Context(), 1, now)
	if err != nil || len(rows) != 2 || rows[0].SessionID == rows[1].SessionID {
		t.Fatal("legacy sessions merged", err)
	}
	for _, v := range rows {
		if len(v.SessionID) != 32 || !v.LastActiveAt.Equal(v.CreatedAt) || !v.SessionStartedAt.Equal(v.CreatedAt) {
			t.Fatal("missing metadata")
		}
	}
	old, err := repo.GetByHash(t.Context(), "rotated")
	if err != nil || !old.Expired(now) || !old.Revoked() {
		t.Fatal("rotated legacy token could affect a new session", err)
	}
}

// Build the fixture using the real migration chain, stopping at the old
// version. Running latest and then reverting one DDL leaves future tables and
// triggers behind, unlike a user's old database.
func migrateFixtureTo(t *testing.T, db *sql.DB, version uint) {
	t.Helper()
	source, err := iofs.New(migrations.SQLiteFS, "sqlite")
	if err != nil {
		t.Fatal(err)
	}
	driver, err := sqlitemigration.WithInstance(db, &sqlitemigration.Config{})
	if err != nil {
		t.Fatal(err)
	}
	m, err := migration.NewWithInstance("iofs", source, "sqlite", driver)
	if err != nil {
		t.Fatal(err)
	}
	// Like migrate.Up, leave db open for fixture inserts and assertions.
	if err := m.Migrate(version); err != nil {
		t.Fatal(err)
	}
	got, dirty, err := m.Version()
	if err != nil || dirty || got != version {
		t.Fatalf("fixture migration version=%d dirty=%t, want clean %d: %v", got, dirty, version, err)
	}
}

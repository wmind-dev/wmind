package aisessions

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	_ "github.com/jackc/pgx/v5/stdlib"
	_ "modernc.org/sqlite"
	"os"
	"testing"
)

func TestHistoryPersistenceAndIsolation(t *testing.T) {
	t.Run("SQLite", func(t *testing.T) {
		file := t.TempDir() + "/history.db"
		db, e := sql.Open("sqlite", file)
		if e != nil {
			t.Fatal(e)
		}
		db.SetMaxOpenConns(1)
		defer db.Close()
		exercise(t, db, "sqlite", func() {
			if e = db.Close(); e != nil {
				t.Fatal(e)
			}
			db, e = sql.Open("sqlite", file)
			if e != nil {
				t.Fatal(e)
			}
			defer db.Close()
			v, e := New(db).Get(context.Background(), "sample-session", 1)
			if e != nil || v.Version != 2 {
				t.Fatalf("restart: %+v %v", v, e)
			}
		})
	})
	t.Run("Postgres", func(t *testing.T) {
		dsn := os.Getenv("WMIND_AI_TEST_POSTGRES_URL")
		if dsn == "" {
			t.Skip("set WMIND_AI_TEST_POSTGRES_URL to a disposable empty database")
		}
		db, e := sql.Open("pgx", dsn)
		if e != nil {
			t.Fatal(e)
		}
		defer db.Close()
		exercise(t, db, "postgres", func() {})
	})
}

func exercise(t *testing.T, db *sql.DB, dialect string, reopen func()) {
	ctx := context.Background()
	if _, e := db.Exec("CREATE TABLE users(id BIGINT PRIMARY KEY); INSERT INTO users VALUES (1),(2)"); e != nil {
		t.Fatal(e)
	}
	migration, e := os.ReadFile("../../../db/migrations/" + dialect + "/0008_ai_sessions.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec(string(migration)); e != nil {
		t.Fatal(e)
	}
	s := New(db)
	v, e := s.Create(ctx, Session{UID: "sample-session", Owner: 1, Kind: "edit", Title: "Plans 100%", MapUID: "mapUid", SheetID: "sheetId"})
	if e != nil {
		t.Fatal(e)
	}
	_, e = s.Get(ctx, v.UID, 2)
	if !errors.Is(e, sql.ErrNoRows) {
		t.Fatalf("foreign account: %v", e)
	}
	for _, account := range []int64{1, 2, 0} {
		list, e := s.List(ctx, account, "100%", "edit", 1, 10)
		if e != nil || (len(list) == 0) != (account == 2) {
			t.Fatalf("list account %d: %+v %v", account, list, e)
		}
	}
	input := Turn{RequestID: "first-message", Digest: "digest", Prompt: "hello", MapVersion: 12, Model: "fixture"}
	first, ok, e := s.Reserve(ctx, v, 0, input)
	if !ok || e != nil || first.Sequence != 1 {
		t.Fatalf("reserve: %+v %t %v", first, ok, e)
	}
	_, ok, e = s.Reserve(ctx, v, 0, input)
	if ok || e != nil {
		t.Fatalf("idempotent: %t %v", ok, e)
	}
	_, _, e = s.Reserve(ctx, v, 0, Turn{RequestID: input.RequestID, Digest: "wrong"})
	if !errors.Is(e, ErrConflict) {
		t.Fatalf("conflict: %v", e)
	}
	_, _, e = s.Reserve(ctx, v, 1, Turn{RequestID: "new-request"})
	if !errors.Is(e, ErrConflict) {
		t.Fatalf("overlap: %v", e)
	}
	first.Status = "pending_confirmation"
	first.Payload = json.RawMessage(`{"operations":[{"op":"delete","id":"n1"}]}`)
	ok, e = s.Complete(ctx, v.UID, 1, first)
	if !ok || e != nil {
		t.Fatalf("complete: %t %v", ok, e)
	}
	_, e = s.Resolve(ctx, v.UID, 2, input.RequestID, "applied")
	if !errors.Is(e, sql.ErrNoRows) {
		t.Fatalf("foreign resolve: %v", e)
	}
	finished, e := s.Resolve(ctx, v.UID, 1, input.RequestID, "applied")
	if e != nil || finished.Status != "applied" {
		t.Fatalf("resolved: %+v %v", finished, e)
	}
	second, ok, e := s.Reserve(ctx, v, 1, Turn{RequestID: "next-request", Digest: "digest2", Prompt: "followup"})
	if !ok || e != nil || second.Sequence != 2 {
		t.Fatalf("followup: %+v %t %v", second, ok, e)
	}
	_, e = s.Resolve(ctx, v.UID, 1, second.RequestID, "cancelled")
	if e != nil {
		t.Fatal(e)
	}
	second.Status = "ready"
	ok, e = s.Complete(ctx, v.UID, 1, second)
	if ok || e != nil {
		t.Fatalf("late model result replaced cancellation: %t %v", ok, e)
	}
	history, e := s.History(ctx, v.UID, 1, 3, 2)
	if e != nil || len(history) != 2 || history[0].Status != "cancelled" || history[1].Status != "applied" {
		t.Fatalf("history: %+v %v", history, e)
	}
	history, e = s.History(ctx, v.UID, 2, 3, 2)
	if e != nil || len(history) != 0 {
		t.Fatalf("foreign history: %+v %v", history, e)
	}
	reopen()
}

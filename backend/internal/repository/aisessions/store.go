package aisessions

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

var ErrConflict = errors.New("AI session version or request conflict")

const MaxTurns = 500

type Store struct{ db *sql.DB }

func New(db *sql.DB) *Store { return &Store{db: db} }

type Session struct {
	UID     string `json:"uid"`
	Owner   int64  `json:"ownerId"`
	Kind    string `json:"kind"`
	Title   string `json:"title"`
	MapUID  string `json:"mapUid,omitempty"`
	SheetID string `json:"sheetId,omitempty"`
	Version int64  `json:"version"`
	Updated int64  `json:"updatedAt"`
}

type Turn struct {
	RequestID  string          `json:"requestId"`
	Sequence   int64           `json:"sequence"`
	Digest     string          `json:"-"`
	Prompt     string          `json:"prompt"`
	Status     string          `json:"status"`
	Payload    json.RawMessage `json:"result"`
	MapVersion int             `json:"mapVersion,omitempty"`
	Model      string          `json:"model,omitempty"`
	Created    int64           `json:"createdAt"`
}

type scanner interface{ Scan(...any) error }

const sessionFields = "uid, owner_id, kind, title, map_uid, sheet_id, version, updated_at"
const turnFields = "request_id, sequence, request_digest, prompt, status, payload, map_version, model, created_at"

func scanSession(row scanner) (v Session, e error) {
	e = row.Scan(&v.UID, &v.Owner, &v.Kind, &v.Title, &v.MapUID, &v.SheetID, &v.Version, &v.Updated)
	return
}
func scanTurn(row scanner) (v Turn, e error) {
	var payload string
	e = row.Scan(&v.RequestID, &v.Sequence, &v.Digest, &v.Prompt, &v.Status, &payload, &v.MapVersion, &v.Model, &v.Created)
	v.Payload = json.RawMessage(payload)
	// Interrupted turns from an abandoned server process are never replayed.
	if v.Status == "running" && time.Now().Unix()-v.Created >= 180 {
		v.Status = "cancelled"
	}
	return
}
func (s *Store) Create(ctx context.Context, v Session) (Session, error) {
	v.Updated = time.Now().Unix()
	_, err := s.db.ExecContext(ctx, "INSERT INTO ai_sessions ("+sessionFields+") VALUES($1,$2,$3,$4,$5,$6,$7,$8)", v.UID, v.Owner, v.Kind, v.Title, v.MapUID, v.SheetID, v.Version, v.Updated)
	return v, err
}
func (s *Store) Get(ctx context.Context, uid string, owner int64) (Session, error) {
	if owner == 0 {
		return scanSession(s.db.QueryRowContext(ctx, "SELECT "+sessionFields+" FROM ai_sessions WHERE uid=$1", uid))
	}
	return scanSession(s.db.QueryRowContext(ctx, "SELECT "+sessionFields+" FROM ai_sessions WHERE uid=$1 AND owner_id=$2", uid, owner))
}
func (s *Store) List(ctx context.Context, owner int64, query, kind string, page, size int) ([]Session, error) {
	where := " WHERE 1=1"
	args := []any{}
	appendFilter := func(sql string, v any) { args = append(args, v); where += fmt.Sprintf(sql, len(args)) }
	if owner > 0 {
		appendFilter(" AND owner_id=$%d", owner)
	}
	if query != "" {
		appendFilter(" AND lower(title) LIKE $%d ESCAPE '!'", "%"+strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(query))+"%")
	}
	if kind != "" {
		appendFilter(" AND kind=$%d", kind)
	}
	args = append(args, size, (page-1)*size)
	rows, err := s.db.QueryContext(ctx, "SELECT "+sessionFields+" FROM ai_sessions"+where+fmt.Sprintf(" ORDER BY updated_at DESC,uid DESC LIMIT $%d OFFSET $%d", len(args)-1, len(args)), args...)
	out := []Session{}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		v, e := scanSession(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, v)
	}
	return out, rows.Err()
}
func (s *Store) Delete(ctx context.Context, uid string, owner int64) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM ai_sessions WHERE uid=$1 AND owner_id=$2", uid, owner)
	return err
}

func (s *Store) History(ctx context.Context, uid string, owner int64, before int64, size int) ([]Turn, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT "+turnFields+" FROM ai_turns WHERE session_uid=$1 AND sequence<$2 AND EXISTS(SELECT 1 FROM ai_sessions WHERE uid=$1 AND (CAST($3 AS BIGINT)=0 OR owner_id=$3)) ORDER BY sequence DESC LIMIT $4", uid, before, owner, size)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Turn{}
	for rows.Next() {
		v, e := scanTurn(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, v)
	}
	return out, rows.Err()
}
func (s *Store) Turn(ctx context.Context, uid string, owner int64, request string) (Turn, error) {
	return scanTurn(s.db.QueryRowContext(ctx, "SELECT "+turnFields+" FROM ai_turns WHERE session_uid=$1 AND request_id=$2 AND EXISTS(SELECT 1 FROM ai_sessions WHERE uid=$1 AND owner_id=$3)", uid, request, owner))
}
func (s *Store) Reserve(ctx context.Context, session Session, expected int64, input Turn) (Turn, bool, error) {
	if expected < 0 || expected >= MaxTurns {
		return Turn{}, false, ErrConflict
	}
	tx, e := s.db.BeginTx(ctx, nil)
	if e != nil {
		return Turn{}, false, e
	}
	defer tx.Rollback()
	input.Created = time.Now().Unix()
	input.Sequence = expected + 1
	input.Status = "running"
	input.Payload = json.RawMessage("null")
	res, e := tx.ExecContext(ctx, `UPDATE ai_sessions SET version=version+1,updated_at=$1
 WHERE uid=$2 AND owner_id=$3 AND version=$4
 AND NOT EXISTS(SELECT 1 FROM ai_turns WHERE session_uid=$2
 AND (request_id=$5 OR (status='running' AND created_at>$6)))`,
		input.Created, session.UID, session.Owner, expected, input.RequestID, input.Created-180)
	if e != nil {
		return Turn{}, false, e
	}
	n, e := res.RowsAffected()
	if e != nil {
		return Turn{}, false, e
	}
	if n == 0 {
		if e = tx.Rollback(); e != nil {
			return Turn{}, false, e
		}
		v, e := s.Turn(ctx, session.UID, session.Owner, input.RequestID)
		if errors.Is(e, sql.ErrNoRows) || (e == nil && v.Digest != input.Digest) {
			return Turn{}, false, ErrConflict
		}
		return v, false, e
	}
	_, e = tx.ExecContext(ctx, "INSERT INTO ai_turns (session_uid,"+turnFields+") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
		session.UID, input.RequestID, input.Sequence, input.Digest, input.Prompt, input.Status, string(input.Payload), input.MapVersion, input.Model, input.Created)
	if e != nil {
		return Turn{}, false, e
	}
	if e = tx.Commit(); e != nil {
		return Turn{}, false, e
	}
	return input, true, nil
}
func (s *Store) Complete(ctx context.Context, uid string, owner int64, v Turn) (bool, error) {
	res, e := s.db.ExecContext(ctx, `UPDATE ai_turns SET status=$1,payload=$2
 WHERE session_uid=$3 AND request_id=$4 AND status='running' AND created_at>$5
 AND EXISTS(SELECT 1 FROM ai_sessions WHERE uid=$3 AND owner_id=$6)`,
		v.Status, string(v.Payload), uid, v.RequestID, time.Now().Unix()-180, owner)
	if e != nil {
		return false, e
	}
	n, e := res.RowsAffected()
	return n == 1, e
}
func (s *Store) Resolve(ctx context.Context, uid string, owner int64, request, status string) (Turn, error) {
	// Cancellation can race a model completion safely; no result can undo either decision.
	_, e := s.db.ExecContext(ctx, `UPDATE ai_turns SET status=$1 WHERE session_uid=$2 AND request_id=$3
 AND ((status IN ('ready','pending_confirmation') AND $1 IN ('applied','cancelled'))
 OR (status='running' AND $1='cancelled'))
 AND EXISTS(SELECT 1 FROM ai_sessions WHERE uid=$2 AND owner_id=$4)`, status, uid, request, owner)
	if e != nil {
		return Turn{}, e
	}
	v, e := s.Turn(ctx, uid, owner, request)
	if e == nil && v.Status != status {
		return Turn{}, ErrConflict
	}
	return v, e
}

package sqlite

import (
	"context"
	"database/sql"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/repository/sqlite/sqlitedb"
)

type OAuthRepository struct{ db *sql.DB }

func NewOAuthRepository(conn *sql.DB) *OAuthRepository { return &OAuthRepository{db: conn} }
func (r *OAuthRepository) conn(ctx context.Context) sqlitedb.DBTX {
	if tx, ok := domain.TxHandle(ctx); ok {
		return tx.(*immediateTx)
	}
	return r.db
}
func (r *OAuthRepository) Create(ctx context.Context, a domain.OAuthAttempt, now int64) error {
	c := r.conn(ctx)
	if _, err := c.ExecContext(ctx, "DELETE FROM oauth_attempts WHERE expires_at <= ?", now); err != nil {
		return mapSQLiteError(err)
	}
	_, err := c.ExecContext(ctx, "INSERT INTO oauth_attempts(state_hash,browser_hash,provider,config_id,nonce,verifier,session_id,user_id,expires_at) VALUES (?,?,?,?,?,?,?,?,?)",
		a.StateHash, a.BrowserHash, a.Provider, a.ConfigID, a.Nonce, a.Verifier, a.SessionID, a.UserID, a.ExpiresAt)
	return mapSQLiteError(err)
}
func (r *OAuthRepository) Consume(ctx context.Context, a domain.OAuthAttempt, now int64) (*domain.OAuthAttempt, error) {
	err := r.conn(ctx).QueryRowContext(ctx, "DELETE FROM oauth_attempts WHERE state_hash=? AND browser_hash=? AND provider=? AND config_id=? AND session_id=? AND user_id=? AND expires_at > ? RETURNING nonce,verifier,expires_at",
		a.StateHash, a.BrowserHash, a.Provider, a.ConfigID, a.SessionID, a.UserID, now).Scan(&a.Nonce, &a.Verifier, &a.ExpiresAt)
	if err != nil {
		return nil, mapSQLiteError(err)
	}
	return &a, nil
}
func (r *OAuthRepository) Bind(ctx context.Context, provider, clientID, subject string, userID int64) error {
	_, err := r.conn(ctx).ExecContext(ctx, "INSERT INTO oauth_identities(provider,client_id,subject,user_id) VALUES (?,?,?,?)", provider, clientID, subject, userID)
	return mapSQLiteError(err)
}
func (r *OAuthRepository) Owner(ctx context.Context, provider, clientID, subject string) (int64, error) {
	var id int64
	err := r.conn(ctx).QueryRowContext(ctx, "SELECT user_id FROM oauth_identities WHERE provider=? AND client_id=? AND subject=?", provider, clientID, subject).Scan(&id)
	return id, mapSQLiteError(err)
}
func (r *OAuthRepository) Unbind(ctx context.Context, provider, clientID, subject string, userID int64) error {
	tag, err := r.conn(ctx).ExecContext(ctx, "DELETE FROM oauth_identities WHERE provider=? AND client_id=? AND subject=? AND user_id=?", provider, clientID, subject, userID)
	if err != nil {
		return mapSQLiteError(err)
	}
	affected, err := tag.RowsAffected()
	if err != nil {
		return err
	}
	if affected != 1 {
		return domain.ErrNotFound
	}
	return nil
}

var _ domain.OAuthRepository = (*OAuthRepository)(nil)

func (r *OAuthRepository) Subject(ctx context.Context, provider, clientID string, userID int64) (string, error) {
	var sub string
	err := r.conn(ctx).QueryRowContext(ctx, "SELECT subject FROM oauth_identities WHERE provider=? AND client_id=? AND user_id=?", provider, clientID, userID).Scan(&sub)
	return sub, mapSQLiteError(err)
}

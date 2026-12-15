package postgres

import (
	"context"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/repository/postgres/pgdb"
)

type OAuthRepository struct{ pool *pgxpool.Pool }

func NewOAuthRepository(conn *pgxpool.Pool) *OAuthRepository { return &OAuthRepository{pool: conn} }
func (r *OAuthRepository) conn(ctx context.Context) pgdb.DBTX {
	if tx, ok := domain.TxHandle(ctx); ok {
		return tx.(pgx.Tx)
	}
	return r.pool
}
func (r *OAuthRepository) Create(ctx context.Context, a domain.OAuthAttempt, now int64) error {
	c := r.conn(ctx)
	if _, err := c.Exec(ctx, "DELETE FROM oauth_attempts WHERE expires_at <= $1", now); err != nil {
		return mapPGError(err)
	}
	_, err := c.Exec(ctx, "INSERT INTO oauth_attempts(state_hash,browser_hash,provider,config_id,nonce,verifier,session_id,user_id,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
		a.StateHash, a.BrowserHash, a.Provider, a.ConfigID, a.Nonce, a.Verifier, a.SessionID, a.UserID, a.ExpiresAt)
	return mapPGError(err)
}
func (r *OAuthRepository) Consume(ctx context.Context, a domain.OAuthAttempt, now int64) (*domain.OAuthAttempt, error) {
	err := r.conn(ctx).QueryRow(ctx, "DELETE FROM oauth_attempts WHERE state_hash=$1 AND browser_hash=$2 AND provider=$3 AND config_id=$4 AND session_id=$5 AND user_id=$6 AND expires_at > $7 RETURNING nonce,verifier,expires_at",
		a.StateHash, a.BrowserHash, a.Provider, a.ConfigID, a.SessionID, a.UserID, now).Scan(&a.Nonce, &a.Verifier, &a.ExpiresAt)
	if err != nil {
		return nil, mapPGError(err)
	}
	return &a, nil
}
func (r *OAuthRepository) Bind(ctx context.Context, provider, clientID, subject string, userID int64) error {
	_, err := r.conn(ctx).Exec(ctx, "INSERT INTO oauth_identities(provider,client_id,subject,user_id) VALUES ($1,$2,$3,$4)", provider, clientID, subject, userID)
	return mapPGError(err)
}
func (r *OAuthRepository) Owner(ctx context.Context, provider, clientID, subject string) (int64, error) {
	var id int64
	err := r.conn(ctx).QueryRow(ctx, "SELECT user_id FROM oauth_identities WHERE provider=$1 AND client_id=$2 AND subject=$3", provider, clientID, subject).Scan(&id)
	return id, mapPGError(err)
}
func (r *OAuthRepository) Unbind(ctx context.Context, provider, clientID, subject string, userID int64) error {
	tag, err := r.conn(ctx).Exec(ctx, "DELETE FROM oauth_identities WHERE provider=$1 AND client_id=$2 AND subject=$3 AND user_id=$4", provider, clientID, subject, userID)
	if err != nil {
		return mapPGError(err)
	}

	if tag.RowsAffected() != 1 {
		return domain.ErrNotFound
	}
	return nil
}

var _ domain.OAuthRepository = (*OAuthRepository)(nil)

func (r *OAuthRepository) Subject(ctx context.Context, provider, clientID string, userID int64) (string, error) {
	var sub string
	err := r.conn(ctx).QueryRow(ctx, "SELECT subject FROM oauth_identities WHERE provider=$1 AND client_id=$2 AND user_id=$3", provider, clientID, userID).Scan(&sub)
	return sub, mapPGError(err)
}

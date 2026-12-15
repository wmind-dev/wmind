package sqlite

import (
	"context"
	"github.com/woliubang256/wmind/backend/internal/domain"
)

type relayRow interface{ Scan(...any) error }

func decodeRelay(row relayRow) (*domain.OAuthRelay, error) {
	var a domain.OAuthRelay
	err := row.Scan(&a.Hash, &a.Challenge, &a.PairHash, &a.Provider, &a.Platform, &a.ConfigID, &a.ExpiresAt, &a.Attempts, &a.BrowserHash, &a.StateHash, &a.Subject, &a.Factor)
	if err != nil {
		return nil, mapSQLiteError(err)
	}
	return &a, nil
}
func (r *OAuthRepository) CreateRelay(ctx context.Context, a domain.OAuthRelay, now int64) error {
	c := r.conn(ctx)
	if _, err := c.ExecContext(ctx, `DELETE FROM oauth_native_relays WHERE expires_at <= ?`, now); err != nil {
		return mapSQLiteError(err)
	}
	_, err := c.ExecContext(ctx, `INSERT INTO oauth_native_relays(hash,challenge,pair_hash,provider,platform,config_id,expires_at) VALUES (?,?,?,?,?,?,?)`, a.Hash, a.Challenge, a.PairHash, a.Provider, a.Platform, a.ConfigID, a.ExpiresAt)
	return mapSQLiteError(err)
}
func (r *OAuthRepository) LockRelay(ctx context.Context, id, challenge string, now int64) (*domain.OAuthRelay, error) {
	return decodeRelay(r.conn(ctx).QueryRowContext(ctx, `UPDATE oauth_native_relays SET expires_at=expires_at WHERE hash=? AND challenge=? AND expires_at>? RETURNING hash,challenge,pair_hash,provider,platform,config_id,expires_at,attempts,browser_hash,state_hash,subject,factor`, id, challenge, now))
}
func (r *OAuthRepository) PairRelay(ctx context.Context, id, pair, browser string, now int64) (*domain.OAuthRelay, error) {
	return decodeRelay(r.conn(ctx).QueryRowContext(ctx, `UPDATE oauth_native_relays SET attempts=attempts+1, browser_hash=CASE WHEN pair_hash=? THEN ? ELSE '' END WHERE hash=? AND expires_at>? AND attempts<5 AND browser_hash='' RETURNING hash,challenge,pair_hash,provider,platform,config_id,expires_at,attempts,browser_hash,state_hash,subject,factor`, pair, browser, id, now))
}
func (r *OAuthRepository) SetRelayState(ctx context.Context, id, state string) error {
	_, err := r.conn(ctx).ExecContext(ctx, `UPDATE oauth_native_relays SET state_hash=? WHERE hash=? AND state_hash=''`, state, id)
	return mapSQLiteError(err)
}
func (r *OAuthRepository) FinishRelay(ctx context.Context, id, browser, state, subject string, now int64) error {
	var acknowledged string
	err := r.conn(ctx).QueryRowContext(ctx, `UPDATE oauth_native_relays SET subject=?,state_hash='' WHERE hash=? AND browser_hash=? AND state_hash=? AND subject='' AND expires_at>? RETURNING hash`, subject, id, browser, state, now).Scan(&acknowledged)
	return mapSQLiteError(err)
}
func (r *OAuthRepository) SetRelayFactor(ctx context.Context, id, factor string) error {
	_, err := r.conn(ctx).ExecContext(ctx, `UPDATE oauth_native_relays SET factor=? WHERE hash=?`, factor, id)
	return mapSQLiteError(err)
}
func (r *OAuthRepository) DeleteRelay(ctx context.Context, id string) error {
	_, err := r.conn(ctx).ExecContext(ctx, `DELETE FROM oauth_native_relays WHERE hash=?`, id)
	return mapSQLiteError(err)
}

var _ domain.OAuthRelayRepo = (*OAuthRepository)(nil)

func (r *OAuthRepository) MatchRelay(ctx context.Context, id, browser, state string, now int64) (*domain.OAuthRelay, error) {
	return decodeRelay(r.conn(ctx).QueryRowContext(ctx, `SELECT hash,challenge,pair_hash,provider,platform,config_id,expires_at,attempts,browser_hash,state_hash,subject,factor FROM oauth_native_relays
   WHERE hash=? AND browser_hash=? AND state_hash=? AND expires_at>? AND subject=''`, id, browser, state, now))
}

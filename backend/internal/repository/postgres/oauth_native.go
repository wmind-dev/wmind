package postgres

import (
	"context"
	"github.com/woliubang256/wmind/backend/internal/domain"
)

type relayRow interface{ Scan(...any) error }

func decodeRelay(row relayRow) (*domain.OAuthRelay, error) {
	var a domain.OAuthRelay
	err := row.Scan(&a.Hash, &a.Challenge, &a.PairHash, &a.Provider, &a.Platform, &a.ConfigID, &a.ExpiresAt, &a.Attempts, &a.BrowserHash, &a.StateHash, &a.Subject, &a.Factor)
	if err != nil {
		return nil, mapPGError(err)
	}
	return &a, nil
}
func (r *OAuthRepository) CreateRelay(ctx context.Context, a domain.OAuthRelay, now int64) error {
	c := r.conn(ctx)
	if _, err := c.Exec(ctx, `DELETE FROM oauth_native_relays WHERE expires_at <= $1`, now); err != nil {
		return mapPGError(err)
	}
	_, err := c.Exec(ctx, `INSERT INTO oauth_native_relays(hash,challenge,pair_hash,provider,platform,config_id,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`, a.Hash, a.Challenge, a.PairHash, a.Provider, a.Platform, a.ConfigID, a.ExpiresAt)
	return mapPGError(err)
}
func (r *OAuthRepository) LockRelay(ctx context.Context, id, challenge string, now int64) (*domain.OAuthRelay, error) {
	return decodeRelay(r.conn(ctx).QueryRow(ctx, `UPDATE oauth_native_relays SET expires_at=expires_at WHERE hash=$1 AND challenge=$2 AND expires_at>$3 RETURNING hash,challenge,pair_hash,provider,platform,config_id,expires_at,attempts,browser_hash,state_hash,subject,factor`, id, challenge, now))
}
func (r *OAuthRepository) PairRelay(ctx context.Context, id, pair, browser string, now int64) (*domain.OAuthRelay, error) {
	return decodeRelay(r.conn(ctx).QueryRow(ctx, `UPDATE oauth_native_relays SET attempts=attempts+1, browser_hash=CASE WHEN pair_hash=$1 THEN $2 ELSE '' END WHERE hash=$3 AND expires_at>$4 AND attempts<5 AND browser_hash='' RETURNING hash,challenge,pair_hash,provider,platform,config_id,expires_at,attempts,browser_hash,state_hash,subject,factor`, pair, browser, id, now))
}
func (r *OAuthRepository) SetRelayState(ctx context.Context, id, state string) error {
	_, err := r.conn(ctx).Exec(ctx, `UPDATE oauth_native_relays SET state_hash=$1 WHERE hash=$2 AND state_hash=''`, state, id)
	return mapPGError(err)
}
func (r *OAuthRepository) FinishRelay(ctx context.Context, id, browser, state, subject string, now int64) error {
	var acknowledged string
	err := r.conn(ctx).QueryRow(ctx, `UPDATE oauth_native_relays SET subject=$1,state_hash='' WHERE hash=$2 AND browser_hash=$3 AND state_hash=$4 AND subject='' AND expires_at>$5 RETURNING hash`, subject, id, browser, state, now).Scan(&acknowledged)
	return mapPGError(err)
}
func (r *OAuthRepository) SetRelayFactor(ctx context.Context, id, factor string) error {
	_, err := r.conn(ctx).Exec(ctx, `UPDATE oauth_native_relays SET factor=$1 WHERE hash=$2`, factor, id)
	return mapPGError(err)
}
func (r *OAuthRepository) DeleteRelay(ctx context.Context, id string) error {
	_, err := r.conn(ctx).Exec(ctx, `DELETE FROM oauth_native_relays WHERE hash=$1`, id)
	return mapPGError(err)
}

var _ domain.OAuthRelayRepo = (*OAuthRepository)(nil)

func (r *OAuthRepository) MatchRelay(ctx context.Context, id, browser, state string, now int64) (*domain.OAuthRelay, error) {
	return decodeRelay(r.conn(ctx).QueryRow(ctx, `SELECT hash,challenge,pair_hash,provider,platform,config_id,expires_at,attempts,browser_hash,state_hash,subject,factor FROM oauth_native_relays
   WHERE hash=$1 AND browser_hash=$2 AND state_hash=$3 AND expires_at>$4 AND subject=''`, id, browser, state, now))
}

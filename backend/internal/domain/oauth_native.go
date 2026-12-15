package domain

import "context"

type OAuthRelay struct {
	Hash, Challenge, PairHash, Provider, Platform, ConfigID, BrowserHash, StateHash, Subject, Factor string
	Attempts                                                                                         int
	ExpiresAt                                                                                        int64
}

// Lock participates in a caller-owned transaction. It returns the row only
// if both proof and lifetime are correct. No token is ever persisted here.
type OAuthRelayRepo interface {
	CreateRelay(context.Context, OAuthRelay, int64) error
	LockRelay(context.Context, string, string, int64) (*OAuthRelay, error)
	PairRelay(context.Context, string, string, string, int64) (*OAuthRelay, error)
	SetRelayState(context.Context, string, string) error
	MatchRelay(context.Context, string, string, string, int64) (*OAuthRelay, error)
	FinishRelay(context.Context, string, string, string, string, int64) error
	SetRelayFactor(context.Context, string, string) error
	DeleteRelay(context.Context, string) error
}

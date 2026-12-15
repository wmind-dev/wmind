package domain

import "context"

// OAuthAttempt contains only short-lived server-side values. UserID zero means
// login; a binding attempt records the initiating authenticated user and sid.
type OAuthAttempt struct {
	StateHash, BrowserHash, Provider, ConfigID, Nonce, Verifier, SessionID string
	UserID, ExpiresAt                                                      int64
}

type OAuthRepository interface {
	Create(context.Context, OAuthAttempt, int64) error
	Consume(context.Context, OAuthAttempt, int64) (*OAuthAttempt, error)
	Bind(context.Context, string, string, string, int64) error
	Subject(context.Context, string, string, int64) (string, error)
	Owner(context.Context, string, string, string) (int64, error)
	Unbind(context.Context, string, string, string, int64) error
}

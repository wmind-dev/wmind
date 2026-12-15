package oauth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"time"

	"github.com/woliubang256/wmind/backend/internal/domain"
)

func secret() string {
	var value [32]byte
	rand.Read(value[:])
	return base64.RawURLEncoding.EncodeToString(value[:])
}

func hashSecret(value string) string {
	s := sha256.Sum256([]byte(value))
	return hex.EncodeToString(s[:])
}

// NewAttempt returns the two public-flow random values in memory only. Store
// browser separately in a Secure HttpOnly SameSite=Lax callback cookie.
func NewAttempt(provider, configID, sessionID string, userID int64, now time.Time) (state, browser string, record domain.OAuthAttempt) {
	state, browser = secret(), secret()
	record = domain.OAuthAttempt{StateHash: hashSecret(state), BrowserHash: hashSecret(browser), Provider: provider,
		ConfigID: configID, Nonce: secret(), Verifier: secret(), SessionID: sessionID,
		UserID: userID, ExpiresAt: now.Add(5 * time.Minute).Unix()}
	return
}

func AttemptKey(state, browser, provider, configID, sessionID string, userID int64) (domain.OAuthAttempt, error) {
	if !opaque(state) || !opaque(browser) {
		return domain.OAuthAttempt{}, ErrIdentity
	}
	return domain.OAuthAttempt{StateHash: hashSecret(state), BrowserHash: hashSecret(browser), Provider: provider,
		ConfigID: configID, SessionID: sessionID, UserID: userID}, nil
}

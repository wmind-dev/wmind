package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
)

// LoginSession deliberately excludes token hashes, the raw user agent and database IDs.
type LoginSession struct {
	ID           string    `json:"id"`
	Platform     string    `json:"platform"`
	Device       string    `json:"device"`
	CreatedAt    time.Time `json:"createdAt"`
	LastActiveAt time.Time `json:"lastActiveAt"`
	Current      bool      `json:"current"`
}

func sessionPlatform(platform string) string {
	switch platform {
	case "desktop":
		return "desktop"
	case "mobile", "ios", "android":
		return "mobile"
	default:
		return "web"
	}
}

// The UA can only select fixed display strings. Reapply on read for pre-0007 rows.
func deviceLabel(platform, agent string) string {
	agent = strings.ToLower(agent)
	var os, client string
	switch {
	case strings.Contains(agent, "android"):
		os = "Android"
	case strings.Contains(agent, "iphone"), strings.Contains(agent, "ipad"), strings.Contains(agent, "ios"):
		os = "iOS"
	case strings.Contains(agent, "windows"):
		os = "Windows"
	case strings.Contains(agent, "macintosh"), strings.Contains(agent, "mac os"), strings.Contains(agent, "macos"), strings.Contains(agent, "darwin"):
		os = "macOS"
	case strings.Contains(agent, "cros"):
		os = "ChromeOS"
	case strings.Contains(agent, "linux"):
		os = "Linux"
	}
	switch sessionPlatform(platform) {
	case "desktop":
		client = "Wmind Desktop"
	case "mobile":
		client = "Wmind Mobile"
	default:
		switch {
		case strings.Contains(agent, "edg/"), strings.Contains(agent, "edga/"), strings.Contains(agent, "edgios/"), strings.Contains(agent, "edge"):
			client = "Edge"
		case strings.Contains(agent, "firefox"), strings.Contains(agent, "fxios"):
			client = "Firefox"
		case strings.Contains(agent, "opr/"), strings.Contains(agent, "opera"):
			client = "Opera"
		case strings.Contains(agent, "chrome/"), strings.Contains(agent, "crios"), strings.HasPrefix(agent, "chrome "), agent == "chrome":
			client = "Chrome"
		case strings.Contains(agent, "safari"):
			client = "Safari"
		}
	}
	if client == "" {
		return os
	}
	if os == "" {
		return client
	}
	return client + " · " + os
}

func (s *AuthService) ListLoginSessions(ctx context.Context, userID int64, current string) ([]LoginSession, error) {
	rows, err := s.tokens.ListSessions(ctx, userID, s.now())
	if err != nil {
		return nil, apperr.Wrap(apperr.CodeInternalError, err)
	}
	sessions := make([]LoginSession, 0, len(rows))
	found := false
	for _, row := range rows {
		self := row.SessionID == current
		found = found || self
		sessions = append(sessions, LoginSession{
			ID: row.SessionID, Platform: sessionPlatform(row.Platform), Device: deviceLabel(row.Platform, row.Device),
			CreatedAt: row.SessionStartedAt, LastActiveAt: row.LastActiveAt, Current: self,
		})
	}
	if !found {
		return nil, apperr.New(apperr.CodeAuthTokenInvalid, "")
	}
	return sessions, nil
}

// Recheck both sessions after taking the same lock as refresh. An already
// kicked device waiting behind a concurrent request must not kick its caller.
func (s *AuthService) RevokeLoginSession(ctx context.Context, uid, current, target string) error {
	if target == current || target == "" {
		return apperr.New(apperr.CodeBadRequest, "")
	}
	user, err := s.Me(ctx, uid)
	if err != nil {
		return err
	}
	return s.withTwoFactor(ctx, user, func(ctx context.Context, _ *domain.TwoFactorState) error {
		now := s.now()
		if _, err := s.tokens.SessionActivity(ctx, user.ID, current, now); err != nil {
			if errors.Is(err, domain.ErrNotFound) {
				return apperr.New(apperr.CodeAuthTokenInvalid, "")
			}
			return err
		}
		if _, err := s.tokens.SessionActivity(ctx, user.ID, target, now); err != nil {
			if errors.Is(err, domain.ErrNotFound) {
				return apperr.New(apperr.CodeResourceNotFound, "")
			}
			return err
		}
		_, err := s.tokens.RevokeSession(ctx, user.ID, target, now)
		return err
	})
}

// A single indexed read per Bearer request, independent of local caches and
// JWT lifetime. Tracking activity must not turn every request into a write.
func (s *AuthService) checkSession(ctx context.Context, userID int64, sid string) error {
	if sid == "" {
		return apperr.New(apperr.CodeAuthTokenExpired, "")
	}
	now := s.now()
	last, err := s.tokens.SessionActivity(ctx, userID, sid, now)
	if errors.Is(err, domain.ErrNotFound) {
		return apperr.New(apperr.CodeAuthTokenInvalid, "")
	}
	if err != nil {
		return apperr.Wrap(apperr.CodeInternalError, err)
	}
	if now.Sub(last) >= time.Minute {
		if err := s.tokens.TouchSession(ctx, userID, sid, now); err != nil {
			return apperr.Wrap(apperr.CodeInternalError, err)
		}
	}
	return nil
}

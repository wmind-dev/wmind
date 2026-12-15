package service

import (
	"context"
	"errors"

	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/oauth"
	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
)

// GoogleOAuth connects verification to existing Wmind authentication without
// enabling an HTTP entry point by itself. The settings closure must read a
// fresh disabled-by-default configuration snapshot for every invocation.
type GoogleOAuth struct {
	auth     *AuthService
	repo     domain.OAuthRepository
	name     string
	config   func(context.Context) (oauth.Google, bool)
	exchange func(context.Context, oauth.Google, string, string, string) (string, error)
}

func NewGoogleOAuth(auth *AuthService, repo domain.OAuthRepository, config func(context.Context) (oauth.Google, bool)) *GoogleOAuth {
	return NewProviderOAuth("google", auth, repo, config)
}
func NewProviderOAuth(name string, auth *AuthService, repo domain.OAuthRepository, config func(context.Context) (oauth.Google, bool)) *GoogleOAuth {
	return &GoogleOAuth{name: name, auth: auth, repo: repo, config: config, exchange: func(ctx context.Context, g oauth.Google, code, nonce, verifier string) (string, error) {
		return g.Exchange(ctx, code, nonce, verifier)
	}}
}

func (s *GoogleOAuth) current(ctx context.Context) (oauth.Google, string, error) {
	g, enabled := s.config(ctx)
	if !enabled || g.Name() != s.name {
		return g, "", oauth.ErrUnavailable
	}
	id, err := g.ConfigIdentity()
	return g, id, err
}

type GoogleStart struct{ Location, Browser string }

// StartLogin only prepares an attempt. The future HTTP adapter must use an
// exact same-origin POST and set Browser in a secure HttpOnly host-only cookie.
func (s *GoogleOAuth) StartLogin(ctx context.Context) (GoogleStart, error) {
	return s.start(ctx, "", 0)
}

// StartBinding requires proof of the initiating Wmind login and fresh
// credentials. Existing native/browser credentials aren't sent to Google.
func (s *GoogleOAuth) StartBinding(ctx context.Context, uid, sid, password, factor string) (GoogleStart, error) {
	u, err := s.auth.twoFactorUser(ctx, uid, password)
	if err != nil {
		return GoogleStart{}, err
	}
	if sid == "" {
		return GoogleStart{}, oauth.ErrIdentity
	}
	var reply GoogleStart
	err = s.auth.withTwoFactor(ctx, u, func(ctx context.Context, state *domain.TwoFactorState) error {
		if err := s.checkSession(ctx, u.ID, sid); err != nil {
			return err
		}
		if state.Enabled {
			valid, err := s.auth.verifyFactor(u, state, factor)
			if err != nil {
				return err
			}
			if !valid {
				return s.auth.factorFailure("manage-2fa:" + uid)
			}
			if err := s.auth.saveTwoFactor(ctx, u, state); err != nil {
				return err
			}
		}
		reply, err = s.start(ctx, sid, u.ID)
		return err
	})
	return reply, err
}

func (s *GoogleOAuth) start(ctx context.Context, sid string, userID int64) (GoogleStart, error) {
	g, cfg, err := s.current(ctx)
	if err != nil {
		return GoogleStart{}, err
	}
	now := s.auth.now()
	state, browser, a := oauth.NewAttempt(s.name, cfg, sid, userID, now)
	location, err := g.Authorize(state, a.Nonce, a.Verifier)
	if err != nil {
		return GoogleStart{}, err
	}
	if err := s.repo.Create(ctx, a, now.Unix()); err != nil {
		return GoogleStart{}, err
	}
	return GoogleStart{Location: location, Browser: browser}, nil
}

func (s *GoogleOAuth) checkSession(ctx context.Context, userID int64, sid string) error {
	sessions, err := s.auth.tokens.ListSessions(ctx, userID, s.auth.now())
	if err != nil {
		return err
	}
	for _, v := range sessions {
		if v.SessionID == sid {
			return nil
		}
	}
	return oauth.ErrIdentity
}

func (s *GoogleOAuth) redeem(ctx context.Context, state, browser, code, sid string, userID int64) (oauth.Google, string, string, error) {
	g, cfg, err := s.current(ctx)
	if err != nil {
		return g, "", "", err
	}
	k, err := oauth.AttemptKey(state, browser, s.name, cfg, sid, userID)
	if err != nil {
		return g, "", "", err
	}
	a, err := s.repo.Consume(ctx, k, s.auth.now().Unix())
	if err != nil {
		return g, "", "", oauth.ErrIdentity
	}
	sub, err := s.exchange(ctx, g, code, a.Nonce, a.Verifier)
	if err != nil {
		return g, "", "", err
	}
	if err := s.stillEnabled(ctx, cfg); err != nil {
		return g, "", "", err
	}
	return g, cfg, sub, nil
}

func (s *GoogleOAuth) stillEnabled(ctx context.Context, want string) error {
	_, cfg, err := s.current(ctx)
	if err != nil || cfg != want {
		return oauth.ErrUnavailable
	}
	return nil
}

// FinishLogin never looks up e-mail or creates users. If activated for HTTP it
// must be called outside a SQL transaction so a failed swap cannot restore state.
func (s *GoogleOAuth) FinishLogin(ctx context.Context, state, browser, code string) (*AuthResult, error) {
	g, cfg, sub, err := s.redeem(ctx, state, browser, code, "", 0)
	if err != nil {
		return nil, err
	}
	return s.issueLinked(ctx, g, cfg, sub, SessionMeta{Platform: "web"})
}
func (s *GoogleOAuth) issueLinked(ctx context.Context, g oauth.Google, cfg, sub string, meta SessionMeta) (*AuthResult, error) {
	id, err := s.repo.Owner(ctx, s.name, g.ClientID, sub)
	if err != nil {
		return nil, oauth.ErrIdentity
	}
	u, err := s.auth.users.GetByID(ctx, id)
	if err != nil {
		return nil, oauth.ErrIdentity
	}
	var result *AuthResult
	err = s.auth.withTwoFactor(ctx, u, func(ctx context.Context, sec *domain.TwoFactorState) error {
		if err := s.stillEnabled(ctx, cfg); err != nil {
			return err
		}
		owner, err := s.repo.Owner(ctx, s.name, g.ClientID, sub)
		if err != nil || owner != u.ID {
			return oauth.ErrIdentity
		}
		if sec.Enabled {
			result, err = s.auth.beginTwoFactorLogin(ctx, u, sec)
			if err == nil {
				result.GoogleConfigID = cfg
			}
			return err
		}
		now := s.auth.now()
		if err := s.auth.users.TouchLastLogin(ctx, u.ID, now); err != nil {
			return err
		}
		u.LastLoginAt = &now
		result, err = s.auth.issueSession(ctx, u, meta)
		return err
	})
	return result, err
}

// FinishBinding begins from the Wmind principal/sid from an independently
// authenticated request, not identity parameters supplied by the redirect URL.
func (s *GoogleOAuth) FinishBinding(ctx context.Context, state, browser, code, uid, sid string) error {
	u, err := s.auth.users.GetByUID(ctx, uid)
	if errors.Is(err, domain.ErrNotFound) || sid == "" {
		return oauth.ErrIdentity
	}
	if err != nil {
		return err
	}
	g, cfg, sub, err := s.redeem(ctx, state, browser, code, sid, u.ID)
	if err != nil {
		return err
	}
	return s.auth.withTwoFactor(ctx, u, func(ctx context.Context, _ *domain.TwoFactorState) error {
		if err := s.stillEnabled(ctx, cfg); err != nil {
			return err
		}
		if err := s.checkSession(ctx, u.ID, sid); err != nil {
			return err
		}
		err := s.repo.Bind(ctx, s.name, g.ClientID, sub, u.ID)
		if err != nil {
			return apperr.New(apperr.CodeAuthInvalidCredentials, "")
		}
		return nil
	})
}

func (s *GoogleOAuth) Bound(ctx context.Context, clientID, uid string) (bool, error) {
	u, err := s.auth.users.GetByUID(ctx, uid)
	if err != nil {
		return false, err
	}
	_, err = s.repo.Subject(ctx, s.name, clientID, u.ID)
	if errors.Is(err, domain.ErrNotFound) {
		return false, nil
	}
	return err == nil, err
}

func (s *GoogleOAuth) Unbind(ctx context.Context, clientID, uid, sid, password, factor string) error {
	u, err := s.auth.twoFactorUser(ctx, uid, password)
	if err != nil {
		return err
	}
	return s.auth.withTwoFactor(ctx, u, func(ctx context.Context, state *domain.TwoFactorState) error {
		if err := s.checkSession(ctx, u.ID, sid); err != nil {
			return err
		}
		if state.Enabled {
			valid, err := s.auth.verifyFactor(u, state, factor)
			if err != nil {
				return err
			}
			if !valid {
				return s.auth.factorFailure("manage-2fa:" + uid)
			}
		}
		sub, err := s.repo.Subject(ctx, s.name, clientID, u.ID)
		if err != nil {
			return err
		}
		if err := s.repo.Unbind(ctx, s.name, clientID, sub, u.ID); err != nil {
			return err
		}
		if state.Enabled {
			// An OAuth callback may already have issued an unfinished 2FA
			// challenge. Clear pending challenges, not active sessions.
			state.Challenges = nil
			return s.auth.saveTwoFactor(ctx, u, state)
		}
		return nil
	})
}

func (s *GoogleOAuth) VerifyFactor(ctx context.Context, token, code, configID string) (*AuthResult, error) {
	return s.auth.verifyTwoFactorLogin(ctx, token, code, SessionMeta{Platform: "web"}, func(ctx context.Context) error { return s.stillEnabled(ctx, configID) })
}

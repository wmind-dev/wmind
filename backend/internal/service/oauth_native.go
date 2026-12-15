package service

import (
	"context"
	"errors"
	"net/url"
	"strings"

	"github.com/woliubang256/wmind/backend/internal/auth"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/oauth"
	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
)

type NativeOAuth struct {
	repo            domain.OAuthRelayRepo
	tx              domain.TxManager
	cipher          *auth.TwoFactorCipher
	google, linuxdo *GoogleOAuth
}

func NewNativeOAuth(repo domain.OAuthRelayRepo, tx domain.TxManager, cipher *auth.TwoFactorCipher, google, linuxdo *GoogleOAuth) *NativeOAuth {
	return &NativeOAuth{repo: repo, tx: tx, cipher: cipher, google: google, linuxdo: linuxdo}
}

func (s *NativeOAuth) find(name string) *GoogleOAuth {
	switch name {
	case "google":
		return s.google
	case "linuxdo":
		return s.linuxdo
	}
	return nil
}

type NativeOAuthStart struct {
	AttemptID        string `json:"attemptId"`
	AuthorizationURL string `json:"authorizationUrl"`
	UserCode         string `json:"userCode"`
	ExpiresIn        int    `json:"expiresIn"`
}

func (s *NativeOAuth) Start(ctx context.Context, name, platform, challenge string) (NativeOAuthStart, error) {
	p := s.find(name)
	if p == nil || !oauth.IsRelaySecret(challenge) || platform != "mobile" && platform != "desktop" {
		return NativeOAuthStart{}, oauth.ErrIdentity
	}
	g, cfg, err := p.current(ctx)
	if err != nil {
		return NativeOAuthStart{}, err
	}
	attempt, code := oauth.RelayRandom(), oauth.PairCode()
	now := p.auth.now().Unix()
	a := domain.OAuthRelay{Hash: oauth.RelayHash(attempt), PairHash: oauth.RelayHash(code), Challenge: challenge,
		Provider: name, Platform: platform, ConfigID: cfg, ExpiresAt: now + 300}
	if err := s.repo.CreateRelay(ctx, a, now); err != nil {
		return NativeOAuthStart{}, err
	}
	return NativeOAuthStart{AttemptID: attempt, AuthorizationURL: g.Origin + "/api/v1/auth/oauth/native/open?attempt=" + url.QueryEscape(attempt),
		UserCode: code, ExpiresIn: 300}, nil
}

// Pair only records a provider attempt after the browser confirms possession
// of the independent client code. A wrong code commits its attempt counter.
func (s *NativeOAuth) Pair(ctx context.Context, id, browser, code string) (string, error) {
	if !oauth.IsRelaySecret(id) || !oauth.IsRelaySecret(browser) {
		return "", oauth.ErrIdentity
	}
	hash, browserHash := oauth.RelayHash(id), oauth.RelayHash(browser)
	var location string
	var rejected error
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		// Invalid-looking guesses still count; they cannot match a valid code.
		now := s.google.auth.now()
		relay, err := s.repo.PairRelay(ctx, hash, oauth.RelayHash(code), browserHash, now.Unix())
		if errors.Is(err, domain.ErrNotFound) {
			rejected = oauth.ErrIdentity
			return nil
		}
		if err != nil {
			return err
		}
		if relay.BrowserHash != browserHash {
			rejected = oauth.ErrIdentity
			return nil
		}
		p := s.find(relay.Provider)
		if p == nil {
			return oauth.ErrUnavailable
		}
		g, cfg, err := p.current(ctx)
		if err != nil || cfg != relay.ConfigID {
			return oauth.ErrUnavailable
		}
		state, _, a := oauth.NewAttempt(g.Name(), cfg, "", 0, now)
		a.BrowserHash = browserHash
		a.ExpiresAt = relay.ExpiresAt
		location, err = g.Authorize(state, a.Nonce, a.Verifier)
		if err != nil {
			return err
		}
		if err = p.repo.Create(ctx, a, now.Unix()); err != nil {
			return err
		}
		return s.repo.SetRelayState(ctx, hash, oauth.RelayHash(state))
	})
	if err == nil {
		err = rejected
	}
	return location, err
}

// Callback cannot issue a Wmind login. Its only effect is to remember a
// verified, already linked subject for the original app proof to redeem.
func (s *NativeOAuth) Callback(ctx context.Context, name, id, browser, state, code string) error {
	p := s.find(name)
	if p == nil || !oauth.IsRelaySecret(id) || !oauth.IsRelaySecret(browser) || !oauth.IsRelaySecret(state) {
		return oauth.ErrIdentity
	}
	hash, browserHash, stateHash := oauth.RelayHash(id), oauth.RelayHash(browser), oauth.RelayHash(state)
	relay, err := s.repo.MatchRelay(ctx, hash, browserHash, stateHash, p.auth.now().Unix())
	if err != nil || relay.Provider != name {
		return oauth.ErrIdentity
	}
	g, cfg, err := p.current(ctx)
	if err != nil || cfg != relay.ConfigID {
		return oauth.ErrUnavailable
	}
	providerCfg, actual, sub, err := p.redeem(ctx, state, browser, code, "", 0)
	if err != nil || actual != cfg || providerCfg.ClientID != g.ClientID {
		return oauth.ErrIdentity
	}
	if _, err := p.repo.Owner(ctx, name, g.ClientID, sub); err != nil {
		return oauth.ErrIdentity
	}
	return s.repo.FinishRelay(ctx, hash, browserHash, stateHash, sub, p.auth.now().Unix())
}

func (s *NativeOAuth) Exchange(ctx context.Context, platform, id, verifier, code, device string) (status string, result *AuthResult, err error) {
	if !oauth.IsRelaySecret(id) || !oauth.IsRelaySecret(verifier) || platform != "desktop" && platform != "mobile" {
		return "", nil, oauth.ErrIdentity
	}
	hash := oauth.RelayHash(id)
	var rejected error
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		a, err := s.repo.LockRelay(ctx, hash, oauth.RelayProof(verifier), s.google.auth.now().Unix())
		if err != nil || platform != a.Platform {
			return oauth.ErrIdentity
		}
		p := s.find(a.Provider)
		if p == nil {
			return oauth.ErrUnavailable
		}
		g, cfg, err := p.current(ctx)
		if err != nil || cfg != a.ConfigID {
			return oauth.ErrUnavailable
		}
		if a.Subject == "" {
			status = "pending"
			return nil
		}
		meta := SessionMeta{Platform: platform, Device: device}
		if a.Factor == "" {
			result, err = p.issueLinked(ctx, g, cfg, a.Subject, meta)
			if err != nil {
				return err
			}
			if result.ChallengeToken != "" {
				factor, err := s.cipher.Encrypt(result.ChallengeToken, hash)
				if err != nil {
					return err
				}
				if err := s.repo.SetRelayFactor(ctx, hash, factor); err != nil {
					return err
				}
				status, result = "mfa", nil
				return nil
			}
		} else {
			if strings.TrimSpace(code) == "" {
				status = "mfa"
				return nil
			}
			factor, err := s.cipher.Decrypt(a.Factor, hash)
			if err != nil {
				return oauth.ErrIdentity
			}
			result, err = p.auth.verifyTwoFactorLogin(ctx, factor, code, meta, func(ctx context.Context) error {
				if err := p.stillEnabled(ctx, cfg); err != nil {
					return err
				}
				id, err := p.repo.Owner(ctx, g.Name(), g.ClientID, a.Subject)
				if err != nil {
					return oauth.ErrIdentity
				}
				user, err := p.auth.users.GetByID(ctx, id)
				if err != nil || !strings.HasPrefix(factor, user.UID+".") {
					return oauth.ErrIdentity
				}
				return nil
			})
			if err != nil {
				var appErr *apperr.Error
				if errors.As(err, &appErr) && (appErr.Code == apperr.CodeAuthTwoFactorInvalid || appErr.Code == apperr.CodeAuthTooManyAttempts) {
					rejected = err
					return nil // Persist attempts and limits in the same transaction.
				}
				return err
			}
		}
		status = "success"
		return s.repo.DeleteRelay(ctx, hash)
	})
	if err == nil {
		err = rejected
	}
	if err != nil {
		return "", nil, err
	}
	return status, result, nil
}

func (s *NativeOAuth) Matches(ctx context.Context, name, id, browser, state string) bool {
	p := s.find(name)
	if p == nil || !oauth.IsRelaySecret(id) || !oauth.IsRelaySecret(browser) || !oauth.IsRelaySecret(state) {
		return false
	}
	a, err := s.repo.MatchRelay(ctx, oauth.RelayHash(id), oauth.RelayHash(browser), oauth.RelayHash(state), p.auth.now().Unix())
	return err == nil && a.Provider == name
}

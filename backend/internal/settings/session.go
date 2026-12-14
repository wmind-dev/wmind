package settings

import (
	"context"
	"fmt"
	"time"

	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
)

var sessionPlatforms = [...]string{"web", "desktop", "mobile"}

func policyKeys(platform string) (string, string) {
	return "auth." + platform + "_access_seconds", "auth." + platform + "_refresh_seconds"
}

// Only explicitly supplied legacy variables override the platform defaults.
// These are fallback values, not writes to the settings table.
func (s *Snapshot) applySessionDefaults(cfg Config) error {
	for _, p := range sessionPlatforms {
		a, r := policyKeys(p)
		if cfg.EnvAccessTTL != 0 {
			s.values[a] = int64(cfg.EnvAccessTTL / time.Second)
		}
		if cfg.EnvRefreshTTL != 0 {
			s.values[r] = int64(cfg.EnvRefreshTTL / time.Second)
		}
		// A previously valid explicit refresh window of 16–30 minutes
		// should not break upgrades when the desktop default doubles.
		if cfg.EnvAccessTTL == 0 && s.Int(a) >= s.Int(r) && p == "desktop" {
			s.values[a] = s.values["auth.web_access_seconds"]
		}
		if s.Int(a) < 1 || s.Int(a) >= s.Int(r) {
			return fmt.Errorf("invalid %s session defaults: require 1s <= WMIND_ACCESS_TOKEN_TTL < WMIND_REFRESH_TOKEN_TTL", p)
		}
	}
	return nil
}

// SessionTTLs reads both values from the same immutable snapshot. Do not
// change a shared token issuer when two clients sign in concurrently.
func (s *Service) SessionTTLs(platform string) (access, refresh time.Duration) {
	a, r := policyKeys(platform)
	snapshot := s.Snapshot()
	return time.Duration(snapshot.Int(a)) * time.Second, time.Duration(snapshot.Int(r)) * time.Second
}

// Cross-field validation must see the current committed pair, not an older
// process-local snapshot. SQLite already serializes writers with BEGIN IMMEDIATE.
func (s *Service) validateSessionPatch(ctx context.Context, patch map[string]any) error {
	var current map[string]any
	for _, p := range sessionPlatforms {
		a, r := policyKeys(p)
		if patch[a] == nil && patch[r] == nil {
			continue
		}
		if current == nil {
			if locker, ok := s.repo.(interface{ LockSessionPolicy(context.Context) error }); ok {
				if err := locker.LockSessionPolicy(ctx); err != nil {
					return err
				}
			}
			values, err := s.readValues(ctx)
			if err != nil {
				return err
			}
			current = values
		}
		for _, key := range []string{a, r} {
			if patch[key] != nil {
				current[key] = patch[key]
			}
		}
		if current[a].(int64) >= current[r].(int64) {
			key := a
			if patch[r] != nil {
				key = r
			}
			return apperr.New(apperr.CodeSettingsInvalid, "").WithFieldErrors(map[string]string{key: "访问令牌有效期必须短于刷新令牌有效期"})
		}
	}
	return nil
}

func (s *Service) normalizeSessionPolicy(values map[string]any) {
	// A changed environment fallback can invalidate a previously valid
	// single-field override. Shorten access rather than extending refresh.
	for _, p := range sessionPlatforms {
		a, r := policyKeys(p)
		if values[a].(int64) >= values[r].(int64) {
			s.logger.Warn("访问令牌期限与刷新期限冲突，临时缩短访问期限", "platform", p)
			values[a] = min(s.defaults.values[a].(int64), values[r].(int64)-1)
		}
	}
}

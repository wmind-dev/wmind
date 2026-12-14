package settings_test

import (
	"testing"
	"time"

	"github.com/woliubang256/wmind/backend/internal/settings"
)

func TestSessionPolicyPatchUsesCurrentPairAndIsNotPublic(t *testing.T) {
	repo := newFakeRepo()
	svc := newService(t, repo)
	stale := newService(t, repo)
	for _, platform := range []string{"web", "desktop", "mobile"} {
		key := "auth." + platform + "_access_seconds"
		if _, ok := svc.Snapshot().Public()[key]; ok {
			t.Fatal("session settings must stay private")
		}
		for _, invalid := range []any{59, 7201, true, "60", 60.5} {
			_, err := svc.Update(t.Context(), map[string]any{key: invalid}, nil)
			if fieldErrors(t, err)[key] == "" {
				t.Fatal("invalid access accepted")
			}
		}
	}
	const a, r = "auth.web_access_seconds", "auth.web_refresh_seconds"
	for _, invalid := range []int{3599, 7776001} {
		_, err := svc.Update(t.Context(), map[string]any{r: invalid}, nil)
		if fieldErrors(t, err)[r] == "" {
			t.Fatal("invalid refresh accepted")
		}
	}
	if _, err := svc.Update(t.Context(), map[string]any{r: 3600}, nil); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []int{3600, 7200} {
		_, err := stale.Update(t.Context(), map[string]any{a: invalid, "site.name": "wrong"}, nil)
		if fieldErrors(t, err)[a] == "" || repo.snapshot()["site.name"] != "" {
			t.Fatal("used a stale pair or partially wrote a rejected update")
		}
	}
	if _, err := stale.Update(t.Context(), map[string]any{a: 7200, r: 7776000}, nil); err != nil {
		t.Fatal(err)
	}
	again := newService(t, repo)
	if err := again.Load(t.Context()); err != nil {
		t.Fatal(err)
	}
	if again.Snapshot().Int(a) != 7200 || again.Snapshot().Int(r) != 7776000 {
		t.Fatal("changed values did not survive reload")
	}
}

func TestSessionPolicyPreservesExplicitLegacyEnvironmentFallback(t *testing.T) {
	repo := newFakeRepo()
	cfg := settings.Config{EnvAccessTTL: 90 * time.Second, EnvRefreshTTL: 25 * time.Hour}
	svc, err := settings.New(repo, cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = svc.Update(t.Context(), map[string]any{"auth.desktop_access_seconds": 120}, nil); err != nil {
		t.Fatal(err)
	}
	for _, platform := range []string{"web", "desktop", "mobile"} {
		a, r := svc.SessionTTLs(platform)
		if platform == "desktop" && a != 120*time.Second || platform != "desktop" && a != 90*time.Second || r != 25*time.Hour {
			t.Fatal(platform, a, r)
		}
	}
}

func TestShortExistingRefreshWindowDoesNotBreakNewDesktopDefaults(t *testing.T) {
	svc, err := settings.New(newFakeRepo(), settings.Config{EnvRefreshTTL: 20 * time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	a, r := svc.SessionTTLs("desktop")
	if a != 15*time.Minute || r != 20*time.Minute {
		t.Fatal(a, r)
	}
	if _, err = settings.New(newFakeRepo(), settings.Config{EnvAccessTTL: 20 * time.Minute, EnvRefreshTTL: 20 * time.Minute}); err == nil {
		t.Fatal("invalid explicit pair accepted")
	}
}

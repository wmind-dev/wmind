package deskapi

import (
	"path/filepath"
	"testing"

	"github.com/woliubang256/wmind/backend/desktop/internal/cloud"
)

func TestHistoryCacheIsScopedToExactlyOneAccountAndSite(t *testing.T) {
	base := filepath.Join(t.TempDir(), "last-connection.json")
	client := func(site, uid string, rev bool) *cloud.Client {
		c, err := cloud.New(site, cloud.Session{UserUID: uid, NeedsLogin: rev})
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	a := client("https://one.example.test", "fixture-a", false)
	otherAccount := client("https://one.example.test", "fixture-b", false)
	otherSite := client("https://two.example.test", "fixture-a", false)
	revoked := client("https://one.example.test", "fixture-a", true)
	path := func(c *cloud.Client) string { return historyCachePath(base, historyIdentity(c)) }
	saveHistoryCache(path(a), 24)
	saveHistoryCache(path(otherAccount), 3)
	saveHistoryCache(path(a), 31)
	for _, tc := range []struct {
		c    *cloud.Client
		want int
	}{{a, 24}, {otherAccount, 3}, {otherSite, 10}, {revoked, 10}, {nil, 10}} {
		if got := cachedHistoryLimit(path(tc.c)); got != tc.want {
			t.Errorf("limit=%d, want %d", got, tc.want)
		}
	}
}

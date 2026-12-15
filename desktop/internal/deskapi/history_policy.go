package deskapi

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/woliubang256/wmind/backend/desktop/internal/cloud"
)

const historyPolicyKey = "maps.history_limit"
const offlineHistoryDefault = 10

func validHistoryLimit(v int) bool { return v >= 1 && v <= 30 }

func historyIdentity(client *cloud.Client) string {
	if client == nil {
		return ""
	}
	session := client.Session()
	if session.NeedsLogin || session.UserUID == "" || !strings.HasPrefix(session.ServerURL, "https://") {
		return ""
	}
	return aiScope(session)
}

func historyCachePath(last, identity string) string {
	if last == "" || identity == "" {
		return ""
	}
	return last + ".history-" + identity
}

func cachedHistoryLimit(path string) int {
	if path == "" {
		return offlineHistoryDefault
	}
	fi, err := os.Stat(path)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() > 4 {
		return offlineHistoryDefault
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return offlineHistoryDefault
	}
	value, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || !validHistoryLimit(value) {
		return offlineHistoryDefault
	}
	return value
}

func saveHistoryCache(path string, value int) {
	if path == "" || !validHistoryLimit(value) {
		return
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".wmind-history-*")
	if err != nil {
		return
	}
	defer os.Remove(f.Name())
	_, write := f.WriteString(strconv.Itoa(value))
	closeErr := f.Close()
	if write == nil && closeErr == nil {
		_ = os.Rename(f.Name(), path)
	}
}

func (a *api) applyHistoryLimit(ctx context.Context, value int) bool {
	if a.deps.Settings == nil || !validHistoryLimit(value) {
		return false
	}
	current := a.deps.Settings.Snapshot().Int(historyPolicyKey)
	if current == value {
		return true
	}
	_, err := a.deps.Settings.Update(ctx, map[string]any{historyPolicyKey: value}, nil)
	if err != nil {
		a.log().Warn("desktop: history retention unavailable")
		return false
	}
	return true
}

// Caller serializes connection changes. Applies the cache before returning
// the new connection to the renderer, never reusing another account's limit.
func (a *api) resetHistoryLimit(ctx context.Context) {
	if a.deps.HistoryContext != nil {
		ctx = a.deps.HistoryContext
	}
	id := historyIdentity(a.deps.Engine.Client())
	a.applyHistoryLimit(ctx, cachedHistoryLimit(historyCachePath(a.deps.LastConnectionPath, id)))
	if a.historyWake != nil {
		select {
		case a.historyWake <- struct{}{}:
		default:
		}
	}
}

func (a *api) refreshHistoryLimit(ctx context.Context) {
	a.connectionMu.Lock()
	client := a.deps.Engine.Client()
	id := historyIdentity(client)
	if id == "" {
		a.applyHistoryLimit(ctx, offlineHistoryDefault)
	}
	a.connectionMu.Unlock()
	if id == "" {
		return
	}
	req, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	value, err := client.HistoryRetention(req)
	a.connectionMu.Lock()
	defer a.connectionMu.Unlock()
	if ctx.Err() != nil || a.deps.Engine.Client() != client {
		return
	}
	if historyIdentity(client) != id {
		if historyIdentity(client) == "" {
			a.applyHistoryLimit(ctx, offlineHistoryDefault)
		}
		return
	}
	if err == nil && a.applyHistoryLimit(ctx, value) {
		saveHistoryCache(historyCachePath(a.deps.LastConnectionPath, id), value)
	}
}

func (a *api) runHistoryPolicy(ctx context.Context) {
	interval := time.NewTicker(time.Minute)
	defer interval.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-a.historyWake:
		case <-interval.C:
		}
		a.refreshHistoryLimit(ctx)
	}
}

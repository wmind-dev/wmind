package cloud

import (
	"context"
	"net/http"
	"strings"
)

// HistoryRetention uses only this client's authenticated same-origin API.
// Client.send forbids redirects; an old server's missing value is not a policy.
func (c *Client) HistoryRetention(ctx context.Context) (int, error) {
	if !strings.HasPrefix(c.baseURL, "https://") {
		return 0, ErrUnavailable
	}
	var policy struct {
		VersionLimit int `json:"mapHistoryRetention"`
	}
	status, _, err := c.do(ctx, http.MethodGet, "/api/v1/site/config", nil, &policy, true)
	if err != nil {
		return 0, err
	}
	if status != http.StatusOK || policy.VersionLimit < 1 || policy.VersionLimit > 30 {
		return 0, ErrUnavailable
	}
	return policy.VersionLimit, nil
}

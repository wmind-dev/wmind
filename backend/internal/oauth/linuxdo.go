package oauth

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
)

const linuxAuthorize = "https://connect.linux.do/oauth2/authorize"
const linuxToken = "https://connect.linux.do/oauth2/token"
const linuxUser = "https://connect.linux.do/api/user"

// Linux DO documents only the confidential authorization-code flow: the
// exchange is server-only, and no claims about provider PKCE are made.
func (g Google) linuxSubject(ctx context.Context, form url.Values) (string, error) {
	var token struct {
		AccessToken string `json:"access_token"`
		TokenType   string `json:"token_type"`
	}
	if err := g.request(ctx, linuxToken, form, &token); err != nil {
		return "", err
	}
	if len(token.AccessToken) == 0 || len(token.AccessToken) > 2048 ||
		strings.ContainsAny(token.AccessToken, " \t\r\n") ||
		(token.TokenType != "" && !strings.EqualFold(token.TokenType, "bearer")) {
		return "", ErrIdentity
	}
	var user struct {
		ID     json.Number `json:"id"`
		Active bool        `json:"active"`
	}
	if err := g.requestWithBearer(ctx, linuxUser, nil, token.AccessToken, &user); err != nil {
		return "", err
	}
	id, err := strconv.ParseUint(string(user.ID), 10, 64)
	if err != nil || id == 0 || !user.Active {
		return "", ErrIdentity
	}
	return strconv.FormatUint(id, 10), nil
}

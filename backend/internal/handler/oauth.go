package handler

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/woliubang256/wmind/backend/internal/auth"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/httpapi/middleware"
	"github.com/woliubang256/wmind/backend/internal/httpapi/response"
	"github.com/woliubang256/wmind/backend/internal/oauth"
	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
	"github.com/woliubang256/wmind/backend/internal/service"
)

func (g *GoogleHandler) settingKey() string    { return "auth." + g.name + "_oauth_private" }
func (g *GoogleHandler) path() string          { return "/api/v1/auth/oauth/" + g.name }
func (g *GoogleHandler) attemptCookie() string { return "__Host-wmind_" + g.name + "_attempt" }
func (g *GoogleHandler) factorCookie() string  { return "__Host-wmind_" + g.name + "_factor" }

type GoogleHandler struct {
	native   *NativeOAuthHandler
	h        *AuthHandler
	svc      *service.GoogleOAuth
	settings domain.SettingsRepo
	tx       domain.TxManager
	cipher   *auth.TwoFactorCipher
	origin   func() string
	name     string
}

type googleConfig struct {
	Revision string `json:"revision,omitempty"`
	Enabled  bool   `json:"enabled"`
	ClientID string `json:"clientId"`
	Secret   string `json:"secret"`
}

func NewGoogleHandler(h *AuthHandler, svc *service.AuthService, store domain.OAuthRepository, settings domain.SettingsRepo,
	tx domain.TxManager, key string, origin func() string) (*GoogleHandler, error) {
	return NewProviderHandler("google", h, svc, store, settings, tx, key, origin)
}
func NewProviderHandler(name string, h *AuthHandler, svc *service.AuthService, store domain.OAuthRepository, settings domain.SettingsRepo, tx domain.TxManager, key string, origin func() string) (*GoogleHandler, error) {
	if name != "google" && name != "linuxdo" {
		return nil, oauth.ErrUnavailable
	}

	cipher, err := auth.NewTwoFactorCipher(key)
	if err != nil {
		return nil, err
	}
	safe := *h
	safe.cookie.Secure = true
	g := &GoogleHandler{name: name, h: &safe, settings: settings, tx: tx, cipher: cipher, origin: origin}
	g.svc = service.NewProviderOAuth(name, svc, store, func(ctx context.Context) (oauth.Google, bool) {
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		config, err := g.read(ctx)
		if err != nil || !config.Enabled {
			return oauth.Google{}, false
		}
		provider, err := g.provider(config)
		return provider, err == nil
	})
	return g, nil
}

func (g *GoogleHandler) read(ctx context.Context) (googleConfig, error) {
	rows, err := g.settings.List(ctx)
	if err != nil {
		return googleConfig{}, err
	}
	var cfg googleConfig
	for _, row := range rows {
		if row.Key == g.settingKey() {
			err := json.Unmarshal([]byte(row.Value), &cfg)
			return cfg, err
		}
	}
	return cfg, nil
}
func (g *GoogleHandler) provider(cfg googleConfig) (oauth.Google, error) {
	key, err := g.cipher.Decrypt(cfg.Secret, g.settingKey())
	if err != nil {
		return oauth.Google{}, oauth.ErrUnavailable
	}
	o := oauth.Google{Provider: g.name, Origin: g.origin(), ClientID: cfg.ClientID, ClientSecret: key, Revision: cfg.Revision}
	_, err = o.ConfigIdentity()
	return o, err
}
func (g *GoogleHandler) view(cfg googleConfig) gin.H {
	_, err := g.provider(cfg)
	return gin.H{"enabled": cfg.Enabled, "available": cfg.Enabled && err == nil, "clientId": cfg.ClientID, "configuredSecret": cfg.Secret != "", "callback": g.origin() + g.path() + "/callback"}
}
func (g *GoogleHandler) availability(c *gin.Context) {
	cfg, err := g.read(c.Request.Context())
	_, providerErr := g.provider(cfg)
	c.Header("Cache-Control", "no-store")
	response.OK(c, gin.H{"nativeAvailable": g.native != nil && err == nil && providerErr == nil && cfg.Enabled && g.sameHost(c), "available": err == nil && providerErr == nil && cfg.Enabled && g.sameHost(c)})
}
func (g *GoogleHandler) sameHost(c *gin.Context) bool {
	u, err := url.Parse(g.origin())
	return err == nil && u.Scheme == "https" && u.Host == c.Request.Host && u.Path == "" && u.RawQuery == "" && u.Fragment == "" && u.User == nil
}
func (g *GoogleHandler) post(c *gin.Context) bool {
	if !g.sameHost(c) || c.GetHeader("Origin") != g.origin() || c.GetHeader(NativeClientHeader) != "" {
		response.Fail(c, apperr.New(apperr.CodeAuthForbidden, ""))
		return false
	}
	return allowSessionRequest(c, true, false)
}
func googleFailure(c *gin.Context) {
	response.Fail(c, apperr.New(apperr.CodeAuthInvalidCredentials, ""))
}
func putGoogleCookie(c *gin.Context, name, value string, age int) {
	http.SetCookie(c.Writer, &http.Cookie{Name: name, Value: value, Path: "/", MaxAge: age, Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode})
}
func (g *GoogleHandler) startLogin(c *gin.Context) {
	if !g.post(c) {
		return
	}
	var empty struct{}
	if !bindAuthJSON(c, &empty) {
		return
	}
	start, err := g.svc.StartLogin(c.Request.Context())
	if err != nil {
		googleFailure(c)
		return
	}
	putGoogleCookie(c, g.attemptCookie(), start.Browser, 300)
	response.OK(c, gin.H{"location": start.Location})
}
func (g *GoogleHandler) secretInput(c *gin.Context) (string, string, bool) {
	if !g.post(c) {
		return "", "", false
	}
	var in struct {
		loginRequest
		Code string `json:"code"`
	}
	if !bindAuthJSON(c, &in) {
		return "", "", false
	}
	if g.h.loginEncryption == nil {
		googleFailure(c)
		return "", "", false
	}
	pass, err := g.h.loginEncryption.Decrypt(c.Request.Context(), in.Identifier, in.ChallengeID, in.EncryptedPassword)
	if err != nil {
		googleFailure(c)
		return "", "", false
	}
	return pass, in.Code, true
}
func (g *GoogleHandler) startBind(c *gin.Context) {
	pass, code, ok := g.secretInput(c)
	if !ok {
		return
	}
	uid, sid := middleware.UserID(c), middleware.SessionID(c)
	start, err := g.svc.StartBinding(c.Request.Context(), uid, sid, pass, code)
	if err != nil {
		googleFailure(c)
		return
	}
	putGoogleCookie(c, g.attemptCookie(), start.Browser+"."+uid+"."+sid, 300)
	response.OK(c, gin.H{"location": start.Location})
}
func (g *GoogleHandler) binding(c *gin.Context) {
	cfg, err := g.read(c.Request.Context())
	if err != nil {
		googleFailure(c)
		return
	}
	bound, err := g.svc.Bound(c.Request.Context(), cfg.ClientID, middleware.UserID(c))
	if err != nil {
		googleFailure(c)
		return
	}
	_, pe := g.provider(cfg)
	c.Header("Cache-Control", "no-store")
	response.OK(c, gin.H{"bound": bound, "available": g.sameHost(c) && cfg.Enabled && pe == nil})
}
func (g *GoogleHandler) unbind(c *gin.Context) {
	pass, code, ok := g.secretInput(c)
	if !ok {
		return
	}
	cfg, err := g.read(c.Request.Context())
	if err != nil {
		googleFailure(c)
		return
	}
	if err := g.svc.Unbind(c.Request.Context(), cfg.ClientID, middleware.UserID(c), middleware.SessionID(c), pass, code); err != nil {
		googleFailure(c)
		return
	}
	response.OK(c, gin.H{"bound": false})
}
func (g *GoogleHandler) getConfig(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	cfg, err := g.read(c.Request.Context())
	if err != nil {
		response.Fail(c, apperr.New(apperr.CodeServiceUnavailable, ""))
		return
	}
	response.OK(c, g.view(cfg))
}
func (g *GoogleHandler) saveConfig(c *gin.Context) {
	if !g.post(c) {
		return
	}
	var in googleConfig
	if !bindAuthJSON(c, &in) {
		return
	}
	if len(in.ClientID) > 256 || len(in.Secret) > 512 || strings.ContainsAny(in.ClientID, "\r\n\t ") {
		response.Fail(c, apperr.New(apperr.CodeBadRequest, ""))
		return
	}
	var saved googleConfig
	err := g.tx.WithTx(c.Request.Context(), func(ctx context.Context) error {
		old, err := g.read(ctx)
		if err != nil {
			return err
		}
		clear := old.ClientID != in.ClientID
		posted := in.Secret
		in.Secret = old.Secret
		if clear {
			in.Secret = ""
		}
		if posted != "" {
			in.Secret, err = g.cipher.Encrypt(posted, g.settingKey())
			if err != nil {
				return err
			}
		}
		if in.Enabled {
			if _, err := g.provider(in); err != nil {
				return err
			}
		}
		var revision [24]byte
		rand.Read(revision[:])
		in.Revision = base64.RawURLEncoding.EncodeToString(revision[:])
		value, err := json.Marshal(in)
		if err != nil {
			return err
		}
		saved = in
		return g.settings.Upsert(ctx, g.settingKey(), string(value), middleware.UserDBID(c), time.Now().UTC())
	})
	if err != nil {
		response.Fail(c, apperr.New(apperr.CodeBadRequest, ""))
		return
	}
	response.OK(c, g.view(saved))
}
func (g *GoogleHandler) callback(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")
	fail := func() { c.Redirect(http.StatusSeeOther, "/login?"+g.name+"=failed") }
	if !g.sameHost(c) || c.GetHeader(NativeClientHeader) != "" {
		googleFailure(c)
		return
	}
	query := c.Request.URL.Query()
	if len(query["state"]) != 1 || len(query["code"]) != 1 || query.Get("error") != "" {
		fail()
		return
	}
	state, code := query.Get("state"), query.Get("code")
	if g.native != nil && g.native.callback(c, g.name, state, code) {
		return
	}
	browser, err := c.Cookie(g.attemptCookie())
	putGoogleCookie(c, g.attemptCookie(), "", -1)
	if err != nil {
		fail()
		return
	}

	parts := strings.Split(browser, ".")
	if len(parts) == 3 && parts[1] != "" && parts[2] != "" {
		if err := g.svc.FinishBinding(c.Request.Context(), state, parts[0], code, parts[1], parts[2]); err != nil {
			fail()
			return
		}
		c.Redirect(http.StatusSeeOther, "/")
		return
	}
	if len(parts) != 1 {
		fail()
		return
	}
	result, err := g.svc.FinishLogin(c.Request.Context(), state, browser, code)
	if err != nil {
		fail()
		return
	}
	if result.ChallengeToken != "" {
		// Only the dedicated same-origin factor endpoint reads this challenge.
		cfg, err := g.read(c.Request.Context())
		p, pe := g.provider(cfg)
		fingerprint, fe := p.ConfigIdentity()
		if err != nil || pe != nil || fe != nil || !cfg.Enabled || fingerprint != result.GoogleConfigID {
			fail()
			return
		}
		putGoogleCookie(c, g.factorCookie(), fingerprint+"~"+result.ChallengeToken, 300)
		c.Redirect(http.StatusSeeOther, "/login?"+g.name+"=mfa")
		return
	}
	if err := g.h.setRefreshCookie(c, result); err != nil {
		fail()
		return
	}
	c.Redirect(http.StatusSeeOther, "/")
}
func (g *GoogleHandler) verify(c *gin.Context) {
	if !g.post(c) {
		return
	}
	var in struct {
		Code string `json:"code"`
	}
	if !bindAuthJSON(c, &in) {
		return
	}
	value, err := c.Cookie(g.factorCookie())
	id, token, ok := strings.Cut(value, "~")
	cfg, e := g.read(c.Request.Context())
	p, pe := g.provider(cfg)
	current, fe := p.ConfigIdentity()
	if err != nil || e != nil || pe != nil || fe != nil || !ok || id != current || !cfg.Enabled {
		putGoogleCookie(c, g.factorCookie(), "", -1)
		googleFailure(c)
		return
	}
	res, err := g.svc.VerifyFactor(c.Request.Context(), token, in.Code, id)
	if err != nil {
		response.Fail(c, err)
		return
	}
	putGoogleCookie(c, g.factorCookie(), "", -1)
	if err := g.h.setRefreshCookie(c, res); err != nil {
		response.Fail(c, err)
		return
	}
	response.OK(c, toAuthResponse(c, res))
}

func (g *GoogleHandler) RegisterPublic(group *gin.RouterGroup) {
	group.GET("/oauth/"+g.name, g.availability)
	group.POST("/oauth/"+g.name+"/start", middleware.NewRateLimiter(12, time.Minute, 12).Middleware(middleware.ClientIPKey), g.startLogin)
	group.GET("/oauth/"+g.name+"/callback", middleware.NewRateLimiter(30, time.Minute, 30).Middleware(middleware.ClientIPKey), g.callback)
	group.POST("/oauth/"+g.name+"/verify", middleware.NewRateLimiter(10, time.Minute, 10).Middleware(middleware.ClientIPKey), g.verify)
}
func (g *GoogleHandler) RegisterUser(group *gin.RouterGroup) {
	group.POST("/oauth/"+g.name+"/bind", g.startBind)
	group.GET("/oauth/"+g.name+"/binding", g.binding)
	group.POST("/oauth/"+g.name+"/unbind", g.unbind)
}
func (g *GoogleHandler) RegisterAdmin(group *gin.RouterGroup) {
	group.GET("/oauth/"+g.name, g.getConfig)
	group.PUT("/oauth/"+g.name, g.saveConfig)
}

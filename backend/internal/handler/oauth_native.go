package handler

import (
	"fmt"
	"html"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/woliubang256/wmind/backend/internal/domain"
	"github.com/woliubang256/wmind/backend/internal/httpapi/middleware"
	"github.com/woliubang256/wmind/backend/internal/httpapi/response"
	"github.com/woliubang256/wmind/backend/internal/oauth"
	"github.com/woliubang256/wmind/backend/internal/pkg/apperr"
	"github.com/woliubang256/wmind/backend/internal/service"
)

const nativeOpen = "/api/v1/auth/oauth/native/open"
const nativeCookie = "__Host-wmind_oauth_pair"

type NativeOAuthHandler struct {
	site *GoogleHandler
	svc  *service.NativeOAuth
}

func NewNativeOAuthHandler(google, linuxdo *GoogleHandler, repo domain.OAuthRelayRepo, tx domain.TxManager) *NativeOAuthHandler {
	svc := service.NewNativeOAuth(repo, tx, google.cipher, google.svc, linuxdo.svc)
	n := &NativeOAuthHandler{site: google, svc: svc}
	google.native = n
	linuxdo.native = n
	return n
}

func (n *NativeOAuthHandler) api(c *gin.Context) bool {
	if !n.site.sameHost(c) || !nativeSession(c) {
		response.Fail(c, apperr.New(apperr.CodeAuthForbidden, ""))
		return false
	}
	return allowSessionRequest(c, true, false)
}
func (n *NativeOAuthHandler) start(c *gin.Context) {
	if !n.api(c) {
		return
	}
	var in struct {
		Provider  string `json:"provider"`
		Challenge string `json:"challenge"`
		Platform  string `json:"platform"`
	}
	if !bindAuthJSON(c, &in) {
		return
	}
	if in.Platform != c.GetHeader(NativeClientHeader) {
		googleFailure(c)
		return
	}
	out, err := n.svc.Start(c.Request.Context(), in.Provider, in.Platform, in.Challenge)
	if err != nil {
		googleFailure(c)
		return
	}
	response.OK(c, out)
}
func (n *NativeOAuthHandler) exchange(c *gin.Context) {
	if !n.api(c) {
		return
	}
	var in struct {
		AttemptID string `json:"attemptId"`
		Verifier  string `json:"verifier"`
		Code      string `json:"code"`
	}
	if !bindAuthJSON(c, &in) {
		return
	}
	meta := n.site.h.sessionMeta(c)
	status, auth, err := n.svc.Exchange(c.Request.Context(), c.GetHeader(NativeClientHeader), in.AttemptID, in.Verifier, in.Code, meta.Device)
	if err != nil {
		if e, ok := err.(*apperr.Error); ok {
			response.Fail(c, e)
			return
		}
		googleFailure(c)
		return
	}
	result := gin.H{"status": status}
	if auth != nil {
		result["session"] = toAuthResponse(c, auth)
	}
	response.OK(c, result)
}
func nativePage(c *gin.Context, code int, body string) {
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("Content-Security-Policy", "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(code, "text/html; charset=utf-8", []byte(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Wmind</title><main><h1>Wmind</h1>`+body+`</main></html>`))
}
func pairForm(c *gin.Context, code int, attempt string) {
	nativePage(c, code, `<h2>Connect the Wmind app · 连接 Wmind 应用</h2>
<p>Enter the code shown in <strong>your own Wmind app</strong>. Never use a code someone sent you.</p>
<p>请输入你自己的 Wmind 应用显示的配对码。请勿使用他人发给你的验证码。</p>
<form method="post" action="`+nativeOpen+`"><input type="hidden" name="attempt" value="`+html.EscapeString(attempt)+`"><label>App code · 应用配对码
<input name="code" required minlength="8" maxlength="8" pattern="[A-Za-z2-7]{8}" autocomplete="off" autocapitalize="characters"></label>
<button type="submit">Continue · 继续</button></form>`)
}
func (n *NativeOAuthHandler) open(c *gin.Context) {
	q := c.Request.URL.Query()
	id := q.Get("attempt")
	if !n.site.sameHost(c) || len(q) != 1 || len(q["attempt"]) != 1 || !oauth.IsRelaySecret(id) {
		nativePage(c, 400, "<p>Invalid request · 无效请求</p>")
		return
	}
	putGoogleCookie(c, nativeCookie, id+"."+oauth.RelayRandom(), 300)
	pairForm(c, 200, id)
}
func (n *NativeOAuthHandler) pair(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")
	if !n.site.sameHost(c) || c.GetHeader("Origin") != n.site.origin() || c.Request.URL.RawQuery != "" {
		nativePage(c, 403, "<p>Invalid request · 无效请求</p>")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512)
	if err := c.Request.ParseForm(); err != nil {
		nativePage(c, 400, "<p>Invalid request · 无效请求</p>")
		return
	}
	id := c.Request.PostForm.Get("attempt")
	pair := strings.ToUpper(strings.TrimSpace(c.Request.PostForm.Get("code")))
	cookieID, browser, valid := n.cookie(c)
	if !valid || id != cookieID {
		nativePage(c, 403, "<p>Invalid request · 无效请求</p>")
		return
	}
	redirect, err := n.svc.Pair(c.Request.Context(), id, browser, pair)
	if err != nil {
		nativePage(c, 403, fmt.Sprintf(`<p>Code not accepted. Check the app and <a href="%s?attempt=%s">try again</a>.</p><p>配对未通过，请核对配对码或在应用中重新开始。</p>`, nativeOpen, html.EscapeString(id)))
		return
	}
	c.Redirect(http.StatusSeeOther, redirect)
}
func (n *NativeOAuthHandler) cookie(c *gin.Context) (string, string, bool) {
	value, err := c.Cookie(nativeCookie)
	id, browser, ok := strings.Cut(value, ".")
	return id, browser, err == nil && ok && oauth.IsRelaySecret(id) && oauth.IsRelaySecret(browser)
}
func (n *NativeOAuthHandler) callback(c *gin.Context, provider, state, code string) bool {
	id, browser, valid := n.cookie(c)
	if !valid || !n.svc.Matches(c.Request.Context(), provider, id, browser, state) {
		return false
	}
	putGoogleCookie(c, nativeCookie, "", -1)
	if err := n.svc.Callback(c.Request.Context(), provider, id, browser, state, code); err != nil {
		nativePage(c, 403, "<p>Sign-in was not completed. Return to Wmind and try again. · 登录未完成，请返回 Wmind 后重试。</p>")
		return true
	}
	nativePage(c, 200, "<p>Return to your Wmind app to finish. · 请返回你的 Wmind 应用完成登录。</p>")
	return true
}
func (n *NativeOAuthHandler) Register(group *gin.RouterGroup) {
	limit := middleware.NewRateLimiter(45, time.Minute, 45).Middleware(middleware.ClientIPKey)
	group.POST("/oauth/native/start", limit, n.start)
	group.GET("/oauth/native/open", limit, n.open)
	group.POST("/oauth/native/open", limit, n.pair)
	group.POST("/oauth/native/exchange", middleware.NewRateLimiter(60, time.Minute, 60).Middleware(middleware.ClientIPKey), n.exchange)
}

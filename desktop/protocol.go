package main

import (
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"runtime"
	"strings"
	"sync/atomic"

	"github.com/egoist/mygo"
	"github.com/woliubang256/wmind/backend/desktop/internal/localserver"
)

// WebView2 在 WebResourceRequested 中拦截虚拟域名，再把 URL 还原成
// wmind://localhost 交给 Go。WKWebView / WebKitGTK 直接使用自定义协议。
const (
	appScheme     = "wmind"
	appOrigin     = appScheme + "://localhost"
	windowsOrigin = "http://" + appScheme + ".localhost"
)

type appProtocol struct {
	local *localInstance
	page  atomic.Pointer[mygo.Page]
}

func (p *appProtocol) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if caller := mygo.CallerPage(r.Context()); caller == nil || caller != p.page.Load() {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	p.local.serveApp(w, r)
}

func appDocument(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Opaque != "" {
		return false
	}
	if origin := u.Scheme + "://" + u.Host; origin != appOrigin && origin != windowsOrigin {
		return false
	}
	// 只允许应用路由成为主文档。上传内容和远端响应绝不能成为受信任页面。
	clean := path.Clean("/" + u.Path)
	first, _, _ := strings.Cut(strings.TrimPrefix(clean, "/"), "/")
	return first != "api" && first != "desktop" && first != "uploads" && path.Ext(clean) == ""
}

func (l *localInstance) serveApp(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	dest := r.Header.Get("Sec-Fetch-Dest")
	site := r.Header.Get("Sec-Fetch-Site")
	if r.URL.Scheme != appScheme || r.URL.Host != "localhost" || r.URL.User != nil ||
		(origin != "" && origin != appOrigin && origin != windowsOrigin) ||
		(site != "" && site != "none" && site != "same-origin") ||
		dest == "iframe" || dest == "frame" || (dest == "document" && !appDocument(r.URL.String())) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	// 不依赖 WebKit 自定义协议的 Cookie 支持。清除页面提供的凭据，
	// 再按原路径范围注入壳与媒体令牌。后端的 Bearer 校验保持不变。
	req := r.Clone(r.Context())
	req.Header.Del("Cookie")
	// After verifying the app origin above, adapt the WebView request to the
	// native-only cloud transport. Never weaken the server's mixed-mode guard.
	const devices = "/desktop/remote-api/auth/sessions"
	if req.URL.Path == devices || strings.HasPrefix(req.URL.Path, devices+"/") {
		req.Header.Del("Origin")
		for key := range req.Header {
			if strings.HasPrefix(strings.ToLower(key), "sec-fetch-") {
				delete(req.Header, key)
			}
		}
	}
	req.AddCookie(&http.Cookie{Name: localserver.CookieName, Value: l.ShellToken})
	if strings.HasPrefix(req.URL.Path, "/uploads/") && l.MediaToken != "" {
		req.AddCookie(&http.Cookie{Name: "wmind_media", Value: l.MediaToken})
	}
	// MyGo 的请求体可能是没有 Content-Length 的流，不能误判为空请求。
	if req.Body != nil && req.Body != http.NoBody && req.ContentLength == 0 {
		req.ContentLength = -1
	}
	w.Header().Set("Content-Security-Policy", "frame-src 'none'; object-src 'none'; frame-ancestors 'none'")
	l.Handler.ServeHTTP(w, req)
}

func loadApp(window *mygo.Window, logger *slog.Logger, route string) error {
	initial := appOrigin + "/" + strings.TrimLeft(strings.TrimSpace(route), "/")
	if !appDocument(initial) {
		initial = appOrigin + "/"
	}
	page := window.Page()
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		if !appDocument(e.URL) || (runtime.GOOS != "windows" && !strings.HasPrefix(e.URL, appOrigin+"/")) {
			e.PreventDefault()
		}
	})

	// 即使渲染进程退出，也不用依赖已失效的页面来提供恢复入口。
	var prompting atomic.Bool
	recoverPage := func(target string) {
		if window.IsDestroyed() || !prompting.CompareAndSwap(false, true) {
			return
		}
		go func() {
			decision, err := mygo.Dialog.Message(mygo.MessageOptions{
				Parent: window, Type: mygo.MessageError, Title: "Wmind",
				Message: "本地界面加载失败", Detail: "可以重新加载界面，已保存的导图不会丢失。",
				Buttons: []string{"重新加载", "关闭窗口"}, CancelButton: 1,
			})
			prompting.Store(false)
			if window.IsDestroyed() {
				return
			}
			if err != nil || decision.Button != 0 {
				window.Close()
				return
			}
			if !appDocument(target) {
				target = initial
			}
			if err := page.LoadURL(target); err != nil {
				logger.Error("reload local page", "err", err)
			}
		}()
	}
	page.OnDidFailLoad(func(e *mygo.LoadError) {
		if appDocument(e.URL) {
			logger.Error("local page failed", "code", e.Code)
			recoverPage(e.URL)
		}
	})
	page.OnRenderProcessGone(func(reason string) {
		logger.Error("webview renderer exited", "reason", reason)
		recoverPage(page.URL())
	})
	return page.LoadURL(initial)
}

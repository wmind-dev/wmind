package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestNativeAppOffline(t *testing.T) {
	for _, key := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"} {
		t.Setenv(key, "http://127.0.0.1:1")
	}
	t.Setenv("NO_PROXY", "")
	t.Setenv("no_proxy", "")
	local := newLocal(t)
	request := func(path, origin string, bearer bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", appOrigin+path, nil)
		req.Header.Set("Origin", origin)
		if bearer {
			req.Header.Set("Authorization", "Bearer "+local.AccessToken)
		}
		rec := httptest.NewRecorder()
		local.serveApp(rec, req)
		if rec.Header().Get("Set-Cookie") != "" {
			t.Error("native response exposed a shell cookie")
		}
		return rec
	}
	for _, origin := range []string{"", appOrigin, windowsOrigin} {
		for _, path := range []string{"/", "/maps/abc?sheet=2", "/api/v1/maps", "/desktop/status"} {
			rec := request(path, origin, true)
			if rec.Code != 200 {
				t.Errorf("%s (%s): %d", path, origin, rec.Code)
			}
			if path == "/" && !strings.Contains(rec.Body.String(), "window.__WMIND__") {
				t.Error("missing runtime")
			}
		}
	}
	if rec := request("/api/v1/maps", appOrigin, false); rec.Code != 401 {
		t.Errorf("no bearer: %d", rec.Code)
	}
	var file, form bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	img.SetRGBA(0, 0, color.RGBA{R: 255, A: 255})
	if err := png.Encode(&file, img); err != nil {
		t.Fatal(err)
	}
	writer := multipart.NewWriter(&form)
	part, err := writer.CreateFormFile("file", "local.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(file.Bytes()); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	upload := httptest.NewRequest("POST", appOrigin+"/api/v1/files", &form)
	upload.Header.Set("Origin", windowsOrigin)
	upload.Header.Set("Content-Type", writer.FormDataContentType())
	upload.Header.Set("Authorization", "Bearer "+local.AccessToken)
	upload.ContentLength = 0
	uploaded := httptest.NewRecorder()
	local.serveApp(uploaded, upload)
	path := syncResponseData[struct{ URL string }](t, uploaded, http.StatusOK).URL
	original := file.Bytes()
	if rec := request(path, appOrigin, false); rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), original) {
		t.Errorf("image roundtrip: %d", rec.Code)
	}
	body := syncImageDocument(t, "offline")
	req := httptest.NewRequest("POST", appOrigin+"/api/v1/maps", strings.NewReader(`{"title":"offline","document":`+string(body)+`}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", appOrigin)
	req.Header.Set("Authorization", "Bearer "+local.AccessToken)
	rec := httptest.NewRecorder()
	local.serveApp(rec, req)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("save failed: %d", rec.Code)
	}
	if !strings.Contains(request("/api/v1/maps", windowsOrigin, true).Body.String(), "offline") {
		t.Error("saved map not found")
	}
}

func TestNativeAppRefusesForeignAndFramedRequests(t *testing.T) {
	local := newLocal(t)
	for _, tc := range []struct{ target, header, value string }{
		{"https://localhost/", "", ""},
		{"wmind://elsewhere/", "", ""},
		{"wmind://localhost:8000/", "", ""},
		{"wmind://viewer@localhost/", "", ""},
		{appOrigin + "/desktop/status", "Origin", "https://untrusted.invalid"},
		{appOrigin + "/desktop/status", "Origin", "null"},
		{appOrigin + "/", "Sec-Fetch-Dest", "iframe"},
		{appOrigin + "/", "Sec-Fetch-Site", "cross-site"},
		{appOrigin + "/desktop/status", "Sec-Fetch-Dest", "document"},
	} {
		req := httptest.NewRequest("GET", tc.target, nil)
		if tc.header != "" {
			req.Header.Set(tc.header, tc.value)
		}
		rec := httptest.NewRecorder()
		local.serveApp(rec, req)
		if rec.Code != 403 {
			t.Errorf("%+v: got %d", tc, rec.Code)
		}
	}
	req := httptest.NewRequest("GET", appOrigin+"/", nil)
	rec := httptest.NewRecorder()
	new(appProtocol).ServeHTTP(rec, req)
	if rec.Code != 403 {
		t.Errorf("unbound page: got %d", rec.Code)
	}
}

func TestAppNavigation(t *testing.T) {
	for _, raw := range []string{appOrigin + "/", windowsOrigin + "/maps/abc?sheet=1#x", appOrigin + "/templates"} {
		if !appDocument(raw) {
			t.Errorf("refused internal route %q", raw)
		}
	}
	for _, raw := range []string{"https://example.invalid", appOrigin + ".other/", "http://wmind.localhost.evil/", "wmind://abc@localhost/", appOrigin + "/desktop/remote-api/anything", appOrigin + "/uploads/user", appOrigin + "/api/v1/maps", appOrigin + "/maps/../desktop/status", "data:text/html,foo"} {
		if appDocument(raw) {
			t.Errorf("allowed navigation %q", raw)
		}
	}
}

package httpapi_test

import (
	"net/http"
	"testing"
)

func TestMapHistoryHTTP(t *testing.T) {
	s := newAuthTestServer(t)
	owner := s.registerUser("version-owner")
	other := s.registerUser("version-other")
	admin := s.loginAs(testAdminEmail, testAdminPassword)
	uid := s.createMap(owner, "第一版", "开始")
	base := "/api/v1/maps/" + uid
	expect := func(method, path, user string, payload any, code int) map[string]any {
		t.Helper()
		actual, body := s.do(method, path, user, payload)
		if actual != code {
			t.Fatalf("%s %s => %d want %d: %+v", method, path, actual, code, body.Error)
		}
		return body.Data
	}
	public := func() float64 {
		t.Helper()
		data := expect("GET", "/api/v1/site/config", "", nil, 200)
		if _, leak := data["maps.history_limit"]; leak {
			t.Fatal("internal settings key exposed")
		}
		n, ok := data["mapHistoryRetention"].(float64)
		if !ok {
			t.Fatalf("public map history retention missing: %+v", data)
		}
		return n
	}
	if public() != 10 {
		t.Fatal("default public history retention must be 10")
	}

	save := func(version int, title string) {
		expect("PUT", base, owner, map[string]any{"version": version, "document": mapDoc(title, "分支"), "title": title}, 200)
	}
	items := func() []any { return expect("GET", base+"/revisions", owner, nil, http.StatusOK)["items"].([]any) }
	if len(items()) != 0 {
		t.Fatal("initial build is not history")
	}
	expect("GET", base+"/revisions", other, nil, 404)
	expect("GET", base+"/revisions/1", other, nil, 404)
	save(1, "第二版")
	expect("PUT", base, owner, map[string]any{"version": 2, "title": "第二版", "document": mapDoc("第二版", "分支")}, 200)
	expect("PUT", base, owner, map[string]any{"version": 1, "viewOnly": true, "document": map[string]any{"viewState": map[string]any{"zoom": 2}}}, 200)
	if len(items()) != 1 {
		t.Fatal("view or duplicate created history")
	}
	v := expect("GET", base+"/revisions/1", owner, nil, 200)
	if v["title"] != "第一版" || v["document"].(map[string]any)["title"] != "第一版" {
		t.Fatalf("historical metadata: %+v", v)
	}
	expect("POST", base+"/revisions/1/restore", other, map[string]int{"expectedVersion": 2}, 404)
	expect("POST", base+"/revisions/1/restore", owner, map[string]int{"expectedVersion": 1}, 409)
	got := expect("POST", base+"/revisions/1/restore", owner, map[string]int{"expectedVersion": 2}, 200)
	if got["version"] != float64(3) {
		t.Fatalf("restore version: %+v", got)
	}
	if len(items()) != 2 {
		t.Fatal("restore lost old head")
	}
	current := expect("GET", base, owner, nil, 200)
	if current["document"].(map[string]any)["viewState"] == nil {
		t.Fatal("restore reset the personal view")
	}
	expect("PATCH", base, owner, map[string]string{"title": "Title only"}, 200)
	if len(items()) != 3 {
		t.Fatal("title change not archived")
	}
	expect("PUT", "/api/v1/admin/settings", admin, map[string]int{"maps.history_limit": 1}, 200)
	if public() != 1 {
		t.Fatal("public retention should reflect accepted server settings")
	}

	if len(items()) != 3 {
		t.Fatal("retention setting purged without new content")
	}
	save(4, "第五版")
	if len(items()) != 1 {
		t.Fatal("retention did not prune oldest")
	}
	expect("DELETE", base, owner, nil, 204)
	expect("GET", base+"/revisions", owner, nil, 404)
	expect("POST", "/api/v1/trash/"+uid+"/restore", owner, nil, 200)
	if len(items()) != 1 {
		t.Fatal("soft deletion lost history")
	}
}

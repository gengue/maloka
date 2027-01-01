package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"platform/db"
)

// A computer gets a pass of its own, and signing it out ends that pass and nothing else.
func TestComputer(t *testing.T) {
	if os.Getenv("INTEG_DB") == "" {
		t.Skip("needs INTEG_DB")
	}
	ctx := context.Background()
	a := newApp(ctx, t.TempDir())
	if _, err := a.pool.Exec(ctx, "truncate users, connectors restart identity cascade"); err != nil {
		t.Fatal(err)
	}
	routes, inside := a.routes(), &ModelProxy{App: a}
	call := func(h http.Handler, method, path, session, pass, origin string, in any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(in)
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		r.Host = appAt
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")
		if session != "" {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: session})
		}
		if pass != "" {
			r.Header.Set("Authorization", "Bearer "+pass)
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	want := func(what string, w *httptest.ResponseRecorder, status int) {
		t.Helper()
		if w.Code != status {
			t.Errorf("%s: %d, not %d: %.200s", what, w.Code, status, w.Body)
		}
	}
	person := func(name, role string) (int64, string) {
		user, err := a.q.SignIn(ctx, db.SignInParams{Email: name + "@example.test", Name: name, Role: role})
		if err != nil {
			t.Fatal(err)
		}
		if err := a.q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash(name), UserID: user.ID, ExpiresAt: time.Now().Add(time.Hour)}); err != nil {
			t.Fatal(err)
		}
		return user.ID, name
	}
	_, ana := person("ana", "admin")
	id, bruno := person("bruno", "member")
	_, carla := person("carla", "member")

	open := func() (session, pass string) {
		t.Helper()
		var asked struct{ ID, Secret string }
		json.Unmarshal(call(routes, "POST", "/desktop/ask", "", "", "", nil).Body.Bytes(), &asked)
		want("before anyone agrees", call(routes, "POST", "/desktop/session", "", "", "", asked), 202)
		want("agreeing from another site", call(routes, "POST", "/desktop/allow/"+asked.ID, bruno, "", "https://elsewhere.test", nil), 403)
		want("agreeing", call(routes, "POST", "/desktop/allow/"+asked.ID, bruno, "", a.AppURL, nil), 204)
		want("with another secret", call(routes, "POST", "/desktop/session", "", "", "", map[string]string{"ID": asked.ID, "Secret": "x"}), 404)
		in := call(routes, "POST", "/desktop/session", "", "", "", asked)
		want("signing in", in, 200)
		want("twice", call(routes, "POST", "/desktop/session", "", "", "", asked), 404)
		session = in.Result().Cookies()[0].Value
		return session, passOf(t, call(routes, "GET", "/company/computer", session, "", "", nil))
	}
	const models = "/computer/api/v1/models"
	first, pass := open()
	second, other := open()
	if pass == other || passOf(t, call(routes, "GET", "/company/computer", first, "", "", nil)) != pass {
		t.Error("a computer keeps its pass, and has it alone")
	}
	works := call(routes, "GET", models, "", pass, "", nil).Code
	if works == 401 {
		t.Error("the pass does not work")
	}
	catalog := a.envs.shared(id, "catalog")
	os.MkdirAll(filepath.Join(catalog, "t3/programs"), 0o755)
	os.WriteFile(filepath.Join(catalog, "t3/programs/kept.md"), []byte("sh /catalog/publish\nhttps://shop.example.com/catalog/shoes docs/catalog/x"), 0o600)
	rules := "Read:\n/catalog/APPS.md, https://shop.example.com/catalog/shoes"
	a.q.SetProfile(ctx, db.SetProfileParams{ID: id, Profile: rules})
	if _, err := a.pool.Exec(ctx, `with c as (insert into connectors (slug, title, url, access, kind) values ('tide', 'Tide', '', 'open', 'cli') returning id),
		t as (insert into tools (connector_id, command, description, body) select id, 'tide', '', '' from c returning connector_id)
		insert into tool_builds (connector_id, arch, hash, content) select connector_id, '', 'x', 'program' from t`); err != nil {
		t.Fatal(err)
	}
	var got struct {
		Files    map[string]string
		Settings map[string]any
	}
	json.Unmarshal(call(routes, "GET", "/company/computer", first, "", "", nil).Body.Bytes(), &got)
	if mode := got.Settings["defaultRuntimeMode"]; mode != "auto" || got.Files["review/index.ts"] == "" || !strings.Contains(got.Files["opencode.json"], `"{catalog}/review"`) {
		t.Error("on a person's computer it asks when it is not sure, and has what decides that:", mode)
	}
	for name := range got.Files {
		if strings.HasPrefix(name, "programs/") || strings.HasPrefix(name, "bin/") {
			t.Error("a program of the cloud:", name)
		}
	}
	if text := got.Files["t3/programs/kept.md"]; text != "sh {catalog}/publish\nhttps://shop.example.com/catalog/shoes docs/catalog/x" {
		t.Errorf("addresses in a file: %q", text)
	}
	if text := got.Files["codex.toml"]; !strings.Contains(text, `\n{catalog}/APPS.md, https://shop.example.com/catalog/shoes`) {
		t.Errorf("addresses in JSON: %.3000s", text)
	}
	if !strings.Contains(got.Files["opencode.json"], `"{catalog}/RULES.md"`) {
		t.Error(got.Files["opencode.json"])
	}
	for name, text := range got.Files {
		if strings.Contains(text, "relay.py") || strings.Contains(text, "ask_bots") {
			t.Error("a tool that only works in the cloud:", name)
		}
	}
	if _, there := got.Files[attachedList]; there {
		t.Error("the app gets a list that is not for it")
	}
	// The goals of the projects on this computer, and of no other nor of anyone else.
	save := func(session, project, environment, folder, goal string) int {
		return call(routes, "PUT", "/company/projects/"+project+"/computer", session, "", a.AppURL, map[string]string{"Goal": goal, "Environment": environment, "Folder": folder}).Code
	}
	for what, code := range map[string][2]int{
		"a project here":        {save(bruno, "project-1", "here", "/Users/bruno/site", "Sell tours"), 204},
		"one elsewhere":         {save(bruno, "project-2", "there", "/Users/bruno/other", "Hire guides"), 204},
		"one without a goal":    {save(bruno, "project-3", "here", "/Users/bruno/empty", " "), 204},
		"one of someone else":   {save(ana, "project-4", "here", "/Users/ana/site", "Buy boats"), 204},
		"no path":               {save(bruno, "project-5", "here", "site", "x"), 400},
		"T3 Code's own project": {save(bruno, "work", "here", "/Users/bruno/site", "x"), 400},
		"taking it to another":  {save(bruno, "project-1", "there", "/Users/bruno/site", "x"), 409},
	} {
		if code[0] != code[1] {
			t.Errorf("%s: %d, not %d", what, code[0], code[1])
		}
	}
	rulesAt := func(environment string) string {
		var got struct{ Files map[string]string }
		json.Unmarshal(call(routes, "GET", "/company/computer?environment="+environment, first, "", "", nil).Body.Bytes(), &got)
		return got.Files["RULES.md"]
	}
	if text := rulesAt("here"); !strings.Contains(text, "## In /Users/bruno/site\n\nSell tours\n") || strings.Contains(text, "Hire guides") || strings.Contains(text, "Buy boats") || strings.Contains(text, "empty") {
		t.Errorf("the goals of this computer: %q", text)
	}
	if text := rulesAt(""); strings.Contains(text, "Sell tours") {
		t.Error("a computer that does not say which it is gets no goals")
	}
	save(bruno, "project-1", "here", "/Users/bruno/site", "Sell boats")
	if text := rulesAt("here"); strings.Contains(text, "Sell tours") || !strings.Contains(text, "Sell boats") {
		t.Error("a goal that was changed")
	}
	call(routes, "DELETE", "/company/projects/project-1/computer", bruno, "", a.AppURL, nil)
	if text := rulesAt("here"); strings.Contains(text, "Sell boats") {
		t.Error("a project that was not made after all")
	}
	want("a browser is not a computer", call(routes, "GET", "/company/computer", bruno, "", "", nil), 403)
	a.Installers = t.TempDir()
	os.WriteFile(filepath.Join(a.Installers, "App.dmg"), []byte("app"), 0o600)
	os.WriteFile(filepath.Join(a.Installers, "notes.txt"), []byte("secret"), 0o600)
	if got := strings.TrimSpace(call(routes, "GET", "/company/installers", bruno, "", "", nil).Body.String()); got != `[{"name":"App.dmg","system":"Mac"}]` {
		t.Error("only the app is offered:", got)
	}
	want("the app", call(routes, "GET", "/company/installers/App.dmg", bruno, "", "", nil), 200)
	want("the app without signing in", call(routes, "GET", "/company/installers/App.dmg", "", "", "", nil), 401)
	want("another file", call(routes, "GET", "/company/installers/notes.txt", bruno, "", "", nil), 404)
	want("a file elsewhere", call(routes, "GET", "/company/installers/..%2Fx.dmg", bruno, "", "", nil), 404)
	want("the pass inside the cloud", call(inside, "GET", "/api/v1/models", "", pass, "", nil), 401)
	want("the cloud's pass from outside", call(routes, "GET", models, "", a.envs.Pass(id, 1), "", nil), 401)

	list := func(session, path string) []db.ComputersRow {
		var out struct{ List []db.ComputersRow }
		json.Unmarshal(call(routes, "GET", path, session, "", "", nil).Body.Bytes(), &out)
		return out.List
	}
	admins := "/company/admin/people/" + strconv.FormatInt(id, 10) + "/computers"
	mine := list(bruno, "/company/computers")
	if len(mine) != 2 || mine[0].Name != "Mac" || mine[0].UsedAt == nil || len(list(ana, admins)) != 2 || len(list(carla, "/company/computers")) != 0 {
		t.Fatalf("the list: %+v", mine)
	}
	at := func(n int) string { return "/" + strconv.FormatInt(mine[n].ID, 10) }
	want("someone else's list", call(routes, "GET", admins, carla, "", "", nil), 403)
	want("signing out someone else's", call(routes, "DELETE", "/company/computers"+at(0), carla, "", "", nil), 404)
	want("signing out one's own", call(routes, "DELETE", "/company/computers"+at(0), bruno, "", "", nil), 204)
	want("its pass after that", call(routes, "GET", models, "", pass, "", nil), 401)
	want("its session after that", call(routes, "GET", "/company/me", first, "", "", nil), 401)
	if call(routes, "GET", models, "", other, "", nil).Code != works {
		t.Error("the other computer stopped too")
	}
	want("an administrator signs out the other", call(routes, "DELETE", admins+at(1), ana, "", "", nil), 204)
	want("its pass after that", call(routes, "GET", models, "", other, "", nil), 401)
	want("its session after that", call(routes, "GET", "/company/me", second, "", "", nil), 401)

	_, third := open()
	a.q.DisableUser(ctx, id)
	want("someone without access", call(routes, "GET", models, "", third, "", nil), 401)
}

func passOf(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	var out struct{ Pass string }
	if json.Unmarshal(w.Body.Bytes(), &out); w.Code != 200 || out.Pass == "" {
		t.Fatalf("no pass: %d %.300s", w.Code, w.Body)
	}
	return out.Pass
}

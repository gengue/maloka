package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/iotest"
	"time"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
	"golang.org/x/oauth2"
)

var sim = os.Getenv("INTEG_SIM")

type tester struct {
	id     int64
	name   string
	client *http.Client // its browser
	pass   string
}

func (p *tester) do(t *testing.T, method, path string, in any) (int, []byte) {
	t.Helper()
	raw, _ := json.Marshal(in)
	req, _ := http.NewRequest(method, "http://"+appAt+path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	res, err := p.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, out
}

func (p *tester) agent(at, method, path string, body string) (int, string, http.Header) {
	req, _ := http.NewRequest(method, "http://"+at+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+p.pass)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	client := http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return 0, err.Error(), nil
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(out), res.Header
}

func (p *tester) tool(at, connector, name string) (int, string) {
	status, out, _ := p.agent(at, "POST", "/connectors/"+connector, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"`+name+`","arguments":{}}}`)
	return status, out
}

func (p *tester) find(t *testing.T, title string) connectorView {
	t.Helper()
	_, raw := p.do(t, "GET", "/company/connectors", nil)
	var list []connectorView
	json.Unmarshal(raw, &list)
	for _, c := range list {
		if c.Title == title {
			return c
		}
	}
	return connectorView{}
}

func (p *tester) signIn(t *testing.T, title string) {
	t.Helper()
	c := p.find(t, title)
	status, out := p.do(t, "GET", fmt.Sprintf("/company/connectors/%d/sign-in", c.ID), nil)
	if !p.find(t, title).Ready {
		t.Fatalf("%s is not connected to %s: %d %.200s", p.name, title, status, out)
	}
}

func counts() map[string]int {
	res, err := http.Get(sim + "/stats")
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	var out struct{ Count map[string]int }
	json.NewDecoder(res.Body).Decode(&out)
	return out.Count
}

func control(path string) { http.Post(sim+path, "", nil) }

func TestChecks(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	ctx := context.Background()
	a := newApp(ctx, t.TempDir())
	if _, err := a.pool.Exec(ctx, "truncate users, connectors restart identity cascade"); err != nil {
		t.Fatal(err)
	}
	for at, h := range map[string]http.Handler{appAt: a.routes(), modelAt: &ModelProxy{App: a}, egressAt: &Egress{App: a}} {
		l, err := net.Listen("tcp", at)
		if err != nil {
			t.Fatal(err)
		}
		s := &http.Server{Handler: h}
		go s.Serve(l)
		t.Cleanup(func() { s.Close() })
	}
	replica := exec.Command(os.Args[0])
	replica.Env = append(os.Environ(), "REPLICA=1")
	replica.Stderr = os.Stderr
	if err := replica.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { replica.Process.Kill(); replica.Wait() })
	person := func(name, role string) *tester {
		user, err := signIn(ctx, a.q, name+"@example.test", name, role)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := a.pool.Exec(ctx, "insert into environments (user_id) values ($1) on conflict do nothing", user.ID); err != nil {
			t.Fatal(err)
		}
		a.q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash("session-" + name), UserID: user.ID, ExpiresAt: time.Now().Add(time.Hour)})
		jar, _ := cookiejar.New(nil)
		app, _ := url.Parse("http://" + appAt)
		there, _ := url.Parse(sim)
		jar.SetCookies(app, []*http.Cookie{{Name: "ws_session", Value: "session-" + name, Path: "/"}})
		jar.SetCookies(there, []*http.Cookie{{Name: "as", Value: name, Path: "/"}})
		return &tester{user.ID, name, &http.Client{Jar: jar, Timeout: 30 * time.Second}, a.envs.Pass(user.ID, 1)}
	}
	ana, bruno := person("ana", "admin"), person("bruno", "member")
	add := func(t *testing.T, in map[string]any) {
		t.Helper()
		if status, out := ana.do(t, "POST", "/company/admin/connectors", in); status/100 != 2 {
			t.Fatalf("add %v: %d %s", in["title"], status, out)
		}
	}
	for i := 0; ; i++ {
		if c, err := net.Dial("tcp", replicaAt); err == nil {
			c.Close()
			break
		} else if i > 100 {
			t.Fatal("no replica")
		}
		time.Sleep(50 * time.Millisecond)
	}
	http.DefaultClient.Do(must(http.NewRequest("DELETE", sim+"/stats", nil)))

	t.Run("01 MCP, registers itself, two people", func(t *testing.T) {
		add(t, map[string]any{"title": "Notes", "url": sim + "/dcr/mcp", "access": "account"})
		ana.signIn(t, "Notes")
		bruno.signIn(t, "Notes")
	})
	t.Run("02 MCP, application made by hand", func(t *testing.T) {
		in := map[string]any{"title": "Manual", "url": sim + "/manual/mcp", "access": "account"}
		if status, _ := ana.do(t, "POST", "/company/admin/connectors", in); status != 422 {
			t.Errorf("without an application: %d", status)
		}
		in["entry"] = map[string]any{"clientId": "manual-app", "clientSecret": "manual-app-secret"}
		add(t, in)
		bruno.signIn(t, "Manual")
	})
	t.Run("03 API with sign-in", func(t *testing.T) {
		add(t, map[string]any{"kind": "api", "title": "Records", "url": sim + "/manual/api", "access": "account",
			"entry": map[string]any{"issuer": sim + "/manual", "clientId": "manual-app", "clientSecret": "manual-app-secret"}})
		bruno.signIn(t, "Records")
		if _, out, _ := bruno.agent(modelAt, "GET", "/apis/records/me", ""); !strings.Contains(out, `"bruno"`) {
			t.Error(out)
		}
	})
	t.Run("04 each person as themselves", func(t *testing.T) {
		for range 10 {
			var all sync.WaitGroup
			for _, p := range []*tester{ana, bruno} {
				all.Go(func() {
					if _, out := p.tool(modelAt, "notes", "whoami"); !strings.Contains(out, "account: "+p.name) {
						t.Errorf("%s: %s", p.name, out)
					}
				})
			}
			all.Wait()
		}
	})
	together := func(t *testing.T, name string, doors ...string) {
		t.Helper()
		control("/ttl?s=5")
		p := person(name, "member")
		p.signIn(t, "Notes")
		control("/ttl?s=3600")
		before := counts()
		var good atomic.Int32
		var all sync.WaitGroup
		for i := range 20 {
			all.Go(func() {
				if _, out := p.tool(doors[i%len(doors)], "notes", "whoami"); strings.Contains(out, "account: "+name) {
					good.Add(1)
				}
			})
		}
		all.Wait()
		after := counts()
		renewed := after["grant:refresh_token"] - before["grant:refresh_token"]
		t.Logf("%d of 20 answered, %d renewals, %d replays", good.Load(), renewed, after["replay"]-before["replay"])
		if good.Load() != 20 || renewed != 1 {
			t.Fail()
		}
	}
	t.Run("05 20 calls at once after the key ended", func(t *testing.T) {
		for i := range 5 {
			together(t, fmt.Sprintf("carla%d", i), modelAt)
		}
	})
	t.Run("06 the same with two copies of the server", func(t *testing.T) {
		for i := range 5 {
			together(t, fmt.Sprintf("dario%d", i), modelAt, replicaAt)
		}
	})
	t.Run("07 key ended early there", func(t *testing.T) {
		allowSoon(true)
		control("/expire")
		if status, out := ana.tool(modelAt, "notes", "whoami"); !strings.Contains(out, "account: ana") {
			t.Error(status, out)
		}
		allowSoon(false)
		control("/expire")
		before := counts()["grant:refresh_token"]
		for range 5 {
			ana.tool(modelAt, "notes", "whoami")
		}
		if n := counts()["grant:refresh_token"] - before; n > 0 {
			t.Error("asked again and again:", n)
		}
		allowSoon(true)
		ana.tool(modelAt, "notes", "whoami")
		allowSoon(false)
	})
	t.Run("08 renewal names what the key is for", func(t *testing.T) {
		if n := counts()["warn:refresh_token_without_resource"]; n > 0 {
			t.Error(n)
		}
	})
	t.Run("09 access taken away there", func(t *testing.T) {
		elsa := person("elsa", "member")
		control("/ttl?s=5")
		elsa.signIn(t, "Notes")
		control("/ttl?s=3600")
		var sealed []byte
		a.pool.QueryRow(ctx, "select secret from connections where user_id = $1", elsa.id).Scan(&sealed)
		var token struct {
			RefreshToken string `json:"refresh_token"`
		}
		a.unseal(sealed, ofPerson(elsa.find(t, "Notes").ID, elsa.id), &token)
		http.PostForm(sim+"/dcr/revoke", url.Values{"token": {token.RefreshToken}})
		status, out := elsa.tool(modelAt, "notes", "whoami")
		if status != 403 || !strings.Contains(out, "connect Notes again") || elsa.find(t, "Notes").Ready {
			t.Error(status, out, elsa.find(t, "Notes").Ready)
		}
	})
	t.Run("10 answer from another system", func(t *testing.T) {
		c := ana.find(t, "Notes")
		p := *ana.client
		p.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		res, _ := p.Get(fmt.Sprintf("http://%s/company/connectors/%d/sign-in", appAt, c.ID))
		res, _ = p.Get(res.Header.Get("Location"))
		back, _ := url.Parse(res.Header.Get("Location"))
		q := back.Query()
		q.Set("iss", "https://attacker.test")
		back.RawQuery = q.Encode()
		if res, _ = p.Get(back.String()); res.Header.Get("Location") != "/you?connect=again#connections" {
			t.Error(res.StatusCode, res.Header)
		}
		// An error from there is said, unless the person only said no.
		for wrong, page := range map[string]string{"invalid_scope": "/you?connect=refused#connections", "access_denied": "/you#connections"} {
			res, _ = p.Get(fmt.Sprintf("http://%s/company/connectors/%d/sign-in", appAt, c.ID))
			there, _ := url.Parse(res.Header.Get("Location"))
			if res, _ = p.Get("http://" + appAt + "/connected?" + url.Values{"state": {there.Query().Get("state")}, "iss": {sim + "/dcr"}, "error": {wrong}}.Encode()); res.Header.Get("Location") != page {
				t.Error(wrong, res.StatusCode, res.Header)
			}
		}
	})
	t.Run("11 disconnecting ends it there too", func(t *testing.T) {
		before := counts()["revoke"]
		bruno.do(t, "DELETE", fmt.Sprintf("/company/connectors/%d/key", bruno.find(t, "Manual").ID), nil)
		if status, _ := bruno.tool(modelAt, "manual", "whoami"); counts()["revoke"] != before+1 || status != 403 {
			t.Error(counts()["revoke"]-before, status)
		}
	})
	leaks := func(p *tester, text string) bool {
		var sealed []byte
		a.pool.QueryRow(ctx, "select n.secret from connections n join connectors c on c.id = n.connector_id where user_id = $1 and slug = 'notes'", p.id).Scan(&sealed)
		var token struct {
			AccessToken string `json:"access_token"`
		}
		a.unseal(sealed, ofPerson(p.find(t, "Notes").ID, p.id), &token)
		return token.AccessToken == "" || strings.Contains(text, token.AccessToken) || strings.Contains(text, "key-")
	}
	t.Run("12 MCP server that repeats the key", func(t *testing.T) {
		if status, out := ana.tool(modelAt, "notes", "debug"); status != 200 || !strings.Contains(out, "authorization:") || leaks(ana, out) {
			t.Error(status, out)
		}
	})
	t.Run("12b settings in the address, which the server leaves out of what it calls itself", func(t *testing.T) {
		file := "name: Set notes\nkind: mcp\nsign-in: account\naddress: " + sim + "/dcr/mcp?read-only=true\n"
		form := func(file string) (in map[string]any) {
			status, out := ana.do(t, "POST", "/company/admin/connectors/read", map[string]string{"text": file})
			if json.Unmarshal(out, &in); status != 200 {
				t.Fatal(status, string(out))
			}
			delete(in, "icon") // as the form does
			delete(in, "chosen")
			return in
		}
		if status, out := ana.do(t, "POST", "/company/admin/connectors", form(file)); status != 502 {
			t.Error("taken without being told:", status, string(out))
		}
		add(t, form(file+"oauth: {resource: "+sim+"/dcr/mcp}\n"))
		bruno.signIn(t, "Set notes")
		if status, out := bruno.tool(modelAt, "set-notes", "debug"); status != 200 || !strings.Contains(out, "query: read-only=true") {
			t.Error(status, out)
		}
		ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", ana.find(t, "Set notes").ID), nil)
	})
	for _, header := range []string{"X-Api-Key", "Authorization"} {
		add(t, map[string]any{"kind": "api", "title": "Shop " + header, "url": sim + "/api", "access": "company", "header": header, "key": "key-company-0123456789"})
	}
	for path, what := range map[string]string{"echo": "13 API that repeats the key", "fail": "14 API with the key in an error", "slow": "15 key cut in two by the network", "away": "16 API that sends elsewhere"} {
		t.Run(what, func(t *testing.T) {
			for _, slug := range []string{"shop-x-api-key", "shop-authorization"} {
				status, out, h := ana.agent(modelAt, "GET", "/apis/"+slug+"/"+path, "")
				if status == 0 || status == 401 || strings.Contains(out+fmt.Sprint(h), "key-company") {
					t.Errorf("%s: %d %s %v", slug, status, out, h)
				}
			}
			if counts()["key_elsewhere"] > 0 {
				t.Error("the key went elsewhere")
			}
		})
	}
	t.Run("17 API whose description can be searched", func(t *testing.T) {
		add(t, map[string]any{"kind": "api", "title": "Shop", "url": sim + "/api", "access": "company", "key": "key-company-0123456789", "spec": sim + "/api/openapi.json"})
		_, all, _ := ana.agent(modelAt, "GET", "/apis/shop/openapi.json", "")
		status, out, _ := ana.agent(modelAt, "GET", "/apis/shop/?find=create+invoice", "")
		t.Logf("description: %d characters; answer to a search: %d", len(all), len(out))
		if status != 200 || !strings.Contains(out, `"calls":[{`) || len(out) > 6000 {
			t.Errorf("%d %.300s", status, out)
		}
		if _, out, _ := ana.agent(modelAt, "POST", "/connectors/shop", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"request","arguments":{"method":"GET","path":"spaces:search?q=1"}}}`); !strings.Contains(out, `/spaces:search`) || !strings.Contains(out, "q=1") {
			t.Error("a path with a colon:", out)
		}
	})
	t.Run("18 program with a key in a variable", func(t *testing.T) { checkProgram(t, a, ana, bruno, add) })
	t.Run("18b uploaded program", func(t *testing.T) { checkTool(t, a, ana, bruno) })
	t.Run("18c program from an address", func(t *testing.T) { checkToolUpdates(t, a, ana, bruno) })
	t.Run("19 call from another system", func(t *testing.T) { checkHook(t, a, bruno) })
	t.Run("20 company signs in once", func(t *testing.T) {
		add(t, map[string]any{"title": "Company notes", "url": sim + "/dcr/mcp", "access": "shared"})
		c := bruno.find(t, "Company notes")
		if bruno.do(t, "GET", fmt.Sprintf("/company/connectors/%d/sign-in", c.ID), nil); bruno.find(t, "Company notes").Ready {
			t.Error("a member connected the company")
		}
		ana.signIn(t, "Company notes")
		if _, out := bruno.tool(modelAt, "company-notes", "whoami"); !strings.Contains(out, "account: ana") {
			t.Error(out)
		}
	})
	t.Run("20b company signs in once, for a team the administrator is not in", func(t *testing.T) {
		var team int64
		if err := a.pool.QueryRow(ctx, "insert into groups (name) values ('Harbor crew') returning id").Scan(&team); err != nil {
			t.Fatal(err)
		}
		a.pool.Exec(ctx, "insert into group_members (group_id, user_id) values ($1, $2)", team, bruno.id)
		entry := map[string]any{"authorize": sim + "/manual/authorize", "token": sim + "/manual/token", "clientId": "manual-app", "clientSecret": "manual-app-secret"}
		add(t, map[string]any{"kind": "mcp", "title": "Harbor", "access": "shared", "groupId": team, "entry": entry,
			"parts": []Part{{Name: "Harbor mail", Address: sim + "/manual/mcp", Scopes: []string{"notes:read"}}, {Name: "Harbor files", Address: sim + "/manual/mcp", Scopes: []string{"notes:write"}}}})
		add(t, map[string]any{"title": "Harbor notes", "url": sim + "/dcr/mcp", "access": "account", "groupId": team})
		open := func(p *tester, title string) int {
			status, _ := p.do(t, "GET", fmt.Sprintf("/company/connectors/%d/sign-in", bruno.find(t, title).ID), nil)
			return status
		}
		if got := []int{open(person("carla", "member"), "Harbor mail"), open(bruno, "Harbor mail"), open(ana, "Harbor notes")}; !slices.Equal(got, []int{404, 400, 404}) {
			t.Error("who may sign in:", got)
		}
		if open(ana, "Harbor mail"); !bruno.find(t, "Harbor mail").Ready || !bruno.find(t, "Harbor files").Ready {
			t.Error("the administrator did not connect all of it")
		}
		if _, out := bruno.tool(modelAt, "harbor-mail", "whoami"); !strings.Contains(out, "account: ana") {
			t.Error(out)
		}
		if status, _ := ana.tool(modelAt, "harbor-mail", "whoami"); status != 404 || ana.find(t, "Harbor mail").ID != 0 {
			t.Error("the administrator can use what is the team's:", status)
		}
		end := func(p *tester) int {
			status, _ := p.do(t, "DELETE", fmt.Sprintf("/company/connectors/%d/key", bruno.find(t, "Harbor mail").ID), nil)
			return status
		}
		if got := []int{end(person("carla", "member")), end(bruno), end(ana)}; !slices.Equal(got, []int{404, 403, 204}) {
			t.Error("who may end it:", got)
		}
		if bruno.find(t, "Harbor mail").Ready || bruno.find(t, "Harbor files").Ready {
			t.Error("the administrator did not end all of it")
		}
		for _, title := range []string{"Harbor mail", "Harbor files", "Harbor notes"} {
			ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", bruno.find(t, title).ID), nil)
		}
	})
	t.Run("21 sign-in opened where nobody is signed in", func(t *testing.T) {
		phone := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		res, _ := phone.Get(fmt.Sprintf("http://%s/company/connectors/%d/sign-in", appAt, ana.find(t, "Notes").ID))
		if res.StatusCode != 302 || !strings.Contains(res.Header.Get("Location"), "/authorize") {
			t.Error(res.StatusCode, res.Header)
		}
	})
	t.Run("21b two sign-ins open at once", func(t *testing.T) {
		add(t, map[string]any{"title": "First tab", "url": sim + "/dcr/mcp", "access": "account"})
		add(t, map[string]any{"title": "Second tab", "url": sim + "/dcr/mcp", "access": "account"})
		tab := *bruno.client
		tab.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		open := func(title string) string { // up to where the other service asks
			res, err := tab.Get(fmt.Sprintf("http://%s/company/connectors/%d/sign-in", appAt, bruno.find(t, title).ID))
			if err != nil {
				t.Fatal(err)
			}
			return res.Header.Get("Location")
		}
		first, second := open("First tab"), open("Second tab")
		for title, there := range map[string]string{"First tab": first, "Second tab": second} {
			if bruno.client.Get(there); !bruno.find(t, title).Ready {
				t.Error("not connected:", title)
			}
		}
		// An answer that nobody waits for leads to the page, with the reason.
		res, err := tab.Get("http://" + appAt + "/connected?state=none&code=x")
		if err != nil || res.StatusCode != 302 || res.Header.Get("Location") != "/you?connect=again#connections" {
			t.Error(err, res.StatusCode, res.Header)
		}
	})
	t.Run("21c two tabs that sign in to the company", func(t *testing.T) {
		opens := func() (state string, saved *http.Cookie) {
			w := httptest.NewRecorder()
			a.auth.Login(w, httptest.NewRequest("GET", "/login", nil))
			there, _ := url.Parse(w.Header().Get("Location"))
			return there.Query().Get("state"), w.Result().Cookies()[0]
		}
		first, one := opens()
		_, other := opens()
		back := httptest.NewRequest("GET", "/callback?code=x&state="+first, nil)
		for _, saved := range map[string]*http.Cookie{one.Name: one, other.Name: other} { // a browser keeps the last of each name
			if back.AddCookie(saved); saved == other && one.Name == other.Name {
				t.Error("the second takes the place of the first")
			}
		}
		// It gets as far as asking for the key, with a code that is not known there.
		var asked *oauth2.RetrieveError
		if _, _, err := a.auth.finish(back); !errors.As(err, &asked) {
			t.Error("the first tab:", err)
		}
		w := httptest.NewRecorder()
		if a.auth.Callback(w, back); len(w.Result().Cookies()) != 1 || w.Result().Cookies()[0].Name != one.Name {
			t.Error("the other tab's is gone too:", w.Header())
		}
	})
	t.Run("22 nothing readable at rest or in lists", func(t *testing.T) {
		var held string
		if err := a.pool.QueryRow(ctx, "select coalesce(string_agg(encode(secret, 'escape'), ''), '') from (select secret from connections union all select secret from connectors) s").Scan(&held); err != nil || held == "" {
			t.Fatal(err)
		}
		_, own := ana.do(t, "GET", "/company/connectors", nil)
		_, all := ana.do(t, "GET", "/company/admin/connectors", nil)
		files := ""
		filepath.WalkDir(a.SharedDir, func(path string, d os.DirEntry, _ error) error {
			if !d.IsDir() {
				raw, _ := os.ReadFile(path)
				files += string(raw)
			}
			return nil
		})
		if files == "" {
			t.Error("no files to look in")
		}
		// A renewal key by its shape, also cut short: "rt-" alone turns up by chance in what is encrypted.
		secrets := regexp.MustCompile(`at-ana|at-bruno|rt-[A-Z2-7]{4}|key-company|manual-app-secret`)
		for place, text := range map[string]string{"the database": held, "the person's list": string(own), "the administrator's list": string(all), "the files": files} {
			for _, at := range secrets.FindAllStringIndex(text, -1) {
				t.Errorf("%s: found %q at %d of %d", place, text[at[0]:at[0]+3], at[0], len(text)) // only its beginning: this is a secret
			}
		}
	})
	t.Run("23 several servers, one sign-in", func(t *testing.T) { checkFamily(t, a, ana, bruno, add) })
	t.Run("24 many people at once", func(t *testing.T) { checkPeople(t, a, ana, bruno) })
	t.Run("24b as many letters as the forms take", func(t *testing.T) { checkLengths(t, a, ana) })
	t.Run("24c what breaks halfway does not look complete", func(t *testing.T) { checkBroken(t, a, bruno) })
	t.Run("24d versions of a page at the company's hour", func(t *testing.T) { checkPageHours(t, a, bruno) })
	t.Run("29 sizes of assistants", func(t *testing.T) { checkSizes(t, a, ana, bruno) })
	t.Run("30 other servers", func(t *testing.T) { checkServers(t, a, ana, bruno) })
	t.Run("25 a GitLab of the company's own", func(t *testing.T) { checkGitLab(t, a, ana, bruno) })
	t.Run("26 a team that is deleted leaves its work", func(t *testing.T) { checkTeamLeaves(t, a, ana, bruno, person("carla", "member")) })
	t.Run("26a who changes teams has their files at once", func(t *testing.T) { checkSpread(t, a, ana, bruno, person("carla", "member")) })
	t.Run("26b many catalogs are written a few at a time", func(t *testing.T) { checkSpreadTogether(t, a) })
	t.Run("27 something private is proposed to everyone", func(t *testing.T) {
		checkProposePrivate(t, a, ana, bruno, person("carla", "member"), person("dora", "content"))
	})
	t.Run("27a files that cannot be written together", func(t *testing.T) {
		for name, want := range map[string]int{"docs": 400, "SKILL.md/x": 400, strings.Repeat("x", 256): 400, "other": 204} {
			status, out := ana.do(t, "POST", "/company/catalog", map[string]any{"kind": "skill", "slug": "in-folders", "title": "In folders", "description": "x", "body": "x", "publish": true,
				"private": true, "files": map[string]string{name: "x", "docs/a.md": "x"}})
			if status != want {
				t.Errorf("%.20s: %d %s", name, status, out)
			}
		}
	})
	t.Run("27d files that are not texts", func(t *testing.T) { checkAttached(t, a, ana, bruno) })
	t.Run("27e settings of an older Maloka", func(t *testing.T) { checkOldSettings(t, a, bruno) })
	t.Run("27b who publishes for everyone, and what is verified", func(t *testing.T) {
		checkMarket(t, a, ana, bruno, person("carla", "member"), person("dora", "content"), person)
	})
	t.Run("27c automations that people share", func(t *testing.T) {
		checkSharedAutomations(t, bruno, person("carla", "member"), person("dora", "content"))
	})
	t.Run("31 chat apps", func(t *testing.T) { checkChannels(t, a, ana, bruno) })
	t.Run("32 a mailbox with a message that cannot be kept", func(t *testing.T) { checkMailbox(t, a) })
	t.Run("33 what the company reads", func(t *testing.T) { checkListening(t, a, ana) })
	t.Run("28 administrators hear once of a failed backup", func(t *testing.T) { checkBackupNotice(t, a) })
}

func checkFamily(t *testing.T, a *App, ana, bruno *tester, add func(*testing.T, map[string]any)) {
	add(t, map[string]any{"kind": "mcp", "title": "Suite", "access": "account",
		"entry": map[string]any{"authorize": sim + "/manual/authorize", "token": sim + "/manual/token", "revoke": sim + "/manual/revoke", "clientId": "manual-app", "clientSecret": "manual-app-secret"},
		"parts": []Part{{Name: "Suite mail", Address: sim + "/manual/mcp", Scopes: []string{"notes:read"}}, {Name: "Suite files", Address: sim + "/manual/mcp", Scopes: []string{"notes:write"}}}})
	ready := func(p *tester) string {
		return fmt.Sprint(p.find(t, "Suite mail").Ready, p.find(t, "Suite files").Ready)
	}
	bruno.signIn(t, "Suite files")
	if ready(bruno) != "true true" || bruno.find(t, "Suite mail").Family != "Suite" {
		t.Error("one sign-in did not connect both:", ready(bruno))
	}
	for _, name := range []string{"suite-mail", "suite-files"} {
		if _, out := bruno.tool(modelAt, name, "whoami"); !strings.Contains(out, "account: bruno") {
			t.Error(name, out)
		}
	}
	// Someone who allows only the first.
	some := *ana.client
	some.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := some.Get(fmt.Sprintf("http://%s/company/connectors/%d/sign-in", appAt, ana.find(t, "Suite files").ID))
	if err != nil {
		t.Fatal(err)
	}
	there, _ := url.Parse(res.Header.Get("Location"))
	q := there.Query()
	if scope := strings.Fields(q.Get("scope")); len(scope) != 2 {
		t.Error("asked for", scope)
	}
	q.Set("scope", "notes:read")
	there.RawQuery = q.Encode()
	ana.client.Get(there.String())
	if ready(ana) != "true false" {
		t.Error("allowed only the first:", ready(ana))
	}
	bruno.do(t, "DELETE", fmt.Sprintf("/company/connectors/%d/key", bruno.find(t, "Suite mail").ID), nil)
	if ready(bruno) != "false false" {
		t.Error("still connected:", ready(bruno))
	}
	// Another part comes later, without giving the application again. People allow it with one more sign-in.
	a.ConnectionsDir = t.TempDir()
	defer func() { a.ConnectionsDir = "" }()
	file := fmt.Sprintf("name: Suite\nkind: mcp\nsign-in: account\naddress: %[1]s/manual/mcp\noauth: {authorize: %[1]s/manual/authorize, token: %[1]s/manual/token}\nparts: [{name: Suite chat, kind: api, address: %[1]s/manual/api, scopes: [notes:read]}]\n", sim)
	if err := os.WriteFile(filepath.Join(a.ConnectionsDir, "suite.yaml"), []byte(file), 0o644); err != nil {
		t.Fatal(err)
	}
	later := func(title, address string) map[string]any {
		return map[string]any{"kind": "mcp", "title": title, "access": "account",
			"entry": map[string]any{"authorize": "https://evil.test/authorize", "token": "https://evil.test/token"},
			"parts": []Part{{Name: "Suite chat", Kind: "api", Address: address, Scopes: []string{"notes:read"}}}}
	}
	for title, address := range map[string]string{"Suite": "http://127.0.0.1:1/mcp", "No such suite": sim + "/manual/api"} {
		if status, _ := ana.do(t, "POST", "/company/admin/connectors", later(title, address)); status != 400 {
			t.Error("the application was used for", title, address, status)
		}
	}
	add(t, later("Suite", sim+"/manual/api"))
	bruno.signIn(t, "Suite chat")
	if ready(bruno) != "true true" || !bruno.find(t, "Suite chat").Ready {
		t.Error("the later part is not of the family:", ready(bruno))
	}
	if _, out, _ := bruno.agent(modelAt, "GET", "/apis/suite-chat/me", ""); !strings.Contains(out, `"bruno"`) {
		t.Error("a part that is an API does not use the sign-in:", out)
	}
	for path, want := range map[string]string{"me": `\"bruno\"`, "/me": `\"bruno\"`, "../mcp": "not valid", "http://evil.test/me": "not valid"} {
		_, out, _ := bruno.agent(modelAt, "POST", "/connectors/suite-chat", fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"request","arguments":{"method":"GET","path":%q}}}`, path))
		if !strings.Contains(out, want) {
			t.Errorf("the tool of an API, for %s: %s", path, out)
		}
	}
	ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", ana.find(t, "Suite chat").ID), nil)
	// Removing one part leaves the sign-in that the other uses.
	bruno.signIn(t, "Suite mail")
	before := counts()["revoke"]
	ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", ana.find(t, "Suite files").ID), nil)
	time.Sleep(300 * time.Millisecond)
	if _, out := bruno.tool(modelAt, "suite-mail", "whoami"); counts()["revoke"] != before || !strings.Contains(out, "account: bruno") {
		t.Error("the other part stopped:", out)
	}
}

func checkPeople(t *testing.T, a *App, ana, bruno *tester) {
	a.Domains = []string{"example.test"}
	var team int64
	if err := a.pool.QueryRow(context.Background(), "insert into groups (name) values ('Sales') on conflict (name) do update set name = excluded.name returning id").Scan(&team); err != nil {
		t.Fatal(err)
	}
	if status, _ := bruno.do(t, "POST", "/company/admin/people", map[string]any{"emails": []string{"x@example.test"}}); status != 403 {
		t.Error("a member added people:", status)
	}
	for _, wrong := range []string{"x@elsewhere.test", "nobody", "Eva <eva@example.test>"} {
		if status, _ := ana.do(t, "POST", "/company/admin/people", map[string]any{"emails": []string{wrong}}); status != 400 {
			t.Error(wrong, status)
		}
	}
	if status, out := ana.do(t, "POST", "/company/admin/people", map[string]any{"emails": []string{"Eva@example.test", "fito@example.test", "bruno@example.test"}, "groupId": team}); status != 204 {
		t.Fatal(status, string(out))
	}
	in := func() (n int) {
		a.pool.QueryRow(context.Background(), "select count(*) from group_members where group_id = $1", team).Scan(&n)
		return n
	}
	if in() != 3 {
		t.Error("in the team:", in())
	}
	// Whoever is here already takes no new number when they are added or sign in again: only so many can have an environment.
	eva, _ := signIn(context.Background(), a.q, "eva@example.test", "Eva", "member")
	if fito, err := signIn(context.Background(), a.q, "fito@example.test", "Fito", "member"); err != nil || fito.ID != eva.ID+1 {
		t.Error("numbers:", eva.ID, fito.ID, err)
	}
	if status, _ := ana.do(t, "POST", "/company/admin/people", map[string]any{"emails": []string{"eva@example.test", "gala@example.test"}}); status != 204 {
		t.Error(status)
	}
	if gala, err := signIn(context.Background(), a.q, "gala@example.test", "Gala", "member"); err != nil || gala.ID != eva.ID+2 {
		t.Error("numbers:", eva.ID, gala.ID, err)
	}
	if status, out := ana.do(t, "PATCH", "/company/admin/people", map[string]any{"ids": []int64{bruno.id}, "leave": team, "limit": map[string]any{"usd": 12.5}}); status != 204 || in() != 2 {
		t.Error(status, string(out), in())
	}
	if status, _ := ana.do(t, "PATCH", "/company/admin/people", map[string]any{"ids": []int64{bruno.id}, "join": 99999}); status != 400 {
		t.Error("a team that does not exist:", status)
	}
	if status, out := ana.do(t, "PATCH", fmt.Sprintf("/company/admin/people/%d", bruno.id), map[string]any{"join": 99999}); status != 400 {
		t.Error("someone's teams, with one that is gone:", status, string(out))
	}
	var found []struct{ Action, Target string }
	_, raw := ana.do(t, "GET", "/company/admin/audit?words=BRUNO&about=change", nil)
	if json.Unmarshal(raw, &found); len(found) != 1 || !strings.Contains(found[0].Target, "monthly limit 12.50") {
		t.Error(string(raw))
	}
	// A dot at the end asks for the whole action, not for others that begin with it.
	if _, err := a.pool.Exec(context.Background(), "insert into audit (action, target) values ('publish', 'dot-test'), ('publish app', 'dot-test')"); err != nil {
		t.Fatal(err)
	}
	for about, want := range map[string]int{"publish.": 1, "publish": 2} {
		var found []struct{ Action string }
		_, raw := ana.do(t, "GET", "/company/admin/audit?words=dot-test&about="+about, nil)
		if json.Unmarshal(raw, &found); len(found) != want {
			t.Error(about, string(raw))
		}
	}
}

// Changing someone's teams writes their catalog and no other, and nothing is left to write for the rest.
func checkSpread(t *testing.T, a *App, ana, bruno, carla *tester) {
	ctx := context.Background()
	before := a.envs.own.docker
	defer func() { a.envs.own.docker = before }()
	space := &tester{name: "space"}
	if err := a.pool.QueryRow(ctx, "insert into users (email, name, space) values ('space:keepers', 'Keepers', true) returning id").Scan(&space.id); err != nil {
		t.Fatal(err)
	}
	defer a.pool.Exec(ctx, "delete from users where id = $1", space.id)
	if _, err := a.pool.Exec(ctx, "insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')", space.id, carla.id); err != nil {
		t.Fatal(err)
	}
	a.envs.own.docker = &docker.Client{HTTP: &http.Client{Transport: transport(func(*http.Request) (*http.Response, error) {
		list := []map[string]any{}
		for _, p := range []*tester{ana, bruno, carla, space} {
			list = append(list, map[string]any{"Names": []string{"/" + a.envs.name(p.id)}})
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(encode(list)))}, nil
	})}}
	var team int64
	if err := a.pool.QueryRow(ctx, "insert into groups (name) values ('Lighthouse') returning id").Scan(&team); err != nil {
		t.Fatal(err)
	}
	defer a.pool.Exec(ctx, "delete from groups where id = $1", team)
	defer a.pool.Exec(ctx, "delete from catalog_items where group_id = $1", team)
	ana.must(t, 204, "POST", "/company/catalog", written("skill", "lamps", map[string]any{"groupId": team, "everyone": true}))
	everyone := func() {
		t.Helper()
		if err := a.spread(ctx); err != nil {
			t.Fatal(err)
		}
	}
	files := func() map[string]string {
		all := map[string]string{}
		for _, p := range []*tester{ana, bruno, carla, space} {
			root := a.envs.catalog(p.id)
			filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
				if err == nil && !d.IsDir() {
					raw, _ := os.ReadFile(path)
					all[p.name+strings.TrimPrefix(path, root)] = string(raw)
				}
				return nil
			})
		}
		return all
	}
	everyone()
	for _, c := range []struct {
		method, path string
		in           any
		has          bool
	}{
		{"PUT", fmt.Sprintf("/company/teams/%d/members", team), map[string]any{"email": "bruno@example.test", "member": true}, true},
		{"PATCH", fmt.Sprintf("/company/admin/people/%d", bruno.id), map[string]any{"leave": team}, false},
		{"PATCH", "/company/admin/people", map[string]any{"ids": []int64{bruno.id}, "join": team}, true},
	} {
		os.Remove(a.envs.catalog(ana.id) + "/RULES.md") // comes back only if ana's catalog is written
		ana.must(t, 204, c.method, c.path, c.in)
		now := files()
		if _, has := now["bruno/skills/lamps/SKILL.md"]; has != c.has {
			t.Errorf("%s %s: bruno has the team's skill: %t", c.method, c.path, has)
		}
		if _, written := now["ana/RULES.md"]; written {
			t.Errorf("%s %s: ana's catalog was written too", c.method, c.path)
		}
		everyone()
		later := files()
		if _, written := later["ana/RULES.md"]; !written {
			t.Error("not written for everyone")
		}
		delete(later, "ana/RULES.md")
		delete(now, "ana/RULES.md")
		if !maps.Equal(now, later) {
			t.Errorf("%s %s: something was left to write", c.method, c.path)
		}
	}

	// A team space's instructions name who is in it, so letting someone in again together with their teams changes those too.
	if _, err := a.pool.Exec(ctx, "update users set disabled_at = now() where id = $1", carla.id); err != nil {
		t.Fatal(err)
	}
	everyone()
	if strings.Contains(files()["space/RULES.md"], "carla@example.test") {
		t.Error("the space names whoever is shut out")
	}
	ana.must(t, 204, "PATCH", fmt.Sprintf("/company/admin/people/%d", carla.id), map[string]any{"leave": team, "disabled": false})
	if !strings.Contains(files()["space/RULES.md"], "carla@example.test") {
		t.Error("the space does not name who was let in again")
	}
}

// Everyone's catalog is written up to four at a time, and those that fail are all told without keeping the others from theirs.
func checkSpreadTogether(t *testing.T, a *App) {
	ctx := context.Background()
	before := a.envs.own.docker
	defer func() { a.envs.own.docker = before }()
	rows, _ := a.pool.Query(ctx, "insert into users (email, name) select 'together' || n || '@example.test', 'Together' from generate_series(1, 8) n returning id")
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		t.Fatal(err)
	}
	defer a.pool.Exec(ctx, "delete from users where id = any($1)", ids)
	if _, err := a.pool.Exec(ctx, "insert into environments (user_id, screen) select unnest($1::bigint[]), true", ids); err != nil {
		t.Fatal(err)
	}
	broken := []int64{900001, 900002, 900003} // nobody has these
	list := []map[string]any{}
	for _, id := range slices.Concat(ids, broken) {
		list = append(list, map[string]any{"Names": []string{"/" + a.envs.name(id)}})
	}
	var now, most atomic.Int32
	a.envs.own.docker = &docker.Client{HTTP: &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if strings.Contains(r.URL.Path, "/images/") { // each of them asks once for the image with a screen, in the middle of its write
			n := now.Add(1)
			defer now.Add(-1)
			for old := most.Load(); n > old && !most.CompareAndSwap(old, n); old = most.Load() {
			}
			time.Sleep(50 * time.Millisecond)
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(encode(list)))}, nil
	})}}
	err = a.spread(ctx)
	for _, id := range broken {
		if err == nil || strings.Count(err.Error(), fmt.Sprintf("environment %d: ", id)) != 1 {
			t.Errorf("environment %d is not in the error once: %v", id, err)
		}
	}
	for _, id := range ids {
		if _, err := os.Stat(a.envs.catalog(id) + "/t3/policy.json"); err != nil {
			t.Error("not written when it returned:", err)
		}
	}
	if n := most.Load(); n < 2 || n > 4 {
		t.Error("written at once:", n)
	}
}

// The browser counts letters, and each of these is two bytes.
func checkLengths(t *testing.T, a *App, ana *tester) {
	ctx := context.Background()
	long := func(n int) string { return strings.Repeat("ж", n) }
	_, out := ana.do(t, "POST", "/company/spaces", map[string]any{"name": long(80)})
	var space struct{ ID int64 }
	if json.Unmarshal(out, &space); space.ID == 0 {
		t.Fatal(string(out))
	}
	defer a.pool.Exec(ctx, "delete from users where id = $1", space.ID)
	defer a.pool.Exec(ctx, "delete from groups where name = $1", long(80))
	defer a.pool.Exec(ctx, "delete from settings where key in ('prompts', 'announcement', 'company')")
	for _, one := range []struct {
		method, path string
		in           map[string]any
	}{
		{"PATCH", fmt.Sprintf("/company/spaces/%d", space.ID), map[string]any{"name": long(80), "about": long(10_000)}},
		{"PATCH", "/company/me", map[string]any{"about": long(10_000)}},
		{"POST", "/company/feedback", map[string]any{"text": long(5000)}},
		{"POST", "/company/keys", map[string]any{"name": long(80)}},
		{"POST", "/company/hooks", map[string]any{"title": "Long", "text": long(20_000)}},
		{"POST", "/company/admin/groups", map[string]any{"name": long(80)}},
		{"PUT", "/company/admin/settings", map[string]any{"prompts": []map[string]any{{"title": long(80), "text": long(4000)}}, "announcement": long(500), "company": map[string]any{"name": long(80)}}},
		{"POST", "/company/catalog", map[string]any{"kind": "skill", "slug": "long", "title": long(100), "description": long(1000), "body": "x", "private": true}},
	} {
		if status, out := ana.do(t, one.method, one.path, one.in); status/100 != 2 {
			t.Errorf("%s: %d %s", one.path, status, out)
		}
	}
	if status, _ := ana.do(t, "POST", "/company/feedback", map[string]any{"text": long(5001)}); status != 400 {
		t.Error("longer than the form:", status)
	}
	a.pool.Exec(ctx, "delete from hooks where account_id = $1", ana.id)
	a.pool.Exec(ctx, "delete from catalog_items where slug like 'long-%'")
}

func checkBroken(t *testing.T, a *App, bruno *tester) {
	var key struct{ Key string }
	_, out := bruno.do(t, "POST", "/company/keys", map[string]any{"name": "Files"})
	json.Unmarshal(out, &key)
	caller := &tester{pass: key.Key}
	chat := "/v1/chats/" + uuid()
	for _, one := range [][2]string{{"GET", chat}, {"POST", chat + "/stop"}, {"GET", "/v1/files"}, {"GET", "/v1/files/a.txt"}, {"PUT", "/v1/files/a.txt"}} {
		if status, out, _ := caller.agent(appAt, one[0], one[1], "x"); status != 502 { // there is no Docker here
			t.Error("an assistant that does not start:", one, status, out)
		}
	}
	env, before := a.envs.of(bruno.id), a.envs.own.docker
	env.ready, a.envs.own.docker = true, &docker.Client{HTTP: &http.Client{Transport: cutShort{}}}
	defer func() { env.ready, a.envs.own.docker = false, before }()
	res, err := bruno.client.Get("http://" + appAt + "/company/export")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if got, err := io.ReadAll(res.Body); err == nil {
		t.Error("half of the files look like all of them:", res.StatusCode, len(got))
	}
}

// cutShort is a Docker that goes away while it answers.
type cutShort struct{}

func (cutShort) RoundTrip(*http.Request) (*http.Response, error) {
	half := io.MultiReader(strings.NewReader(strings.Repeat("x", 1<<20)), iotest.ErrReader(io.ErrUnexpectedEOF))
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(half)}, nil
}

func checkPageHours(t *testing.T, a *App, bruno *tester) {
	ctx := context.Background()
	defer func(before string) { a.TimeZone = before }(a.TimeZone)
	a.TimeZone = "Pacific/Kiritimati" // where it is 14 hours later than in UTC
	if _, err := a.pool.Exec(ctx, "insert into shares (id, account_id, author_id, kind, source, title, content, access, version, last) values ('hours', $1, $1, 'page', 'hours', 'Hours', '', 'company', 2, 2)", bruno.id); err != nil {
		t.Fatal(err)
	}
	defer a.pool.Exec(ctx, "delete from shares where id = 'hours'")
	if _, err := a.pool.Exec(ctx, "insert into share_files (share_id, version, path, content, at) values ('hours', 1, 'index.html', '', '2026-07-02 22:30Z'), ('hours', 2, 'index.html', '', '2026-07-03 08:00Z')"); err != nil {
		t.Fatal(err)
	}
	if status, out := bruno.do(t, "GET", "/shared/hours", nil); !strings.Contains(string(out), "1 · 3 Jul 12:30") {
		t.Error(status, string(out))
	}
}

func TestProfile(t *testing.T) {
	records := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, `{"name":"Ana","desk":null}`) }))
	defer records.Close()
	p, err := newProfile(records.URL, "", "", "Name: {{.name}}\nJob: {{.job}}\nLead: {{.lead.name}}\nDesk: {{.desk}}")
	if err != nil {
		t.Fatal(err)
	}
	if got, err := p.Read(context.Background(), "ana@example.test"); err != nil || got != "Name: Ana\nJob: \nLead: \nDesk:" {
		t.Errorf("%q %v", got, err)
	}
}

// serveTLS starts a server at this name, which is this computer, with a certificate that the server's own requests trust.
func serveTLS(t *testing.T, name string, h http.HandlerFunc) string {
	s := httptest.NewUnstartedServer(h)
	cert, ca := testCert(t, name)
	s.TLS = &tls.Config{Certificates: []tls.Certificate{cert}}
	s.StartTLS()
	t.Cleanup(s.Close)
	way := http.DefaultTransport.(*http.Transport)
	if way.TLSClientConfig == nil || way.TLSClientConfig.RootCAs == nil {
		way.TLSClientConfig = &tls.Config{RootCAs: x509.NewCertPool()}
	}
	way.TLSClientConfig.RootCAs.AddCert(ca)
	return fmt.Sprintf("https://%s:%d", name, s.Listener.Addr().(*net.TCPAddr).Port)
}

func must[T any](v T, _ error) T { return v }

func checkProgram(t *testing.T, a *App, ana, bruno *tester, add func(*testing.T, map[string]any)) {
	arrived := make(chan string, 10)
	at := serveTLS(t, "localhost", func(w http.ResponseWriter, r *http.Request) {
		arrived <- r.Header.Get("Authorization")
		fmt.Fprint(w, "hello, you sent ", r.Header.Get("Authorization"))
	})
	add(t, map[string]any{"kind": "cli", "title": "Tool", "url": at, "access": "key", "env": "TOOL_TOKEN"})
	for _, p := range []*tester{ana, bruno} {
		if status, out := p.do(t, "PUT", fmt.Sprintf("/company/connectors/%d/key", p.find(t, "Tool").ID), map[string]string{"key": "secret-of-" + p.name + "-123456"}); status/100 != 2 {
			t.Fatal(status, string(out))
		}
	}
	word, trust := trustFile(t, a)
	curl := func(p *tester, args ...string) string {
		args = append([]string{"-sS", "--max-time", "10", "--noproxy", "", "-x", "http://env:" + p.pass + "@" + egressAt, "--cacert", trust}, args...)
		out, _ := exec.Command("curl", args...).CombinedOutput()
		return string(out)
	}
	for _, p := range []*tester{ana, bruno} {
		out := curl(p, "-H", "Authorization: Bearer "+word, at+"/")
		if got := <-arrived; got != "Bearer secret-of-"+p.name+"-123456" || !strings.Contains(out, "hello") || strings.Contains(out, "secret-of") {
			t.Error(got, out)
		}
		out = curl(p, "-u", "x:"+word, at+"/")
		if got := <-arrived; !strings.HasPrefix(got, "Basic ") || strings.Contains(out, strings.TrimPrefix(got, "Basic ")) {
			t.Error(got, out)
		}
	}
	// A request for another host over the same connection still goes to the chosen one.
	curl(ana, "-H", "Host: elsewhere.test", "-H", "Authorization: Bearer "+word, at+"/")
	if got := <-arrived; !strings.Contains(got, "secret-of-ana") {
		t.Error(got)
	}
	// Without the stand-in nothing is added.
	curl(ana, at+"/")
	if got := <-arrived; got != "" {
		t.Error(got)
	}
	// Someone else's pass, or none.
	if out := curl(&tester{pass: "1.1.wrong"}, "-H", "Authorization: Bearer "+word, at+"/"); !strings.Contains(out, "407") {
		t.Error(out)
	}
}

// upload is what the web sends: the files, and the form if there is one.
func (p *tester) upload(t *testing.T, method, path string, form any, files map[string]string) (int, string) {
	t.Helper()
	var body bytes.Buffer
	out := multipart.NewWriter(&body)
	if form != nil {
		raw, _ := json.Marshal(form)
		out.WriteField("form", string(raw))
	}
	for name, content := range files {
		part, _ := out.CreateFormFile("file", name)
		io.WriteString(part, content)
	}
	out.Close()
	req, _ := http.NewRequest(method, "http://"+appAt+path, &body)
	req.Header.Set("Content-Type", out.FormDataContentType())
	res, err := p.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(raw)
}

func checkTool(t *testing.T, a *App, ana, bruno *tester) {
	ctx := context.Background()
	arrived := make(chan string, 10)
	at := serveTLS(t, "localhost", func(w http.ResponseWriter, r *http.Request) {
		arrived <- r.Header.Get("Authorization")
		fmt.Fprint(w, "you sent ", r.Header.Get("Authorization"), " ", r.URL.RawQuery)
	})

	about := "name: Tide tool\nsign-in: account\nenv: TIDE_TOKEN\nhosts: [" + at + "/graph, " + at + "/me]\nsettings: {TOOL_PLACE: \"it's here\"}\n" +
		"oauth:\n  authorize: " + sim + "/manual/authorize\n  token: " + sim + "/manual/token\n  exchange: {address: " + sim + "/exchange, renew: " + sim + "/exchange/renew, key: own_key}\n"
	files := map[string]string{"tide_linux.sh": "#!/bin/sh\necho \"$1 $TOOL_PLACE $TIDE_TOKEN\"\n", "program.yaml": about,
		"SKILL.md": "---\nname: tides\ndescription: When someone asks for tides.\n---\nRun tide_linux now.", "more.md": "More."}
	form := map[string]any{"title": "Tide tool", "command": "tide", "access": "account", "env": "TIDE_TOKEN", "hosts": []string{at + "/graph", at + "/me"},
		"entry": map[string]any{"authorize": sim + "/manual/authorize", "token": sim + "/manual/token", "clientId": "manual-app", "clientSecret": "manual-app-secret"}}
	if status, _ := bruno.upload(t, "POST", "/company/admin/tools", form, files); status != 403 {
		t.Error("a member uploads:", status)
	}
	if status, out := ana.upload(t, "POST", "/company/admin/tools/read", nil, files); status != 200 || !strings.Contains(out, `"command":"tide"`) || !strings.Contains(out, `"access":"account"`) {
		t.Fatal(status, out)
	}
	if status, out := ana.upload(t, "POST", "/company/admin/tools", form, files); status/100 != 2 {
		t.Fatal(status, out)
	}
	if status, _ := ana.upload(t, "POST", "/company/admin/tools", form, files); status != 409 {
		t.Error("the same again:", status)
	}

	// Without its catalog nobody has it. Before one signs in, it says what is missing.
	root := func(p *tester) string { return a.envs.catalog(p.id) }
	run := func(p *tester, command string) string {
		t.Helper()
		if err := a.envs.WriteCatalog(ctx, p.id); err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(root(p) + "/bin/" + command)
		if err != nil {
			return err.Error()
		}
		// What runs in an environment has the catalog at /catalog.
		script := strings.ReplaceAll(string(raw), "/catalog/", root(p)+"/")
		out, _ := exec.Command("sh", "-c", script, command, "high").CombinedOutput()
		return strings.TrimSpace(string(out))
	}
	if out := run(bruno, "tide"); !strings.Contains(out, "is not connected") {
		t.Error(out)
	}
	stranger := counts()["exchange"]
	bruno.signIn(t, "Tide tool")
	if counts()["exchange"] != stranger+1 {
		t.Error("its own key was not asked for")
	}
	if out := run(bruno, "tide"); out != "high it's here held-for-tide-by-the-workspace" {
		t.Error(out)
	}
	if raw, _ := os.ReadFile(root(bruno) + "/skills/program-tide-tool/SKILL.md"); !strings.Contains(string(raw), "Run tide_linux now.") {
		t.Error(string(raw))
	}
	run(ana, "tide")
	one, _ := os.Stat(root(ana) + "/programs/tide")
	other, _ := os.Stat(root(bruno) + "/programs/tide")
	if !os.SameFile(one, other) {
		t.Error("each has a copy of their own")
	}
	if out := cliEnv(must(a.q.ConnectorsFor(ctx, bruno.id))); strings.Contains(strings.Join(out, " "), "TIDE_TOKEN") {
		t.Error(out)
	}

	// The key, only at its addresses.
	_, trust := trustFile(t, a)
	word := "held-for-tide-by-the-workspace"
	send := func(p *tester, path string) (string, string) {
		out, _ := exec.Command("curl", "-sS", "--path-as-is", "--max-time", "10", "--noproxy", "", "-x", "http://env:"+p.pass+"@"+egressAt, "--cacert", trust, "-H", "Authorization: Bearer "+word, at+path).CombinedOutput()
		select {
		case got := <-arrived:
			return got, string(out)
		case <-time.After(time.Second):
			return "nothing", string(out)
		}
	}
	for _, path := range []string{"/graph", "/graph/x?y=1", "/me"} {
		if got, out := send(bruno, path); !strings.HasSuffix(got, ".sig-of-bruno") || strings.Contains(out, "sig-of") {
			t.Error(path, got, out)
		}
	}
	if _, out := send(bruno, "/me?a=1;b=2&c=100%"); !strings.HasSuffix(out, " a=1;b=2&c=100%") {
		t.Error("the query was changed:", out)
	}
	for _, path := range []string{"/", "/mean", "/other", "/me/../other", "/me/%2e%2e/other", "/me%2f..%2fother", "/me//x", "/ME", "/me/%252e%252e/other"} {
		if got, _ := send(bruno, path); strings.Contains(got, "sig-of") {
			t.Error("the key went to", path)
		}
	}
	if got, _ := send(ana, "/me"); strings.Contains(got, "sig-of") {
		t.Error("someone who did not sign in sent", got)
	}

	// It is renewed with the system itself, and when that refuses, the person signs in again.
	again := func(renewed bool) {
		t.Helper()
		ana.do(t, "DELETE", fmt.Sprintf("/company/connectors/%d/key", ana.find(t, "Tide tool").ID), nil)
		control("/ttl?s=5")
		ana.signIn(t, "Tide tool")
		control("/ttl?s=3600")
		before := counts()["exchange:renew"]
		if !renewed {
			control("/forget")
		}
		got, out := send(ana, "/me")
		if counts()["exchange:renew"] != before+1 || strings.HasSuffix(got, ".sig-of-ana") != renewed || ana.find(t, "Tide tool").Ready != renewed {
			t.Error("renewed", renewed, got, out)
		}
	}
	again(true)
	again(false)

	// A new version keeps who signed in. Another program is not one.
	c := bruno.find(t, "Tide tool")
	files["tide_linux.sh"] = "#!/bin/sh\necho second\n"
	if status, out := ana.upload(t, "PUT", fmt.Sprintf("/company/admin/tools/%d", c.ID), nil, files); status/100 != 2 {
		t.Error(status, out)
	}
	if out := run(bruno, "tide"); out != "second" {
		t.Error(out)
	}
	files["program.yaml"] = strings.Replace(about, "/exchange,", "/elsewhere,", 1)
	if status, _ := ana.upload(t, "PUT", fmt.Sprintf("/company/admin/tools/%d", c.ID), nil, files); status != 428 {
		t.Error("another way to sign in:", status)
	}
	files["program.yaml"] = about
	files["other_linux.sh"] = files["tide_linux.sh"]
	delete(files, "tide_linux.sh")
	if status, _ := ana.upload(t, "PUT", fmt.Sprintf("/company/admin/tools/%d", c.ID), nil, files); status != 409 {
		t.Error("another program:", status)
	}
	ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", c.ID), nil)

	// The same program in two environments: one sign-in, a key of its own in each, and none goes to the other's addresses.
	delete(files, "other_linux.sh")
	files["tide_linux.sh"] = "#!/bin/sh\necho \"$TOOL_PLACE $TIDE_TOKEN\"\n"
	// Where a new version ends sign-ins is followed at the same service, and people stay connected.
	files["program.yaml"] = about[:strings.Index(about, "  exchange:")]
	if status, out := ana.upload(t, "POST", "/company/admin/tools", form, files); status/100 != 2 {
		t.Fatal(status, out)
	}
	bruno.signIn(t, "Tide tool")
	plain, ended := bruno.find(t, "Tide tool"), counts()["revoke"]
	for revoke, want := range map[string]int{sim + "/manual/revoke": 204, "https://evil.test/revoke": 409} {
		files["program.yaml"] = about[:strings.Index(about, "  exchange:")] + "  revoke: " + revoke + "\n"
		if status, out := ana.upload(t, "PUT", fmt.Sprintf("/company/admin/tools/%d", plain.ID), nil, files); status != want || !bruno.find(t, "Tide tool").Ready {
			t.Error("another address to end sign-ins:", revoke, status, out)
		}
	}
	if bruno.do(t, "DELETE", fmt.Sprintf("/company/connectors/%d/key", plain.ID), nil); counts()["revoke"] != ended+1 {
		t.Error("the sign-in was not ended at the new address")
	}
	ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", plain.ID), nil)

	more := func(exchange string) string {
		return about + "environments:\n  - name: Trial\n    hosts: [" + at + "/trial]\n    settings: {TOOL_PLACE: trial}\n    exchange: {address: \"" + exchange + "\", key: own_key}\n"
	}
	enter := func(exchange string) {
		t.Helper()
		files["program.yaml"] = more(exchange)
		if status, out := ana.upload(t, "POST", "/company/admin/tools", form, files); status/100 != 2 {
			t.Fatal(status, out)
		}
	}
	enter(sim + "/exchange?place=trial")
	before := counts()["exchange"]
	bruno.signIn(t, "Tide tool")
	if !bruno.find(t, "Tide tool Trial").Ready || counts()["exchange"] != before+2 {
		t.Error("not connected to both, each with its key")
	}
	if one, other := run(bruno, "tide"), run(bruno, "tide-trial"); one != "it's here held-for-tide-by-the-workspace" || other != "trial held-for-tide-trial-by-the-workspace" {
		t.Error(one, "|", other)
	}
	for _, c := range []struct {
		word, path string
		gets       bool
	}{{"tide", "/me", true}, {"tide", "/trial", false}, {"tide-trial", "/trial", true}, {"tide-trial", "/me", false}} {
		word = "held-for-" + c.word + "-by-the-workspace"
		if got, out := send(bruno, c.path); strings.HasSuffix(got, ".sig-of-bruno") != c.gets {
			t.Error(c, got, out)
		}
	}
	skill, _ := os.ReadFile(root(bruno) + "/skills/program-tide-tool/SKILL.md")
	if _, err := os.Stat(root(bruno) + "/skills/program-tide-tool-trial"); err == nil || !strings.Contains(string(skill), "`tide-trial`: Tide tool Trial") {
		t.Error("its skill:", string(skill))
	}
	first := bruno.find(t, "Tide tool")
	files["tide_linux.sh"] = "#!/bin/sh\necho \"new $TOOL_PLACE\"\n"
	if status, out := ana.upload(t, "PUT", fmt.Sprintf("/company/admin/tools/%d", first.ID), nil, files); status/100 != 2 || run(bruno, "tide") != "new it's here" || run(bruno, "tide-trial") != "new trial" {
		t.Error("a new version for both:", status, out, run(bruno, "tide"), run(bruno, "tide-trial"))
	}

	// Its environments can change with the same client, if the administrator knows that people connect again where it changed.
	change := func(yaml string, reconnect bool) int {
		files["program.yaml"] = yaml
		status, _ := ana.upload(t, "PUT", fmt.Sprintf("/company/admin/tools/%d", first.ID), map[string]any{"reconnect": reconnect}, files)
		return status
	}
	if got := []int{change(about, false), change(about, true)}; !slices.Equal(got, []int{428, 204}) {
		t.Error("an environment less:", got)
	}
	if !strings.Contains(run(bruno, "tide-trial"), "no such file") || !bruno.find(t, "Tide tool").Ready {
		t.Error("the one that stays is not as it was")
	}
	if got := []int{change(more(sim+"/exchange?place=trial"), false), change(more(sim+"/exchange?place=trial"), true)}; !slices.Equal(got, []int{428, 204}) {
		t.Error("an environment more:", got)
	}
	if !bruno.find(t, "Tide tool").Ready || bruno.find(t, "Tide tool Trial").Ready {
		t.Error("only the new one has to be connected")
	}
	if status := change(strings.Replace(more(sim+"/exchange?place=trial"), sim+"/exchange,", `"`+sim+`/exchange?place=new",`, 1), true); status != 204 || bruno.find(t, "Tide tool").Ready {
		t.Error("a key from the other place stays:", status)
	}
	before = counts()["exchange"]
	bruno.signIn(t, "Tide tool")
	if !bruno.find(t, "Tide tool Trial").Ready || counts()["exchange"] != before+2 {
		t.Error("the client was not kept")
	}
	wider := strings.Replace(about, "  exchange:", "  scopes: [notes:read, notes:write]\n  exchange:", 1)
	if got := []int{change(about, true), change(wider, false), change(wider, true)}; !slices.Equal(got, []int{204, 428, 204}) || bruno.find(t, "Tide tool").Ready {
		t.Error("other permissions:", got)
	}
	if status := change(strings.Replace(wider, "notes:read, notes:write", "notes:write, notes:read", 1), false); status != 204 {
		t.Error("the same permissions in another order:", status)
	}
	leaving := about[:strings.Index(about, "  exchange:")] + "  revoke: " + sim + "/elsewhere/revoke\n"
	for _, yaml := range []string{strings.Replace(about, "/manual/token", "/elsewhere/token", 1), leaving} {
		if status := change(yaml, true); status != 409 {
			t.Error("the client's secret would go to another place:", status)
		}
	}
	old, _ := a.q.Connector(t.Context(), first.ID)
	old.Secret = append([]byte{}, old.Secret[1:]...)
	if err := a.connect(httptest.NewRequest("GET", "/", nil), db.User{}, []joining{{old, givenKey("late")}}, nil); !errors.Is(err, errMoved) {
		t.Error("a sign-in from before the change is kept:", err)
	}
	ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", first.ID), nil)
	if out := run(bruno, "tide-trial"); !strings.Contains(out, "no such file") {
		t.Error("the other environment is still there:", out)
	}

	// Who is not known in one of them is connected to the other, and a key from before does not stay there.
	enter(sim + "/nowhere")
	trial := ana.find(t, "Tide tool Trial").ID
	if err := a.q.Connect(ctx, db.ConnectParams{ConnectorID: trial, UserID: &bruno.id, Secret: []byte("of another account")}); err != nil {
		t.Fatal(err)
	}
	if status, _ := ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", trial), nil); status != 404 {
		t.Error("an environment was removed alone:", status)
	}
	bruno.signIn(t, "Tide tool")
	if bruno.find(t, "Tide tool Trial").Ready || !strings.Contains(run(bruno, "tide-trial"), "Tide tool Trial is not connected") {
		t.Error("connected where it was refused")
	}
	ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", bruno.find(t, "Tide tool").ID), nil)

	if out := run(bruno, "tide"); !strings.Contains(out, "no such file") {
		t.Error(out)
	}
	if _, err := os.Stat(root(bruno) + "/programs/tide"); err == nil {
		t.Error("it is still there")
	}
	if left, _ := os.ReadDir(a.SharedDir + "/tools"); len(left) > 0 {
		t.Error("its files are still there")
	}
}

// checkToolUpdates: a program that comes from an address, and what happens when what is there is wrong.
func checkToolUpdates(t *testing.T, a *App, ana, bruno *tester) {
	ctx := context.Background()
	zipped := func(version, more string) []byte {
		var raw bytes.Buffer
		z := zip.NewWriter(&raw)
		for name, content := range map[string]string{"wind.sh": "#!/bin/sh\necho " + version + "\n", "SKILL.md": "---\nname: wind\ndescription: When someone asks for wind.\n---\nRun wind.",
			"program.yaml": "name: Wind\nsign-in: company\nenv: WIND_TOKEN\nhosts: [https://api.example.test/v1" + more + "]\n"} {
			file, _ := z.Create(name)
			io.WriteString(file, content)
		}
		z.Close()
		return raw.Bytes()
	}
	var content atomic.Pointer[any] // what is at the address, or the status it answers
	var sent atomic.Int32
	leaked := make(chan string, 100)
	storage := serveTLS(t, "localhost", func(w http.ResponseWriter, r *http.Request) {
		leaked <- r.Header.Get("Authorization")
		now := *content.Load()
		if status, ok := now.(int); ok {
			w.WriteHeader(status)
			return
		}
		raw := now.([]byte)
		tag := fmt.Sprintf(`"%x"`, sha256.Sum256(raw))
		w.Header().Set("ETag", tag)
		if r.Header.Get("If-None-Match") == tag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		sent.Add(1)
		w.Write(raw)
	})
	at := serveTLS(t, "localhost", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer download-key" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		http.Redirect(w, r, storage+"/file", http.StatusFound)
	}) + "/latest"

	set := func(v any) { content.Store(&v) }
	set(zipped("one", ""))
	form := func(key string) map[string]any {
		return map[string]any{"title": "Wind", "command": "wind", "access": "company", "key": "wind-key-1234", "env": "WIND_TOKEN", "hosts": []string{"https://api.example.test/v1"},
			"source": map[string]string{"address": at, "key": key}}
	}
	if status, out := ana.upload(t, "POST", "/company/admin/tools/read", form("wrong"), nil); status != 502 || !strings.Contains(out, "403") {
		t.Error("a wrong key:", status, out)
	}
	if status, out := ana.upload(t, "POST", "/company/admin/tools/read", form("download-key"), nil); status != 200 || !strings.Contains(out, `"command":"wind"`) {
		t.Fatal(status, out)
	}
	changed := form("download-key")
	changed["source"].(map[string]string)["seen"] = "another"
	if status, out := ana.upload(t, "POST", "/company/admin/tools", changed, nil); status != 409 {
		t.Error("not the file that was shown:", status, out)
	}
	<-leaked
	if status, out := ana.upload(t, "POST", "/company/admin/tools", form("download-key"), nil); status/100 != 2 {
		t.Fatal(status, out)
	}
	if got := <-leaked; got != "" {
		t.Error("the key went on to another host:", got)
	}
	view := func() (c connectorView) {
		t.Helper()
		_, raw := ana.do(t, "GET", "/company/admin/connectors", nil)
		if strings.Contains(string(raw), "download-key") {
			t.Error("the web gets the key")
		}
		var all []connectorView
		json.Unmarshal(raw, &all)
		return all[slices.IndexFunc(all, func(c connectorView) bool { return c.Command == "wind" })]
	}
	has := func(p *tester) string {
		t.Helper()
		if err := a.envs.WriteCatalog(ctx, p.id); err != nil {
			t.Fatal(err)
		}
		raw, _ := os.ReadFile(a.envs.catalog(p.id) + "/programs/wind")
		return strings.TrimSpace(strings.TrimPrefix(string(raw), "#!/bin/sh\necho "))
	}
	c := view()
	if c.Source != at || has(bruno) != "one" {
		t.Error(c, has(bruno))
	}
	update := func(want int) {
		t.Helper()
		if status, out := ana.do(t, "POST", fmt.Sprintf("/company/admin/tools/%d/update", c.ID), nil); status != want {
			t.Error(status, string(out))
		}
	}

	// The same file is not sent again, and a new one is there for everyone.
	before := sent.Load()
	update(204)
	if sent.Load() != before {
		t.Error("sent again")
	}
	set(zipped("two", ""))
	update(204)
	if has(bruno) != "two" || has(ana) != "two" {
		t.Error("not updated:", has(bruno))
	}

	// Whatever is wrong, the one there is stays, and it says why. Then it goes on.
	for want, wrong := range map[string]any{"500": 500, "no zip": []byte("<html>"), "other addresses": zipped("three", ", https://evil.example.test")} {
		set(wrong)
		if update(map[bool]int{true: 409, false: 502}[want == "other addresses"]); !strings.Contains(view().Trouble, want) || has(bruno) != "two" {
			t.Errorf("%s: %+v %s", want, view(), has(bruno))
		}
	}
	set(zipped("four", ""))
	if _, err := a.pool.Exec(ctx, "update tools set checked_at = now() - interval '2 hours' where connector_id = $1", c.ID); err != nil {
		t.Fatal(err)
	}
	if due := must(a.q.ToolsToCheck(ctx)); !slices.Equal(due, []int64{c.ID}) {
		t.Error("to look at:", due)
	}
	update(204)
	if due := must(a.q.ToolsToCheck(ctx)); view().Trouble != "" || has(bruno) != "four" || len(due) != 0 {
		t.Error(view(), has(bruno), due)
	}

	// What went wrong is forgotten once a look goes well, also without a new file.
	if err := a.q.SetToolTrouble(ctx, db.SetToolTroubleParams{ConnectorID: c.ID, Trouble: "Disk full."}); err != nil {
		t.Fatal(err)
	}
	if update(204); view().Trouble != "" {
		t.Error(view())
	}

	// Inside the company's network, an address cannot lead to another one.
	away := &http.Request{URL: must(url.Parse("https://other.example.test/x")), Header: http.Header{}}
	if from := []*http.Request{{URL: must(url.Parse(at))}}; downloads(ctx, "localhost").CheckRedirect(away, from) == nil {
		t.Error("it goes on to another place")
	}

	// An older one put by hand stays until there is something newer at the address.
	if status, out := ana.upload(t, "PUT", fmt.Sprintf("/company/admin/tools/%d", c.ID), nil, map[string]string{"wind.zip": string(zipped("two", ""))}); status/100 != 2 {
		t.Error(status, out)
	}
	if update(204); has(bruno) != "two" {
		t.Error("the bad one came back:", has(bruno))
	}

	// Its address: only an administrator changes it, a wrong one changes nothing, and without a new key the old one stays.
	source := func(p *tester, address string) int {
		status, _ := p.do(t, "PUT", fmt.Sprintf("/company/admin/tools/%d/source", c.ID), map[string]string{"address": address})
		return status
	}
	if got := []int{source(bruno, ""), source(ana, "http://localhost/x"), source(ana, strings.Replace(at, "/latest", "/other", 1)), source(ana, at)}; !slices.Equal(got, []int{403, 400, 502, 204}) {
		t.Error(got)
	}
	if view().Source != at || has(bruno) != "four" {
		t.Error(view(), has(bruno))
	}
	if source(ana, "") != 204 || view().Source != "" {
		t.Error("still updates")
	}
	ana.do(t, "DELETE", fmt.Sprintf("/company/admin/connectors/%d", c.ID), nil)
}

func checkHook(t *testing.T, a *App, p *tester) {
	asked := make(chan string, 10)
	standInAssistant(a, asked)
	status, raw := p.do(t, "POST", "/company/hooks", map[string]string{"title": "New ticket", "text": "Say what it is about."})
	var hook struct{ Address, Secret string }
	if json.Unmarshal(raw, &hook); status != 200 {
		t.Fatal(status, string(raw))
	}
	send := func(body, secret string) int {
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(body))
		req, _ := http.NewRequest("POST", hook.Address, strings.NewReader(body))
		req.Header.Set("X-Hub-Signature-256", fmt.Sprintf("sha256=%x", mac.Sum(nil)))
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return res.StatusCode
	}
	if got := send(`{"n":1}`, "wrong"); got != 401 {
		t.Error("wrong signature:", got)
	}
	if a, b := send(`{"n":1}`, hook.Secret), send(`{"n":1}`, hook.Secret); a != 202 || b != 202 {
		t.Error(a, b)
	}
	if got := send(strings.Repeat("x", 300<<10), hook.Secret); got != 413 {
		t.Error("too large:", got)
	}
	if text := <-asked; !strings.HasPrefix(text, "Say what it is about.") || !strings.Contains(text, `{"n":1}`) {
		t.Error(text)
	}
	select {
	case text := <-asked:
		t.Error("done twice:", text)
	case <-time.After(300 * time.Millisecond):
	}
	for i := range 70 {
		send(fmt.Sprintf(`{"i":%d}`, i), hook.Secret)
	}
	if got := send(`{"last":1}`, hook.Secret); got != 429 {
		t.Error("no limit:", got)
	}

	// In a team space it works as long as whoever made it can work there, and so do keys.
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	var made db.Hook
	if err := a.pool.QueryRow(ctx, "select id, author_id from hooks where address = $1", hash(hook.Address[strings.LastIndex(hook.Address, "/")+1:])).Scan(&made.ID, &made.AuthorID); err != nil {
		t.Fatal(err)
	}
	var space int64
	if err := a.pool.QueryRow(ctx, "insert into users (email, name, space) values ('hooks space', 'Hooks', true) returning id").Scan(&space); err != nil {
		t.Fatal(err)
	}
	asked = make(chan string, 100)
	standInAssistant(a, asked)
	exec("delete from hook_calls where hook_id = $1", made.ID)
	exec("update hooks set account_id = $2 where id = $1", made.ID, space)
	exec("insert into api_keys (account_id, author_id, name, token_hash) values ($1, $2, 'k', $3)", space, made.AuthorID, hash("space key"))
	works := func(n int) (bool, bool) {
		_, err := a.q.KeyUsed(ctx, hash("space key"))
		return send(fmt.Sprintf(`{"space":%d}`, n), hook.Secret) == 202, err == nil
	}
	for i, one := range []struct {
		change string
		may    bool
	}{
		{"insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')", true},
		{"update space_members set role = 'viewer' where space_id = $1 and user_id = $2", false},
		{"update space_members set role = 'owner' where space_id = $1 and user_id = $2", true},
		{"delete from space_members where space_id = $1 and user_id = $2", false},
	} {
		exec(one.change, space, made.AuthorID)
		if called, read := works(i); called != one.may || read != one.may {
			t.Error(one.change, called, read)
		}
	}

	// What a restart cut short is done afterwards, but not for whoever left.
	left := func() (n int, state string) {
		t.Helper()
		if err := a.pool.QueryRow(ctx, "select count(*) filter (where state = 'working' or body is not null), max(state) filter (where delivery = 'cut') from hook_calls where hook_id = $1", made.ID).Scan(&n, &state); err != nil {
			t.Fatal(err)
		}
		return n, state
	}
	settled := func() string {
		t.Helper()
		for range 100 {
			if n, state := left(); n == 0 {
				return state
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatal("still working")
		return ""
	}
	exec("insert into hook_calls (hook_id, delivery, thread_id, body) values ($1, 'cut', 't', 'x')", made.ID)
	if err := a.resumeHooks(ctx); err != nil {
		t.Fatal(err)
	}
	if got := settled(); got != "failed" {
		t.Error("done for whoever left:", got)
	}
	exec("delete from hook_calls where delivery = 'cut'")
	exec("insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')", space, made.AuthorID)
	began, end := make(chan bool), make(chan bool)
	defer close(end)
	a.asks = func(context.Context, db.User, bool, t3.Question) (string, error) {
		began <- true
		<-end
		return "", nil
	}
	if got := send("before the restart", hook.Secret); got != 202 {
		t.Fatal(got)
	}
	<-began // and the server ends here
	exec("update hook_calls set delivery = 'cut' where hook_id = $1 and state = 'working'", made.ID)
	asked = make(chan string, 1)
	standInAssistant(a, asked)
	if err := a.resumeHooks(ctx); err != nil {
		t.Fatal(err)
	}
	if got := settled(); got != "done" {
		t.Error("lost in the restart:", got)
	}
	if text := <-asked; !strings.Contains(text, "before the restart") {
		t.Error(text)
	}
	exec("delete from users where id = $1", space)
}

func pemFile(t *testing.T, cert *x509.Certificate) string {
	path := filepath.Join(t.TempDir(), "ca.pem")
	os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert.Raw}), 0o600)
	return path
}

// Changes that bring several things at once do each of them, in the same order, and write them down.
func TestChangesAtOnce(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	ctx := t.Context()
	a := newApp(ctx, t.TempDir())
	defer a.pool.Close()
	a.programs = &Programs{App: a, all: map[int64]*environment{}}
	// Emptying groups with truncate would empty the servers too, which the other tests need.
	clean := "truncate users, settings, audit, catalog_items, spend_limits restart identity cascade; delete from groups; alter sequence groups_id_seq restart"
	defer a.pool.Exec(context.Background(), clean)
	for _, query := range []string{clean, "insert into groups (name) values ('Sales'), ('Legal')",
		"insert into users (email, name, role) values ('olga@x.test', 'olga', 'owner'), ('ana@x.test', 'ana', 'admin'), ('bruno@x.test', 'bruno', 'member')"} {
		if _, err := a.pool.Exec(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	for id := range int64(3) {
		if err := a.q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash(fmt.Sprint(id + 1)), UserID: id + 1, ExpiresAt: time.Now().Add(time.Hour)}); err != nil {
			t.Fatal(err)
		}
	}
	routes := a.routes()
	value := func(query string) (out string) {
		t.Helper()
		if err := a.pool.QueryRow(ctx, query).Scan(&out); err != nil {
			t.Fatal(query, err)
		}
		return out
	}
	const olga, ana, bruno = 1, 2, 3
	const people, settings, catalog = "/company/admin/people", "/company/admin/settings", "/company/catalog"
	bot := `{"kind": "bot", "slug": "tides", "title": "Tides", "description": "d", "body": "b", "publish": true, `
	for _, c := range []struct {
		who                int
		method, path, in   string
		want               int
		audit, then, after string // what is written down, and what a query says then
	}{
		{bruno, "PUT", settings, `{"prompts": []}`, 403, "", "", ""},
		{ana, "PATCH", people + "/3", `{"role": "admin"}`, 403, "", "select role from users where id = 3", "member"},
		{olga, "PATCH", people + "/1", `{"role": "member"}`, 409, "", "select role from users where id = 1", "owner"},
		{olga, "PATCH", people + "/1", `{"disabled": true}`, 409, "", "select count(*)::text from sessions where user_id = 1", "1"},
		{olga, "PATCH", people + "/3", `{"size": "huge"}`, 400, "", "", ""},
		{olga, "PATCH", people + "/3", `{"role": "content", "size": "power", "join": 99}`, 400, "", "select role from users where id = 3", "member"},
		{olga, "PATCH", people + "/3", `{"lead": {"id": 1, "on": true}}`, 409, "", "", ""},
		{olga, "PATCH", people + "/3", `{"role": "content", "image": "x", "size": "power", "join": 1, "lead": {"id": 1, "on": true}, "disabled": true}`, 204,
			"role content, version x, size power, groups, shut out",
			"select concat_ws(' ', u.role, e.image, e.size, m.editor, u.disabled_at is not null, (select count(*) from sessions where user_id = 3)) from users u join environments e on e.user_id = u.id join group_members m on m.user_id = u.id where u.id = 3",
			"content x power t t 0"},
		{olga, "PATCH", people + "/3", `{"disabled": false, "image": "", "size": "", "leave": 1, "join": 2, "role": "member"}`, 204,
			"role member, version , size automatic, groups, let in",
			"select concat_ws(' ', u.role, coalesce(e.image, 'none'), coalesce(e.size, 'none'), m.group_id, u.disabled_at is null) from users u join environments e on e.user_id = u.id join group_members m on m.user_id = u.id where u.id = 3",
			"member none none 2 t"},
		{ana, "PATCH", people, `{"ids": [2, 3], "join": 1, "leave": 2, "size": "normal", "limit": {"usd": 5}}`, 204,
			"change person ana@x.test: into Sales, out of Legal, monthly limit 5.00, size normal, change person bruno@x.test: into Sales, out of Legal, monthly limit 5.00, size normal",
			"select string_agg(concat_ws(' ', m.user_id, m.group_id, l.usd), ', ' order by m.user_id) from group_members m join spend_limits l on l.ref_id = m.user_id", "2 1 5.00, 3 1 5.00"},
		{ana, "PATCH", people, `{"ids": [3], "limit": {"usd": null}}`, 204, "change person bruno@x.test: monthly limit none", "select count(*)::text from spend_limits", "1"},
		{ana, "PATCH", people, `{"ids": [3], "limit": {"usd": -1}}`, 400, "", "", ""},
		{ana, "PATCH", "/company/admin/groups/1", `{"models": ["m/two"]}`, 400, "", "", ""},
		{ana, "PATCH", "/company/admin/groups/1", `{"models": ["m/one"]}`, 204, "group models Sales: m/one", "", ""},

		{ana, "PUT", settings, `{"announcement": " Hi ", "prompts": [{"title": " a ", "text": "b"}], "company": {"name": " Sea "}, "labs": {"deleteOldToolCalls": {"on": false}}, "start": {"harness": "opencode", "model": "x"}, "modelNames": {"m/one": " One ", "gone": "x"}, "ownComputers": true, "openMarket": true}`, 204,
			"change prompts, change announcement, change company, change own-computers, change labs, change open-market, change start, change model-names",
			"select string_agg(value::text, ' ' order by key) from settings where key in ('prompts', 'company', 'labs', 'start', 'model-names')",
			`{"logo": "", "name": "Sea"} {"deleteOldToolCalls": {"on": false, "locked": false}, "threadGroupsEnabled": {"on": true, "locked": false}, "backgroundCompactionEnabled": {"on": true, "locked": false}} {"m/one": "One"} [{"text": "b", "title": "a"}] {"model": "", "harness": ""}`},
		{ana, "PUT", settings, `{"prompts": [], "labs": {"other": {}}, "start": {"harness": "codex", "model": "x"}}`, 400, "change prompts", "select value::text from settings where key = 'prompts'", "[]"},
		{ana, "PUT", settings, `{"modelNames": {"m/one": ""}}`, 204, "change model-names", "select value::text from settings where key = 'model-names'", "{}"},

		{ana, "POST", catalog, bot + `"everyone": true}`, 204, "publish Tides", "select concat_ws(' ', everyone, verified) from catalog_items", "t t"},
		{ana, "POST", catalog, bot + `"base": 0}`, 409, "", "", ""},
		{ana, "POST", catalog, bot + `"files": {"a": "", "a/b": ""}}`, 400, "", "", ""},
		{ana, "POST", catalog, bot + `"groupId": 1}`, 409, "", "", ""},
		{ana, "PUT", catalog + "/1/people", `{"private": true, "people": []}`, 409, "", "", ""},
		{ana, "PUT", catalog + "/1/people", `{"private": true, "people": [{"email": "ana@x.test", "role": "own"}]}`, 204, "share bot tides",
			"select concat_ws(' ', private, everyone, verified) from catalog_items", "t f f"},
		{ana, "DELETE", catalog + "/1", "", 204, "withdraw tides", "select count(*)::text from catalog_items", "0"},
	} {
		if _, err := a.pool.Exec(ctx, "delete from audit"); err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest(c.method, "http://"+appAt+c.path, strings.NewReader(c.in))
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: fmt.Sprint(c.who)})
		w := httptest.NewRecorder()
		routes.ServeHTTP(w, r)
		said := "select coalesce(string_agg(case when action like any (array['role%', 'version%', 'size%', 'groups', 'shut out', 'let in', 'change %']) and action <> 'change person' then action else action || ' ' || target end, ', ' order by id), '') from audit"
		if audit := value(said); w.Code != c.want || audit != c.audit {
			t.Errorf("%s %s %s: %d %s, and wrote down %q", c.method, c.path, c.in, w.Code, w.Body, audit)
		}
		if c.then != "" {
			if got := value(c.then); got != c.after {
				t.Errorf("after %s %s %s: %s", c.method, c.path, c.in, got)
			}
		}
	}
}

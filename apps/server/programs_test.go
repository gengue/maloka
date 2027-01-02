package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/t3"
)

func TestManifest(t *testing.T) {
	m, err := readManifest([]byte(`{"start": "node a.js", "hosts": ["API.example.com"], "integrations": ["crm"], "ai": true}`))
	if err != nil || m.Hosts[0] != "api.example.com" {
		t.Fatal(m, err)
	}
	for _, bad := range []string{``, `{}`, `{"start": " "}`, `{"start": "x", "root": true}`, `{"start": "x", "hosts": ["localhost"]}`, `{"start": "x", "hosts": ["10.0.0.1"]}`,
		`{"start": "x", "hosts": ["*.example.com"]}`, `{"start": "x", "hosts": ["example.com:22"]}`, `{"start": "x", "hosts": ["https://example.com"]}`} {
		if _, err := readManifest([]byte(bad)); err == nil {
			t.Error("accepted", bad)
		}
	}
	has := m.both(manifest{Hosts: []string{"api.example.com", "never-asked.example.com"}, AlwaysOn: true})
	if len(has.Hosts) != 1 || len(has.Integrations) != 0 || has.AI || has.AlwaysOn || !m.missing(has) || m.missing(m.both(m)) {
		t.Error(has)
	}
}

func programRow(access string, allowed manifest) db.ProgramRow {
	return db.ProgramRow{Access: access, Program: db.Program{Manifest: encode(manifest{Hosts: []string{"api.example.com"}, Integrations: []string{"crm", "mail"}}), Allowed: encode(allowed)}}
}

// An app must never lend what only its owner has to whoever opens it.
func TestMayUse(t *testing.T) {
	all := manifest{Integrations: []string{"crm", "mail", "other"}}
	group, owner := int64(1), int64(2)
	company, own := db.ConnectorsForRow{Slug: "crm", Kind: "api", Access: "company"}, db.ConnectorsForRow{Slug: "mail", Kind: "mcp", Access: "account"}
	for name, c := range map[string]struct {
		row  db.ProgramRow
		to   db.ConnectorsForRow
		want bool
	}{
		"the company's, shared":     {programRow("company", all), company, true},
		"one's own sign-in, shared": {programRow("people", all), own, false},
		"one's own sign-in, alone":  {programRow("private", all), own, true},
		"a team's, shared":          {programRow("company", all), db.ConnectorsForRow{Slug: "crm", Kind: "api", Access: "company", GroupID: &group}, false},
		"added by the owner":        {programRow("company", all), db.ConnectorsForRow{Slug: "crm", Kind: "api", Access: "open", OwnerID: &owner}, false},
		"not allowed":               {programRow("private", manifest{}), company, false},
		"allowed, never asked":      {programRow("private", all), db.ConnectorsForRow{Slug: "other", Kind: "api", Access: "open"}, false},
		"a program's key":           {programRow("private", all), db.ConnectorsForRow{Slug: "crm", Kind: "cli", Access: "company"}, false},
	} {
		if mayUse(c.row, c.to) != c.want {
			t.Error(name)
		}
	}
}

func TestReaches(t *testing.T) {
	row := programRow("private", manifest{Hosts: []string{"api.example.com"}})
	for to, want := range map[string]bool{"api.example.com:443": true, "API.example.com:443": true, "api.example.com:22": false, "api.example.com": false, "evil.example.com:443": false, "api.example.com.evil.test:443": false} {
		if reaches(row, &http.Request{Method: "CONNECT", URL: &url.URL{Host: to}}) != want {
			t.Error(to)
		}
	}
}

// The pass of an app is of no use once the app is someone else's, or gone and its number is another one's.
func TestProgramPass(t *testing.T) {
	a := &App{Config: Config{Secret: strings.Repeat("s", 32)}}
	seen := map[string]bool{}
	for _, share := range []string{"a", "b"} {
		for _, owner := range []int64{1, 11} {
			row := db.ProgramRow{Program: db.Program{ID: 1, ShareID: share}, AccountID: owner}
			if pass := a.programPass(row); seen[pass] || !strings.HasPrefix(pass, "app1.") || pass != a.programPass(row) {
				t.Error(pass)
			} else {
				seen[pass] = true
			}
		}
	}
}

func TestFromItself(t *testing.T) {
	const own = "https://app-a.apps.example.com"
	ask := func(method string, headers ...string) bool {
		r := httptest.NewRequest(method, own+"/x", nil)
		for i := 0; i < len(headers); i += 2 {
			r.Header.Set(headers[i], headers[i+1])
		}
		return fromItself(r, own)
	}
	if !ask("POST", "Origin", own, "Sec-Fetch-Site", "same-origin") || !ask("GET", "Sec-Fetch-Site", "same-site", "Sec-Fetch-Mode", "navigate", "Sec-Fetch-Dest", "iframe") {
		t.Error("the app itself, or our frame, is refused")
	}
	for name, ok := range map[string]bool{
		"a neighbour's post":       ask("POST", "Origin", "https://app-b.apps.example.com", "Sec-Fetch-Site", "same-site"),
		"the same, older browser":  ask("POST", "Origin", "https://app-b.apps.example.com"),
		"a frame without address":  ask("POST", "Origin", "null"),
		"a neighbour's fetch":      ask("GET", "Sec-Fetch-Site", "same-site", "Sec-Fetch-Mode", "no-cors", "Sec-Fetch-Dest", "image"),
		"a form from another site": ask("POST", "Sec-Fetch-Site", "cross-site", "Sec-Fetch-Mode", "navigate", "Sec-Fetch-Dest", "iframe"),
	} {
		if ok {
			t.Error("accepted:", name)
		}
	}
}

func TestTame(t *testing.T) {
	a := &App{Config: Config{AppURL: "https://work.example.com"}}
	h := http.Header{"X-Frame-Options": {"SAMEORIGIN"}, "Content-Security-Policy": {"default-src *"}, "Clear-Site-Data": {"*"},
		"Set-Cookie": {"a=1; Domain=example.com; SameSite=Lax", "__Host-ws_app=stolen", "ws_session=stolen"}}
	a.tame(h, "https://app-a.apps.example.com")
	set := h.Values("Set-Cookie")
	if len(set) != 1 || strings.Contains(set[0], "Domain") || !strings.Contains(set[0], "Partitioned") {
		t.Error(set)
	}
	policy := h.Values("Content-Security-Policy")
	if len(policy) != 1 || strings.Contains(policy[0], "*") || !strings.Contains(policy[0], "frame-ancestors https://work.example.com") || h.Get("X-Frame-Options") != "" || h.Get("Clear-Site-Data") != "" {
		t.Error(h)
	}
}

func TestIntroduce(t *testing.T) {
	h := http.Header{"X-User-Email": {"boss@example.test"}, "X_user_email": {"boss@example.test"}, "X-User-Role": {"admin"}, "X-Platform-Event": {"feedback"}, "x_platform_event": {"feedback"}, "X-Other": {"1"}}
	introduce(h, "ana@example.test", "Aná Ñu")
	if len(h) != 3 || h.Get("X-User-Email") != "ana@example.test" || h.Get("X-User-Name") != "An%C3%A1%20%C3%91u" {
		t.Error(h)
	}
}

func TestEachFile(t *testing.T) {
	pack := func(headers ...tar.Header) []byte {
		var out bytes.Buffer
		z := gzip.NewWriter(&out)
		w := tar.NewWriter(z)
		for _, h := range headers {
			w.WriteHeader(&h)
			w.Write(make([]byte, h.Size))
		}
		w.Close()
		z.Close()
		return out.Bytes()
	}
	var names []string
	modes := map[string]fs.FileMode{}
	read := func(raw []byte) error {
		names = nil
		return eachFile(raw, func(name string, mode fs.FileMode, content io.Reader) error {
			names, modes[name] = append(names, name), mode
			_, err := io.Copy(io.Discard, content)
			return err
		})
	}
	if err := read(pack(tar.Header{Name: "./a.js", Mode: 0o4777, Size: 1}, tar.Header{Name: "run", Mode: 0o600}, tar.Header{Name: ".env"}, tar.Header{Name: "a/.git/x"},
		tar.Header{Name: "../up"}, tar.Header{Name: "l", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"})); err != nil || strings.Join(names, " ") != "a.js run" || modes["a.js"] != 0o755 || modes["run"] != 0o644 {
		t.Error(names, modes, err)
	}
	if read(pack(tar.Header{Name: "/etc/passwd"})) == nil || read(pack(tar.Header{Name: "big", Size: programSize + 1})) == nil || read([]byte{0x1f, 0x8b}) == nil {
		t.Error("accepted a bad archive")
	}
}

func TestManifestWords(t *testing.T) {
	var m manifest
	json.Unmarshal([]byte(`{"hosts":["a.example.com"],"ai":true}`), &m)
	if m.words() != "a.example.com, AI" || (manifest{}).words() != "nothing" {
		t.Error(m.words())
	}
}

// engine is a Docker that remembers containers and volumes. What a container starts is written in the volume and fails.
type engine struct {
	mu         sync.Mutex
	containers map[string]bool
	volumes    map[string]string
	busy       map[string]bool // volumes that something else is using
	refuses    bool            // to put files in a container
	loses      bool            // each container it makes
}

func (e *engine) RoundTrip(r *http.Request) (*http.Response, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	answer := func(status int, body string) (*http.Response, error) {
		return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
	}
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/v1.47/"), "/")
	kind, name, last := parts[0], parts[1], parts[len(parts)-1]
	volume := strings.Replace(name, "-app-", "-data-", 1)
	if kind == "volumes" && name == "create" {
		var in struct{ Name string }
		json.NewDecoder(r.Body).Decode(&in)
		e.volumes[in.Name] = ""
		return answer(201, "{}")
	}
	if name == "create" {
		name = r.URL.Query().Get("name")
		e.containers[name] = !e.loses
		if volume = strings.Replace(name, "-app-", "-data-", 1); e.volumes[volume] == "" {
			e.volumes[volume] = "" // Docker makes it with the container
		}
		return answer(201, "{}")
	}
	_, there := e.volumes[name]
	switch {
	case kind == "networks":
		return answer(200, "{}")
	case name == "json":
		return answer(200, "[]")
	case kind == "volumes" && !there, kind == "containers" && !e.containers[name]:
		return answer(404, "{}")
	case kind == "volumes" && r.Method == "DELETE":
		if e.busy[name] {
			return answer(409, "{}")
		}
		delete(e.volumes, name)
	case kind == "containers" && r.Method == "DELETE":
		delete(e.containers, name)
	case last == "start":
		e.volumes[volume] = "changed"
		return answer(500, "{}")
	case last == "archive" && r.Method == "GET":
		if e.volumes[volume] == "" {
			return answer(404, "{}")
		}
		return answer(200, e.volumes[volume])
	case last == "archive" && e.refuses:
		return answer(500, "{}")
	case last == "archive":
		z, err := gzip.NewReader(r.Body)
		if err != nil {
			return nil, err
		}
		raw, _ := io.ReadAll(z)
		e.volumes[volume] = string(raw)
	}
	return answer(200, "{}")
}

func withEngine(t *testing.T) (*App, *engine, func(name string) db.User) {
	if os.Getenv("INTEG_DB") == "" {
		t.Skip("needs INTEG_DB")
	}
	ctx := context.Background()
	a := newApp(ctx, t.TempDir())
	if _, err := a.pool.Exec(ctx, "truncate users, connectors restart identity cascade"); err != nil {
		t.Fatal(err)
	}
	e := &engine{containers: map[string]bool{}, volumes: map[string]string{}, busy: map[string]bool{}}
	a.AppsURL, a.AppsOn = "http://*.apps.test", 4
	a.programs = &Programs{App: a, all: map[int64]*environment{}}
	a.envs.own.docker = &docker.Client{HTTP: &http.Client{Transport: e}}
	return a, e, func(name string) db.User {
		user, err := a.q.SignIn(ctx, db.SignInParams{Email: name + "@example.test", Name: name, Role: "member"})
		if err != nil {
			t.Fatal(err)
		}
		if err := a.q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash(name), UserID: user.ID, ExpiresAt: time.Now().Add(time.Hour)}); err != nil {
			t.Fatal(err)
		}
		return user
	}
}

func packedApp(start string) []byte {
	var out bytes.Buffer
	z := gzip.NewWriter(&out)
	w := tar.NewWriter(z)
	raw := encode(manifest{Start: start, AlwaysOn: true})
	w.WriteHeader(&tar.Header{Name: "app.json", Mode: 0o644, Size: int64(len(raw))})
	w.Write(raw)
	w.Close()
	z.Close()
	return out.Bytes()
}

func TestAnAppKeepsItsData(t *testing.T) {
	a, e, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	publish := func(name string) error {
		return a.publishProgram(httptest.NewRecorder(), httptest.NewRequest("PUT", "/pages/"+name, nil), ana, db.PublishAppParams{ID: "share-" + name, AccountID: ana.ID, Source: name, Title: name}, db.ShareProgramParams{Access: "private", People: []string{}}, packedApp("node a.js"))
	}
	// One that never started is not there afterwards, however many are tried.
	for i := range programsEach + 1 {
		if err := publish("never" + strconv.Itoa(i)); err == nil || !strings.Contains(err.Error(), "did not start") {
			t.Fatal(i, err)
		}
	}
	if own, err := a.q.ProgramsOf(ctx, ana.ID); err != nil || len(own) != 0 || len(e.volumes) != 0 {
		t.Fatal("left behind:", own, err, e.volumes)
	}

	// One that works, put there by hand because nothing starts here.
	exec := func(what string, with ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, what, with...); err != nil {
			t.Fatal(err)
		}
	}
	exec("insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ('s', $1, $1, 'app', 'votes', 'Votes', '', 'private', '{}', 1, 1)", ana.ID)
	exec("insert into programs (id, share_id, manifest) values (1, 's', $1)", encode(manifest{Start: "node a.js", AlwaysOn: true}))
	exec("insert into share_files (share_id, version, path, content) values ('s', 1, 'app.tar.gz', $1)", packedApp("node a.js"))
	const container, volume = "integ-test-app-1", "integ-test-data-1"
	for _, there := range []bool{true, false} { // without its container, as after a backup was restored
		e.containers, e.volumes = map[string]bool{container: there}, map[string]string{volume: "votes"}
		if err := publish("votes"); err == nil {
			t.Fatal("it started")
		}
		if e.volumes[volume] != "votes" {
			t.Errorf("after an update that failed, with its container %t: %q", there, e.volumes)
		}
		e.containers, e.volumes[volume] = map[string]bool{container: there}, "newer"
		if err := a.programs.restore(ctx, 1, ana.ID, "before-update"); err != nil || e.volumes[volume] != "votes" {
			t.Errorf("restored: %v %q", err, e.volumes)
		}
		if err := a.programs.restore(ctx, 1, ana.ID, "before-restore"); err != nil || e.volumes[volume] != "newer" {
			t.Errorf("what there was before going back, with its container %t: %v %q", there, err, e.volumes)
		}
	}
	// Going back stops halfway. Then the volume has a part of it, and whatever comes next finishes it first.
	data := func(name string) string {
		file, err := os.Open(a.programs.folder(1, "copies", name+".tar.gz"))
		if err != nil {
			return ""
		}
		defer file.Close()
		z, _ := gzip.NewReader(file)
		raw, _ := io.ReadAll(z)
		return string(raw)
	}
	stops := func(now, name string) {
		t.Helper()
		e.containers, e.volumes[volume], e.refuses = map[string]bool{container: true}, now, true
		if err := a.programs.restore(ctx, 1, ana.ID, name); err == nil {
			t.Fatal("it went back")
		}
		e.volumes[volume], e.refuses = "a part", false
	}
	stops("the last", "before-update") // "votes"
	delete(e.volumes, volume)          // it stopped before there was one again
	if in := func(file string) bool {
		return slices.ContainsFunc(notCopied, func(one string) bool { ok, _ := path.Match(one, "/shared/apps/1/"+file); return ok })
	}; !in(halfway) || !in(chosen) || !in("copies") || in("code") {
		t.Error("after a backup is restored, this would undo what was written since:", notCopied)
	}
	nightly, err := (&Backups{App: a}).appData(ctx)
	if err != nil || len(nightly) != 1 {
		t.Fatal("what goes to the nightly copy:", nightly, err)
	}
	if there, err := nightly[0].isThere(ctx, a.envs.own); err != nil || !there || e.volumes[volume] != "votes" || a.programs.isHalfway(1) {
		t.Errorf("a part of the data goes to the nightly copy: %v %q", err, e.volumes)
	}
	stops("the last", "before-update")
	if a.programs.Start(ctx, 1); a.programs.isHalfway(1) || data("before-restore") != "the last" {
		t.Error("starting it does not finish it:", data("before-restore"))
	}
	stops("the last", "before-update")
	if err := a.programs.restore(ctx, 1, ana.ID, "before-update"); err != errFinished || e.volumes[volume] != "votes" || data("before-restore") != "the last" {
		t.Errorf("asked again: %v %q %q", err, e.volumes, data("before-restore"))
	}
	stops("the last", "before-update")
	if err := publish("votes"); err == nil || e.volumes[volume] != "votes" || data("before-update") != "votes" {
		t.Errorf("a new version, after it stopped halfway: %v %q %q", err, e.volumes, data("before-update"))
	}
	// Also when the copy to go back to is the one from before the last restore, and with none of the others.
	stops("damaged", "before-restore")
	os.Rename(a.programs.folder(1, "copies"), a.programs.folder(1, "away"))
	a.programs.of(1).failed = time.Time{} // or it waits a moment to try again
	if a.programs.Start(ctx, 1); a.programs.isHalfway(1) {
		t.Error("as after a backup was restored, it does not finish")
	}
	os.Rename(a.programs.folder(1, "away"), a.programs.folder(1, "copies"))
	if data("before-restore") != "damaged" {
		t.Error("it cannot be undone:", data("before-restore"))
	}
	// A copy that never works does not keep the others from being used, and none is lost.
	if err := a.programs.restore(ctx, 1, ana.ID, "before-restore"); err != nil {
		t.Fatal(err)
	}
	was := data("before-restore")
	stops("newer", "before-restore")
	stops("a part", "before-update")
	stops("a part", "before-update")
	if data(unfinished) != was || data("before-restore") != "newer" || data("before-update") != "votes" {
		t.Errorf("after several that failed: %q %q %q", data(unfinished), data("before-restore"), data("before-update"))
	}
	if err := a.programs.restore(ctx, 1, ana.ID, unfinished); err != errFinished {
		t.Error(err)
	}
	if err := a.programs.restore(ctx, 1, ana.ID, unfinished); err != nil || e.volumes[volume] != was {
		t.Errorf("the one that did not work at first: %v %q", err, e.volumes)
	}
	e.volumes[volume] = "the last"
	// Nothing is deleted if its container goes away while the copy is made.
	e.containers, e.loses = map[string]bool{}, true
	if err := a.programs.restore(ctx, 1, ana.ID, "before-update"); err == nil || e.volumes[volume] != "the last" {
		t.Errorf("without a copy of what there was: %v %q", err, e.volumes)
	}
	e.loses = false
	// A volume that nothing could be copied from stays.
	e.containers, e.volumes = map[string]bool{}, map[string]string{volume: ""}
	publish("votes")
	if _, ok := e.volumes[volume]; !ok {
		t.Error("a volume without a copy was removed")
	}

	// Turned off and on again, it cannot take a place that is not free.
	exec("update programs set allowed = manifest, \"off\" = true")
	for id := 2; id <= 3; id++ {
		exec("insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ($1, $2, $2, 'app', $1, $1, '', 'private', '{}', 1, 1)", strconv.Itoa(id), ana.ID)
		exec("insert into programs (id, share_id, manifest, allowed) select $1, $2, manifest, allowed from programs where id = 1", id, strconv.Itoa(id))
	}
	turn := func(id int64) int {
		row, err := a.q.Program(ctx, db.ProgramParams{ID: &id})
		if err != nil {
			t.Error(err)
			return 0
		}
		w := httptest.NewRecorder()
		if known, ok := a.turnProgram(w, httptest.NewRequest("PATCH", "/", nil), ana, row, false).(problem); ok {
			return known.status
		}
		return w.Code
	}
	if got := turn(1); got != 409 {
		t.Error("one more that is always on:", got)
	}
	exec("update programs set \"off\" = true where id = 2")
	if got := turn(1); got != 204 {
		t.Error("with a free place:", got)
	}
	if got := turn(1); got != 204 {
		t.Error("it is on already:", got)
	}
	for range 5 { // both at once, and there is one place
		exec("update programs set \"off\" = id <> 3")
		var both sync.WaitGroup
		got := make([]int, 2)
		for i := range got {
			both.Go(func() { got[i] = turn(int64(i) + 1) })
		}
		both.Wait()
		if slices.Sort(got); !slices.Equal(got, []int{204, 409}) {
			t.Error("two at once for one place:", got)
		}
	}

	// Without anyone turning one on, only as many come to be always on as have a place: here one for the two of ana, who comes back.
	exec("update programs set \"off\" = false")
	exec("update users set disabled_at = now() where id = $1", ana.ID)
	bruno := person("bruno")
	exec("insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ('b', $1, $1, 'app', 'b', 'b', '', 'private', '{}', 1, 1)", bruno.ID)
	exec("insert into programs (id, share_id, manifest, allowed) select 4, 'b', manifest, allowed from programs where id = 1")
	r := httptest.NewRequest("PATCH", "/", strings.NewReader(`{"disabled": false}`))
	r.SetPathValue("id", itoa(ana.ID))
	if err := body(a.changePerson)(httptest.NewRecorder(), r, db.User{ID: bruno.ID, Role: "owner"}); err != nil {
		t.Fatal(err)
	}
	rows, err := a.q.Programs(ctx)
	if err != nil {
		t.Fatal(err)
	}
	always, told := 0, 0
	for _, r := range rows {
		if staysOn(r) {
			always++
		} else if strings.Contains(r.Program.Note, "always on") {
			told++
		}
		if r.Program.ID == 4 && !staysOn(r) {
			t.Error("the one that was on lost its place")
		}
	}
	if always != 2 || told != 2 {
		t.Error("after its owner came back:", always, told)
	}

	// Shut out while they are being let in again, and their place is taken meanwhile.
	turns, err := a.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer turns.Rollback(ctx)
	if err := a.q.WithTx(turns).LockAlwaysOn(ctx); err != nil {
		t.Fatal(err)
	}
	r = httptest.NewRequest("PATCH", "/", strings.NewReader(`{"disabled": false}`))
	r.SetPathValue("id", itoa(ana.ID))
	let := make(chan error)
	go func() { let <- body(a.changePerson)(httptest.NewRecorder(), r, db.User{ID: bruno.ID, Role: "owner"}) }()
	for waits := false; !waits; time.Sleep(10 * time.Millisecond) {
		if err := a.pool.QueryRow(ctx, "select exists (select 1 from pg_locks where locktype = 'advisory' and not granted)").Scan(&waits); err != nil {
			t.Fatal(err)
		}
	}
	exec("update users set disabled_at = now() where id = $1", ana.ID)
	exec("insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ('c', $1, $1, 'app', 'c', 'c', '', 'private', '{}', 1, 1)", bruno.ID)
	exec("insert into programs (id, share_id, manifest, allowed) select 5, 'c', manifest, allowed from programs where id = 4")
	if err := errors.Join(turns.Commit(ctx), <-let); err != nil {
		t.Fatal(err)
	}
	if rows, err = a.q.Programs(ctx); err != nil {
		t.Fatal(err)
	}
	always = 0
	for _, r := range rows {
		if staysOn(r) {
			always++
		}
	}
	if always != 2 {
		t.Error("let in after their place was taken:", always)
	}
}

func TestDeletingATeamSpace(t *testing.T) {
	a, e, person := withEngine(t)
	ctx, ana, bruno := context.Background(), person("ana"), person("bruno")
	space, err := a.q.CreateSpace(ctx, db.CreateSpaceParams{Email: "space:x", Name: "Harbor"})
	if err != nil {
		t.Fatal(err)
	}
	for _, user := range []db.User{ana, bruno} {
		if err := a.q.SetMember(ctx, db.SetMemberParams{SpaceID: space.ID, UserID: user.ID, Role: "owner"}); err != nil {
			t.Fatal(err)
		}
	}
	routes := a.routes()
	call := func(method, host, path, as string) int {
		r := httptest.NewRequest(method, "http://"+host+path, nil)
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: as})
		r.Header.Set("X-Space", itoa(space.ID))
		w := httptest.NewRecorder()
		routes.ServeHTTP(w, r)
		return w.Code
	}

	// An app that was paired with the space before is not let in, and disconnecting is about the person's own.
	for user, own := range map[int64]string{space.ID: "ofthespace", ana.ID: "ofana"} {
		if err := a.q.SetApps(ctx, db.SetAppsParams{UserID: user, Apps: own}); err != nil {
			t.Fatal(err)
		}
	}
	ready := a.envs.of(space.ID)
	ready.ready = true
	if got := call("GET", "ofthespace.apps.test", "/api/x", ""); got != 404 {
		t.Error("an app of a team space:", got)
	}
	ready.ready = false
	if got := call("DELETE", appAt, "/company/apps", "ana"); got != 204 {
		t.Error(got)
	}
	if own, _ := a.q.AppsOf(ctx, ana.ID); own != "" {
		t.Error("in a team space, a person's own apps are not what changes")
	}

	at, volume := "/company/spaces/"+itoa(space.ID), a.envs.volume(space.ID)
	e.volumes[volume], e.busy[volume] = "chats", true
	if got := call("DELETE", appAt, at, "ana"); got != 409 {
		t.Error("while a copy is being made:", got)
	}
	if got := call("GET", appAt, at, "ana"); got != 200 {
		t.Error("its owner cannot see it to try again:", got)
	}
	e.busy[volume] = false
	// Both owners at once: whoever is second finds nothing left, and does not bring it back.
	var both sync.WaitGroup
	got := make([]int, 2)
	for i, as := range []string{"ana", "bruno"} {
		both.Go(func() { got[i] = call("DELETE", appAt, at, as) })
	}
	both.Wait()
	if !slices.Contains(got, 204) || slices.ContainsFunc(got, func(s int) bool { return s != 204 && s != 404 }) {
		t.Error("two owners at once:", got)
	}
	if _, there := e.volumes[volume]; there || call("GET", appAt, at, "bruno") != 404 {
		t.Error("it is still there:", e.volumes)
	}
	listed := func() (out []string) {
		all, err := a.q.People(ctx)
		if err != nil {
			t.Fatal(err)
		}
		for _, one := range all {
			out = append(out, one.Name)
		}
		return out
	}
	if got := listed(); slices.Contains(got, "Harbor") {
		t.Error("a deleted team space is still listed:", got)
	}
	restore := httptest.NewRequest("PATCH", "/", strings.NewReader(`{"disabled": false}`))
	restore.SetPathValue("id", itoa(space.ID))
	if err := body(a.changePerson)(httptest.NewRecorder(), restore, db.User{ID: ana.ID, Role: "owner"}); err == nil {
		t.Error("a deleted team space came back")
	}
	// Another with the name of the one that was just deleted.
	other, err := a.q.CreateSpace(ctx, db.CreateSpaceParams{Email: "space:z", Name: "Harbor"})
	if err != nil {
		t.Fatal(err)
	}
	if a.q.DisableUser(ctx, other.ID); !slices.Contains(listed(), "Harbor") {
		t.Error("nobody sees what is left of a team space with the name of another")
	}
	// Earlier versions could stop halfway: without access, and with its files. An owner sees that and can finish it.
	stuck, err := a.q.CreateSpace(ctx, db.CreateSpaceParams{Email: "space:y", Name: "Pier"})
	if err != nil {
		t.Fatal(err)
	}
	if err := a.q.DisableUser(ctx, stuck.ID); err != nil {
		t.Fatal(err)
	}
	e.volumes[a.envs.volume(stuck.ID)] = "chats"
	if !slices.Contains(listed(), "Pier") {
		t.Error("nobody sees what is left of a team space")
	}
	if _, err := a.pool.Exec(ctx, "update users set role = 'owner' where id = $1", ana.ID); err != nil {
		t.Fatal(err)
	}
	if got := call("DELETE", appAt, "/company/admin/people/"+itoa(stuck.ID)+"/data", "ana"); got != 204 || slices.Contains(listed(), "Pier") {
		t.Error("what is left was not deleted:", got, listed())
	}
	// Someone who asked for it just before would make it again.
	if _, _, err := a.envs.Start(ctx, space.ID, false); err == nil || len(e.volumes)+len(e.containers) != 0 {
		t.Error("it came back:", err, e.volumes, e.containers)
	}
}

// What fails after the app was reached says nothing about whether it is on.
func TestAnAppStaysOnAfterAFailedRequest(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	for _, one := range []string{
		"insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ('s', $1, $1, 'app', 'votes', 'Votes', '', 'private', '{}', 1, 1)",
		"insert into programs (id, share_id) select 1, 's' where $1 > 0",
	} {
		if _, err := a.pool.Exec(ctx, one, ana.ID); err != nil {
			t.Fatal(err)
		}
	}
	old := t3.Transport.DialContext
	defer func() { t3.Transport.DialContext = old }()
	reached := func(answers bool) bool {
		there := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) }))
		defer there.Close()
		t3.Transport.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
			if !answers {
				return nil, &net.OpError{Op: "dial", Err: errors.New("nobody")}
			}
			return (&net.Dialer{}).DialContext(ctx, network, there.Listener.Addr().String())
		}
		a.programs.of(1).ready = true
		r := httptest.NewRequest("GET", a.programURL("s")+"/", nil)
		r.AddCookie(a.programCookie(a.sealText(hash("ana"), "app:s")))
		w := httptest.NewRecorder()
		a.toProgram(w, r, "s")
		if w.Code != 502 {
			t.Fatal(w.Code, w.Body)
		}
		return a.programs.of(1).ready
	}
	if !reached(true) {
		t.Error("a request that failed turns the app off for everyone")
	}
	if reached(false) {
		t.Error("an app that went down does not start again")
	}
}

func TestAnAppThatHangsDoesNotDelayTheOthers(t *testing.T) {
	a, e, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	for _, one := range []string{
		"insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) select id, $1, $1, 'app', id, id, '', 'private', '{}', 1, 1 from unnest(array['1', '2']) id",
		`insert into programs (id, share_id, manifest, allowed, "off") select id::bigint, id, m, m, id = '2' from shares, (select '{"start": "x", "alwaysOn": true}'::jsonb m) m where $1 > 0`,
	} {
		if _, err := a.pool.Exec(ctx, one, ana.ID); err != nil {
			t.Fatal(err)
		}
	}
	looks := make(chan bool, 2)
	a.envs.own.docker.HTTP.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/containers/json") { // the second is on
			return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`[{"Names": ["/integ-test-app-2"]}]`))}, nil
		}
		if strings.HasSuffix(r.URL.Path, "-app-2/stop") { // each look finds it on, and it should be off
			looks <- true
		}
		return e.RoundTrip(r)
	})
	a.programs.starting.Lock() // the first does not finish starting
	swept := make(chan error, 1)
	go func() { swept <- errors.Join(a.programs.sweep(ctx), a.programs.sweep(ctx)) }()
	select {
	case err := <-swept:
		if err != nil || len(looks) != 2 {
			t.Error("looks at the other:", len(looks), err)
		}
	case <-time.After(5 * time.Second):
		t.Error("the other waits for the one that hangs; looks at it:", len(looks))
	}
	if first := a.programs.of(1); first.lock.TryLock() {
		first.lock.Unlock()
		t.Error("the first is not starting")
	}
	a.programs.starting.Unlock()
	a.programs.of(1).lock.Lock() // until it gave up
	defer a.programs.of(1).lock.Unlock()
}

// An app that is broken is tried again later each time, and not on every look.
func TestAnAppThatCrashesWaits(t *testing.T) {
	a, e, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	for _, one := range []string{
		"insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ('s', $1, $1, 'app', 'votes', 'Votes', '', 'private', '{}', 1, 1)",
		`insert into programs (id, share_id, manifest, allowed) select 1, 's', m, m from (select '{"start": "x", "alwaysOn": true}'::jsonb m) m where $1 > 0`,
	} {
		if _, err := a.pool.Exec(ctx, one, ana.ID); err != nil {
			t.Fatal(err)
		}
	}
	if err := a.q.AddPageFile(ctx, db.AddPageFileParams{ShareID: "s", Version: 1, Path: "app.tar.gz", Content: packedApp("x")}); err != nil {
		t.Fatal(err)
	}
	starts := make(chan bool, 10)
	a.envs.own.docker.HTTP.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "-app-1/start") {
			starts <- true
		}
		return e.RoundTrip(r)
	})
	env := a.programs.of(1)
	started := func(within time.Duration) bool {
		t.Helper()
		if err := a.programs.sweep(ctx); err != nil {
			t.Fatal(err)
		}
		select {
		case <-starts:
			env.lock.Lock() // until it gave up
			defer env.lock.Unlock()
			return true
		case <-time.After(within):
			return false
		}
	}
	for i, wait := range []time.Duration{time.Minute, 2 * time.Minute, 4 * time.Minute, 5 * time.Minute, 5 * time.Minute} {
		if i%2 == 0 { // it had started, and its container is off. The other times it did not start.
			env.ready, env.started, env.failed = true, time.Now().Add(-time.Hour), time.Time{}
		}
		if i == 2 { // a visit notices before the sweep
			a.programs.lost(1)
		}
		if started(300 * time.Millisecond) {
			t.Fatal("started again at once, after crash", i+1)
		}
		env.failed = env.failed.Add(-wait) // as long ago as the rest
		if env.down = env.down.Add(time.Second - wait); started(300 * time.Millisecond) {
			t.Error("did not wait, after crash", i+1)
		}
		if env.down = env.down.Add(-time.Second); !started(5 * time.Second) {
			t.Fatal("not started after its wait, after crash", i+1)
		}
	}
	row, err := a.q.Program(ctx, db.ProgramParams{ID: &env.id})
	if err != nil {
		t.Fatal(err)
	}
	for ago, want := range map[time.Duration]int{9 * time.Minute: 4, 11 * time.Minute: 0} { // however long it was off before
		env.started, env.down, env.tries = time.Now().Add(-ago), time.Now().Add(-time.Hour), 4
		if a.programs.look(ctx, row, true); env.tries != want {
			t.Error("on for a while, it counts", env.tries, "crashes and not", want)
		}
	}
	// A new version does not wait for what the one before did.
	if err := a.programs.use(ctx, 1, ana.ID, 1, nil); err == nil || len(starts) != 1 {
		t.Fatal("a new version waits:", len(starts), err)
	}
	<-starts
	// Someone turned it off: that is not a crash.
	env.ready, env.started, env.failed, env.down, env.tries = true, time.Now().Add(-time.Hour), time.Time{}, time.Time{}, 0
	if a.programs.stop(ctx, 1); !started(5 * time.Second) {
		t.Error("it waits after it was turned off")
	}
}

// What Docker said before an app came on does not turn it off, and one that went down starts again.
func TestAnAppThatJustStartedIsLeftAlone(t *testing.T) {
	a, e, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	for _, one := range []string{
		"insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ('s', $1, $1, 'app', 'votes', 'Votes', '', 'private', '{}', 1, 1)",
		`insert into programs (id, share_id, manifest, allowed) select 1, 's', m, m from (select '{"start": "x", "alwaysOn": true}'::jsonb m) m where $1 > 0`,
	} {
		if _, err := a.pool.Exec(ctx, one, ana.ID); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := a.pool.Exec(ctx, "insert into share_files (share_id, version, path, content) values ('s', 1, 'app.tar.gz', $1)", packedApp("x")); err != nil {
		t.Fatal(err)
	}
	starts := make(chan bool, 10)
	var listed sync.Once
	first := a.programs.of(1)
	on := func() {
		first.lock.Lock()
		defer first.lock.Unlock()
		first.ready, first.started = true, time.Now()
	}
	a.envs.own.docker.HTTP.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if strings.HasSuffix(r.URL.Path, "/containers/json") { // the engine says that nothing is on
			listed.Do(on)
		}
		if strings.HasSuffix(r.URL.Path, "-app-1/start") {
			starts <- true
		}
		return e.RoundTrip(r)
	})
	if err := a.programs.sweep(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := a.programs.Start(ctx, 1); err != nil || len(starts) != 0 || first.tries != 0 {
		t.Fatal("one that had just started did so again, or counts as crashed:", len(starts), first.tries, err)
	}
	// Still not in the list the next time, so it went down. It starts again after its first wait.
	if err := a.programs.sweep(ctx); err != nil {
		t.Fatal(err)
	}
	first.down = first.down.Add(-time.Minute)
	if err := a.programs.sweep(ctx); err != nil {
		t.Fatal(err)
	}
	select {
	case <-starts:
	case <-time.After(5 * time.Second):
		t.Error("one that went down does not start again")
	}
	first.lock.Lock() // until it gave up
	defer first.lock.Unlock()
}

// An environment on another server is only reached through that server's tunnel, which t3.Transport knows.
func TestAnEnvironmentStaysOnWhenTheBrowserGivesUp(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	arrived := make(chan bool)
	there := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			w.Write([]byte(`{"credential":"once"}`))
			return
		}
		arrived <- true
		<-r.Context().Done()
	}))
	defer there.Close()
	old := t3.Transport.DialContext
	defer func() { t3.Transport.DialContext = old }()
	t3.Transport.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, there.Listener.Addr().String())
	}
	env := a.envs.of(ana.ID)
	env.ready = true
	soon, stop := context.WithTimeout(ctx, 5*time.Second)
	defer stop()
	w := httptest.NewRecorder()
	if err := a.connectApp(w, httptest.NewRequest("POST", "/company/apps", nil).WithContext(soon), ana); err != nil || !strings.Contains(w.Body.String(), "once") {
		t.Error("no code for an app:", err, w.Body)
	}
	own, err := a.q.AppsOf(ctx, ana.ID)
	if err != nil {
		t.Fatal(err)
	}
	for what, ask := range map[string]func(r *http.Request){
		"a browser": func(r *http.Request) { a.toEnvironment(httptest.NewRecorder(), r, ana, false) },
		"an app": func(r *http.Request) {
			r.Host = own + ".apps.test"
			a.fromApp(httptest.NewRecorder(), r)
		},
	} {
		asking, giveUp := context.WithCancel(ctx)
		go func() { <-arrived; giveUp() }()
		ask(httptest.NewRequest("GET", "/api/x", nil).WithContext(asking))
		if !env.ready {
			t.Error("lost because it gave up:", what)
			env.ready = true
		}
	}
}

package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/t3"
	"platform/internal/tunnel"
)

func TestTheLeastFullServerTakesTheNextOne(t *testing.T) {
	small, large, team := choice{1, false, 3, 10}, choice{2, false, 10, 100}, choice{3, true, 50, 60}
	for _, c := range []struct {
		could []choice
		adds  int
		want  int64
	}{
		{[]choice{small, large}, normalCounts, 2},
		{[]choice{small, {2, false, 90, 100}}, normalCounts, 1},
		{[]choice{small, {2, false, 60, 100}}, powerCounts, 2}, // four more would fill the small one
		{[]choice{small, large, team}, normalCounts, 3},        // their team's, also when another is emptier
		{[]choice{{1, false, 20, 10}}, normalCounts, 1},        // full is better than nowhere: memory is kept free when it runs short
	} {
		if got, ok := leastFull(c.could, c.adds); !ok || got != c.want {
			t.Errorf("%v: %d, want %d", c.could, got, c.want)
		}
	}
	if _, ok := leastFull(nil, 1); ok {
		t.Error("found one among none")
	}
}

func TestARequestIsRepeatedOnlyIfT3CodeDidNotGetIt(t *testing.T) {
	starting := &http.Response{StatusCode: 503, Header: http.Header{"Retry-After": {"1"}}}
	if !unheard(starting, nil) || !unheard(nil, &net.OpError{Op: "dial"}) {
		t.Error("one that did not arrive counts as answered")
	}
	if unheard(&http.Response{StatusCode: 503}, nil) || unheard(&http.Response{StatusCode: 200}, nil) || unheard(nil, &net.OpError{Op: "read"}) {
		t.Error("one that may have been done would be sent again")
	}
}

func TestAServerThatIsGivenUpStaysAway(t *testing.T) {
	s := &Server{ready: true}
	if s.giveUp() {
		t.Error("one that answers was given up")
	}
	s.ready = false
	if !s.giveUp() || s.givenUp.Load() != 1 || s.rounds.Load() != 1 {
		t.Error("one that does not answer was not given up")
	}
	a := &App{modelCalls: tunnel.NewQueue()}
	if _, err := a.arrives(s, "8090 10.0.0.1:1"); err == nil {
		t.Error("its containers could still speak for its people")
	}
}

func TestNamesFromAServerAreNotTrusted(t *testing.T) {
	if _, ok := idIn(nil); ok {
		t.Error("a container without a name is someone's")
	}
}

func TestEachServerHasItsOwnPlaceForCopies(t *testing.T) {
	for place, want := range map[string]string{
		"s3:https://one.example/bucket": "s3:https://one.example/bucket/server-2", "gs:bucket:/": "gs:bucket:/server-2", "gs:bucket:/in": "gs:bucket:/in/server-2",
		"b2:bucket": "b2:bucket:server-2", "azure:box:in/": "azure:box:in/server-2", "rest:https://one.example/": "rest:https://one.example/server-2",
	} {
		ours := []string{"RESTIC_REPOSITORY=" + place, "RESTIC_PASSWORD=secret", "AWS_ACCESS_KEY_ID=x"}
		got := copiesPlace(ours, 2)
		if got[0] != "RESTIC_REPOSITORY="+want || got[1] == ours[1] || got[2] != ours[2] || slices.Equal(got, copiesPlace(ours, 3)) || !slices.Equal(ours, copiesPlace(ours, 1)) {
			t.Error(place, got)
		}
	}
}

func TestTheJoinScriptIsAScript(t *testing.T) {
	script := joinScript("https://a.example", "CODE'$(id)", "workspace", 201, "amd64", "platform:1")
	if strings.Contains(script, "{app}") || strings.Contains(script, "{image}") || !strings.Contains(script, "SUBNET=201") {
		t.Error(script)
	}
	check := exec.Command("sh", "-n")
	check.Stdin = strings.NewReader(script)
	if out, err := check.CombinedOutput(); err != nil {
		t.Error(err, string(out))
	}
	// A code is part of an address that anyone can write.
	if !strings.Contains(script, `"X-Code: "'CODE'\''$(id)'`) {
		t.Error("the code is not quoted:", script)
	}
}

// Docker exports every layer of what it is asked for, so images that share layers have to go in one export.
func TestImagesGoTogether(t *testing.T) {
	var exports [][]string
	engine := func(has map[string]bool) *docker.Client {
		return &docker.Client{HTTP: &http.Client{Transport: straight{http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			path := strings.TrimPrefix(r.URL.Path, "/v1.47/images/")
			switch name := strings.TrimSuffix(path, "/json"); {
			case path == "load":
				sent, _ := io.ReadAll(r.Body)
				for _, name := range strings.Fields(string(sent)) {
					has[name] = true
				}
				io.WriteString(w, "{}")
			case name != path && has[name]:
				io.WriteString(w, "{}")
			case path == "get":
				names := r.URL.Query()["names"]
				exports = append(exports, names)
				for _, name := range names {
					if !has[name] { // Docker then exports none of them
						http.Error(w, "{}", http.StatusNotFound)
						return
					}
				}
				io.WriteString(w, strings.Join(names, " "))
			default:
				http.Error(w, "{}", http.StatusNotFound)
			}
		})}}}
	}
	plain, screen := "env:1", "env:1"+screenImage
	for _, c := range []struct {
		here, there []string
		want        [][]string
	}{
		{[]string{plain, screen}, nil, [][]string{{plain, screen}}},
		{[]string{plain}, nil, [][]string{{plain}}},
		{[]string{plain, screen}, []string{plain}, [][]string{{screen}}},
		{[]string{plain, screen}, []string{plain, screen}, nil},
		{nil, nil, nil},
	} {
		here, there := map[string]bool{}, map[string]bool{}
		for _, name := range c.here {
			here[name] = true
		}
		for _, name := range c.there {
			there[name] = true
		}
		exports = nil
		e := &Environments{own: &Server{id: ownServer, docker: engine(here)}}
		if err := e.sendImages(context.Background(), &Server{id: 2, docker: engine(there)}, plain, screen); err != nil {
			t.Errorf("%v to %v: %v", c.here, c.there, err)
		}
		if !slices.EqualFunc(exports, c.want, slices.Equal) {
			t.Errorf("%v to %v: exported %v, want %v", c.here, c.there, exports, c.want)
		}
		for _, name := range c.here {
			if !there[name] {
				t.Errorf("%v to %v: %s did not arrive", c.here, c.there, name)
			}
		}
	}
}

// noReads is a server where the token of those who only read cannot be read.
type noReads struct{ shelf }

func (noReads) prepare(context.Context, int64) error { return nil }
func (noReads) token(_ context.Context, _ int64, name string) string {
	return map[string]string{"token": "all"}[name]
}

func checkServers(t *testing.T, a *App, ana, bruno *tester) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := a.envs.settle(ctx, bruno.id); err != nil || a.envs.on(bruno.id) != a.envs.own {
		t.Fatal("not on the only server:", err)
	}
	for _, path := range []string{"/company/admin/servers", "/company/admin/servers/1/empty", "/company/admin/people/1/move"} {
		if status, _ := bruno.do(t, "POST", path, map[string]any{"name": "Mine"}); status != 403 {
			t.Error("a member could use", path, status)
		}
	}
	var made struct {
		ID      int64
		Command string
	}
	if status, out := ana.do(t, "POST", "/company/admin/servers", serverChange{Name: "Large"}); status != 200 || json.Unmarshal([]byte(out), &made) != nil {
		t.Fatal(status, out)
	}
	id := made.ID
	command, _, _ := strings.Cut(made.Command, " | ")
	code := command[strings.LastIndex(command, "/")+1:]
	redeem := func() (int, string) {
		req, _ := http.NewRequest("POST", "http://"+appAt+"/company/worker/token", nil)
		req.Header.Set("X-Code", code)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(raw)
	}
	status, token := redeem()
	if status != 200 {
		t.Fatal(status, token)
	}
	if status, _ := redeem(); status != 401 {
		t.Error("a command worked twice")
	}

	// A worker, with an engine that has every image and runs nothing.
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "[]") }))
	defer engine.Close()
	shelves := tunnel.NewQueue()
	defer shelves.Close()
	there := t.TempDir()
	go http.Serve(shelves, workerRoutes(localShelf{there, "worker"}))
	var link atomic.Pointer[tunnel.Link]
	begin := func(token string) chan error {
		ended := make(chan error, 1)
		go func() {
			ended <- join(ctx, "http://"+appAt, token, &link, func(name string) (func(net.Conn), error) {
				if name == toShelf {
					return shelves.Add, nil
				}
				out, err := net.Dial("tcp", engine.Listener.Addr().String())
				return func(in net.Conn) { tunnel.Join(in, out) }, err
			})
		}()
		return ended
	}
	if err := <-begin("wrong"); err == nil || !strings.Contains(err.Error(), "does not know") {
		t.Error(err)
	}
	ended := begin(token)
	s := a.envs.server(id)
	for tries := 0; !s.isReady(); tries++ {
		if tries > 100 {
			t.Fatal("the server did not get ready: ", s.problem)
		}
		time.Sleep(50 * time.Millisecond)
	}

	// Nobody goes by themself, and what a server says only counts for those who are on it.
	calls := &http.Server{Handler: &ModelProxy{App: a}, ConnContext: rememberServer}
	go calls.Serve(a.modelCalls)
	defer calls.Close()
	pass := func(who int64) int {
		record, err := a.q.Environment(ctx, who)
		if err != nil {
			t.Fatal(err)
		}
		client := http.Client{Transport: &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return link.Load().Dial(ctx, "8090 "+a.envs.address(who, 3)+":4000")
		}}}
		req, _ := http.NewRequest("GET", "http://platform/api/v1/models", nil)
		req.Header.Set("Authorization", "Bearer "+a.envs.Pass(who, record.Generation))
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if got := pass(bruno.id); got != 401 {
		t.Error("a server spoke for someone who is not on it:", got)
	}
	far := context.WithValue(ctx, fromServer{}, id)
	if _, ok := a.envs.At(far, a.envs.address(bruno.id, 3)+":4000"); ok {
		t.Error("a server spoke for the address of someone who is not on it")
	}
	a.envs.of(bruno.id).server.Store(id)
	if got := pass(bruno.id); got == 401 {
		t.Error("whoever is on it cannot use the models")
	}
	if _, ok := a.envs.At(far, a.envs.address(bruno.id, 3)+":4000"); !ok {
		t.Error("the address of whoever is on it does not count")
	}
	if err := a.envs.WriteCatalog(ctx, bruno.id); err != nil {
		t.Error(err)
	}
	if _, err := os.Stat(localShelf{dir: there}.of(bruno.id, "catalog/RULES.md")); err != nil {
		t.Error("their catalog is not there")
	}
	dial, shelf, engineThere, engineHere := t3.Transport.DialContext, s.shelf, s.docker, a.envs.own.docker
	says := func(status int, containers string) *docker.Client {
		return &docker.Client{HTTP: &http.Client{Transport: straight{http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
			if strings.HasSuffix(r.URL.Path, "/containers/json") {
				io.WriteString(w, containers)
			} else {
				io.WriteString(w, "{}")
			}
		})}}}
	}
	t3.Transport.DialContext, s.shelf, s.docker = a.envs.dial, noReads{shelf}, says(200, "[]")
	for range 2 {
		if _, token, err := a.envs.Start(ctx, bruno.id, false); err == nil || !strings.Contains(err.Error(), "only read") {
			t.Error("it is on, and those who only read have no token:", token, err)
		}
	}
	t3.Transport.DialContext, s.shelf = dial, shelf
	a.envs.of(bruno.id).server.Store(ownServer)
	s.docker, a.envs.own.docker = says(500, "{}"), says(200, `[{"Names":["/`+a.envs.name(bruno.id)+`"],"Labels":{}}]`)
	if err := a.envs.resize(ctx); err != nil || !a.envs.of(bruno.id).stale.Swap(false) {
		t.Error("a server whose Docker fails keeps the others from changing a size:", err)
	}
	s.docker, a.envs.own.docker = engineThere, engineHere
	inner, _ := http.NewRequestWithContext(far, "GET", "https://example.test/", nil)
	if _, err := (standing{&Egress{a}, db.User{ID: bruno.id}, http.DefaultTransport}).RoundTrip(inner); err == nil || !strings.Contains(err.Error(), "another server") {
		t.Error("the server they left can still use their connections:", err)
	}

	// A new person goes where there is room, and not to a server that is paused or for another team.
	team, err := a.q.CreateGroup(ctx, "Builders")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		change serverChange
		want   bool
	}{{serverChange{Name: "Large"}, true}, {serverChange{Name: "Large", Paused: true}, false}, {serverChange{Name: "Large", GroupID: &team.ID}, false}} {
		ana.must(t, 204, "PATCH", "/company/admin/servers/"+itoa(id), c.change)
		s.mu.Lock()
		s.at.Memory = room{1 << 50, 1 << 50}
		s.mu.Unlock()
		if got, err := a.envs.roomiest(ctx, bruno.id, 0); err != nil || (got == id) != c.want {
			t.Error(c, got, err)
		}
	}
	ana.must(t, 204, "DELETE", "/company/admin/groups/"+itoa(team.ID), nil)

	// Who is on a server that does not answer waits for it, and it cannot be removed.
	if _, err := a.pool.Exec(ctx, "update environments set server_id = $2 where user_id = $1", bruno.id, id); err != nil {
		t.Fatal(err)
	}
	a.envs.of(bruno.id).server.Store(id)
	ana.must(t, 409, "DELETE", "/company/admin/servers/"+itoa(id), nil)
	link.Load().Close()
	<-ended
	for tries := 0; s.isReady() && tries < 100; tries++ {
		time.Sleep(20 * time.Millisecond)
	}
	if _, _, err := a.envs.Start(ctx, bruno.id, false); err != errServerAway {
		t.Error(err)
	}
	for _, screen := range []bool{true, false} {
		if _, err := a.pool.Exec(ctx, "update environments set screen = $2 where user_id = $1", bruno.id, screen); err != nil {
			t.Fatal(err)
		}
		if err := a.envs.WriteCatalog(ctx, bruno.id); err != nil {
			t.Error("what people save fails while their server is away:", screen, err)
		}
	}
	if _, err := a.pool.Exec(ctx, "update environments set server_id = 1 where user_id = $1", bruno.id); err != nil {
		t.Fatal(err)
	}
	a.envs.of(bruno.id).server.Store(ownServer)
	ana.must(t, 400, "DELETE", "/company/admin/servers/1", nil)
	ana.must(t, 204, "DELETE", "/company/admin/servers/"+itoa(id), nil)
	if err := <-begin(token); err == nil || !strings.Contains(err.Error(), "does not know") {
		t.Error("a server that was removed could come back:", err)
	}
}

// Someone on a lost server without a copy anywhere. What is left there are their only files, so nothing here deletes them.
func TestStartingWithEmptyFiles(t *testing.T) {
	a, e, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	exec := func(what string, with ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, what, with...); err != nil {
			t.Fatal(err)
		}
	}
	exec("delete from servers where id <> 1")
	exec("insert into servers (id, name) values (2, 'Lost')")
	exec("insert into environments (user_id, server_id) values ($1, 2)", ana.ID)
	a.envs.of(ana.ID).server.Store(2)
	theirs := a.envs.volume(ana.ID)
	far := &engine{containers: map[string]bool{}, volumes: map[string]string{theirs: "the only ones"}, busy: map[string]bool{}}
	lost := a.envs.server(2)
	lost.docker = &docker.Client{HTTP: &http.Client{Transport: far}}
	ask := func(text string) error {
		r := httptest.NewRequest("POST", "/", strings.NewReader(text))
		r.SetPathValue("id", itoa(ana.ID))
		return body(a.movePerson)(httptest.NewRecorder(), r, ana)
	}
	ended := func() (where int64, problem string) {
		t.Helper()
		for range 100 {
			if !a.envs.isLeaving(ana.ID) {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		if err := a.pool.QueryRow(ctx, "select server_id, (select coalesce(problem, '') from moves order by id desc limit 1) from environments where user_id = $1", ana.ID).Scan(&where, &problem); err != nil {
			t.Fatal(err)
		}
		return where, problem
	}

	lost.ready = true
	if err := ask(`{"empty": true}`); err == nil {
		t.Fatal("their server answers")
	}
	lost.ready = false
	if err := ask(`{"empty": true}`); err != nil {
		t.Fatal(err)
	}
	if at, problem := ended(); at != 1 || problem != "" {
		t.Fatal(at, problem)
	}
	if _, there := e.volumes[theirs]; !there {
		t.Error("they have no place for files:", e.volumes)
	}

	// The server where they went to is removed, and they are elsewhere: what is on the lost one is still all there is.
	exec("insert into servers (id, name) values (3, 'Between')")
	exec("update moves set to_server = 3")
	exec("delete from servers where id = 3")

	// It comes back. Neither time nor a move there takes the files, until they are removed by hand or the account's data is.
	lost.ready = true
	delete(e.volumes, theirs) // nothing can be copied here
	a.envs.tidyMoves(ctx)
	if err := ask(`{"server": 2}`); err != nil {
		t.Fatal(err)
	}
	if at, problem := ended(); at != 1 || !strings.Contains(problem, theirs) {
		t.Error("moved over their only files:", at, problem)
	}
	a.envs.tidyMoves(ctx)
	if far.volumes[theirs] != "the only ones" {
		t.Fatal("their only files are gone")
	}
	if err := a.q.ForgetOldFiles(ctx, ana.ID); err != nil {
		t.Fatal(err)
	}
	a.envs.tidyMoves(ctx)
	if _, there := far.volumes[theirs]; there {
		t.Error("the files of a deleted account stay")
	}
}

// They went to a server that is lost before anything there was copied. What they had is where they were before.
func TestStartingWithEmptyFilesAfterAMove(t *testing.T) {
	a, e, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	exec := func(what string, with ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, what, with...); err != nil {
			t.Fatal(err)
		}
	}
	exec("delete from servers where id <> 1")
	exec("insert into servers (id, name) values (2, 'Lost')")
	exec("insert into environments (user_id, server_id) values ($1, 2)", ana.ID)
	exec("insert into moves (user_id, from_server, to_server, moved_at) values ($1, 1, 2, now() - interval '8 days')", ana.ID)
	a.envs.of(ana.ID).server.Store(2)
	theirs := a.envs.volume(ana.ID)
	e.volumes[theirs] = "of a week ago"
	a.envs.server(2).ready = false
	a.envs.tidyMoves(ctx)
	r := httptest.NewRequest("POST", "/", strings.NewReader(`{"empty": true}`))
	r.SetPathValue("id", itoa(ana.ID))
	if err := body(a.movePerson)(httptest.NewRecorder(), r, ana); err != nil {
		t.Fatal(err)
	}
	for range 100 {
		if !a.envs.isLeaving(ana.ID) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	var problem string
	if err := a.pool.QueryRow(ctx, "select coalesce(problem, '') from moves order by id desc limit 1").Scan(&problem); err != nil || !strings.Contains(problem, theirs) {
		t.Error("it does not say where the files are:", problem, err)
	}
	a.envs.server(2).ready = true
	a.envs.tidyMoves(ctx)
	if e.volumes[theirs] != "of a week ago" {
		t.Error("the last files they had are gone:", e.volumes)
	}
}

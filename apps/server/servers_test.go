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

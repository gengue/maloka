package main

import (
	"archive/tar"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"platform/internal/docker"
)

func TestMemory(t *testing.T) {
	got := parseMemory("MemTotal:        8000000 kB\nMemFree:          100000 kB\nMemAvailable:    1200000 kB\n")
	if got != (room{1200000 << 10, 8000000 << 10}) {
		t.Fatal(got)
	}
	if !got.under(16) || got.under(15) {
		t.Error("15% is free, no more and no less")
	}
	if !got.without(400000 << 10).under(15) {
		t.Error("what is still starting counts")
	}
	if got.without(1<<60).Free != 0 {
		t.Error("it cannot go under zero")
	}
	if (room{}).under(90) || got.under(0) {
		t.Error("nothing is turned off if the memory is unknown, or if nobody wants any kept free")
	}
}

func TestTheLongestUnusedGoesFirst(t *testing.T) {
	e := &Environments{all: map[int64]*environment{}}
	for id, idle := range map[int64]time.Duration{1: 5 * time.Minute, 2: time.Hour, 3: time.Second, 4: 2 * time.Hour} {
		e.of(id).last = time.Now().Add(-idle)
	}
	e.of(4).open = 1 // a tab, or an answer on its way
	if got := e.idlest(map[int64]bool{1: true, 2: true, 3: true, 4: true}); !slices.Equal(got, []int64{2, 1}) {
		t.Error(got)
	}
}

func TestWhenACopyIsDue(t *testing.T) {
	at := func(day, hour int) time.Time { return time.Date(2030, 1, day, hour, 0, 0, 0, time.UTC) }
	for _, c := range []struct {
		name        string
		last, tried time.Time
		now         time.Time
		due         bool
	}{
		{"the first one", time.Time{}, time.Time{}, at(5, 1), true},
		{"before tonight's hour", at(4, 3), at(4, 3), at(5, 2), false},
		{"tonight", at(4, 3), at(4, 3), at(5, 3), true},
		{"the server was off at that hour", at(3, 3), at(3, 3), at(5, 9), true},
		{"it failed a moment ago", at(4, 3), at(5, 3), at(5, 3).Add(time.Minute), false},
		{"it failed an hour ago", at(4, 3), at(5, 3), at(5, 4), true},
		{"it is done", at(5, 3), at(5, 3), at(5, 23), false},
	} {
		if got := (backupState{Last: c.last, Tried: c.tried}).due(c.now, 3); got != c.due {
			t.Errorf("%s: %v", c.name, got)
		}
	}
	// A night that goes on failing is tried less and less, and the next one starts at its hour again.
	for _, c := range []struct {
		name       string
		tried, now time.Time
		due        bool
	}{
		{"two hours after it was tried at +2h", at(4, 5), at(4, 7), true},
		{"one hour after it was tried at +2h", at(4, 5), at(4, 6), false},
		{"the night after it was tried at +16h", at(4, 19), at(5, 3), true},
		{"before that night", at(4, 19), at(5, 2), false},
	} {
		if got := (backupState{Last: at(3, 3), Tried: c.tried}).dueAgain(c.now, 3); got != c.due {
			t.Errorf("%s: due is %v", c.name, got)
		}
	}
}

func TestWhichCopyIsRestored(t *testing.T) {
	at := func(day int) time.Time { return time.Date(2030, 1, day, 3, 0, 0, 0, time.UTC) }
	all := []snapshot{
		{ID: "b", Time: at(2), Paths: []string{"/homes/1"}}, {ID: "a", Time: at(1), Paths: []string{"/homes/1"}}, {ID: "c", Time: at(3), Paths: []string{"/homes/1"}},
		{ID: "d", Time: at(3), Paths: []string{"/homes/2"}},
		{ID: "e", Time: at(2).Add(time.Minute), Paths: []string{"/homes/1"}, Tags: []string{draft}}, {ID: "f", Time: at(1), Paths: []string{"/homes/3"}, Tags: []string{draft}},
	}
	got := latest(all, at(2).Add(time.Hour))
	if len(got) != 2 || got["/homes/1"].ID != "b" || got["/homes/3"].ID != "f" {
		t.Error(got)
	}
}

// Someone may have come to the lost server after the last copies were made.
func TestTheNewestCopyOfAllPlacesIsRestored(t *testing.T) {
	const old, newer = `[{"id":"old","time":"2020-01-01T03:00:00Z","paths":["/homes/7"]}]`, `[{"id":"new","time":"2020-01-02T03:00:00Z","paths":["/homes/7"]}]`
	type said struct {
		code int
		out  string
	}
	both := backupState{copiesState: copiesState{Place: "a"}, Others: map[int64]*copiesState{2: {Place: "b"}, 3: {Place: "c"}}}
	for _, c := range []struct {
		name            string
		main, two, some said
		state           backupState
		want, place     string
	}{
		{"where they were before", said{0, newer}, said{0, "[]"}, said{0, "[]"}, both, "new", "main"},
		{"not the old one of the lost server", said{0, "[]"}, said{0, old}, said{0, newer}, both, "new", "server-3"},
		{"the lost server's", said{0, old}, said{0, newer}, said{0, "[]"}, both, "new", "server-2"},
		{"a place that does not answer may have a newer one", said{0, old}, said{0, "[]"}, said{1, ""}, both, "", ""},
		{"a place that is gone had copies", said{0, old}, said{10, ""}, said{0, "[]"}, both, "", ""},
		{"a lost server that never had a copy", said{0, old}, said{10, ""}, said{0, "[]"}, backupState{copiesState: copiesState{Place: "a"}}, "old", "main"},
		{"a place that is of another installation now", said{0, old}, said{0, newer}, said{0, "[]"}, backupState{copiesState: copiesState{Place: "a"}, Others: map[int64]*copiesState{2: {Place: "other"}}}, "", ""},
		{"another one's copies, where none of ours ever was", said{0, old}, said{0, newer}, said{0, "[]"}, backupState{copiesState: copiesState{Place: "a"}}, "", ""},
		{"nowhere", said{0, "[]"}, said{0, "[]"}, said{0, "[]"}, both, "", ""},
	} {
		// An engine where each container is a restic that reads one place, and has its name.
		engine := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			place := strings.Split(r.URL.Path+"////", "/")[3]
			place, config := strings.CutSuffix(place, ":config")
			it := map[string]said{"main": c.main, "server-2": c.two, "server-3": c.some}[place]
			if config {
				it.out = `{"id":"` + map[string]string{"main": "a", "server-2": "b", "server-3": "c"}[place] + `"}`
			}
			switch {
			case strings.HasSuffix(r.URL.Path, "/create"):
				var in struct{ Env, Entrypoint []string }
				json.NewDecoder(r.Body).Decode(&in)
				i := slices.IndexFunc(in.Env, func(v string) bool { return strings.HasPrefix(v, "RESTIC_REPOSITORY=") })
				id := in.Env[i][strings.LastIndex(in.Env[i], "/")+1:]
				if slices.Contains(in.Entrypoint, "config") {
					id += ":config"
				}
				w.Write(encode(map[string]string{"Id": id}))
			case strings.HasSuffix(r.URL.Path, "/wait"):
				w.Write(encode(map[string]int{"StatusCode": it.code}))
			case strings.HasSuffix(r.URL.Path, "/logs"):
				w.Write(append(binary.BigEndian.AppendUint32([]byte{1, 0, 0, 0}, uint32(len(it.out))), it.out...))
			default:
				w.Write([]byte("{}"))
			}
		})
		e := &Environments{Config: Config{Restic: []string{"RESTIC_REPOSITORY=s3:https://one.example/main", "RESTIC_PASSWORD=p"}}}
		e.own = &Server{id: ownServer, docker: &docker.Client{HTTP: &http.Client{Transport: straight{engine}}}}
		r, got, err := e.lastCopy(context.Background(), c.state, "/homes/7", 2)
		if got.ID != c.want || (err == nil) != (c.want != "") || err == nil && !strings.HasSuffix(r.vars[0], "/"+c.place) {
			t.Errorf("%s: %q, %v", c.name, got.ID, err)
		}
	}
}

// The part of an environment's start.sh that keeps a copy of T3 Code's data for each version.
func TestOldCopiesOfT3CodesDataGo(t *testing.T) {
	script, err := os.ReadFile("../environment/start.sh")
	if err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	part, _, _ := strings.Cut(strings.Replace(string(script), "/home/node", home, 1), "# T3 Code looks for GitLab")
	at := func(name string) string { return filepath.Join(home, name) }
	for _, c := range []struct{ version, data, copies string }{
		{"1", "", ""}, {"2", "1", "1=1"}, {"3", "12", "2=12"}, {"10", "123", "3=123"}, // only what going back needs
		{"3", "123", "10=12310 3=123"}, {"10", "1233", "10=12310 3=1233"}, // what was set aside stays
		{"11", "123310", "10=123310"},
	} {
		run := exec.Command("sh", "-c", part)
		run.Env = append(os.Environ(), "T3_VERSION="+c.version)
		if out, err := run.CombinedOutput(); err != nil {
			t.Fatal(err, string(out))
		}
		data, _ := os.ReadFile(at(".t3/db"))
		var copies []string
		list, _ := os.ReadDir(at(".t3-copies"))
		for _, one := range list {
			raw, _ := os.ReadFile(at(".t3-copies/" + one.Name() + "/db"))
			copies = append(copies, one.Name()+"="+string(raw))
		}
		if string(data) != c.data || strings.Join(copies, " ") != c.copies {
			t.Errorf("going to %s: %s, with %v", c.version, data, copies)
		}
		os.MkdirAll(at(".t3"), 0o700)
		os.WriteFile(at(".t3/db"), append(data, c.version...), 0o600)
	}
}

func TestKeysAreNotShown(t *testing.T) {
	r := &restic{vars: []string{"RESTIC_PASSWORD=opensesame", "AWS_SECRET_ACCESS_KEY=hidden", "RESTIC_REPOSITORY=rest:https://me:word@copies.test/x"}}
	if got := r.clean("Fatal: rest:https://me:word@copies.test/x opensesame hidden\n"); got != "Fatal: rest:https://copies.test/x ... ..." {
		t.Error(got)
	}
}

func TestTheGoogleKeyGoesInAFile(t *testing.T) {
	file := tar.NewReader(tarred("google.json", backupKey("eyJ0eXBlIjoieCJ9")))
	head, err := file.Next()
	if err != nil || head.Name != "google.json" || head.Mode != 0o600 {
		t.Fatal(head, err)
	}
	if got, _ := io.ReadAll(file); string(got) != `{"type":"x"}` {
		t.Error(string(got))
	}
	for _, one := range resticVariables([]string{"RESTIC_REPOSITORY=gs:bucket:/x", "RESTIC_PASSWORD=p", "GOOGLE_BACKUP_KEY=k", "GOOGLE_URL=u"}) {
		if strings.HasPrefix(one, "GOOGLE_") {
			t.Error("it would be seen in the variables of the container:", one)
		}
	}
}

func TestCopiesLeaveOutCaches(t *testing.T) {
	for file, want := range map[string]bool{
		".cache": true, ".npm/_cacache": true, ".npm/_npx": false, "work": false,
		".codex/.tmp/plugins": true, ".codex/.tmp/plugins-clone-x": true,
		".codex/.tmp/marketplaces/x": false, ".codex/auth.json": false, ".codex/plugins/cache/x": false,
	} {
		out := slices.ContainsFunc(notCopied, func(one string) bool { ok, _ := path.Match(one, volumeKinds[0].path(7)+"/"+file); return ok })
		if out != want {
			t.Errorf("%s is left out of the copies: %t", file, out)
		}
	}
}

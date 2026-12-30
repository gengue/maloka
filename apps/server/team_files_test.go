package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"platform/db"
	"platform/internal/docker"

	"github.com/jackc/pgx/v5"
)

// asker does what a browser does, as someone who signed in.
func asker(t *testing.T, a *App) func(who db.User, want int, method, path, body string) string {
	routes := a.routes()
	return func(who db.User, want int, method, path, body string) string {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/octet-stream")
		r.AddCookie(&http.Cookie{Name: "ws_session", Value: who.Name})
		w := httptest.NewRecorder()
		routes.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s %s: %d instead of %d: %s", who.Name, method, path, w.Code, want, w.Body)
		}
		return strings.TrimSpace(w.Body.String())
	}
}

func TestTeamFiles(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, do := context.Background(), asker(t, a)
	ana, bruno, carla := person("ana"), person("bruno"), person("carla")
	team, err := a.q.CreateGroup(ctx, "Tide/Tables")
	if err != nil {
		t.Fatal(err)
	}
	var on []string
	for _, p := range []db.User{ana, bruno, carla} {
		if _, err := a.pool.Exec(ctx, "insert into environments (user_id) values ($1)", p.ID); err != nil {
			t.Fatal(err)
		}
		on = append(on, `{"Names":["/`+a.envs.name(p.ID)+`"]}`)
		if p.ID != carla.ID {
			if _, err := a.pool.Exec(ctx, "insert into group_members (group_id, user_id) values ($1, $2)", team.ID, p.ID); err != nil {
				t.Fatal(err)
			}
		}
	}
	a.envs.own.docker = &docker.Client{HTTP: &http.Client{Transport: straight{http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "["+strings.Join(on, ",")+"]")
	})}}}
	all := "/company/teams/" + itoa(team.ID) + "/files"
	at := all + "/"
	sees := func(p db.User, name string) string {
		raw, _ := os.ReadFile(filepath.Join(a.SharedDir, itoa(p.ID), "catalog/teams/Tide-Tables", name))
		return string(raw)
	}

	// Everyone in the team has it at once, and nobody else.
	first := do(ana, 200, "PUT", at+"plans/spring.md", "high")
	if sees(bruno, "plans/spring.md") != "high" || sees(carla, "plans/spring.md") != "" {
		t.Error("it is not where it belongs:", sees(bruno, "plans/spring.md"), sees(carla, "plans/spring.md"))
	}
	do(carla, 404, "GET", all, "")
	do(carla, 404, "GET", at+"plans/spring.md", "")
	do(carla, 404, "PUT", at+"mine.md", "x")

	// Any member changes it, but only if they saw what is there.
	do(bruno, 409, "PUT", at+"plans/spring.md", "blind")
	second := do(bruno, 200, "PUT", at+"plans/spring.md?version="+first, "low")
	do(ana, 409, "PUT", at+"plans/spring.md?version="+first, "stale")
	do(ana, 409, "DELETE", at+"plans/spring.md?version="+first, "")
	if got := do(ana, 200, "GET", at+"plans/spring.md", ""); got != "low" || sees(ana, "plans/spring.md") != "low" {
		t.Error("the change is lost:", got, sees(ana, "plans/spring.md"))
	}
	for _, name := range []string{"plans", "plans/spring.md/more"} { // a file where a folder is, and the other way round
		do(ana, 409, "PUT", at+name, "x")
	}
	do(ana, 400, "PUT", at+".hidden", "x")

	// Undo, once: the version before comes back, and the one that took its place can come back too.
	restore := func(want int, version string) {
		t.Helper()
		do(ana, want, "POST", "/company/teams/"+itoa(team.ID)+"/restore?version="+version, "")
	}
	restore(200, first)
	if sees(bruno, "plans/spring.md") != "high" {
		t.Error("undo brought back:", sees(bruno, "plans/spring.md"))
	}
	restore(200, second)
	do(bruno, 200, "DELETE", at+"plans/spring.md?version="+second, "")
	if sees(bruno, "plans/spring.md") != "" {
		t.Error("a deleted file is still there")
	}
	do(bruno, 200, "PUT", at+"plans/spring.md", "new")
	restore(409, second) // the name is taken again
	do(carla, 404, "POST", "/company/teams/"+itoa(team.ID)+"/restore?version="+second, "")

	// Two who save the last bit of space at once: only one fits.
	if _, err := a.pool.Exec(ctx, "insert into team_files (group_id, path, content, size, author_id) values ($1, 'big', '', $2, $3)", team.ID, maxFolder-10, ana.ID); err != nil {
		t.Fatal(err)
	}
	var fit atomic.Int32
	var wait sync.WaitGroup
	for _, name := range []string{"a", "b", "c", "d"} {
		wait.Go(func() {
			r := httptest.NewRequest("PUT", at+name, strings.NewReader("sixsix"))
			r.AddCookie(&http.Cookie{Name: "ws_session", Value: "ana"})
			w := httptest.NewRecorder()
			a.routes().ServeHTTP(w, r)
			if w.Code == 200 {
				fit.Add(1)
			}
		})
	}
	wait.Wait()
	if fit.Load() != 1 {
		t.Error("over the space together:", fit.Load())
	}
	if _, err := a.pool.Exec(ctx, "delete from team_files where path = 'big'"); err != nil {
		t.Fatal(err)
	}

	// The assistant: reads with the version, and only saves over what it read.
	models := httptest.NewServer(&ModelProxy{App: a})
	defer models.Close()
	run := func(p db.User, args ...string) (string, bool) {
		c := exec.Command("sh", append([]string{filepath.Join(a.SharedDir, itoa(p.ID), "catalog/team")}, args...)...)
		c.Env = append(os.Environ(), "TEAM_FILES_URL="+models.URL+"/team-files", "OPENROUTER_API_KEY="+a.envs.Pass(p.ID, 1), "TMPDIR="+t.TempDir())
		out, err := c.CombinedOutput()
		return strings.TrimSpace(string(out)), err == nil
	}
	draft := filepath.Join(t.TempDir(), "júlio & co.md")
	os.WriteFile(draft, []byte("one"), 0o644)
	if out, ok := run(bruno, "save", draft, "Tide/Tables", "notes"); !ok || sees(ana, "notes/júlio & co.md") != "one" {
		t.Fatal("the assistant cannot save:", out)
	}
	if out, ok := run(ana, "save", draft, "Tide/Tables", "notes"); ok {
		t.Error("the assistant replaced what it did not read:", out)
	}
	mine, ok := run(ana, "open", "Tide/Tables", "notes/júlio & co.md")
	theirs, _ := run(bruno, "open", "Tide/Tables", "notes/júlio & co.md")
	os.WriteFile(mine, []byte("two"), 0o644)
	if out, saved := run(ana, "save", mine, "Tide/Tables"); !ok || !saved || sees(bruno, "notes/júlio & co.md") != "two" {
		t.Error("the assistant cannot change one:", mine, out)
	}
	os.WriteFile(mine, []byte("three"), 0o644)
	if out, saved := run(ana, "save", mine, "Tide/Tables"); !saved || sees(bruno, "notes/júlio & co.md") != "three" {
		t.Error("nor change it again:", out)
	}
	if out, saved := run(bruno, "save", theirs, "Tide/Tables"); saved || !strings.Contains(out, "Not saved") {
		t.Error("an old copy went over a new one:", out)
	}
	if out, ok := run(bruno, "save", draft, "Other"); ok || !strings.Contains(out, "Tide/Tables") {
		t.Error("it does not say which teams there are:", out)
	}
	var list []db.TeamFilesRow
	json.Unmarshal([]byte(do(ana, 200, "GET", all, "")), &list)
	for _, f := range list {
		if strings.HasPrefix(f.Path, "notes/") && (!f.ByAssistant || f.Author != "ana" || f.Before == 0) {
			t.Errorf("who changed it is wrong: %+v", f)
		}
	}

	// Nothing piles up: one version before for each file, and copies only of what is in use.
	var kept int
	a.pool.QueryRow(ctx, "select count(*) from team_files where ended_at is not null and path like 'notes/%'").Scan(&kept)
	if err := a.envs.tidyTeamFiles(ctx); err != nil || kept != 1 {
		t.Error(err, "old versions:", kept)
	}
	if copies, _ := os.ReadDir(filepath.Join(a.SharedDir, "team-files")); len(copies) != len(list) {
		t.Error("copies:", len(copies), "files:", len(list))
	}

	// Who leaves the team loses them.
	if _, err := a.pool.Exec(ctx, "delete from group_members where user_id = $1", bruno.ID); err != nil {
		t.Fatal(err)
	}
	if err := a.envs.WriteCatalog(ctx, bruno.ID); err != nil || sees(bruno, "notes/júlio & co.md") != "" {
		t.Error("someone who left still has them:", err)
	}
	do(bruno, 404, "GET", at+"notes/j%C3%BAlio%20&%20co.md", "")
}

// oldTeamFiles adds versions as if they had ended some days ago. Less than none is one in use.
func oldTeamFiles(t *testing.T, a *App, author int64) func(team int64, path string, days int) int64 {
	now := time.Now()
	return func(team int64, path string, days int) (id int64) {
		t.Helper()
		var ended *time.Time
		if days >= 0 {
			at := now.Add(-time.Duration(days) * 24 * time.Hour)
			ended = &at
		}
		if err := a.pool.QueryRow(context.Background(), "insert into team_files (group_id, path, content, size, author_id, ended_at) values ($1, $2, '', 0, $3, $4) returning id",
			team, path, author, ended).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
}

func TestForgetTeamFiles(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, add := context.Background(), oldTeamFiles(t, a, person("ana").ID)
	one, err := a.q.CreateGroup(ctx, "Forget one")
	if err != nil {
		t.Fatal(err)
	}
	two, err := a.q.CreateGroup(ctx, "Forget two")
	if err != nil {
		t.Fatal(err)
	}
	add(one.ID, "plan", 2)
	add(one.ID, "plan", 1) // ended at the same moment as the next one, which was added later
	want := []int64{add(one.ID, "plan", 1), add(one.ID, "plan", -1), add(two.ID, "plan", 3), add(one.ID, "recent", 29)}
	add(one.ID, "long ago", 31)
	if err := a.q.ForgetTeamFiles(ctx); err != nil {
		t.Fatal(err)
	}
	rows, _ := a.pool.Query(ctx, "select id from team_files order by id")
	if got, err := pgx.CollectRows(rows, pgx.RowTo[int64]); err != nil || !slices.Equal(got, want) {
		t.Error(err, "left:", got, "instead of:", want)
	}
}

// Someone brings a file back while a cleanup that already chose it waits for them: it stays, also if it is deleted again.
func TestForgetTeamFilesWaitsForWhoRestores(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	add := oldTeamFiles(t, a, person("ana").ID)
	for _, again := range []bool{false, true} {
		team, err := a.q.CreateGroup(ctx, fmt.Sprint("Forget and restore ", again))
		if err != nil {
			t.Fatal(err)
		}
		id := add(team.ID, "plan", 31)
		tx, err := a.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(context.Background())
		if err := a.q.WithTx(tx).BringTeamFileBack(ctx, id); err != nil {
			t.Fatal(err)
		}
		if again {
			if _, err := tx.Exec(ctx, "update team_files set ended_at = now() where id = $1", id); err != nil {
				t.Fatal(err)
			}
		}
		forgot := make(chan error, 1)
		go func() { forgot <- a.q.ForgetTeamFiles(ctx) }()
		for waits := false; !waits; time.Sleep(10 * time.Millisecond) {
			if err := a.pool.QueryRow(ctx, "select exists (select 1 from pg_stat_activity where $1::int = any(pg_blocking_pids(pid)))", tx.Conn().PgConn().PID()).Scan(&waits); err != nil {
				t.Fatal("the cleanup never waited:", err)
			}
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		if err := <-forgot; err != nil {
			t.Fatal(err)
		}
		var there bool
		if err := a.pool.QueryRow(ctx, "select exists (select 1 from team_files where id = $1)", id).Scan(&there); err != nil || !there {
			t.Error("a file that was brought back is gone, deleted again:", again, err)
		}
	}
}

func TestTeamFolders(t *testing.T) {
	got := foldersOf([]db.UserGroupsRow{{ID: 1, Name: "Tide"}, {ID: 2, Name: ".."}, {ID: 3, Name: "a/b"}, {ID: 4, Name: "a-b"}})
	for id, want := range map[int64]string{1: "Tide", 2: " 2", 3: "a-b", 4: "a-b 4"} {
		if got[id] != want {
			t.Error(id, got[id])
		}
	}
}

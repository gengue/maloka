package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"platform/db"
)

// The command that assistants use, with the real git. It needs flock, which a Mac does not have.
func TestRepoScript(t *testing.T) {
	if _, err := exec.LookPath("flock"); err != nil {
		t.Skip("needs flock")
	}
	dir := t.TempDir()
	in := func(folder, name string, args ...string) (string, error) {
		c := exec.Command(name, args...)
		c.Dir = folder
		c.Env = append(os.Environ(), "HOME="+dir, "GIT_CONFIG_NOSYSTEM=1", "GIT_AUTHOR_DATE=", "GIT_COMMITTER_DATE=")
		out, err := c.CombinedOutput()
		return strings.TrimSpace(string(out)), err
	}
	git := func(folder string, args ...string) string {
		t.Helper()
		out, err := in(folder, "git", args...)
		if err != nil {
			t.Fatal(args, err, out)
		}
		return out
	}
	script := filepath.Join(dir, "repo")
	os.WriteFile(script, []byte(repoScript), 0o755)
	makes := func(name, first string) string { // a repository at the other side
		at := filepath.Join(dir, "there", name)
		git(dir, "init", "-q", "--bare", "-b", "main", at)
		git(at, "config", "uploadpack.allowFilter", "true")
		git(at, "config", "receive.advertisePushOptions", "true")
		if first != "" {
			git(dir, "clone", "-q", at, "seed-"+name)
			seed := filepath.Join(dir, "seed-"+name)
			os.WriteFile(filepath.Join(seed, "README.md"), []byte(first), 0o644)
			git(seed, "add", ".")
			git(seed, "-c", "user.name=S", "-c", "user.email=s@example.test", "commit", "-qm", "First")
			git(seed, "push", "-q", "origin", "main")
		}
		return "file://" + at
	}
	tables, charts, empty := makes("tables", "one\ntwo\nthree\n"), makes("charts", "x\n"), makes("empty", "")
	// Two people, each with an environment of their own.
	type person struct{ list, home string }
	joins := func(name string, urls ...string) person {
		p := person{filepath.Join(dir, name+".list"), filepath.Join(dir, name)}
		text := name + " Example\t" + name + "@example.test\n"
		for _, u := range urls {
			text += u + "\tgit.example.test/" + filepath.Base(u) + "\n"
		}
		os.WriteFile(p.list, []byte(text), 0o644)
		return p
	}
	run := func(p person, args ...string) (string, bool) {
		out, err := in(dir, "env", append([]string{"REPO_LIST=" + p.list, "REPO_HOME=" + p.home, "sh", script}, args...)...)
		return out, err == nil
	}
	ana, bruno := joins("ana", tables, charts, empty, "file:///nowhere"), joins("bruno", tables)
	said, ok := run(ana, "sync")
	for _, want := range []string{tables + "\tok", charts + "\tok", empty + "\tThe repository is empty", "file:///nowhere\t"} {
		if !ok || !strings.Contains(said, want) {
			t.Fatal("missing", want, "in", said)
		}
	}
	run(bruno, "sync")
	at := func(p person) string { return filepath.Join(p.home, "git.example.test/tables") }
	has := func(p person, file string) string {
		raw, _ := os.ReadFile(filepath.Join(at(p), file))
		return string(raw)
	}
	opens := func(p person) string {
		t.Helper()
		copy, ok := run(p, "open", at(p))
		if !ok {
			t.Fatal(copy)
		}
		return copy
	}
	saves := func(p person, copy, file, text string) (string, bool) {
		os.MkdirAll(filepath.Dir(filepath.Join(copy, file)), 0o755)
		os.WriteFile(filepath.Join(copy, file), []byte(text), 0o644)
		return run(p, "save", copy, "Change "+file)
	}

	// One publishes, and the other gets it with the next look. The copy is gone, and it says who did it.
	copy := opens(ana)
	if out, ok := saves(ana, copy, "decisions/é tide.md", "high"); !ok || has(ana, "decisions/é tide.md") != "high" {
		t.Fatal(out)
	}
	if _, err := os.Stat(copy); err == nil {
		t.Error("the copy stays")
	}
	run(bruno, "sync")
	if has(bruno, "decisions/é tide.md") != "high" || git(at(bruno), "log", "-1", "--format=%an %ae") != "ana Example ana@example.test" {
		t.Error("the other did not get it")
	}

	// Many at once, in different files: all of them arrive.
	var wait sync.WaitGroup
	for i := range 12 {
		p := []person{ana, bruno}[i%2]
		wait.Go(func() {
			copy, ok := run(p, "open", at(p))
			if !ok {
				t.Error(copy)
				return
			}
			if out, ok := saves(p, copy, fmt.Sprintf("notes/%d.md", i), "x"); !ok {
				t.Error(out)
			}
		})
	}
	wait.Wait()
	run(ana, "sync")
	if all, _ := filepath.Glob(filepath.Join(at(ana), "notes/*.md")); len(all) != 12 {
		t.Error("some were lost:", len(all))
	}

	// The same line: whoever comes second is told, sees both, and nothing is lost.
	first, second := opens(ana), opens(bruno)
	saves(ana, first, "README.md", "one\nANA\nthree\n")
	if out, ok := saves(bruno, second, "README.md", "one\nBRUNO\nthree\n"); ok || !strings.Contains(out, "README.md") {
		t.Error("it did not say that both changed the same:", out)
	}
	if out, ok := run(bruno, "save", second, "x"); ok || !strings.Contains(out, "marks of a conflict") {
		t.Error("published the marks of a conflict:", out)
	}
	if out, ok := saves(bruno, second, "README.md", "one\nANA and BRUNO\nthree\n"); !ok || has(bruno, "README.md") != "one\nANA and BRUNO\nthree\n" {
		t.Error(out)
	}

	// No keys, and nothing to publish.
	copy = opens(ana)
	if out, ok := saves(ana, copy, "key.md", "it is glpat-abc"); ok || !strings.Contains(out, "key in it") {
		t.Error("published a key:", out)
	}
	os.Remove(filepath.Join(copy, "key.md"))
	if out, ok := run(ana, "save", copy, "Nothing"); !ok || !strings.Contains(out, "Nothing changed") {
		t.Error(out)
	}

	// Someone writes in the folder itself: nothing is thrown away, and it can be published too.
	os.WriteFile(filepath.Join(at(bruno), "README.md"), []byte("mine\n"), 0o644)
	saves(ana, copy, "README.md", "hers\n")
	if out, _ := run(bruno, "sync"); !strings.Contains(out, "repo save") || has(bruno, "README.md") != "mine\n" {
		t.Error("it does not say why it is old, or lost what they wrote:", out)
	}
	run(bruno, "save", at(bruno), "Mine")
	if out, ok := saves(bruno, at(bruno), "README.md", "both\n"); !ok {
		t.Error(out)
	}
	if out, _ := run(bruno, "sync"); !strings.HasSuffix(out, "\tok") || has(bruno, "README.md") != "both\n" {
		t.Error("it does not recover:", out)
	}

	// Where nobody publishes directly it becomes a request, and what follows goes to the same one.
	hook := `#!/bin/sh
while read -r _ _ ref; do [ "$ref" != refs/heads/main ] || { echo "GitLab: You are not allowed to push code to protected branches on this project."; exit 1; }; done
echo "View merge request: https://git.example.test/tides/tables/-/merge_requests/7 $GIT_PUSH_OPTION_1"`
	os.WriteFile(filepath.Join(dir, "there/tables/hooks/pre-receive"), []byte(hook), 0o755)
	copy = opens(ana)
	out, ok := saves(ana, copy, "plan.md", "one")
	if !ok || !strings.HasSuffix(out, "https://git.example.test/tides/tables/-/merge_requests/7") {
		t.Error(out)
	}
	os.WriteFile(filepath.Join(copy, "plan.md"), []byte("two"), 0o644)
	if out, ok := run(ana, "propose", copy, "Better"); !ok {
		t.Error(out)
	}
	if heads := git(filepath.Join(dir, "there/tables"), "for-each-ref", "--format=%(refname)", "refs/heads/assistant"); strings.Count(heads, "assistant/") != 1 {
		t.Error("not one branch:", heads)
	}

	// A colleague adds to the request, and what the assistant sends later keeps it.
	there := filepath.Join(dir, "there/tables")
	branch := strings.TrimSpace(git(there, "for-each-ref", "--format=%(refname:short)", "refs/heads/assistant"))
	colleague := filepath.Join(dir, "colleague")
	git(dir, "clone", "-q", "-b", branch, there, colleague)
	os.WriteFile(filepath.Join(colleague, "theirs.md"), []byte("x"), 0o644)
	git(colleague, "add", ".")
	git(colleague, "-c", "user.name=C", "-c", "user.email=c@example.test", "commit", "-qm", "Theirs")
	git(colleague, "push", "-q")
	os.WriteFile(filepath.Join(copy, "plan.md"), []byte("three"), 0o644)
	if out, ok := run(ana, "propose", copy, "Better still"); !ok || git(there, "show", branch+":theirs.md") != "x" || git(there, "show", branch+":plan.md") != "three" {
		t.Error("lost what a colleague added:", out)
	}

	git(there, "branch", "-D", branch) // as after merging it
	os.WriteFile(filepath.Join(copy, "plan.md"), []byte("four"), 0o644)
	if out, ok := run(ana, "propose", copy, "One more"); !ok || git(there, "show", branch+":plan.md") != "four" {
		t.Error("no new request after the first was merged:", out)
	}

	// The main branch becomes another one.
	os.Remove(filepath.Join(there, "hooks/pre-receive"))
	git(there, "branch", "trunk", "main")
	git(there, "symbolic-ref", "HEAD", "refs/heads/trunk")
	os.Remove(filepath.Join(at(bruno), ".git/maloka-looked"))
	run(bruno, "sync")
	if out, ok := saves(bruno, opens(bruno), "trunk.md", "x"); !ok || git(there, "show", "trunk:trunk.md") != "x" || has(bruno, "trunk.md") != "x" {
		t.Error("it stays with the old main branch:", out)
	}

	// The team gives them up: the folder goes, unless something in it was not published.
	ana = joins("ana", charts)
	run(ana, "sync")
	if _, err := os.Stat(at(ana)); err != nil {
		t.Error("work that was not published is gone")
	}
	if out, ok := run(ana, "open", filepath.Join(ana.home, "git.example.test/charts")); !ok { // a copy with nothing in it holds nothing back
		t.Error(out)
	}
	os.WriteFile(ana.list, []byte("Ana\tana@example.test\n"), 0o644)
	run(ana, "sync")
	if _, err := os.Stat(filepath.Join(ana.home, "git.example.test/charts")); err == nil {
		t.Error("a repository that the team no longer has stays")
	}
	git(at(ana), "worktree", "remove", "--force", copy)
	run(ana, "sync")
	if _, err := os.Stat(at(ana)); err == nil {
		t.Error("it is not looked at again once nothing is left to publish")
	}
	if out, ok := run(ana, "open", dir); ok {
		t.Error("made a copy of something else:", out)
	}
}

func TestTeamRepos(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, do := context.Background(), asker(t, a)
	ana, bruno, carla := person("ana"), person("bruno"), person("carla")
	team, err := a.q.CreateGroup(ctx, "Tide")
	if err != nil {
		t.Fatal(err)
	}
	for p, lead := range map[int64]bool{ana.ID: true, bruno.ID: false} {
		if _, err := a.pool.Exec(ctx, "insert into group_members (group_id, user_id, editor) values ($1, $2, $3)", team.ID, p, lead); err != nil {
			t.Fatal(err)
		}
	}
	at := "/company/teams/" + itoa(team.ID) + "/repos"
	do(bruno, 403, "POST", at, `{"urls":["github.com/tides/tables"]}`)
	do(ana, 200, "POST", at, `{"urls":["github.com/tides/tables","https://git.example.test/tides/charts.git","https://github.com/tides/tables.git"]}`)
	do(ana, 400, "POST", at, `{"urls":["https://git.example.test/$(id)/x"]}`)
	do(carla, 404, "GET", at, "")
	list := func() (out []repoView) {
		json.Unmarshal([]byte(do(bruno, 200, "GET", at, "")), &out)
		return out
	}
	repos := list()
	if len(repos) != 2 || repos[0].Name != "charts" || !repos[0].Connect {
		t.Fatalf("%+v", repos)
	}
	many := []string{}
	for i := range maxTeamRepos {
		many = append(many, fmt.Sprintf(`"github.com/tides/%d"`, i))
	}
	do(ana, 409, "POST", at, `{"urls":[`+strings.Join(many, ",")+`]}`)

	// While one keeps what the team decides, the team has no new notes. The old ones stay, and can be corrected.
	note := func(want int) string {
		return do(bruno, want, "POST", "/company/notes", `{"groupId":`+itoa(team.ID)+`,"text":"High tide is at nine"}`)
	}
	old := note(200)
	one := at + "/" + itoa(repos[0].ID)
	do(bruno, 403, "PATCH", one, `{"decisions":true}`)
	do(ana, 200, "PATCH", at+"/"+itoa(repos[1].ID), `{"decisions":true}`)
	do(ana, 200, "PATCH", one, `{"decisions":true}`)
	if now := list(); !now[0].Decisions || now[1].Decisions {
		t.Errorf("not only the last one: %+v", now)
	}
	note(409)
	do(bruno, 200, "PUT", "/company/notes/"+old, `{"text":"High tide is at ten"}`)
	teams, err := a.q.UserGroups(ctx, bruno.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.remember(ctx, bruno, teams, "High tide is at nine", "Tide"); err == nil || !strings.Contains(err.Error(), repoFolder+"/git.example.test/tides/charts") {
		t.Error("the assistant is not told where it goes:", err)
	}
	do(bruno, 403, "DELETE", one, "")
	do(ana, 200, "DELETE", one, "")
	note(200)

	if err := a.envs.WriteCatalog(ctx, bruno.ID); err != nil {
		t.Fatal(err)
	}
	if raw, _ := os.ReadFile(filepath.Join(a.SharedDir, itoa(bruno.ID), "catalog/repos")); string(raw) != "bruno\tbruno@example.test\nhttps://github.com/tides/tables\tgithub.com/tides/tables\n" {
		t.Errorf("%q", raw)
	}
}

func TestRepoAddress(t *testing.T) {
	for text, want := range map[string]string{
		"https://GitHub.com/tides/tables.git":                          "https://github.com/tides/tables",
		"github.com/tides/tables/tree/main/docs?tab=x":                 "https://github.com/tides/tables",
		"git@git.example.test:lab/tides/tables.git":                    "https://git.example.test/lab/tides/tables",
		" https://git.example.test:8443/tides/tables/-/tree/main/a b ": "https://git.example.test:8443/tides/tables",
		"https://me:secret@git.example.test/tides/tables":              "https://git.example.test/tides/tables",
		"http://git.example.test/tides/tables":                         "https://git.example.test/tides/tables",
		"https://github.com/tides":                                     "",
		"https://git.example.test/../../etc/x":                         "",
		"https://git.example.test/tides/-x":                            "",
		"https://git.example.test/tides/a%20b":                         "",
		"https://git.example.test/tides/a\tb":                          "",
	} {
		if got, err := repoAddress(text); got != want || (err == nil) != (want != "") {
			t.Errorf("%q: %q %v", text, got, err)
		}
	}
}

func TestRepoRules(t *testing.T) {
	one := db.TeamReposForRow{Url: "https://git.example.test:8443/tides/tables", Team: "Tide"}
	if out := repoRules([]db.TeamReposForRow{one}); !strings.Contains(out, "/home/node/repos/git.example.test-8443/tides/tables, of the team Tide") || strings.Contains(out, "decisions/") {
		t.Error(out)
	}
	one.Decisions = true
	if out := repoRules([]db.TeamReposForRow{one}); !strings.Contains(out, "decisions/") {
		t.Error("it does not say where decisions go")
	}
	if got := string(repoList(db.User{Name: "Ana\tB\nC", Email: "ana@example.test"}, []db.TeamReposForRow{one, one})); got != "Ana B C\tana@example.test\nhttps://git.example.test:8443/tides/tables\tgit.example.test-8443/tides/tables\n" {
		t.Errorf("%q", got)
	}
	if got := foldersOf([]db.UserGroupsRow{{ID: 1, Name: "a-b"}, {ID: 2, Name: "a-b 3"}, {ID: 3, Name: "a/b"}}); got[2] == got[3] {
		t.Error("two teams in one folder:", got)
	}
	if got := places([]db.UserGroupsRow{{Name: "Tide", Decisions: one.Url}, {Name: "Moon"}}); strings.Join(got, ",") != "Moon,"+wholeCompany {
		t.Error(got)
	}
}

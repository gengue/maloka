package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestAFileNeverTakesTheNameOfAnother(t *testing.T) {
	dir := t.TempDir()
	os.Mkdir(filepath.Join(dir, "taken"), 0o755)
	os.Symlink("nowhere", filepath.Join(dir, "link"))
	for i, c := range [][3]string{
		{"in/a b", ".txt", "in/a b.txt"}, {"in/a b", ".txt", "in/a b (2).txt"}, {"in/a b", ".txt", "in/a b (3).txt"},
		{"taken", "", "taken (2)"}, {"link", "", "link (2)"}, {"-n", "", "-n"},
	} {
		text := string(rune('0' + i))
		os.WriteFile(filepath.Join(dir, ".sent"), []byte(text), 0o600)
		run := exec.Command("sh", "-c", freeName, "sh", ".sent", c[0], c[1])
		run.Dir = dir
		got, err := run.Output()
		if raw, _ := os.ReadFile(filepath.Join(dir, c[2])); err != nil || string(got) != c[2] || string(raw) != text {
			t.Errorf("%q: %q %v %q", c, got, err, raw)
		}
	}
	if raw, _ := os.ReadFile(filepath.Join(dir, "in/a b.txt")); string(raw) != "0" {
		t.Errorf("the first one was replaced: %q", raw)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, ".sent")); left != nil {
		t.Error("something stayed behind")
	}
}

type straight struct{ http.Handler }

func (s straight) RoundTrip(r *http.Request) (*http.Response, error) {
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w.Result(), nil
}

func TestAFolderIsTheSameOnTheOtherServer(t *testing.T) {
	here, there := t.TempDir(), t.TempDir()
	far := remoteShelf{&http.Client{Transport: straight{workerRoutes(localShelf{dir: there})}}}
	write := func(name, text string, mode os.FileMode) {
		t.Helper()
		at := filepath.Join(here, "7/catalog", name)
		os.MkdirAll(filepath.Dir(at), 0o755)
		if err := os.WriteFile(at, []byte(text), mode); err != nil {
			t.Fatal(err)
		}
	}
	send := func() {
		t.Helper()
		if err := far.send(context.Background(), here, "7/catalog"); err != nil {
			t.Fatal(err)
		}
	}
	read := func(name string) string {
		raw, _ := os.ReadFile(filepath.Join(there, "7/catalog", name))
		return string(raw)
	}
	inode := func(name string) os.FileInfo {
		info, err := os.Stat(filepath.Join(there, "7/catalog", name))
		if err != nil {
			t.Fatal(err)
		}
		return info
	}
	write("opencode.json", "one", 0o644)
	write("skills/a/SKILL.md", "a", 0o644)
	write("profile.d/programs.sh", "p", 0o644)
	write("bin/tool", "v1", 0o755)
	os.MkdirAll(filepath.Join(there, "7/handoff"), 0o755)
	os.WriteFile(filepath.Join(there, "7/handoff/token"), []byte("secret"), 0o600)
	send()
	if read("opencode.json") != "one" || read("skills/a/SKILL.md") != "a" || read("bin/tool") != "v1" || inode("bin/tool").Mode().Perm() != 0o755 {
		t.Fatal("not everything arrived")
	}
	settings, tool, mounted := inode("opencode.json"), inode("bin/tool"), inode("profile.d")
	time.Sleep(5 * time.Millisecond)
	write("opencode.json", "two", 0o644)
	os.Remove(filepath.Join(here, "7/catalog/bin/tool")) // our own is changed whole too
	write("bin/tool", "v2", 0o755)
	os.RemoveAll(filepath.Join(here, "7/catalog/skills/a"))
	os.Remove(filepath.Join(here, "7/catalog/profile.d/programs.sh"))
	send()
	if read("opencode.json") != "two" || read("bin/tool") != "v2" || read("skills/a/SKILL.md") != "" || read("profile.d/programs.sh") != "" {
		t.Error("not equal after a change")
	}
	if !os.SameFile(settings, inode("opencode.json")) {
		t.Error("a running OpenCode would not notice its new settings")
	}
	if os.SameFile(tool, inode("bin/tool")) {
		t.Error("a program was changed while someone may be starting it")
	}
	if !os.SameFile(mounted, inode("profile.d")) {
		t.Error("containers have this folder in front of them")
	}
	if raw, _ := os.ReadFile(filepath.Join(there, "7/handoff/token")); string(raw) != "secret" {
		t.Error("it touched what the environment wrote")
	}
	if got := far.token(context.Background(), 7, "token"); got != "secret" {
		t.Error(got)
	}
	os.WriteFile(filepath.Join(there, "other"), []byte("of someone else"), 0o600)
	os.Symlink("../../other", filepath.Join(there, "7/handoff/reads"))
	if got := far.token(context.Background(), 7, "reads"); got != "" {
		t.Error("followed a link:", got)
	}
	if _, err := compare(there, []paper{{Path: "../x"}}); err == nil {
		t.Error("a name led outside")
	}
	if err := far.remove(context.Background(), 7); err != nil || read("opencode.json") != "" {
		t.Error(err)
	}
}

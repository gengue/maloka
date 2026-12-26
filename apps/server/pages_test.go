package main

import (
	"archive/tar"
	"bytes"
	"strings"
	"testing"
	"time"
)

func folder(files ...string) []byte {
	var out bytes.Buffer
	t := tar.NewWriter(&out)
	for _, name := range files {
		t.WriteHeader(&tar.Header{Name: name, Typeflag: tar.TypeReg, Size: 1, Mode: 0o644})
		t.Write([]byte("x"))
	}
	t.WriteHeader(&tar.Header{Name: "link.html", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"})
	t.Close()
	return out.Bytes()
}

func TestPageFiles(t *testing.T) {
	files, err := pageFiles(folder("./index.html", "./css/a.css", "./.env", "./.git/config", "../out.html"))
	if err != nil || len(files) != 2 || files["css/a.css"] == nil {
		t.Fatal(files, err)
	}
	for _, names := range [][]string{{"a.html"}, {"index.html", "/etc/out"}} {
		if files, err := pageFiles(folder(names...)); err == nil {
			t.Error("accepted", names, files)
		}
	}
	if files, err := pageFiles([]byte("\ufeff <!doctype html>")); err != nil || len(files) != 1 {
		t.Error(files, err)
	}
}

func TestPageProblems(t *testing.T) {
	bad := pageProblems(map[string][]byte{"index.html": []byte(`<script src="https://cdn.test/a.js"></script><a href="https://b.test">b</a>`), "a.js": []byte(`localStorage.x = await fetch("https://api.test")`)})
	if len(bad) != 4 {
		t.Error(strings.Join(bad, "\n"))
	}
	if good := pageProblems(map[string][]byte{"index.html": []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg><script src="a.js"></script><a href="two.html">2</a>`)}); len(good) != 0 {
		t.Error(good)
	}
}

func TestTicket(t *testing.T) {
	a := &App{Config: Config{Secret: strings.Repeat("s", 32)}}
	good := a.ticket("p", 3, 7, time.Now().Add(time.Minute))
	if version, viewer, ok := a.readTicket("p", good); !ok || version != 3 || viewer != 7 {
		t.Error("a good ticket is refused")
	}
	for _, bad := range []string{"", "1.2.3", good + "x", strings.Replace(good, "3.7.", "4.7.", 1), a.ticket("p", 3, 7, time.Now().Add(-time.Second)), a.ticket("other", 3, 7, time.Now().Add(time.Minute))} {
		if _, _, ok := a.readTicket("p", bad); ok {
			t.Error("accepted", bad)
		}
	}
}

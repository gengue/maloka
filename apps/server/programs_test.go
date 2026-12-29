package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"platform/db"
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

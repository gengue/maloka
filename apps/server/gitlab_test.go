package main

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"context"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"net"
	"net/http"
	"net/http/cgi"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"platform/db"
)

// fakeGitLab has one project, tides/tables, that only those who sign in see. Its git is the real one.
func fakeGitLab(t *testing.T) (site string) {
	repos := t.TempDir()
	git := func(args ...string) string {
		out, err := exec.Command("git", args...).CombinedOutput()
		if err != nil {
			t.Fatal(args, err, string(out))
		}
		return strings.TrimSpace(string(out))
	}
	git("init", "-q", "--bare", "-b", "main", filepath.Join(repos, "tides/tables.git"))
	git("-C", filepath.Join(repos, "tides/tables.git"), "config", "http.receivepack", "true")
	keys := map[string]string{} // whose each one is
	who := func(r *http.Request) string {
		if _, key, ok := r.BasicAuth(); ok {
			return keys[key]
		}
		return keys[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")] // not PRIVATE-TOKEN: GitLab takes no sign-in there
	}
	m := http.NewServeMux()
	m.HandleFunc("GET /oauth/authorize", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("client_id") != "app-id" || q.Get("scope") != "api write_repository" || q.Get("code_challenge") == "" {
			http.Error(w, "wrong application", http.StatusBadRequest)
			return
		}
		http.Redirect(w, r, q.Get("redirect_uri")+"?"+url.Values{"state": {q.Get("state")}, "code": {"code-of-" + r.Header.Get("X-As")}}.Encode(), http.StatusFound)
	})
	m.HandleFunc("POST /oauth/token", func(w http.ResponseWriter, r *http.Request) {
		if id, secret, _ := r.BasicAuth(); id != "app-id" || secret != "app-secret" {
			say(w, http.StatusUnauthorized, `{"error":"invalid_client"}`)
			return
		}
		name := strings.TrimPrefix(r.FormValue("code"), "code-of-")
		key := "gitlab-key-of-" + name
		keys[key] = name
		say(w, http.StatusOK, fmt.Sprintf(`{"access_token":%q,"refresh_token":"renew-%s","token_type":"Bearer","expires_in":7200}`, key, name))
	})
	m.HandleFunc("GET /api/v4/user", func(w http.ResponseWriter, r *http.Request) {
		if who(r) == "" {
			say(w, http.StatusUnauthorized, `{"message":"401 Unauthorized"}`)
			return
		}
		say(w, http.StatusOK, fmt.Sprintf(`{"id":1,"username":%q}`, who(r)))
	})
	m.HandleFunc("GET /api/v4/projects", func(w http.ResponseWriter, r *http.Request) {
		if who(r) == "" {
			say(w, http.StatusUnauthorized, "{}")
			return
		}
		say(w, http.StatusOK, `[{"path_with_namespace":"tides/tables","web_url":"https://git.localhost/tides/tables"}]`)
	})
	m.HandleFunc("GET /api/v4/projects/{project}/repository/archive.tar.gz", func(w http.ResponseWriter, r *http.Request) {
		if r.PathValue("project") == "tides/moved" {
			http.Redirect(w, r, "/api/v4/projects/tides%2Ftables/repository/archive.tar.gz?sha=main", http.StatusFound)
			return
		}
		if who(r) == "" || r.PathValue("project") != "tides/tables" || r.FormValue("sha") != "main" {
			http.NotFound(w, r)
			return
		}
		packed := gzip.NewWriter(w)
		files := tar.NewWriter(packed)
		for name, text := range map[string]string{"skills/tide/SKILL.md": "---\nname: Tide\n---\nLook it up.", "other/SKILL.md": "---\nname: Other\n---\nNo."} {
			files.WriteHeader(&tar.Header{Name: "tables-main-123/" + name, Mode: 0o644, Size: int64(len(text)), Typeflag: tar.TypeReg})
			files.Write([]byte(text))
		}
		files.Close()
		packed.Close()
	})
	m.HandleFunc("/tides/", func(w http.ResponseWriter, r *http.Request) {
		if who(r) == "" {
			w.Header().Set("Www-Authenticate", `Basic realm="GitLab"`)
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		(&cgi.Handler{Path: filepath.Join(git("--exec-path"), "git-http-backend"), Env: []string{"GIT_PROJECT_ROOT=" + repos, "GIT_HTTP_EXPORT_ALL=1", "REMOTE_USER=" + who(r)}}).ServeHTTP(w, r)
	})
	const name = "git.localhost" // glab uses no proxy for localhost
	at := "127.0.0.1" + strings.TrimPrefix(serveTLS(t, name, m.ServeHTTP), "https://"+name)
	way := http.DefaultTransport.(*http.Transport)
	dial := way.DialContext
	t.Cleanup(func() { way.DialContext = dial })
	way.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		if address == name+":443" {
			address = at
		}
		return dial(ctx, network, address)
	}
	return "https://" + name
}

func say(w http.ResponseWriter, status int, text string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	fmt.Fprint(w, text)
}

type as struct{ name string }

func (p as) RoundTrip(r *http.Request) (*http.Response, error) {
	r.Header.Set("X-As", p.name)
	return http.DefaultTransport.RoundTrip(r)
}

// eager sends its first words to the proxy and to the site at once.
type eager struct {
	net.Conn
	ask  string
	read *bufio.Reader
}

func (c *eager) Write(p []byte) (int, error) {
	_, err := c.Conn.Write(append([]byte(c.ask), p...))
	c.ask = ""
	return len(p), err
}

func (c *eager) Read(p []byte) (int, error) {
	if c.read == nil {
		c.read = bufio.NewReader(c.Conn)
		if res, err := http.ReadResponse(c.read, &http.Request{Method: "CONNECT"}); err != nil || res.StatusCode != http.StatusOK {
			return 0, fmt.Errorf("%v %v", res, err)
		}
	}
	return c.read.Read(p)
}

func checkGitLab(t *testing.T, a *App, ana, bruno *tester) {
	site := fakeGitLab(t)
	list, err := a.definitions()
	if err != nil {
		t.Fatal(err)
	}
	at := slices.IndexFunc(list, func(d Definition) bool { return d.Env == gitLabToken })
	in := map[string]any{"kind": "cli", "title": list[at].Name, "url": site, "access": list[at].SignIn, "env": gitLabToken}
	entry := list[at].OAuth
	in["entry"] = entry
	if status, _ := ana.do(t, "POST", "/company/admin/connectors", in); status != 422 {
		t.Error("without an application:", status)
	}
	entry.ClientID, entry.ClientSecret = "app-id", "app-secret"
	in["entry"] = entry
	if status, out := ana.do(t, "POST", "/company/admin/connectors", in); status/100 != 2 {
		t.Fatal(status, string(out))
	}
	client := *bruno.client
	client.Transport = as{"bruno"}
	person := *bruno
	person.client = &client
	person.signIn(t, list[at].Name)

	home := t.TempDir()
	_, trust := trustFile(t, a)
	run := func(p *tester, name string, args ...string) (string, error) {
		cmd := exec.Command(name, args...)
		cmd.Dir = home
		cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + home, "GLAB_CONFIG_DIR=" + home, "GIT_CONFIG_NOSYSTEM=1", "GIT_TERMINAL_PROMPT=0",
			"HTTPS_PROXY=http://env:" + p.pass + "@" + egressAt, "NO_PROXY="}
		for _, one := range cliEnv(must(a.q.ConnectorsFor(context.Background(), p.id))) {
			cmd.Env = append(cmd.Env, strings.Replace(one, "/catalog/ca.pem", trust, 1))
		}
		out, err := cmd.CombinedOutput()
		if strings.Contains(string(out)+strings.Join(cmd.Env, " "), "gitlab-key-of") {
			t.Error("the key is inside:", string(out))
		}
		return string(out), err
	}
	must := func(args ...string) string {
		t.Helper()
		out, err := run(bruno, "git", args...)
		if err != nil {
			t.Fatal(args, err, out)
		}
		return out
	}
	// Also with the address for SSH, which is what many copy.
	host := strings.TrimPrefix(site, "https://")
	must("clone", "-q", "ssh://git@git.localhost/tides/tables.git", "one")
	must("-C", "one", "-c", "user.name=B", "-c", "user.email=b@example.test", "commit", "-q", "--allow-empty", "-m", "High tide")
	must("-C", "one", "push", "-q", "origin", "HEAD:main")
	must("clone", "-q", site+"/tides/tables.git", "two")
	if out := must("-C", "two", "log", "--format=%s"); !strings.Contains(out, "High tide") {
		t.Error(out)
	}
	if out, err := run(ana, "git", "ls-remote", site+"/tides/tables.git"); err == nil {
		t.Error("someone who did not connect it got in:", out)
	}
	if out, _ := run(bruno, "git", "ls-remote", "git@ssh.elsewhere.test:tides/tables.git"); !strings.Contains(out, "Permission denied (publickey)") {
		t.Error("T3 Code would not try https:", out)
	}
	if _, err := exec.LookPath("glab"); err == nil && runtime.GOOS == "linux" { // on a Mac it does not trust the test's authority
		if out, err := run(bruno, "glab", "config", "set", "--host", host, "token", standIn(gitLabToken)); err != nil { // as start.sh does
			t.Error(err, out)
		}
		if out, err := run(bruno, "glab", "auth", "status", "--hostname", host); err != nil || !strings.Contains(out, "bruno") {
			t.Error(err, out)
		}
		if out, err := run(bruno, "glab", "api", "user"); err != nil || !strings.Contains(out, `"bruno"`) {
			t.Error(err, out)
		}
	}

	// A program may start TLS before it has our answer.
	to, err := net.Dial("tcp", egressAt)
	if err != nil {
		t.Fatal(err)
	}
	defer to.Close()
	first := &eager{Conn: to, ask: "CONNECT " + host + ":443 HTTP/1.1\r\nHost: " + host + ":443\r\nProxy-Authorization: Basic " + base64.StdEncoding.EncodeToString([]byte("env:"+bruno.pass)) + "\r\n\r\n"}
	if err := tls.Client(first, &tls.Config{InsecureSkipVerify: true}).Handshake(); err != nil {
		t.Error(err)
	}

	find := func(p *tester, address string) (int, string) {
		status, out := p.do(t, "POST", "/company/catalog/found?from="+url.QueryEscape(address), nil)
		return status, string(out)
	}
	if status, out := find(bruno, site+"/tides/tables/-/tree/main/skills"); status != 200 || !strings.Contains(out, `"Tide"`) || strings.Contains(out, `"Other"`) {
		t.Error(status, out)
	}
	if status, _ := find(bruno, site+"/tides/moved/-/tree/main/skills"); status != 400 {
		t.Error("followed it elsewhere:", status)
	}
	for p, want := range map[*tester]string{bruno: `{"connected":true,"found":[{"url":"https://git.localhost/tides/tables","name":"tides/tables"}]}`, ana: `{"connected":false,"found":[]}`} {
		if _, out := p.do(t, "GET", "/company/repos?find=Table", nil); strings.TrimSpace(string(out)) != want {
			t.Error(p.name, "finds", string(out))
		}
	}
	if status, _ := find(ana, site+"/tides/tables/-/tree/main/skills"); status != 400 {
		t.Error("read a GitLab that she did not connect:", status)
	}
}

func TestGitEnv(t *testing.T) {
	one := func(address string) db.ConnectorsForRow {
		return db.ConnectorsForRow{Kind: "cli", Ready: true, Env: gitLabToken, Url: address}
	}
	out := gitEnv([]db.ConnectorsForRow{one("https://git.example.test/lab/"), one("https://gitlab.com")})
	for _, want := range []string{"GITLAB_HOST=git.example.test", "GITLAB_SITES=git.example.test/lab gitlab.com", "GIT_CONFIG_KEY_0=http.https://git.example.test/lab/.extraHeader", "GIT_CONFIG_KEY_3=http.https://gitlab.com/.extraHeader", "GIT_CONFIG_COUNT=6"} {
		if !slices.Contains(out, want) {
			t.Error("missing", want, "in", out)
		}
	}
	gh := db.ConnectorsForRow{Kind: "cli", Ready: true, Env: gitHubToken, Url: "https://api.github.com"}
	out = gitEnv([]db.ConnectorsForRow{gh, one("https://gitlab.com")})
	for _, want := range []string{"GIT_CONFIG_KEY_0=http.https://github.com/.extraHeader", "GIT_CONFIG_VALUE_1=git@github.com:", "GIT_CONFIG_KEY_3=http.https://gitlab.com/.extraHeader", "GIT_CONFIG_COUNT=6"} {
		if !slices.Contains(out, want) {
			t.Error("missing", want, "in", out)
		}
	}
	for address, want := range map[string]bool{"https://github.com/tides/tables.git/info/refs": true, "https://api.github.com/user": true, "https://gist.github.com/x": false, "https://github.com.example.test/x": false} {
		if at, _ := url.Parse(address); getsKey(gh, &url.URL{Scheme: "https", Host: at.Host + ":443", Path: at.Path}) != want {
			t.Error("the key for", address, "is not", want)
		}
	}
}

package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"platform/db"
	"platform/internal/t3"

	"golang.org/x/oauth2"
)

func testCert(t *testing.T, name string) (tls.Certificate, *x509.Certificate) {
	other := &App{Config: Config{Secret: "another authority", Product: "Test"}}
	cert, err := other.certFor(name)
	if err != nil {
		t.Fatal(err)
	}
	ca, _, _ := other.authority()
	return cert, ca
}

func trustFile(t *testing.T, a *App) (word, path string) {
	ca, _, err := a.authority()
	if err != nil {
		t.Fatal(err)
	}
	return standIn("TOOL_TOKEN"), pemFile(t, ca)
}

func allowSoon(yes bool) {
	tooSoon = time.Minute
	if yes {
		tooSoon = 0
	}
}

func standInAssistant(a *App, asked chan string) {
	a.asks = func(_ context.Context, _ db.User, _ bool, q t3.Question) (string, error) {
		asked <- q.Text
		return "ok", nil
	}
}

// Where the system reads who we are by itself, we do not register. That needs an https address.
func TestDocument(t *testing.T) {
	m := http.NewServeMux()
	server := httptest.NewServer(m)
	defer server.Close()
	m.HandleFunc("/.well-known/oauth-authorization-server", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"issuer":%q,"authorization_endpoint":"%[1]s/a","token_endpoint":"%[1]s/t","registration_endpoint":"%[1]s/r","code_challenge_methods_supported":["S256"],"client_id_metadata_document_supported":true}`, server.URL)
	})
	registered := 0
	m.HandleFunc("/r", func(w http.ResponseWriter, _ *http.Request) {
		registered++
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		fmt.Fprint(w, `{"client_id":"given"}`)
	})
	d, err := findDoor(t.Context(), http.DefaultClient, server.URL+"/mcp", "https://app.test", "Workspace", Entry{})
	if err != nil || registered != 0 || d.ClientID != "https://app.test/connected/application.json" || clientDocument("https://app.test", "Workspace")["client_id"] != d.ClientID {
		t.Fatal(d, err)
	}
	d, err = findDoor(t.Context(), http.DefaultClient, server.URL+"/mcp", "https://app.test", "Workspace", Entry{Register: true})
	if err != nil || registered != 1 || d.ClientID != "given" {
		t.Fatal("a service that refuses the document was not registered with", d, err)
	}
}

func TestIssuer(t *testing.T) {
	for _, one := range []struct {
		says bool
		iss  string
		want bool
	}{{true, "https://a", true}, {true, "", false}, {true, "https://b", false}, {false, "", true}, {false, "https://b", false}} {
		if got := (Door{Issuer: "https://a", NamesIssuer: one.says}).comesFrom(url.Values{"iss": {one.iss}}); got != one.want {
			t.Error(one, got)
		}
	}
}

// The key disappears wherever the network cuts it.
func TestHide(t *testing.T) {
	const key = "Bearer abcdefgh12345678"
	text := "x abcdefgh12345678 y " + base64.StdEncoding.EncodeToString([]byte("abcdefgh12345678")) + " abcdefgh1234 z"
	for cut := range len(text) {
		in, out := io.Pipe()
		go func() { out.Write([]byte(text[:cut])); out.Write([]byte(text[cut:])); out.Close() }()
		res := &http.Response{Header: http.Header{"X-Was": {key}}, Body: in}
		if err := hide(res, key); err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(res.Body)
		if err != nil || string(got) != "x [hidden] y [hidden] abcdefgh1234 z" || strings.Contains(res.Header.Get("X-Was"), "abc") {
			t.Fatalf("%d: %s %v %v", cut, got, res.Header, err)
		}
	}
	if hide(&http.Response{Header: http.Header{"Content-Encoding": {"gzip"}}, Body: http.NoBody}, key) == nil {
		t.Error("passed on what it could not read")
	}
}

func TestDefinitions(t *testing.T) {
	files, _ := known.ReadDir("connectors")
	for _, f := range files {
		raw, _ := known.ReadFile("connectors/" + f.Name())
		if d, err := readDefinition(raw); err != nil || len(d.About) > 300 || d.Category == "" {
			t.Error(f.Name(), d.Category, err)
		}
	}
	for _, wrong := range []string{"name: X", "name: X\nkind: mcp\naddress: https://x.test\nsign-in: key\nsecret: abc", "name: X\nkind: cli\naddress: https://x.test\nsign-in: key",
		"name: X\nkind: api\naddress: https://x.test\nsign-in: account",
		"name: X\nkind: mcp\naddress: https://{tenant}.x.test\nsign-in: account", "name: X\nkind: mcp\naddress: https://x.test\nsign-in: account\noauth: {issuer: \"https://x.test/{tenantid}\"}",
		"name: X\nkind: mcp\naddress: https://x.test\nsign-in: account\noauth: {authorize: https://x.test/a, token: https://x.test/%7Btenant%7D/t}",
		"name: X\nkind: mcp\naddress: https://x.test/%7btenant%7d\nsign-in: account"} {
		if _, err := readDefinition([]byte(wrong)); err == nil {
			t.Error("accepted:", wrong)
		}
	}
}

func TestCategories(t *testing.T) {
	dir := t.TempDir()
	os.Mkdir(filepath.Join(dir, "oops.yaml"), 0o700) // cannot be read, and hides nothing
	for name, text := range map[string]string{
		"gmail": "name: Gmail\ncategory: Ours\nkind: mcp\naddress: https://mail.test/mcp\nsign-in: open",
		"one":   "name: One\ncategory: First\nkind: mcp\naddress: https://both.test/one\nsign-in: open",
		"two":   "name: Two\ncategory: Second\nkind: mcp\naddress: https://both.test/two\nsign-in: open",
	} {
		os.WriteFile(filepath.Join(dir, name+".yaml"), []byte(text), 0o600)
	}
	all, err := (&App{Config: Config{ConnectionsDir: dir}}).definitions()
	if err != nil || len(all) < 40 {
		t.Fatal(len(all), err)
	}
	for _, one := range []struct{ address, family, name, want string }{
		{"https://elsewhere.test/mcp", "", "Notion", "Documents and files"},
		{"https://mcp.linear.app/sse", "", "Our issues", "Projects and tasks"},
		{"https://gmailmcp.googleapis.com/mcp/v1self", "Google Workspace", "Gmail", "Documents and files"}, // the family counts first
		{"https://both.test/two", "", "Renamed", "Second"},
		{"https://both.test/three", "", "Renamed", ""},
		{"https://elsewhere.test/mcp", "", "Our own", ""},
		{"", "", "", ""},
	} {
		if got := categoryOf(all, one.address, one.family, one.name); got != one.want {
			t.Errorf("%s %s: %q instead of %q", one.address, one.name, got, one.want)
		}
	}
}

// What a system says about itself can be as unfinished as what a person writes. Then nothing is kept, and we do not register.
func TestUnfinishedDiscovery(t *testing.T) {
	for _, wrong := range []string{"authorization_endpoint", "token_endpoint", "revocation_endpoint", "registration_endpoint", ""} {
		for _, place := range []string{"{tenant}", "%7Btenant%7D"} {
			registered := false
			m := http.NewServeMux()
			server := httptest.NewServer(m)
			m.HandleFunc("/.well-known/oauth-authorization-server", func(w http.ResponseWriter, _ *http.Request) {
				said := map[string]any{"issuer": server.URL, "code_challenge_methods_supported": []string{"S256"}}
				for _, name := range []string{"authorization_endpoint", "token_endpoint", "revocation_endpoint", "registration_endpoint"} {
					said[name] = server.URL + "/" + name
				}
				if wrong != "" {
					said[wrong] = server.URL + "/" + place + "/x"
				}
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(said)
			})
			m.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
				registered = registered || r.URL.Path != "/mcp" && r.Method == "POST"
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusCreated)
				fmt.Fprint(w, `{"client_id":"given"}`)
			})
			for _, id := range []string{"us", ""} {
				d, err := findDoor(t.Context(), http.DefaultClient, server.URL+"/mcp", "https://app.test", "Workspace", Entry{Issuer: server.URL, ClientID: id})
				if (err == nil) != (wrong == "") || wrong != "" && registered {
					t.Errorf("%s %s %q: %+v %v, registered: %t", wrong, place, id, d, err, registered)
				}
			}
			server.Close()
		}
	}
}

type transport func(*http.Request) (*http.Response, error)

func (t transport) RoundTrip(r *http.Request) (*http.Response, error) { return t(r) }

// Microsoft's sign-in is at an address with the company's tenant, which the administrator writes.
func TestTenant(t *testing.T) {
	raw, _ := known.ReadFile("connectors/microsoft-365.yaml")
	d, err := readDefinition(raw)
	if err != nil {
		t.Fatal(err)
	}
	a, site := &App{Config: Config{AppURL: "https://app.test"}}, &url.URL{Scheme: "https", Host: "x.test"}
	ask := func(entry Entry, tenant string) (Door, error) {
		entry.Tenant, entry.ClientID, entry.ClientSecret = tenant, "us", "secret"
		door, err := a.secretOf(t.Context(), http.DefaultClient, "x", "account", "", d.Address, entry.at(site))
		if err != nil {
			return Door{}, err
		}
		return door.(Door), nil
	}
	own := Entry{AuthURL: "/{tenant}/a", TokenURL: "/{tenant}/t"}
	for _, wrong := range []string{"", "common", " Organizations ", "consumers", "9188040d-6c67-4c5b-b112-36a304b66dad", "{tenant}", "a/b", "..", "a?b", "a#b", "a%2fb", "a b", "a@b", "ü.test"} {
		for _, entry := range []Entry{d.OAuth, own, {Issuer: "https://x.test/{tenant}"}} {
			var said problem
			if door, err := ask(entry, wrong); !errors.As(err, &said) || said.status != http.StatusBadRequest {
				t.Errorf("%q: %+v %v", wrong, door, err)
			}
		}
	}
	for _, sent := range []string{"https://x.test/%7Btenant%7D/t", "https://x.test/%7btenant%7d/t", "https://x.test/t?for=%7Btenant%7D", "/%7Btenant%7D/t"} {
		var said problem
		if door, err := ask(Entry{AuthURL: "https://x.test/a", TokenURL: sent}, "example.test"); !errors.As(err, &said) || said.status != http.StatusBadRequest {
			t.Errorf("%s: %+v %v", sent, door, err)
		}
	}
	if door, err := ask(own, "example.test"); err != nil || door.AuthURL != "https://x.test/example.test/a" || door.TokenURL != "https://x.test/example.test/t" {
		t.Error(door, err)
	}
	if door, err := ask(Entry{AuthURL: "/a?for={tenant}&b=c%20d", TokenURL: "/t"}, "example.test"); err != nil || door.AuthURL != "https://x.test/a?for=example.test&b=c%20d" {
		t.Error(door, err)
	}
	if _, err := readProgramFile([]byte("sign-in: account\nenv: X_TOKEN\nhosts: [https://x.test]\noauth: {authorize: \"https://x.test/{tenant}/a\", token: https://x.test/t}")); err == nil || !strings.Contains(err.Error(), "braces") {
		t.Error("a program with a tenant:", err)
	}

	door, err := ask(d.OAuth, " 31537af4-6d77-4bb9-a681-d2394888ea26 ")
	const base = "https://login.microsoftonline.com/31537af4-6d77-4bb9-a681-d2394888ea26/oauth2/v2.0/"
	if err != nil || door.AuthURL != base+"authorize" || door.TokenURL != base+"token" {
		t.Fatal(door, err)
	}
	// Microsoft refuses a "resource" together with scopes, and only gives a renewal key for offline_access.
	to, _ := url.Parse(door.config(a.AppURL).AuthCodeURL("s", door.extra()...))
	if to.Query().Has("resource") || to.Query().Get("scope") != "offline_access api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask" {
		t.Error(to)
	}
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		r.ParseForm()
		id, secret, _ := r.BasicAuth()
		if r.URL.String() != base+"token" || r.Form.Has("resource") || r.Form.Get("grant_type") != "refresh_token" || r.Form.Get("refresh_token") != "old" || id != "us" || secret != "secret" {
			t.Error(r.URL, r.Form, id)
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"application/json"}}, Request: r,
			Body: io.NopCloser(strings.NewReader(`{"access_token":"key","refresh_token":"new","token_type":"Bearer","expires_in":3600}`))}, nil
	})})
	if next, err := door.renew(ctx, &oauth2.Token{RefreshToken: "old"}); err != nil || next.AccessToken != "key" || next.RefreshToken != "new" {
		t.Error(next, err)
	}
}

func TestChosenConnections(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "a.yaml"), []byte("name: Notion\nkind: mcp\naddress: https://notes.example.test/mcp\nsign-in: account"), 0o600)
	os.WriteFile(filepath.Join(dir, "b.yaml"), []byte("name: Broken"), 0o600)
	w := httptest.NewRecorder()
	if err := (&App{Config: Config{ConnectionsDir: dir}}).knownConnectors(w, nil, db.User{}); err != nil {
		t.Fatal(err)
	}
	var list []Definition
	json.Unmarshal(w.Body.Bytes(), &list)
	same := 0
	for _, d := range list {
		if d.Name == "Notion" {
			same++
		}
	}
	if len(list) < 5 || !list[0].Chosen || list[0].Address != "https://notes.example.test/mcp" || same != 1 {
		t.Errorf("%+v", list)
	}
}

// What an administrator writes as the place to sign in stays as it is.
func TestOwnDropbox(t *testing.T) {
	const at = "https://www.dropbox.com/oauth2/authorize?token_access_type=online"
	door, err := findDoor(t.Context(), http.DefaultClient, "https://api.dropboxapi.com/2", "https://app.test", "Workspace", Entry{AuthURL: at, TokenURL: "https://api.dropboxapi.com/oauth2/token", ClientID: "us"})
	if err != nil || len(door.consent()) != 0 || door.AuthURL != at {
		t.Error(door, err)
	}
}

// The key is asked for one system, in all three requests, and for the permissions of the file and not those that the system names.
// What the systems say about themselves is a copy of what they said on 2026-12-29.
func TestAskedFor(t *testing.T) {
	for name, one := range map[string]struct{ resource, issuer, authorize, token, offline string }{
		"canva":   {"https://api.canva.com/connect/v1/mcp", "https://www.canva.com", "https://www.canva.com/api/oauth/authorize", "https://api.canva.com/auth/v1/oauth/token", ""},
		"dropbox": {"https://mcp.dropbox.com/mcp", "https://www.dropbox.com", "https://www.dropbox.com/oauth2/authorize", "https://api.dropboxapi.com/oauth2/token", "offline"},
	} {
		raw, _ := known.ReadFile("connectors/" + name + ".yaml")
		d, err := readDefinition(raw)
		if err != nil {
			t.Fatal(name, err)
		}
		asked := []url.Values{}
		client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
			res := &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"application/json"}}, Request: r}
			var says any
			switch {
			case r.URL.String() == one.resource:
				res.StatusCode = http.StatusUnauthorized
				res.Header.Set("Www-Authenticate", `Bearer resource_metadata="`+one.resource+`/about", scope="all of them"`)
			case r.URL.String() == one.resource+"/about":
				says = map[string]any{"resource": one.resource, "authorization_servers": []string{one.issuer}, "scopes_supported": []string{"all", "of", "them"}}
			case r.URL.String() == one.issuer+"/.well-known/oauth-authorization-server":
				says = map[string]any{"issuer": one.issuer, "authorization_endpoint": one.authorize, "token_endpoint": one.token, "response_types_supported": []string{"code"}, "code_challenge_methods_supported": []string{"S256"}}
			case r.URL.String() == one.token:
				r.ParseForm()
				asked = append(asked, r.PostForm)
				says = map[string]any{"access_token": "key", "refresh_token": "next", "token_type": "Bearer", "expires_in": 3600}
			default:
				res.StatusCode = http.StatusNotFound
			}
			body, _ := json.Marshal(says)
			res.Body = io.NopCloser(strings.NewReader(string(body)))
			return res, nil
		})}
		d.OAuth.ClientID, d.OAuth.ClientSecret = "us", "secret"
		door, err := findDoor(t.Context(), client, d.Address, "https://app.test", "Workspace", d.OAuth)
		if err != nil {
			t.Fatal(name, err)
		}
		to, _ := url.Parse(door.config("https://app.test").AuthCodeURL("s", append(door.extra(), door.consent()...)...))
		if to.Query().Get("scope") != strings.Join(d.OAuth.Scopes, " ") || to.Query().Get("token_access_type") != one.offline || !strings.HasPrefix(to.String(), one.authorize+"?") {
			t.Error(name, to)
		}
		ctx := context.WithValue(t.Context(), oauth2.HTTPClient, client)
		if _, err := door.config("https://app.test").Exchange(ctx, "code", door.extra()...); err != nil {
			t.Error(name, err)
		}
		if _, err := door.renew(ctx, &oauth2.Token{RefreshToken: "old"}); err != nil {
			t.Error(name, err)
		}
		if asked = append(asked, to.Query()); len(asked) != 3 {
			t.Fatal(name, asked)
		}
		for _, sent := range asked {
			if !slices.Equal(sent["resource"], []string{one.resource}) {
				t.Errorf("%s: %v", name, sent)
			}
		}
	}
}

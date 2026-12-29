package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"platform/db"
	"platform/internal/t3"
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
		if d, err := readDefinition(raw); err != nil || len(d.About) > 300 {
			t.Error(f.Name(), err)
		}
	}
	for _, wrong := range []string{"name: X", "name: X\nkind: mcp\naddress: https://x.test\nsign-in: key\nsecret: abc", "name: X\nkind: cli\naddress: https://x.test\nsign-in: key",
		"name: X\nkind: api\naddress: https://x.test\nsign-in: account"} {
		if _, err := readDefinition([]byte(wrong)); err == nil {
			t.Error("accepted:", wrong)
		}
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

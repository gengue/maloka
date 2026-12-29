package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"testing"

	"platform/db"

	"golang.org/x/oauth2"
)

// A person signs in to a connector that follows the MCP rules.
func TestDoor(t *testing.T) {
	var at string
	m := http.NewServeMux()
	say := func(v any) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(v)
		}
	}
	m.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Www-Authenticate", `Bearer resource_metadata="`+at+`/about", scope="read write"`)
		w.WriteHeader(http.StatusUnauthorized)
	})
	m.HandleFunc("/short", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Www-Authenticate", `Bearer resource_metadata="`+at+`/about-site"`)
		w.WriteHeader(http.StatusUnauthorized)
	})
	m.HandleFunc("/about-site", func(w http.ResponseWriter, r *http.Request) {
		say(map[string]any{"resource": at, "authorization_servers": []string{at + "/login"}})(w, r)
	})
	m.HandleFunc("/about", func(w http.ResponseWriter, r *http.Request) {
		say(map[string]any{"resource": at + "/mcp", "authorization_servers": []string{at + "/login"}, "scopes_supported": []string{"read"}})(w, r)
	})
	m.HandleFunc("/.well-known/oauth-authorization-server/login", func(w http.ResponseWriter, r *http.Request) {
		say(map[string]any{"issuer": at + "/login", "authorization_endpoint": at + "/authorize", "token_endpoint": at + "/token", "registration_endpoint": at + "/register",
			"response_types_supported": []string{"code"}, "code_challenge_methods_supported": []string{"S256"}, "token_endpoint_auth_methods_supported": []string{"none"}})(w, r)
	})
	m.HandleFunc("/register", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			RedirectURIs []string `json:"redirect_uris"`
		}
		json.NewDecoder(r.Body).Decode(&in)
		if len(in.RedirectURIs) != 1 || in.RedirectURIs[0] != "http://app.test/connected" {
			t.Errorf("redirect: %v", in.RedirectURIs)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(map[string]any{"client_id": "us", "redirect_uris": in.RedirectURIs, "token_endpoint_auth_method": "none"})
	})
	m.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.Form.Get("client_id") != "us" || (r.Form.Get("grant_type") == "authorization_code" && r.Form.Get("code_verifier") == "") {
			t.Errorf("token: %v", r.Form)
		}
		say(map[string]any{"access_token": "by " + r.Form.Get("grant_type"), "refresh_token": "again", "token_type": "Bearer", "expires_in": 1})(w, r)
	})
	server := httptest.NewServer(m)
	defer server.Close()
	at = server.URL

	door, err := findDoor(context.Background(), http.DefaultClient, at+"/mcp", "http://app.test", "Workspace", Entry{})
	if err != nil {
		t.Fatal(err)
	}
	if door.ClientID != "us" || door.Resource != at+"/mcp" || len(door.Scopes) != 2 {
		t.Fatalf("%+v", door)
	}
	// It calls itself something else than its address, which we only take if the file says so, and only on the same site.
	for _, called := range []string{"", at + "/", at + "/mcp?read-only=true", "https://else.test/mcp"} {
		if door, err := findDoor(context.Background(), http.DefaultClient, at+"/mcp?read-only=true", "http://app.test", "Workspace", Entry{Resource: called}); err == nil {
			t.Errorf("%q: %+v", called, door)
		}
	}
	// It may call itself by its site alone, unless the file says something else, even if that is its address.
	for _, called := range []string{"", at + "/short"} {
		if door, err := findDoor(context.Background(), http.DefaultClient, at+"/short", "http://app.test", "Workspace", Entry{Resource: called}); (err == nil) != (called == "") {
			t.Errorf("%q: %+v %v", called, door, err)
		}
	}
	// Our scopes count more than those it names.
	door, err = findDoor(context.Background(), http.DefaultClient, at+"/mcp?read-only=true", "http://app.test", "Workspace", Entry{Resource: at + "/mcp", Scopes: []string{"read"}})
	if err != nil || door.Resource != at+"/mcp" || door.Issuer != at+"/login" || !slices.Equal(door.Scopes, []string{"read"}) {
		t.Fatalf("%+v %v", door, err)
	}
	config := door.config("http://app.test")
	to, _ := url.Parse(config.AuthCodeURL("s"))
	if to.Path != "/authorize" || to.Query().Get("scope") != "read" {
		t.Fatal(to)
	}
	token, err := config.Exchange(context.Background(), "code", oauth2.VerifierOption("v"))
	if err != nil || token.AccessToken != "by authorization_code" {
		t.Fatal(token, err)
	}
}

// What the company's connector read inside its network is not for a person's own with the same address.
func TestDescriptionStaysInside(t *testing.T) {
	inside := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte(`{"paths":{"/things":{"get":{"summary":"List things"}}}}`))
	}))
	defer inside.Close()
	if calls, err := descriptionOf(t.Context(), db.ConnectorsForRow{Spec: inside.URL}); err != nil || len(calls) != 1 {
		t.Fatal(err, calls)
	}
	someone := int64(1)
	if calls, err := descriptionOf(t.Context(), db.ConnectorsForRow{Spec: inside.URL, OwnerID: &someone}); err == nil {
		t.Error("a person's own connector read", calls)
	}
}

func TestSeal(t *testing.T) {
	a := &App{Config: Config{Secret: "one"}}
	var out string
	if err := a.unseal(a.seal("key", ofPerson(1, 2)), ofPerson(1, 2), &out); err != nil || out != "key" {
		t.Fatal(out, err)
	}
	if a.unseal(a.seal("key", ofPerson(1, 2)), ofPerson(1, 3), &out) == nil {
		t.Fatal("another person's key opened")
	}
	if (&App{Config: Config{Secret: "two"}}).unseal(a.seal("key", "x"), "x", &out) == nil {
		t.Fatal("opened with another secret")
	}
}

// The service that ends a sign-in may say to go on somewhere else. The keys are not for that place.
func TestEndingASignInStaysThere(t *testing.T) {
	asked, elsewhere := 0, 0
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { elsewhere++ }))
	defer other.Close()
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		http.Redirect(w, r, other.URL, http.StatusTemporaryRedirect)
	}))
	defer service.Close()
	a, who := &App{Config: Config{Secret: "secret"}}, int64(2)
	c := db.Connector{ID: 1, Secret: a.seal(Door{RevokeURL: service.URL, ClientID: "id", ClientSecret: "s"}, ofCompany(1))}
	a.leave(context.Background(), c, &who, a.seal(signedInAs{Token: oauth2.Token{RefreshToken: "r"}}, ofHolder(1, &who)))
	if asked != 1 || elsewhere != 0 {
		t.Error("asked there, and elsewhere:", asked, elsewhere)
	}
}

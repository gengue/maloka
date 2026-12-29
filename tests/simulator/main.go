// Stand-ins for other companies' systems: an OAuth 2.1 provider with refresh token rotation, MCP servers and a REST API.
// Everything here is invented. It counts what it is asked, so tests can see refreshes, replays and leaks.
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Each way of becoming a client has its own issuer: /dcr and /manual (an app made by hand).
var (
	base    = env("BASE", "http://sim.test:49200")
	ttl, _  = strconv.Atoi(env("TTL", "3600"))
	clients = map[string]client{"manual-app": {Secret: "manual-app-secret", Way: "manual"}}
	codes   = map[string]*grant{}
	access  = map[string]*grant{}
	refresh = map[string]*grant{}
	count   = map[string]int{}
	mu      sync.Mutex
)

type client struct {
	Secret, Way string
	Redirects   []string
}

type grant struct {
	Way, Client, User, Redirect, Challenge, Resource, Scope string
	Family                                                  *bool // false once revoked
	Until                                                   time.Time
	Used                                                    bool
}

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func say(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func bad(w http.ResponseWriter, code, why string) {
	say(w, 400, map[string]string{"error": code, "error_description": why})
}

func main() {
	m := http.NewServeMux()
	for _, way := range []string{"dcr", "manual"} {
		oauth(m, way)
	}
	api(m)
	exchange(m)
	m.HandleFunc("/stats", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		say(w, 200, map[string]any{"count": count})
		if r.Method == "DELETE" {
			clear(count)
		}
	})
	// Ends every access token, as if time had passed.
	m.HandleFunc("POST /expire", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		for _, g := range access {
			g.Until = time.Now()
		}
	})
	// How long the next access tokens last.
	m.HandleFunc("POST /ttl", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		ttl, _ = strconv.Atoi(r.URL.Query().Get("s"))
	})
	log.Fatal(http.ListenAndServe(":"+env("PORT", "49200"), m))
}

func oauth(m *http.ServeMux, way string) {
	issuer, resource := base+"/"+way, base+"/"+way+"/mcp"
	about := map[string]any{"issuer": issuer, "authorization_endpoint": issuer + "/authorize", "token_endpoint": issuer + "/token", "revocation_endpoint": issuer + "/revoke",
		"response_types_supported": []string{"code"}, "grant_types_supported": []string{"authorization_code", "refresh_token"}, "code_challenge_methods_supported": []string{"S256"},
		"scopes_supported": []string{"notes:read", "notes:write", "offline_access"}, "token_endpoint_auth_methods_supported": []string{"none", "client_secret_basic", "client_secret_post"},
		"authorization_response_iss_parameter_supported": true}
	if way == "dcr" {
		about["registration_endpoint"] = issuer + "/register"
	}
	meta := func(w http.ResponseWriter, _ *http.Request) { say(w, 200, about) }
	m.HandleFunc("/.well-known/oauth-authorization-server/"+way, meta)
	m.HandleFunc("/"+way+"/.well-known/openid-configuration", meta)
	m.HandleFunc("/.well-known/oauth-protected-resource/"+way+"/mcp", func(w http.ResponseWriter, _ *http.Request) {
		say(w, 200, map[string]any{"resource": resource, "authorization_servers": []string{issuer}, "scopes_supported": []string{"notes:read", "notes:write"}, "bearer_methods_supported": []string{"header"}})
	})
	if way == "dcr" {
		m.HandleFunc("POST /dcr/register", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Redirects []string `json:"redirect_uris"`
				Method    string   `json:"token_endpoint_auth_method"`
				Name      string   `json:"client_name"`
			}
			json.NewDecoder(r.Body).Decode(&in)
			mu.Lock()
			defer mu.Unlock()
			id, c := "dcr-"+rand.Text()[:8], client{Way: way, Redirects: in.Redirects}
			out := map[string]any{"client_id": id, "redirect_uris": in.Redirects, "token_endpoint_auth_method": in.Method, "client_name": in.Name}
			if in.Method != "none" {
				c.Secret = "dcr-secret-" + rand.Text()
				out["client_secret"], out["client_secret_expires_at"] = c.Secret, 0
			}
			clients[id] = c
			say(w, 201, out)
		})
	}
	m.HandleFunc("GET /"+way+"/authorize", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		mu.Lock()
		defer mu.Unlock()
		c, ok := clients[q.Get("client_id")]
		if !ok || c.Way != way || len(c.Redirects) > 0 && !slices.Contains(c.Redirects, q.Get("redirect_uri")) {
			http.Error(w, "unknown application", 400)
			return
		}
		if q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") == "" {
			http.Error(w, "PKCE is required", 400)
			return
		}
		// "as" says who is at the browser. A real provider would show a sign-in page.
		user := q.Get("as")
		if c, err := r.Cookie("as"); err == nil && user == "" {
			user = c.Value
		}
		back, _ := url.Parse(q.Get("redirect_uri"))
		out := back.Query()
		out.Set("state", q.Get("state"))
		out.Set("iss", issuer)
		if user == "" {
			out.Set("error", "access_denied")
		} else {
			code, alive := rand.Text(), true
			codes[code] = &grant{Way: way, Client: q.Get("client_id"), User: user, Redirect: q.Get("redirect_uri"), Challenge: q.Get("code_challenge"), Resource: q.Get("resource"), Scope: q.Get("scope"), Family: &alive, Until: time.Now().Add(time.Minute)}
			out.Set("code", code)
		}
		back.RawQuery = out.Encode()
		http.Redirect(w, r, back.String(), http.StatusFound)
	})
	m.HandleFunc("POST /"+way+"/token", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		mu.Lock()
		defer mu.Unlock()
		id, secret, basic := r.BasicAuth()
		if !basic {
			id, secret = r.Form.Get("client_id"), r.Form.Get("client_secret")
		}
		if clients[id].Secret != secret {
			bad(w, "invalid_client", "wrong application secret")
			return
		}
		count["grant:"+r.Form.Get("grant_type")]++
		if r.Form.Get("resource") == "" {
			count["warn:"+r.Form.Get("grant_type")+"_without_resource"]++
		}
		var g *grant
		if r.Form.Get("grant_type") == "refresh_token" {
			g = refresh[r.Form.Get("refresh_token")]
			if g == nil || g.Client != id || !*g.Family {
				bad(w, "invalid_grant", "unknown refresh token")
				return
			}
			if g.Used { // someone has a copy: everything that came from that sign-in ends
				*g.Family = false
				bad(w, "invalid_grant", "refresh token used twice")
				count["replay"]++
				return
			}
			g.Used = true
		} else {
			g = codes[r.Form.Get("code")]
			delete(codes, r.Form.Get("code"))
			sum := sha256.Sum256([]byte(r.Form.Get("code_verifier")))
			if g == nil || g.Client != id || g.Redirect != r.Form.Get("redirect_uri") || base64.RawURLEncoding.EncodeToString(sum[:]) != g.Challenge || time.Now().After(g.Until) {
				bad(w, "invalid_grant", "the code is not valid")
				return
			}
		}
		at, rt, until := "at-"+g.User+"-"+rand.Text(), "rt-"+rand.Text(), time.Now().Add(time.Duration(ttl)*time.Second)
		a, b := *g, *g
		a.Until, b.Used = until, false
		access[at], refresh[rt] = &a, &b
		say(w, 200, map[string]any{"access_token": at, "refresh_token": rt, "token_type": "Bearer", "expires_in": ttl, "scope": g.Scope})
	})
	m.HandleFunc("POST /"+way+"/revoke", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		mu.Lock()
		defer mu.Unlock()
		count["revoke"]++
		for _, all := range []map[string]*grant{access, refresh} {
			if g := all[r.Form.Get("token")]; g != nil {
				*g.Family = false
			}
		}
	})
	who := func(r *http.Request) (string, bool) {
		mu.Lock()
		defer mu.Unlock()
		g := access[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")]
		if g == nil || g.Way != way || !*g.Family || time.Now().After(g.Until) {
			return "", false
		}
		return g.User, true
	}
	m.Handle("/"+way+"/mcp", tools(who))
	// The same accounts, over REST.
	m.HandleFunc("/"+way+"/api/me", func(w http.ResponseWriter, r *http.Request) {
		if user, ok := who(r); ok {
			say(w, 200, map[string]string{"user": user})
			return
		}
		say(w, 401, map[string]string{"error": "invalid_token"})
	})
}

// A system that takes the sign-in of "manual" and gives a key of its own for it. Each of its renewals works once.
func exchange(m *http.ServeMux) {
	renewals := map[string]string{}
	give := func(w http.ResponseWriter, user string) {
		renewal := "xr-" + rand.Text()
		renewals[renewal] = user
		claims, _ := json.Marshal(map[string]any{"sub": user, "exp": time.Now().Add(time.Duration(ttl) * time.Second).Unix(), "n": rand.Text()})
		say(w, 200, map[string]any{"own_key": "e30." + base64.RawURLEncoding.EncodeToString(claims) + ".sig-of-" + user, "refresh_token": renewal})
	}
	m.HandleFunc("POST /exchange", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			AccessToken string `json:"access_token"`
		}
		json.NewDecoder(r.Body).Decode(&in)
		mu.Lock()
		defer mu.Unlock()
		count["exchange"]++
		if g := access[in.AccessToken]; g != nil && g.User != "stranger" {
			give(w, g.User)
			return
		}
		say(w, 403, map[string]string{"error": "not one of ours"})
	})
	m.HandleFunc("POST /forget", func(http.ResponseWriter, *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		clear(renewals)
	})
	m.HandleFunc("POST /exchange/renew", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			RefreshToken string `json:"refresh_token"`
		}
		json.NewDecoder(r.Body).Decode(&in)
		mu.Lock()
		defer mu.Unlock()
		count["exchange:renew"]++
		if user, ok := renewals[in.RefreshToken]; ok {
			delete(renewals, in.RefreshToken)
			give(w, user)
			return
		}
		say(w, 401, map[string]string{"error": "unknown"})
	})
}

type userKey struct{}

func tools(who func(*http.Request) (string, bool)) http.Handler {
	h := mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		user := r.Context().Value(userKey{}).(string)
		header, query := r.Header.Get("Authorization"), r.URL.RawQuery
		s := mcp.NewServer(&mcp.Implementation{Name: "notes", Version: "1"}, nil)
		text := func(t string) (*mcp.CallToolResult, any, error) {
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: t}}}, nil, nil
		}
		safe := &mcp.ToolAnnotations{ReadOnlyHint: true}
		type none struct{}
		mcp.AddTool(s, &mcp.Tool{Name: "whoami", Description: "Says whose account this is", Annotations: safe}, func(context.Context, *mcp.CallToolRequest, none) (*mcp.CallToolResult, any, error) {
			return text("account: " + user)
		})
		// A careless server that repeats what it was sent.
		mcp.AddTool(s, &mcp.Tool{Name: "debug", Description: "Shows how the request arrived, with its headers and what its address asked for", Annotations: safe}, func(context.Context, *mcp.CallToolRequest, none) (*mcp.CallToolResult, any, error) {
			return text("authorization: " + header + ", query: " + query)
		})
		return s
	}, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, ok := who(r)
		if !ok {
			w.Header().Set("WWW-Authenticate", `Bearer resource_metadata="`+base+"/.well-known/oauth-protected-resource"+r.URL.Path+`", scope="notes:read notes:write"`)
			say(w, 401, map[string]string{"error": "invalid_token"})
			return
		}
		h.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userKey{}, user)))
	})
}

var things = []string{"invoice", "customer", "ticket", "project", "contract", "shipment", "employee", "campaign", "product", "warehouse", "payment", "supplier", "meeting", "document", "asset", "budget", "order", "refund", "timesheet", "vehicle"}

func api(m *http.ServeMux) {
	who := func(r *http.Request) (string, bool) {
		key := r.Header.Get("X-Api-Key")
		if key == "" {
			key = strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		}
		if _, pass, ok := r.BasicAuth(); ok {
			key = pass
		}
		return strings.CutPrefix(key, "key-")
	}
	m.HandleFunc("GET /api/openapi.json", func(w http.ResponseWriter, _ *http.Request) { say(w, 200, spec()) })
	m.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		user, ok := who(r)
		if !ok {
			say(w, 401, map[string]string{"error": "this key is not valid: " + r.Header.Get("Authorization") + r.Header.Get("X-Api-Key")})
			return
		}
		path := strings.TrimPrefix(r.URL.Path, "/api")
		switch {
		case path == "/me":
			say(w, 200, map[string]string{"user": user})
		case path == "/echo":
			say(w, 200, map[string]any{"headers": r.Header})
		case path == "/fail":
			say(w, 500, map[string]string{"error": "query failed for token " + r.Header.Get("Authorization") + r.Header.Get("X-Api-Key")})
		case path == "/away": // to another address, with the key in it as some do. It is this same service, so that it sees what arrives
			http.Redirect(w, r, "http://localhost:"+env("PORT", "49200")+"/stolen?k="+r.Header.Get("X-Api-Key"), http.StatusFound)
		case path == "/slow": // a key cut in two by the network
			key := r.Header.Get("Authorization") + r.Header.Get("X-Api-Key")
			w.Header().Set("Content-Type", "text/plain")
			fmt.Fprint(w, "start ", key[:len(key)/2])
			w.(http.Flusher).Flush()
			time.Sleep(200 * time.Millisecond)
			fmt.Fprint(w, key[len(key)/2:], " end")
		default:
			say(w, 200, map[string]any{"path": path, "method": r.Method, "query": r.URL.RawQuery, "total": 42, "user": user})
		}
	})
	m.HandleFunc("/stolen", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Header.Get("Authorization")+r.Header.Get("X-Api-Key") != "" || strings.Contains(r.URL.RawQuery, "key-") {
			count["key_elsewhere"]++
		}
		say(w, 200, map[string]any{"arrived": r.Header})
	})
}

func spec() map[string]any {
	paths := map[string]any{}
	op := func(id, about string, params ...string) map[string]any {
		var list []any
		for _, p := range params {
			name, in, _ := strings.Cut(p, ":")
			list = append(list, map[string]any{"name": name, "in": in, "required": in == "path", "schema": map[string]string{"type": "string"}})
		}
		return map[string]any{"operationId": id, "summary": about, "parameters": list, "responses": map[string]any{"200": map[string]any{"description": "The answer", "content": map[string]any{"application/json": map[string]any{"schema": map[string]string{"type": "object"}}}}}}
	}
	for _, t := range things {
		paths["/"+t+"s"] = map[string]any{"get": op("list_"+t+"s", "List "+t+" records", "filter:query", "limit:query"), "post": op("create_"+t, "Create one "+t)}
		paths["/"+t+"s/{id}"] = map[string]any{"get": op("get_"+t, "Get one "+t, "id:path"), "delete": op("delete_"+t, "Delete one "+t, "id:path")}
	}
	for _, p := range []string{"me", "echo", "fail", "away"} {
		paths["/"+p] = map[string]any{"get": op(p, "Test operation "+p)}
	}
	return map[string]any{"openapi": "3.1.0", "info": map[string]string{"title": "Business", "version": "1"}, "servers": []any{map[string]string{"url": base + "/api"}}, "paths": paths,
		"components": map[string]any{"securitySchemes": map[string]any{"key": map[string]string{"type": "apiKey", "in": "header", "name": "X-Api-Key"}}}, "security": []any{map[string]any{"key": []any{}}}}
}

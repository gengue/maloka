package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"slices"
	"strings"

	"platform/db"

	"golang.org/x/oauth2"
)

// The way from an environment to a connector.

// connector passes a request on with the key. "rest" is only for APIs: what comes after their address.
func (p *ModelProxy) connector(w http.ResponseWriter, r *http.Request, user db.User, app *db.ProgramRow, kind, slug, rest string) {
	list, err := p.q.ConnectorsFor(r.Context(), user.ID)
	if err != nil {
		log.Println("connector:", err)
		refuse(w, http.StatusInternalServerError, "Try again")
		return
	}
	at := slices.IndexFunc(list, func(c db.ConnectorsForRow) bool {
		return c.Slug == slug && (c.Kind == kind || kind == "mcp" && c.Kind == "api")
	})
	if at >= 0 && app != nil && !mayUse(*app, list[at]) {
		refuse(w, http.StatusForbidden, "This app is not allowed to use it")
		return
	}
	if at < 0 {
		refuse(w, http.StatusNotFound, "There is no such connector")
		return
	}
	c := list[at]
	if kind == "mcp" && c.Kind == "api" {
		answering(w, r, func() error { return p.apiTool(w, r, user, app, c) })
		return
	}
	key, err := p.keyOf(r.Context(), c, user.ID)
	if err != nil {
		log.Printf("connector %s, person %d: %v", c.Slug, user.ID, err)
		refuse(w, http.StatusForbidden, connectAgain(c.Title))
		return
	}
	target, err := url.Parse(c.Url)
	if err != nil {
		refuse(w, http.StatusBadGateway, "The connector's address is not valid")
		return
	}
	if kind == "api" {
		if plain, err := url.PathUnescape(rest); err != nil || slices.Contains(strings.Split(plain, "/"), "..") {
			refuse(w, http.StatusBadRequest, "The address is not valid")
			return
		}
		target = target.JoinPath(rest)
		target.RawQuery = r.URL.RawQuery
	}
	if kind == "api" && rest == "" && r.Method == "GET" && c.Spec != "" && r.URL.Query().Has("find") {
		p.find(w, r, c)
		return
	}
	if kind == "mcp" {
		if err := withoutForms(r); err != nil {
			refuse(w, http.StatusBadRequest, "The request is not valid")
			return
		}
	}
	way := &keyed{next: http.DefaultTransport, header: c.Header, key: key}
	if c.OwnerID != nil {
		way.next = egressTransport
	}
	if c.Access == "account" || c.Access == "shared" {
		way.again = func(ctx context.Context, refused string) (string, error) {
			return p.tokenOf(ctx, c, holder(c.Access, user.ID), refused)
		}
	}
	(&httputil.ReverseProxy{
		FlushInterval: -1,
		Transport:     way,
		Rewrite: func(out *httputil.ProxyRequest) {
			out.Out.URL, out.Out.Host = target, target.Host
			for _, name := range []string{"Authorization", "Cookie", "Accept-Encoding", "Upgrade", "Connection"} {
				out.Out.Header.Del(name)
			}
		},
		ModifyResponse: func(res *http.Response) error {
			// The agent must not start a sign-in of its own, nor follow the request elsewhere.
			res.Header.Del("Www-Authenticate")
			res.Header.Del("Set-Cookie")
			if kind == "mcp" && res.StatusCode >= 300 && res.StatusCode < 400 {
				return errors.New("the connector answers with another address")
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			log.Printf("connector %s: %v", c.Slug, err)
			if _, err := p.keyOf(r.Context(), c, user.ID); err != nil {
				refuse(w, http.StatusForbidden, connectAgain(c.Title))
				return
			}
			refuse(w, http.StatusBadGateway, c.Title+" does not answer")
		},
	}).ServeHTTP(w, r)
}

// withoutForms takes back what OpenCode says about showing a server's questions to the person. T3 Code does not show them
// (github.com/pingdotgg/t3code/issues/51303), and the agent would wait for hours. Now the server says at once that it cannot.
// ponytail: delete this when T3 Code shows them.
func withoutForms(r *http.Request) error {
	if r.Body == nil {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxRepeated+1))
	if err != nil {
		return err
	}
	if len(raw) > maxRepeated { // a long upload goes on as it is
		r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(raw), r.Body))
		return nil
	}
	r.Body = io.NopCloser(bytes.NewReader(raw))
	var call map[string]any
	in := json.NewDecoder(bytes.NewReader(raw))
	in.UseNumber()
	if !bytes.Contains(raw, []byte("elicitation")) || in.Decode(&call) != nil {
		return nil
	}
	params, _ := call["params"].(map[string]any)
	meta, _ := params["_meta"].(map[string]any)
	found := false
	for _, said := range [][2]any{ // when it connects, and in newer versions with every call
		{params["clientInfo"], params["capabilities"]},
		{meta["io.modelcontextprotocol/clientInfo"], meta["io.modelcontextprotocol/clientCapabilities"]},
	} {
		client, _ := said[0].(map[string]any)
		able, _ := said[1].(map[string]any)
		if _, shows := able["elicitation"]; shows && client["name"] == "opencode" {
			delete(able, "elicitation")
			found = true
		}
	}
	if !found {
		return nil
	}
	if raw, err = json.Marshal(call); err != nil {
		return err
	}
	r.Body, r.ContentLength = io.NopCloser(bytes.NewReader(raw)), int64(len(raw))
	return nil
}

func connectAgain(title string) string {
	return "The person has to connect " + title + " again, on their own page"
}

// keyed adds the key to a request, and hides it in the answer. If a sign-in's key is refused, it tries once with a new one.
type keyed struct {
	next        http.RoundTripper
	header, key string
	again       func(ctx context.Context, refused string) (string, error)
}

func (k *keyed) RoundTrip(r *http.Request) (*http.Response, error) {
	if k.key == "" {
		return k.next.RoundTrip(r)
	}
	var kept []byte
	repeats := k.again != nil && r.ContentLength >= 0 && r.ContentLength <= maxRepeated
	if repeats && r.Body != nil {
		var err error
		if kept, err = io.ReadAll(io.LimitReader(r.Body, maxRepeated)); err != nil {
			return nil, err
		}
	}
	send := func(key string) (*http.Response, error) {
		if repeats && r.Body != nil {
			r.Body = io.NopCloser(bytes.NewReader(kept))
		}
		value := key
		if strings.EqualFold(k.header, "Authorization") && !strings.Contains(key, " ") {
			value = "Bearer " + key
		}
		r.Header.Set(k.header, value)
		res, err := k.next.RoundTrip(r)
		if err != nil {
			return nil, err
		}
		if err := hide(res, value); err != nil {
			res.Body.Close()
			return nil, err
		}
		return res, nil
	}
	res, err := send(k.key)
	if err != nil || res.StatusCode != http.StatusUnauthorized || !repeats {
		return res, err
	}
	fresh, err := k.again(r.Context(), k.key)
	if err != nil {
		if ended(err) {
			res.Body.Close()
			return nil, err
		}
		return res, nil
	}
	res.Body.Close()
	return send(fresh)
}

func (a *App) keyOf(ctx context.Context, c db.ConnectorsForRow, id int64) (string, error) {
	var key string
	switch c.Access {
	case "open":
		return "", nil
	case "company":
		return key, a.unseal(c.Secret, ofCompany(c.ID), &key)
	case "key":
		sealed, err := a.q.Connection(ctx, db.ConnectionParams{ConnectorID: c.ID, UserID: &id})
		if err != nil {
			return "", err
		}
		return key, a.unseal(sealed, ofPerson(c.ID, id), &key)
	}
	return a.tokenOf(ctx, c, holder(c.Access, id), "")
}

func clientFor(ctx context.Context, owner *int64) context.Context {
	if owner == nil {
		return ctx
	}
	return context.WithValue(ctx, oauth2.HTTPClient, outsideClient)
}

package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"

	"platform/db"
	"platform/internal/t3"
)

// toT3 passes a request to the person's own T3 Code. The address comes from the session, never from the request.
func (a *App) toT3(w http.ResponseWriter, r *http.Request, user db.User) error {
	id := spaceOf(r)
	if id == "" {
		return a.toEnvironment(w, r, user, false)
	}
	space, role, err := a.space(r.Context(), id, user, "viewer")
	if err != nil {
		return err
	}
	// Whoever is taken out of the space loses what they have open in it.
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	defer a.envs.Visit(space.ID, user.ID, cancel)()
	r = r.Clone(ctx)
	query := r.URL.Query()
	query.Del("space")
	r.URL.RawQuery = query.Encode()
	return a.toEnvironment(w, r, space, role == "viewer")
}

// notStarted is what the person reads. Only what was written for them says more.
func notStarted(err error) error {
	if known, ok := errors.AsType[problem](err); ok {
		return known
	}
	return problem{http.StatusBadGateway, "Your environment did not start. Try again."}
}

// T3 Code's own addresses.
var t3Paths = []string{"/ws", "/api/", "/.well-known/", "/oauth/", "/mcp/"}

// toEnvironment opens an account's T3 Code. T3 Code itself refuses changes from whoever only reads.
func (a *App) toEnvironment(w http.ResponseWriter, r *http.Request, user db.User, reads bool) error {
	// Browsers let any page open a WebSocket with this person's cookie, so the origin is checked here.
	if origin := r.Header.Get("Origin"); origin != "" && origin != a.AppURL {
		return problem{http.StatusForbidden, "Not allowed from another site."}
	}
	defer a.envs.Use(user.ID)()
	address, token, err := a.envs.Start(r.Context(), user.ID, reads)
	if err != nil {
		log.Printf("environment %d: %v", user.ID, err)
		return notStarted(err)
	}
	forward(&httputil.ReverseProxy{
		FlushInterval: -1,
		Transport:     wakes{a, user.ID, reads},
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(&url.URL{Scheme: "http", Host: address})
			p.Out.Host = r.Host
			p.SetXForwarded()
			// The environment belongs to the person, and its agent reads the web: it never sees our session.
			withoutOurs(p.Out)
			p.Out.Header.Set("Authorization", "Bearer "+token)
		},
		ModifyResponse: func(res *http.Response) error {
			// Nor can it replace that session.
			set := res.Header.Values("Set-Cookie")
			res.Header.Del("Set-Cookie")
			for _, line := range set {
				name, _, _ := strings.Cut(line, "=")
				if !ours(strings.TrimSpace(name)) {
					res.Header.Add("Set-Cookie", line)
				}
			}
			// An agent can put a page in its environment. At this address it would act as the person, or as an
			// administrator, so whatever comes from an environment opens without scripts and without an origin.
			res.Header.Set("Content-Security-Policy", sandboxed(res.Header.Get("Content-Security-Policy")))
			res.Header.Set("X-Content-Type-Options", "nosniff")
			res.Header.Del("Service-Worker-Allowed")
			res.Header.Del("Clear-Site-Data")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if r.Context().Err() == nil { // or the browser only stopped waiting
				a.envs.Lost(user.ID)
			}
			w.WriteHeader(http.StatusBadGateway)
		},
	}, w, r)
	return nil
}

// forward passes a request on. Go would stop reading it once the answer begins, and an answer that begins early would be cut.
func forward(p *httputil.ReverseProxy, w http.ResponseWriter, r *http.Request) {
	http.NewResponseController(w).EnableFullDuplex()
	p.ServeHTTP(w, r)
}

// wakes turns an environment on again when it went down by itself, or waits for it if it was starting, and repeats the request that found out.
type wakes struct {
	*App
	id    int64
	reads bool
}

func (t wakes) RoundTrip(r *http.Request) (*http.Response, error) {
	res, err := t3.Transport.RoundTrip(r)
	// Only what never arrived, and has nothing to send twice.
	if !unheard(res, err) || r.Body != nil || r.Context().Err() != nil {
		return res, err
	}
	if res != nil {
		res.Body.Close()
	}
	t.envs.Lost(t.id)
	_, token, err := t.envs.Start(r.Context(), t.id, t.reads)
	if err != nil {
		return nil, err
	}
	again := r.Clone(r.Context())
	again.Header.Set("Authorization", "Bearer "+token)
	return t3.Transport.RoundTrip(again)
}

// unheard says whether T3 Code did not get a request: nobody answered, or it was starting, which it says with a 503 of its own.
func unheard(res *http.Response, err error) bool {
	if err == nil {
		return res.StatusCode == http.StatusServiceUnavailable && res.Header.Get("Retry-After") != ""
	}
	var failed *net.OpError
	return errors.As(err, &failed) && failed.Op == "dial"
}

func ours(cookie string) bool { return strings.HasPrefix(strings.TrimPrefix(cookie, "__Host-"), "ws_") }

func withoutOurs(r *http.Request) {
	cookies := r.Cookies()
	r.Header.Del("Cookie")
	for _, c := range cookies {
		if !ours(c.Name) {
			r.AddCookie(c)
		}
	}
}

// What T3 Code sends with a person's HTML: scripts may run, but without our address, so without the session.
const pagePolicy = "sandbox allow-scripts allow-forms allow-popups allow-downloads"

// The first "sandbox" in a policy is the one that counts, so an environment cannot loosen it.
func sandboxed(policy string) string {
	if policy == pagePolicy {
		return policy
	}
	return "sandbox; " + policy
}

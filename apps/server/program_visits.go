package main

import (
	"context"
	"crypto/rand"
	"errors"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"slices"
	"strings"
	"time"

	"platform/db"
	"platform/internal/t3"
)

// The way to an app. Its link is ours, /shared/{id}: a bar and a frame. The frame has an address of the app's own, so what
// it runs never has our session, and the frame cannot leave that address, so it cannot carry away what it shows.

const (
	programHost   = "app-" // before the link's number, in the names of APPS_URL
	programEnter  = "/.workspace/enter"
	programLength = time.Minute // to go from our page into the frame
)

func (a *App) programURL(share string) string { return a.appsURL(programHost + share) }

// programCookie holds the session of ours that it stands for, sealed: when that one ends, so does this one.
func (a *App) programCookie(value string) *http.Cookie {
	return &http.Cookie{Name: "__Host-ws_app", Value: value, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteNoneMode, Partitioned: true, MaxAge: int(sessionLength.Seconds())}
}

type programVisit struct {
	Session []byte
	Until   time.Time
}

// openProgram is the page around an app.
func (a *App) openProgram(w http.ResponseWriter, r *http.Request, s db.SharedRow, user db.User) {
	row, err := a.q.Program(r.Context(), db.ProgramParams{ShareID: &s.ID})
	session, noSession := r.Cookie(sessionName(a.AppURL))
	if err != nil || noSession != nil || row.Version == 0 {
		http.Error(w, notShared, http.StatusNotFound)
		return
	}
	at := a.programURL(s.ID)
	ticket := a.sealText(programVisit{hash(session.Value), time.Now().Add(programLength)}, "enter:"+s.ID)
	enter := at + programEnter + "?" + url.Values{"ticket": {ticket}, "to": {local(r.URL.Query().Get("to"))}}.Encode()
	can := a.mayChange(r, s, user)
	nonce := rand.Text()
	viewerHeaders(w.Header(), nonce, at+"/")
	pageView.Execute(w, map[string]any{"Title": s.Title, "ID": s.ID, "At": enter, "Nonce": nonce, "Sandbox": programSandbox, "Can": can, "By": s.Owner, "Company": a.company(r.Context()),
		"Waiting": can && manifestOf(row.Program.Manifest).missing(mayHave(row.Program))})
}

// Its address is its own, so it may be one with itself. What it still may not do is open windows or leave the frame.
const programSandbox = pageSandbox + " allow-modals allow-same-origin"

func (a *App) programPolicy() string {
	return "sandbox " + programSandbox + "; default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self' data: blob:; frame-src 'self' data: blob:; " +
		"form-action 'self'; base-uri 'self'; object-src 'none'; frame-ancestors " + a.AppURL
}

// toProgram answers an app's own address. Everything is asked again for each request: who it is, and whether they still may.
func (a *App) toProgram(w http.ResponseWriter, r *http.Request, share string) {
	h := w.Header()
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	own := a.programURL(share)
	switch {
	case !fromItself(r, own):
		http.Error(w, "Not allowed from another site.", http.StatusForbidden)
		return
	case r.Header.Get("Service-Worker") != "": // it would go on answering for the app after access ends
		http.NotFound(w, r)
		return
	case r.URL.Path == programEnter:
		a.enterProgram(w, r, share)
		return
	}
	// Opened outside our frame, an app could pass for something else or take the page elsewhere.
	if r.Header.Get("Sec-Fetch-Dest") == "document" {
		http.Redirect(w, r, a.AppURL+"/shared/"+url.PathEscape(share)+"?"+url.Values{"to": {r.URL.RequestURI()}}.Encode(), http.StatusSeeOther)
		return
	}
	user, s, ok := a.visitor(r, share)
	if !ok {
		http.Error(w, "Open the app again.", http.StatusUnauthorized)
		return
	}
	row, err := a.q.Program(r.Context(), db.ProgramParams{ShareID: &share})
	if err != nil {
		http.NotFound(w, r)
		return
	}
	id := row.Program.ID
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	defer a.programs.of(id).inUse()()
	address, err := a.programs.Start(ctx, id)
	if err != nil {
		p := problem{http.StatusBadGateway, "This app did not start. Try again in a while."}
		if !errors.As(err, &p) {
			log.Printf("app %d: %v", id, err)
		}
		http.Error(w, p.message, p.status)
		return
	}
	// What stays open is closed when the person may no longer see the app.
	go func() {
		again := time.NewTicker(30 * time.Second)
		defer again.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-again.C:
				if _, now, ok := a.visitor(r.WithContext(ctx), share); !ok || now.AccountID != s.AccountID {
					cancel()
				}
			}
		}
	}()
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
	(&httputil.ReverseProxy{
		FlushInterval: -1,
		Transport:     t3.Transport,
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(&url.URL{Scheme: "http", Host: address})
			p.Out.Host = r.Host
			p.SetXForwarded()
			withoutOurs(p.Out)
			introduce(p.Out.Header, user.Email, user.Name)
		},
		ModifyResponse: func(res *http.Response) error {
			a.tame(res.Header, own)
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			// Only if it was not reached: one that refused an upload is on, and others are using it.
			if ctx.Err() == nil && unheard(nil, err) {
				a.programs.lost(id)
			}
			http.Error(w, "This app does not answer. Try again.", http.StatusBadGateway)
		},
	}).ServeHTTP(w, r.WithContext(ctx))
}

// fromItself says whether a request comes from the app's own pages, or is our frame opening it. Every app is a neighbour of
// the others, so cookies alone would let one act in another as whoever is looking.
func fromItself(r *http.Request, own string) bool {
	if origin := r.Header.Get("Origin"); origin != "" && origin != own {
		return false
	}
	site := r.Header.Get("Sec-Fetch-Site")
	if site == "" || site == "same-origin" || site == "none" {
		return true
	}
	return r.Method == "GET" && r.Header.Get("Sec-Fetch-Mode") == "navigate" && slices.Contains([]string{"document", "iframe"}, r.Header.Get("Sec-Fetch-Dest"))
}

func (a *App) enterProgram(w http.ResponseWriter, r *http.Request, share string) {
	var visit programVisit
	if a.unsealText(r.URL.Query().Get("ticket"), "enter:"+share, &visit) != nil || time.Now().After(visit.Until) {
		http.Error(w, "Open the app again.", http.StatusUnauthorized)
		return
	}
	http.SetCookie(w, a.programCookie(a.sealText(visit.Session, "app:"+share)))
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, local(r.URL.Query().Get("to")), http.StatusSeeOther)
}

// visitor says who is looking at an app, and whether they may.
func (a *App) visitor(r *http.Request, share string) (user db.User, s db.SharedRow, ok bool) {
	c, err := r.Cookie("__Host-ws_app")
	if err != nil {
		return user, s, false
	}
	var session []byte
	if a.unsealText(c.Value, "app:"+share, &session) != nil {
		return user, s, false
	}
	found, err := a.q.SessionUser(r.Context(), session)
	if err == nil {
		s, err = a.q.Shared(r.Context(), share)
	}
	return found.User, s, err == nil && s.Kind == "app" && a.mayOpen(r.Context(), s, found.User)
}

// tame changes what an app says about how it may be shown, and keeps its cookies to itself.
func (a *App) tame(h http.Header, own string) {
	for _, name := range []string{"X-Frame-Options", "Content-Security-Policy-Report-Only", "Strict-Transport-Security", "Service-Worker-Allowed", "Clear-Site-Data", "Link", "Refresh", "Report-To", "Reporting-Endpoints", "Nel"} {
		h.Del(name)
	}
	set := h.Values("Set-Cookie")
	h.Del("Set-Cookie")
	for _, line := range set {
		c, err := http.ParseSetCookie(line)
		if err != nil || ours(c.Name) {
			continue
		}
		// Of the app alone, and in our frame also when the app's address is of another site.
		c.Domain, c.Secure, c.SameSite, c.Partitioned = "", true, http.SameSiteNoneMode, true
		h.Add("Set-Cookie", c.String())
	}
	h.Set("Content-Security-Policy", a.programPolicy())
	h.Set("Connection-Allowlist", `("`+own+`/*" "`+strings.Replace(own, "http", "ws", 1)+`/*")`)
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Robots-Tag", "noindex")
}

func (p *Programs) lost(id int64) {
	env := p.of(id)
	if env.lock.TryLock() { // whoever has it is starting or stopping it already
		env.ready = false
		env.lock.Unlock()
	}
}

func viewerHeaders(h http.Header, nonce, frame string) {
	h.Set("Content-Type", "text/html; charset=utf-8")
	// frame-src also stops what is inside from taking its frame to another site.
	h.Set("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'nonce-"+nonce+"'; frame-src "+frame+"; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Robots-Tag", "noindex")
}

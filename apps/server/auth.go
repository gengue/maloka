package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"platform/db"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/jackc/pgx/v5"
	"golang.org/x/oauth2"
)

const (
	sessionCookie = "ws_session"
	loginCookie   = "ws_login"
	sessionLength = 30 * 24 * time.Hour // from its last use
)

// Auth signs people in with the company account. It knows nothing about environments.
type Auth struct {
	Config
	q        *db.Queries
	arrived  func(db.User)
	provider func(context.Context) (*oidc.Provider, error)
}

// provider asks for a sign-in service's keys the first time that they are needed, and again if it did not answer.
func provider(issuer string) func(context.Context) (*oidc.Provider, error) {
	var mu sync.Mutex
	var found *oidc.Provider
	return func(ctx context.Context) (_ *oidc.Provider, err error) {
		mu.Lock()
		defer mu.Unlock()
		if found == nil {
			// Everyone else who signs in waits meanwhile.
			found, err = oidc.NewProvider(oidc.ClientContext(context.WithoutCancel(ctx), &http.Client{Timeout: 10 * time.Second}), issuer)
		}
		return found, err
	}
}

func hash(token string) []byte { h := sha256.Sum256([]byte(token)); return h[:] }

// cookieName adds what makes browsers refuse the same cookie from a neighbour, such as an app at an address under ours.
func cookieName(appURL, name string) string {
	if strings.HasPrefix(appURL, "https:") {
		return "__Host-" + name
	}
	return name
}

func sessionName(appURL string) string { return cookieName(appURL, sessionCookie) }

func (a *Auth) cookie(name, value string, age time.Duration) *http.Cookie {
	c := &http.Cookie{Name: cookieName(a.AppURL, name), Value: value, Path: "/", HttpOnly: true,
		Secure: strings.HasPrefix(a.AppURL, "https:"), SameSite: http.SameSiteLaxMode, MaxAge: int(age.Seconds())}
	if age <= 0 {
		c.MaxAge = -1
	}
	return c
}

func (a *Auth) client(ctx context.Context) (*oauth2.Config, *oidc.IDTokenVerifier, error) {
	p, err := a.provider(ctx)
	if err != nil {
		return nil, nil, err
	}
	return &oauth2.Config{ClientID: a.ClientID, ClientSecret: a.ClientSecret, Endpoint: p.Endpoint(),
			RedirectURL: a.AppURL + "/callback", Scopes: []string{oidc.ScopeOpenID, "email", "profile"}},
		p.Verifier(&oidc.Config{ClientID: a.ClientID}), nil
}

type login struct{ State, Nonce, Verifier, Next string }

func (a *Auth) Login(w http.ResponseWriter, r *http.Request) {
	client, _, err := a.client(r.Context())
	if err != nil {
		log.Println("sign-in:", err)
		http.Error(w, "The company sign-in does not answer.", http.StatusBadGateway)
		return
	}
	l := login{rand.Text(), rand.Text(), oauth2.GenerateVerifier(), ""}
	if r.URL.Path != "/login" && len(r.URL.RequestURI()) < 1000 {
		l.Next = base64.RawURLEncoding.EncodeToString([]byte(r.URL.RequestURI()))
	}
	// Each sign-in has a cookie of its own, so that several tabs can be open at once.
	http.SetCookie(w, a.cookie(loginCookie+"_"+l.State, l.State+"."+l.Nonce+"."+l.Verifier+"."+l.Next, 10*time.Minute))
	http.Redirect(w, r, client.AuthCodeURL(l.State, oidc.Nonce(l.Nonce), oauth2.S256ChallengeOption(l.Verifier)), http.StatusFound)
}

func (a *Auth) Callback(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, a.cookie(loginCookie+"_"+r.URL.Query().Get("state"), "", 0))
	user, next, err := a.finish(r)
	if errors.Is(err, errNoAccess) {
		http.Error(w, "No access.", http.StatusForbidden)
		return
	}
	if err != nil {
		log.Println("sign-in:", err)
		http.Error(w, "Sign in again.", http.StatusBadRequest)
		return
	}
	token := rand.Text() + rand.Text()
	if err := a.q.CreateSession(r.Context(), db.CreateSessionParams{TokenHash: hash(token), UserID: user.ID, ExpiresAt: time.Now().Add(sessionLength)}); err != nil {
		log.Println("sign-in:", err)
		http.Error(w, "Try again.", http.StatusInternalServerError)
		return
	}
	a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &user.ID, Action: "sign-in"})
	a.arrived(user)
	http.SetCookie(w, a.cookie(sessionCookie, token, sessionLength))
	http.Redirect(w, r, next, http.StatusFound)
}

// local keeps a link on this server: no browser reads the result as another site's address.
func local(link string) string {
	if !strings.HasPrefix(link, "/") || strings.HasPrefix(link, "//") || strings.ContainsAny(link, "\\\r\n\t") {
		return "/"
	}
	return link
}

var errNoAccess = errors.New("no access")

// finish says who signed in and which page they had asked for.
func (a *Auth) finish(r *http.Request) (user db.User, next string, err error) {
	saved, err := r.Cookie(cookieName(a.AppURL, loginCookie+"_"+r.URL.Query().Get("state")))
	if err != nil {
		return user, next, err
	}
	parts := strings.Split(saved.Value, ".")
	if len(parts) != 4 || r.URL.Query().Get("state") != parts[0] {
		return user, next, errors.New("the state does not match")
	}
	raw, _ := base64.RawURLEncoding.DecodeString(parts[3])
	next = local(string(raw))
	client, verifier, err := a.client(r.Context())
	if err != nil {
		return user, next, err
	}
	tokens, err := client.Exchange(r.Context(), r.URL.Query().Get("code"), oauth2.VerifierOption(parts[2]))
	if err != nil {
		return user, next, err
	}
	token, _ := tokens.Extra("id_token").(string)
	id, err := verifier.Verify(r.Context(), token)
	if err != nil {
		return user, next, err
	}
	if id.Nonce != parts[1] {
		return user, next, errors.New("the nonce does not match")
	}
	var claims struct {
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
		Name     string `json:"name"`
	}
	if err := id.Claims(&claims); err != nil {
		return user, next, err
	}
	email := strings.ToLower(claims.Email)
	_, domain, _ := strings.Cut(email, "@")
	if !claims.Verified || !slices.Contains(a.Domains, domain) {
		return user, next, errNoAccess
	}
	role := "member"
	if slices.Contains(a.Owners, email) {
		role = "owner"
	} else if slices.Contains(a.Admins, email) {
		role = "admin"
	}
	user, err = signIn(r.Context(), a.q, email, claims.Name, role)
	if err == nil && user.DisabledAt != nil {
		return user, next, errNoAccess
	}
	return user, next, err
}

// signIn finds an account or makes it. An insert takes a number even when it finds one, and the numbers that can have an environment end.
func signIn(ctx context.Context, q *db.Queries, email, name, role string) (db.User, error) {
	user, err := q.SignInAgain(ctx, db.SignInAgainParams{Email: email, Name: name, Role: role})
	if errors.Is(err, pgx.ErrNoRows) {
		return q.SignIn(ctx, db.SignInParams{Email: email, Name: name, Role: role})
	}
	return user, err
}

func (a *Auth) Logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionName(a.AppURL)); err == nil {
		a.q.SignOut(r.Context(), hash(c.Value))
	}
	http.SetCookie(w, a.cookie(sessionCookie, "", 0))
	w.WriteHeader(http.StatusNoContent)
}

func (a *Auth) User(r *http.Request) (db.User, bool) {
	_, found, ok := a.session(r)
	return found.User, ok
}

// Stay is User for whoever is using the app, which makes the session last longer. Once a day is enough.
func (a *Auth) Stay(w http.ResponseWriter, r *http.Request) (db.User, bool) {
	token, found, ok := a.session(r)
	if ok && time.Until(found.ExpiresAt) < sessionLength-24*time.Hour {
		n, err := a.q.ExtendSession(r.Context(), db.ExtendSessionParams{TokenHash: hash(token), ExpiresAt: time.Now().Add(sessionLength)})
		if err != nil {
			log.Println("session:", err)
		} else if n == 1 {
			http.SetCookie(w, a.cookie(sessionCookie, token, sessionLength))
		}
	}
	return found.User, ok
}

func (a *Auth) session(r *http.Request) (token string, found db.SessionUserRow, ok bool) {
	c, err := r.Cookie(sessionName(a.AppURL))
	if err != nil {
		return "", found, false
	}
	found, err = a.q.SessionUser(r.Context(), hash(c.Value))
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		log.Println("session:", err)
	}
	return c.Value, found, err == nil
}

// ---- Shared by every handler ----

type problem struct {
	status  int
	message string
}

func (p problem) Error() string { return p.message }

type handler func(w http.ResponseWriter, r *http.Request, user db.User) error

func (a *App) signedIn(h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, ok := a.auth.Stay(w, r)
		if !ok {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		answering(w, r, func() error { return h(w, r, user) })
	}
}

// answering turns a handler's error into what the caller may know of it.
func answering(w http.ResponseWriter, r *http.Request, h func() error) {
	err := h()
	if err == nil {
		return
	}
	p := problem{http.StatusInternalServerError, "Something failed."}
	if errors.Is(err, pgx.ErrNoRows) {
		p = problem{http.StatusNotFound, "Not found."}
	} else if !errors.As(err, &p) {
		log.Println(r.Method, r.URL.Path, err)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(p.status)
	json.NewEncoder(w).Encode(map[string]string{"error": p.message})
}

// administers: people, teams, connections, models, limits and spending. Only owners name other administrators and delete data.
func administers(user db.User) bool { return user.Role == "admin" || user.Role == "owner" }

// edits: what every assistant knows, and the bots and skills of the whole company.
func edits(user db.User) bool { return user.Role == "content" || administers(user) }

func (a *App) admin(h handler) http.HandlerFunc {
	return a.only(administers, "Only for administrators.", h)
}

func (a *App) editor(h handler) http.HandlerFunc {
	return a.only(edits, "Only for content editors and administrators.", h)
}

func (a *App) owner(h handler) http.HandlerFunc {
	return a.only(func(user db.User) bool { return user.Role == "owner" }, "Only for owners.", h)
}

func (a *App) only(may func(db.User) bool, otherwise string, h handler) http.HandlerFunc {
	return a.signedIn(func(w http.ResponseWriter, r *http.Request, user db.User) error {
		if !may(user) {
			return problem{http.StatusForbidden, otherwise}
		}
		return h(w, r, user)
	})
}

func reply(w http.ResponseWriter, value any) error {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	return json.NewEncoder(w).Encode(value)
}

// body reads what was sent before the handler gets it, which so says in its type what it takes.
func body[T any](h func(w http.ResponseWriter, r *http.Request, user db.User, in T) error) handler {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		var in T
		if err := read(r, &in); err != nil {
			return err
		}
		return h(w, r, user, in)
	}
}

// with finds what the address names, if this person may, before the handler gets it.
func with[T any](find func(r *http.Request, user db.User) (T, error), h func(w http.ResponseWriter, r *http.Request, user db.User, found T) error) handler {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		found, err := find(r, user)
		if err != nil {
			return err
		}
		return h(w, r, user, found)
	}
}

// done answers without a body, if nothing failed.
func done(w http.ResponseWriter, err error) error {
	if err == nil {
		w.WriteHeader(http.StatusNoContent)
	}
	return err
}

// answer is reply for what may have failed.
func answer(w http.ResponseWriter, value any, err error) error {
	if err != nil {
		return err
	}
	return reply(w, value)
}

func read(r *http.Request, into any) error {
	d := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 4<<20))
	d.DisallowUnknownFields()
	if err := d.Decode(into); err != nil {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	return nil
}

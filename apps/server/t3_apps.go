package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"

	"platform/db"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// T3 Code's own desktop and phone apps know an environment by its host alone, and ask who it is before they say who they
// are. So each account has a host of its own, hard to guess, and T3 Code itself checks the app's code and session there.

// appsURL is an account's address for those apps. In APPS_URL a "*" stands for the account's own part.
func (a *App) appsURL(own string) string { return strings.Replace(a.AppsURL, "*", own, 1) }

// appsPart says which account's address a request came to, if it came to one.
func (a *App) appsPart(host string) (string, bool) {
	_, pattern, _ := strings.Cut(a.AppsURL, "://")
	before, after, ok := strings.Cut(pattern, "*")
	if !ok || len(host) <= len(before)+len(after) || !strings.HasPrefix(host, before) || !strings.HasSuffix(host, after) {
		return "", false
	}
	return host[len(before) : len(host)-len(after)], true
}

// withApps sends what comes to those addresses to the environments, and the rest to the product. Nobody's session of
// ours is known there, and none is accepted.
func (a *App) withApps(rest http.Handler) http.Handler {
	paths := http.NewServeMux()
	for _, path := range t3Paths {
		paths.HandleFunc(path, a.fromApp)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if own, ok := a.appsPart(r.Host); ok {
			if share, ok := strings.CutPrefix(own, programHost); ok {
				a.toProgram(w, r, share)
				return
			}
			paths.ServeHTTP(w, r)
			return
		}
		rest.ServeHTTP(w, r)
	})
}

func (a *App) fromApp(w http.ResponseWriter, r *http.Request) {
	own, _ := a.appsPart(r.Host)
	account, err := a.q.AccountByApps(r.Context(), own)
	// Team spaces have no apps: whoever is taken out of one would keep theirs. Some got an address before that was checked.
	if err != nil || account.Space {
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			log.Printf("apps: %v", err)
		}
		http.NotFound(w, r)
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	// Turning the apps off, or the person's access, closes what is open.
	defer a.envs.Visit(account.ID, account.ID, cancel)()
	defer a.envs.Use(account.ID)()
	address, _, err := a.envs.Start(ctx, account.ID, false)
	if err != nil {
		log.Printf("environment %d: %v", account.ID, err)
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	secure := strings.HasPrefix(a.AppsURL, "https:")
	(&httputil.ReverseProxy{
		FlushInterval: -1,
		Transport:     t3.Transport,
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(&url.URL{Scheme: "http", Host: address})
			p.Out.Host = r.Host
			p.Out.Header.Del("Cookie")
			p.SetXForwarded()
			if secure { // the apps sign the address they see
				p.Out.Header.Set("X-Forwarded-Proto", "https")
			}
		},
		ModifyResponse: func(res *http.Response) error {
			res.Header.Del("Set-Cookie")
			res.Header.Set("Content-Security-Policy", sandboxed(res.Header.Get("Content-Security-Policy")))
			res.Header.Set("X-Content-Type-Options", "nosniff")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, _ error) {
			if r.Context().Err() == nil { // or the app only stopped waiting
				a.envs.Lost(account.ID)
			}
			w.WriteHeader(http.StatusBadGateway)
		},
	}).ServeHTTP(w, r.WithContext(ctx))
}

// apps says whether the account's own address is on.
func (a *App) apps(w http.ResponseWriter, r *http.Request, user db.User) error {
	own, err := a.q.AppsOf(r.Context(), user.ID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	boxes, err := a.q.Mailboxes(r.Context())
	if err != nil {
		return err
	}
	mail := []map[string]string{}
	for _, c := range boxes {
		if s, err := a.service(c); err != nil {
			log.Printf("channel %d: %v", c.ID, err)
		} else {
			mail = append(mail, map[string]string{"title": c.Title, "address": s.(*mailbox).key.Address})
		}
	}
	return reply(w, map[string]any{"offered": a.AppsURL != "", "on": own != "", "mail": mail})
}

// connectApp gives a code that works once, for one app.
func (a *App) connectApp(w http.ResponseWriter, r *http.Request, user db.User) error {
	if a.AppsURL == "" {
		return problem{http.StatusNotFound, "Your company has not turned this on."}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	own, err := a.q.AppsOf(ctx, user.ID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if own == "" {
		own = strings.ToLower(rand.Text())
		if err := a.q.SetApps(ctx, db.SetAppsParams{UserID: user.ID, Apps: own}); err != nil {
			return err
		}
	}
	defer a.envs.Use(user.ID)()
	address, token, err := a.envs.Start(ctx, user.ID, false)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", "http://"+address+"/api/auth/pairing-token", bytes.NewReader([]byte("{}")))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	res, err := (&http.Client{Transport: t3.Transport}).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	var code struct {
		Credential string    `json:"credential"`
		ExpiresAt  time.Time `json:"expiresAt"`
	}
	if err := json.NewDecoder(res.Body).Decode(&code); err != nil || code.Credential == "" {
		return errors.New("T3 Code gave no code: " + res.Status)
	}
	if err := a.q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "connect app", Target: user.Email}); err != nil {
		return err
	}
	link := a.appsURL(own) + "/pair#token=" + url.QueryEscape(code.Credential)
	return reply(w, map[string]any{"link": link, "open": "t3code://pair?pairingUrl=" + url.QueryEscape(link), "until": code.ExpiresAt})
}

// disconnectApps ends every app's access: their address is gone, and the next one is another.
func (a *App) disconnectApps(w http.ResponseWriter, r *http.Request, user db.User) error {
	if err := a.q.SetApps(r.Context(), db.SetAppsParams{UserID: user.ID}); err != nil {
		return err
	}
	a.envs.PartWith(user.ID, user.ID)
	if err := a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &user.ID, Action: "disconnect apps", Target: user.Email}); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

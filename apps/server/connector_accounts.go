package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
	"golang.org/x/oauth2"
)

type connecting struct {
	Connector, User, Account int64
	State, Verifier          string
	Until                    time.Time
	Item                     int64 // of the catalog, if they connect from its page
}

// back is the page to return to. It says the team space, because the desktop app signs in with the browser, which may be in another.
func (c connecting) back(page string) string {
	switch {
	case c.Item == 0:
		return page
	case c.Account != c.User:
		return "/skills?space=" + itoa(c.Account) + "#item-" + itoa(c.Item)
	}
	return "/skills#item-" + itoa(c.Item)
}

// signInOf is a connector that someone may connect or disconnect. The one sign-in for everyone who has it is for an
// administrator to give and to end, also for a team they are not in.
func (a *App) signInOf(r *http.Request, user db.User) (db.Connector, error) {
	c, err := a.connectorOf(r, user)
	if errors.Is(err, pgx.ErrNoRows) && administers(person(r, user)) {
		if c, err = a.q.Connector(r.Context(), pathID(r)); err == nil && (c.Access != "shared" || c.OwnerID != nil) {
			err = pgx.ErrNoRows
		}
	}
	return c, err
}

func (a *App) signInTo(w http.ResponseWriter, r *http.Request, user db.User, c db.Connector) error {
	if c.Access != "account" && (c.Access != "shared" || !administers(person(r, user))) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	kin, err := a.kin(r.Context(), user, c)
	if err != nil {
		return err
	}
	door := kin[0].door
	door.Scopes = nil
	for _, one := range kin {
		for _, scope := range one.door.Scopes {
			if !slices.Contains(door.Scopes, scope) {
				door.Scopes = append(door.Scopes, scope)
			}
		}
	}
	item, _ := strconv.ParseInt(r.URL.Query().Get("item"), 10, 64) // without one, back to the connections
	way := connecting{c.ID, person(r, user).ID, user.ID, rand.Text(), oauth2.GenerateVerifier(), time.Now().Add(10 * time.Minute), item}
	http.SetCookie(w, a.auth.cookie(connectCookie+"_"+way.State, a.sealText(way, connectCookie), 10*time.Minute))
	http.Redirect(w, r, door.config(a.AppURL).AuthCodeURL(way.State, append(append(door.extra(), door.consent()...), oauth2.S256ChallengeOption(way.Verifier), oauth2.AccessTypeOffline)...), http.StatusFound)
	return nil
}

// connected is where the other service sends the person back. They land on the page they left, which says what went wrong.
func (a *App) connected(w http.ResponseWriter, r *http.Request, user db.User) error {
	page, wrong, err := a.finishSignIn(w, r, user)
	if err != nil {
		log.Println("connect:", err)
		wrong = "failed"
	}
	if wrong != "" {
		mark := "?"
		if strings.Contains(page, "?") {
			mark = "&"
		}
		page = strings.Replace(page, "#", mark+"connect="+wrong+"#", 1)
	}
	http.Redirect(w, r, page, http.StatusFound)
	return nil
}

// finishSignIn says which page the person came from and, in one word that the page knows, what went wrong.
func (a *App) finishSignIn(w http.ResponseWriter, r *http.Request, user db.User) (page, wrong string, err error) {
	page = "/you#connections"
	// Each sign-in has a cookie of its own, so that several can be open at once.
	name := connectCookie + "_" + r.URL.Query().Get("state")
	saved, err := r.Cookie(cookieName(a.AppURL, name))
	if err != nil {
		return page, "again", nil
	}
	http.SetCookie(w, a.auth.cookie(name, "", 0))
	var way connecting
	if err := a.unsealText(saved.Value, connectCookie, &way); err != nil || way.User != user.ID || way.State != r.URL.Query().Get("state") || time.Now().After(way.Until) {
		return page, "again", nil
	}
	page = way.back(page)
	if way.Account != user.ID {
		space, _, err := a.space(r.Context(), itoa(way.Account), user, "editor")
		if err != nil {
			return page, "", err
		}
		r = r.WithContext(context.WithValue(r.Context(), personKey{}, user))
		user, page = space, way.back("/team#connections")
	}
	c, err := a.q.Connector(r.Context(), way.Connector)
	if err != nil {
		return page, "", err
	}
	door, err := a.doorOf(c.ID, c.Secret)
	if err != nil {
		return page, "", err
	}
	if !door.comesFrom(r.URL.Query()) {
		log.Printf("connector %s: an answer from %q", c.Slug, r.URL.Query().Get("iss"))
		return page, "again", nil
	}
	if c.Access == "shared" {
		if !administers(user) {
			return page, "failed", nil
		}
		page = way.back("/admin#integrations")
	}
	if wrong := r.URL.Query().Get("error"); wrong != "" && wrong != "access_denied" {
		log.Printf("connector %s: %q %q", c.Slug, wrong, r.URL.Query().Get("error_description"))
		return page, "refused", nil
	}
	if r.URL.Query().Get("code") == "" { // the person said no
		return page, "", nil
	}
	token, err := door.config(a.AppURL).Exchange(clientFor(r.Context(), c.OwnerID), r.URL.Query().Get("code"), append(door.extra(), oauth2.VerifierOption(way.Verifier))...)
	if err != nil {
		log.Printf("connector %s: %v", c.Slug, err)
		return page, "refused", nil
	}
	kin, err := a.kin(r.Context(), user, c)
	if err != nil {
		return page, "", err
	}
	// People can allow only some of what was asked. A part without its permissions stays unconnected.
	given, some := token.Extra("scope").(string)
	allowed := strings.Fields(given)
	wrong = "permissions"
	joined, refused := []joining{}, []db.Connector{}
	for _, one := range kin {
		its := token
		if x := one.door.Exchange; x != nil { // each gives its own key, and one may not know the person
			if its, err = x.ask(clientFor(r.Context(), one.OwnerID), x.Address, "access_token", token.AccessToken); err != nil {
				log.Printf("connector %s: %v", one.Slug, err)
				wrong, refused = "refused", append(refused, one.Connector)
				continue
			}
		} else if len(kin) > 1 && some && slices.ContainsFunc(one.door.Scopes, func(scope string) bool { return !slices.Contains(allowed, scope) }) {
			continue
		}
		joined = append(joined, joining{one.Connector, signedInAs{*its, time.Now()}})
	}
	if len(joined) == 0 {
		return page, wrong, nil
	}
	if err = a.connect(r, user, joined, refused); errors.Is(err, errMoved) {
		return page, "again", nil
	}
	return page, "", err
}

type relative struct {
	db.Connector
	door Door
}

// kin are the connectors that one sign-in is good for: this one first, and those set up together with it that the person may use.
// One sign-in for everyone is only given and ended by administrators, for all of them.
func (a *App) kin(ctx context.Context, user db.User, c db.Connector) ([]relative, error) {
	door, err := a.doorOf(c.ID, c.Secret)
	if err != nil {
		return nil, err
	}
	out := []relative{{c, door}}
	if c.Family == "" || c.OwnerID != nil {
		return out, nil
	}
	may, err := a.q.ConnectorsFor(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	family, err := a.q.Family(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	for _, one := range family {
		if one.ID == c.ID || one.Access != c.Access || c.Access != "shared" && !slices.ContainsFunc(may, func(m db.ConnectorsForRow) bool { return m.ID == one.ID }) {
			continue
		}
		its, err := a.doorOf(one.ID, one.Secret)
		if err != nil {
			return nil, err
		}
		if its.sameAs(door) {
			out = append(out, relative{one, its})
		}
	}
	return out, nil
}

type joining struct {
	db.Connector
	secret personSecret
}

// personSecret is what someone connects with: a key that they have, or a sign-in.
//
//sumtype:decl
type personSecret interface{ personSecret() }

func (givenKey) personSecret()   {}
func (signedInAs) personSecret() {}

var errMoved = problem{http.StatusConflict, "This connection just changed. Connect again."}

// connect keeps the keys of one sign-in, all at once. Where it was refused, a key from before goes: it may be of another account.
func (a *App) connect(r *http.Request, user db.User, joined []joining, refused []db.Connector) error {
	whose, who := holder(joined[0].Access, user.ID), person(r, user)
	err := inTx(r.Context(), a.pool, func(q *db.Queries) error {
		for _, one := range joined {
			// People may connect to it in another way since the sign-in began, and a key from the old place must not reach the new one.
			if now, err := q.ConnectorSecret(r.Context(), one.ID); errors.Is(err, pgx.ErrNoRows) || (err == nil && !bytes.Equal(now, one.Secret)) {
				return errMoved
			} else if err != nil {
				return err
			}
			if err := q.Connect(r.Context(), db.ConnectParams{ConnectorID: one.ID, UserID: whose, Secret: a.seal(one.secret, ofHolder(one.ID, whose))}); err != nil {
				return err
			}
			if err := q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &who.ID, Action: "connect", Target: one.Title}); err != nil {
				return err
			}
		}
		for _, one := range refused {
			if err := q.Disconnect(r.Context(), db.DisconnectParams{ConnectorID: one.ID, UserID: whose}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if whose == nil {
		return a.spread(r.Context())
	}
	return a.envs.WriteCatalog(r.Context(), user.ID)
}

func (a *App) giveKey(w http.ResponseWriter, r *http.Request, user db.User, c db.Connector) error {
	var in struct{ Key string }
	if err := read(r, &in); err != nil {
		return err
	}
	in.Key = strings.TrimSpace(in.Key)
	if c.Access != "key" || !validKey(in.Key) {
		return problem{http.StatusBadRequest, "The key is not valid."}
	}
	return done(w, a.connect(r, user, []joining{{c, givenKey(in.Key)}}, nil))
}

func (a *App) disconnect(w http.ResponseWriter, r *http.Request, user db.User, c db.Connector) error {
	whose := holder(c.Access, user.ID)
	if whose == nil && !administers(person(r, user)) {
		return problem{http.StatusForbidden, "Only for administrators."}
	}
	kin := []relative{{Connector: c}}
	if whichSignsIn(c.Access) {
		// Ending the sign-in there ends it for all that share it.
		var err error
		if kin, err = a.kin(r.Context(), user, c); err != nil {
			return err
		}
		if sealed, err := a.q.Connection(r.Context(), db.ConnectionParams{ConnectorID: c.ID, UserID: whose}); err == nil {
			a.leave(r.Context(), c, whose, sealed)
		}
	}
	for _, one := range kin {
		if err := a.q.Disconnect(r.Context(), db.DisconnectParams{ConnectorID: one.ID, UserID: whose}); err != nil {
			return err
		}
	}
	return a.connectorsNoted(w, r, user, whose != nil, "disconnect", c.Title)
}

func whichSignsIn(access string) bool { return access == "account" || access == "shared" }

var errNotConnected = errors.New("it is not connected")

// ownConnection is the account's own sign-in that allows something, if the company has such a connection. Without its key, they still have to sign in.
func (a *App) ownConnection(ctx context.Context, scope string, account int64) (id int64, key string, err error) {
	connectors, err := a.q.ConnectorsFor(ctx, account)
	if err != nil {
		return 0, "", err
	}
	for _, c := range connectors {
		if c.Access != "account" || c.OwnerID != nil {
			continue
		}
		door, err := a.doorOf(c.ID, c.Secret)
		if err != nil {
			return 0, "", err
		}
		if !slices.Contains(door.Scopes, scope) {
			continue
		}
		id = c.ID
		if !c.Ready {
			continue
		}
		key, err := a.tokenOf(ctx, c, &account, "")
		if ended(err) {
			return id, "", errNotConnected
		}
		return id, key, err
	}
	return id, "", errNotConnected
}

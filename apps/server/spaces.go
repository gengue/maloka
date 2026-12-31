package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// A team space is an account of its own that several people use. Whoever works in one is still themself: the space only
// decides whose environment, skills, integrations and spending are used.

const maxSpaces = 5 // that one person may own, so nobody gets around their spending limit by adding more

var ranks = []string{"viewer", "editor", "owner"}

func itoa(id int64) string { return strconv.FormatInt(id, 10) }

func atLeast(role, needed string) bool {
	return slices.Index(ranks, role) >= slices.Index(ranks, needed)
}

type personKey struct{}

// person says who is really asking, also inside a space.
func person(r *http.Request, user db.User) db.User {
	if p, ok := r.Context().Value(personKey{}).(db.User); ok {
		return p
	}
	return user
}

// space finds the space with this number, if the person is in it with at least that role.
func (a *App) space(ctx context.Context, id string, user db.User, needed string) (db.User, string, error) {
	number, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		return db.User{}, "", pgx.ErrNoRows
	}
	found, err := a.q.SpaceFor(ctx, db.SpaceForParams{ID: number, UserID: user.ID})
	if err != nil {
		return db.User{}, "", err
	}
	if !atLeast(found.Role, needed) {
		return db.User{}, "", problem{http.StatusForbidden, "Your role in this team space does not allow that."}
	}
	return found.User, found.Role, nil
}

// spaceOf reads which space the page is in. Links cannot send a header, so they say it in the address.
func spaceOf(r *http.Request) string {
	return cmp.Or(r.Header.Get("X-Space"), r.URL.Query().Get("space"))
}

// account runs a handler for the space the page is in, or for the person if it is in none.
func (a *App) account(needed string, h handler) http.HandlerFunc {
	return a.signedIn(func(w http.ResponseWriter, r *http.Request, user db.User) error {
		id := spaceOf(r)
		if id == "" {
			return h(w, r, user)
		}
		space, _, err := a.space(r.Context(), id, user, needed)
		if err != nil {
			return err
		}
		return h(w, r.WithContext(context.WithValue(r.Context(), personKey{}, user)), space)
	})
}

func (a *App) createSpace(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	var in struct{ Name string }
	if err := read(r, &in); err != nil {
		return err
	}
	name, err := spaceName(in.Name)
	if err != nil {
		return err
	}
	var space db.User
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockUser(ctx, user.ID); err != nil {
			return err
		}
		own, err := q.SpacesOf(ctx, user.ID)
		if err != nil {
			return err
		}
		owned := 0
		for _, s := range own {
			if s.Role == "owner" {
				owned++
			}
		}
		if owned >= maxSpaces {
			return problem{http.StatusConflict, "You already own " + strconv.Itoa(maxSpaces) + " team spaces."}
		}
		if space, err = q.CreateSpace(ctx, db.CreateSpaceParams{Email: "space:" + rand.Text(), Name: name}); err != nil {
			return err
		}
		if err := q.SetMember(ctx, db.SetMemberParams{SpaceID: space.ID, UserID: user.ID, Role: "owner"}); err != nil {
			return err
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "create team space", Target: name})
	})
	if err != nil {
		return err
	}
	return reply(w, map[string]int64{"id": space.ID})
}

func spaceName(name string) (string, error) {
	name = strings.Join(strings.Fields(name), " ")
	if name == "" || utf8.RuneCountInString(name) > 80 {
		return "", problem{http.StatusBadRequest, "The team space needs a name."}
	}
	return name, nil
}

func (a *App) showSpace(w http.ResponseWriter, r *http.Request, user db.User) error {
	space, role, err := a.space(r.Context(), r.PathValue("id"), user, "viewer")
	if err != nil {
		return err
	}
	members, err := a.q.Members(r.Context(), space.ID)
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"id": space.ID, "name": space.Name, "about": space.About, "role": role, "members": members})
}

func (a *App) changeSpace(w http.ResponseWriter, r *http.Request, user db.User) error {
	space, _, err := a.space(r.Context(), r.PathValue("id"), user, "editor")
	if err != nil {
		return err
	}
	var in struct{ Name, About *string } // what is not sent stays
	if err := read(r, &in); err != nil {
		return err
	}
	name := space.Name
	if in.Name != nil {
		if name, err = spaceName(*in.Name); err != nil {
			return err
		}
		in.Name = &name
	}
	if in.About != nil {
		if utf8.RuneCountInString(*in.About) > 10_000 {
			return problem{http.StatusBadRequest, "That is too long."}
		}
		*in.About = strings.TrimSpace(*in.About)
	}
	if err := a.q.ChangeSpace(r.Context(), db.ChangeSpaceParams{ID: space.ID, Name: in.Name, About: in.About}); err != nil {
		return err
	}
	if err := a.envs.WriteCatalog(r.Context(), space.ID); err != nil {
		return err
	}
	return a.noted(w, r, user, "change team space", name)
}

// setMember adds someone, changes their role or, without a role, takes them out. Anyone may take themself out.
func (a *App) setMember(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	space, role, err := a.space(ctx, r.PathValue("id"), user, "viewer")
	if err != nil {
		return err
	}
	var in struct{ Email, Role string }
	if err := read(r, &in); err != nil {
		return err
	}
	who, err := a.q.PersonByEmail(ctx, strings.ToLower(strings.TrimSpace(in.Email)))
	if errors.Is(err, pgx.ErrNoRows) {
		return problem{http.StatusNotFound, "Nobody with that email has signed in yet."}
	} else if err != nil {
		return err
	}
	if role != "owner" && (who.ID != user.ID || in.Role != "") {
		return problem{http.StatusForbidden, "Only owners decide who is in the team space."}
	}
	if in.Role != "" && !slices.Contains(ranks, in.Role) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockUser(ctx, space.ID); err != nil {
			return err
		}
		if in.Role == "" {
			err = q.RemoveMember(ctx, db.RemoveMemberParams{SpaceID: space.ID, UserID: who.ID})
		} else {
			err = q.SetMember(ctx, db.SetMemberParams{SpaceID: space.ID, UserID: who.ID, Role: in.Role})
		}
		if err != nil {
			return err
		}
		members, err := q.Members(ctx, space.ID)
		if err != nil {
			return err
		}
		if !slices.ContainsFunc(members, func(m db.MembersRow) bool { return m.Role == "owner" }) {
			return problem{http.StatusConflict, "The team space needs an owner."}
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "team space member", Target: space.Name + ": " + who.Email + " " + cmp.Or(in.Role, "removed")})
	})
	if err != nil {
		return err
	}
	a.envs.PartWith(space.ID, who.ID)
	if err := a.envs.WriteCatalog(ctx, space.ID); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) deleteSpace(w http.ResponseWriter, r *http.Request, user db.User) error {
	space, _, err := a.space(r.Context(), r.PathValue("id"), user, "owner")
	if err != nil {
		return err
	}
	// Closing the page does not stop it halfway.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 3*time.Minute)
	defer cancel()
	r = r.WithContext(ctx)
	// The files go first, because a copy being made or a server that is away can refuse that. The space itself goes last:
	// until everything is gone its owners still see it, and can ask again. Every step can be done twice.
	err = a.envs.Delete(ctx, space.ID, func() error {
		if err := a.deleteRest(ctx, space.ID); err != nil {
			return err
		}
		return a.q.SpaceDeleted(ctx, space.ID)
	})
	if err != nil {
		return err
	}
	return a.noted(w, r, user, "delete team space", space.Name)
}

// deleteRest removes the apps of an account, and the chat apps of a team space.
func (a *App) deleteRest(ctx context.Context, account int64) error {
	if err := a.q.ForgetWork(ctx, account); err != nil {
		return err
	}
	if err := a.programs.DeleteOf(ctx, account); err != nil {
		return err
	}
	channels, err := a.q.ChannelsOf(ctx, &account)
	if err != nil {
		return err
	}
	for _, c := range channels {
		if err := a.closeChannel(ctx, c); err != nil {
			return err
		}
	}
	return nil
}

// colleagues is who a space or a file can be shared with.
func (a *App) colleagues(w http.ResponseWriter, r *http.Request, _ db.User) error {
	list, err := a.q.Colleagues(r.Context())
	if err != nil {
		return err
	}
	return reply(w, list)
}

// teams are the company's groups, for whoever shares something with one.
func (a *App) teams(w http.ResponseWriter, r *http.Request, _ db.User) error {
	list, err := a.q.Teams(r.Context())
	if err != nil {
		return err
	}
	return reply(w, list)
}

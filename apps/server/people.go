package main

import (
	"cmp"
	"errors"
	"maps"
	"net/http"
	"net/mail"
	"slices"
	"strconv"
	"strings"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

func (a *App) people(w http.ResponseWriter, r *http.Request, _ db.User) error {
	people, err := a.q.People(r.Context())
	if err != nil {
		return err
	}
	groups, err := a.q.Groups(r.Context())
	if err != nil {
		return err
	}
	limits, err := a.q.Limits(r.Context())
	if err != nil {
		return err
	}
	models, err := a.envs.AllModels(r.Context())
	if err != nil {
		return err
	}
	more, err := a.envs.MoreModels(r.Context())
	if err != nil {
		return err
	}
	on, err := a.envs.Running(r.Context())
	if err != nil {
		return err
	}
	// Not slices.Collect nor slices.Concat: they give null for none.
	running := slices.AppendSeq([]int64{}, maps.Keys(on))
	screens := false // whether this server has the programs for one
	for _, image := range a.Images {
		has, err := a.envs.own.hasImage(r.Context(), image+screenImage)
		if err != nil {
			return err
		}
		screens = screens || has
	}
	return reply(w, map[string]any{"screens": screens, "people": people, "groups": groups, "limits": limits, "running": running, "images": a.Images, "models": append(append([]string{}, models...), more...)})
}

func (a *App) changePerson(w http.ResponseWriter, r *http.Request, actor db.User) error {
	ctx := r.Context()
	var in struct {
		Role     *string
		Disabled *bool
		Image    *string
		Size     *string // empty for what their teams give
		// One team at a time: a list of all of them would undo what someone else changes meanwhile.
		Join, Leave int64
		Lead        *struct {
			ID int64
			On bool
		}
	}
	if err := read(r, &in); err != nil {
		return err
	}
	person, err := a.q.User(ctx, pathID(r))
	if err != nil {
		return err
	}
	if in.Role != nil && !slices.Contains([]string{"member", "content", "admin", "owner"}, *in.Role) || in.Image != nil && *in.Image != "" && !slices.Contains(a.Images, *in.Image) || in.Size != nil && !isSize(*in.Size) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if person.Space && (in.Role != nil || in.Disabled != nil) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if actor.Role != "owner" && (in.Role != nil && (administers(person) || administers(db.User{Role: *in.Role})) || in.Disabled != nil && administers(person)) {
		return problem{http.StatusForbidden, "Only an owner decides who is an administrator."}
	}
	teams := in.Join != 0 || in.Leave != 0 || in.Lead != nil
	losesOwner := person.Role == "owner" && (in.Role != nil && *in.Role != "owner" || in.Disabled != nil && *in.Disabled)
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		note := func(action string) error {
			return q.AddAudit(ctx, db.AddAuditParams{ActorID: &actor.ID, Action: action, Target: person.Email})
		}
		if in.Disabled != nil && !*in.Disabled { // their apps come back too
			if err := q.LockAlwaysOn(ctx); err != nil {
				return err
			}
			if person, err = q.User(ctx, person.ID); err != nil { // someone may have shut them out while this waited
				return err
			}
		}
		if losesOwner {
			if _, err := tx.Exec(ctx, "select pg_advisory_xact_lock(2)"); err != nil {
				return err
			}
			if others, err := q.OtherActiveOwners(ctx, person.ID); err != nil {
				return err
			} else if others == 0 {
				return problem{http.StatusConflict, "Someone has to stay as owner."}
			}
		}
		if in.Role != nil {
			if err := q.SetRole(ctx, db.SetRoleParams{ID: person.ID, Role: *in.Role}); err != nil {
				return err
			}
			if err := note("role " + *in.Role); err != nil {
				return err
			}
		}
		if in.Image != nil {
			var image *string
			if *in.Image != "" {
				image = in.Image
			}
			if err := q.SetImage(ctx, db.SetImageParams{UserID: person.ID, Image: image}); err != nil {
				return err
			}
			if err := note("version " + *in.Image); err != nil {
				return err
			}
		}
		if in.Size != nil {
			if err := q.SetSize(ctx, sizeFor(person.ID, *in.Size)); err != nil {
				return err
			}
			if err := note("size " + cmp.Or(*in.Size, "automatic")); err != nil {
				return err
			}
		}
		if in.Join != 0 {
			if err := q.EnterGroup(ctx, db.EnterGroupParams{GroupID: in.Join, UserID: person.ID}); err != nil {
				return noSuchTeam(err)
			}
		}
		if in.Leave != 0 {
			if err := q.LeaveGroup(ctx, db.LeaveGroupParams{GroupID: in.Leave, UserID: person.ID}); err != nil {
				return err
			}
		}
		if in.Lead != nil {
			if n, err := q.LeadGroup(ctx, db.LeadGroupParams{GroupID: in.Lead.ID, UserID: person.ID, Editor: in.Lead.On}); err != nil {
				return err
			} else if n == 0 {
				return problem{http.StatusConflict, "They are not in this team anymore."}
			}
		}
		if teams {
			if err := note("groups"); err != nil {
				return err
			}
		}
		if in.Disabled == nil {
			return nil
		}
		if !*in.Disabled {
			if err := q.EnableUser(ctx, person.ID); err != nil {
				return err
			}
			if person.DisabledAt != nil {
				if err := a.programs.fitAlwaysOn(ctx, q, func(r db.ProgramsRow) bool { return r.AccountID == person.ID }); err != nil {
					return err
				}
			}
			return note("let in")
		}
		if err := q.DisableUser(ctx, person.ID); err != nil {
			return err
		}
		if err := q.DeleteUserSessions(ctx, person.ID); err != nil {
			return err
		}
		if err := q.RaiseGeneration(ctx, person.ID); err != nil {
			return err
		}
		return note("shut out")
	})
	if err != nil {
		return err
	}
	if in.Disabled != nil && *in.Disabled {
		a.envs.PartWith(0, person.ID) // from every team space
		a.reached.look(ctx)
	}
	if in.Disabled != nil && *in.Disabled || in.Image != nil {
		if err := a.envs.Stop(ctx, person.ID); err != nil {
			return err
		}
	} else if teams {
		only := []int64{person.ID}
		if in.Disabled != nil {
			only = nil // their team spaces name them again
		}
		if err := a.spread(ctx, only...); err != nil {
			return err
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// addPeople lets an administrator put people in teams before their first sign-in.
func (a *App) addPeople(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in struct {
		Emails  []string
		GroupID *int64
	}
	if err := read(r, &in); err != nil {
		return err
	}
	if len(in.Emails) == 0 || len(in.Emails) > maxAtOnce {
		return problem{http.StatusBadRequest, "Add between 1 and 1000 people at a time."}
	}
	for i, email := range in.Emails {
		email = strings.ToLower(strings.TrimSpace(email))
		at, err := mail.ParseAddress(email)
		if err != nil || at.Address != email {
			return problem{http.StatusBadRequest, "This is not an email address: " + email}
		}
		if _, domain, _ := strings.Cut(email, "@"); !slices.Contains(a.Domains, domain) {
			return problem{http.StatusBadRequest, "Only company addresses can sign in: " + email}
		}
		in.Emails[i] = email
	}
	err := pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		for _, email := range in.Emails {
			person, err := q.AddPerson(r.Context(), email)
			if err != nil {
				return err
			}
			if in.GroupID != nil && !person.Space {
				if err := q.EnterGroup(r.Context(), db.EnterGroupParams{GroupID: *in.GroupID, UserID: person.ID}); err != nil {
					return noSuchTeam(err)
				}
			}
			if err := q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &actor.ID, Action: "add person", Target: email}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if err := a.spread(r.Context()); err != nil { // some of them may have been here already
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// changePeople does the same to many at once: into a team, out of one, or another monthly limit.
func (a *App) changePeople(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in struct {
		IDs         []int64
		Join, Leave int64
		Limit       *struct{ Usd *float64 } // an empty amount removes it
		Size        *string
	}
	if err := read(r, &in); err != nil {
		return err
	}
	if len(in.IDs) == 0 || len(in.IDs) > maxAtOnce || in.Limit != nil && in.Limit.Usd != nil && (*in.Limit.Usd < 0 || *in.Limit.Usd > 1e6) || in.Size != nil && !isSize(*in.Size) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		people, err := q.PeopleOnly(ctx, in.IDs)
		if err != nil {
			return err
		}
		for _, person := range people {
			id := person.ID
			if in.Join != 0 {
				if err := q.EnterGroup(ctx, db.EnterGroupParams{GroupID: in.Join, UserID: id}); err != nil {
					return noSuchTeam(err)
				}
			}
			if in.Leave != 0 {
				if err := q.LeaveGroup(ctx, db.LeaveGroupParams{GroupID: in.Leave, UserID: id}); err != nil {
					return err
				}
			}
			if in.Size != nil {
				if err := q.SetSize(ctx, sizeFor(id, *in.Size)); err != nil {
					return err
				}
			}
			if in.Limit != nil {
				if in.Limit.Usd == nil {
					err = q.ClearLimit(ctx, db.ClearLimitParams{Kind: "user", RefID: id, Period: "month"})
				} else {
					err = q.SetLimit(ctx, db.SetLimitParams{Kind: "user", RefID: id, Period: "month", Usd: *in.Limit.Usd})
				}
				if err != nil {
					return err
				}
			}
		}
		// What was asked, once, and whom it touched.
		what := []string{}
		if in.Join != 0 {
			name, err := q.GroupName(ctx, in.Join)
			if err != nil {
				return noSuchTeam(err)
			}
			what = append(what, "into "+name)
		}
		if in.Leave != 0 {
			name, err := q.GroupName(ctx, in.Leave)
			if err != nil {
				return noSuchTeam(err)
			}
			what = append(what, "out of "+name)
		}
		if in.Limit != nil {
			amount := "none"
			if in.Limit.Usd != nil {
				amount = strconv.FormatFloat(*in.Limit.Usd, 'f', 2, 64)
			}
			what = append(what, "monthly limit "+amount)
		}
		if in.Size != nil {
			what = append(what, "size "+cmp.Or(*in.Size, "automatic"))
		}
		for _, person := range people {
			if err := q.AddAudit(ctx, db.AddAuditParams{ActorID: &actor.ID, Action: "change person", Target: person.Email + ": " + strings.Join(what, ", ")}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if in.Join != 0 || in.Leave != 0 {
		if err := a.spread(ctx, in.IDs...); err != nil {
			return err
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func noSuchTeam(err error) error {
	if errors.Is(err, pgx.ErrNoRows) || strings.Contains(err.Error(), "23503") {
		return problem{http.StatusBadRequest, "That team is gone."}
	}
	return err
}

func (a *App) stopPerson(w http.ResponseWriter, r *http.Request, actor db.User) error {
	person, err := a.q.User(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	if err := a.envs.Stop(r.Context(), person.ID); err != nil {
		return err
	}
	return a.noted(w, r, actor, "stop assistant", person.Email)
}

// deleteData removes for good what someone without access left: their files and their chats. Also what is left of a team space
// whose deletion stopped halfway.
func (a *App) deleteData(w http.ResponseWriter, r *http.Request, actor db.User) error {
	person, err := a.q.User(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	if person.DisabledAt == nil {
		return problem{http.StatusConflict, "Remove their access first."}
	}
	if err := a.envs.Delete(r.Context(), person.ID, func() error { return a.deleteRest(r.Context(), person.ID) }); err != nil {
		return err
	}
	if err := a.q.DeleteFeedbackOf(r.Context(), person.ID); err != nil {
		return err
	}
	if err := a.q.SpaceDeleted(r.Context(), person.ID); err != nil {
		return err
	}
	return a.noted(w, r, actor, "delete data", person.Email)
}

package main

import (
	"cmp"
	"context"
	"errors"
	"maps"
	"net/http"
	"net/mail"
	"slices"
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

// forAnyone is what changes in the same way for one person and for many.
type forAnyone struct {
	Size *string // empty for what their teams give
	// One team at a time: a list of all of them would undo what someone else changes meanwhile.
	Join, Leave int64
}

func (in forAnyone) apply(ctx context.Context, q *db.Queries, id int64) error {
	return inOrder(
		step{in.Size != nil, func() error { return q.SetSize(ctx, db.SetSizeParams{UserID: id, Size: orNil(*in.Size)}) }},
		step{in.Join != 0, func() error { return noSuchTeam(q.EnterGroup(ctx, db.EnterGroupParams{GroupID: in.Join, UserID: id})) }},
		step{in.Leave != 0, func() error { return q.LeaveGroup(ctx, db.LeaveGroupParams{GroupID: in.Leave, UserID: id}) }},
	)
}

// inTurn does one thing after another to the same row, until one fails.
func inTurn[ID any](ctx context.Context, id ID, steps ...func(context.Context, ID) error) error {
	for _, step := range steps {
		if err := step(ctx, id); err != nil {
			return err
		}
	}
	return nil
}

type changePersonBody struct {
	forAnyone
	Role     *string
	Disabled *bool
	Image    *string
	Lead     *struct {
		ID int64
		On bool
	}
}

func (a *App) changePerson(w http.ResponseWriter, r *http.Request, actor db.User, in changePersonBody) error {
	ctx := r.Context()
	person, err := a.q.User(ctx, pathID(r))
	if err != nil {
		return err
	}
	if in.Role != nil && !slices.Contains([]string{"member", "content", "admin", "owner"}, *in.Role) || in.Image != nil && *in.Image != "" && !slices.Contains(a.Images, *in.Image) ||
		in.Size != nil && !isSize(*in.Size) || person.Space && (in.Role != nil || in.Disabled != nil) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if actor.Role != "owner" && (in.Role != nil && (administers(person) || administers(db.User{Role: *in.Role})) || in.Disabled != nil && administers(person)) {
		return problem{http.StatusForbidden, "Only an owner decides who is an administrator."}
	}
	shutOut, letIn := in.Disabled != nil && *in.Disabled, in.Disabled != nil && !*in.Disabled
	teams := in.Join != 0 || in.Leave != 0 || in.Lead != nil
	losesOwner := person.Role == "owner" && (shutOut || in.Role != nil && *in.Role != "owner")
	err = inTx(ctx, a.pool, func(q *db.Queries) error {
		note := func(asked bool, action string) step {
			return step{asked, func() error {
				return q.AddAudit(ctx, db.AddAuditParams{ActorID: &actor.ID, Action: action, Target: person.Email})
			}}
		}
		return inOrder(
			step{letIn, func() error { return q.LockAlwaysOn(ctx) }},                             // their apps come back too
			step{letIn, func() (err error) { person, err = q.User(ctx, person.ID); return err }}, // someone may have shut them out while this waited
			step{losesOwner, func() error { return staysOwned(ctx, q, person.ID) }},
			step{in.Role != nil, func() error { return q.SetRole(ctx, db.SetRoleParams{ID: person.ID, Role: *in.Role}) }},
			note(in.Role != nil, "role "+orZero(in.Role)),
			step{in.Image != nil, func() error { return q.SetImage(ctx, db.SetImageParams{UserID: person.ID, Image: orNil(*in.Image)}) }},
			note(in.Image != nil, "version "+orZero(in.Image)),
			step{true, func() error { return in.apply(ctx, q, person.ID) }},
			note(in.Size != nil, "size "+cmp.Or(orZero(in.Size), "automatic")),
			step{in.Lead != nil, func() error {
				gone := problem{http.StatusConflict, "They are not in this team anymore."}
				return orNone(gone)(q.LeadGroup(ctx, db.LeadGroupParams{GroupID: in.Lead.ID, UserID: person.ID, Editor: in.Lead.On}))
			}},
			note(teams, "groups"),
			step{letIn, func() error { return q.EnableUser(ctx, person.ID) }},
			step{letIn, func() error {
				if person.DisabledAt == nil {
					return nil
				}
				return a.programs.fitAlwaysOn(ctx, q, func(r db.ProgramsRow) bool { return r.AccountID == person.ID })
			}},
			note(letIn, "let in"),
			step{shutOut, func() error { return inTurn(ctx, person.ID, q.DisableUser, q.DeleteUserSessions, q.RaiseGeneration) }},
			note(shutOut, "shut out"),
		)
	})
	if err != nil {
		return err
	}
	if shutOut {
		a.envs.PartWith(0, person.ID) // from every team space
		a.reached.look(ctx)
	}
	switch {
	case shutOut || in.Image != nil:
		err = a.envs.Stop(ctx, person.ID)
	case teams && letIn: // their team spaces name them again
		err = a.spread(ctx)
	case teams:
		err = a.spread(ctx, person.ID)
	}
	return done(w, err)
}

// staysOwned fails if nobody else is an owner.
func staysOwned(ctx context.Context, q *db.Queries, without int64) error {
	if err := q.LockOwners(ctx); err != nil {
		return err
	}
	others, err := q.OtherActiveOwners(ctx, without)
	if err == nil && others == 0 {
		return problem{http.StatusConflict, "Someone has to stay as owner."}
	}
	return err
}

type addPeopleBody struct {
	Emails  []string
	GroupID *int64
}

// addPeople lets an administrator put people in teams before their first sign-in.
func (a *App) addPeople(w http.ResponseWriter, r *http.Request, actor db.User, in addPeopleBody) error {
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
	err := inTx(r.Context(), a.pool, func(q *db.Queries) error {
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
	return done(w, a.spread(r.Context())) // some of them may have been here already
}

type changePeopleBody struct {
	forAnyone
	IDs   []int64
	Limit *struct{ Usd *float64 } // an empty amount removes it
}

// changePeople does the same to many at once: into a team, out of one, or another monthly limit.
func (a *App) changePeople(w http.ResponseWriter, r *http.Request, actor db.User, in changePeopleBody) error {
	if len(in.IDs) == 0 || len(in.IDs) > maxAtOnce || in.Limit != nil && !limitOK(in.Limit.Usd) || in.Size != nil && !isSize(*in.Size) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	ctx := r.Context()
	err := inTx(ctx, a.pool, func(q *db.Queries) error {
		people, err := q.PeopleOnly(ctx, in.IDs)
		if err != nil {
			return err
		}
		amount := ""
		for _, person := range people {
			if err := in.apply(ctx, q, person.ID); err != nil {
				return err
			}
			if in.Limit != nil {
				if amount, err = putLimit(ctx, q, setLimitBody{Kind: "user", RefID: person.ID, Period: "month", Usd: in.Limit.Usd}); err != nil {
					return err
				}
			}
		}
		// What was asked, once, and whom it touched.
		what := []string{}
		for _, team := range []struct {
			id  int64
			how string
		}{{in.Join, "into "}, {in.Leave, "out of "}} {
			if team.id == 0 {
				continue
			}
			name, err := q.GroupName(ctx, team.id)
			if err != nil {
				return noSuchTeam(err)
			}
			what = append(what, team.how+name)
		}
		if in.Limit != nil {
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
	if err == nil && (in.Join != 0 || in.Leave != 0) {
		err = a.spread(ctx, in.IDs...)
	}
	return done(w, err)
}

func noSuchTeam(err error) error {
	if errors.Is(err, pgx.ErrNoRows) || err != nil && strings.Contains(err.Error(), "23503") {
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
	if err := inTurn(r.Context(), person.ID, a.q.DeleteFeedbackOf, a.q.DeleteBackground, a.q.SpaceDeleted); err != nil {
		return err
	}
	return a.noted(w, r, actor, "delete data", person.Email)
}

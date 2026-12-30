package main

import (
	"cmp"
	"context"
	"math"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

func (a *App) addGroup(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in struct{ Name string }
	if err := read(r, &in); err != nil {
		return err
	}
	name, err := groupName(in.Name)
	if err != nil {
		return err
	}
	if _, err := a.q.CreateGroup(r.Context(), name); err != nil {
		return nameTaken(err)
	}
	return a.noted(w, r, actor, "add group", name)
}

// changeGroup changes only what the request brings.
func (a *App) changeGroup(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in struct {
		Name   *string
		Models *[]string
		Power  *bool
	}
	if err := read(r, &in); err != nil {
		return err
	}
	old, err := a.q.GroupName(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	if in.Power != nil {
		if err := a.q.SetGroupPower(r.Context(), db.SetGroupPowerParams{ID: pathID(r), Power: *in.Power}); err != nil {
			return err
		}
		size := "normal"
		if *in.Power {
			size = "power"
		}
		return a.noted(w, r, actor, "group size", old+": "+size)
	}
	if in.Name != nil {
		name, err := groupName(*in.Name)
		if err != nil {
			return err
		}
		if err := a.q.RenameGroup(r.Context(), db.RenameGroupParams{ID: pathID(r), Name: name}); err != nil {
			return nameTaken(err)
		}
		return a.noted(w, r, actor, "rename group", old+" is now "+name)
	}
	if in.Models == nil {
		return problem{http.StatusBadRequest, "Nothing to change."}
	}
	allowed, err := a.envs.AllModels(r.Context())
	if err != nil {
		return err
	}
	more, err := a.envs.MoreModels(r.Context())
	if err != nil {
		return err
	}
	groups, err := a.q.Groups(r.Context())
	if err != nil {
		return err
	}
	if at := slices.IndexFunc(groups, func(g db.Group) bool { return g.ID == pathID(r) }); at >= 0 && len(*in.Models) > 0 {
		// Those of another provider are not shown. They stay for when the company goes back to it.
		for _, m := range groups[at].Models {
			if !slices.Contains(allowed, m) && !slices.Contains(more, m) && !slices.Contains(*in.Models, m) {
				*in.Models = append(*in.Models, m)
			}
		}
	}
	if len(*in.Models) > 0 && !slices.ContainsFunc(*in.Models, func(m string) bool { return slices.Contains(allowed, m) }) {
		return problem{http.StatusBadRequest, "Their assistants need a model too."}
	}
	for _, m := range *in.Models {
		if !slices.Contains(allowed, m) && !slices.Contains(more, m) && !slices.ContainsFunc(groups, func(g db.Group) bool { return g.ID == pathID(r) && slices.Contains(g.Models, m) }) {
			return problem{http.StatusBadRequest, "That model is not on the company's list."}
		}
	}
	if err := a.q.SetGroupModels(r.Context(), db.SetGroupModelsParams{ID: pathID(r), Models: *in.Models}); err != nil {
		return err
	}
	if err := a.spread(r.Context()); err != nil {
		return err
	}
	return a.noted(w, r, actor, "group models", old+": "+cmp.Or(strings.Join(*in.Models, ", "), "all"))
}

func groupName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 80 {
		return "", problem{http.StatusBadRequest, "The team needs a name."}
	}
	return name, nil
}

func nameTaken(err error) error {
	if strings.Contains(err.Error(), "23505") {
		return problem{http.StatusConflict, "That name is already in use."}
	}
	return err
}

func (a *App) removeGroup(w http.ResponseWriter, r *http.Request, actor db.User) error {
	id := pathID(r)
	name, err := a.q.GroupName(r.Context(), id)
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockGroup(r.Context(), id); err != nil {
			return err
		}
		if err := q.LockGroupItems(r.Context(), &id); err != nil {
			return err
		}
		for _, period := range []string{"day", "week", "month"} {
			if err := q.ClearLimit(r.Context(), db.ClearLimitParams{Kind: "group", RefID: id, Period: period}); err != nil {
				return err
			}
		}
		for _, leave := range []func(context.Context, *int64) error{q.LeaveItemsToMembers, q.LeaveSharedToMembers} {
			if err := leave(r.Context(), &id); err != nil {
				return err
			}
		}
		if err := q.LeaveInstalls(r.Context(), id); err != nil {
			return err
		}
		waiting, err := q.Undecided(r.Context(), db.UndecidedParams{Actor: actor.ID, ID: id})
		if err != nil {
			return err
		}
		for _, one := range waiting {
			if err := keepForAuthor(r.Context(), q, one); err != nil {
				return err
			}
		}
		if err := q.LeaveItemsToAuthors(r.Context(), db.LeaveItemsToAuthorsParams{Actor: actor.ID, ID: id}); err != nil {
			return err
		}
		if err := q.LeaveTeam(r.Context(), &id); err != nil {
			return err
		}
		if n, err := q.DeleteGroup(r.Context(), id); err != nil {
			return err
		} else if n == 0 {
			return pgx.ErrNoRows
		}
		return nil
	})
	if err != nil {
		return err
	}
	if err := a.spread(r.Context()); err != nil {
		return err
	}
	return a.noted(w, r, actor, "remove group", name)
}

// keepForAuthor makes what someone proposed something of their own.
func keepForAuthor(ctx context.Context, q *db.Queries, one db.UndecidedRow) error {
	item, err := q.CreateItem(ctx, db.CreateItemParams{Kind: one.Kind, Slug: privateSlug(one.Slug), Private: true})
	if err != nil {
		return err
	}
	if err := q.MoveRevision(ctx, db.MoveRevisionParams{ID: one.ID, ItemID: item.ID}); err != nil {
		return err
	}
	if err := q.SetCurrent(ctx, db.SetCurrentParams{ID: item.ID, CurrentRevision: &one.ID}); err != nil {
		return err
	}
	return q.AddItemPerson(ctx, db.AddItemPersonParams{ItemID: item.ID, UserID: &one.Owner, Role: "own"})
}

// ---- For whoever runs a team ----

// Below this, the total of a team would tell what one person spends.
const enoughToTell = 3

// runsTeam finds the team if the person runs it, or the whole company.
func (a *App) runsTeam(r *http.Request, user db.User) (id int64, name string, err error) {
	id = pathID(r)
	if !administers(user) {
		groups, err := a.q.UserGroups(r.Context(), user.ID)
		if err != nil {
			return 0, "", err
		}
		if !slices.ContainsFunc(groups, func(g db.UserGroupsRow) bool { return g.ID == id && g.Editor }) {
			return 0, "", problem{http.StatusForbidden, "Only for who runs the team."}
		}
	}
	name, err = a.q.GroupName(r.Context(), id)
	return id, name, err
}

// team says who is in it and what they spent together this month, in whole dollars, never what each one did.
func (a *App) team(w http.ResponseWriter, r *http.Request, user db.User) error {
	id, name, err := a.runsTeam(r, user)
	if err != nil {
		return err
	}
	members, err := a.q.TeamMembers(r.Context(), id)
	if err != nil {
		return err
	}
	var spent *float64
	if len(members) >= enoughToTell {
		usd, err := a.q.TeamSpent(r.Context(), id)
		if err != nil {
			return err
		}
		usd = math.Round(usd)
		spent = &usd
	}
	return reply(w, map[string]any{"id": id, "name": name, "members": members, "spent": spent})
}

// setTeamMember lets whoever runs a team bring people in and take them out. Who else runs it is decided in Admin.
func (a *App) setTeamMember(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	id, name, err := a.runsTeam(r, user)
	if err != nil {
		return err
	}
	var in struct {
		Email  string
		Member bool
	}
	if err := read(r, &in); err != nil {
		return err
	}
	who, err := a.q.PersonByEmail(ctx, strings.ToLower(strings.TrimSpace(in.Email)))
	if err != nil {
		return err
	}
	what := "into " + name
	if in.Member {
		err = a.q.EnterGroup(ctx, db.EnterGroupParams{GroupID: id, UserID: who.ID})
	} else {
		what = "out of " + name
		groups, err := a.q.UserGroups(ctx, who.ID)
		if err != nil {
			return err
		}
		if !administers(user) && slices.ContainsFunc(groups, func(g db.UserGroupsRow) bool { return g.ID == id && g.Editor }) {
			return problem{http.StatusForbidden, "Only an administrator takes out who runs the team."}
		}
		if err := a.q.LeaveGroup(ctx, db.LeaveGroupParams{GroupID: id, UserID: who.ID}); err != nil {
			return err
		}
	}
	if err != nil {
		return err
	}
	if err := a.spread(ctx, who.ID); err != nil {
		return err
	}
	return a.noted(w, r, user, "change person", who.Email+": "+what)
}

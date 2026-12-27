package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

const botPrefix = "bot-"

// ---- What the web asks for ----

var slugFormat = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

// A bot's face: one of ours, a small picture, or an emoji.
var iconFormat = regexp.MustCompile(`^(face:[a-z]+:[a-z]+:[a-z]+|data:image/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+|[^\x00-\x7f]{0,8})$`)

func iconOK(settings json.RawMessage) bool {
	var is struct{ Icon string }
	return len(settings) == 0 || json.Unmarshal(settings, &is) == nil && iconFormat.MatchString(is.Icon)
}

// canPublish: administrators and content editors everywhere, whoever runs a team in it.
func (a *App) canPublish(ctx context.Context, user db.User, group *int64) (bool, error) {
	if edits(user) || group == nil {
		return edits(user), nil
	}
	groups, err := a.q.UserGroups(ctx, user.ID)
	return slices.ContainsFunc(groups, func(g db.UserGroupsRow) bool { return g.ID == *group && g.Editor }), err
}

func (a *App) canSee(ctx context.Context, user db.User, group *int64) (bool, error) {
	if edits(user) || group == nil {
		return true, nil
	}
	groups, err := a.q.UserGroups(ctx, user.ID)
	return slices.ContainsFunc(groups, func(g db.UserGroupsRow) bool { return g.ID == *group }), err
}

// waiting counts the proposals this person can decide on and, for administrators, the feedback.
func (a *App) waiting(ctx context.Context, user db.User) (n int, err error) {
	list, err := a.q.Proposals(ctx)
	if err == nil && administers(user) {
		var feedback int64
		feedback, err = a.q.FeedbackWaiting(ctx)
		n = int(feedback)
	}
	for _, p := range list {
		if p.State != "proposed" || err != nil {
			continue
		}
		var can bool
		if can, err = a.canPublish(ctx, user, p.GroupID); can {
			n++
		}
	}
	return n, err
}

// listCatalog: what is installed depends on the space the page is in, and what may be decided on the person.
func (a *App) listCatalog(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, who := r.Context(), person(r, user)
	type item struct {
		db.CatalogForRow
		CanPublish bool   `json:"canPublish"`
		Role       string `json:"role"`
	}
	rows, err := a.q.CatalogFor(ctx, user.ID)
	if err != nil {
		return err
	}
	if edits(who) {
		// They also see what belongs to groups they are not in.
		seen := map[int64]bool{}
		for _, i := range rows {
			seen[i.ID] = true
		}
		all, err := a.q.Catalog(ctx)
		if err != nil {
			return err
		}
		for _, i := range all {
			if !seen[i.ID] {
				rows = append(rows, db.CatalogForRow(i))
			}
		}
	}
	items := []item{}
	for _, i := range rows {
		role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: i.ID, Person: who.ID})
		if err != nil {
			return err
		}
		items = append(items, item{i, role == "edit" || role == "own", role})
	}
	type group struct {
		ID     int64  `json:"id"`
		Name   string `json:"name"`
		Editor bool   `json:"editor"`
	}
	groups := []group{}
	if edits(who) {
		all, err := a.q.Groups(ctx)
		if err != nil {
			return err
		}
		for _, g := range all {
			groups = append(groups, group{g.ID, g.Name, true})
		}
	} else {
		own, err := a.q.UserGroups(ctx, who.ID)
		if err != nil {
			return err
		}
		for _, g := range own {
			groups = append(groups, group{g.ID, g.Name, g.Editor})
		}
	}
	all, err := a.q.Proposals(ctx)
	if err != nil {
		return err
	}
	type proposal struct {
		db.ProposalsRow
		CanPublish bool `json:"canPublish"`
	}
	proposals := []proposal{}
	for _, p := range all {
		can, err := a.mayEdit(ctx, who, p.ItemID)
		if err != nil {
			return err
		}
		if can && p.State == "proposed" || p.AuthorID == who.ID {
			proposals = append(proposals, proposal{p, can})
		}
	}
	return reply(w, map[string]any{"items": items, "proposals": proposals, "groups": groups})
}

func (a *App) propose(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	var in struct {
		GroupID                              *int64
		Kind, Slug, Title, Description, Body string
		Files                                map[string]string
		Needs                                []string
		Schedule, Settings                   json.RawMessage
		Everyone                             bool
		Publish                              bool
		Private                              bool // only for whoever writes it, until they share it
	}
	if err := read(r, &in); err != nil {
		return err
	}
	in.Title, in.Description = strings.Join(strings.Fields(in.Title), " "), strings.Join(strings.Fields(in.Description), " ")
	in.Body = strings.TrimSpace(in.Body)
	if in.Kind == "context" {
		in.Slug, in.Title, in.Description, in.Files, in.Needs, in.Everyone = "context", "", "", nil, nil, true
	}
	if in.Private && (in.Kind == "skill" || in.Kind == "bot") {
		// The end says nothing, so a name already in use does not reveal someone else's.
		in.GroupID, in.Everyone, in.Slug = nil, false, strings.TrimSuffix(in.Slug[:min(len(in.Slug), 50)], "-")+"-"+strings.ToLower(rand.Text()[:6])
	} else {
		in.Private = false
	}
	if in.Kind != "routine" {
		in.Schedule = nil
	}
	size := len(in.Body)
	for name, content := range in.Files {
		if !fs.ValidPath(name) || name == "." || strings.EqualFold(name, "SKILL.md") || strings.ContainsAny(name, "\\\x00\n\r") || strings.ContainsRune(content, 0) {
			return problem{http.StatusBadRequest, "A file name is not valid."}
		}
		size += len(content)
	}
	switch {
	case !slices.Contains([]string{"context", "skill", "routine", "bot"}, in.Kind), in.Kind != "skill" && in.Kind != "bot" && len(in.Files) > 0, in.Kind == "skill" && len(in.Needs) > 0:
		return problem{http.StatusBadRequest, "The request is not valid."}
	case !slugFormat.MatchString(in.Slug) || len(in.Slug) > 60 || in.Kind == "skill" && (strings.HasPrefix(in.Slug, botPrefix) || strings.HasPrefix(in.Slug, toolPrefix)):
		return problem{http.StatusBadRequest, "Use lowercase letters, numbers and hyphens in the name."}
	case in.Kind != "context" && (in.Description == "" || in.Body == ""), len(in.Title) > 100, len(in.Description) > 1024,
		size > 1<<20, len(in.Files) > 200, len(in.Needs) > 20, len(in.Schedule) > 2000, len(in.Settings) > 60_000, !iconOK(in.Settings), len(in.Settings) > 0 && in.Settings[0] != '{':
		return problem{http.StatusBadRequest, "Something is missing or too long."}
	case in.Kind == "routine" && (len(in.Schedule) == 0 || in.Schedule[0] != '{'):
		return problem{http.StatusBadRequest, "The routine needs a schedule."}
	}
	if err := a.checkNeeds(ctx, in.Needs, in.GroupID); err != nil {
		return err
	}
	if see, err := a.canSee(ctx, user, in.GroupID); err != nil || !see {
		return orForbidden(err)
	}
	can, err := a.canPublish(ctx, user, in.GroupID)
	if err != nil {
		return err
	}
	can = can || in.Private
	publish := in.Publish && can
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		var group int64
		if in.GroupID != nil {
			group = *in.GroupID
		}
		item, err := q.ItemByPlace(ctx, db.ItemByPlaceParams{Kind: in.Kind, Slug: in.Slug, GroupID: group})
		if err == pgx.ErrNoRows {
			item, err = q.CreateItem(ctx, db.CreateItemParams{GroupID: in.GroupID, Kind: in.Kind, Slug: in.Slug, Everyone: in.Everyone && can, Private: in.Private})
			if err == nil && in.Private {
				if err = q.AddItemPerson(ctx, db.AddItemPersonParams{ItemID: item.ID, UserID: &user.ID, Role: "own"}); err == nil {
					err = q.Install(ctx, db.InstallParams{UserID: user.ID, ItemID: item.ID})
				}
			}
		} else if err == nil {
			var role string
			role, err = q.ItemRole(ctx, db.ItemRoleParams{Item: item.ID, Person: user.ID})
			if err == nil && (role == "" || in.Private || item.Private && role == "use") {
				return problem{http.StatusConflict, "That name is already in use."}
			}
			publish = in.Publish && (role == "edit" || role == "own")
			in.Everyone = in.Everyone && !item.Private
		}
		if err != nil {
			return err
		}
		if (item.GroupID == nil) != (in.GroupID == nil) || item.GroupID != nil && *item.GroupID != *in.GroupID {
			return problem{http.StatusConflict, "That name is already in use."}
		}
		revision, err := q.Propose(ctx, db.ProposeParams{ItemID: item.ID, Title: in.Title, Description: in.Description, Body: in.Body,
			Files: encode(orEmpty(in.Files)), Needs: append([]string{}, in.Needs...), Schedule: orNull(in.Schedule), AuthorID: user.ID, Settings: []byte(cmp.Or(string(in.Settings), "{}"))})
		if err != nil {
			return err
		}
		if publish {
			if err := q.SetEveryone(ctx, db.SetEveryoneParams{ID: item.ID, Everyone: in.Everyone}); err != nil {
				return err
			}
			return setCurrent(ctx, q, user, item, revision.ID)
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "propose", Target: item.Slug})
	})
	if err != nil {
		return err
	}
	return a.published(w, ctx, publish)
}

// checkNeeds: whoever gets the item must also be able to get every skill it needs.
func (a *App) checkNeeds(ctx context.Context, needs []string, group *int64) error {
	for _, slug := range needs {
		skill, err := a.q.PublishedSkill(ctx, slug)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if err != nil || skill.GroupID != nil && (group == nil || *group != *skill.GroupID) {
			return problem{http.StatusConflict, "The skill " + slug + " is not available to everyone who would get this."}
		}
	}
	return nil
}

func orEmpty(m map[string]string) map[string]string {
	if m == nil {
		return map[string]string{}
	}
	return m
}

func orNull(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage("null")
	}
	return raw
}

func setCurrent(ctx context.Context, q *db.Queries, user db.User, item db.CatalogItem, revision int64) error {
	if err := q.SetRevisionState(ctx, db.SetRevisionStateParams{ID: revision, State: "published"}); err != nil {
		return err
	}
	if err := q.SetCurrent(ctx, db.SetCurrentParams{ID: item.ID, CurrentRevision: &revision}); err != nil {
		return err
	}
	return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "publish", Target: item.Slug + " " + strconv.FormatInt(revision, 10)})
}

func (a *App) published(w http.ResponseWriter, ctx context.Context, changed bool) error {
	if changed {
		if err := a.spread(ctx); err != nil {
			log.Println("catalog:", err)
			return problem{http.StatusInternalServerError, "Published, but some environments will only see it when they restart."}
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func orForbidden(err error) error {
	if err != nil {
		return err
	}
	return problem{http.StatusForbidden, "Not allowed."}
}

// decide publishes a revision, which is also how to go back to an older one, or rejects it.
func (a *App) decide(publish bool) handler {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		ctx := r.Context()
		revision, err := a.q.Revision(ctx, pathID(r))
		if err != nil {
			return err
		}
		item, err := a.q.Item(ctx, revision.ItemID)
		if err != nil {
			return err
		}
		if can, err := a.mayEdit(ctx, user, item.ID); err != nil || !can {
			return orForbidden(err)
		}
		if !publish && revision.State != "proposed" {
			return problem{http.StatusConflict, "It was already decided."}
		}
		if publish {
			if err := a.checkNeeds(ctx, revision.Needs, item.GroupID); err != nil {
				return err
			}
		}
		var in struct{ Note string } // what to change
		if !publish {
			if err := read(r, &in); err != nil {
				return err
			}
			if in.Note = strings.TrimSpace(in.Note); len(in.Note) > 2000 {
				return problem{http.StatusBadRequest, "That is too long."}
			}
		}
		err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			q := a.q.WithTx(tx)
			if publish {
				return setCurrent(ctx, q, user, item, revision.ID)
			}
			if err := q.SetRevisionState(ctx, db.SetRevisionStateParams{ID: revision.ID, State: "rejected", Note: in.Note}); err != nil {
				return err
			}
			return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "reject", Target: item.Slug})
		})
		if err != nil {
			return err
		}
		return a.published(w, ctx, publish)
	}
}

func (a *App) withdraw(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	item, err := a.q.Item(ctx, pathID(r))
	if err != nil {
		return err
	}
	if can, err := a.mayEdit(ctx, user, item.ID); err != nil || !can {
		return orForbidden(err)
	}
	if item.Kind == "skill" {
		if users, err := a.q.NeededBy(ctx, item.Slug); err != nil {
			return err
		} else if len(users) > 0 {
			return problem{http.StatusConflict, "Still needed by " + strings.Join(users, ", ") + "."}
		}
	}
	if item.Private {
		if _, err := a.ownItem(r, user); err != nil {
			return err
		}
		err = a.q.DeleteItem(ctx, item.ID)
	} else {
		err = a.q.SetCurrent(ctx, db.SetCurrentParams{ID: item.ID})
	}
	if err != nil {
		return err
	}
	if err := a.q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "withdraw", Target: item.Slug}); err != nil {
		return err
	}
	return a.published(w, ctx, true)
}

func (a *App) history(w http.ResponseWriter, r *http.Request, user db.User) error {
	item, err := a.q.Item(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	if can, err := a.mayEdit(r.Context(), user, item.ID); err != nil || !can {
		return orForbidden(err)
	}
	list, err := a.q.Revisions(r.Context(), item.ID)
	if err != nil {
		return err
	}
	return reply(w, list)
}

func pathID(r *http.Request) int64 { id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64); return id }

// choose adds a published item to what the person uses, or takes it away.
func (a *App) choose(add bool) handler {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		ctx := r.Context()
		item, err := a.q.Item(ctx, pathID(r))
		if err != nil {
			return err
		}
		if role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: item.ID, Person: user.ID}); err != nil || role == "" {
			return orForbidden(err)
		}
		if add {
			if item.CurrentRevision == nil || item.Kind == "context" {
				return pgx.ErrNoRows
			}
			err = a.q.Install(ctx, db.InstallParams{UserID: user.ID, ItemID: item.ID})
		} else {
			err = a.q.Uninstall(ctx, db.UninstallParams{UserID: user.ID, ItemID: item.ID})
		}
		if err != nil {
			return err
		}
		if err := a.envs.WriteCatalog(ctx, user.ID); err != nil {
			return err
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
}

// Someone signed in with their own ChatGPT account must not publish the company's data through that account's apps.
// The other line keeps the pass for the commands of the agent, which publish pages with it.
const codexRules = `
[features]
apps = false

[shell_environment_policy]
ignore_default_excludes = true

`

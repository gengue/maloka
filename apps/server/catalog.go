package main

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

const botPrefix = "bot-"

// ---- What the web asks for ----

var slugFormat = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

// A bot has a face: one of ours, or a small picture. The rest has a logo, a drawing, or a small picture.
var (
	faceFormat = regexp.MustCompile(`^(face:[a-z]+:[a-z]+:[a-z]+|data:image/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+)?$`)
	iconFormat = regexp.MustCompile(`^(logo:[a-z0-9]{1,60}|glyph:[a-z0-9-]{1,40}|data:image/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+)?$`)
)

func iconOf(settings json.RawMessage) string {
	var is struct{ Icon string }
	json.Unmarshal(settings, &is)
	return is.Icon
}

func iconOK(kind string, settings json.RawMessage) bool {
	if len(settings) > 0 && json.Unmarshal(settings, &struct{ Icon string }{}) != nil {
		return false
	}
	if kind == "bot" {
		return faceFormat.MatchString(iconOf(settings))
	}
	return iconFormat.MatchString(iconOf(settings))
}

// lookOf is what the web shows of anything but a bot, which has a face: what its author chose, or a model, or what its words say.
func (c Config) lookOf(kind string, settings json.RawMessage, chosen, title, about string) string {
	if kind != "skill" && kind != "routine" {
		return ""
	}
	if icon := cmp.Or(iconOf(settings), chosen); icon != "" {
		return icon
	}
	return c.guessIcon(title, about)
}

// canPublish: administrators and content editors everywhere, whoever runs a team in it.
func (a *App) canPublish(ctx context.Context, user db.User, group *int64) (bool, error) {
	if edits(user) || group == nil {
		return edits(user), nil
	}
	groups, err := a.q.UserGroups(ctx, user.ID)
	return slices.ContainsFunc(groups, func(g db.UserGroupsRow) bool { return g.ID == *group && g.Editor }), err
}

// scheduleOK is for the kinds of schedule that T3 Code and our pages know.
func scheduleOK(raw json.RawMessage) bool {
	var s struct {
		Type      string
		RunAt     time.Time
		EveryMs   float64
		TimeOfDay string
		Weekdays  []int
		More      []string // other times of the same day
		MonthDay  *int     // once a month instead, 0 on the last day
	}
	if err := json.Unmarshal(raw, &s); err != nil {
		return false
	}
	switch s.Type {
	case "once":
		return !s.RunAt.IsZero()
	case "webhook":
		return true
	case "interval":
		return s.EveryMs > 0
	case "fixed_time":
		for _, at := range append(s.More, s.TimeOfDay) {
			if _, err := time.Parse("15:04", at); err != nil {
				return false
			}
		}
		if bytes.Contains(raw, []byte("null")) { // the page would not expect it
			return false
		}
		if s.MonthDay != nil && (*s.MonthDay < 0 || *s.MonthDay > 28 || len(s.Weekdays) > 0) {
			return false
		}
		return len(s.More) < 8 && !slices.ContainsFunc(s.Weekdays, func(day int) bool { return day < 0 || day > 6 })
	}
	return false
}

const openMarket = "open-market" // the setting: people publish for everyone without a review

// marketOpen tells whether they do, and keeps it so until the transaction ends. It comes before
// lockItem everywhere, or two of them could wait for each other.
func marketOpen(ctx context.Context, q *db.Queries) (bool, error) {
	if err := q.HoldMarket(ctx); err != nil {
		return false, err
	}
	return setting[bool](ctx, q, openMarket)
}

// publishes says whether a role is enough to change what others already use. For the whole company, while things are reviewed,
// it is not for something that nobody has verified: its author got that role when no review was needed.
func publishes(user db.User, role string, item db.CatalogItem, open bool) bool {
	if role != "own" && role != "edit" {
		return false
	}
	return edits(user) || open || item.Private || item.GroupID != nil || item.Verified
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
	proposals, err := a.q.ProposalsWaiting(ctx, db.ProposalsWaitingParams{Everything: edits(user), Person: user.ID})
	if err != nil || !administers(user) {
		return int(proposals), err
	}
	feedback, err := a.q.FeedbackWaiting(ctx)
	return int(proposals + feedback), err
}

// listCatalog: what is installed depends on the space the page is in, and what may be decided on the person.
// Bots and skills come without their texts and files, which catalogItem has: with many, they are megabytes.
// With "brief", only the items, without texts, files and roles: each chat asks for the names and faces.
func (a *App) listCatalog(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, who := r.Context(), person(r, user)
	brief := r.URL.Query().Has("brief")
	rows, err := a.q.CatalogFor(ctx, db.CatalogForParams{UserID: user.ID, Person: who.ID, Everything: edits(who), Brief: brief, Light: true}) // also what belongs to groups they are not in
	if err != nil {
		return err
	}
	if brief {
		items := []shownItem{}
		for _, i := range rows {
			can := false // only counts for the private bots they have: the menu of a chat asks no more
			if i.Kind == "bot" && i.Private && i.Mine {
				role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: i.ID, Person: who.ID})
				if err != nil {
					return err
				}
				can = publishes(who, role, db.CatalogItem{Private: true}, false)
			}
			items = append(items, shownItem{CatalogForRow: i, CanPublish: can})
		}
		return reply(w, map[string]any{"items": items})
	}
	open, err := setting[bool](ctx, a.q, openMarket)
	if err != nil {
		return err
	}
	items, now := []shownItem{}, map[int64]int64{}
	for _, i := range rows {
		one, err := a.shown(ctx, i, who, open)
		if err != nil {
			return err
		}
		items = append(items, one)
		now[i.ID] = i.Revision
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
		CanPublish bool  `json:"canPublish"`
		Now        int64 `json:"now"` // of the item in the same answer, which is what they compare it with
	}
	proposals := []proposal{}
	for _, p := range all {
		can := edits(who) // on a private item, that is giving it to the whole company
		if !p.Opens {
			role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: p.ItemID, Person: who.ID})
			if err != nil {
				return err
			}
			can = publishes(who, role, db.CatalogItem{GroupID: p.GroupID, Verified: p.Verified}, open)
		}
		p.Icon = a.lookOf(p.Kind, p.Settings, p.Icon, p.Title, p.Description)
		if can && p.State == "proposed" || p.AuthorID == who.ID {
			proposals = append(proposals, proposal{p, can, now[p.ItemID]})
		}
	}
	return reply(w, map[string]any{"items": items, "proposals": proposals, "groups": groups, "open": open})
}

type shownItem struct {
	db.CatalogForRow
	CanPublish bool   `json:"canPublish"`
	Role       string `json:"role"`
}

// shown adds what this person may do with it.
func (a *App) shown(ctx context.Context, i db.CatalogForRow, who db.User, open bool) (shownItem, error) {
	role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: i.ID, Person: who.ID})
	i.Icon = a.lookOf(i.Kind, i.Settings, i.Icon, i.Title, i.Description)
	return shownItem{i, publishes(who, role, db.CatalogItem{Private: i.Private, GroupID: i.GroupID, Verified: i.Verified}, open), role}, err
}

// catalogItem is one of those in the list, with its texts and files.
func (a *App) catalogItem(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, who, id := r.Context(), person(r, user), pathID(r)
	rows, err := a.q.CatalogFor(ctx, db.CatalogForParams{UserID: user.ID, Person: who.ID, Everything: edits(who), Just: cmp.Or(id, -1)}) // 0 is all of them
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return problem{http.StatusNotFound, "This is not there anymore."}
	}
	open, err := setting[bool](ctx, a.q, openMarket)
	if err != nil {
		return err
	}
	one, err := a.shown(ctx, rows[0], who, open)
	if err != nil {
		return err
	}
	return reply(w, one)
}

func (a *App) propose(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	var in struct {
		GroupID                              *int64
		Kind, Slug, Title, Description, Body string
		Files                                map[string]string
		Attached                             map[string]keptFile
		Needs                                []string
		Schedule, Settings                   json.RawMessage
		Everyone                             *bool // stays as it is without it
		Publish                              bool
		Private                              bool   // only for whoever writes it, until they share it
		Task                                 string // the automation of theirs that it is made from
		Base                                 *int64 // the version that it changes, 0 if there was none
	}
	if err := read(r, &in); err != nil {
		return err
	}
	in.Title, in.Description = strings.Join(strings.Fields(in.Title), " "), strings.Join(strings.Fields(in.Description), " ")
	in.Body = strings.TrimSpace(in.Body)
	if in.Kind == "context" {
		in.Slug, in.Title, in.Description, in.Files, in.Attached, in.Needs, in.Everyone = "context", "", "", nil, nil, nil, new(true)
	}
	if in.Private && in.Kind != "context" {
		in.GroupID, in.Everyone, in.Publish, in.Slug = nil, nil, true, privateSlug(in.Slug)
	} else {
		in.Private = false
	}
	if in.Kind != "routine" {
		in.Schedule = nil
	}
	if in.Attached == nil {
		in.Attached = map[string]keptFile{}
	}
	account := user
	if in.Task != "" {
		if in.Kind != "routine" || len(in.Task) > maxTask {
			return problem{http.StatusBadRequest, "The request is not valid."}
		}
		if id := spaceOf(r); id != "" {
			var err error
			if account, _, err = a.space(ctx, id, user, "editor"); err != nil {
				return err
			}
		}
	}
	size, names := len(in.Body), map[string]bool{}
	for name, content := range in.Files {
		if strings.ContainsRune(content, 0) {
			return problem{http.StatusBadRequest, "A file name is not valid."}
		}
		names[name] = true
		size += len(content)
	}
	for name := range in.Attached {
		if names[name] {
			return problem{http.StatusBadRequest, "A file name is not valid."}
		}
		names[name] = true
	}
	for name := range names {
		if !fs.ValidPath(name) || name == "." || strings.EqualFold(name, "SKILL.md") || strings.ContainsAny(name, "\\\x00\n\r") {
			return problem{http.StatusBadRequest, "A file name is not valid."}
		}
		// They are written together: none can be a folder of another, and a disk takes only so long a name.
		wrong := len(name) > 1000 || slices.ContainsFunc(strings.Split(name, "/"), func(part string) bool { return len(part) > 255 })
		for folder := path.Dir(name); folder != "." && !wrong; folder = path.Dir(folder) {
			wrong = names[folder] || strings.EqualFold(folder, "SKILL.md")
		}
		if wrong {
			return problem{http.StatusBadRequest, "A file name is not valid."}
		}
	}
	switch {
	case !slices.Contains([]string{"context", "skill", "routine", "bot"}, in.Kind), in.Kind != "skill" && in.Kind != "bot" && len(names) > 0, in.Kind == "skill" && len(in.Needs) > 0:
		return problem{http.StatusBadRequest, "The request is not valid."}
	case !slugFormat.MatchString(in.Slug) || len(in.Slug) > 60 || in.Kind == "skill" && (strings.HasPrefix(in.Slug, botPrefix) || strings.HasPrefix(in.Slug, toolPrefix)):
		return problem{http.StatusBadRequest, "Use lowercase letters, numbers and hyphens in the name."}
	case in.Kind != "context" && (in.Description == "" || in.Body == ""), utf8.RuneCountInString(in.Title) > 100, utf8.RuneCountInString(in.Description) > 1024,
		size > 1<<20, len(names) > 200, len(in.Needs) > 20, len(in.Schedule) > 2000, len(in.Settings) > 60_000, !iconOK(in.Kind, in.Settings), len(in.Settings) > 0 && in.Settings[0] != '{':
		return problem{http.StatusBadRequest, "Something is missing or too long."}
	case in.Kind == "routine" && !scheduleOK(in.Schedule):
		return problem{http.StatusBadRequest, "The routine needs a schedule."}
	}
	var had []string
	if in.Publish {
		var err error
		if had, err = a.q.PrivateNeeds(ctx, db.PrivateNeedsParams{Kind: in.Kind, Slug: in.Slug}); err != nil {
			return err
		}
	}
	if err := a.checkNeeds(ctx, in.Needs, in.GroupID, had); err != nil {
		return err
	}
	if see, err := a.canSee(ctx, user, in.GroupID); err != nil || !see {
		return orForbidden(err)
	}
	can, err := a.canPublish(ctx, user, in.GroupID)
	if err != nil {
		return err
	}
	leads := can // decides who gets it without adding it
	can = can || in.Private
	publish := in.Publish && can
	asks := false // for something private to be the company's
	var saved db.CatalogItem
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		var group int64
		if in.GroupID != nil {
			group = *in.GroupID
		}
		open, err := marketOpen(ctx, q)
		if err != nil {
			return err
		}
		// Without a review, whoever writes something new for the whole company publishes it and looks after it.
		openly := open && in.Publish && !can && in.GroupID == nil && in.Kind != "context"
		item, err := q.ItemByPlace(ctx, db.ItemByPlaceParams{Kind: in.Kind, Slug: in.Slug, GroupID: group})
		isNew := err == pgx.ErrNoRows
		if isNew {
			item, err = q.CreateItem(ctx, db.CreateItemParams{GroupID: in.GroupID, Kind: in.Kind, Slug: in.Slug, Everyone: leads && in.Everyone != nil && *in.Everyone, Private: in.Private})
			if err == nil && in.Private {
				err = theirs(ctx, q, user, item, "own")
			}
		} else if err == nil && openly && !item.Private && item.GroupID == nil {
			// What waited for a review before they were off is still only theirs.
			isNew, err = q.OnlyTheirs(ctx, db.OnlyTheirsParams{ItemID: item.ID, AuthorID: user.ID})
		}
		if err == nil && isNew && openly {
			publish, err = true, theirs(ctx, q, user, item, "edit")
		} else if err == nil && !isNew {
			var role string
			role, err = q.ItemRole(ctx, db.ItemRoleParams{Item: item.ID, Person: user.ID})
			if err == nil && (role == "" || in.Private || item.Private && role == "use") {
				return problem{http.StatusConflict, "That name is already in use."}
			}
			publish = (in.Publish || item.Private) && publishes(user, role, item, open)
			if item.Private {
				in.Everyone = nil
			}
			asks = item.Private && role == "own" && !in.Publish
		}
		if err != nil {
			return err
		}
		if (item.GroupID == nil) != (in.GroupID == nil) || item.GroupID != nil && *item.GroupID != *in.GroupID {
			return problem{http.StatusConflict, "That name is already in use."}
		}
		// Whoever decides on suggested instructions sees that they are of an older text.
		suggests := in.Kind == "context" && !in.Publish
		if in.Base != nil && revisionOf(item) != *in.Base && !suggests {
			return problem{http.StatusConflict, "Someone changed it meanwhile. Close it and open it again."}
		}
		if in.Kind == "context" && in.Base != nil && in.Publish && !publish {
			return problem{http.StatusForbidden, "You no longer change these instructions."} // instead of a proposal that looks saved
		}
		if err := useAttached(ctx, q, in.Attached); err != nil {
			return err
		}
		revision, err := q.Propose(ctx, db.ProposeParams{ItemID: item.ID, Title: in.Title, Description: in.Description, Body: in.Body,
			Files: encode(orEmpty(in.Files)), Needs: append([]string{}, in.Needs...), Schedule: orNull(in.Schedule), AuthorID: user.ID, Settings: []byte(cmp.Or(string(in.Settings), "{}")),
			Attached: encode(in.Attached), Base: in.Base})
		if err != nil {
			return err
		}
		saved = item
		if in.Task != "" {
			if _, err := q.CopyAutomation(ctx, db.CopyAutomationParams{Account: account.ID, Task: in.Task, Item: item.ID, Revision: revision.ID, Shared: true}); err != nil {
				return err
			}
		}
		if publish {
			if leads && in.Everyone != nil {
				if err := q.SetEveryone(ctx, db.SetEveryoneParams{ID: item.ID, Everyone: *in.Everyone}); err != nil {
					return err
				}
			}
			if err := setCurrent(ctx, q, user, item, revision.ID); err != nil || !asks {
				return err
			}
			if err := q.ProposeCurrent(ctx, db.ProposeCurrentParams{Item: item.ID, Author: &user.ID}); err != nil {
				return err
			}
		}
		return q.AddItemAudit(ctx, db.AddItemAuditParams{ActorID: user.ID, Action: "propose", ItemID: item.ID, Revision: &revision.ID})
	})
	if err != nil {
		return err
	}
	if in.Kind != "bot" && in.Kind != "context" && (saved.Topic == "" || iconOf(in.Settings) == "" && saved.Icon == "") {
		go func() {
			if err := a.pickIcon(context.WithoutCancel(ctx), user, saved.ID, in.Title, in.Description); err != nil {
				log.Println("icon:", err)
			}
		}()
	}
	return a.published(w, ctx, publish)
}

// revisionOf is the version that people have, or 0.
func revisionOf(item db.CatalogItem) int64 {
	if item.CurrentRevision == nil {
		return 0
	}
	return *item.CurrentRevision
}

// theirs gives something new to whoever wrote it.
func theirs(ctx context.Context, q *db.Queries, user db.User, item db.CatalogItem, role string) error {
	if err := q.AddItemPerson(ctx, db.AddItemPersonParams{ItemID: item.ID, UserID: &user.ID, Role: role}); err != nil || item.Kind == "routine" { // whoever runs a copy has it
		return err
	}
	return q.Install(ctx, db.InstallParams{UserID: user.ID, ItemID: item.ID})
}

// privateSlug: the end says nothing, so a name already in use does not reveal someone else's.
func privateSlug(slug string) string {
	return strings.TrimSuffix(slug[:min(len(slug), 50)], "-") + "-" + strings.ToLower(rand.Text()[:6])
}

// checkNeeds: whoever gets the item must also be able to get every skill it needs, but for those it had.
func (a *App) checkNeeds(ctx context.Context, needs []string, group *int64, had []string) error {
	for _, slug := range needs {
		if slices.Contains(had, slug) {
			continue
		}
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
	if item.Private {
		if err := q.ProposeCurrent(ctx, db.ProposeCurrentParams{Item: item.ID}); err != nil {
			return err
		}
	} else if item.GroupID == nil && item.Kind != "context" && (item.Verified || edits(user)) {
		if err := verify(ctx, q, item, revision); err != nil {
			return err
		}
	}
	return q.AddItemAudit(ctx, db.AddItemAuditParams{ActorID: user.ID, Action: "publish", ItemID: item.ID})
}

// verify is for a version that someone who looks after the company's items has seen. From then on it changes through reviews, or
// its author could change what is under the badge. What it needs has to be verified too, for the same reason.
func verify(ctx context.Context, q *db.Queries, item db.CatalogItem, revision int64) error {
	now, err := q.Revision(ctx, revision)
	if err != nil {
		return err
	}
	there, err := q.NeedsVerified(ctx, now.Needs)
	if err != nil {
		return err
	}
	verified := map[string]bool{}
	for _, skill := range there {
		verified[skill.Slug] = skill.Verified
	}
	for _, slug := range now.Needs {
		if ok, found := verified[slug]; !found {
			return problem{http.StatusConflict, "The skill " + slug + " is not available to everyone."}
		} else if !ok {
			return problem{http.StatusConflict, "Verify the skill " + slug + " first."}
		}
	}
	if item.Verified { // whoever has a role in it got it from someone who may verify
		return nil
	}
	if err := q.OnlyUse(ctx, item.ID); err != nil {
		return err
	}
	return q.SetVerified(ctx, db.SetVerifiedParams{ID: item.ID, Verified: true})
}

// markItem says that a published item is verified, or that everyone has it from now on, without a new version of it.
func (a *App) markItem(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	var in struct {
		Verified, Everyone *bool
		Revision           int64 // the one they looked at
	}
	if err := read(r, &in); err != nil {
		return err
	}
	item, err := a.q.Item(ctx, pathID(r))
	if err != nil {
		return err
	}
	can, err := a.canPublish(ctx, user, item.GroupID)
	if err != nil || !can {
		return orForbidden(err)
	}
	if item.Kind == "context" || item.Private || in.Verified != nil && item.GroupID != nil || in.Everyone != nil && item.Kind == "routine" {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		item, err := q.LockItem(ctx, item.ID)
		if err != nil {
			return err
		}
		if item.Private || item.CurrentRevision == nil || *item.CurrentRevision != in.Revision {
			return errChanged
		}
		note := func(action string) error {
			return q.AddItemAudit(ctx, db.AddItemAuditParams{ActorID: user.ID, Action: action, ItemID: item.ID})
		}
		if in.Everyone != nil {
			item.Everyone = *in.Everyone
			if item.Everyone && item.GroupID == nil {
				if err := verify(ctx, q, item, in.Revision); err != nil {
					return err
				}
			}
			if err := q.SetEveryone(ctx, db.SetEveryoneParams{ID: item.ID, Everyone: *in.Everyone}); err != nil {
				return err
			}
			if err := note(map[bool]string{true: "add for everyone", false: "stop adding for everyone"}[*in.Everyone]); err != nil {
				return err
			}
		}
		switch {
		case in.Verified == nil:
			return nil
		case *in.Verified:
			if err := verify(ctx, q, item, in.Revision); err != nil {
				return err
			}
			return note("verify")
		case item.Everyone:
			return problem{http.StatusConflict, "Everyone has it. Turn that off first."}
		}
		if item.Kind == "skill" {
			if users, err := q.VerifiedWith(ctx, item.Slug); err != nil {
				return err
			} else if len(users) > 0 {
				return problem{http.StatusConflict, "Still needed by " + strings.Join(users, ", ") + "."}
			}
		}
		if err := q.SetVerified(ctx, db.SetVerifiedParams{ID: item.ID}); err != nil {
			return err
		}
		if err := q.LetAuthorEdit(ctx, item.ID); err != nil {
			return err
		}
		return note("unverify")
	})
	if err != nil {
		return err
	}
	return a.published(w, ctx, in.Everyone != nil)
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
		// Proposed, a private item is to become the company's. Its other revisions are only its own history.
		opens := item.Private && revision.State == "proposed"
		can := edits(user)
		if !opens {
			can, err = a.mayEdit(ctx, user, item.ID)
		}
		if err != nil || !can {
			return orForbidden(err)
		}
		if !publish && revision.State != "proposed" {
			return problem{http.StatusConflict, "It was already decided."}
		}
		if publish {
			var had []string
			group := item.GroupID
			if opens {
				group = nil
			} else if item.Private {
				if had, err = a.q.PrivateNeeds(ctx, db.PrivateNeedsParams{Kind: item.Kind, Slug: item.Slug}); err != nil {
					return err
				}
			}
			if err := a.checkNeeds(ctx, revision.Needs, group, had); err != nil {
				return err
			}
		}
		var in struct {
			Note string // what to change
			Over *int64 // the version that this one is to take the place of
		}
		if !publish || r.ContentLength > 0 {
			if err := read(r, &in); err != nil {
				return err
			}
			if in.Note = strings.TrimSpace(in.Note); utf8.RuneCountInString(in.Note) > 2000 {
				return problem{http.StatusBadRequest, "That is too long."}
			}
		}
		err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			q := a.q.WithTx(tx)
			open, err := marketOpen(ctx, q)
			if err != nil {
				return err
			}
			locked, role, err := lockItem(ctx, q, user, item.ID)
			if err != nil {
				return err
			}
			if !opens && !publishes(user, role, locked, open) {
				return orForbidden(nil)
			}
			again, err := q.Revision(ctx, revision.ID)
			if err != nil {
				return err
			}
			if locked.Private != item.Private || again.State != revision.State {
				return errChanged
			}
			// Suggested instructions are the whole text: they undo what was written since, unless whoever decides has seen it.
			if over := cmp.Or(in.Over, again.Base, new(int64)); publish && item.Kind == "context" && *over != revisionOf(locked) {
				return problem{http.StatusConflict, "The instructions changed after this was suggested. Look at them again."}
			}
			if publish && opens {
				if err := setCurrent(ctx, q, user, item, revision.ID); err != nil {
					return err
				}
				if err := q.DropOlder(ctx, db.DropOlderParams{ItemID: item.ID, ID: revision.ID}); err != nil {
					return err
				}
				if err := verify(ctx, q, item, revision.ID); err != nil {
					return err
				}
				return q.OpenToAll(ctx, item.ID)
			}
			if publish {
				return setCurrent(ctx, q, user, locked, revision.ID)
			}
			if err := q.SetRevisionState(ctx, db.SetRevisionStateParams{ID: revision.ID, State: "rejected", Note: in.Note}); err != nil {
				return err
			}
			return q.AddItemAudit(ctx, db.AddItemAuditParams{ActorID: user.ID, Action: "reject", ItemID: item.ID, Revision: &revision.ID})
		})
		if err != nil {
			return err
		}
		return a.published(w, ctx, publish)
	}
}

var errChanged = problem{http.StatusConflict, "It has just changed. Look at it again."}

// lockItem also says what this person may do with it now, which someone else may have changed meanwhile.
func lockItem(ctx context.Context, q *db.Queries, user db.User, id int64) (item db.CatalogItem, role string, err error) {
	if item, err = q.LockItem(ctx, id); err == nil {
		role, err = q.ItemRole(ctx, db.ItemRoleParams{Item: id, Person: user.ID})
	}
	return item, role, err
}

// proposePrivate asks for something private to be the whole company's, as it is now.
func (a *App) proposePrivate(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	item, err := a.ownItem(r, user)
	if err != nil {
		return err
	}
	if !item.Private || item.CurrentRevision == nil || item.Kind == "context" {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	now, err := a.q.Revision(ctx, *item.CurrentRevision)
	if err != nil {
		return err
	}
	if err := a.checkNeeds(ctx, now.Needs, nil, nil); err != nil {
		return err
	}
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if locked, role, err := lockItem(ctx, q, user, item.ID); err != nil {
			return err
		} else if role != "own" || !locked.Private || locked.CurrentRevision == nil || *locked.CurrentRevision != now.ID {
			return errChanged
		}
		if err := q.ProposeCurrent(ctx, db.ProposeCurrentParams{Item: item.ID, Author: &user.ID}); err != nil {
			return err
		}
		return q.AddItemAudit(ctx, db.AddItemAuditParams{ActorID: person(r, user).ID, Action: "propose", ItemID: item.ID})
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) withdraw(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		open, err := marketOpen(ctx, q)
		if err != nil {
			return err
		}
		item, role, err := lockItem(ctx, q, user, pathID(r))
		if err != nil {
			return err
		}
		if !publishes(user, role, item, open) || item.Private && role != "own" {
			return orForbidden(nil)
		}
		if item.Kind == "skill" {
			if users, err := q.NeededBy(ctx, item.Slug); err != nil {
				return err
			} else if len(users) > 0 {
				return problem{http.StatusConflict, "Still needed by " + strings.Join(users, ", ") + "."}
			}
		}
		if err := q.AddItemAudit(ctx, db.AddItemAuditParams{ActorID: user.ID, Action: "withdraw", ItemID: item.ID}); err != nil {
			return err
		}
		if item.Private {
			err = q.DeleteItem(ctx, item.ID)
		} else if err = q.SetCurrent(ctx, db.SetCurrentParams{ID: item.ID}); err == nil && !item.Verified && item.GroupID == nil && edits(user) {
			err = q.OnlyUse(ctx, item.ID) // or its author would put it back
		}
		return err
	})
	if err != nil {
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
			if item.CurrentRevision == nil || item.Kind == "context" || item.Kind == "routine" {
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

// pin keeps a bot at the top of the person's list, or no longer. In a team's space each member has their own.
func (a *App) pin(on bool) handler {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		ctx, who := r.Context(), person(r, user)
		if !on {
			if err := a.q.Unpin(ctx, db.UnpinParams{UserID: who.ID, ItemID: pathID(r)}); err != nil {
				return err
			}
			w.WriteHeader(http.StatusNoContent)
			return nil
		}
		item, err := a.q.Item(ctx, pathID(r))
		if err != nil {
			return err
		}
		if role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: item.ID, Person: user.ID}); err != nil || role == "" {
			return orForbidden(err)
		}
		if item.Kind != "bot" {
			return pgx.ErrNoRows
		}
		if err := a.q.Pin(ctx, db.PinParams{UserID: who.ID, ItemID: item.ID}); err != nil {
			return err
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
}

const maxTask = 200 // characters in the name that T3 Code gives an automation

// automations says which of the account's come from the catalog.
func (a *App) automations(w http.ResponseWriter, r *http.Request, user db.User) error {
	list, err := a.q.AutomationCopies(r.Context(), user.ID)
	if err != nil {
		return err
	}
	return reply(w, list)
}

// copyAutomation notes that one of the account's now says what this version of the item does.
func (a *App) copyAutomation(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, task := r.Context(), r.PathValue("task")
	var in struct{ Item, Revision int64 }
	if err := read(r, &in); err != nil {
		return err
	}
	item, err := a.q.Item(ctx, in.Item)
	if err != nil {
		return err
	}
	if role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: item.ID, Person: user.ID}); err != nil || role == "" {
		return orForbidden(err)
	}
	if item.Kind != "routine" || len(task) > maxTask {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if n, err := a.q.CopyAutomation(ctx, db.CopyAutomationParams{Account: user.ID, Task: task, Item: item.ID, Revision: in.Revision}); err != nil {
		return err
	} else if n == 0 {
		return errChanged
	}
	if err := a.envs.WriteCatalog(ctx, user.ID); err != nil { // the skills that it needs
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) forgetAutomation(w http.ResponseWriter, r *http.Request, user db.User) error {
	if err := a.q.ForgetAutomations(r.Context(), db.ForgetAutomationsParams{UserID: user.ID, Tasks: []string{r.PathValue("task")}}); err != nil {
		return err
	}
	if err := a.envs.WriteCatalog(r.Context(), user.ID); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// Someone signed in with their own ChatGPT account must not publish the company's data through that account's apps.
// The other line keeps the pass for the commands of the agent, which publish pages with it.
const codexRules = `
[features]
apps = false

[shell_environment_policy]
ignore_default_excludes = true

`

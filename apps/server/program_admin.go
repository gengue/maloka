package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"slices"
	"strings"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// ---- Publishing, for the assistant ----

func (a *App) publishProgram(w http.ResponseWriter, r *http.Request, user db.User, in db.PublishAppParams, to db.ShareProgramParams, raw []byte) error {
	ctx := r.Context()
	if a.AppsURL == "" {
		return problem{http.StatusConflict, "This server has no address for apps. An administrator has to set APPS_URL. Make a page instead."}
	}
	var text []byte
	err := eachFile(raw, func(name string, _ fs.FileMode, content io.Reader) (err error) {
		if name == "app.json" {
			text, err = io.ReadAll(io.LimitReader(content, 64<<10))
		}
		return err
	})
	if err != nil {
		return problem{http.StatusBadRequest, err.Error()}
	}
	m, err := readManifest(text)
	if err != nil {
		return problem{http.StatusBadRequest, err.Error()}
	}
	if own, err := a.q.ProgramsOf(ctx, user.ID); err != nil {
		return err
	} else if _, err := a.q.ProgramNamed(ctx, db.ProgramNamedParams{AccountID: user.ID, Source: in.Source}); err != nil && len(own) >= programsEach {
		return problem{http.StatusConflict, "There are too many apps already. Delete one first."}
	}
	var page db.PublishAppRow
	var row db.ProgramRow
	err = inTx(ctx, a.pool, func(q *db.Queries) (err error) {
		if page, err = q.PublishApp(ctx, in); err != nil {
			return err
		}
		if err := q.LockPrograms(ctx); err != nil {
			return err
		}
		if err := q.AddProgram(ctx, db.AddProgramParams{ShareID: page.ID, Last: addressesInUse - 1}); err != nil {
			return err
		}
		if row, err = q.Program(ctx, db.ProgramParams{ShareID: &page.ID}); errors.Is(err, pgx.ErrNoRows) {
			return problem{http.StatusConflict, "This server has no room for more apps."}
		} else if err != nil {
			return err
		}
		if err := q.AddPageFile(ctx, db.AddPageFileParams{ShareID: page.ID, Version: page.Last, Path: "app.tar.gz", Content: raw}); err != nil {
			return err
		}
		return q.PrunePage(ctx, db.PrunePageParams{ID: page.ID, Keep: 10})
	})
	if err != nil {
		return err
	}
	var access string
	if err := a.programs.use(ctx, row.Program.ID, user.ID, page.Last, func(ctx context.Context, q *db.Queries) (err error) {
		to.ID = page.ID
		access, err = q.ShareProgram(ctx, to)
		return err
	}); err != nil {
		if row.Version == 0 {
			if err := a.programs.forget(ctx, row.Program.ID, user.ID, page); err != nil {
				log.Printf("app %d stays, and it never started: %v", row.Program.ID, err)
			}
		}
		return err
	}
	go a.look(user.ID, page.ID, page.Last)
	if err := a.q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "publish app", Target: to.Title + " (" + access + ")"}); err != nil {
		return err
	}
	list, err := a.q.ConnectorsFor(ctx, user.ID)
	if err != nil {
		return err
	}
	fix := []string{}
	for _, slug := range m.Integrations {
		at := slices.IndexFunc(list, func(c db.ConnectorsForRow) bool { return c.Slug == slug && c.Kind != "cli" })
		if at < 0 {
			fix = append(fix, "There is no integration called "+slug+".")
		} else if access != "private" && !forEveryone(list[at]) {
			fix = append(fix, list[at].Title+" only works while nobody else can open the app.")
		}
	}
	answer := map[string]any{"link": a.AppURL + "/shared/" + page.ID, "version": page.Last, "access": access, "fix": fix}
	if row, err = a.q.Program(ctx, db.ProgramParams{ID: &row.Program.ID}); err != nil {
		return err
	}
	if row.Program.Note != "" {
		answer["fix"] = append(fix, row.Program.Note)
	}
	if m.missing(mayHave(row.Program)) {
		answer["waiting"] = "The person has to allow what app.json asks for, on the app's card."
	}
	return reply(w, answer)
}

// aboutProgram gives an assistant the log or the files of an app of its account.
func (a *App) aboutProgram(w http.ResponseWriter, r *http.Request, user db.User, name string) error {
	id, err := a.q.ProgramNamed(r.Context(), db.ProgramNamedParams{AccountID: user.ID, Source: slug(name)})
	if errors.Is(err, pgx.ErrNoRows) {
		return problem{http.StatusNotFound, "There is no app with this name."}
	} else if err != nil {
		return err
	}
	row, err := a.q.Program(r.Context(), db.ProgramParams{ID: &id})
	if err != nil {
		return err
	}
	if r.URL.Query().Has("code") {
		file, err := a.q.PageFile(r.Context(), db.PageFileParams{ShareID: row.Program.ShareID, Version: row.Version, Path: "app.tar.gz"})
		if err != nil {
			return err
		}
		w.Header().Set("Content-Type", "application/gzip")
		_, err = w.Write(file.Content)
		return err
	}
	said, err := a.programs.logs(r.Context(), row)
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, err = w.Write([]byte(said))
	return err
}

// ---- What the web asks for ----

type programAsk struct {
	Name    string `json:"name"` // the host or the integration's short name
	Title   string `json:"title"`
	Allowed bool   `json:"allowed"`
	Private bool   `json:"private"` // only works while nobody else can open the app
}

func (a *App) ownProgram(r *http.Request, user db.User) (db.ProgramRow, error) {
	share := r.PathValue("id")
	row, err := a.q.Program(r.Context(), db.ProgramParams{ShareID: &share})
	if err == nil && row.AccountID != user.ID {
		err = pgx.ErrNoRows
	}
	return row, err
}

func (a *App) showProgram(w http.ResponseWriter, r *http.Request, user db.User, row db.ProgramRow) error {
	asks, has := manifestOf(row.Program.Manifest), mayHave(row.Program)
	list, err := a.q.ConnectorsFor(r.Context(), user.ID)
	if err != nil {
		return err
	}
	hosts, integrations := []programAsk{}, []programAsk{}
	for _, host := range asks.Hosts {
		hosts = append(hosts, programAsk{host, host, slices.Contains(has.Hosts, host), false})
	}
	for _, c := range list {
		if slices.Contains(asks.Integrations, c.Slug) && c.Kind != "cli" {
			integrations = append(integrations, programAsk{c.Slug, c.Title, slices.Contains(has.Integrations, c.Slug), !forEveryone(c)})
		}
	}
	versions, err := a.q.PageVersions(r.Context(), row.Program.ShareID)
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"hosts": hosts, "integrations": integrations, "ai": asks.AI, "aiAllowed": has.AI, "alwaysOn": asks.AlwaysOn, "alwaysOnAllowed": has.AlwaysOn,
		"off": row.Program.Off, "note": row.Program.Note, "version": row.Version, "versions": versions, "copies": a.programs.copies(row.Program.ID)})
}

// changeProgram takes what the person decides: what the app may reach, whether it is on, its version or a copy of its data.
func (a *App) changeProgram(w http.ResponseWriter, r *http.Request, user db.User, row db.ProgramRow) error {
	var in struct {
		Allowed *manifest
		Off     *bool
		Version *int32
		Copy    *string
	}
	if err := read(r, &in); err != nil {
		return err
	}
	id := row.Program.ID
	switch {
	case in.Allowed != nil:
		return a.allowProgram(w, r, user, row, *in.Allowed)
	case in.Off != nil:
		return a.turnProgram(w, r, user, row, *in.Off)
	case in.Version != nil:
		if err := a.programs.use(r.Context(), id, user.ID, *in.Version, nil); err != nil {
			return err
		}
		return a.noted(w, r, user, "change app version", fmt.Sprintf("%s (%d)", row.Title, *in.Version))
	case in.Copy != nil:
		if err := a.programs.restore(r.Context(), id, user.ID, *in.Copy); err != nil {
			return err
		}
		return a.noted(w, r, user, "restore app data", row.Title+" ("+*in.Copy+")")
	}
	return problem{http.StatusBadRequest, "Nothing to change."}
}

func (a *App) allowProgram(w http.ResponseWriter, r *http.Request, user db.User, row db.ProgramRow, wanted manifest) error {
	id := row.Program.ID
	var allowed manifest
	if err := a.programs.hold(r.Context(), id, user.ID, func(ctx context.Context, row db.ProgramRow) error {
		allowed = manifestOf(row.Program.Manifest).both(wanted)
		return a.programs.oneByOne(ctx, func(q *db.Queries) error {
			if allowed.AlwaysOn && !row.Program.Off { // or it is asked when it is turned on
				if err := a.programs.mayStayOn(ctx, q, id); err != nil {
					return err
				}
			}
			return q.AllowProgram(ctx, db.AllowProgramParams{ID: id, Allowed: encode(allowed)})
		})
	}); err != nil {
		return err
	}
	return a.noted(w, r, user, "allow app", row.Title+": "+allowed.words())
}

// oneByOne changes which apps are always on.
func (p *Programs) oneByOne(ctx context.Context, change func(q *db.Queries) error) error {
	return inTx(ctx, p.pool, func(q *db.Queries) error {
		if err := q.LockAlwaysOn(ctx); err != nil {
			return err
		}
		return change(q)
	})
}

// mayStayOn leaves at least half of the places for apps that people open. One that is always on already has its place.
func (p *Programs) mayStayOn(ctx context.Context, q *db.Queries, id int64) error {
	rows, err := q.Programs(ctx)
	if err != nil {
		return err
	}
	always := 0
	for _, r := range rows {
		if !staysOn(r) {
			continue
		}
		if r.Program.ID == id {
			return nil
		}
		always++
	}
	if always >= p.AppsOn/2 {
		return problem{http.StatusConflict, "Too many apps are always on. Ask an administrator."}
	}
	return nil
}

func staysOn(r db.ProgramsRow) bool { return mayHave(r.Program).AlwaysOn && !r.Program.Off && !r.Gone }

// fitAlwaysOn has the apps that just came to be always on, without anyone asking for that now, work as the others if there is
// no place for them.
func (p *Programs) fitAlwaysOn(ctx context.Context, q *db.Queries, came func(db.ProgramsRow) bool) error {
	rows, err := q.Programs(ctx)
	if err != nil {
		return err
	}
	always := 0
	for _, r := range rows {
		if staysOn(r) && !came(r) {
			always++
		}
	}
	for _, r := range rows {
		if !staysOn(r) || !came(r) {
			continue
		}
		if always++; always > p.AppsOn/2 {
			allowed := manifestOf(r.Program.Allowed)
			allowed.AlwaysOn = false
			if err := q.NoPlaceAlwaysOn(ctx, db.NoPlaceAlwaysOnParams{ID: r.Program.ID, Allowed: encode(allowed)}); err != nil {
				return err
			}
		}
	}
	return nil
}

func (a *App) turnProgram(w http.ResponseWriter, r *http.Request, user db.User, row db.ProgramRow, off bool) error {
	action := "turn on app"
	if off {
		action = "turn off app"
	}
	id := row.Program.ID
	if err := a.programs.hold(r.Context(), id, row.AccountID, func(ctx context.Context, row db.ProgramRow) error {
		if err := a.programs.oneByOne(ctx, func(q *db.Queries) error {
			if !off && mayHave(row.Program).AlwaysOn {
				if err := a.programs.mayStayOn(ctx, q, id); err != nil {
					return err
				}
			}
			return q.SetProgramOff(ctx, db.SetProgramOffParams{ID: id, Off: off})
		}); err != nil || !off {
			return err
		}
		return a.programs.stop(ctx, id)
	}); err != nil {
		return err
	}
	return a.noted(w, r, user, action, row.Title)
}

// ---- For administrators ----

func (a *App) allPrograms(w http.ResponseWriter, r *http.Request, _ db.User) error {
	rows, err := a.q.Programs(r.Context())
	if err != nil {
		return err
	}
	on, err := a.envs.running(r.Context(), a.envs.own, "app")
	if err != nil {
		return err
	}
	list := []map[string]any{}
	for _, row := range rows {
		if row.Version == 0 {
			continue
		}
		has := mayHave(row.Program)
		list = append(list, map[string]any{"id": row.Program.ID, "title": row.Title, "owner": row.Owner, "ownerEmail": row.OwnerEmail, "gone": row.Gone, "access": row.Access,
			"off": row.Program.Off, "note": row.Program.Note, "on": on[row.Program.ID], "reaches": append([]string{}, slices.Concat(has.Hosts, has.Integrations)...), "ai": has.AI, "alwaysOn": has.AlwaysOn})
	}
	return reply(w, list)
}

func (a *App) manageProgram(w http.ResponseWriter, r *http.Request, actor db.User) error {
	ctx, id := r.Context(), pathID(r)
	row, err := a.q.Program(ctx, db.ProgramParams{ID: &id})
	if err != nil {
		return err
	}
	if r.Method == "DELETE" {
		if err := a.programs.Delete(ctx, id, row.AccountID); err != nil {
			return err
		}
		return a.noted(w, r, actor, "delete app", row.Title)
	}
	var in struct {
		Off   *bool
		Owner *string
	}
	if err := read(r, &in); err != nil {
		return err
	}
	if in.Off != nil {
		return a.turnProgram(w, r, actor, row, *in.Off)
	}
	if in.Owner == nil {
		return problem{http.StatusBadRequest, "Nothing to change."}
	}
	to, err := a.q.PersonByEmail(ctx, strings.ToLower(strings.TrimSpace(*in.Owner)))
	if errors.Is(err, pgx.ErrNoRows) {
		return problem{http.StatusNotFound, "Nobody with that email has signed in yet."}
	} else if err != nil {
		return err
	}
	if err := a.programs.hold(ctx, id, row.AccountID, func(ctx context.Context, _ db.ProgramRow) error {
		if err := a.programs.stop(ctx, id); err != nil { // it starts again with a pass of its own
			return err
		}
		return a.q.GiveProgram(ctx, db.GiveProgramParams{ID: id, AccountID: to.ID})
	}); err != nil {
		return err
	}
	return a.noted(w, r, actor, "give app", row.Title+": "+to.Email)
}

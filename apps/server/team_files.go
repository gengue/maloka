package main

import (
	"context"
	_ "embed"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// A team's own files. Every member and their assistant reads, adds, changes and deletes them, as with the team's notes. Whoever
// changes one says which version they started from, so that nobody undoes what they have not seen.

const (
	teamFolder   = "/catalog/teams"
	maxTeamFiles = 2000
)

//go:embed team.sh
var teamScript string

// teamFileRules are for who is in a team.
const teamFileRules = `Files that the person's teams share are in ` + teamFolder + `, in a folder for each team. You can read them, not change them there. Look there when a question may be about the team's work.
Save there, without asking, a finished document that colleagues will use, and say so in a few words:

    sh /catalog/team save FILE "Team" [FOLDER]

To change one that is there, take a copy, edit it and save it with the same command. Without the copy it is refused, because someone may have changed the file:

    sh /catalog/team open "Team" PATH`

// ---- For the web ----

// inTeam finds the team in the address, if the person is in it.
func (a *App) inTeam(r *http.Request, user db.User) (db.UserGroupsRow, error) {
	teams, err := a.q.UserGroups(r.Context(), user.ID)
	if err != nil {
		return db.UserGroupsRow{}, err
	}
	at := slices.IndexFunc(teams, func(t db.UserGroupsRow) bool { return t.ID == pathID(r) })
	if at < 0 {
		return db.UserGroupsRow{}, pgx.ErrNoRows
	}
	return teams[at], nil
}

func (a *App) teamFiles(w http.ResponseWriter, r *http.Request, user db.User) error {
	team, err := a.inTeam(r, user)
	if err != nil {
		return err
	}
	files, err := a.q.TeamFiles(r.Context(), team.ID)
	if err != nil {
		return err
	}
	return reply(w, files)
}

func (a *App) openTeamFile(w http.ResponseWriter, r *http.Request, user db.User) error {
	team, err := a.inTeam(r, user)
	if err != nil {
		return err
	}
	name, err := filePath(r)
	if err != nil {
		return err
	}
	file, err := a.q.TeamFile(r.Context(), db.TeamFileParams{GroupID: team.ID, Path: name})
	if err != nil {
		return err
	}
	return download(w, name, file.Content)
}

func (a *App) saveTeamFile(w http.ResponseWriter, r *http.Request, user db.User) error {
	team, err := a.inTeam(r, user)
	if err != nil {
		return err
	}
	return a.keepTeamFile(w, r, user, team, false)
}

func (a *App) removeTeamFile(w http.ResponseWriter, r *http.Request, user db.User) error {
	team, err := a.inTeam(r, user)
	if err != nil {
		return err
	}
	id := version(r)
	err = a.changeTeamFiles(r.Context(), team.ID, user.ID, func(q *db.Queries) error { return endTeamFile(r.Context(), q, team.ID, id) })
	if err != nil {
		return err
	}
	return a.teamFilesChanged(w, r, team.ID, id)
}

// restoreTeamFile brings back a version: one that was deleted, or the one before what is there now.
func (a *App) restoreTeamFile(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	team, err := a.inTeam(r, user)
	if err != nil {
		return err
	}
	id := version(r)
	err = a.changeTeamFiles(ctx, team.ID, user.ID, func(q *db.Queries) error {
		old, err := q.EndedTeamFile(ctx, db.EndedTeamFileParams{ID: id, GroupID: team.ID})
		if err != nil {
			return err
		}
		if old.ReplacedBy != nil {
			if err := endTeamFile(ctx, q, team.ID, *old.ReplacedBy); err != nil {
				return err
			}
		}
		if err := a.fits(ctx, q, team.ID, old.Path, old.Size); err != nil {
			return err
		}
		if err := q.BringTeamFileBack(ctx, id); err != nil {
			return err
		}
		if old.ReplacedBy == nil {
			return nil
		}
		return q.TeamFileGaveWay(ctx, db.TeamFileGaveWayParams{ID: *old.ReplacedBy, By: id})
	})
	if err != nil {
		return err
	}
	return a.teamFilesChanged(w, r, team.ID, id)
}

// ---- For the assistant ----

// teamFileTool is what the command in the catalog talks to: it reads one with its version, and saves one.
func (a *App) teamFileTool(w http.ResponseWriter, r *http.Request, user db.User, name string) error {
	r.SetPathValue("path", name)
	name, err := filePath(r)
	if err != nil {
		return err
	}
	teams, err := a.q.UserGroups(r.Context(), user.ID)
	if err != nil {
		return err
	}
	at := slices.IndexFunc(teams, func(t db.UserGroupsRow) bool { return t.Name == r.URL.Query().Get("team") })
	if at < 0 {
		names := []string{}
		for _, t := range teams {
			names = append(names, t.Name)
		}
		return problem{http.StatusBadRequest, "Say which team: " + strings.Join(names, ", ") + "."}
	}
	if r.Method == http.MethodPut {
		return a.keepTeamFile(w, r, user, teams[at], true)
	}
	file, err := a.q.TeamFile(r.Context(), db.TeamFileParams{GroupID: teams[at].ID, Path: name})
	if err != nil {
		return err
	}
	w.Header().Set("X-Version", itoa(file.ID))
	return download(w, name, file.Content)
}

// ---- What both do ----

// version is the one of a file that a request is about. A new file has none.
func version(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.URL.Query().Get("version"), 10, 64)
	return id
}

func (a *App) keepTeamFile(w http.ResponseWriter, r *http.Request, user db.User, team db.UserGroupsRow, byAssistant bool) error {
	ctx, old := r.Context(), version(r)
	name, err := filePath(r)
	if err != nil {
		return err
	}
	content, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFile))
	if err != nil {
		return problem{http.StatusRequestEntityTooLarge, "The file is larger than 20 MB."}
	}
	var id int64
	err = a.changeTeamFiles(ctx, team.ID, user.ID, func(q *db.Queries) error {
		if old != 0 {
			if err := endTeamFile(ctx, q, team.ID, old); err != nil {
				return err
			}
		}
		if err := a.fits(ctx, q, team.ID, name, int64(len(content))); err != nil {
			return err
		}
		if id, err = q.AddTeamFile(ctx, db.AddTeamFileParams{GroupID: team.ID, Path: name, Content: content, Size: int64(len(content)), AuthorID: user.ID, ByAssistant: byAssistant}); err != nil {
			return err
		}
		if old == 0 {
			return nil
		}
		return q.TeamFileGaveWay(ctx, db.TeamFileGaveWayParams{ID: old, By: id})
	})
	if err != nil {
		return err
	}
	return a.teamFilesChanged(w, r, team.ID, id)
}

// changeTeamFiles lets one change at a time into a team's files, and only from who is still in the team.
func (a *App) changeTeamFiles(ctx context.Context, team, account int64, change func(q *db.Queries) error) error {
	return pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockTeamFiles(ctx, team); err != nil {
			return err
		}
		if member, err := q.InTeam(ctx, db.InTeamParams{GroupID: &team, UserID: account}); err != nil {
			return err
		} else if !member {
			return problem{http.StatusForbidden, "Only for who is in the team."}
		}
		if err := change(q); err != nil {
			return err
		}
		return q.ForgetTeamFiles(ctx)
	})
}

func endTeamFile(ctx context.Context, q *db.Queries, team, id int64) error {
	n, err := q.EndTeamFile(ctx, db.EndTeamFileParams{ID: id, GroupID: team})
	if err == nil && n == 0 {
		err = problem{http.StatusConflict, "Someone changed this file. Open it again."}
	}
	return err
}

// fits says whether there is room for a file, and nothing else has its name.
func (a *App) fits(ctx context.Context, q *db.Queries, team int64, name string, size int64) error {
	files, err := q.TeamFiles(ctx, team)
	if err != nil {
		return err
	}
	for _, f := range files {
		if f.Path == name || strings.HasPrefix(f.Path, name+"/") || strings.HasPrefix(name, f.Path+"/") {
			return problem{http.StatusConflict, "That name is already in use."}
		}
		size += f.Size
	}
	if size > maxFolder || len(files) >= maxTeamFiles {
		return problem{http.StatusRequestEntityTooLarge, "The team's folder is full."}
	}
	return nil
}

func (a *App) teamFilesChanged(w http.ResponseWriter, r *http.Request, team, id int64) error {
	if err := a.spreadTeam(r.Context(), team); err != nil {
		log.Printf("files of team %d: %v", team, err) // it is saved, and they get it when they start again
	}
	return reply(w, id)
}

// spreadTeam rewrites the catalogs of a team's members.
func (a *App) spreadTeam(ctx context.Context, team int64) error {
	members, err := a.q.TeamIDs(ctx, team)
	if err != nil || len(members) == 0 {
		return err
	}
	return a.spread(ctx, members...)
}

// ---- In the environments ----

// teamPaths says where each file of a person's teams goes in their catalog.
func teamPaths(teams []db.UserGroupsRow, files []db.TeamFilesForRow) map[string]int64 {
	folders, out := foldersOf(teams), map[string]int64{}
	for _, f := range files {
		if folder, ok := folders[f.GroupID]; ok {
			out[path.Join("teams", folder, f.Path)] = f.ID
		}
	}
	return out
}

// foldersOf gives each team a folder with its name, or the closest that a folder can have.
func foldersOf(teams []db.UserGroupsRow) map[int64]string {
	out, taken := map[int64]string{}, map[string]bool{}
	for _, t := range teams {
		name := strings.TrimLeft(strings.Map(func(r rune) rune {
			if r == '/' || r == '\\' || unicode.IsControl(r) {
				return '-'
			}
			return r
		}, t.Name), ".")
		for name == "" || taken[name] {
			name += " " + itoa(t.ID)
		}
		out[t.ID], taken[name] = name, true
	}
	return out
}

// placeTeamFile puts a version of a file where an environment sees it.
func (e *Environments) placeTeamFile(ctx context.Context, id int64, at string) error {
	e.folder.Lock()
	defer e.folder.Unlock()
	return link(filepath.Join(e.SharedDir, "team-files", itoa(id)), at, func() ([]byte, error) { return e.q.TeamFileContent(ctx, id) })
}

// tidyTeamFiles removes the copies of versions that are no longer in use.
func (e *Environments) tidyTeamFiles(ctx context.Context) error {
	e.folder.Lock()
	defer e.folder.Unlock()
	there, err := os.ReadDir(filepath.Join(e.SharedDir, "team-files"))
	if err != nil || len(there) == 0 {
		if errors.Is(err, os.ErrNotExist) {
			err = nil
		}
		return err
	}
	live, err := e.q.LiveTeamFiles(ctx)
	if err != nil {
		return err
	}
	slices.Sort(live)
	for _, one := range there {
		id, _ := strconv.ParseInt(one.Name(), 10, 64)
		if _, ok := slices.BinarySearch(live, id); !ok {
			err = errors.Join(err, os.Remove(filepath.Join(e.SharedDir, "team-files", one.Name())))
		}
	}
	return err
}

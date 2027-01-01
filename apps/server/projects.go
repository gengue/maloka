package main

import (
	"cmp"
	"context"
	"log"
	"net/http"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"platform/db"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// A project is one of T3 Code's: a folder inside of the work folder, new or not, with a name and an icon, whose chats work there. Here is
// what T3 Code does not have: its goal, its repositories, and a main chat, which has the same id as the project.

const (
	projectPrefix   = "project-"
	projectMark     = ".project" // a file in the folder of each, with its id
	maxProjectRepos = 10
	maxGoal         = 5000
	maxInstructions = 1_000_000 // of AGENTS.md, in bytes
)

type projectView struct {
	ID    string     `json:"id"`
	Goal  string     `json:"goal"`
	Repos []repoView `json:"repos"`
}

func (a *App) projects(w http.ResponseWriter, r *http.Request, account db.User) error {
	known, err := a.q.Projects(r.Context(), account.ID)
	if err != nil {
		return err
	}
	list, err := a.q.ConnectorsFor(r.Context(), account.ID)
	if err != nil {
		return err
	}
	out := []projectView{}
	for _, p := range known {
		view := projectView{ID: p.ID, Goal: p.Goal, Repos: []repoView{}}
		for _, address := range p.Repos {
			view.Repos = append(view.Repos, a.viewRepo(account.ID, address, list))
		}
		out = append(out, view)
	}
	return reply(w, out)
}

// freeFolder makes the folder $1, or "$1 (2)" if that is taken, and says which.
const freeFolder = `to=$1 n=1
until mkdir -- "$to" 2> /dev/null; do [ -e "$to" ] || [ -L "$to" ] || exit 1; n=$((n + 1)) to="$1 ($n)"; done
printf %s "$2" > "$to/` + projectMark + `" && printf %s "$to"`

// useFolder takes the folder $1, which is there already. It fails if a project has it.
const useFolder = `[ -d "$1" ] && [ ! -e "$1/` + projectMark + `" ] && printf %s "$2" > "$1/` + projectMark + `" && printf %s "$1"`

// makeProject makes the folder, the project in T3 Code and its main chat, whose first message is the goal.
func (a *App) makeProject(w http.ResponseWriter, r *http.Request, account db.User) error {
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	var in struct {
		Name, Goal string
		Folder     string // in the work folder. Without one it gets a new one with its name
		IsNew      bool   // the folder has to be made
		Repos      []string
		Model      map[string]any // what the page starts chats with, for who only has an account of their own
	}
	if err := read(r, &in); err != nil {
		return err
	}
	in.Name = strings.Join(strings.Fields(in.Name), " ")
	folder, take := in.Folder, freeFolder
	if folder == "" {
		folder = folderName(in.Name)
	} else if !isWorkFolder(folder) {
		return problem{http.StatusBadRequest, "That folder cannot be used."}
	}
	// What is in a folder is the person's. There nothing starts until they say so, and nothing of theirs goes away.
	theirs := in.Folder != "" && !in.IsNew
	if theirs {
		take = useFolder
	}
	if in.Name == "" || utf8.RuneCountInString(in.Name) > 80 {
		return problem{http.StatusBadRequest, "It needs a name of up to 80 letters."}
	}
	if err := checkProject(&in.Goal, in.Repos); err != nil {
		return err
	}
	defer a.envs.Use(account.ID)()
	address, token, err := a.startForAPI(ctx, account.ID)
	if err != nil {
		return err
	}
	if models, err := a.envs.modelsFor(ctx, account.ID); err != nil {
		return err
	} else if len(models) > 0 {
		in.Model = t3.Selection(models[0])
	} else if in.Model == nil {
		return errNoAI
	}
	id := projectPrefix + uuid()
	made, err := a.runIn(ctx, account.ID, "sh", "-c", take, "sh", folder, id)
	if err != nil && theirs {
		return problem{http.StatusConflict, "That folder is not there, or a project has it already."}
	}
	if err != nil {
		return err
	}
	folder = string(made)
	// What was made so far goes away again if the rest fails, or the person would find half a project.
	undo := func(err error) error {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
		defer cancel()
		if gone := t3.DeleteProject(ctx, address, token, id); gone != nil {
			log.Printf("project %s: %v", id, gone)
		}
		a.q.ForgetProject(ctx, db.ForgetProjectParams{AccountID: account.ID, ID: id})
		if theirs {
			a.runIn(ctx, account.ID, "rm", "-f", "--", folder+"/"+projectMark)
			return err
		}
		a.runIn(ctx, account.ID, "sh", "-c", `rm -f -- "$1/AGENTS.md" "$1/CLAUDE.md" "$1/`+projectMark+`"; rmdir -- "$1"`, "sh", folder)
		return err
	}
	if err := a.saveProject(ctx, account.ID, id, in.Goal, in.Repos); err != nil {
		return undo(err)
	}
	if err := t3.MakeProject(ctx, address, token, id, in.Name, workFolder+"/"+folder); err != nil {
		return undo(err)
	}
	if err := t3.Create(ctx, address, token, id, id, in.Name, in.Model); err != nil {
		return undo(err)
	}
	if err := a.writeGoal(ctx, account.ID, folder, in.Goal, in.Repos); err != nil { // last, because it can change a file of theirs
		return undo(err)
	}
	if len(in.Repos) > 0 {
		a.projectReposChanged(ctx, account.ID)
	}
	if in.Goal != "" && !theirs {
		text := in.Goal
		if account.Space { // there every message says who wrote it
			by := person(r, account)
			text = cmp.Or(by.Name, by.Email) + ": " + text
		}
		// The project is there. Without this message the person only has to write it themself.
		if err := t3.Tell(ctx, address, token, t3.Question{Thread: id, Message: uuid(), Text: text, Selection: encode(in.Model)}); err != nil {
			log.Printf("first message of project %s: %v", id, err)
		}
	}
	return reply(w, map[string]string{"id": id})
}

// changeProject changes the goal, the repositories or both. What is not given stays as it was.
func (a *App) changeProject(w http.ResponseWriter, r *http.Request, account db.User) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 90*time.Second)
	defer cancel()
	var in struct {
		Goal  *string
		Repos *[]string
	}
	if err := read(r, &in); err != nil {
		return err
	}
	defer a.envs.Use(account.ID)()
	defer oneAtATime(r.PathValue("id"))()
	_, _, project, err := a.projectOf(ctx, account.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	now, err := a.q.Project(ctx, db.ProjectParams{AccountID: account.ID, ID: project.ID})
	if err != nil {
		return err
	}
	if in.Goal != nil {
		now.Goal = *in.Goal
	}
	if in.Repos != nil {
		now.Repos = *in.Repos
	}
	if err := checkProject(&now.Goal, now.Repos); err != nil {
		return err
	}
	if err := a.saveProject(ctx, account.ID, project.ID, now.Goal, now.Repos); err != nil {
		return err
	}
	if in.Repos != nil {
		a.projectReposChanged(ctx, account.ID)
	}
	if err := a.writeGoal(ctx, account.ID, strings.TrimPrefix(project.WorkspaceRoot, workFolder+"/"), now.Goal, now.Repos); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// archiveProject puts a project away with its chats, or brings it back. Its automations stop meanwhile, and only those that
// it stopped go on afterwards. Everything can be done twice, so a try that failed halfway is finished by the next one.
func (a *App) archiveProject(w http.ResponseWriter, r *http.Request, account db.User) error {
	// Also when the person leaves the page meanwhile, or half of it would go on.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 90*time.Second)
	defer cancel()
	var in struct{ Archived bool }
	if err := read(r, &in); err != nil {
		return err
	}
	defer a.envs.Use(account.ID)()
	defer oneAtATime(r.PathValue("id"))()
	address, token, project, err := a.projectOf(ctx, account.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	now, err := a.q.Project(ctx, db.ProjectParams{AccountID: account.ID, ID: project.ID})
	if err != nil {
		return err
	}
	save := func(archived bool, paused []string) error {
		return a.q.SetArchived(ctx, db.SetArchivedParams{AccountID: account.ID, ID: project.ID, Archived: archived, Paused: paused})
	}
	if in.Archived {
		_, tasks, _, _, err := t3.Busy(ctx, address, token)
		if err != nil {
			return err
		}
		paused := now.Paused
		for _, task := range tasks {
			if task.ProjectID == project.ID && task.Enabled && !slices.Contains(paused, task.ID) {
				paused = append(paused, task.ID)
			}
		}
		if err := save(true, paused); err != nil {
			return err
		}
		if err := t3.Enable(ctx, address, token, paused, false); err != nil {
			return err
		}
		if err := t3.StopAll(ctx, address, token, project.ID); err != nil {
			return err
		}
		if err := t3.ArchiveProject(ctx, address, token, project.ID, true); err != nil {
			return err
		}
	} else {
		if err := t3.ArchiveProject(ctx, address, token, project.ID, false); err != nil {
			return err
		}
		if err := t3.Enable(ctx, address, token, now.Paused, true); err != nil {
			return err
		}
		if err := save(false, []string{}); err != nil {
			return err
		}
	}
	if len(now.Repos) > 0 {
		a.projectReposChanged(ctx, account.ID)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

var changing sync.Map

// oneAtATime holds a project until the change is done. Two at once would mix what is in the database with what is in its folder.
func oneAtATime(project string) (done func()) {
	lock, _ := changing.LoadOrStore(project, &sync.Mutex{})
	lock.(*sync.Mutex).Lock()
	return lock.(*sync.Mutex).Unlock
}

// projectOf finds a project that was made here in an account's T3 Code.
func (a *App) projectOf(ctx context.Context, account int64, id string) (address, token string, project t3.Project, err error) {
	if address, token, err = a.startForAPI(ctx, account); err != nil {
		return "", "", project, err
	}
	all, err := t3.Projects(ctx, address, token)
	if err != nil {
		return "", "", project, err
	}
	at := slices.IndexFunc(all, func(p t3.Project) bool { return p.ID == id })
	if at < 0 || !strings.HasPrefix(id, projectPrefix) || !strings.HasPrefix(all[at].WorkspaceRoot, workFolder+"/") {
		return "", "", project, problem{http.StatusNotFound, "This project is not there anymore."}
	}
	return address, token, all[at], nil
}

func checkProject(goal *string, repos []string) (err error) {
	*goal = strings.TrimSpace(*goal)
	if utf8.RuneCountInString(*goal) > maxGoal {
		return problem{http.StatusBadRequest, "The goal is too long."}
	}
	if len(repos) > maxProjectRepos {
		return problem{http.StatusBadRequest, "A project can have up to 10 repositories."}
	}
	for i := range repos {
		if repos[i], err = repoAddress(repos[i]); err != nil {
			return err
		}
	}
	return nil
}

func (a *App) saveProject(ctx context.Context, account int64, id, goal string, repos []string) error {
	return pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.SaveProject(ctx, db.SaveProjectParams{AccountID: account, ID: id, Goal: goal}); err != nil {
			return err
		}
		if err := q.DropProjectRepos(ctx, db.DropProjectReposParams{AccountID: account, ProjectID: id}); err != nil {
			return err
		}
		return q.AddProjectRepos(ctx, db.AddProjectReposParams{AccountID: account, ProjectID: id, Urls: repos})
	})
}

// projectReposChanged has the repositories of an account brought now, and not in a while.
func (a *App) projectReposChanged(ctx context.Context, account int64) {
	if err := a.spread(ctx, account); err != nil {
		log.Printf("repositories of account %d: %v", account, err)
	}
	go a.envs.syncRepos(context.WithoutCancel(ctx), account)
}

// isWorkFolder is whether it is the path of a folder in the work folder, and none that is hidden.
func isWorkFolder(name string) bool {
	return filepath.IsLocal(name) && path.Clean(name) == name && len(name) <= 1000 && !strings.ContainsFunc(name, unicode.IsControl) &&
		!strings.HasPrefix(name, ".") && !strings.Contains(name, "/.")
}

// folderName is the name of a project as a folder that is easy to write in a command.
func folderName(name string) string {
	plain := strings.Map(func(c rune) rune {
		if unicode.IsLetter(c) || unicode.IsDigit(c) || unicode.IsMark(c) || strings.ContainsRune("-_.", c) {
			return c
		}
		return ' '
	}, name)
	letters := []rune(strings.TrimLeft(strings.Join(strings.Fields(plain), " "), "-. "))
	plain = strings.TrimRight(string(letters[:min(len(letters), 60)]), ". ")
	if plain == "" {
		return "Project"
	}
	return plain
}

// ---- What its chats read ----

const goalFrom, goalTo = "<!-- The app writes this part. Yours goes below it. -->", "<!-- Until here. -->"

// goalText puts what the chats of a project have to know at the top of its AGENTS.md. The rest belongs to who wrote it.
func goalText(old, goal string, repos []string) string {
	if before, rest, ok := strings.Cut(old, goalFrom); ok {
		if _, after, ok := strings.Cut(rest, goalTo); ok {
			old = before + strings.TrimLeft(after, "\n")
		}
	}
	ours := ""
	if goal != "" {
		ours += "\n# The goal of this project\n\n" + strings.ReplaceAll(goal, "<!--", "<! --") + "\n"
	}
	if len(repos) > 0 {
		ours += "\n# Its repositories\n\n"
		for _, address := range repos {
			ours += "- " + repoFolder + "/" + repoPlace(address) + "\n"
		}
	}
	if ours == "" {
		return old
	}
	return strings.TrimRight(goalFrom+"\n"+ours+"\n"+goalTo+"\n\n"+old, "\n") + "\n"
}

// writeGoal keeps it in the folder, where every harness looks by itself.
func (a *App) writeGoal(ctx context.Context, account int64, folder, goal string, repos []string) error {
	old, err := a.runIn(ctx, account, "sh", "-c", `[ ! -f "$1" ] || head -c "$2" -- "$1"`, "sh", folder+"/AGENTS.md", strconv.Itoa(maxInstructions))
	if err != nil {
		return err
	}
	if len(old) >= maxInstructions {
		return problem{http.StatusConflict, "AGENTS.md in the folder of this project is too long. Make it shorter first."}
	}
	text := goalText(string(old), goal, repos)
	if text == string(old) {
		return nil
	}
	// Beside it first, or one that arrives only in part would take the place of what the person wrote.
	if err := a.put(ctx, account, folder+"/.AGENTS.md.new", time.Now(), int64(len(text)), strings.NewReader(text)); err != nil {
		return err
	}
	// CLAUDE.md is Claude Code's name for it.
	_, err = a.runIn(ctx, account, "sh", "-c", `mv -f -- "$1/.AGENTS.md.new" "$1/AGENTS.md" && { [ -e "$1/CLAUDE.md" ] || printf '@AGENTS.md\n' > "$1/CLAUDE.md"; }`, "sh", folder)
	return err
}

func (a *App) runIn(ctx context.Context, account int64, command ...string) ([]byte, error) {
	return a.envs.on(account).docker.Run(ctx, a.envs.name(account), workFolder, command...)
}

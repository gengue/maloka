package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// Repositories that a team works with. Whoever runs it chooses them, and each member's environment has them up to date, with
// the member's own sign-in: nobody gets to see more than GitLab or GitHub lets them. In one of them the team keeps what it decides.

const (
	repoFolder   = "/home/node/repos"
	maxTeamRepos = 10
	repoEvery    = 2 * time.Minute  // while somebody is there
	repoSeldom   = 30 * time.Minute // while only automations are
)

//go:embed repo.sh
var repoScript string

var repoFormat = regexp.MustCompile(`^https://[a-z0-9][a-z0-9.-]*(:[0-9]+)?(/[A-Za-z0-9_][A-Za-z0-9_.-]*){2,}$`)

// repoAddress is what people copy, in the only form that is kept.
func repoAddress(text string) (string, error) {
	text = strings.TrimSpace(text)
	if rest, ok := strings.CutPrefix(text, "git@"); ok {
		text = "https://" + strings.Replace(rest, ":", "/", 1)
	}
	if !strings.Contains(text, "://") {
		text = "https://" + text
	}
	text, _, _ = strings.Cut(text, "/-/") // a page of GitLab's
	at, err := url.Parse(text)
	if err == nil {
		parts := strings.Split(strings.Trim(at.Path, "/"), "/")
		if strings.EqualFold(at.Host, "github.com") && len(parts) > 2 {
			parts = parts[:2]
		}
		text = "https://" + strings.ToLower(at.Host) + "/" + strings.TrimSuffix(strings.Join(parts, "/"), ".git")
	}
	if err != nil || !repoFormat.MatchString(text) || len(text) > 300 {
		return "", problem{http.StatusBadRequest, "This is not the address of a repository."}
	}
	return text, nil
}

// repoPlace is its folder, under the name it has everywhere.
func repoPlace(address string) string {
	return strings.ReplaceAll(strings.TrimPrefix(address, "https://"), ":", "-")
}

// ---- What assistants are told ----

func repoRules(repos []db.ReposForRow) string {
	if len(repos) == 0 {
		return ""
	}
	out := "Repositories of the person's teams and projects, always up to date. Read them there and never change files there:\n"
	for _, r := range repos {
		out += "\n- " + repoFolder + "/" + repoPlace(r.Url)
		if r.Team == "" {
			out += ", of a project."
		} else {
			out += ", of the team " + r.Team + "."
		}
		if r.Decisions {
			out += " The team keeps here what it decides, its documentation and its tasks."
		}
	}
	out += `

Before you work on something in one of them, read its AGENTS.md or CLAUDE.md, if there is one, and do as it says. To change something:

    sh /catalog/repo open FOLDER                 makes a copy and prints where it is
    sh /catalog/repo save COPY "what changed"    publishes it for everyone
    sh /catalog/repo propose COPY "what changed" opens a merge request instead: for code, and where the team wants a review

If a folder is not there, "sh /catalog/repo sync" says why. Change what tells assistants how to work (AGENTS.md, CLAUDE.md, skills) only when the person asks.`
	if slices.ContainsFunc(repos, func(r db.ReposForRow) bool { return r.Decisions }) {
		out += "\nWhen a conversation ends in a decision, a plan, documentation or a task of a team that keeps those in a repository, save it there without asking, " +
			"in the place and form that the repository uses, and say so in a few words. Without a place for it, use decisions/DATE-NAME.md."
	}
	return out
}

// repoList is what the command reads: who they are, and then each repository with its folder.
func repoList(user db.User, repos []db.ReposForRow) []byte {
	plain := func(s string) string { return strings.Join(strings.Fields(s), " ") }
	name := plain(user.Name)
	if name == "" {
		name = user.Email
	}
	out, seen := name+"\t"+plain(user.Email)+"\n", map[string]bool{}
	for _, r := range repos {
		if !seen[r.Url] { // two teams can have the same one
			out += r.Url + "\t" + repoPlace(r.Url) + "\n"
		}
		seen[r.Url] = true
	}
	return []byte(out)
}

// ---- For the web ----

type repoView struct {
	ID        int64      `json:"id"`
	URL       string     `json:"url"`
	Name      string     `json:"name"`
	Decisions bool       `json:"decisions"`
	At        *time.Time `json:"at"`      // when this person's copy was last up to date
	Problem   string     `json:"problem"` // why it is not
	Connect   bool       `json:"connect"` // they have not signed in there
}

func (a *App) teamRepos(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	team, err := a.inTeam(r, user)
	if err != nil {
		return err
	}
	repos, err := a.q.TeamRepos(ctx, team.ID)
	if err != nil {
		return err
	}
	list, err := a.q.ConnectorsFor(ctx, user.ID)
	if err != nil {
		return err
	}
	out := []repoView{}
	for _, one := range repos {
		view := a.viewRepo(user.ID, one.Url, list)
		view.ID, view.Decisions = one.ID, one.Decisions
		out = append(out, view)
	}
	return reply(w, out)
}

// viewRepo says how an account's copy of a repository is.
func (a *App) viewRepo(account int64, address string, list []db.ConnectorsForRow) repoView {
	view := repoView{URL: address, Name: path.Base(address)}
	at, _ := url.Parse(address)
	view.Connect = !slices.ContainsFunc(list, func(c db.ConnectorsForRow) bool { return c.Ready && gitAt(c, at) })
	if state, ok := a.envs.of(account).repos.Load(address); ok {
		view.At, view.Problem = state.(repoState).at, state.(repoState).problem
	}
	return view
}

// gitAt says whether a connector signs git in at an address.
func gitAt(c db.ConnectorsForRow, at *url.URL) bool {
	host := at.Host
	if at.Port() == "" {
		host += ":443"
	}
	return c.Kind == "cli" && c.Command == "" && c.Env == gitLabToken && isAt(c.Url, host) || isGitHub(c) && isAt(gitHub, host)
}

func (a *App) addTeamRepos(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	id, name, err := a.runsTeam(r, user)
	if err != nil {
		return err
	}
	var in struct{ URLs []string }
	if err := read(r, &in); err != nil {
		return err
	}
	for i := range in.URLs {
		if in.URLs[i], err = repoAddress(in.URLs[i]); err != nil {
			return err
		}
	}
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockGroup(ctx, id); err != nil {
			return err
		}
		for _, one := range in.URLs {
			if n, err := q.AddTeamRepo(ctx, db.AddTeamRepoParams{GroupID: id, Url: one}); err != nil {
				return err
			} else if n > 0 {
				if err := q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "add repository", Target: name + ": " + one}); err != nil {
					return err
				}
			}
		}
		if repos, err := q.TeamRepos(ctx, id); err != nil {
			return err
		} else if len(repos) > maxTeamRepos {
			return problem{http.StatusConflict, "A team can have up to 10 repositories."}
		}
		return nil
	})
	if err != nil {
		return err
	}
	return a.teamReposChanged(w, r, id)
}

func (a *App) removeTeamRepo(w http.ResponseWriter, r *http.Request, user db.User) error {
	id, name, err := a.runsTeam(r, user)
	if err != nil {
		return err
	}
	address, err := a.q.RemoveTeamRepo(r.Context(), db.RemoveTeamRepoParams{ID: partID(r), GroupID: id})
	if err != nil {
		return err
	}
	if err := a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &user.ID, Action: "remove repository", Target: name + ": " + address}); err != nil {
		return err
	}
	return a.teamReposChanged(w, r, id)
}

// markTeamRepo says in which one the team keeps what it decides. Its notes stay, and there are no new ones meanwhile.
func (a *App) markTeamRepo(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	id, name, err := a.runsTeam(r, user)
	if err != nil {
		return err
	}
	var in struct{ Decisions bool }
	if err := read(r, &in); err != nil {
		return err
	}
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockGroup(ctx, id); err != nil {
			return err
		}
		if err := q.NoTeamDecisions(ctx, id); err != nil {
			return err
		}
		target := name + ": nowhere"
		if in.Decisions {
			address, err := q.TeamDecisions(ctx, db.TeamDecisionsParams{ID: partID(r), GroupID: id})
			if err != nil {
				return err
			}
			target = name + ": " + address
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "keep decisions in", Target: target})
	})
	if err != nil {
		return err
	}
	return a.teamReposChanged(w, r, id)
}

func (a *App) teamReposChanged(w http.ResponseWriter, r *http.Request, team int64) error {
	ctx := r.Context()
	if err := a.spreadTeam(ctx, team); err != nil {
		log.Printf("repositories of team %d: %v", team, err)
	}
	members, err := a.q.TeamIDs(ctx, team)
	if err != nil {
		return err
	}
	if on, err := a.envs.Running(ctx); err == nil {
		for _, id := range members {
			if on[id] {
				go a.envs.syncRepos(context.WithoutCancel(ctx), id)
			}
		}
	}
	return reply(w, team)
}

func partID(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.PathValue("repo"), 10, 64)
	return id
}

// ---- Finding one ----

type foundRepo struct {
	URL  string `json:"url"`
	Name string `json:"name"`
}

// findRepos looks in what the person can see at the GitLab and the GitHub that they connected.
func (a *App) findRepos(w http.ResponseWriter, r *http.Request, user db.User) error {
	list, err := a.q.ConnectorsFor(r.Context(), user.ID)
	if err != nil {
		return err
	}
	out := struct {
		Connected bool        `json:"connected"`
		Found     []foundRepo `json:"found"`
	}{Found: []foundRepo{}}
	words := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("find")))
	for _, c := range list {
		gitLab := c.Kind == "cli" && c.Command == "" && c.Env == gitLabToken
		if !c.Ready || !gitLab && !isGitHub(c) {
			continue
		}
		out.Connected = true
		var found []struct {
			Web  string `json:"web_url"`  // GitLab's
			HTML string `json:"html_url"` // GitHub's
			Path string `json:"path_with_namespace"`
			Full string `json:"full_name"`
		}
		// ponytail: of GitHub, which does not search in what one may see, only the hundred that changed last. For others there is the address.
		where, ask := "user/repos", url.Values{"per_page": {"100"}, "sort": {"pushed"}}
		if gitLab {
			where, ask = "api/v4/projects", url.Values{"membership": {"true"}, "simple": {"true"}, "order_by": {"last_activity_at"}, "per_page": {"30"}, "search": {words}, "search_namespaces": {"true"}}
		}
		if err := a.askSite(r.Context(), c, user.ID, where, ask, &found); err != nil {
			log.Printf("repositories of user %d at %s: %v", user.ID, c.Slug, err)
			continue
		}
		for _, f := range found {
			one := foundRepo{f.Web + f.HTML, f.Path + f.Full}
			if address, err := repoAddress(one.URL); err == nil && strings.Contains(strings.ToLower(one.Name), words) {
				out.Found = append(out.Found, foundRepo{address, one.Name})
			}
		}
	}
	return reply(w, out)
}

func (a *App) askSite(ctx context.Context, c db.ConnectorsForRow, who int64, where string, ask url.Values, into any) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	key, err := a.keyOf(ctx, c, who)
	if err != nil {
		return err
	}
	site, err := url.Parse(c.Url)
	if err != nil {
		return err
	}
	at := site.JoinPath(where)
	at.RawQuery = ask.Encode()
	req, err := http.NewRequestWithContext(ctx, "GET", at.String(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	client := http.DefaultClient
	if c.OwnerID != nil {
		client = outsideClient
	}
	res, err := direct(client).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return errors.New(res.Status)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(into)
}

// ---- In the environments ----

type repoState struct {
	at      *time.Time
	problem string
}

// keepRepos brings what is new in the repositories of someone whose environment is on, when it is time.
func (e *Environments) keepRepos(ctx context.Context, id int64) {
	env, every := e.of(id), repoSeldom
	if !env.syncing.TryLock() {
		return // the first time can take many minutes
	}
	env.syncing.Unlock()
	if env.idleFor() < 5*time.Minute {
		every = repoEvery
	}
	if time.Since(time.Unix(env.synced.Load(), 0)) >= every {
		e.syncRepos(ctx, id)
	}
}

func (e *Environments) syncRepos(ctx context.Context, id int64) {
	env := e.of(id)
	env.syncing.Lock()
	defer env.syncing.Unlock()
	repos, err := e.q.ReposFor(ctx, id)
	if err != nil {
		log.Printf("environment %d: repositories: %v", id, err)
		return
	}
	first := env.synced.Swap(time.Now().Unix()) == 0
	var gone []any // what is still there and the teams no longer have
	env.repos.Range(func(address, _ any) bool {
		if !slices.ContainsFunc(repos, func(r db.ReposForRow) bool { return r.Url == address }) {
			gone = append(gone, address)
		}
		return true
	})
	if len(repos)+len(gone) == 0 && !first {
		return
	}
	fresh := slices.ContainsFunc(repos, func(r db.ReposForRow) bool { _, known := env.repos.Load(r.Url); return !known })
	if fresh { // the first time takes long, and it must not go off meanwhile. Later this does not count, or it would never go off.
		defer e.Use(id)()
	}
	ctx, cancel := context.WithTimeout(ctx, 40*time.Minute)
	defer cancel()
	said, err := e.on(id).docker.Run(ctx, e.name(id), "/home/node", "sh", "/catalog/repo", "sync")
	if err != nil {
		log.Printf("environment %d: repositories: %v", id, err)
	} else {
		for _, address := range gone {
			env.repos.Delete(address)
		}
	}
	// One that stays because of unpublished work says "kept" in place of its address, so that it is looked at again.
	for line := range strings.Lines(string(said)) {
		address, how, _ := strings.Cut(strings.TrimSpace(line), "\t")
		state := repoState{problem: how}
		if how == "ok" {
			now := time.Now()
			state = repoState{at: &now}
		} else if old, ok := env.repos.Load(address); ok {
			state.at = old.(repoState).at
		}
		env.repos.Store(address, state)
	}
}

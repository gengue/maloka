package main

import (
	"net/http"
	"path"
	"strings"
	"unicode"

	"platform/db"
)

// A project in a folder of one of the person's computers. The page makes it in T3 Code there, because we have no key to it. Here
// is only its goal, which goes to the assistant on that computer with its rules: nothing is written in the person's folder.

func (a *App) saveComputerProject(w http.ResponseWriter, r *http.Request, account db.User) error {
	var in struct{ Goal, Environment, Folder string }
	if err := read(r, &in); err != nil {
		return err
	}
	id := r.PathValue("id")
	switch {
	case account.Space:
		return problem{http.StatusBadRequest, "The projects of a team are in the cloud."}
	case !strings.HasPrefix(id, projectPrefix) || len(id) > 100 || in.Environment == "" || len(in.Environment) > 200:
		return problem{http.StatusBadRequest, "That is not a project."}
	case !isFolder(in.Folder):
		return problem{http.StatusBadRequest, "That folder cannot be used."}
	}
	if err := checkProject(&in.Goal, nil); err != nil {
		return err
	}
	n, err := a.q.SaveComputerProject(r.Context(), db.SaveComputerProjectParams{AccountID: account.ID, ID: id, Goal: in.Goal, Environment: in.Environment, Folder: in.Folder})
	if err != nil {
		return err
	}
	if n == 0 {
		return problem{http.StatusConflict, "This project is in another place."}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) forgetComputerProject(w http.ResponseWriter, r *http.Request, account db.User) error {
	if err := a.q.ForgetComputerProject(r.Context(), db.ForgetComputerProjectParams{AccountID: account.ID, ID: r.PathValue("id")}); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// isFolder is whether it is a whole path, of any system, that stays on one line of the rules.
func isFolder(name string) bool {
	windows := len(name) > 2 && unicode.IsLetter(rune(name[0])) && name[1] == ':' && strings.ContainsRune(`\/`, rune(name[2])) || strings.HasPrefix(name, `\\`)
	return (path.IsAbs(name) || windows) && len(name) <= 4096 && !strings.ContainsFunc(name, unicode.IsControl)
}

func goalRules(goals []db.GoalsOnComputerRow) string {
	if len(goals) == 0 {
		return ""
	}
	out := "\n# The goals of the projects on this computer\n\nA goal is only for chats that work in its folder or below it.\n"
	for _, one := range goals {
		out += "\n## In " + one.Folder + "\n\n" + one.Goal + "\n"
	}
	return out
}

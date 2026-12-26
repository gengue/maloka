package main

import (
	"archive/tar"
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/t3"
)

// Other programs talk to an account's assistant with a key. It opens nothing else but the files.

const maxKeys = 20

func (a *App) keys(w http.ResponseWriter, r *http.Request, user db.User) error {
	list, err := a.q.Keys(r.Context(), user.ID)
	if err != nil {
		return err
	}
	return reply(w, list)
}

func (a *App) addKey(w http.ResponseWriter, r *http.Request, user db.User) error {
	var in struct{ Name string }
	if err := read(r, &in); err != nil {
		return err
	}
	in.Name = strings.Join(strings.Fields(in.Name), " ")
	if in.Name == "" || len(in.Name) > 80 {
		return problem{http.StatusBadRequest, "The key needs a name."}
	}
	if list, err := a.q.Keys(r.Context(), user.ID); err != nil {
		return err
	} else if len(list) >= maxKeys {
		return problem{http.StatusConflict, "Remove a key first."}
	}
	key, author := "ws_"+rand.Text()+rand.Text(), person(r, user)
	if err := a.q.AddKey(r.Context(), db.AddKeyParams{AccountID: user.ID, AuthorID: author.ID, Name: in.Name, TokenHash: hash(key)}); err != nil {
		return err
	}
	if err := a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &author.ID, Action: "create API key", Target: in.Name}); err != nil {
		return err
	}
	return reply(w, map[string]string{"key": key})
}

func (a *App) removeKey(w http.ResponseWriter, r *http.Request, user db.User) error {
	name, err := a.q.RemoveKey(r.Context(), db.RemoveKeyParams{ID: pathID(r), AccountID: user.ID})
	if err != nil {
		return err
	}
	return a.noted(w, r, user, "delete API key", name)
}

// byKey runs a handler for the account that the key belongs to.
func (a *App) byKey(h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		ctx := r.Context()
		answering(w, r, func() error {
			used, err := a.q.KeyUsed(ctx, hash(key))
			if err != nil {
				return problem{http.StatusUnauthorized, "This key is not valid."}
			}
			account, err := a.q.User(ctx, used.AccountID)
			if err != nil {
				return err
			}
			if account.Space {
				// Whoever made it may have left the team space since.
				if _, _, err := a.space(ctx, itoa(account.ID), db.User{ID: used.AuthorID}, "editor"); err != nil {
					return problem{http.StatusUnauthorized, "This key is not valid."}
				}
			}
			return h(w, r, account)
		})
	}
}

var chatIDs = regexp.MustCompile(`^[0-9a-f-]{36}$`)

const patience = 60 * time.Second // before the caller is told to come back: many proxies hang up soon after

// sendMessage gives the assistant a message, in a new chat or in one it knows, and waits a while for the answer.
func (a *App) sendMessage(w http.ResponseWriter, r *http.Request, account db.User) error {
	var in struct{ Text, Chat, Bot string }
	if err := read(r, &in); err != nil {
		return err
	}
	in.Text = strings.TrimSpace(in.Text)
	if in.Text == "" || len(in.Text) > 200_000 || in.Chat != "" && !chatIDs.MatchString(in.Chat) || in.Bot != "" && in.Chat != "" {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	q, first := t3.Question{Thread: in.Chat, Message: uuid(), Title: title(in.Text), Text: in.Text}, in.Chat == ""
	if first {
		q.Thread = uuid()
	}
	if in.Bot != "" {
		items, err := a.q.CatalogFor(r.Context(), account.ID)
		if err != nil {
			return err
		}
		if !slices.ContainsFunc(items, func(i db.CatalogForRow) bool { return i.Kind == "bot" && i.Slug == in.Bot && i.Mine && i.Revision > 0 }) {
			return problem{http.StatusNotFound, "This account does not have that bot."}
		}
		q.Text = "$" + botPrefix + in.Bot + " " + q.Text
	}
	type outcome struct {
		answer string
		err    error
	}
	done := make(chan outcome, 1)
	go func() {
		answer, err := a.ask(context.WithoutCancel(r.Context()), account, first, q)
		done <- outcome{answer, err}
	}()
	select {
	case <-time.After(patience):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		return reply(w, chatView{q.Thread, "working", ""})
	case o := <-done:
		return showChat(w, q.Thread, true, o.answer, o.err)
	}
}

func (a *App) readChat(w http.ResponseWriter, r *http.Request, account db.User) error {
	id := r.PathValue("id")
	if !chatIDs.MatchString(id) {
		return problem{http.StatusNotFound, "Not found."}
	}
	defer a.envs.Use(account.ID)()
	address, token, err := a.envs.Start(r.Context(), account.ID, false)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	done, answer, err := t3.Last(ctx, address, token, id)
	return showChat(w, id, done, answer, err)
}

type chatView struct {
	Chat   string `json:"chat"`
	Status string `json:"status"` // working, done or failed
	Answer string `json:"answer"`
}

func showChat(w http.ResponseWriter, id string, done bool, answer string, err error) error {
	switch {
	case errors.Is(err, t3.ErrChatGone):
		return problem{http.StatusNotFound, "Not found."}
	case errors.Is(err, t3.ErrAsked):
		return reply(w, chatView{id, "failed", strings.TrimPrefix(err.Error(), t3.ErrAsked.Error()+": ")})
	case err != nil:
		log.Println("api:", err)
		return problem{http.StatusBadGateway, "The assistant did not start. Try again."}
	case !done:
		return reply(w, chatView{id, "working", ""})
	}
	return reply(w, chatView{id, "done", answer})
}

func uuid() string {
	var b [16]byte
	rand.Read(b[:])
	return dashed(b[:])
}

type workFile struct {
	Path     string    `json:"path"`
	Size     int64     `json:"size"`
	Modified time.Time `json:"modified"`
}

const maxListed = 5000

// listWork names the files in the work folder, the newest first. Hidden ones and downloaded code are left out.
func (a *App) listWork(w http.ResponseWriter, r *http.Request, account db.User) error {
	defer a.envs.Use(account.ID)()
	if _, _, err := a.envs.Start(r.Context(), account.ID, false); err != nil {
		return err
	}
	out, err := a.envs.docker.Run(r.Context(), a.envs.name(account.ID), workFolder,
		"find", ".", "(", "-name", ".?*", "-o", "-name", "node_modules", ")", "-prune", "-o", "-type", "f", "-printf", `%T@ %s %P\0`)
	if err != nil {
		return err
	}
	return reply(w, filesIn(string(out)))
}

func filesIn(out string) []workFile {
	files := []workFile{}
	for line := range strings.SplitSeq(out, "\x00") {
		at, rest, _ := strings.Cut(line, " ")
		size, name, ok := strings.Cut(rest, " ")
		seconds, _, _ := strings.Cut(at, ".")
		n, err1 := strconv.ParseInt(size, 10, 64)
		s, err2 := strconv.ParseInt(seconds, 10, 64)
		if ok && err1 == nil && err2 == nil && utf8.ValidString(name) {
			files = append(files, workFile{name, n, time.Unix(s, 0).UTC()})
		}
	}
	slices.SortFunc(files, func(a, b workFile) int {
		return cmp.Or(b.Modified.Compare(a.Modified), strings.Compare(a.Path, b.Path))
	})
	return files[:min(len(files), maxListed)]
}

func (a *App) readWork(w http.ResponseWriter, r *http.Request, account db.User) error {
	name, err := filePath(r)
	if err != nil {
		return err
	}
	defer a.envs.Use(account.ID)()
	if _, _, err := a.envs.Start(r.Context(), account.ID, false); err != nil {
		return err
	}
	archive, err := a.envs.docker.Open(r.Context(), "GET", "/containers/"+a.envs.name(account.ID)+"/archive?path="+url.QueryEscape(workFolder+"/"+name), nil)
	if docker.Missing(err) {
		return problem{http.StatusNotFound, "Not found."}
	} else if err != nil {
		return err
	}
	defer archive.Close()
	t := tar.NewReader(archive)
	head, err := t.Next()
	if err != nil {
		return err
	}
	if head.Typeflag != tar.TypeReg {
		return problem{http.StatusNotFound, "Not found."} // a folder, or a link
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Length", strconv.FormatInt(head.Size, 10))
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(name)}))
	if _, err := io.Copy(w, t); err != nil {
		log.Printf("api: file of account %d: %v", account.ID, err)
	}
	return nil
}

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
	if in.Name == "" || utf8.RuneCountInString(in.Name) > 80 {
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
		answering(w, r, func() error {
			account, ok := a.keyHolder(r.Context(), key)
			if !ok {
				return problem{http.StatusUnauthorized, "This key is not valid."}
			}
			return h(w, r, account)
		})
	}
}

func (a *App) keyHolder(ctx context.Context, key string) (db.User, bool) {
	used, err := a.q.KeyUsed(ctx, hash(key))
	if err != nil {
		return db.User{}, false
	}
	account, err := a.q.User(ctx, used.AccountID)
	if err == nil && account.Space {
		// Whoever made it may have left the team space since.
		_, _, err = a.space(ctx, itoa(account.ID), db.User{ID: used.AuthorID}, "editor")
	}
	return account, err == nil
}

// modelRoutes let a program call the company's models with a key, in the form that OpenAI made common.
func (a *App) modelRoutes(m *http.ServeMux) {
	proxy := &ModelProxy{App: a, holder: a.keyHolder, alone: true}
	toProvider := func(w http.ResponseWriter, r *http.Request) {
		r.URL.Path, r.URL.RawPath = "/api"+r.URL.Path, ""
		proxy.ServeHTTP(w, r)
	}
	m.HandleFunc("GET /v1/models", toProvider)
	for path := range modelCalls {
		m.HandleFunc("POST "+strings.TrimPrefix(path, "/api"), toProvider)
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
	// The same Idempotency-Key is the same message, so whoever got no answer can ask again.
	once := cmp.Or(r.Header.Get("Idempotency-Key"), rand.Text())
	if len(once) > 200 {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	q, first := t3.Question{Thread: in.Chat, Message: numbered(a.Secret, "api-message:"+once, account.ID), Title: title(in.Text), Text: in.Text}, in.Chat == ""
	if first {
		q.Thread = numbered(a.Secret, "api-chat:"+once, account.ID)
	}
	if in.Bot != "" {
		items, err := a.q.CatalogFor(r.Context(), db.CatalogForParams{UserID: account.ID, Brief: true})
		if err != nil {
			return err
		}
		if !slices.ContainsFunc(botsOf(items), func(i db.CatalogForRow) bool { return i.Slug == in.Bot }) {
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
		ctx := context.WithoutCancel(r.Context())
		answer, err := a.ask(ctx, account, first, q)
		if err != nil && !errors.Is(err, t3.ErrAsked) && !errors.Is(err, t3.ErrChatGone) {
			// It may have started again at that moment. The message has the same number, so it is not sent twice.
			log.Println("api: once more:", err)
			answer, err = a.ask(ctx, account, first, q)
		}
		done <- outcome{answer, err}
	}()
	select {
	case <-time.After(patience):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		return reply(w, chatView{Chat: q.Thread, Status: "working"})
	case o := <-done:
		return a.showChat(w, r, account, q.Thread, true, o.answer, o.err)
	}
}

// startForAPI turns an assistant on. If it does not start, the caller gets a 502, or the 503 that says why.
func (a *App) startForAPI(ctx context.Context, account int64) (address, token string, err error) {
	if address, token, err = a.envs.Start(ctx, account, false); err != nil {
		log.Printf("environment %d: %v", account, err)
		err = notStarted(err)
	}
	return address, token, err
}

func (a *App) readChat(w http.ResponseWriter, r *http.Request, account db.User) error {
	id := r.PathValue("id")
	if !chatIDs.MatchString(id) {
		return problem{http.StatusNotFound, "Not found."}
	}
	defer a.envs.Use(account.ID)()
	address, token, err := a.startForAPI(r.Context(), account.ID)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	done, answer, err := t3.Last(ctx, address, token, id)
	return a.showChat(w, r, account, id, done, answer, err)
}

// stopChat ends what the assistant is doing in a chat.
func (a *App) stopChat(w http.ResponseWriter, r *http.Request, account db.User) error {
	id := r.PathValue("id")
	if !chatIDs.MatchString(id) {
		return problem{http.StatusNotFound, "Not found."}
	}
	defer a.envs.Use(account.ID)()
	address, token, err := a.startForAPI(r.Context(), account.ID)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err := t3.Stop(ctx, address, token, id); errors.Is(err, t3.ErrChatGone) {
		return problem{http.StatusNotFound, "Not found."}
	} else if err != nil {
		log.Println("api:", err)
		return problem{http.StatusBadGateway, "The assistant did not answer. Try again."}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// listBots are those that a message can go to.
func (a *App) listBots(w http.ResponseWriter, r *http.Request, account db.User) error {
	items, err := a.q.CatalogFor(r.Context(), db.CatalogForParams{UserID: account.ID, Brief: true})
	if err != nil {
		return err
	}
	type view struct {
		Bot         string `json:"bot"`
		Title       string `json:"title"`
		Description string `json:"description"`
	}
	bots := []view{}
	for _, i := range botsOf(items) {
		bots = append(bots, view{i.Slug, cmp.Or(i.Title, i.Slug), i.Description})
	}
	return reply(w, bots)
}

type chatView struct {
	Chat   string `json:"chat"`
	Status string `json:"status"` // working, done or failed
	Answer string `json:"answer"`
	Link   string `json:"link,omitempty"` // opens it in the app
}

func (a *App) showChat(w http.ResponseWriter, r *http.Request, account db.User, id string, done bool, answer string, err error) error {
	view := chatView{Chat: id, Status: "done", Answer: answer}
	switch {
	case errors.Is(err, t3.ErrChatGone):
		return problem{http.StatusNotFound, "Not found."}
	case errors.Is(err, t3.ErrAsked):
		view.Status, view.Answer = "failed", strings.TrimPrefix(err.Error(), t3.ErrAsked.Error()+": ")
	case err != nil:
		log.Println("api:", err)
		return problem{http.StatusBadGateway, "The assistant did not start. Try again."}
	case !done:
		view.Status = "working"
	}
	view.Link = a.chatLink(r.Context(), account, id)
	return reply(w, view)
}

// chatLink is empty if the assistant does not say where it is.
func (a *App) chatLink(ctx context.Context, account db.User, chat string) string {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	address, token, err := a.envs.Start(ctx, account.ID, false)
	if err != nil {
		return ""
	}
	environment, err := t3.Environment(ctx, address, token)
	if err != nil || environment == "" {
		return ""
	}
	link := a.AppURL + "/" + environment + "/" + chat
	if account.Space {
		link += "?space=" + itoa(account.ID)
	}
	return link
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
	if _, _, err := a.startForAPI(r.Context(), account.ID); err != nil {
		return err
	}
	files, err := a.workFiles(r.Context(), account.ID)
	if err != nil {
		return err
	}
	return reply(w, files)
}

// workFiles needs the environment to be on.
func (a *App) workFiles(ctx context.Context, account int64) ([]workFile, error) {
	out, err := a.envs.on(account).docker.Run(ctx, a.envs.name(account), workFolder,
		"find", ".", "-ignore_readdir_race", "(", "-name", ".?*", "-o", "-name", "node_modules", ")", "-prune", "-o", "-type", "f", "-printf", `%T@ %s %P\0`)
	return filesIn(string(out)), err
}

func filesIn(out string) []workFile {
	files := []workFile{}
	for line := range strings.SplitSeq(out, "\x00") {
		at, rest, _ := strings.Cut(line, " ")
		size, name, ok := strings.Cut(rest, " ")
		seconds, fraction, _ := strings.Cut(at, ".")
		n, err1 := strconv.ParseInt(size, 10, 64)
		s, err2 := strconv.ParseInt(seconds, 10, 64)
		nano, _ := strconv.ParseInt((fraction + "000000000")[:9], 10, 64)
		if ok && err1 == nil && err2 == nil && utf8.ValidString(name) {
			files = append(files, workFile{name, n, time.Unix(s, nano).UTC()})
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
	if _, _, err := a.startForAPI(r.Context(), account.ID); err != nil {
		return err
	}
	archive, err := a.envs.on(account.ID).docker.Open(r.Context(), "GET", "/containers/"+a.envs.name(account.ID)+"/archive?path="+url.QueryEscape(workFolder+"/"+name), nil)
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

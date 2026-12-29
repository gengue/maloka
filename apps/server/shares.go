package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"html/template"
	"io"
	"log"
	"mime"
	"net/http"
	"path"
	"slices"
	"strings"
	"unicode/utf8"

	"platform/db"
	"platform/internal/richtext"

	"github.com/jackc/pgx/v5"
)

// A shared file or chat is a copy behind a link. Whoever opens it never reaches the environment it came from.

const maxShared = 1 << 30 // of one account

func (a *App) share(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, ask := r.Context(), r.URL.Query()
	content, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFile))
	if err != nil {
		return problem{http.StatusRequestEntityTooLarge, "The file is too large to share."}
	}
	in := db.ShareParams{ID: strings.ToLower(rand.Text()), AccountID: user.ID, AuthorID: person(r, user).ID, Kind: ask.Get("kind"), Source: ask.Get("source"),
		Title: strings.Join(strings.Fields(ask.Get("title")), " "), Content: content, Access: ask.Get("access")}
	if in.Kind != "file" && in.Kind != "chat" || in.Source == "" || len(in.Source) > 1000 || in.Title == "" || utf8.RuneCountInString(in.Title) > 500 {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if in.Kind == "chat" && !utf8.Valid(content) {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if in.People, err = a.sharedWith(r.Context(), in.Access, ask["with"]); err != nil {
		return err
	}
	if size, err := a.q.SharedSize(ctx, user.ID); err != nil {
		return err
	} else if size+int64(len(content)) > maxShared {
		return problem{http.StatusRequestEntityTooLarge, "Your shared files take too much space. Stop sharing some first."}
	}
	id, err := a.q.Share(ctx, in)
	if err != nil {
		return err
	}
	if err := a.q.AddAudit(ctx, db.AddAuditParams{ActorID: &in.AuthorID, Action: "share " + in.Kind, Target: in.Title + " (" + in.Access + ")"}); err != nil {
		return err
	}
	return reply(w, map[string]string{"id": id})
}

// sharedWith checks who a link is for. A team is written team:<number>, or by its name.
func (a *App) sharedWith(ctx context.Context, access string, people []string) ([]string, error) {
	out := []string{}
	switch {
	case access == "private", access == "company", access == "anyone" && a.PublicLinks:
		return out, nil
	case access != "people" || len(people) == 0 || len(people) > 200:
		return nil, problem{http.StatusBadRequest, "Choose who can open it."}
	}
	teams, err := a.q.Teams(ctx)
	if err != nil {
		return nil, err
	}
	for _, email := range people {
		email = strings.ToLower(strings.TrimSpace(email))
		if !strings.Contains(email, "@") {
			n := slices.IndexFunc(teams, func(t db.TeamsRow) bool { return email == "team:"+itoa(t.ID) || email == strings.ToLower(t.Name) })
			if n < 0 {
				return nil, problem{http.StatusBadRequest, "There is no team or address called " + email + "."}
			}
			email = "team:" + itoa(teams[n].ID)
		}
		if !slices.Contains(out, email) {
			out = append(out, email)
		}
	}
	return out, nil
}

func (a *App) shares(w http.ResponseWriter, r *http.Request, user db.User) error {
	mine, err := a.q.SharesOf(r.Context(), user.ID)
	if err != nil {
		return err
	}
	who := person(r, user)
	others, err := a.q.SharedWith(r.Context(), db.SharedWithParams{AccountID: user.ID, UserID: who.ID, Email: who.Email})
	if err != nil {
		return err
	}
	// Which apps need something from their owner.
	needs := map[string]string{}
	if own, err := a.q.ProgramsOf(r.Context(), user.ID); err != nil {
		return err
	} else {
		for _, p := range own {
			if p.Off {
				needs[p.ShareID] = "off"
			} else if manifestOf(p.Manifest).missing(mayHave(p)) {
				needs[p.ShareID] = "allow"
			}
		}
	}
	return reply(w, map[string]any{"mine": mine, "others": others, "needs": needs})
}

func (a *App) changeShare(w http.ResponseWriter, r *http.Request, user db.User) error {
	var in struct {
		Access string
		People []string
	}
	if err := read(r, &in); err != nil {
		return err
	}
	people, err := a.sharedWith(r.Context(), in.Access, in.People)
	if err != nil {
		return err
	}
	if s, err := a.q.Shared(r.Context(), r.PathValue("id")); err != nil {
		return err
	} else if s.Kind == "app" && in.Access == "anyone" {
		return problem{http.StatusBadRequest, "An app is only for people of the company."}
	}
	n, err := a.q.ChangeShare(r.Context(), db.ChangeShareParams{ID: r.PathValue("id"), AccountID: user.ID, Access: in.Access, People: people})
	if err != nil {
		return err
	} else if n == 0 {
		return pgx.ErrNoRows
	}
	return a.noted(w, r, user, "change sharing", r.PathValue("id")+" ("+in.Access+")")
}

func (a *App) unshare(w http.ResponseWriter, r *http.Request, user db.User) error {
	if row, err := a.ownProgram(r, user); err == nil {
		if err := a.programs.Delete(r.Context(), row.Program.ID, user.ID); err != nil {
			return err
		}
		return a.noted(w, r, user, "delete app", row.Title)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	n, err := a.q.Unshare(r.Context(), db.UnshareParams{ID: r.PathValue("id"), AccountID: user.ID})
	if err != nil {
		return err
	} else if n == 0 {
		return pgx.ErrNoRows
	}
	return a.noted(w, r, user, "stop sharing", r.PathValue("id"))
}

// openShared answers the link itself. It is the only page that can be open to people without an account.
func (a *App) openShared(w http.ResponseWriter, r *http.Request) {
	s, err := a.q.Shared(r.Context(), r.PathValue("id"))
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		log.Println("shared:", err)
		http.Error(w, "Try again.", http.StatusInternalServerError)
		return
	}
	user, known := a.auth.User(r)
	if err != nil || !a.mayOpen(r.Context(), s, user) {
		if !known {
			a.auth.Login(w, r)
			return
		}
		http.Error(w, notShared, http.StatusNotFound)
		return
	}
	if s.Kind == "app" {
		a.openProgram(w, r, s, user)
		return
	}
	if s.Kind == "page" || s.Kind == "file" && isPage(s.Source) {
		a.openPage(w, r, s, user)
		return
	}
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Robots-Tag", "noindex")
	name := path.Base(s.Source)
	kind, _, _ := mime.ParseMediaType(mime.TypeByExtension(strings.ToLower(path.Ext(name))))
	switch {
	case s.Kind == "chat", kind == "text/markdown", strings.EqualFold(path.Ext(name), ".md"):
		var text bytes.Buffer
		if err := richtext.Markdown.Convert(s.Content, &text); err != nil {
			http.Error(w, "This file cannot be shown.", http.StatusInternalServerError)
			return
		}
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Content-Security-Policy", "sandbox allow-popups; default-src 'none'; style-src 'unsafe-inline'; img-src data:")
		// goldmark leaves out raw HTML and unsafe links.
		readingPage.Execute(w, map[string]any{"Title": s.Title, "Product": a.Product, "Company": a.company(r.Context()), "Body": template.HTML(text.String())})
		return
	case kind == "application/pdf", slices.Contains([]string{"image/png", "image/jpeg", "image/gif", "image/webp"}, kind):
		h.Set("Content-Type", kind)
	case strings.HasPrefix(kind, "text/") && utf8.Valid(s.Content):
		h.Set("Content-Type", "text/plain; charset=utf-8")
	default:
		h.Set("Content-Type", "application/octet-stream")
		h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	}
	w.Write(s.Content)
}

const notShared = "This link does not work, or it was not shared with you."

// among says whether a list of addresses and teams has a person in it.
func (a *App) among(ctx context.Context, people []string, user db.User) bool {
	teams, _ := a.q.UserGroups(ctx, user.ID)
	return slices.Contains(people, user.Email) || slices.ContainsFunc(teams, func(t db.UserGroupsRow) bool { return slices.Contains(people, "team:"+itoa(t.ID)) })
}

// mayOpen decides who reaches a copy. Without an account, the person's number is 0.
func (a *App) mayOpen(ctx context.Context, s db.SharedRow, user db.User) bool {
	switch {
	case s.Gone:
		return false
	case s.Access == "anyone" && a.PublicLinks:
		return true
	case user.ID == 0:
		return false
	case s.Access == "company", s.Access == "anyone", s.AccountID == user.ID, s.Access == "people" && (s.AuthorID == user.ID || a.among(ctx, s.People, user)):
		return true
	}
	_, _, err := a.space(ctx, itoa(s.AccountID), user, "viewer")
	return err == nil
}

var readingPage = template.Must(template.New("").Parse(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>{{.Title}}</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem 5rem;overflow-wrap:break-word}
header{display:flex;align-items:center;gap:.5rem;font-size:.8rem}header span{opacity:.6}header img{height:1.25rem;max-width:8rem;object-fit:contain;border-radius:4px}@media(prefers-color-scheme:dark){header img{background:#fff;padding:2px}}
h1{font-size:1.6rem;line-height:1.25;text-wrap:balance}
pre,code{font:.875em/1.5 ui-monospace,monospace;background:color-mix(in srgb,currentColor 7%,transparent);border-radius:6px}
code{padding:.1em .3em}pre{padding:1rem;overflow:auto}pre code{padding:0;background:none}
table{border-collapse:collapse;display:block;overflow:auto}th,td{border:1px solid color-mix(in srgb,currentColor 20%,transparent);padding:.4rem .7rem;text-align:left}
blockquote{margin:1.5rem 0;padding:.75rem 1.25rem;border-radius:14px;background:color-mix(in srgb,currentColor 7%,transparent)}
blockquote>:first-child{margin-top:0}blockquote>:last-child{margin-bottom:0}
hr{border:0;border-top:1px solid color-mix(in srgb,currentColor 15%,transparent)}img{max-width:100%}
</style>
<header>{{with .Company}}{{with .Picture}}<img src="{{.}}" alt="">{{end}}{{end}}<span>{{or .Company.Name .Product}}</span></header><h1>{{.Title}}</h1>
{{.Body}}`))

package main

import (
	"archive/tar"
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/base64"
	"errors"
	"fmt"
	"html/template"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// A page is a folder of files that an assistant published. Its code is not trusted: it runs in a frame without our
// address, and reads its own files through a ticket because it has no session.

const (
	maxPageFiles = 200
	keptVersions = 20
	ticketLength = time.Hour
)

//go:embed publish.sh
var publishScript string

const pageRules = `To give someone a page, dashboard, small tool or report as a link, write it as HTML in a folder of its own inside the work folder, with an index.html, and run:

    sh /catalog/publish FOLDER "Title"

It prints the link: give it to them, written as [the title](the link). It shows as a card with Open and Share, so do not explain who can open it, how to share it or where the files are. After a change run it again with the same folder: the link stays the same and earlier versions are kept. At first only the person you work for can open it. If they ask you to share it with someone, add those emails, or the name of a team, after the title.
The page cannot reach the internet, open other sites or store anything: put its data, scripts, styles and images in the folder, use relative addresses, and write outside addresses as text. If the answer has something under "fix", repair it and publish again.`

const appRules = `If people have to enter or change something that is kept, or it needs a server, a database or a connection, make an app instead of a page: it runs on its own behind a link, with the same command. Read /catalog/APPS.md before you write one.`

// publish takes a folder as a tar, or a single HTML file, from an environment.
func (a *App) publish(w http.ResponseWriter, r *http.Request, user db.User, name string) error {
	ctx, ask := r.Context(), r.URL.Query()
	name = slug(name)
	title := strings.Join(strings.Fields(ask.Get("title")), " ")
	if title == "" {
		title = name
	}
	if name == "" || len(name) > 100 || len(title) > 200 {
		return problem{http.StatusBadRequest, "Give the page a short name and title."}
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFile))
	if err != nil {
		return problem{http.StatusRequestEntityTooLarge, "The page is larger than 20 MB."}
	}
	access, people := "private", []string{}
	if len(ask["with"]) > 0 {
		if people, err = a.sharedWith(r.Context(), "people", ask["with"]); err != nil {
			return err
		}
		access = "people"
		for _, email := range people {
			if _, domain, address := strings.Cut(email, "@"); address && !slices.Contains(a.Domains, domain) {
				return problem{http.StatusBadRequest, email + " is not an address of the company."}
			}
		}
	}
	if size, err := a.q.SharedSize(ctx, user.ID); err != nil {
		return err
	} else if size+int64(len(raw)) > maxShared {
		return problem{http.StatusRequestEntityTooLarge, "The shared files take too much space. Stop sharing some first."}
	}
	if isProgram(raw) {
		return a.publishProgram(w, r, user, db.PublishAppParams{ID: strings.ToLower(rand.Text()), AccountID: user.ID, Source: name, Title: title},
			db.ShareProgramParams{Title: title, Access: access, People: people}, raw)
	}
	files, err := pageFiles(raw)
	if err != nil {
		return problem{http.StatusBadRequest, err.Error()}
	}
	var page db.PublishPageRow
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) (err error) {
		q := a.q.WithTx(tx)
		if page, err = q.PublishPage(ctx, db.PublishPageParams{ID: strings.ToLower(rand.Text()), AccountID: user.ID, Source: name, Title: title, Access: access, People: people}); err != nil {
			return err
		}
		for name, content := range files {
			if err := q.AddPageFile(ctx, db.AddPageFileParams{ShareID: page.ID, Version: page.Version, Path: name, Content: content}); err != nil {
				return err
			}
		}
		if err := q.PrunePage(ctx, db.PrunePageParams{ID: page.ID, Keep: keptVersions}); err != nil {
			return err
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "publish page", Target: title + " (" + page.Access + ")"})
	})
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"link": a.AppURL + "/shared/" + page.ID, "version": page.Version, "access": page.Access, "fix": pageProblems(files)})
}

func pageFiles(raw []byte) (map[string][]byte, error) {
	if start := bytes.TrimSpace(bytes.TrimPrefix(raw, []byte("\ufeff"))); len(start) > 0 && start[0] == '<' {
		return map[string][]byte{"index.html": raw}, nil
	}
	files := map[string][]byte{}
	for archive := tar.NewReader(bytes.NewReader(raw)); ; {
		h, err := archive.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errors.New("Send a folder or an HTML file.")
		}
		name := path.Clean(h.Name)
		if h.Typeflag != tar.TypeReg || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") {
			continue
		}
		if !fs.ValidPath(name) || len(name) > 500 {
			return nil, errors.New("A file has a name that is not valid.")
		}
		if files[name], err = io.ReadAll(archive); err != nil {
			return nil, errors.New("The folder could not be read.")
		}
		if len(files) > maxPageFiles {
			return nil, fmt.Errorf("A page can have up to %d files.", maxPageFiles)
		}
	}
	if files["index.html"] == nil {
		return nil, errors.New("The folder needs an index.html.")
	}
	return files, nil
}

var (
	outside = regexp.MustCompile(`(?i)<(?:script|link|img|iframe|video|audio|source)\b[^>]*?\b(?:src|href)\s*=\s*["']?((?:https?:)?//[^"'\s>]+)|(?:\bfrom|\bimport|@import|\bfetch\(|\burl\()\s*\(?\s*["']?(https?://[^"'\s)]+)`)
	links   = regexp.MustCompile(`(?i)<a\b[^>]*?\bhref\s*=\s*["']?((?:https?:)?//[^"'\s>]+)`)
	storage = regexp.MustCompile(`\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b`)
)

// pageProblems tells the assistant what will not work, while it can still repair it.
func pageProblems(files map[string][]byte) []string {
	found := []string{}
	add := func(text string) {
		if !slices.Contains(found, text) && len(found) < 10 {
			found = append(found, text)
		}
	}
	for name, content := range files {
		if !slices.Contains([]string{".html", ".htm", ".css", ".js", ".mjs"}, path.Ext(name)) {
			continue
		}
		for _, m := range outside.FindAllSubmatch(content, 10) {
			add(name + ": " + string(m[1]) + string(m[2]) + " will not load. Save it in the folder.")
		}
		if m := links.FindSubmatch(content); m != nil {
			add(name + ": links to other sites, like " + string(m[1]) + ", do not open. Show the address as text.")
		}
		if m := storage.Find(content); m != nil {
			add(name + ": " + string(m) + " is not available in a page.")
		}
	}
	slices.Sort(found)
	return found
}

// What a page's own code may do. Never allow-same-origin: that is what keeps it away from the person's session.
// Without allow-popups, because a window opened elsewhere can carry away what the page shows.
const pageSandbox = "allow-scripts allow-forms allow-downloads"

func pageContentPolicy(at string) string {
	return "sandbox " + pageSandbox + "; default-src 'none'; script-src " + at + " 'unsafe-inline' 'unsafe-eval' blob:; style-src " + at + " 'unsafe-inline'; " +
		"img-src " + at + " data: blob:; font-src " + at + " data:; media-src " + at + " data: blob:; connect-src " + at + " data: blob:; worker-src blob:; " +
		"form-action 'none'; base-uri 'none'; frame-ancestors 'self'"
}

// ticket lets the frame read the files of one version for a while. What it opens is checked again each time.
func (a *App) ticket(id string, version int32, viewer int64, until time.Time) string {
	body := fmt.Sprintf("%d.%d.%d", version, viewer, until.Unix())
	mac := hmac.New(sha256.New, []byte(a.Secret))
	mac.Write([]byte("page:" + id + ":" + body))
	return body + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (a *App) readTicket(id, ticket string) (version int32, viewer int64, ok bool) {
	var until int64
	if n, _ := fmt.Sscanf(ticket, "%d.%d.%d.", &version, &viewer, &until); n != 3 {
		return 0, 0, false
	}
	at := time.Unix(until, 0)
	return version, viewer, time.Now().Before(at) && hmac.Equal([]byte(ticket), []byte(a.ticket(id, version, viewer, at)))
}

// openPage is ours: the bar and the frame. It has no scripts, so the page has nothing to talk to.
func (a *App) openPage(w http.ResponseWriter, r *http.Request, s db.SharedRow, user db.User) {
	version, can := s.Version, s.Kind == "page" && a.mayChange(r, s, user)
	var versions []db.PageVersionsRow
	if can {
		var err error
		if versions, err = a.q.PageVersions(r.Context(), s.ID); err != nil {
			log.Println("page:", err)
			http.Error(w, "Try again.", http.StatusInternalServerError)
			return
		}
		if n, err := strconv.ParseInt(r.URL.Query().Get("v"), 10, 32); err == nil {
			version = int32(n)
		}
		zone, err := time.LoadLocation(a.TimeZone)
		if err != nil {
			log.Println("page: TIME_ZONE:", err)
			zone = time.UTC
		}
		for i := range versions {
			versions[i].At = versions[i].At.In(zone)
		}
	}
	nonce := rand.Text()
	at := a.AppURL + "/shared/" + s.ID + "/" + a.ticket(s.ID, version, user.ID, time.Now().Add(ticketLength)) + "/"
	viewerHeaders(w.Header(), nonce, at)
	pageView.Execute(w, map[string]any{"Title": s.Title, "ID": s.ID, "At": at, "Nonce": nonce, "Sandbox": pageSandbox, "Can": can, "Company": a.company(r.Context()),
		"Versions": versions, "Shown": version, "Current": s.Version})
}

// isPage says whether a shared file is HTML, whose code is no more trusted than a page's.
func isPage(name string) bool {
	ending := strings.ToLower(path.Ext(name))
	return ending == ".html" || ending == ".htm"
}

func (a *App) mayChange(r *http.Request, s db.SharedRow, user db.User) bool {
	if user.ID == 0 || user.ID == s.AccountID {
		return user.ID != 0
	}
	_, _, err := a.space(r.Context(), itoa(s.AccountID), user, "editor")
	return err == nil
}

// pageFile answers the frame, which has no cookies. The ticket says who is looking, and whether they still may is asked again.
func (a *App) pageFile(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	// Opened outside our frame a page could take itself, and what it shows, to another site.
	if r.Header.Get("Sec-Fetch-Dest") == "document" {
		http.Redirect(w, r, "/shared/"+id, http.StatusSeeOther)
		return
	}
	version, viewer, ok := a.readTicket(id, r.PathValue("ticket"))
	var user db.User
	var s db.SharedRow
	var err error
	if ok && viewer != 0 {
		user, err = a.q.User(r.Context(), viewer)
		ok = err == nil && user.DisabledAt == nil
	}
	if ok {
		s, err = a.q.Shared(r.Context(), id)
		ok = err == nil && a.mayOpen(r.Context(), s, user)
	}
	if !ok {
		http.Error(w, "Open the page again.", http.StatusNotFound)
		return
	}
	name := r.PathValue("path")
	if name == "" || strings.HasSuffix(name, "/") {
		name += "index.html"
	}
	file := db.PageFileRow{Content: s.Content}
	switch {
	case s.Kind == "page":
		if file, err = a.q.PageFile(r.Context(), db.PageFileParams{ShareID: id, Version: version, Path: name}); err != nil {
			http.NotFound(w, r)
			return
		}
	case s.Kind != "file" || !isPage(s.Source) || name != "index.html":
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	kind := mime.TypeByExtension(strings.ToLower(path.Ext(name)))
	if kind == "" {
		kind = "application/octet-stream"
	}
	h.Set("Content-Type", kind)
	at := a.AppURL + "/shared/" + id + "/" + r.PathValue("ticket") + "/"
	h.Set("Content-Security-Policy", pageContentPolicy(at))
	h.Set("Connection-Allowlist", `("`+at+`*")`) // Chromium 152 or later: also closes WebRTC, which no other policy does
	h.Set("Access-Control-Allow-Origin", "*")    // its modules and data come from "null"; the ticket is the permission
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Robots-Tag", "noindex")
	http.ServeContent(w, r, "", file.At, bytes.NewReader(file.Content))
}

func (a *App) usePageVersion(w http.ResponseWriter, r *http.Request, user db.User) error {
	s, err := a.q.Shared(r.Context(), r.PathValue("id"))
	if err != nil {
		return err
	}
	if s.Kind != "page" || !a.mayChange(r, s, user) {
		return pgx.ErrNoRows
	}
	version, _ := strconv.ParseInt(r.FormValue("version"), 10, 32)
	if n, err := a.q.OpenPageVersion(r.Context(), db.OpenPageVersionParams{ID: s.ID, AccountID: s.AccountID, Version: int32(version)}); err != nil {
		return err
	} else if n == 0 {
		return pgx.ErrNoRows
	}
	if err := a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &user.ID, Action: "change page version", Target: s.Title + " (" + strconv.FormatInt(version, 10) + ")"}); err != nil {
		return err
	}
	http.Redirect(w, r, "/shared/"+s.ID, http.StatusSeeOther)
	return nil
}

var pageView = template.Must(template.New("").Parse(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>{{.Title}}</title>
<style nonce="{{.Nonce}}">
:root{color-scheme:light dark}
body{margin:0;height:100dvh;display:flex;flex-direction:column;font:14px/1.4 system-ui,sans-serif}
header{display:flex;align-items:center;gap:.75rem;padding:.5rem 1rem;border-bottom:1px solid color-mix(in srgb,currentColor 15%,transparent)}
small{font-weight:400;opacity:.6}
b{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
header img{height:1.25rem;max-width:8rem;object-fit:contain;border-radius:4px}@media(prefers-color-scheme:dark){header img{background:#fff;padding:2px}}
iframe{flex:1;border:0;width:100%;background:#fff}
details{position:relative}summary{cursor:pointer}
nav{position:absolute;right:0;top:1.75rem;padding:.5rem;border-radius:10px;background:Canvas;box-shadow:0 4px 20px #0004;white-space:nowrap;max-height:60vh;overflow:auto}
nav a{display:block;padding:.35rem .6rem;color:inherit;text-decoration:none}nav a[aria-current]{font-weight:600}
form{margin:0}
.share{padding:.3rem .8rem;border-radius:8px;background:CanvasText;color:Canvas;text-decoration:none}
</style>
<header>{{with .Company}}{{with .Picture}}<img src="{{.}}" alt="">{{end}}{{with .Name}}<small>{{.}}</small>{{end}}{{end}}<b>{{.Title}}{{with .By}} <small>by {{.}}</small>{{end}}</b>
{{if .Waiting}}<a class="share" href="/files#shared">Needs your OK</a>{{end}}
{{if .Can}}{{if .Versions}}{{if ne .Shown .Current}}<form method="post" action="/shared/{{.ID}}/version"><input type="hidden" name="version" value="{{.Shown}}"><button>Restore</button></form>{{end}}
{{if gt (len .Versions) 1}}<details><summary>Version {{.Shown}}</summary><nav>{{range .Versions}}<a href="?v={{.Version}}"{{if eq .Version $.Shown}} aria-current="true"{{end}}>{{.Version}} · {{.At.Format "2 Jan 15:04"}}</a>{{end}}</nav></details>{{end}}{{end}}
<a class="share" href="/files#shared">Share</a>{{end}}</header>
<iframe src="{{.At}}" sandbox="{{.Sandbox}}" title="{{.Title}}" referrerpolicy="no-referrer"></iframe>`))

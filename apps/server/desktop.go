package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"errors"
	"html/template"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"platform/db"
)

// The company's assistant on a person's own computer. A program there (a shell) opens our web, runs T3 Code beside it,
// and gets from here the same skills, rules and models as the person's environment, through the same limits.

// asking is a computer waiting for its owner to sign in with their own browser.
type asking struct {
	secret string
	user   int64
	until  time.Time
}

// ponytail: in memory and answered by asking again. With several servers it belongs in Postgres, and a shell that can
// listen on this computer should get the answer there instead, so nobody can be talked into approving another's.
var waitingComputers = struct {
	sync.Mutex
	all map[string]*asking
}{all: map[string]*asking{}}

func (a *App) desktopRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /desktop", a.desktopPage)
	m.HandleFunc("POST /desktop/ask", a.askDesktop)
	m.HandleFunc("GET /desktop/allow/{id}", a.allowPage)
	m.HandleFunc("POST /desktop/allow/{id}", a.signedIn(a.allowDesktop))
	m.HandleFunc("POST /desktop/session", a.desktopSession)
	m.HandleFunc("GET /company/computer", a.signedIn(a.computer))
	m.Handle("/computer/", http.StripPrefix("/computer", &ModelProxy{App: a, holder: a.computerHolder}))
	m.HandleFunc("GET /company/installers", a.signedIn(a.installers))
	m.HandleFunc("GET /company/installers/{name}", a.signedIn(a.installer))
	m.HandleFunc("GET /get", a.getPage)
}

//go:embed desktop.html
var desktopHTML []byte

// desktopPage is what a shell opens first: it signs in with the person's browser if needed, and goes on to the web.
func (a *App) desktopPage(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
	w.Write(desktopHTML)
}

func (a *App) askDesktop(w http.ResponseWriter, _ *http.Request) {
	id, secret := rand.Text(), rand.Text()
	waitingComputers.Lock()
	defer waitingComputers.Unlock()
	for old, one := range waitingComputers.all {
		if time.Now().After(one.until) {
			delete(waitingComputers.all, old)
		}
	}
	if len(waitingComputers.all) >= 1000 {
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}
	waitingComputers.all[id] = &asking{secret: secret, until: time.Now().Add(5 * time.Minute)}
	reply(w, map[string]string{"id": id, "secret": secret, "link": a.AppURL + "/desktop/allow/" + id})
}

var allowHTML = template.Must(template.New("").Parse(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>{{.Product}}</title><style>body{font:16px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;gap:12px}
button{font:inherit;padding:10px 22px;border-radius:99px;border:0;background:#111;color:#fff;cursor:pointer}</style>
<h1>Open {{.Product}} on this computer?</h1><p>Signed in as {{.Email}}. Only continue if you just opened the app.</p>
<div><button onclick="fetch(location.href,{method:'POST'}).then(r=>document.body.textContent=r.ok?'Done. You can go back to the app.':'This link is no longer valid.')">Continue</button></div>`))

func (a *App) allowPage(w http.ResponseWriter, r *http.Request) {
	user, ok := a.auth.User(r)
	if !ok {
		a.auth.Login(w, r)
		return
	}
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
	allowHTML.Execute(w, map[string]string{"Product": a.Product, "Email": user.Email})
}

func (a *App) allowDesktop(w http.ResponseWriter, r *http.Request, user db.User) error {
	waitingComputers.Lock()
	defer waitingComputers.Unlock()
	one := waitingComputers.all[r.PathValue("id")]
	if one == nil || time.Now().After(one.until) {
		return problem{http.StatusNotFound, "This link is no longer valid."}
	}
	one.user = user.ID
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) desktopSession(w http.ResponseWriter, r *http.Request) {
	answering(w, r, func() error {
		var body struct {
			ID, Secret string
			Name       string // what the computer calls itself. Older apps do not say
			Key        bool   // whether the app can keep one
		}
		if err := read(r, &body); err != nil {
			return err
		}
		waitingComputers.Lock()
		one := waitingComputers.all[body.ID]
		valid := one != nil && time.Now().Before(one.until) && subtle.ConstantTimeCompare([]byte(one.secret), []byte(body.Secret)) == 1
		var id int64
		if valid {
			if id = one.user; id != 0 {
				delete(waitingComputers.all, body.ID)
			}
		}
		waitingComputers.Unlock()
		if !valid {
			return problem{http.StatusNotFound, "Start again."}
		}
		if id == 0 {
			w.WriteHeader(http.StatusAccepted)
			return nil
		}
		token, key := rand.Text()+rand.Text(), ""
		if body.Key {
			key = "key_" + rand.Text() + rand.Text()
		}
		name := cmp.Or(computerTitle(body.Name), computerName(r.UserAgent()))
		if err := a.addComputer(r.Context(), id, token, key, name); err != nil {
			return err
		}
		http.SetCookie(w, a.auth.cookie(sessionCookie, token, sessionLength))
		return reply(w, map[string]string{"key": key})
	})
}

// catalogPath finds our folder, and not the same word inside an address or another path. In JSON, a letter before it may be
// the end of an escaped line break.
var catalogPath = regexp.MustCompile(`(^|[^\pL\pN_.~/-]|\\(?:[nrt]|u[0-9a-f]{4}))/catalog/`)

// computer is what an assistant on the person's own computer needs. The shell puts its own folders where {catalog} and
// {work} stand.
func (a *App) computer(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, cancel := context.WithTimeout(r.Context(), time.Minute)
	defer cancel()
	session, err := r.Cookie(sessionName(a.AppURL))
	if err != nil {
		return err
	}
	one, err := a.q.ComputerOf(ctx, hash(session.Value))
	if errors.Is(err, pgx.ErrNoRows) {
		return problem{http.StatusForbidden, "Only for the app."}
	} else if err != nil {
		return err
	}
	if err := a.envs.WriteCatalog(ctx, user.ID); err != nil {
		return err
	}
	here := strings.NewReplacer(ourAddress, a.AppURL+"/computer", workFolder, "{work}")
	root, files := a.envs.shared(user.ID, "catalog"), map[string]string{}
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		name, _ := filepath.Rel(root, path)
		if name == "programs" || name == "bin" { // made for the cloud's Linux, and too large for this answer
			return filepath.SkipDir
		}
		if d.IsDir() {
			return nil
		}
		if strings.HasPrefix(name, "skills/") && linked(path) {
			return nil // an attachment
		}
		content, err := os.ReadFile(path)
		files[name] = here.Replace(catalogPath.ReplaceAllString(string(content), "${1}{catalog}/"))
		return err
	})
	if err != nil {
		return err
	}
	var attached map[string]string // the app asks for each one that it does not have yet
	if err := json.Unmarshal([]byte(files[attachedList]), &attached); err != nil {
		return err
	}
	delete(files, attachedList)
	if err := withoutScreen(files); err != nil {
		return err
	}
	if err := withoutServer(files, botsServer); err != nil {
		return err
	}
	files["codex.toml"] = strings.ReplaceAll(strings.ReplaceAll(files["codex.toml"], here.Replace(catalogPath.ReplaceAllString(codexBots, "${1}{catalog}/")), ""), botsGive, quoted(botsHere))
	files["codex.toml"] = strings.ReplaceAll(files["codex.toml"], botsNever, neverHere)
	files["RULES.md"] = strings.ReplaceAll(files["RULES.md"], botsNever, neverHere)
	files["RULES.md"] = strings.ReplaceAll(files["RULES.md"], botsGive, botsHere)
	delete(files, filepath.Base(relayFile))
	files["RULES.md"] += "\nYou run on the person's own computer, with their files and programs. Their usual folders are ~/Desktop, ~/Documents and ~/Downloads. Say what you are going to change before you change it.\n"
	goals, err := a.q.GoalsOnComputer(ctx, db.GoalsOnComputerParams{AccountID: user.ID, Environment: r.URL.Query().Get("environment")})
	if err != nil {
		return err
	}
	files["RULES.md"] += goalRules(goals)
	var policy struct {
		Settings map[string]struct {
			Value  json.RawMessage
			Locked bool
		}
	}
	if err := json.Unmarshal([]byte(files["t3/policy.json"]), &policy); err != nil {
		return err
	}
	// The app keeps what it is not told, and these may name a model that the company has no more.
	settings := map[string]json.RawMessage{"defaultModelSelection": json.RawMessage("null"), "fallbackModelSelection": json.RawMessage("null")}
	// Apart, because an app up to 0.6.0 would put them over what the person chose each time it opens. It does not know these.
	defaults := map[string]json.RawMessage{}
	for name, s := range policy.Settings {
		if slices.Contains(labNames, name) && !s.Locked {
			defaults[name] = s.Value
		} else {
			settings[name] = s.Value
		}
	}
	// These are the person's own files: until they say otherwise, it asks when it is not sure.
	settings["defaultRuntimeMode"] = json.RawMessage(`"auto"`)
	return reply(w, map[string]any{"pass": a.computerPass(session.Value, one.KeyHash), "files": files, "attached": attached, "settings": settings, "defaults": defaults, "remote": one.Remote})
}

var neverHere = strings.ReplaceAll(botsNever, "ask_bots", "delegate_task")

var systems = map[string]string{".dmg": "Mac", ".pkg": "Mac", ".exe": "Windows", ".msi": "Windows", ".deb": "Linux", ".rpm": "Linux", ".AppImage": "Linux"}

type installer struct {
	Name   string `json:"name"`
	System string `json:"system"`
}

// offeredInstallers lists the app for each system, as the company put it in the folder.
func (a *App) offeredInstallers() ([]installer, error) {
	list := []installer{}
	if a.Installers == "" {
		return list, nil
	}
	files, err := os.ReadDir(a.Installers)
	for _, file := range files {
		if system := systems[filepath.Ext(file.Name())]; system != "" && !file.IsDir() {
			list = append(list, installer{file.Name(), system})
		}
	}
	return list, err
}

func (a *App) installers(w http.ResponseWriter, _ *http.Request, _ db.User) error {
	list, err := a.offeredInstallers()
	if err != nil {
		return err
	}
	return reply(w, list)
}

func (a *App) installer(w http.ResponseWriter, r *http.Request, _ db.User) error {
	name := r.PathValue("name")
	if a.Installers == "" || filepath.Base(name) != name || systems[filepath.Ext(name)] == "" {
		return problem{http.StatusNotFound, "There is no such app."}
	}
	w.Header().Set("Content-Disposition", "attachment")
	http.ServeFile(w, r, filepath.Join(a.Installers, name))
	return nil
}

var getHTML = template.Must(template.New("").Parse(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Get {{.Product}}</title><style>
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;display:grid;place-content:center;justify-items:center;min-height:95vh;margin:0;padding:0 1.5rem;text-align:center;gap:14px}
h1{margin:0}p{margin:0;opacity:.7}img{height:3rem;max-width:12rem;object-fit:contain;border-radius:8px}
a{color:inherit}.get{padding:11px 26px;border-radius:99px;background:CanvasText;color:Canvas;text-decoration:none}
nav{display:flex;gap:1rem;font-size:14px}code{font:inherit;font-weight:600;opacity:1;user-select:all}
</style>{{with .Company.Picture}}<img src="{{.}}" alt="">{{end}}
<h1>Get {{.Product}}</h1>
{{if .All}}{{range .Here}}<a class="get" href="/company/installers/{{.Name}}">Download for {{.System}}</a>{{end}}
<p>Then open it and write <code>{{.Address}}</code></p>
{{with .Others}}<nav>{{range .}}<a href="/company/installers/{{.Name}}">{{.System}}</a>{{end}}</nav>{{end}}
{{else}}<p>Ask your administrator for the app.</p>{{end}}`))

// getPage is what a person opens on another computer to get the app there.
func (a *App) getPage(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.auth.User(r); !ok {
		a.auth.Login(w, r)
		return
	}
	all, err := a.offeredInstallers()
	if err != nil {
		log.Println("installers:", err)
	}
	var here, others []installer
	for _, one := range all {
		if strings.HasPrefix(computerName(r.UserAgent()), one.System) {
			here = append(here, one)
		} else {
			others = append(others, one)
		}
	}
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
	getHTML.Execute(w, map[string]any{"Product": a.Product, "Company": a.company(r.Context()), "Address": strings.TrimPrefix(a.AppURL, "https://"),
		"All": all, "Here": here, "Others": others})
}

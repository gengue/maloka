package main

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"html/template"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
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
	m.HandleFunc("GET /company/computers", a.signedIn(a.computers))
	m.HandleFunc("DELETE /company/computers/{id}", a.signedIn(a.signOutComputer))
	m.HandleFunc("GET /company/admin/people/{person}/computers", a.admin(a.computers))
	m.HandleFunc("DELETE /company/admin/people/{person}/computers/{id}", a.admin(a.signOutComputer))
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
		var body struct{ ID, Secret string }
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
		token := rand.Text() + rand.Text()
		if err := a.q.CreateSession(r.Context(), db.CreateSessionParams{TokenHash: hash(token), UserID: id, ExpiresAt: time.Now().Add(sessionLength)}); err != nil {
			return err
		}
		name := computerName(r.UserAgent())
		if err := a.q.AddComputer(r.Context(), db.AddComputerParams{SessionHash: hash(token), Name: name, PassHash: hash(a.computerPass(token))}); err != nil {
			return err
		}
		if err := a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &id, Action: "sign-in on a computer", Target: name}); err != nil {
			return err
		}
		http.SetCookie(w, a.auth.cookie(sessionCookie, token, sessionLength))
		w.WriteHeader(http.StatusNoContent)
		return nil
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
	if _, err := a.q.ComputerOf(ctx, hash(session.Value)); errors.Is(err, pgx.ErrNoRows) {
		return problem{http.StatusForbidden, "Only for the app."}
	} else if err != nil {
		return err
	}
	if err := a.envs.WriteCatalog(ctx, user.ID); err != nil {
		return err
	}
	here := strings.NewReplacer("http://platform:8090", a.AppURL+"/computer", "/home/node/work", "{work}")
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
		content, err := os.ReadFile(path)
		files[name] = here.Replace(catalogPath.ReplaceAllString(string(content), "${1}{catalog}/"))
		return err
	})
	if err != nil {
		return err
	}
	if err := withoutScreen(files); err != nil {
		return err
	}
	files["RULES.md"] += "\nYou run on the person's own computer, with their files and programs. Their usual folders are ~/Desktop, ~/Documents and ~/Downloads. Say what you are going to change before you change it.\n"
	var policy struct {
		Settings map[string]struct{ Value json.RawMessage }
	}
	if err := json.Unmarshal([]byte(files["t3/policy.json"]), &policy); err != nil {
		return err
	}
	settings := map[string]json.RawMessage{}
	for name, s := range policy.Settings {
		settings[name] = s.Value
	}
	// These are the person's own files: until they say otherwise, it asks.
	settings["defaultRuntimeMode"] = json.RawMessage(`"approval-required"`)
	return reply(w, map[string]any{"pass": a.computerPass(session.Value), "files": files, "settings": settings})
}

// computerPass is what a computer uses in place of the real model key. It follows from its session, so it is the same each
// time the app opens, and only a hash of it is stored.
func (a *App) computerPass(session string) string {
	mac := hmac.New(sha256.New, []byte(a.Secret))
	mac.Write([]byte("computer:" + session))
	return "pc_" + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (a *App) computerHolder(ctx context.Context, pass string) (db.User, bool) {
	id, err := a.q.ComputerUsed(ctx, hash(pass))
	if err != nil {
		return db.User{}, false
	}
	user, err := a.q.User(ctx, id)
	return user, err == nil
}

// computerName is as much as a browser says of where it runs.
func computerName(agent string) string {
	for _, one := range [][2]string{{"Mac OS", "Mac"}, {"Windows", "Windows computer"}, {"Linux", "Linux computer"}} {
		if strings.Contains(agent, one[0]) {
			return one[1]
		}
	}
	return "Computer"
}

var systems = map[string]string{".dmg": "Mac", ".pkg": "Mac", ".exe": "Windows", ".msi": "Windows", ".deb": "Linux", ".rpm": "Linux", ".AppImage": "Linux"}

type installer struct {
	Name   string `json:"name"`
	System string `json:"system"`
}

// installers lists the app for each system, as the company put it in the folder.
func (a *App) installers(w http.ResponseWriter, _ *http.Request, _ db.User) error {
	list := []installer{}
	if a.Installers != "" {
		files, err := os.ReadDir(a.Installers)
		if err != nil {
			return err
		}
		for _, file := range files {
			if system := systems[filepath.Ext(file.Name())]; system != "" && !file.IsDir() {
				list = append(list, installer{file.Name(), system})
			}
		}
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

// computers are one's own, or for an administrator those of the person in the address.
func (a *App) computers(w http.ResponseWriter, r *http.Request, user db.User) error {
	list, err := a.q.Computers(r.Context(), ownerOf(r, user))
	if err != nil {
		return err
	}
	return reply(w, list)
}

func (a *App) signOutComputer(w http.ResponseWriter, r *http.Request, user db.User) error {
	one, err := a.q.Computer(r.Context(), db.ComputerParams{ID: pathID(r), UserID: ownerOf(r, user)})
	if err != nil {
		return err
	}
	// The computer and its pass go with the session.
	if err := a.q.DeleteSession(r.Context(), one.SessionHash); err != nil {
		return err
	}
	return a.noted(w, r, user, "sign out a computer", one.Name)
}

func ownerOf(r *http.Request, user db.User) int64 {
	if person := r.PathValue("person"); person != "" {
		id, _ := strconv.ParseInt(person, 10, 64)
		return id
	}
	return user.ID
}

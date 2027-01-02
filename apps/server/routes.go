package main

import (
	"bytes"
	"html"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
)

func (a *App) routes() http.Handler {
	m := http.NewServeMux()
	m.Handle("/", a.web())
	m.Handle("/company/", http.NotFoundHandler())
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {})
	m.HandleFunc("GET /login", a.auth.Login)
	m.HandleFunc("GET /callback", a.auth.Callback)
	a.desktopRoutes(m)
	a.computerRoutes(m)
	a.screenRoutes(m)
	a.workerRoutes(m)

	// T3 Code's own addresses, answered by the person's environment.
	for _, path := range t3Paths {
		m.HandleFunc(path, a.signedIn(a.toT3))
	}

	m.HandleFunc("GET /shared/{id}", a.openShared)
	m.HandleFunc("GET /shared/{id}/look", a.showLook)
	m.HandleFunc("GET /shared/{id}/{ticket}/{path...}", a.pageFile)
	m.HandleFunc("POST /shared/{id}/version", a.signedIn(a.usePageVersion))
	m.HandleFunc("POST /channels/{address}", a.hear)

	m.HandleFunc("GET /company/keys", a.account("editor", a.keys))
	m.HandleFunc("POST /company/keys", a.account("editor", body(a.addKey)))
	m.HandleFunc("DELETE /company/keys/{id}", a.account("editor", a.removeKey))
	m.HandleFunc("POST /v1/messages", a.byKey(body(a.sendMessage)))
	m.HandleFunc("GET /v1/chats/{id}", a.byKey(a.readChat))
	m.HandleFunc("POST /v1/chats/{id}/stop", a.byKey(a.stopChat))
	m.HandleFunc("GET /v1/bots", a.byKey(a.listBots))
	m.HandleFunc("GET /v1/files", a.byKey(a.listWork))
	m.HandleFunc("GET /v1/files/{path...}", a.byKey(a.readWork))
	m.HandleFunc("PUT /v1/files/{path...}", a.byKey(a.upload(true)))
	a.modelRoutes(m)
	m.Handle("/v1/", http.NotFoundHandler())

	m.HandleFunc("PUT /company/notices", a.account("viewer", body(a.setNotices)))
	m.HandleFunc("POST /company/feedback", a.account("viewer", a.giveFeedback))
	m.HandleFunc("GET /company/admin/feedback", a.admin(a.feedback))
	m.HandleFunc("PUT /company/admin/feedback/app", a.admin(body(a.chooseFeedbackApp)))
	m.HandleFunc("GET /company/admin/feedback/{id}/images/{n}", a.admin(a.feedbackImage))
	m.HandleFunc("POST /company/admin/feedback/{id}/send", a.admin(a.sendFeedback))
	m.HandleFunc("DELETE /company/admin/feedback/{id}", a.admin(a.finishFeedback))

	m.HandleFunc("POST /company/logout", func(w http.ResponseWriter, r *http.Request) {
		a.auth.Logout(w, r)
		a.reached.look(r.Context())
	})
	m.HandleFunc("GET /company/me", a.signedIn(a.me))
	m.HandleFunc("PATCH /company/me", a.signedIn(body(a.changeMe)))
	m.HandleFunc("PUT /company/me/background", a.signedIn(a.setBackgroundPhoto))
	m.HandleFunc("GET /company/me/background/{hash}", a.signedIn(a.backgroundPhoto))
	m.HandleFunc("GET /company/files", a.signedIn(a.companyFiles))
	m.HandleFunc("GET /company/files/{path...}", a.signedIn(a.openCompanyFile))
	m.HandleFunc("PUT /company/files/{path...}", a.editor(a.saveCompanyFile))
	m.HandleFunc("DELETE /company/files/{path...}", a.editor(a.removeCompanyFile))

	m.HandleFunc("GET /company/notes", a.signedIn(a.notes))
	m.HandleFunc("POST /company/notes", a.signedIn(body(a.writeNote)))
	m.HandleFunc("PUT /company/notes/{id}", a.signedIn(body(a.writeNote)))
	m.HandleFunc("DELETE /company/notes/{id}", a.signedIn(with(a.noteOf, a.deleteNote)))
	m.HandleFunc("POST /company/notes/{id}/undo", a.signedIn(with(a.noteOf, a.bringBack(true))))
	m.HandleFunc("POST /company/notes/{id}/restore", a.signedIn(with(a.noteOf, a.bringBack(false))))

	m.HandleFunc("GET /company/usage", a.account("viewer", a.ownUsage))
	m.HandleFunc("GET /company/room", a.account("viewer", a.ownRoom))
	m.HandleFunc("GET /company/export", a.account("editor", a.export))
	m.HandleFunc("PUT /company/work/{path...}", a.account("editor", a.upload(false)))
	m.HandleFunc("DELETE /company/work/{path...}", a.account("editor", a.removeWork))

	m.HandleFunc("GET /company/teams", a.signedIn(a.teams))
	m.HandleFunc("GET /company/teams/{id}", a.signedIn(with(a.runsTeam, a.team)))
	m.HandleFunc("PUT /company/teams/{id}/members", a.signedIn(with(a.runsTeam, a.setTeamMember)))
	m.HandleFunc("GET /company/teams/{id}/files", a.signedIn(with(a.inTeam, a.teamFiles)))
	m.HandleFunc("GET /company/teams/{id}/files/{path...}", a.signedIn(with(a.inTeam, a.openTeamFile)))
	m.HandleFunc("PUT /company/teams/{id}/files/{path...}", a.signedIn(with(a.inTeam, a.saveTeamFile)))
	m.HandleFunc("DELETE /company/teams/{id}/files/{path...}", a.signedIn(with(a.inTeam, a.removeTeamFile)))
	m.HandleFunc("POST /company/teams/{id}/restore", a.signedIn(with(a.inTeam, a.restoreTeamFile)))
	m.HandleFunc("GET /company/teams/{id}/repos", a.signedIn(with(a.inTeam, a.teamRepos)))
	m.HandleFunc("POST /company/teams/{id}/repos", a.signedIn(with(a.runsTeam, a.addTeamRepos)))
	m.HandleFunc("PATCH /company/teams/{id}/repos/{repo}", a.signedIn(with(a.runsTeam, a.markTeamRepo)))
	m.HandleFunc("DELETE /company/teams/{id}/repos/{repo}", a.signedIn(with(a.runsTeam, a.removeTeamRepo)))
	m.HandleFunc("GET /company/repos", a.signedIn(a.findRepos))
	m.HandleFunc("GET /company/colleagues", a.signedIn(a.colleagues))
	m.HandleFunc("POST /company/spaces", a.signedIn(body(a.createSpace)))
	m.HandleFunc("GET /company/spaces/{id}", a.signedIn(a.showSpace))
	m.HandleFunc("PATCH /company/spaces/{id}", a.signedIn(a.changeSpace))
	m.HandleFunc("DELETE /company/spaces/{id}", a.signedIn(a.deleteSpace))
	m.HandleFunc("PUT /company/spaces/{id}/members", a.signedIn(a.setMember))

	m.HandleFunc("GET /company/library", a.account("viewer", a.library))
	m.HandleFunc("GET /company/chats/bots", a.account("viewer", a.chatBots))
	m.HandleFunc("GET /company/shares", a.account("viewer", a.shares))
	m.HandleFunc("POST /company/shares", a.account("editor", a.share))
	m.HandleFunc("PATCH /company/shares/{id}", a.account("editor", body(a.changeShare)))
	m.HandleFunc("DELETE /company/shares/{id}", a.account("editor", a.unshare))

	m.HandleFunc("GET /company/programs/{id}", a.account("viewer", with(a.ownProgram, a.showProgram)))
	m.HandleFunc("PATCH /company/programs/{id}", a.account("editor", with(a.ownProgram, a.changeProgram)))
	m.HandleFunc("GET /company/admin/programs", a.admin(a.allPrograms))
	m.HandleFunc("PATCH /company/admin/programs/{id}", a.admin(a.manageProgram))
	m.HandleFunc("DELETE /company/admin/programs/{id}", a.admin(a.manageProgram))

	m.HandleFunc("GET /connected", a.signedIn(a.connected))
	m.HandleFunc("GET "+aboutUs, a.whoWeAre)
	m.HandleFunc("POST /hooks/{address}", a.called)
	m.HandleFunc("GET /company/apps", a.signedIn(a.apps))
	m.HandleFunc("POST /company/apps", a.signedIn(a.connectApp))
	m.HandleFunc("DELETE /company/apps", a.signedIn(a.disconnectApps))
	m.HandleFunc("GET /company/automations", a.account("viewer", a.automations))
	m.HandleFunc("PUT /company/automations/{task}", a.account("editor", a.copyAutomation))
	m.HandleFunc("DELETE /company/automations/{task}", a.account("editor", a.forgetAutomation))
	m.HandleFunc("GET /company/hooks", a.account("editor", a.hooks))
	m.HandleFunc("POST /company/hooks", a.account("editor", body(a.addHook)))
	m.HandleFunc("DELETE /company/hooks/{id}", a.account("editor", a.removeHook))
	m.HandleFunc("GET /company/mail", a.account("viewer", a.mailHooks))
	m.HandleFunc("GET /company/mail/address", a.account("editor", a.mailAddress))
	m.HandleFunc("POST /company/mail", a.account("editor", body(a.saveMailHook)))
	m.HandleFunc("PUT /company/mail/{id}", a.account("editor", body(a.saveMailHook)))
	m.HandleFunc("PUT /company/mail/{id}/on", a.account("editor", body(a.turnMailHook)))
	m.HandleFunc("GET /company/admin/connectors/known", a.admin(a.knownConnectors))
	m.HandleFunc("POST /company/admin/connectors/read", a.admin(body(a.readConnector)))
	m.HandleFunc("GET /company/connectors", a.account("viewer", a.myConnectors))
	m.HandleFunc("GET /company/connectors/{id}/sign-in", func(w http.ResponseWriter, r *http.Request) {
		if _, ok := a.auth.User(r); !ok { // opened from the desktop app or a phone: sign in first, then come back here
			a.auth.Login(w, r)
			return
		}
		a.account("editor", with(a.signInOf, a.signInTo))(w, r)
	})
	m.HandleFunc("PUT /company/connectors/{id}/key", a.account("editor", with(a.connectorOf, a.giveKey)))
	m.HandleFunc("DELETE /company/connectors/{id}/key", a.account("editor", with(a.signInOf, a.disconnect)))
	m.HandleFunc("POST /company/connectors", a.account("editor", a.addConnector(true)))
	m.HandleFunc("DELETE /company/connectors/{id}", a.account("editor", a.removeConnector(true)))
	m.HandleFunc("GET /company/admin/connectors", a.admin(a.connectors))
	m.HandleFunc("POST /company/admin/connectors", a.admin(a.addConnector(false)))
	m.HandleFunc("DELETE /company/admin/connectors/{id}", a.admin(a.removeConnector(false)))

	m.HandleFunc("POST /company/admin/tools/read", a.admin(a.readTool))
	m.HandleFunc("POST /company/admin/tools", a.admin(a.addTool))
	m.HandleFunc("PUT /company/admin/tools/{id}", a.admin(a.changeTool))
	m.HandleFunc("PUT /company/admin/tools/{id}/source", a.admin(body(a.sourceTool)))
	m.HandleFunc("POST /company/admin/tools/{id}/update", a.admin(a.updateTool))

	m.HandleFunc("GET /company/admin/listening", a.admin(a.listening.list))
	m.HandleFunc("GET /company/admin/listening/open", a.admin(a.listening.open))
	m.HandleFunc("PUT /company/admin/listening", a.admin(body(a.listening.choose)))
	m.HandleFunc("POST /company/admin/listening/read", a.admin(a.listening.readNow))
	m.HandleFunc("GET /company/admin/listening/removed", a.admin(a.listening.removed))
	m.HandleFunc("DELETE /company/admin/listening/{id}/notes", a.admin(a.listening.removeNotes))
	m.HandleFunc("GET /company/admin/channels", a.admin(a.channels))
	m.HandleFunc("POST /company/admin/channels", a.admin(a.addChannel))
	m.HandleFunc("DELETE /company/admin/channels/{id}", a.admin(a.removeChannel))

	m.HandleFunc("GET /company/catalog", a.account("viewer", a.listCatalog))
	m.HandleFunc("POST /company/catalog", a.signedIn(body(a.propose)))
	m.HandleFunc("POST /company/attached", a.signedIn(a.attach))
	m.HandleFunc("GET /company/attached/{hash}", a.signedIn(a.openAttached))
	m.HandleFunc("POST /company/catalog/found", a.signedIn(a.findSkills))
	m.HandleFunc("POST /company/catalog/draft", a.signedIn(body(a.draftBot)))
	m.HandleFunc("POST /company/catalog/draft/skill", a.account("editor", body(a.draftSkill)))
	m.HandleFunc("POST /company/catalog/draft/improvement", a.account("editor", body(a.improveBot)))
	m.HandleFunc("GET /company/catalog/{id}", a.account("viewer", a.catalogItem))
	m.HandleFunc("GET /company/catalog/{id}/people", a.signedIn(with(a.ownItem, a.itemPeople)))
	m.HandleFunc("PUT /company/catalog/{id}/people", a.signedIn(with(a.ownItem, a.setItemPeople)))
	m.HandleFunc("POST /company/catalog/{id}/propose", a.signedIn(with(a.ownItem, a.proposePrivate)))
	m.HandleFunc("POST /company/main", a.account("editor", a.openMain))
	m.HandleFunc("GET /company/projects", a.account("viewer", a.projects))
	m.HandleFunc("POST /company/projects", a.account("editor", body(a.makeProject)))
	m.HandleFunc("GET /company/projects/repos", a.account("editor", a.findRepos))
	m.HandleFunc("PATCH /company/projects/{id}", a.account("editor", body(a.changeProject)))
	m.HandleFunc("PUT /company/projects/{id}/computer", a.account("editor", body(a.saveComputerProject)))
	m.HandleFunc("DELETE /company/projects/{id}/computer", a.account("editor", a.forgetComputerProject))
	m.HandleFunc("PUT /company/projects/{id}/archived", a.account("editor", body(a.archiveProject)))
	m.HandleFunc("GET /company/catalog/{id}/history", a.signedIn(a.history))
	m.HandleFunc("DELETE /company/catalog/{id}", a.signedIn(a.withdraw))
	m.HandleFunc("PATCH /company/catalog/{id}", a.signedIn(body(a.markItem)))
	m.HandleFunc("PUT /company/catalog/{id}/mine", a.account("editor", a.choose(true)))
	m.HandleFunc("DELETE /company/catalog/{id}/mine", a.account("editor", a.choose(false)))
	m.HandleFunc("PUT /company/catalog/{id}/pin", a.account("viewer", a.pin(true)))
	m.HandleFunc("DELETE /company/catalog/{id}/pin", a.account("viewer", a.pin(false)))
	m.HandleFunc("POST /company/revisions/{id}/publish", a.signedIn(with(a.toDecide, a.publishRevision)))
	m.HandleFunc("POST /company/revisions/{id}/reject", a.signedIn(with(a.toDecide, a.rejectRevision)))

	m.HandleFunc("GET /company/admin/people", a.admin(a.people))
	m.HandleFunc("POST /company/admin/people", a.admin(body(a.addPeople)))
	m.HandleFunc("PATCH /company/admin/people", a.admin(body(a.changePeople)))
	m.HandleFunc("PATCH /company/admin/people/{id}", a.admin(body(a.changePerson)))
	m.HandleFunc("POST /company/admin/people/{id}/stop", a.admin(a.stopPerson))
	m.HandleFunc("DELETE /company/admin/people/{id}/data", a.owner(a.deleteData))
	m.HandleFunc("GET /company/admin/models", a.admin(a.offeredModels))
	m.HandleFunc("POST /company/admin/provider", a.admin(a.lookAtProvider))
	m.HandleFunc("PUT /company/admin/provider", a.admin(a.changeProvider))
	m.HandleFunc("GET /company/admin/settings", a.admin(a.settings))
	m.HandleFunc("PUT /company/admin/settings", a.editor(body(a.changeSettings)))
	m.HandleFunc("POST /company/admin/groups", a.admin(body(a.addGroup)))
	m.HandleFunc("PATCH /company/admin/groups/{id}", a.admin(body(a.changeGroup)))
	m.HandleFunc("DELETE /company/admin/groups/{id}", a.admin(a.removeGroup))
	m.HandleFunc("PUT /company/admin/limits", a.admin(body(a.setLimit)))
	m.HandleFunc("GET /company/admin/usage", a.admin(a.usage))
	m.HandleFunc("GET /company/admin/server", a.admin(a.server))
	m.HandleFunc("PUT /company/admin/sizes", a.admin(a.setSizes))
	m.HandleFunc("POST /company/admin/backup", a.admin(a.backUpNow))
	m.HandleFunc("GET /company/admin/audit", a.admin(a.auditLog))

	// Refuses changes asked for by pages of other sites.
	return a.withApps(http.NewCrossOriginProtection().Handler(m))
}

// web serves our build of T3 Code's web. Its pages are decided in the browser, so any other address gets index.html.
func (a *App) web() http.Handler {
	files := os.DirFS(a.WebDir)
	static := http.FileServerFS(files)
	named := map[string][]byte{} // the two files that carry the product's name
	for _, name := range []string{"index.html", "manifest.webmanifest"} {
		text, err := fs.ReadFile(files, name)
		if err != nil {
			log.Fatalf("WEB_DIR: %v", err)
		}
		named[name] = bytes.ReplaceAll(text, []byte("T3 Code"), []byte(html.EscapeString(a.Product)))
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		info, err := fs.Stat(files, name)
		if err != nil || info.IsDir() {
			if strings.HasPrefix(name, "assets/") {
				http.NotFound(w, r)
				return
			}
			name = "index.html"
		}
		if name == "index.html" {
			if _, ok := a.auth.Stay(w, r); !ok {
				a.auth.Login(w, r)
				return
			}
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// Nobody may put the app in a frame: one click in it can approve what an agent asks.
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Type", mime.TypeByExtension(path.Ext(name)))
		if text, ok := named[name]; ok {
			w.Write(text)
			return
		}
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		if _, err := fs.Stat(files, name+".gz"); err == nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") && r.Header.Get("Range") == "" {
			w.Header().Set("Content-Encoding", "gzip")
			w.Header().Set("Vary", "Accept-Encoding")
			name += ".gz"
		}
		r.URL.Path = "/" + name
		static.ServeHTTP(w, r)
	})
}

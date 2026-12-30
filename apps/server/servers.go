package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/tunnel"

	"github.com/coder/websocket"
)

// The servers where assistants run. The platform's own is always there. Each of the others has a worker that calls us, and
// we use its Docker through that connection as we use ours. Someone's assistant and files stay on one server: a new person
// goes to the one with the most room, and only an administrator moves them (move.go). Apps are all on our own.

const (
	ownServer = 1
	// What an assistant counts for when choosing a server, in GB. They seldom use all that they may: one that waits takes a
	// quarter of the first, and one that builds takes more than the second for a while.
	normalCounts, powerCounts = 1, 4
	usable                    = 0.8 // of a server's memory
)

var (
	errServerAway = problem{http.StatusServiceUnavailable, "The server of your assistant does not answer. Try again in a few minutes."}
	errRecovering = errors.New("Its people are being brought back from the copies.")
	errNoServer   = problem{http.StatusServiceUnavailable, "There is no server for new assistants. Tell an administrator."}
)

type Server struct {
	id       int64
	docker   *docker.Client
	shelf    shelf
	volume   string // with the shared folder
	capacity capacity
	joining  sync.Mutex
	copying  sync.Mutex   // held while someone is paused for a copy, and while what is left of one is taken away
	behind   atomic.Bool  // it lacks something of the company's folder
	givenUp  atomic.Int64 // how many of its people are being brought back from the copies
	rounds   atomic.Int64 // how often that began

	mu      sync.Mutex
	link    *tunnel.Link // none on our own
	at      serverState  // as it was when it connected
	ready   bool
	problem string // why it is connected and not ready
}

// server gives one of the others. It is made the first time, connected or not.
func (e *Environments) server(id int64) *Server {
	if id == 0 || id == ownServer {
		return e.own
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.others[id] == nil {
		s := &Server{id: id, volume: e.Prefix + "-shared"}
		s.docker = &docker.Client{HTTP: &http.Client{Transport: s.way(toDocker)}}
		s.shelf = remoteShelf{&http.Client{Transport: s.way(toShelf)}}
		e.others[id] = s
	}
	return e.others[id]
}

// on is the server of someone's environment. Our own while they have none.
func (e *Environments) on(id int64) *Server { return e.server(e.of(id).server.Load()) }

func (s *Server) way(name string) *http.Transport {
	return &http.Transport{IdleConnTimeout: 30 * time.Second, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return s.dial(ctx, name) }}
}

func (s *Server) dial(ctx context.Context, name string) (net.Conn, error) {
	link := s.linked()
	if link == nil {
		return nil, &net.OpError{Op: "dial", Net: "tunnel", Err: errServerAway}
	}
	return link.Dial(ctx, name)
}

func (s *Server) linked() *tunnel.Link {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.link
}

func (s *Server) isReady() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ready
}

// giveUp keeps a server that does not answer from being used again until its people are elsewhere. What it still runs of
// theirs would be a second copy.
func (s *Server) giveUp() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ready {
		return false
	}
	s.givenUp.Add(1)
	s.rounds.Add(1)
	return true
}

// known is how it was when it connected, for what does not change.
func (s *Server) known() serverState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.at
}

func (s *Server) self() string { return s.known().Self }

func (s *Server) now(ctx context.Context) serverState {
	now, err := s.shelf.state(ctx)
	if err != nil {
		log.Printf("server %d: %v", s.id, err)
	}
	return now
}

// receives gives a folder to a server that is not ours. One that is not connected gets it when it is.
func (s *Server) receives(ctx context.Context, dir, folder string) error {
	far, ok := s.shelf.(remoteShelf)
	if !ok {
		return nil
	}
	if s.linked() == nil {
		return nil
	}
	return far.send(ctx, dir, folder)
}

// connected are the servers that can be used now, our own first.
func (e *Environments) connected() []*Server {
	list := []*Server{e.own}
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, s := range e.others {
		if s.isReady() {
			list = append(list, s)
		}
	}
	return list
}

// dial reaches an address of an environment, wherever it is.
func (e *Environments) dial(ctx context.Context, network, address string) (net.Conn, error) {
	if to, err := netip.ParseAddrPort(address); err == nil {
		if id, ok := e.holderOf(to.Addr()); ok {
			if s := e.on(id); s != e.own {
				ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
				defer cancel()
				return s.dial(ctx, address)
			}
		}
	}
	return (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, network, address)
}

// learnPlaces reads who is where, when we start.
func (e *Environments) learnPlaces(ctx context.Context) error {
	list, err := e.q.Placed(ctx)
	for _, one := range list {
		e.of(one.UserID).server.Store(one.ServerID)
	}
	return err
}

// settle chooses the server of someone who has none yet.
func (e *Environments) settle(ctx context.Context, id int64) error {
	env := e.of(id)
	if env.server.Load() != 0 {
		return nil
	}
	e.placing.Lock() // so that each one counts for the next
	defer e.placing.Unlock()
	to, err := e.roomiest(ctx, id, 0)
	if err != nil {
		return err
	}
	at, err := e.q.PlaceEnvironment(ctx, db.PlaceEnvironmentParams{UserID: id, ServerID: &to})
	if err == nil {
		env.server.Store(at)
	}
	return err
}

// roomiest is the best server for someone, other than one.
func (e *Environments) roomiest(ctx context.Context, id, except int64) (int64, error) {
	servers, err := e.q.Servers(ctx)
	if err != nil {
		return 0, err
	}
	teams, err := e.q.UserGroups(ctx, id)
	if err != nil {
		return 0, err
	}
	power, err := e.q.PowerUserIDs(ctx)
	if err != nil {
		return 0, err
	}
	var could []choice
	for _, one := range servers {
		s := e.server(one.ID)
		ours := one.GroupID != nil && slices.ContainsFunc(teams, func(g db.UserGroupsRow) bool { return g.ID == *one.GroupID })
		if one.ID == except || one.Paused || !s.isReady() || one.GroupID != nil && !ours {
			continue
		}
		could = append(could, choice{one.ID, ours, weighs(one), roomFor(s.known().Memory)})
	}
	adds := normalCounts
	if slices.Contains(power, id) {
		adds = powerCounts
	}
	if best, ok := leastFull(could, adds); ok {
		return best, nil
	}
	return 0, errNoServer
}

type choice struct {
	id   int64
	ours bool // it is only for a team of theirs
	used int
	room int
}

// leastFull is the one that would be the least full. One for their team goes before those for everyone.
func leastFull(could []choice, adds int) (int64, bool) {
	if len(could) == 0 {
		return 0, false
	}
	full := func(c choice) float64 { return float64(c.used+adds) / float64(c.room) }
	return slices.MinFunc(could, func(a, b choice) int {
		if a.ours != b.ours {
			return map[bool]int{true: -1, false: 1}[a.ours]
		}
		return cmp.Or(cmp.Compare(full(a), full(b)), cmp.Compare(a.id, b.id))
	}).id, true
}

func weighs(s db.ServersRow) int {
	return int(s.People-s.Powerful)*normalCounts + int(s.Powerful)*powerCounts
}

func roomFor(memory room) int { return max(int(usable*float64(memory.Total)/(1<<30)), 1) }

// ---- A worker that connects ----

func (a *App) workerRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /company/worker", a.workerJoins)
	m.HandleFunc("GET /company/worker/join/{code}", a.joinScript)
	m.HandleFunc("POST /company/worker/token", a.workerToken)
	m.HandleFunc("GET /company/worker/image", a.workerImage)
	m.HandleFunc("GET /company/admin/servers", a.admin(a.servers))
	m.HandleFunc("POST /company/admin/servers", a.admin(a.addServer))
	m.HandleFunc("PATCH /company/admin/servers/{id}", a.admin(a.changeServer))
	m.HandleFunc("DELETE /company/admin/servers/{id}", a.admin(a.removeServer))
	m.HandleFunc("POST /company/admin/servers/{id}/command", a.admin(a.serverCommand))
	m.HandleFunc("POST /company/admin/servers/{id}/empty", a.admin(a.emptyServer))
	m.HandleFunc("POST /company/admin/servers/{id}/recover", a.admin(a.recoverServer))
	m.HandleFunc("POST /company/admin/people/{id}/move", a.admin(a.movePerson))
	m.HandleFunc("DELETE /company/admin/people/{id}/move", a.admin(a.stayPerson))
}

func (a *App) workerOf(w http.ResponseWriter, r *http.Request) (int64, bool) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if ok && token != "" {
		if id, err := a.q.ServerByToken(r.Context(), hash(token)); err == nil {
			return id, true
		}
	}
	http.Error(w, "This server is not known.", http.StatusUnauthorized)
	return 0, false
}

func (a *App) workerJoins(w http.ResponseWriter, r *http.Request) {
	id, ok := a.workerOf(w, r)
	if !ok {
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	conn.SetReadLimit(-1)
	link, err := tunnel.Over(websocket.NetConn(context.Background(), conn, websocket.MessageBinary), false)
	if err != nil {
		return
	}
	defer link.Close()
	s := a.envs.server(id)
	s.mu.Lock()
	old := s.link
	s.link, s.ready, s.problem = link, false, ""
	s.mu.Unlock()
	if old != nil {
		old.Close()
	}
	log.Printf("server %d connected", id)
	go a.getReady(s, link, r.Header.Get("X-Worker"))
	link.Serve(func(name string) (func(net.Conn), error) { return a.arrives(s, name) })
	s.mu.Lock()
	if s.link == link {
		s.link, s.ready = nil, false
		log.Printf("server %d is not connected any more", id)
	}
	s.mu.Unlock()
}

// getReady gives a server what assistants need before anyone uses it.
func (a *App) getReady(s *Server, link *tunnel.Link, version string) {
	s.mu.Lock()
	round, givenUp := s.rounds.Load(), s.givenUp.Load() > 0
	s.mu.Unlock()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		select {
		case <-link.Done():
			cancel()
		case <-ctx.Done():
		}
	}()
	err := func() error {
		if version != workerVersion {
			return errors.New("It runs an older version. Connect it again.")
		}
		if givenUp {
			return errRecovering
		}
		now, err := s.shelf.state(ctx)
		if err != nil {
			return err
		}
		if now.Arch != a.envs.own.known().Arch {
			return fmt.Errorf("Its processor is %s, and this one needs to be %s.", now.Arch, a.envs.own.known().Arch)
		}
		s.mu.Lock()
		s.at = now
		s.mu.Unlock()
		if a.Runtime != "" {
			var has struct{ Runtimes map[string]any }
			if err := s.docker.Do(ctx, "GET", "/info", nil, &has); err != nil {
				return err
			}
			if has.Runtimes[a.Runtime] == nil {
				return fmt.Errorf("It lacks %s, which this installation uses.", a.Runtime)
			}
		}
		for _, image := range a.Images {
			if err := a.envs.sendImages(ctx, s, image, image+screenImage); err != nil {
				return err
			}
		}
		return a.envs.catchUp(ctx, s)
	}()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.link != link {
		return
	}
	if err == nil && (s.givenUp.Load() > 0 || s.rounds.Load() != round) {
		err = errRecovering
	}
	if err != nil {
		log.Printf("server %d: %v", s.id, err)
		s.problem = err.Error()
		// Whatever failed may work later. The worker calls again by itself.
		if version == workerVersion {
			time.AfterFunc(time.Minute, func() { link.Close() })
		}
		return
	}
	s.ready = true
	log.Printf("server %d is ready", s.id)
}

// catchUp brings a server what changed while it was not connected.
func (e *Environments) catchUp(ctx context.Context, s *Server) error {
	if err := e.sendCompany(ctx, s); err != nil {
		return err
	}
	if err := e.tidyServer(ctx, s); err != nil {
		return err
	}
	for _, id := range e.strays(ctx, s) { // they were brought back from the copies while it was away
		if err := e.takeAway(ctx, s, id, false); err != nil {
			return err
		}
	}
	on, err := e.running(ctx, s, "environment")
	if err != nil {
		return err
	}
	for id := range on {
		if err := e.connectNetwork(ctx, id); err != nil { // another worker than before has to join it
			log.Printf("environment %d: %v", id, err)
		}
		if err := e.WriteCatalog(ctx, id); err != nil {
			log.Printf("environment %d: %v", id, err)
		}
	}
	return nil
}

// sendImages gives a server those of these images that it lacks and we have. They go in one export, because Docker puts every
// layer in each and they share most. Docker refuses the whole export if we lack one of the names.
func (e *Environments) sendImages(ctx context.Context, s *Server, names ...string) error {
	var missing []string
	for _, name := range names {
		if there, err := s.hasImage(ctx, name); err != nil {
			return err
		} else if there {
			continue
		}
		if here, err := e.own.hasImage(ctx, name); err != nil {
			return err
		} else if here {
			missing = append(missing, name)
		}
	}
	if len(missing) == 0 {
		return nil
	}
	log.Printf("server %d: sending %s", s.id, strings.Join(missing, " and "))
	images, err := e.own.docker.Open(ctx, "GET", "/images/get?"+url.Values{"names": missing}.Encode(), nil)
	if err != nil {
		return err
	}
	defer images.Close()
	if err := s.docker.Do(ctx, "POST", "/images/load?quiet=1", images, new(any)); err != nil {
		return err
	}
	for _, name := range missing {
		if there, err := s.hasImage(ctx, name); err != nil || !there {
			return errors.Join(err, errors.New("the image did not arrive"))
		}
	}
	return nil
}

func (s *Server) hasImage(ctx context.Context, name string) (bool, error) {
	err := s.docker.Do(ctx, "GET", "/images/"+name+"/json", nil, nil)
	if docker.Missing(err) {
		return false, nil
	}
	return err == nil, err
}

func (e *Environments) sendCompany(ctx context.Context, s *Server) error {
	e.folder.Lock()
	defer e.folder.Unlock()
	err := s.receives(ctx, e.SharedDir, "company")
	s.behind.Store(err != nil)
	return err
}

// strays are those with a container on a server where they are not.
func (e *Environments) strays(ctx context.Context, s *Server) []int64 {
	var list []struct{ Names []string }
	if err := s.docker.Do(ctx, "GET", strings.Replace(e.listing("environment"), "?", "?all=1&", 1), nil, &list); err != nil {
		log.Printf("server %d: %v", s.id, err)
	}
	var ids []int64
	for _, c := range list {
		if id, ok := idIn(c.Names); ok && e.on(id) != s {
			ids = append(ids, id)
		}
	}
	return ids
}

// ---- What environments elsewhere ask of us ----

// fromServer is in the context of a request that came through a server's connection.
type fromServer struct{}

// arrival is such a connection. It has the address of the environment that opened it, there.
type arrival struct {
	net.Conn
	from   net.Addr
	server int64
}

func (c arrival) RemoteAddr() net.Addr { return c.from }

func (a *App) arrives(s *Server, name string) (func(net.Conn), error) {
	port, from, _ := strings.Cut(name, " ")
	at, err := netip.ParseAddrPort(from)
	queue := map[string]*tunnel.Queue{"8090": a.modelCalls, "8091": a.wayOut}[port]
	if err != nil || queue == nil || s.givenUp.Load() > 0 {
		return nil, errors.New("not allowed")
	}
	return func(conn net.Conn) { queue.Add(arrival{conn, net.TCPAddrFromAddrPort(at), s.id}) }, nil
}

func rememberServer(ctx context.Context, conn net.Conn) context.Context {
	if c, ok := conn.(arrival); ok {
		return context.WithValue(ctx, fromServer{}, c.server)
	}
	return ctx
}

// livesThere says whether a request can be from this person. A server only speaks for those who are on it, whatever pass it
// shows: if someone takes hold of it, the others are safe.
func (e *Environments) livesThere(ctx context.Context, id int64) bool {
	server, far := ctx.Value(fromServer{}).(int64)
	return !far || e.of(id).server.Load() == server
}

// ---- Connecting one ----

func (a *App) joinScript(w http.ResponseWriter, r *http.Request) {
	var own struct{ Config struct{ Image string } }
	if err := a.envs.own.docker.Do(r.Context(), "GET", "/containers/"+a.envs.own.self()+"/json", nil, &own); err != nil {
		http.Error(w, "Try again.", http.StatusInternalServerError)
		log.Println("worker:", err)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprint(w, joinScript(a.AppURL, r.PathValue("code"), a.Prefix, a.Subnet, a.envs.own.known().Arch, own.Config.Image))
}

func (a *App) workerToken(w http.ResponseWriter, r *http.Request) {
	token := rand.Text() + rand.Text()
	id, err := a.q.RedeemServerCode(r.Context(), db.RedeemServerCodeParams{Code: hash(r.Header.Get("X-Code")), Token: hash(token)})
	if err != nil {
		http.Error(w, "This command is no longer valid.", http.StatusUnauthorized)
		return
	}
	log.Printf("server %d has a new pass", id)
	fmt.Fprint(w, token)
}

func (a *App) workerImage(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.workerOf(w, r); !ok {
		return
	}
	var own struct{ Config struct{ Image string } }
	err := a.envs.own.docker.Do(r.Context(), "GET", "/containers/"+a.envs.own.self()+"/json", nil, &own)
	if err == nil {
		var image io.ReadCloser
		if image, err = a.envs.own.docker.Open(r.Context(), "GET", "/images/"+own.Config.Image+"/get", nil); err == nil {
			defer image.Close()
			_, err = io.Copy(w, image)
		}
	}
	if err != nil {
		log.Println("worker:", err)
		panic(http.ErrAbortHandler) // half an image must not look like a whole one
	}
}

// ---- For administrators ----

type serverView struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	GroupID *int64 `json:"groupId"`
	Paused  bool   `json:"paused"`
	State   string `json:"state"` // "on", "preparing", "away" or "new"
	Problem string `json:"problem"`
	People  int64  `json:"people"`
	Used    int    `json:"used"` // of Room, by what each one counts for
	Room    int    `json:"room"`
	Memory  room   `json:"memory"`
	Disk    room   `json:"disk"`
	CPUs    int    `json:"cpus"`
}

func (a *App) servers(w http.ResponseWriter, r *http.Request, _ db.User) error {
	ctx := r.Context()
	rows, err := a.q.Servers(ctx)
	if err != nil {
		return err
	}
	list := make([]serverView, len(rows))
	var asking sync.WaitGroup
	for i, row := range rows {
		s := a.envs.server(row.ID)
		s.mu.Lock()
		linked, ready, wrong, at := s.link != nil, s.ready, s.problem, s.at
		s.mu.Unlock()
		view := serverView{ID: row.ID, Name: row.Name, GroupID: row.GroupID, Paused: row.Paused, Problem: wrong, People: row.People,
			Used: weighs(row), Memory: at.Memory, Disk: at.Disk, CPUs: at.CPUs, State: "away"}
		switch {
		case ready:
			view.State = "on"
		case linked:
			view.State = "preparing"
		case len(row.Token) == 0:
			view.State = "new"
		}
		if at.Memory.Total > 0 {
			view.Room = roomFor(at.Memory)
		}
		list[i] = view
		if ready {
			asking.Go(func() {
				if now, err := s.shelf.state(ctx); err == nil {
					list[i].Memory, list[i].Disk = now.Memory, now.Disk
				}
			})
		}
	}
	asking.Wait()
	return reply(w, list)
}

type serverChange struct {
	Name    string
	GroupID *int64
	Paused  bool
}

func (c *serverChange) check() error {
	if c.Name = strings.TrimSpace(c.Name); c.Name == "" || utf8.RuneCountInString(c.Name) > 60 {
		return problem{http.StatusBadRequest, "The server needs a name."}
	}
	return nil
}

func (a *App) addServer(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in serverChange
	if err := read(r, &in); err != nil {
		return err
	}
	if err := in.check(); err != nil {
		return err
	}
	id, err := a.q.CreateServer(r.Context(), db.CreateServerParams{Name: in.Name, GroupID: in.GroupID})
	if err != nil {
		return noSuchTeam(nameTaken(err))
	}
	return a.giveCommand(w, r, actor, id, "add server", in.Name)
}

// serverCommand gives a new one, also for a server that has to be connected again: its people and their files stay there.
func (a *App) serverCommand(w http.ResponseWriter, r *http.Request, actor db.User) error {
	name, err := a.serverName(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	return a.giveCommand(w, r, actor, pathID(r), "connect server", name)
}

func (a *App) giveCommand(w http.ResponseWriter, r *http.Request, actor db.User, id int64, action, name string) error {
	code := rand.Text() + rand.Text()
	if n, err := a.q.GiveServerCode(r.Context(), db.GiveServerCodeParams{ID: id, Code: hash(code)}); err != nil {
		return err
	} else if n == 0 {
		return problem{http.StatusBadRequest, "This is the server of the platform itself."}
	}
	if err := a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &actor.ID, Action: action, Target: name}); err != nil {
		return err
	}
	return reply(w, map[string]any{"id": id, "command": "curl -fsSL " + a.AppURL + "/company/worker/join/" + code + " | sudo sh"})
}

func (a *App) serverName(ctx context.Context, id int64) (string, error) {
	list, err := a.q.Servers(ctx)
	if err != nil {
		return "", err
	}
	for _, one := range list {
		if one.ID == id {
			return one.Name, nil
		}
	}
	return "", problem{http.StatusNotFound, "There is no such server."}
}

func (a *App) changeServer(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in serverChange
	if err := read(r, &in); err != nil {
		return err
	}
	if err := in.check(); err != nil {
		return err
	}
	n, err := a.q.ChangeServer(r.Context(), db.ChangeServerParams{ID: pathID(r), Name: in.Name, GroupID: in.GroupID, Paused: in.Paused})
	if err != nil {
		return noSuchTeam(nameTaken(err))
	}
	if n == 0 {
		return problem{http.StatusNotFound, "There is no such server."}
	}
	return a.noted(w, r, actor, "change server", in.Name)
}

func (a *App) removeServer(w http.ResponseWriter, r *http.Request, actor db.User) error {
	id := pathID(r)
	name, err := a.serverName(r.Context(), id)
	if err != nil {
		return err
	}
	a.envs.placing.Lock() // nobody arrives meanwhile
	defer a.envs.placing.Unlock()
	if n, err := a.q.DeleteServer(r.Context(), id); err != nil {
		if strings.Contains(err.Error(), "23503") {
			return problem{http.StatusConflict, "There are people on it. Move them first."}
		}
		return err
	} else if n == 0 {
		return problem{http.StatusBadRequest, "This is the server of the platform itself."}
	}
	s := a.envs.server(id)
	s.mu.Lock()
	if s.link != nil {
		s.link.Close()
	}
	s.mu.Unlock()
	return a.noted(w, r, actor, "remove server", name)
}

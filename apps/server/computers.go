package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"platform/db"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5"
)

// A person's computers, used from their others. The app there calls us and stays on the line, so the computer opens no port.
// Each session that wants to reach it gets an address of its own, which ends with the session, and a code that T3 Code on
// that computer makes. Our own servers never have a key to it.

const (
	computerHost = "pc-"           // before what cannot be guessed, in the names of APPS_URL
	ownComputers = "own-computers" // the setting. On until an administrator turns it off
)

func (a *App) computerRoutes(m *http.ServeMux) {
	m.HandleFunc("POST /desktop/renew", a.renewComputer)
	m.HandleFunc("GET /desktop/link", a.linkComputer)
	m.HandleFunc("GET /desktop/link/{connection}", a.carry)
	m.HandleFunc("GET /company/computers", a.signedIn(a.computers))
	m.HandleFunc("PATCH /company/computers/{id}", a.signedIn(a.changeComputer))
	m.HandleFunc("POST /company/computers/{id}/connect", a.signedIn(a.connectComputer))
	m.HandleFunc("DELETE /company/computers/{id}", a.signedIn(a.signOutComputer))
	m.HandleFunc("GET /company/admin/people/{person}/computers", a.admin(a.computers))
	m.HandleFunc("DELETE /company/admin/people/{person}/computers/{id}", a.admin(a.signOutComputer))
}

// ---- Signing in ----

func (a *App) addComputer(ctx context.Context, person int64, token, key, name string) error {
	var keyHash []byte // an older app cannot keep one, and signs in again when its session ends
	if key != "" {
		keyHash = hash(key)
	}
	return pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash(token), UserID: person, ExpiresAt: time.Now().Add(sessionLength)}); err != nil {
			return err
		}
		if err := q.AddComputer(ctx, db.AddComputerParams{UserID: person, SessionHash: hash(token), Name: name, PassHash: hash(a.computerPass(token, keyHash)), KeyHash: keyHash}); err != nil {
			return err
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &person, Action: "sign-in on a computer", Target: name})
	})
}

// computerPass is what a computer uses in place of the real model key. It follows from its key, or without one from its
// session, so it is the same each time the app opens. Only a hash of it is stored.
func (a *App) computerPass(session string, keyHash []byte) string {
	if keyHash != nil {
		return "pc_" + a.mac("computer-key:"+hex.EncodeToString(keyHash))
	}
	return "pc_" + a.mac("computer:"+session)
}

func (a *App) computerHolder(ctx context.Context, pass string) (db.User, bool) {
	id, err := a.q.ComputerUsed(ctx, hash(pass))
	if err != nil {
		return db.User{}, false
	}
	user, err := a.q.User(ctx, id)
	return user, err == nil
}

// keyed finds the computer whose app calls, and answers itself if there is none.
func (a *App) keyed(w http.ResponseWriter, r *http.Request) (db.Computer, bool) {
	key, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	one, err := a.q.ComputerWithKey(r.Context(), hash(key))
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		http.Error(w, "Sign in again.", http.StatusUnauthorized)
	case err != nil: // not a 401, or the app would throw its key away
		log.Println("computer:", err)
		http.Error(w, "Try again.", http.StatusInternalServerError)
	}
	return one, err == nil
}

// renewComputer gives the app's window a session, the one that it has if that still works.
func (a *App) renewComputer(w http.ResponseWriter, r *http.Request) {
	one, ok := a.keyed(w, r)
	if !ok {
		return
	}
	answering(w, r, func() error {
		ctx, until := r.Context(), time.Now().Add(sessionLength)
		if has, err := r.Cookie(sessionName(a.AppURL)); err == nil && string(hash(has.Value)) == string(one.SessionHash) {
			n, err := a.q.ExtendSession(ctx, db.ExtendSessionParams{TokenHash: one.SessionHash, ExpiresAt: until})
			if err != nil {
				return err
			}
			if n == 1 {
				http.SetCookie(w, a.auth.cookie(sessionCookie, has.Value, sessionLength))
				w.WriteHeader(http.StatusNoContent)
				return nil
			}
		}
		token := rand.Text() + rand.Text()
		err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			q := a.q.WithTx(tx)
			before, err := q.LockComputer(ctx, one.ID)
			if err != nil {
				return err
			}
			if err := q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash(token), UserID: one.UserID, ExpiresAt: until}); err != nil {
				return err
			}
			if err := q.SetComputerSession(ctx, db.SetComputerSessionParams{ID: one.ID, SessionHash: hash(token)}); err != nil {
				return err
			}
			return q.DeleteSession(ctx, before)
		})
		if err != nil {
			return err
		}
		http.SetCookie(w, a.auth.cookie(sessionCookie, token, sessionLength))
		w.WriteHeader(http.StatusNoContent)
		return nil
	})
}

// computerTitle is a name for people: one line, and not too long.
func computerTitle(name string) string {
	name = strings.TrimSpace(strings.Map(func(c rune) rune {
		if unicode.IsPrint(c) {
			return c
		}
		return -1
	}, name))
	if utf8.RuneCountInString(name) > 60 {
		name = string([]rune(name)[:60])
	}
	return name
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

// ---- What people see and change ----

// usesComputers is whether the company lets people reach their own computers.
func (a *App) usesComputers(ctx context.Context) (bool, error) {
	on, err := setting[*bool](ctx, a.q, ownComputers)
	return a.AppsURL != "" && (on == nil || *on), err
}

// computers are one's own, or for an administrator those of the person in the address.
func (a *App) computers(w http.ResponseWriter, r *http.Request, user db.User) error {
	session, err := r.Cookie(sessionName(a.AppURL))
	if err != nil {
		return err
	}
	offered, err := a.usesComputers(r.Context())
	if err != nil {
		return err
	}
	rows, err := a.q.Computers(r.Context(), db.ComputersParams{UserID: ownerOf(r, user), Session: hash(session.Value)})
	if err != nil {
		return err
	}
	type computer struct {
		db.ComputersRow
		Online bool `json:"online"`
	}
	list := []computer{}
	for _, one := range rows {
		if one.Address != "" {
			one.Address = a.appsURL(one.Address)
		}
		list = append(list, computer{one, a.reached.link(one.ID) != nil})
	}
	return reply(w, map[string]any{"offered": offered, "list": list})
}

func (a *App) changeComputer(w http.ResponseWriter, r *http.Request, user db.User) error {
	var in struct {
		Name   *string
		Remote *bool
	}
	if err := read(r, &in); err != nil {
		return err
	}
	ctx := r.Context()
	one, err := a.q.Computer(ctx, db.ComputerParams{ID: pathID(r), UserID: user.ID})
	if err != nil {
		return err
	}
	action := "rename a computer"
	if in.Name != nil {
		name := computerTitle(*in.Name)
		if name == "" {
			return problem{http.StatusBadRequest, "It needs a name."}
		}
		if err := a.q.RenameComputer(ctx, db.RenameComputerParams{ID: one.ID, Name: name}); err != nil {
			return err
		}
	}
	switch {
	case in.Remote == nil:
	case !*in.Remote:
		action = "stop using a computer from others"
		if err := a.q.CloseComputer(ctx, one.ID); err != nil {
			return err
		}
		a.reached.look(ctx)
	default:
		// Whoever has only a session of this person's elsewhere does not open their computer.
		session, err := r.Cookie(sessionName(a.AppURL))
		if err != nil || one.KeyHash == nil || string(hash(session.Value)) != string(one.SessionHash) {
			return problem{http.StatusForbidden, "Allow it on that computer."}
		}
		if on, err := a.usesComputers(ctx); err != nil {
			return err
		} else if !on {
			return problem{http.StatusForbidden, "Your company has turned this off."}
		}
		action = "use a computer from others"
		if err := a.q.AllowComputer(ctx, one.ID); err != nil {
			return err
		}
	}
	return a.noted(w, r, user, action, one.Name)
}

func (a *App) signOutComputer(w http.ResponseWriter, r *http.Request, user db.User) error {
	one, err := a.q.Computer(r.Context(), db.ComputerParams{ID: pathID(r), UserID: ownerOf(r, user)})
	if err != nil {
		return err
	}
	if err := a.q.DeleteComputer(r.Context(), one.ID); err != nil { // with its session, key and pass
		return err
	}
	a.reached.look(r.Context())
	return a.noted(w, r, user, "sign out a computer", one.Name)
}

func ownerOf(r *http.Request, user db.User) int64 {
	if person := r.PathValue("person"); person != "" {
		id, _ := strconv.ParseInt(person, 10, 64)
		return id
	}
	return user.ID
}

// connectComputer lets the session that asks reach one of the person's computers.
func (a *App) connectComputer(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	one, err := a.q.Computer(ctx, db.ComputerParams{ID: pathID(r), UserID: user.ID})
	if err != nil {
		return err
	}
	on, err := a.usesComputers(ctx)
	if err != nil {
		return err
	}
	if !on || !one.Remote {
		return problem{http.StatusForbidden, "It is not allowed on that computer."}
	}
	link := a.reached.link(one.ID)
	if link == nil {
		return problem{http.StatusConflict, "That computer is offline."}
	}
	session, err := r.Cookie(sessionName(a.AppURL))
	if err != nil {
		return err
	}
	code, err := link.pair(ctx)
	if err != nil {
		log.Printf("computer %d: %v", one.ID, err)
		return problem{http.StatusBadGateway, "That computer does not answer."}
	}
	own, err := a.q.ComputerAddress(ctx, db.ComputerAddressParams{Own: computerHost + strings.ToLower(rand.Text()), ComputerID: one.ID, SessionHash: hash(session.Value)})
	if err != nil {
		return err
	}
	if err := a.q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "connect to a computer", Target: one.Name}); err != nil {
		return err
	}
	return reply(w, map[string]string{"address": a.appsURL(own), "code": code, "environment": link.environment})
}

// ---- The line to each computer ----

// reached is every computer that is on the line, and everything open to one.
// ponytail: in memory, so there can be one server of ours. With several, a request has to find the one that has the line.
type reached struct {
	mu     sync.Mutex
	links  map[int64]*computerLink
	asked  map[string]asked  // connections that a computer has not made yet
	passes map[*passage]bool // what may have to end before it ends by itself
}

type asked struct {
	link *computerLink
	came chan net.Conn
}

// passage is something open that depends on what the database says.
type passage struct {
	may func(context.Context) error // pgx.ErrNoRows if it may not any more
	end context.CancelFunc
}

type computerLink struct {
	computer    int64
	environment string
	reached     *reached
	ctx         context.Context
	end         context.CancelFunc
	conn        *websocket.Conn
	transport   *http.Transport
	mu          sync.Mutex
	codes       map[string]chan paired
}

type paired struct{ ID, Code string }

func (l *reached) link(computer int64) *computerLink {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.links[computer]
}

// open notes a passage until the function it gives is called.
func (l *reached) open(p *passage) func() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.passes == nil {
		l.passes = map[*passage]bool{}
	}
	l.passes[p] = true
	return func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		delete(l.passes, p)
	}
}

// look ends what may not be open any more. A database that does not answer ends nothing.
func (l *reached) look(ctx context.Context) {
	l.mu.Lock()
	all := make([]*passage, 0, len(l.passes))
	for p := range l.passes {
		all = append(all, p)
	}
	l.mu.Unlock()
	ctx = context.WithoutCancel(ctx) // whoever asked may be gone, and this still has to happen
	for _, p := range all {
		if errors.Is(p.may(ctx), pgx.ErrNoRows) {
			p.end()
		}
	}
}

func (l *reached) watch(ctx context.Context) {
	for again := time.NewTicker(30 * time.Second); ; {
		select {
		case <-ctx.Done():
			return
		case <-again.C:
			l.look(ctx)
		}
	}
}

// linkComputer is the call that a computer makes and does not end.
func (a *App) linkComputer(w http.ResponseWriter, r *http.Request) {
	one, ok := a.keyed(w, r)
	if !ok {
		return
	}
	key := one.KeyHash
	may := func(ctx context.Context) error {
		now, err := a.q.ComputerWithKey(ctx, key)
		if err != nil {
			return err
		}
		on, err := a.usesComputers(ctx)
		if err == nil && (!on || !now.Remote) {
			return pgx.ErrNoRows
		}
		return err
	}
	switch err := may(r.Context()); {
	case errors.Is(err, pgx.ErrNoRows):
		http.Error(w, "Not allowed.", http.StatusForbidden)
		return
	case err != nil: // not a 403, or the app would stop calling
		log.Println("computer:", err)
		http.Error(w, "Try again.", http.StatusInternalServerError)
		return
	}
	environment := r.Header.Get("X-Environment")
	if environment == "" || len(environment) > 200 {
		http.Error(w, "Which one?", http.StatusBadRequest)
		return
	}
	if err := a.q.SetComputerEnvironment(r.Context(), db.SetComputerEnvironmentParams{ID: one.ID, Environment: environment}); err != nil {
		http.Error(w, "Try again.", http.StatusInternalServerError)
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	ctx, end := context.WithCancel(context.WithoutCancel(r.Context()))
	link := &computerLink{computer: one.ID, environment: environment, reached: &a.reached, ctx: ctx, end: end, conn: conn, codes: map[string]chan paired{}}
	link.transport = &http.Transport{DialContext: link.dial, MaxIdleConnsPerHost: 8, IdleConnTimeout: 30 * time.Second}
	defer link.transport.CloseIdleConnections()
	defer end() // and with it every connection to the computer
	defer a.reached.open(&passage{may, end})()
	a.reached.mu.Lock()
	if a.reached.links == nil {
		a.reached.links = map[int64]*computerLink{}
	}
	if old := a.reached.links[one.ID]; old != nil {
		old.end()
	}
	a.reached.links[one.ID] = link
	a.reached.mu.Unlock()
	defer func() {
		a.reached.mu.Lock()
		defer a.reached.mu.Unlock()
		if a.reached.links[one.ID] == link {
			delete(a.reached.links, one.ID)
		}
	}()
	// Between the first look and being in the list, something may have changed.
	if err := may(ctx); err != nil {
		conn.Close(websocket.StatusPolicyViolation, "")
		return
	}
	go link.keep()
	link.listen()
	conn.Close(websocket.StatusPolicyViolation, "")
}

// keep notices a computer that went to sleep: nothing says goodbye then.
func (l *computerLink) keep() {
	defer l.end()
	for again := time.NewTicker(20 * time.Second); ; {
		select {
		case <-l.ctx.Done():
			return
		case <-again.C:
			ctx, cancel := context.WithTimeout(l.ctx, 10*time.Second)
			err := l.conn.Ping(ctx)
			cancel()
			if err != nil {
				return
			}
		}
	}
}

func (l *computerLink) listen() {
	for {
		_, raw, err := l.conn.Read(l.ctx)
		if err != nil {
			return
		}
		var said paired
		if json.Unmarshal(raw, &said) != nil {
			return
		}
		l.mu.Lock()
		if waits := l.codes[said.ID]; waits != nil {
			waits <- said
			delete(l.codes, said.ID)
		}
		l.mu.Unlock()
	}
}

func (l *computerLink) say(ctx context.Context, what, id string) error {
	return l.conn.Write(ctx, websocket.MessageText, encode(map[string]string{what: id}))
}

// pair asks T3 Code on that computer for a code that lets one browser in, once.
func (l *computerLink) pair(ctx context.Context) (string, error) {
	id, came := rand.Text(), make(chan paired, 1)
	l.mu.Lock()
	l.codes[id] = came
	l.mu.Unlock()
	defer func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		delete(l.codes, id)
	}()
	if err := l.say(ctx, "pair", id); err != nil {
		return "", err
	}
	select {
	case it := <-came:
		if it.Code == "" {
			return "", errors.New("it gave no code")
		}
		return it.Code, nil
	case <-l.ctx.Done():
		return "", errors.New("it went away")
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// dial has the computer call once more, for one connection to T3 Code there. A call for each leaves to TCP that one
// does not hold up the others.
func (l *computerLink) dial(ctx context.Context, _, _ string) (net.Conn, error) {
	id, came := rand.Text(), make(chan net.Conn, 1)
	l.reached.mu.Lock()
	if l.reached.asked == nil {
		l.reached.asked = map[string]asked{}
	}
	l.reached.asked[id] = asked{l, came}
	l.reached.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	err := l.say(ctx, "open", id)
	if err == nil {
		select {
		case conn := <-came:
			return conn, nil
		case <-l.ctx.Done():
			err = errors.New("it went away")
		case <-ctx.Done():
			err = ctx.Err()
		}
	}
	l.reached.mu.Lock()
	_, waits := l.reached.asked[id]
	delete(l.reached.asked, id)
	l.reached.mu.Unlock()
	if !waits { // it came just now
		(<-came).Close()
	}
	return nil, &net.OpError{Op: "dial", Net: "computer", Err: err}
}

// carry is the computer's call for one connection.
func (a *App) carry(w http.ResponseWriter, r *http.Request) {
	one, ok := a.keyed(w, r)
	if !ok {
		return
	}
	id := r.PathValue("connection")
	a.reached.mu.Lock()
	it, ok := a.reached.asked[id]
	if ok = ok && it.link.computer == one.ID; ok {
		delete(a.reached.asked, id)
	}
	a.reached.mu.Unlock()
	if !ok {
		http.NotFound(w, r)
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		gone, end := net.Pipe()
		end.Close()
		it.came <- gone // whoever waits finds it closed, and says so
		return
	}
	conn.SetReadLimit(-1)
	it.came <- websocket.NetConn(it.link.ctx, conn, websocket.MessageBinary)
}

// toComputer answers a computer's address. T3 Code there checks who it is, and we whether they still may.
func (a *App) toComputer(w http.ResponseWriter, r *http.Request, own string) {
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	// Noted before asking, so that what changes in between ends it too.
	defer a.reached.open(&passage{func(ctx context.Context) error {
		_, err := a.q.ComputerAt(ctx, own)
		return err
	}, cancel})()
	computer, err := a.q.ComputerAt(ctx, own)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			log.Println("computer:", err)
		}
		http.NotFound(w, r)
		return
	}
	link := a.reached.link(computer)
	if link == nil {
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	// Otherwise Go stops reading the request once the answer begins, and an answer that begins early is cut.
	http.NewResponseController(w).EnableFullDuplex()
	secure := strings.HasPrefix(a.AppsURL, "https:")
	(&httputil.ReverseProxy{
		FlushInterval: -1,
		Transport:     link.transport,
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(&url.URL{Scheme: "http", Host: "computer"})
			p.Out.Host = r.Host
			p.Out.Header.Del("Cookie")
			p.SetXForwarded()
			if secure { // the browser signs the address it sees
				p.Out.Header.Set("X-Forwarded-Proto", "https")
			}
		},
		ModifyResponse: func(res *http.Response) error {
			res.Header.Del("Set-Cookie")
			res.Header.Set("Content-Security-Policy", sandboxed(res.Header.Get("Content-Security-Policy")))
			res.Header.Set("X-Content-Type-Options", "nosniff")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) { w.WriteHeader(http.StatusBadGateway) },
	}).ServeHTTP(w, r.WithContext(ctx))
}

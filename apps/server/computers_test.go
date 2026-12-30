package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"platform/db"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

// A person's computer is reached only by its owner's sessions, only if it was allowed there, and no longer than that.
func TestOtherComputers(t *testing.T) {
	if os.Getenv("INTEG_DB") == "" {
		t.Skip("needs INTEG_DB")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	a := newApp(ctx, t.TempDir())
	if _, err := a.pool.Exec(ctx, "truncate users, connectors restart identity cascade; delete from settings where key = 'own-computers'"); err != nil {
		t.Fatal(err)
	}
	a.AppsURL = "http://*.apps.example.test"
	server := httptest.NewServer(a.routes())
	defer server.Close()
	ask := func(method, host, path, session, key string, in any) *http.Response {
		t.Helper()
		raw, _ := json.Marshal(in)
		r, _ := http.NewRequestWithContext(ctx, method, server.URL+path, bytes.NewReader(raw))
		r.Host = host
		if session != "" {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: session})
		}
		if key != "" {
			r.Header.Set("Authorization", "Bearer "+key)
		}
		res, err := http.DefaultTransport.RoundTrip(r)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { res.Body.Close() })
		return res
	}
	want := func(what string, status int, res *http.Response) *http.Response {
		t.Helper()
		if res.StatusCode != status {
			text, _ := io.ReadAll(res.Body)
			t.Fatalf("%s: %d, not %d: %.200s", what, res.StatusCode, status, text)
		}
		return res
	}
	into := func(res *http.Response, out any) { json.NewDecoder(res.Body).Decode(out) }
	person := func(name string) int64 {
		user, err := a.q.SignIn(ctx, db.SignInParams{Email: name + "@example.test", Name: name, Role: "member"})
		if err != nil {
			t.Fatal(err)
		}
		return user.ID
	}
	sessions := 0
	session := func(user int64) string {
		sessions++
		token := "session" + strconv.Itoa(sessions)
		if err := a.q.CreateSession(ctx, db.CreateSessionParams{TokenHash: hash(token), UserID: user, ExpiresAt: time.Now().Add(time.Hour)}); err != nil {
			t.Fatal(err)
		}
		return token
	}
	ana, bruno := person("ana"), person("bruno")
	phone, other := session(ana), session(bruno)

	// Signing in on a computer.
	signIn := func(in map[string]any) (cookie, key string) {
		t.Helper()
		var asked struct{ ID, Secret string }
		into(ask("POST", appAt, "/desktop/ask", "", "", nil), &asked)
		want("agreeing", 204, ask("POST", appAt, "/desktop/allow/"+asked.ID, phone, "", nil))
		in["ID"], in["Secret"] = asked.ID, asked.Secret
		res := want("signing in", 200, ask("POST", appAt, "/desktop/session", "", "", in))
		var got struct{ Key string }
		into(res, &got)
		return res.Cookies()[0].Value, got.Key
	}
	old, none := signIn(map[string]any{})
	laptop, key := signIn(map[string]any{"Name": " Ana's\nlaptop ", "Key": true})
	if none != "" || key == "" {
		t.Fatal("only an app that keeps a key gets one")
	}
	type computer struct {
		ID                          int64
		Name, Address               string
		This, Ready, Remote, Online bool
	}
	list := func(session string) (out []computer) {
		t.Helper()
		var got struct {
			Offered bool
			List    []computer
		}
		into(want("the list", 200, ask("GET", appAt, "/company/computers", session, "", nil)), &got)
		return got.List
	}
	mine := list(laptop)
	if len(mine) != 2 || mine[0].Ready || !mine[1].Ready || mine[1].Name != "Ana'slaptop" || !mine[1].This || mine[0].This || mine[1].Remote || len(list(other)) != 0 {
		t.Fatalf("%+v", mine)
	}
	at := "/company/computers/" + strconv.FormatInt(mine[1].ID, 10)

	// Using it makes a session last, in the browser too. One renewed today is left alone.
	early := session(ana)
	res := want("using it", 200, ask("GET", appAt, "/company/me", early, "", nil))
	if set := res.Cookies(); len(set) != 1 || set[0].Value != early || set[0].MaxAge != int(sessionLength.Seconds()) {
		t.Errorf("the browser keeps its session: %v", set)
	}
	var until time.Time
	if err := a.pool.QueryRow(ctx, "select expires_at from sessions where token_hash = $1", hash(early)).Scan(&until); err != nil || time.Until(until) < sessionLength-time.Minute {
		t.Errorf("ends %v, %v", until, err)
	}
	if set := want("again", 200, ask("GET", appAt, "/company/me", early, "", nil)).Cookies(); len(set) != 0 {
		t.Errorf("renewed again on the same day: %v", set)
	}
	a.q.DeleteSession(ctx, hash(early))

	// Its key outlives the session, and the pass for the models stays the same.
	pass := func(session string) string {
		var got struct{ Pass string }
		into(want("what it needs", 200, ask("GET", appAt, "/company/computer", session, "", nil)), &got)
		return got.Pass
	}
	before := pass(laptop)
	if again := want("renewing", 204, ask("POST", appAt, "/desktop/renew", laptop, key, nil)).Cookies()[0].Value; again != laptop {
		t.Error("a session that works stays")
	}
	if _, err := a.pool.Exec(ctx, "update sessions set expires_at = now() - interval '1 second' where token_hash = $1", hash(laptop)); err != nil {
		t.Fatal(err)
	}
	a.q.DeleteExpiredSessions(ctx)
	a.q.DeleteOldComputers(ctx)
	want("an ended session", 401, ask("GET", appAt, "/company/computers", laptop, "", nil))
	laptop = want("renewing", 204, ask("POST", appAt, "/desktop/renew", laptop, key, nil)).Cookies()[0].Value
	if pass(laptop) != before {
		t.Error("the pass changed, and T3 Code would start again")
	}
	// Asked for twice at once, no session is left that signing the computer out would miss.
	count := func() (n int) {
		if err := a.pool.QueryRow(ctx, "select count(*) from sessions").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	kept := count()
	var all sync.WaitGroup
	for range 8 {
		all.Go(func() {
			r, _ := http.NewRequestWithContext(ctx, "POST", server.URL+"/desktop/renew", nil)
			r.Host = appAt
			r.Header.Set("Authorization", "Bearer "+key)
			if res, err := http.DefaultTransport.RoundTrip(r); err == nil {
				res.Body.Close()
			}
		})
	}
	all.Wait()
	if now := count(); now != kept {
		t.Errorf("%d sessions, not %d", now, kept)
	}
	laptop = want("renewing", 204, ask("POST", appAt, "/desktop/renew", "", key, nil)).Cookies()[0].Value
	want("another key", 401, ask("POST", appAt, "/desktop/renew", "", "key_x", nil))

	// The computer, as the app does it.
	program := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Cookie") != "" {
			t.Error("the computer sees a cookie")
		}
		if r.URL.Path == "/ws" {
			conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
			if err != nil {
				return
			}
			for kind, text, err := conn.Read(ctx); err == nil; kind, text, err = conn.Read(ctx) {
				conn.Write(ctx, kind, text)
			}
			return
		}
		if r.URL.Path == "/api/early" {
			http.NewResponseController(w).EnableFullDuplex()
			w.WriteHeader(200)
			http.NewResponseController(w).Flush()
		}
		io.WriteString(w, "from "+r.Host)
		io.Copy(w, r.Body)
	}))
	defer program.Close()
	dial := func(path string) (*websocket.Conn, int) {
		conn, res, err := websocket.Dial(ctx, server.URL+path, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + key}, "X-Environment": {"env-1"}}})
		if err != nil && res == nil {
			t.Fatal(err)
		}
		return conn, res.StatusCode
	}
	on := func() (ended chan struct{}) {
		t.Helper()
		line, status := dial("/desktop/link")
		if status != 101 {
			t.Fatal("the line:", status)
		}
		ended = make(chan struct{})
		go func() {
			defer close(ended)
			for {
				var said struct{ Open, Pair string }
				if wsjson.Read(ctx, line, &said) != nil {
					return
				}
				if said.Pair != "" {
					wsjson.Write(ctx, line, map[string]string{"id": said.Pair, "code": "CODE"})
					continue
				}
				go func() {
					conn, status := dial("/desktop/link/" + said.Open)
					if status != 101 {
						return
					}
					inside, _ := net.Dial("tcp", program.Listener.Addr().String())
					outside := websocket.NetConn(ctx, conn, websocket.MessageBinary)
					go func() { io.Copy(inside, outside); inside.Close() }()
					io.Copy(outside, inside)
					outside.Close()
				}()
			}
		}()
		for tries := 0; a.reached.link(mine[1].ID) == nil && tries < 100; tries++ {
			time.Sleep(10 * time.Millisecond)
		}
		return ended
	}
	if _, status := dial("/desktop/link"); status != 403 {
		t.Error("a line before anyone allowed it:", status)
	}
	yes, no := map[string]any{"remote": true}, map[string]any{"remote": false}
	want("allowing it from elsewhere", 403, ask("PATCH", appAt, at, phone, "", yes))
	want("allowing an older app", 403, ask("PATCH", appAt, "/company/computers/"+strconv.FormatInt(mine[0].ID, 10), old, "", yes))
	want("allowing it there", 204, ask("PATCH", appAt, at, laptop, "", yes))
	want("connecting while it is off", 409, ask("POST", appAt, at+"/connect", phone, "", nil))
	line := on()

	want("someone else", 404, ask("POST", appAt, at+"/connect", other, "", nil))
	want("someone else turning it off", 404, ask("PATCH", appAt, at, other, "", no))
	connect := func(session string) string {
		t.Helper()
		var got struct{ Address, Code, Environment string }
		into(want("connecting", 200, ask("POST", appAt, at+"/connect", session, "", nil)), &got)
		if got.Code != "CODE" || got.Environment != "env-1" || !strings.HasPrefix(got.Address, "http://pc-") {
			t.Fatalf("%+v", got)
		}
		return strings.TrimPrefix(got.Address, "http://")
	}
	host := connect(phone)
	if connect(phone) != host || list(phone)[1].Address != "http://"+host || !list(phone)[1].Online || list(laptop)[1].Address != "" {
		t.Error("each session has an address of its own, and keeps it")
	}
	large := strings.Repeat("x", 3<<20)
	text, _ := io.ReadAll(want("through it", 200, ask("POST", host, "/api/x", phone, "", large)).Body)
	if !strings.HasPrefix(string(text), "from "+host) || len(text) < 3<<20 {
		t.Errorf("%.100s", text)
	}
	// An answer that begins before the question has ended does not lose the rest of it.
	question, rest := io.Pipe()
	asking, _ := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/early", question)
	asking.Host = host
	go func() {
		for range 5 {
			time.Sleep(50 * time.Millisecond)
			io.WriteString(rest, "more")
		}
		rest.Close()
	}()
	begun, err := http.DefaultTransport.RoundTrip(asking)
	if err != nil {
		t.Fatal(err)
	}
	defer begun.Body.Close()
	if text, err := io.ReadAll(begun.Body); err != nil || string(text) != "from "+host+strings.Repeat("more", 5) {
		t.Errorf("an early answer: %q, %v", text, err)
	}
	want("an address that nobody has", 404, ask("GET", "pc-x.apps.example.test", "/api/x", "", "", nil))

	// What is open ends with whatever allowed it.
	open := func(host string) (ended chan struct{}) {
		t.Helper()
		conn, _, err := websocket.Dial(ctx, server.URL+"/ws", &websocket.DialOptions{Host: host})
		if err != nil {
			t.Fatal(err)
		}
		conn.Write(ctx, websocket.MessageText, []byte("hello"))
		if _, text, _ := conn.Read(ctx); string(text) != "hello" {
			t.Fatal("no answer")
		}
		ended = make(chan struct{})
		go func() { conn.Read(ctx); close(ended) }()
		return ended
	}
	over := func(what string, ended chan struct{}) {
		t.Helper()
		select {
		case <-ended:
		case <-time.After(5 * time.Second):
			t.Fatal(what, "is still open")
		}
	}
	tablet := session(ana)
	atTablet := connect(tablet)
	stays, ends := open(host), open(atTablet)
	want("signing out of the tablet", 204, ask("POST", appAt, "/company/logout", tablet, "", nil))
	over("the tablet's", ends)
	want("the tablet's address", 404, ask("GET", atTablet, "/api/x", "", "", nil))
	select {
	case <-stays:
		t.Error("the phone's ended too")
	default:
	}
	want("turning it off from the phone", 204, ask("PATCH", appAt, at, phone, "", no))
	over("the phone's", stays)
	over("the line", line)
	want("the address after that", 404, ask("GET", host, "/api/x", "", "", nil))
	want("connecting after that", 403, ask("POST", appAt, at+"/connect", phone, "", nil))

	want("allowing it again", 204, ask("PATCH", appAt, at, laptop, "", yes))
	line = on()
	if connect(phone) == host {
		t.Error("the old address is back")
	}
	a.q.SetSetting(ctx, db.SetSettingParams{Key: ownComputers, Value: []byte("false")})
	a.reached.look(ctx)
	over("the line without the company's yes", line)
	if _, status := dial("/desktop/link"); status != 403 {
		t.Error("a line that the company does not want:", status)
	}
	a.q.SetSetting(ctx, db.SetSettingParams{Key: ownComputers, Value: []byte("true")})

	line = on()
	ends = open(connect(phone))
	a.q.DisableUser(ctx, ana)
	a.reached.look(ctx)
	over("the line of someone without access", line)
	over("what they had open", ends)
	want("their key", 401, ask("POST", appAt, "/desktop/renew", "", key, nil))
	if _, err := a.pool.Exec(ctx, "update users set disabled_at = null; update computers set used_at = now() - interval '31 days'"); err != nil {
		t.Fatal(err)
	}
	want("a key that nobody used for a month", 401, ask("POST", appAt, "/desktop/renew", "", key, nil))
	a.q.DeleteOldComputers(ctx)
	if left := list(phone); len(left) != 1 || left[0].Ready {
		t.Errorf("only the one with a session of its own stays: %+v", left)
	}
}

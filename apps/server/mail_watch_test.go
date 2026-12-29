package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"platform/db"
	"platform/internal/t3"

	"golang.org/x/oauth2"
)

func letter(id string, at time.Time, from, subject string) *gmailMessage {
	m := &gmailMessage{ID: id, InternalDate: at.UnixMilli()}
	m.Payload.Headers = []struct{ Name, Value string }{{"From", from}, {"Subject", subject}}
	return m
}

func TestWhichEmails(t *testing.T) {
	f := mailFilter{From: "ana@example.com, @Shop.test;other.org", Subject: `new "order`}
	if q := f.query(time.Unix(100, 0), "bot@us.test"); q != `in:inbox after:100 -from:bot@us.test from:(ana@example.com OR shop.test OR other.org) subject:"new  order"` {
		t.Error(q)
	}
	for from, want := range map[string]bool{
		"Ana <ANA@example.com>": true, "bruno@example.com": false, "a@shop.test": true, "a@mail.shop.test": true, "a@workshop.test": false,
		`"ana@example.com" <x@bad.test>`: false, "": false,
	} {
		if f.matches(letter("1", time.Now(), from, "")) != want {
			t.Errorf("%q: not %v", from, want)
		}
	}
	reply := letter("1", time.Now(), "a@shop.test", "")
	reply.Payload.Headers = append(reply.Payload.Headers, struct{ Name, Value string }{"auto-submitted", "auto-replied"})
	if f.matches(reply) || (mailFilter{}).matches(reply) {
		t.Error("two programs would go on answering each other")
	}
	for one, valid := range map[string]bool{"ana@example.com": true, "example.com": true, "ana": false, "a) OR (b.com": false, "in:spam": false} {
		if oneSender.MatchString(one) != valid {
			t.Errorf("%q: not %v", one, valid)
		}
	}
}

func TestWhatAnEmailSays(t *testing.T) {
	m := letter("x1", time.Now(), "ana@example.com", "=?utf-8?q?Caf=C3=A9?=")
	text := func(s string) struct{ Data string } {
		return struct{ Data string }{base64.URLEncoding.EncodeToString([]byte(s))}
	}
	m.Payload.Parts = []gmailPart{
		{MimeType: "multipart/alternative", Parts: []gmailPart{{MimeType: "text/plain", Body: text("Hello?")}, {MimeType: "text/html", Body: text("<b>Rich</b>")}}},
		{MimeType: "text/plain", Filename: "list.txt", Body: text("not this")},
	}
	if out := m.text(); out != "From: ana@example.com\nSubject: Café\nGmail message ID: x1\nAttachments: list.txt\n\nHello?" {
		t.Error(out)
	}
	m.Payload.Parts[0].Parts = m.Payload.Parts[0].Parts[1:]
	if out := m.text(); !strings.HasSuffix(out, "\n\nRich") {
		t.Error("without plain text it uses the other:", out)
	}
}

func TestEmailsStartWork(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	var box []*gmailMessage // the newest first
	refused := false
	there := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if refused {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if id, one := strings.CutPrefix(r.URL.Path, "/gmail/v1/users/me/messages/"); one {
			m := box[slices.IndexFunc(box, func(m *gmailMessage) bool { return m.ID == id })]
			json.NewEncoder(w).Encode(m)
			return
		}
		// One on each page.
		var after int64
		fmt.Sscanf(r.URL.Query().Get("q"), "in:inbox after:%d", &after)
		var from int
		fmt.Sscan(r.URL.Query().Get("pageToken"), &from)
		out := map[string]any{}
		for i := from; i < len(box); i++ {
			if box[i].at().Unix() >= after {
				out["messages"], out["nextPageToken"] = []any{map[string]string{"id": box[i].ID}}, fmt.Sprint(i+1)
				break
			}
		}
		json.NewEncoder(w).Encode(out)
	}))
	defer there.Close()
	a.GmailURL = there.URL
	var lock sync.Mutex
	var asked []string
	fails := false
	a.asks = func(_ context.Context, _ db.User, _ bool, q t3.Question) (string, error) {
		lock.Lock()
		defer lock.Unlock()
		asked = append(asked, q.Text)
		if fails {
			return "", t3.ErrAsked
		}
		return "Read.", nil
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	look := func(want int) {
		t.Helper()
		lock.Lock()
		asked = nil
		lock.Unlock()
		hooks, err := a.q.MailHooks(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if len(hooks) > 0 {
			if err := a.lookForMail(ctx, hooks); err != nil {
				t.Fatal(err)
			}
		}
		for range 100 {
			var left int
			if err := a.pool.QueryRow(ctx, "select count(*) from hook_calls where state = 'working'").Scan(&left); err != nil {
				t.Fatal(err)
			}
			if left == 0 {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		lock.Lock()
		defer lock.Unlock()
		if len(asked) != want {
			t.Errorf("%d started, not %d: %q", len(asked), want, asked)
		}
	}
	trouble := func() (said string) {
		t.Helper()
		if err := a.pool.QueryRow(ctx, "select trouble from hooks").Scan(&said); err != nil {
			t.Fatal(err)
		}
		return said
	}
	now := time.Now()
	id, err := a.q.AddMailHook(ctx, db.AddMailHookParams{AccountID: ana.ID, AuthorID: ana.ID, Title: "Mail", Text: "Read it", Mail: encode(mailFilter{From: "shop.test"})})
	if err != nil {
		t.Fatal(err)
	}
	exec("update hooks set since = $1, read_to = $1", now.Add(-48*time.Hour))
	at := func(ago time.Duration, id string) *gmailMessage {
		return letter(id, now.Add(-ago), "a@shop.test", "Order "+id)
	}

	look(0)
	if trouble() != reconnect {
		t.Error("it does not say that Gmail is not connected")
	}
	var connector int64
	if err := a.pool.QueryRow(ctx, "insert into connectors (slug, title, url, access, kind) values ('mail', 'Mail', 'http://x.test', 'account', 'mcp') returning id").Scan(&connector); err != nil {
		t.Fatal(err)
	}
	exec("update connectors set secret = $1", a.seal(Door{Scopes: []string{gmailScope}}, ofCompany(connector)))
	exec("insert into connections (connector_id, user_id, secret) values ($1, $2, $3)", connector, ana.ID, a.seal(signedInAs{Token: oauth2.Token{AccessToken: "x"}, At: time.Now()}, ofPerson(connector, ana.ID)))

	// Two days without looking, over several pages, and one from before it was made.
	box = []*gmailMessage{at(time.Minute, "c"), letter("spam", now.Add(-time.Hour), `"a@shop.test" <x@bad.test>`, ""), at(30*time.Hour, "b"), at(47*time.Hour, "a"), at(49*time.Hour, "old")}
	look(3)
	if trouble() != "" {
		t.Error("it still says that Gmail is not connected")
	}
	if len(asked) == 3 && (!strings.HasPrefix(asked[0], "Read it") || !strings.Contains(strings.Join(asked, ""), "Subject: Order a")) {
		t.Error("the assistant does not get the email:", asked)
	}
	look(0)

	// One that failed is not tried each minute.
	fails = true
	box = slices.Insert(box, 0, at(0, "d"))
	look(1)
	look(0)
	fails = false

	// The hour is full: the rest waits, and is not lost.
	exec("insert into hook_calls (hook_id, delivery, state, thread_id) select $1, 'n' || n, 'done', 'n' || n from generate_series(1, 55) n", id)
	box = slices.Insert(box, 0, at(-2*time.Second, "f"), at(-time.Second, "e"))
	look(1)
	if !strings.Contains(asked[0], "Order e") {
		t.Error("the oldest is not the first:", asked)
	}
	exec("update hook_calls set at = now() - interval '2 hours'")
	look(1)

	// What arrives while it is paused is not for it, not even at the end.
	save := func(on bool) {
		t.Helper()
		if err := a.q.PauseMailHook(ctx, db.PauseMailHookParams{ID: id, AccountID: ana.ID, AuthorID: ana.ID, Paused: !on}); err != nil {
			t.Fatal(err)
		}
	}
	stale, err := a.q.MailHooks(ctx)
	if err != nil {
		t.Fatal(err)
	}
	save(false)
	box = slices.Insert(box, 0, letter("g", time.Now(), "a@shop.test", "Order g"))
	look(0)
	if err := a.lookForMail(ctx, stale); err != nil {
		t.Fatal(err)
	}
	time.Sleep(10 * time.Millisecond)
	save(true)
	look(0)
	box = slices.Insert(box, 0, letter("h", time.Now().Add(time.Second), "a@shop.test", "Order h"))
	look(1)

	// Nor is anything done with what it said before.
	if stale, err = a.q.MailHooks(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := a.q.ChangeMailHook(ctx, db.ChangeMailHookParams{ID: id, AccountID: ana.ID, AuthorID: ana.ID, Title: "Mail", Text: "Only count it", Mail: stale[0].Hook.Mail}); err != nil {
		t.Fatal(err)
	}
	box = slices.Insert(box, 0, letter("i", time.Now().Add(time.Second), "a@shop.test", "Order i"))
	if err := a.lookForMail(ctx, stale); err != nil {
		t.Fatal(err)
	}
	look(1)
	if !strings.HasPrefix(asked[len(asked)-1], "Only count it") {
		t.Error("it did what it said before:", asked[len(asked)-1])
	}

	refused = true
	look(0)
	if trouble() != reconnect {
		t.Error("it does not say that Google refuses")
	}
}

func TestChangesInAText(t *testing.T) {
	text := "Be kind.\n\nAnswer in Spanish. Be brief."
	for _, c := range []struct {
		edits []edit
		want  string
	}{
		{nil, text},
		{[]edit{{"Be brief.", "Be very brief."}, {"", "Sign as Ana."}, {"Be kind.", "Be kind. Be brief."}}, "Be kind. Be brief.\n\nAnswer in Spanish. Be very brief.\n\nSign as Ana."},
		{[]edit{{" Be brief.", ""}}, "Be kind.\n\nAnswer in Spanish."},
		{[]edit{{"Be ", "x"}}, ""},
		{[]edit{{"Be rude.", "x"}}, ""},
		{[]edit{{"Answer in Spanish", "x"}, {"Spanish. Be", "y"}}, ""},
	} {
		if got, err := edited(text, c.edits); got != c.want || (err != nil) != (c.want == "") {
			t.Errorf("%v: %q %v", c.edits, got, err)
		}
	}
}

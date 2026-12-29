package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"platform/db"
)

type catalogSeen struct {
	Items []struct {
		ID, Revision            int64
		Slug, Role, Kind, Body  string
		Private, Everyone, Mine bool
		CanPublish              bool
		GroupID                 *int64
	}
	Proposals []struct {
		ID, ItemID        int64
		Slug, State, Note string
		Body              string
		CanPublish        bool
	}
}

func (p *tester) catalog(t *testing.T) (l catalogSeen) {
	t.Helper()
	status, out := p.do(t, "GET", "/company/catalog", nil)
	if err := json.Unmarshal([]byte(out), &l); status != 200 || err != nil {
		t.Fatal(status, err, out)
	}
	return l
}

func (p *tester) must(t *testing.T, want int, method, path string, in any) {
	t.Helper()
	if status, out := p.do(t, method, path, in); status != want {
		t.Fatalf("%s %s %s: %d instead of %d: %s", p.name, method, path, status, want, out)
	}
}

// item is what this person sees of one, and an empty one if they do not see it.
func (p *tester) item(t *testing.T, slug string) string {
	t.Helper()
	for _, i := range p.catalog(t).Items {
		if i.Slug == slug || i.Private && strings.HasPrefix(i.Slug, slug+"-") {
			return fmt.Sprintf("%s private=%t mine=%t", i.Role, i.Private, i.Mine)
		}
	}
	return ""
}

func written(kind, slug string, more map[string]any) map[string]any {
	in := map[string]any{"kind": kind, "slug": slug, "title": slug, "description": slug, "body": "one", "publish": true}
	if kind == "routine" {
		in["schedule"] = map[string]any{"type": "webhook"}
	}
	for key, value := range more {
		in[key] = value
	}
	return in
}

func checkTeamLeaves(t *testing.T, a *App, ana, bruno, carla *tester) {
	ctx := context.Background()
	var team int64
	if err := a.pool.QueryRow(ctx, "insert into groups (name) values ('Harbor') returning id").Scan(&team); err != nil {
		t.Fatal(err)
	}
	if _, err := a.pool.Exec(ctx, "insert into group_members (group_id, user_id, editor) values ($1, $2, true), ($1, $3, false)", team, bruno.id, carla.id); err != nil {
		t.Fatal(err)
	}
	ours := func(more map[string]any) map[string]any {
		in := map[string]any{"groupId": team}
		for key, value := range more {
			in[key] = value
		}
		return in
	}
	add := func(who *tester, kind, slug string, more map[string]any) {
		t.Helper()
		who.must(t, 204, "POST", "/company/catalog", written(kind, slug, ours(more)))
	}
	add(bruno, "skill", "knots", nil)
	add(bruno, "bot", "pilot", map[string]any{"everyone": true, "needs": []string{"knots"}})
	add(ana, "routine", "tides", nil)
	add(bruno, "bot", "idea", map[string]any{"publish": false})
	add(carla, "bot", "idea", nil)                              // waits for a review
	add(carla, "skill", "knots", map[string]any{"body": "two"}) // so does this change
	add(carla, "bot", "idea", map[string]any{"body": "two"})
	add(ana, "bot", "closed", nil) // the team's, and then only ana's
	for _, i := range ana.catalog(t).Items {
		if i.Slug == "closed" {
			ana.must(t, 204, "PUT", fmt.Sprintf("/company/catalog/%d/people", i.ID), map[string]any{"private": true, "people": []map[string]any{{"email": "ana@example.test", "role": "own"}}})
		}
	}
	// Another is proposed to everyone from there, and is not only the team's afterwards.
	add(ana, "bot", "ferry", nil)
	for _, i := range ana.catalog(t).Items {
		if i.Slug == "ferry" {
			at := fmt.Sprintf("/company/catalog/%d", i.ID)
			ana.must(t, 204, "PUT", at+"/people", map[string]any{"private": true, "people": []map[string]any{{"email": "bruno@example.test", "role": "own"}}})
			bruno.must(t, 204, "POST", at+"/propose", nil)
		}
	}
	for _, p := range ana.catalog(t).Proposals {
		if p.Slug == "ferry" && p.State == "proposed" {
			ana.must(t, 204, "POST", fmt.Sprintf("/company/revisions/%d/publish", p.ID), nil)
		}
	}
	for _, i := range ana.catalog(t).Items {
		if i.Slug == "ferry" && (i.Private || i.GroupID != nil) {
			t.Error("not everyone's:", i)
		}
	}
	add(bruno, "context", "context", map[string]any{"body": "Harbor rules."})
	add(bruno, "bot", "gone", nil)
	for _, i := range bruno.catalog(t).Items {
		if i.Slug == "gone" {
			bruno.must(t, 204, "DELETE", fmt.Sprintf("/company/catalog/%d", i.ID), nil)
		}
	}
	// One that ana has shared with the team.
	ana.must(t, 204, "POST", "/company/catalog", written("bot", "lent", map[string]any{"private": true}))
	for _, i := range ana.catalog(t).Items {
		if strings.HasPrefix(i.Slug, "lent-") {
			ana.must(t, 204, "PUT", fmt.Sprintf("/company/catalog/%d/people", i.ID), map[string]any{"private": true,
				"people": []map[string]any{{"email": "ana@example.test", "role": "own"}, {"groupId": team, "role": "edit", "given": true}}})
		}
	}

	ana.must(t, 204, "DELETE", fmt.Sprintf("/company/admin/groups/%d", team), nil)

	for _, c := range []struct {
		who        *tester
		slug, want string
	}{
		{bruno, "knots", "own private=true mine=true"}, // the pilot needs it
		{bruno, "pilot", "own private=true mine=true"},
		{bruno, "tides", "own private=true mine=false"},
		{carla, "knots", "use private=true mine=true"},
		{carla, "pilot", "use private=true mine=true"},
		{carla, "tides", "use private=true mine=false"},
		{carla, "lent", "edit private=true mine=true"},
		{carla, "idea", "own private=true mine=false"},
		{ana, "tides", "own private=true mine=false"},
		{ana, "lent", "own private=true mine=true"},
		{ana, "pilot", ""},
		{bruno, "gone", ""},
	} {
		if got := c.who.item(t, c.slug); got != c.want {
			t.Errorf("%s has %s: %q instead of %q", c.who.name, c.slug, got, c.want)
		}
	}
	// The change that waited is carla's own copy now, next to the team's.
	bodies := map[string]string{}
	for _, i := range carla.catalog(t).Items {
		if i.Kind == "skill" && strings.HasPrefix(i.Slug, "knots") {
			bodies[i.Role] = i.Body
		}
	}
	if bodies["own"] != "two" || bodies["use"] != "one" {
		t.Error("the change that waited is lost:", bodies)
	}
	if got := bruno.item(t, "idea"); got != "own private=true mine=false" {
		t.Error("the other idea is lost:", got)
	}
	if got := bruno.item(t, "closed"); got != "" {
		t.Error("the team sees what was only for ana:", got)
	}
	for _, i := range bruno.catalog(t).Items {
		if i.Slug == "pilot" {
			// For everyone, it would lack its skill.
			ana.must(t, 409, "PUT", fmt.Sprintf("/company/catalog/%d/people", i.ID), map[string]any{"private": false, "people": []map[string]any{}})
		}
	}
	// It is still theirs to change, with the skill that it had.
	bruno.must(t, 204, "POST", "/company/catalog", written("bot", "pilot", map[string]any{"needs": []string{"knots"}, "body": "two"}))
	carla.must(t, 409, "POST", "/company/catalog", written("bot", "pilot", nil))
	bruno.must(t, 409, "POST", "/company/catalog", written("bot", "other", map[string]any{"needs": []string{"knots"}, "private": true}))
	var left int
	a.pool.QueryRow(ctx, "select count(*) from catalog_items where slug = 'gone' or group_id = $1", team).Scan(&left)
	if left != 0 {
		t.Error("still there:", left)
	}
}

func checkProposePrivate(t *testing.T, a *App, ana, bruno, carla, dora *tester) {
	bruno.must(t, 204, "POST", "/company/catalog", written("bot", "compass", map[string]any{"private": true}))
	bruno.must(t, 204, "POST", "/company/catalog", written("bot", "diary", map[string]any{"private": true, "publish": false}))
	for _, p := range dora.catalog(t).Proposals {
		if strings.HasPrefix(p.Slug, "diary") {
			t.Error("something private waits for a review that nobody asked for")
		}
	}
	var id int64
	var slug string
	for _, i := range bruno.catalog(t).Items {
		if strings.HasPrefix(i.Slug, "compass-") {
			id, slug = i.ID, i.Slug
		}
	}
	at := fmt.Sprintf("/company/catalog/%d", id)
	share := func(private bool, who *tester) (int, []byte) {
		return who.do(t, "PUT", at+"/people", map[string]any{"private": private, "people": []map[string]any{
			{"email": "bruno@example.test", "role": "own"}, {"email": "carla@example.test", "role": "edit"}}})
	}
	if status, out := share(true, bruno); status != 204 {
		t.Fatal(status, string(out))
	}
	waiting := func(who *tester) (n int, revision int64, body string, can bool) {
		for _, p := range who.catalog(t).Proposals {
			if p.ItemID == id && p.State == "proposed" {
				n, revision, body, can = n+1, p.ID, p.Body, p.CanPublish
			}
		}
		return n, revision, body, can
	}
	carla.must(t, 403, "POST", at+"/propose", nil) // only its owner
	bruno.must(t, 204, "POST", at+"/propose", nil)
	bruno.must(t, 204, "POST", at+"/propose", nil) // twice is once
	n, first, _, can := waiting(dora)
	if n != 1 || !can {
		t.Fatal("whoever decides sees:", n, can)
	}
	if n, _, _, can := waiting(bruno); n != 1 || can {
		t.Error("its owner sees:", n, can)
	}
	if n, _, _, _ := waiting(carla); n != 0 {
		t.Error("whoever may change it was asked too")
	}
	// It once was of a team, whose lead cannot open it.
	var team int64
	if err := a.pool.QueryRow(t.Context(), "with g as (insert into groups (name) values ('Compass') returning id), m as (insert into group_members (group_id, user_id, editor) select id, $2, true from g), i as (update catalog_items set group_id = (select id from g) where id = $1) select id from g", id, carla.id).Scan(&team); err != nil {
		t.Fatal(err)
	}
	if n, err := a.q.ProposalsWaiting(t.Context(), db.ProposalsWaitingParams{Person: carla.id}); n != 0 || err != nil {
		t.Error("the team's lead is told to review it:", n, err)
	}
	for _, undo := range []string{"update catalog_items set group_id = null where group_id = $1", "delete from groups where id = $1"} {
		if _, err := a.pool.Exec(t.Context(), undo, team); err != nil {
			t.Fatal(err)
		}
	}
	decide := func(revision int64, how string) string { return fmt.Sprintf("/company/revisions/%d/%s", revision, how) }
	bruno.must(t, 403, "POST", decide(first, "publish"), nil)
	carla.must(t, 403, "POST", decide(first, "publish"), nil)
	if dora.item(t, slug) != "" {
		t.Error("it is seen before anyone said yes")
	}

	// A change while it waits: nobody publishes what they have not seen.
	carla.must(t, 204, "POST", "/company/catalog", written("bot", slug, map[string]any{"body": "two", "publish": false}))
	n, second, body, _ := waiting(dora)
	if n != 1 || second == first || body != "two" {
		t.Error("after a change:", n, body)
	}
	dora.must(t, 404, "POST", decide(first, "publish"), nil)

	dora.must(t, 204, "POST", decide(second, "reject"), map[string]any{"note": "Shorter."})
	if n, _, _, _ := waiting(dora); n != 0 || bruno.item(t, slug) != "own private=true mine=true" {
		t.Error("after a no")
	}
	// Its owner answers with a change, which asks again.
	bruno.must(t, 204, "POST", "/company/catalog", written("bot", slug, map[string]any{"body": "short", "publish": false}))
	_, third, _, _ := waiting(ana)
	dora.must(t, 204, "POST", decide(third, "publish"), nil)
	if got := ana.item(t, slug); got != "own private=false mine=false" {
		t.Error("everyone has:", got)
	}
	if got := bruno.item(t, slug); got != "use private=false mine=true" {
		t.Error("its author has:", got)
	}
	var history []struct{ Body string }
	if _, out := dora.do(t, "GET", at+"/history", nil); json.Unmarshal(out, &history) != nil || len(history) != 1 || history[0].Body != "short" {
		t.Error("what was private before shows:", history)
	}
	// From now on it changes through reviews, like any other of the company.
	bruno.must(t, 204, "POST", "/company/catalog", written("bot", slug, map[string]any{"body": "three"}))
	if n, _, body, _ := waiting(dora); n != 1 || body != "three" {
		t.Error("a later change:", n, body)
	}
	if status, out := share(true, ana); status != 204 {
		t.Fatal(status, string(out))
	}
	if n, _, _, _ := waiting(ana); n != 0 {
		t.Error("what waited would give it to everyone again")
	}
}

func checkBackupNotice(t *testing.T, a *App) {
	ctx := context.Background()
	mails := make(chan string, 10)
	server, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	go func() {
		for {
			c, err := server.Accept()
			if err != nil {
				return
			}
			fmt.Fprint(c, "220 hello\r\n")
			said, inside := "", false
			for buffer := make([]byte, 4096); ; {
				n, err := c.Read(buffer)
				if err != nil {
					break
				}
				said += string(buffer[:n])
				if inside {
					if !strings.HasSuffix(said, "\r\n.\r\n") {
						continue
					}
					inside = false
				} else if strings.HasSuffix(said, "DATA\r\n") {
					inside = true
					fmt.Fprint(c, "354 go\r\n")
					continue
				}
				fmt.Fprint(c, "250 ok\r\n")
			}
			mails <- said
		}
	}()
	old := a.Config
	defer func() { a.Config = old }()
	a.SMTPURL, a.EmailFrom = "smtp://"+server.Addr().String(), "workspace@example.test"
	a.Restic = nil
	b := &Backups{App: a}
	got := func() (all []string) {
		for {
			select {
			case one := <-mails:
				all = append(all, one)
			case <-time.After(300 * time.Millisecond):
				return all
			}
		}
	}
	fail := func() {
		t.Helper()
		state, err := setting[backupState](ctx, a.q, "backup")
		if err != nil {
			t.Fatal(err)
		}
		done, stop := context.WithTimeout(ctx, time.Minute)
		defer stop()
		b.attempt(done, state)
		if state, _ = setting[backupState](ctx, a.q, "backup"); state.Problem == "" {
			t.Fatal("it did not fail")
		}
	}
	fail()
	all := got()
	if len(all) != 1 || !strings.Contains(all[0], "ana@example.test") || !strings.Contains(all[0], "The backup failed") {
		t.Error("told:", all)
	}
	fail()
	if all := got(); len(all) != 0 {
		t.Error("told again:", all)
	}
	// Once one worked, the next failure is news.
	if err := b.save(ctx, backupState{Last: time.Now()}); err != nil {
		t.Fatal(err)
	}
	fail()
	if all := got(); len(all) != 1 {
		t.Error("told after one that worked:", all)
	}
	a.pool.Exec(ctx, "delete from settings where key = 'backup'")
}

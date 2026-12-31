package main

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

type marketItem struct {
	ID, Revision                      int64
	Slug, Role, Kind, Body, Icon      string
	Private, Everyone, Mine, Verified bool
	CanPublish                        bool
	GroupID                           *int64
	Files                             map[string]string
}

func (p *tester) market(t *testing.T, slug string) (found marketItem) {
	t.Helper()
	for _, i := range p.catalog(t).Items {
		if i.Slug == slug || i.Private && strings.HasPrefix(i.Slug, slug+"-") {
			return p.whole(t, i.ID)
		}
	}
	return marketItem{}
}

// whole is one of them with its texts and files, which the list leaves out.
func (p *tester) whole(t *testing.T, id int64) (item marketItem) {
	t.Helper()
	status, body := p.do(t, "GET", fmt.Sprintf("/company/catalog/%d", id), nil)
	if status != 200 || json.Unmarshal(body, &item) != nil {
		t.Fatal(status, string(body))
	}
	return item
}

// checkMarket: who publishes what, with reviews and without.
func checkMarket(t *testing.T, a *App, ana, bruno, carla, dora *tester, person func(string, string) *tester) {
	ctx := context.Background()
	const at = "/company/catalog"
	mark := func(who *tester, want int, slug string, in map[string]any) {
		t.Helper()
		i := ana.market(t, slug)
		if _, there := in["revision"]; !there {
			in["revision"] = i.Revision
		}
		who.must(t, want, "PATCH", fmt.Sprintf("%s/%d", at, i.ID), in)
	}
	write := func(who *tester, want int, kind, slug string, more map[string]any) {
		t.Helper()
		who.must(t, want, "POST", at, written(kind, slug, more))
	}
	is := func(who *tester, slug, body, role string, verified bool) {
		t.Helper()
		if i := who.market(t, slug); i.Body != body || i.Role != role || i.Verified != verified {
			t.Errorf("%s sees %s: %q %q verified=%t, not %q %q verified=%t", who.name, slug, i.Body, i.Role, i.Verified, body, role, verified)
		}
	}
	open := func(on bool) {
		t.Helper()
		ana.must(t, 204, "PUT", "/company/admin/settings", map[string]any{"openMarket": on})
	}
	proposed := func(who *tester, slug string) (id int64, can bool) {
		for _, p := range who.catalog(t).Proposals {
			if p.Slug == slug && p.State == "proposed" {
				id, can = p.ID, p.CanPublish
			}
		}
		return id, can
	}
	decide := func(who *tester, want int, revision int64, how string) {
		t.Helper()
		who.must(t, want, "POST", fmt.Sprintf("/company/revisions/%d/%s", revision, how), map[string]any{})
	}
	defer open(false)

	// Reviewed: what a member writes waits, and what is approved is verified.
	write(bruno, 204, "skill", "chart-tides", nil)
	if i := carla.market(t, "chart-tides"); i.Revision != 0 {
		t.Error("published without a review")
	}
	first, can := proposed(bruno, "chart-tides")
	if can {
		t.Error("its author may approve it")
	}
	decide(bruno, 403, first, "publish")
	decide(dora, 204, first, "publish")
	is(carla, "chart-tides", "one", "use", true)
	bruno.must(t, 403, "PUT", "/company/admin/settings", map[string]any{"openMarket": true})
	dora.must(t, 403, "PUT", "/company/admin/settings", map[string]any{"openMarket": true})

	// Open: it is there at once, theirs to change, and not verified.
	open(true)
	write(bruno, 204, "skill", "knots-guide", map[string]any{"everyone": true})
	is(carla, "knots-guide", "one", "use", false)
	is(bruno, "knots-guide", "one", "edit", false)
	if i := bruno.market(t, "knots-guide"); !i.Mine || i.Everyone || !i.CanPublish {
		t.Error("its author has:", i)
	}
	if carla.market(t, "knots-guide").Mine {
		t.Error("everyone got what a member published")
	}
	write(bruno, 204, "skill", "knots-guide", map[string]any{"body": "two", "everyone": true})
	is(carla, "knots-guide", "two", "use", false)
	if ana.market(t, "knots-guide").Everyone {
		t.Error("its author gave it to everyone")
	}
	// Someone else's version of it waits, for its author or an editor. What is verified always waits.
	write(carla, 204, "skill", "knots-guide", map[string]any{"body": "carla's"})
	is(ana, "knots-guide", "two", "own", false)
	write(bruno, 204, "skill", "chart-tides", map[string]any{"body": "two"})
	is(carla, "chart-tides", "one", "use", true)
	// The company's instructions are nobody's to change, and neither is a team's.
	write(bruno, 204, "context", "context", map[string]any{"body": "Mine now."})
	for _, i := range carla.catalog(t).Items {
		if i.Kind == "context" && i.Body == "Mine now." {
			t.Error("a member changed the instructions")
		}
	}

	// Verified, a later version waits while the verified one stays in use.
	mark(bruno, 403, "knots-guide", map[string]any{"verified": true})
	mark(bruno, 403, "knots-guide", map[string]any{"everyone": true})
	mark(dora, 409, "knots-guide", map[string]any{"verified": true, "revision": 1}) // not the one they looked at
	mark(dora, 204, "knots-guide", map[string]any{"verified": true})
	is(bruno, "knots-guide", "two", "use", true)
	write(bruno, 204, "skill", "knots-guide", map[string]any{"body": "three"})
	is(carla, "knots-guide", "two", "use", true)
	mark(dora, 204, "knots-guide", map[string]any{"verified": false})
	is(bruno, "knots-guide", "two", "edit", false)

	// A verified bot needs verified skills, and they stay so while it does.
	write(bruno, 204, "bot", "sailor", map[string]any{"needs": []string{"knots-guide"}})
	mark(dora, 409, "sailor", map[string]any{"verified": true})
	mark(dora, 204, "knots-guide", map[string]any{"verified": true})
	mark(dora, 204, "sailor", map[string]any{"verified": true})
	mark(dora, 409, "knots-guide", map[string]any{"verified": false})
	mark(dora, 204, "sailor", map[string]any{"verified": false})

	// For everyone: who comes later has it too, and nobody can take it off.
	mark(dora, 204, "sailor", map[string]any{"everyone": true})
	mark(dora, 409, "sailor", map[string]any{"verified": false})
	mark(dora, 409, "sailor", map[string]any{"everyone": true, "verified": false})
	eva := person("eva", "member")
	if i := eva.market(t, "sailor"); !i.Mine || !i.Everyone || !i.Verified {
		t.Error("a new person has:", i)
	}
	if i := eva.market(t, "knots-guide"); !i.Mine {
		t.Error("a new person lacks the skill that it needs:", i)
	}
	mark(dora, 204, "sailor", map[string]any{"everyone": false, "verified": false})
	if eva.market(t, "sailor").Mine {
		t.Error("it stayed")
	}

	// Private, for everyone, and private again.
	write(bruno, 204, "skill", "own-log", map[string]any{"private": true})
	log := bruno.market(t, "own-log")
	people := func(who *tester, want int, private bool) {
		t.Helper()
		who.must(t, want, "PUT", fmt.Sprintf("%s/%d/people", at, log.ID), map[string]any{"private": private, "people": []map[string]any{{"email": "bruno@example.test", "role": "own"}}})
	}
	people(bruno, 204, false)
	is(carla, log.Slug, "one", "use", false)
	mark(dora, 204, log.Slug, map[string]any{"verified": true})
	people(dora, 204, true)
	if i := bruno.market(t, log.Slug); i.Verified || !i.Private {
		t.Error("private and verified:", i)
	}

	// Opened by whoever looks after the company's, it is verified, and its author no longer changes it alone.
	write(bruno, 204, "bot", "harbor-master", map[string]any{"private": true})
	boat := bruno.market(t, "harbor-master")
	bruno.must(t, 204, "PUT", fmt.Sprintf("%s/%d/people", at, boat.ID), map[string]any{"private": true, "people": []map[string]any{
		{"email": "bruno@example.test", "role": "own"}, {"email": "dora@example.test", "role": "own"}, {"email": "carla@example.test", "role": "edit"}}})
	dora.must(t, 204, "PUT", fmt.Sprintf("%s/%d/people", at, boat.ID), map[string]any{"private": false, "people": []map[string]any{{"email": "bruno@example.test", "role": "own"}, {"email": "carla@example.test", "role": "edit"}}})
	write(bruno, 204, "bot", boat.Slug, map[string]any{"body": "two"})
	write(carla, 204, "bot", boat.Slug, map[string]any{"body": "three"})
	is(carla, boat.Slug, "one", "use", true)

	// Reviewed again: what nobody verified stays in use, and nobody approves their own.
	write(bruno, 204, "routine", "morning-tides", nil)
	open(false)
	is(carla, "morning-tides", "one", "use", false)
	write(bruno, 204, "routine", "morning-tides", map[string]any{"body": "two"})
	is(carla, "morning-tides", "one", "use", false)
	if i := bruno.market(t, "morning-tides"); i.CanPublish {
		t.Error("its author still publishes")
	}
	waits, can := proposed(bruno, "morning-tides")
	if waits == 0 || can {
		t.Fatal("the change waits:", waits, can)
	}
	decide(bruno, 403, waits, "publish")
	decide(dora, 204, waits, "publish")
	is(carla, "morning-tides", "two", "use", true)
	people(bruno, 403, false)

	// What waited when reviews were turned off is published by writing it again.
	write(carla, 204, "skill", "star-map", nil)
	open(true)
	write(carla, 204, "skill", "star-map", map[string]any{"body": "two"})
	is(bruno, "star-map", "two", "use", false)

	checkBrief(t, bruno, carla)

	var asked int
	if a.pool.QueryRow(ctx, "select count(*) from audit where action in ('verify', 'unverify', 'add for everyone')").Scan(&asked); asked < 5 {
		t.Error("not in the audit:", asked)
	}
}

// checkBrief: what the chat asks for has the names and faces of the whole answer, without its texts and files.
func checkBrief(t *testing.T, bruno, carla *tester) {
	const at = "/company/catalog"
	type row struct {
		ID         int64
		Slug       string
		Mine       bool
		Title      string
		Settings   json.RawMessage
		Body       string
		Files      map[string]string
		CanPublish bool
	}
	get := func(who *tester, path string) []row {
		t.Helper()
		var out struct{ Items []row }
		if status, text := who.do(t, "GET", path, nil); status != 200 || json.Unmarshal([]byte(text), &out) != nil {
			t.Fatal(path, status, text)
		}
		return out.Items
	}
	bruno.must(t, 204, "POST", at, written("bot", "lookout", map[string]any{"private": true, "settings": map[string]any{"icon": "data:image/png;base64,AAAA"}, "files": map[string]string{"notes.md": "Look."}}))
	lookout := bruno.market(t, "lookout")
	bruno.must(t, 204, "PUT", fmt.Sprintf("%s/%d/people", at, lookout.ID), map[string]any{"private": true, "people": []map[string]any{
		{"email": "bruno@example.test", "role": "own"}, {"email": "carla@example.test", "role": "use"}}})
	carla.must(t, 204, "PUT", fmt.Sprintf("%s/%d/mine", at, lookout.ID), nil)
	for who, can := range map[*tester]bool{bruno: true, carla: false} {
		full, brief := get(who, at), get(who, at+"?brief")
		if len(full) != len(brief) {
			t.Fatalf("%s sees %d items and %d in brief", who.name, len(full), len(brief))
		}
		found := false
		for n, i := range full {
			b := brief[n]
			if b.ID != i.ID || b.Mine != i.Mine || b.Title != i.Title || string(b.Settings) != string(i.Settings) || b.Body != "" || len(b.Files) > 0 {
				t.Errorf("%s sees %v, and in brief %v", who.name, i, b)
			}
			if i.ID == lookout.ID {
				one := who.whole(t, i.ID)
				found = i.Mine && i.Body == "" && len(i.Files) == 0 && one.Body == "one" && one.Files["notes.md"] == "Look." && i.CanPublish == can && one.CanPublish == can && b.CanPublish == can
			}
		}
		if !found {
			t.Errorf("%s does not see the private bot as it is", who.name)
		}
	}
}

// checkSharedAutomations: who gets one, that the copy is theirs, and that they learn of a newer version.
func checkSharedAutomations(t *testing.T, bruno, carla, dora *tester) {
	const at, mine = "/company/catalog", "/company/automations"
	type link struct {
		Task          string
		Item          int64
		Shared, Newer bool
	}
	links := func(who *tester) (list []link) {
		t.Helper()
		status, out := who.do(t, "GET", mine, nil)
		if err := json.Unmarshal([]byte(out), &list); status != 200 || err != nil {
			t.Fatal(status, err, out)
		}
		return list
	}
	write := func(body string, more map[string]any) {
		t.Helper()
		in := written("routine", "bilge-check", map[string]any{"body": body, "task": "bruno's"})
		maps.Copy(in, more)
		bruno.must(t, 204, "POST", at, in)
	}
	write("one", map[string]any{"private": true})
	item := bruno.market(t, "bilge-check")
	if got := links(bruno); len(got) != 1 || got[0] != (link{"bruno's", item.ID, true, false}) {
		t.Error("its author has:", got)
	}
	if carla.item(t, "bilge-check") != "" {
		t.Error("carla sees it before it is shared")
	}
	copied := func(who *tester, want int, task string, revision int64) {
		t.Helper()
		who.must(t, want, "PUT", mine+"/"+task, map[string]any{"item": item.ID, "revision": revision})
	}
	copied(carla, 403, "a", item.Revision)
	people := func(list ...map[string]any) {
		t.Helper()
		bruno.must(t, 204, "PUT", fmt.Sprintf("%s/%d/people", at, item.ID), map[string]any{"private": true, "people": append(list, map[string]any{"email": "bruno@example.test", "role": "own"})})
	}
	people(map[string]any{"email": "carla@example.test", "role": "use"})
	if dora.item(t, "bilge-check") != "" || carla.item(t, "bilge-check") != "use private=true mine=false" {
		t.Error("shared with carla:", dora.item(t, "bilge-check"), carla.item(t, "bilge-check"))
	}
	copied(carla, 409, "a", 1) // a version of something else
	copied(carla, 204, "a", item.Revision)
	copied(carla, 204, "b", item.Revision)
	if !carla.market(t, "bilge-check").Mine {
		t.Error("carla does not have it")
	}

	// Another time is each person's own, other words are news.
	write("one", map[string]any{"slug": item.Slug, "schedule": map[string]any{"type": "interval", "everyMs": 3600000}})
	for _, l := range links(carla) {
		if l.Newer {
			t.Error("another time is news:", l)
		}
	}
	write("two", map[string]any{"slug": item.Slug})
	if got := links(carla); len(got) != 2 || !got[0].Newer || got[0].Shared {
		t.Error("carla is not told:", got)
	}
	if got := links(bruno); len(got) != 1 || got[0].Newer || !got[0].Shared {
		t.Error("its author has:", got)
	}
	copied(carla, 204, "a", carla.market(t, "bilge-check").Revision)
	for _, l := range links(carla) {
		if l.Newer != (l.Task == "b") {
			t.Error("after updating one:", l)
		}
	}

	// Sharing a copy as something new leaves the first behind.
	carla.must(t, 204, "POST", at, written("routine", "bilge-mine", map[string]any{"private": true, "task": "b"}))
	copied(carla, 204, "b", carla.market(t, "bilge-check").Revision)
	if carla.market(t, "bilge-mine").Mine || !carla.market(t, "bilge-check").Mine {
		t.Error("the task is a copy of one thing at a time")
	}

	// The last copy decides whether they have it.
	carla.must(t, 204, "DELETE", mine+"/a", nil)
	if !carla.market(t, "bilge-check").Mine {
		t.Error("the other copy counts too")
	}
	carla.must(t, 204, "DELETE", mine+"/b", nil)
	if carla.market(t, "bilge-check").Mine {
		t.Error("carla still has it")
	}
	people()
	if carla.item(t, "bilge-check") != "" {
		t.Error("carla still sees it")
	}
	bruno.must(t, 204, "POST", fmt.Sprintf("%s/%d/propose", at, item.ID), nil)
	// Published, its author's next version waits, and what is in use is no news to them.
	for _, p := range dora.catalog(t).Proposals {
		if p.ItemID == item.ID && p.State == "proposed" {
			dora.must(t, 204, "POST", fmt.Sprintf("/company/revisions/%d/publish", p.ID), nil)
		}
	}
	write("three", map[string]any{"slug": item.Slug})
	if got := links(bruno); bruno.market(t, item.Slug).Body != "two" || len(got) != 1 || got[0].Newer {
		t.Error("while it waits:", got)
	}
	for _, p := range dora.catalog(t).Proposals {
		if p.ItemID == item.ID && p.State == "proposed" {
			dora.must(t, 204, "POST", fmt.Sprintf("/company/revisions/%d/reject", p.ID), map[string]any{"note": "Shorter"})
		}
	}
	if got := links(bruno); len(got) != 1 || !got[0].Newer {
		t.Error("sent back, theirs differs from what is in use:", got)
	}

	// What someone runs is old even while its author asks to go back to it.
	copied(carla, 204, "c", carla.market(t, item.Slug).Revision)
	write("three", map[string]any{"slug": item.Slug})
	for _, p := range dora.catalog(t).Proposals {
		if p.ItemID == item.ID && p.State == "proposed" {
			dora.must(t, 204, "POST", fmt.Sprintf("/company/revisions/%d/publish", p.ID), nil)
		}
	}
	write("two", map[string]any{"slug": item.Slug})
	if got := links(carla); len(got) != 1 || !got[0].Newer {
		t.Error("carla runs what is no longer in use:", got)
	}
	carla.must(t, 204, "DELETE", mine+"/c", nil)
}

func TestIcons(t *testing.T) {
	c := Config{WebDir: t.TempDir()}
	os.MkdirAll(filepath.Join(c.WebDir, "assets/logos"), 0o700)
	for _, name := range []string{"github", "googledrive", "linear", "gitlab"} {
		os.WriteFile(filepath.Join(c.WebDir, "assets/logos", name+".svg"), nil, 0o600)
	}
	for _, one := range []struct{ title, about, want string }{
		{"Code review", "Reviews a merge request in GitLab", "logo:gitlab"},
		{"Resumen de reunión", "Escribe el acta de una reunión", "glyph:calendar"},
		{"Traducción de contratos", "Traduce al alemán", "glyph:languages"},
		{"Invoice check", "Looks for mistakes in an invoice", "glyph:receipt"},
		{"Care plan", "What to do", noGlyph},
		{"Weekly (draft)", "Email to the team", "glyph:pen-line"},      // the title counts for more, whatever it ends with
		{"Jira helper", "Works with tickets in Jira", "glyph:headset"}, // no logo here
	} {
		if got := c.guessIcon(one.title, one.about); got != one.want {
			t.Errorf("%s: %s instead of %s", one.title, got, one.want)
		}
	}
	for _, one := range []struct{ address, name, want string }{
		{"https://mcp.example.test/mcp", "Google Drive", "logo:googledrive"},
		{"https://mcp.example.test/mcp", "GitHub (reading)", "logo:github"},
		{"https://mcp.linear.app/sse", "Our issues", "logo:linear"},
		{"http://localhost:1", "../../secret", ""},
		{"", "", ""},
	} {
		if got := c.logoFor(one.address, one.name); got != one.want {
			t.Errorf("%s: %q instead of %q", one.name, got, one.want)
		}
	}
	for _, one := range []struct{ service, icon, want string }{
		{"GitHub", "code", "logo:github"}, {"Nobody", "code", "glyph:code"}, {"", " scale\n", "glyph:scale"}, {"", "skull", ""}, {"../x", "<svg>", ""},
	} {
		if got := c.iconFrom(one.service, one.icon); got != one.want {
			t.Errorf("%v: %q", one, got)
		}
	}
	for icon, ok := range map[string]bool{"": true, "logo:github": true, "glyph:pen-line": true, "data:image/webp;base64,AA==": true, "logo:../x": false, "data:image/svg+xml;base64,AA==": false, "https://a.test/x.png": false, "face:a:b:c": false} {
		raw, _ := json.Marshal(map[string]string{"icon": icon})
		if iconOK("skill", raw) != ok {
			t.Error("icon of a skill:", icon)
		}
	}

	// The web can draw all of them.
	web, err := os.ReadFile("../web/src/company/shared/glyphs.ts")
	if err != nil {
		t.Fatal(err)
	}
	drawn := map[string]bool{}
	for _, found := range regexp.MustCompile(`(?m)^  "?([a-z-]+)"?: \w+,$`).FindAllStringSubmatch(string(web), -1) {
		drawn[found[1]] = true
	}
	for _, g := range glyphs {
		if !drawn[g.name] {
			t.Error("the web lacks:", g.name)
		}
	}
	if !drawn[strings.TrimPrefix(noGlyph, "glyph:")] || len(drawn) != len(glyphs)+1 {
		t.Error("the web has others:", len(drawn), len(glyphs)+1)
	}
}

// A model chooses once, the cheapest one, and what it makes up is not used.
func TestPickIcon(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	ctx := t.Context()
	a := newApp(ctx, t.TempDir())
	a.envs.Models = []string{"m/dear", "m/router", "m/small"}
	clear := func() {
		a.pool.Exec(context.Background(), "truncate users, usage, catalog_items restart identity cascade")
	}
	clear()
	defer clear()
	user, err := signIn(ctx, a.q, "picker@example.test", "picker", "member")
	if err != nil {
		t.Fatal(err)
	}
	answer, asked := "", []string{}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			fmt.Fprint(w, `{"data":[{"id":"m/router","pricing":{"prompt":"-1","completion":"-1"}},{"id":"m/dear","pricing":{"prompt":"0.01","completion":"0.01"}},{"id":"m/small","pricing":{"prompt":"0.0001","completion":"0.0001"}}]}`)
			return
		}
		var in struct{ Model string }
		json.NewDecoder(r.Body).Decode(&in)
		asked = append(asked, in.Model)
		if answer == "" {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": answer}}}, "usage": map[string]float64{"cost": 0.0001}})
	}))
	defer provider.Close()
	a.OpenRouterURL = provider.URL

	icon := func(slug, says string) (got, topic string) {
		t.Helper()
		answer = says
		var id int64
		if err := a.pool.QueryRow(ctx, "insert into catalog_items (kind, slug) values ('skill', $1) returning id", slug).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := a.pool.Exec(ctx, "with r as (insert into catalog_revisions (item_id, title, description, body, author_id, state) values ($1, 'Invoice check', 'x', 'x', $2, 'published') returning id) update catalog_items set current_revision = (select id from r) where id = $1", id, user.ID); err != nil {
			t.Fatal(err)
		}
		a.pickIcons(ctx)
		a.pool.QueryRow(ctx, "select icon, topic from catalog_items where id = $1", id).Scan(&got, &topic)
		return got, topic
	}
	if got, topic := icon("one", `{"topic": "Finance and legal", "service": "", "icon": "scale"}`); got != "glyph:scale" || topic != "Finance and legal" {
		t.Error("chosen:", got, topic)
	}
	if got, topic := icon("two", `{"topic": "Pirates", "service": "Nobody", "icon": "skull"}`); got != "glyph:receipt" || topic != noTopic {
		t.Error("made up:", got, topic)
	}
	if got, topic := icon("three", ""); got != "" || topic != "" {
		t.Error("no answer:", got, topic)
	}
	if len(asked) != 3 || asked[0] != "m/small" {
		t.Error("asked:", asked) // what has an icon is not asked again
	}
}

func TestScheduleOK(t *testing.T) {
	for raw, want := range map[string]bool{
		`{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1,5]}`:              true,
		`{"type":"fixed_time","timeOfDay":"09:00"}`:                               true,
		`{"type":"fixed_time","timeOfDay":"09:00","more":["15:30"],"monthDay":0}`: true,
		`{"type":"once","runAt":"2027-01-01T09:00:00.000Z"}`:                      true,
		`{"type":"interval","everyMs":3600000}`:                                   true,
		`{"type":"webhook"}`:                                                      true,
		// Any of these would break the page of whoever reviews it.
		`{"type":"fixed_time","timeOfDay":"09:00","weekdays":"x"}`: false,
		`{"type":"fixed_time","timeOfDay":"09:00","more":["x"]}`:   false,
		`{"type":"fixed_time","timeOfDay":"09:00","monthDay":31}`:  false,
		`{"type":"fixed_time","timeOfDay":"09:00","more":null}`:    false,
		`{"type":"once","runAt":"soon"}`:                           false,
		`{"type":"other"}`:                                         false,
		``:                                                         false,
	} {
		if scheduleOK([]byte(raw)) != want {
			t.Error(raw)
		}
	}
}

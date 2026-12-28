package main

import (
	"cmp"
	"context"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// Whether a real model chooses icons that make sense, and what that costs. Not a check of each push, because it costs a cent:
// OPENROUTER_API_KEY=... scripts/test-server.sh -run TestIconEval -v
func TestIconEval(t *testing.T) {
	key := os.Getenv("OPENROUTER_API_KEY")
	if key == "" {
		t.Skip("needs OPENROUTER_API_KEY")
	}
	ctx := t.Context()
	a := newApp(ctx, t.TempDir())
	a.OpenRouterURL, a.OpenRouterKey = "https://openrouter.ai", key
	a.envs.Models = []string{cmp.Or(os.Getenv("MODEL"), "deepseek/deepseek-v4.1-flash")}
	a.WebDir = "../../.t3-source/apps/web/public" // the logos
	clear := func() {
		a.pool.Exec(context.Background(), "truncate users, usage, catalog_items restart identity cascade")
	}
	clear()
	defer clear()
	user, err := signIn(ctx, a.q, "eval@example.test", "eval", "member")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct{ title, about, want string }{ // any of these is right
		{"Release notes", "Write release notes from the merged pull requests in our GitHub repository", "logo:github"},
		{"Merge request helper", "Review merge requests on GitLab before a person does", "logo:gitlab"},
		{"Board tidy-up", "Close old cards on our Trello board", "logo:trello"},
		{"Bandeja de entrada", "Ordena los correos de Gmail y propone respuestas", "logo:gmail logo:googlegmail"},
		{"File finder", "Find documents in Google Drive", "logo:googledrive"},
		{"Resumen del canal", "Resume lo que se dijo ayer en un canal de Slack", "logo:slack"},
		{"Campaign numbers", "Weekly report on HubSpot campaigns", "logo:hubspot"},
		{"Design handoff", "Turn a Figma file into a list of tasks for developers", "logo:figma"},
		{"Shop orders", "Look up orders in Shopify", "logo:shopify"},
		{"Issue writer", "Write good Jira issues", "logo:jira"},
		{"Offer writer", "Write an offer for a customer in our style", "glyph:file-text glyph:pen-line glyph:handshake"},
		{"Invoice check", "Find mistakes in an invoice before it is paid", "glyph:receipt"},
		{"Política de vacaciones", "Responde preguntas sobre días libres", "glyph:calendar glyph:sun glyph:plane glyph:book-open"},
		{"Contract review", "Point out risky clauses in a contract", "glyph:scale glyph:shield-check"},
		{"Traductor", "Traduce textos al alemán con nuestros términos", "glyph:languages"},
		{"Meeting minutes", "Turn a transcript into minutes with tasks", "glyph:notebook-pen glyph:list-checks glyph:mic glyph:file-text"},
		{"Tone of voice", "How our company writes to customers", "glyph:pen-line glyph:megaphone glyph:message-circle glyph:mic glyph:book-open"},
		{"Complaints", "Answer an unhappy customer", "glyph:headset glyph:message-circle glyph:handshake"},
		{"Entrevistas", "Prepara preguntas para una entrevista de trabajo", "glyph:user-round-check glyph:users glyph:clipboard-list glyph:message-circle"},
		{"Forecast", "Estimate next quarter's sales", "glyph:trending-up glyph:chart-column"},
		{"SQL helper", "Write queries for our data warehouse", "glyph:database logo:postgresql"},
		{"Spreadsheet cleaner", "Fix dates and duplicates in a CSV file", "glyph:table"},
		{"Slides", "Make a presentation from a text", "glyph:presentation"},
		{"Newsletter", "Write the monthly newsletter", "glyph:mail glyph:newspaper"},
		{"Trip planner", "Plan a business trip with flights and hotel", "glyph:plane glyph:map glyph:hotel"},
		{"Presupuesto", "Calcula el presupuesto de un proyecto", "glyph:calculator glyph:banknote glyph:piggy-bank"},
		{"Welcome", "What a new colleague needs to know in the first week", "glyph:graduation-cap glyph:handshake glyph:users glyph:book-open glyph:user-round-check"},
		{"Bug report", "Turn a complaint about our app into a bug report", "glyph:bug"},
		{"Naming", "Find a name for a product", "glyph:lightbulb glyph:tag glyph:brain glyph:package glyph:pen-line glyph:sparkles"},
		{"Password reset", "Explain how to get access again", "glyph:key-round"},
		// Named, but not what it is about.
		{"Spelling", "Correct spelling in any text, such as an email in Gmail or a page in Notion", "glyph:spell-check"},
		{"Weekly plan", "Plan the week from Google Calendar, Slack and Jira", "glyph:calendar glyph:list-checks"},
	}
	var wait sync.WaitGroup
	var lock sync.Mutex
	right, byWords := 0, 0
	slowest := time.Duration(0)
	slots := make(chan bool, 8)
	for n, c := range cases {
		wait.Go(func() {
			slots <- true
			defer func() { <-slots }()
			var id int64
			if err := a.pool.QueryRow(ctx, "insert into catalog_items (kind, slug) values ('skill', $1) returning id", "s"+string(rune('a'+n/26))+string(rune('a'+n%26))).Scan(&id); err != nil {
				t.Error(err)
				return
			}
			start, got := time.Now(), ""
			err := a.pickIcon(ctx, user, id, c.title, c.about)
			took := time.Since(start)
			a.pool.QueryRow(ctx, "select icon from catalog_items where id = $1", id).Scan(&got)
			want := strings.Fields(c.want)
			lock.Lock()
			defer lock.Unlock()
			slowest = max(slowest, took)
			if slices.Contains(want, a.guessIcon(c.title, c.about)) {
				byWords++
			}
			if slices.Contains(want, got) {
				right++
				return
			}
			t.Logf("%s: %s instead of %s %v", c.title, got, c.want, err)
		})
	}
	wait.Wait()
	var usd float64
	a.pool.QueryRow(ctx, "select coalesce(sum(usd), 0)::float8 from usage").Scan(&usd)
	t.Logf("%d of %d right, %d by the words alone, %.5f USD for each, the slowest took %s", right, len(cases), byWords, usd/float64(len(cases)), slowest.Round(time.Millisecond))
	if right < len(cases)*9/10 {
		t.Error("too many are wrong")
	}
}

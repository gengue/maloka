package main

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"platform/internal/t3"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

// The list of tools only needs the names of the bots. A job needs all of the bot, or it works without instructions.
func TestAJobHasTheTextsOfItsBot(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, ana := t.Context(), person("ana")
	for _, query := range []string{
		"insert into catalog_items (kind, slug, everyone) values ('bot', 'pilot', true)",
		`insert into catalog_revisions (item_id, author_id, title, description, body, files, state)
			select i.id, u.id, 'Pilot', 'Brings ships in.', 'Mind the sandbank.', '{"tides.md": "High at noon."}', 'published' from catalog_items i, users u where i.slug = 'pilot' and u.name = 'ana'`,
		"update catalog_items i set current_revision = r.id from catalog_revisions r where r.item_id = i.id",
	} {
		if _, err := a.pool.Exec(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	// T3 Code, with a chat at work, and a helper of it. A job is done as soon as it is given.
	var task, job atomic.Value
	there := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.CloseNow()
		for {
			var in struct {
				ID, Tag string
				Payload struct{ Type, Task, CommandID string }
			}
			if wsjson.Read(r.Context(), conn, &in) != nil {
				return
			}
			if in.Payload.Type == "delegated_task.request" {
				task.Store(in.Payload.Task)
				job.Store("node:delegated-task:" + in.Payload.CommandID)
			}
			chat := map[string]any{"thread": map[string]any{"id": "main-1"}, "runs": []any{map[string]any{"id": "run-1", "status": "running"}}}
			if id := job.Load(); id != nil {
				chat["subagents"] = []any{map[string]any{"id": id, "status": "completed", "result": "Moored."}}
			}
			wsjson.Write(r.Context(), conn, map[string]any{"_tag": "Exit", "requestId": in.ID,
				"exit": map[string]any{"_tag": "Success", "value": map[string]any{"kind": "snapshot", "projection": chat,
					"snapshot": map[string]any{"threads": []any{map[string]any{"id": "main-1", "status": "running"},
						map[string]any{"id": "helper-1", "status": "running", "lineage": map[string]any{"relationshipToParent": "subagent"}}}}}}})
		}
	}))
	defer there.Close()
	old := t3.Transport.DialContext
	defer func() { t3.Transport.DialContext = old }()
	t3.Transport.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, there.Listener.Addr().String())
	}
	a.envs.of(ana.ID).ready = true

	from := "main-1"
	ask := func(method, params string) string {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/bots", strings.NewReader(`{"id":1,"method":"`+method+`","params":`+params+`}`))
		r.Header.Set("X-Chat", from)
		if err := a.botsTool(w, r, ana); err != nil {
			t.Fatal(err)
		}
		return w.Body.String()
	}
	if list := ask("tools/list", "{}"); !strings.Contains(list, "- pilot (@Pilot): Brings ships in.") {
		t.Error("the list does not say what the bot does:", list)
	}
	for _, from = range []string{"", "helper-1", "someone-else"} {
		if out := ask("tools/call", `{"name":"ask_bots","arguments":{"jobs":[{"bot":"pilot","request":"Sink her."}]}}`); !strings.Contains(out, "Do it yourself") || task.Load() != nil {
			t.Errorf("%q gives a job: %s", from, out)
		}
	}
	from = "main-1"
	if out := ask("tools/call", `{"name":"ask_bots","arguments":{"jobs":[{"bot":"pilot","request":"Bring her in."}]}}`); !strings.Contains(out, "Moored.") {
		t.Error("no answer:", out)
	}
	given, _ := task.Load().(string)
	for _, want := range []string{"Mind the sandbank.", "High at noon.", "Bring her in."} {
		if !strings.Contains(given, want) {
			t.Errorf("the job is without %q: %s", want, given)
		}
	}
}

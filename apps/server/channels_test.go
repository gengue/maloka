package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"platform/db"
	"platform/internal/richtext"
	"platform/internal/t3"
)

const sample = "# Tides\n\nHigh at **noon**, _low_ at `six`.\nSee [the table](https://example.test/t).\n\n- one\n  - inner **bold**\n- two\n\n1. first\n2. second\n\n```sh\necho *hi*\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<users/all> done"

func TestGoogleText(t *testing.T) {
	want := "*Tides*\n\nHigh at *noon*, _low_ at `six`.\nSee <https://example.test/t|the table>.\n\n• one\n    • inner *bold*\n• two\n\n1. first\n2. second\n\n```\necho *hi*\n```\n\n*a* | *b*\n1 | 2\n\n<\u200busers/all> done"
	if got := googleText(sample); got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestClickUpText(t *testing.T) {
	raw, _ := json.Marshal(clickUpText(sample))
	for _, want := range []string{
		`{"attributes":{"bold":true},"text":"noon"}`,
		`{"attributes":{"link":"https://example.test/t"},"text":"the table"}`,
		`{"attributes":{},"text":"one"},{"attributes":{"list":{"list":"bullet"}},"text":"\n"}`,
		`{"attributes":{"indent":1,"list":{"list":"bullet"}},"text":"\n"}`,
		`{"attributes":{"list":{"list":"ordered"}},"text":"\n"}`,
		`{"attributes":{"code-block":{"code-block":"plain"}},"text":"\n"}`,
	} {
		if !strings.Contains(string(raw), want) {
			t.Errorf("missing %s in %s", want, raw)
		}
	}
}

func TestTextOfHTML(t *testing.T) {
	const source = "- [x] paid\n- [ ] sent\n\n<!-- a > b -->\n\n<div>\nFive &amp; <b>six</b>\n</div>\n\nbye"
	if got, want := googleText(source), "• [x] paid\n• [ ] sent\n\n\nFive & six\n\nbye"; got != want {
		t.Errorf("%q", got)
	}
	var rich strings.Builder
	if err := richtext.Markdown.Convert([]byte(source), &rich); err != nil || !strings.Contains(rich.String(), "<p>Five &amp; six</p>") {
		t.Error(rich.String(), err)
	}
}

func checkChannels(t *testing.T, a *App, ana, bruno *tester) {
	ctx := t.Context()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	// ClickUp, with one task.
	var lock sync.Mutex
	comments, said := []map[string]any{}, ""
	comment := func(who, text string) {
		lock.Lock()
		defer lock.Unlock()
		time.Sleep(5 * time.Millisecond) // ClickUp's times have no more than milliseconds
		comments = append([]map[string]any{{"date": strconv.FormatInt(time.Now().UnixMilli(), 10), "comment_text": text, "user": map[string]any{"id": 5, "username": who}}}, comments...)
		time.Sleep(5 * time.Millisecond)
	}
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lock.Lock()
		defer lock.Unlock()
		switch {
		case r.Method == "POST":
			raw, _ := io.ReadAll(r.Body)
			said = string(raw)
			io.WriteString(w, "{}")
		case strings.HasSuffix(r.URL.Path, "/comment"):
			json.NewEncoder(w).Encode(map[string]any{"comments": comments})
		default:
			io.WriteString(w, `{"name":"Paint the lighthouse"}`)
		}
	}))
	defer service.Close()
	defer func(before string) { a.ClickUpURL = before }(a.ClickUpURL)
	a.ClickUpURL = service.URL

	var space, channel int64
	if err := a.pool.QueryRow(ctx, "insert into users (email, name, space) values ('desk space', 'Desk', true) returning id").Scan(&space); err != nil {
		t.Fatal(err)
	}
	defer a.pool.Exec(context.Background(), "delete from users where id = $1", space)
	exec("insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')", space, ana.id)
	channel, err := a.q.AddChannel(ctx, db.AddChannelParams{Kind: "clickup", Title: "Desk", SpaceID: &space, Address: "desk", Secret: []byte{}})
	if err != nil {
		t.Fatal(err)
	}
	if err := a.q.SetChannelSecret(ctx, db.SetChannelSecretParams{ID: channel, Secret: a.seal(clickUpKey{User: 7}, ofChannel(channel))}); err != nil {
		t.Fatal(err)
	}

	asked, gone, during, failure := "", false, func() {}, error(nil)
	a.asks = func(_ context.Context, _ db.User, first bool, q t3.Question) (string, error) {
		if gone && !first {
			return "", t3.ErrChatGone
		}
		asked = q.Text
		during()
		return "ok", failure
	}
	n := 0
	mention := func(m incoming) (state, note string) {
		t.Helper()
		asked, n = "", n+1
		m.Email, m.Delivery, m.Place = "ana@example.test", strconv.Itoa(n), "T"
		if m.Conversation == "" {
			m.Conversation = "task:T"
		}
		if _, err := a.q.AddChannelMessage(ctx, db.AddChannelMessageParams{ChannelID: channel, Delivery: m.Delivery, Conversation: m.Conversation, Payload: encode(m)}); err != nil {
			t.Fatal(err)
		}
		a.answerNext(ctx, channel, m.Conversation)
		if err := a.pool.QueryRow(ctx, "select state, note from channel_messages where channel_id = $1 and delivery = $2", channel, m.Delivery).Scan(&state, &note); err != nil {
			t.Fatal(err)
		}
		return state, note
	}

	comment("Ben", "the ladder is broken")
	during = func() { comment("Ben", "the budget is 500") }
	if state, note := mention(incoming{Text: "one"}); state != "answered" || !strings.Contains(asked, "Paint the lighthouse") || !strings.Contains(asked, "the ladder is broken") {
		t.Error("the first question:", state, note, asked)
	}
	during = func() {}
	if mention(incoming{Text: "two"}); !strings.Contains(asked, "the budget is 500") || strings.Contains(asked, "ladder") || strings.Contains(asked, "lighthouse") {
		t.Error("what was written while it answered:", asked)
	}
	if mention(incoming{Text: "now yours", Assigned: true}); !strings.Contains(asked, "Paint the lighthouse") {
		t.Error("a task that is assigned after a question about it is not read again:", asked)
	}
	gone = true
	if mention(incoming{Text: "three"}); !strings.Contains(asked, "Paint the lighthouse") || !strings.Contains(asked, "ladder") {
		t.Error("a new chat for one that is gone:", asked)
	}
	gone = false

	failure = fmt.Errorf("%w: x\x00%s", t3.ErrAsked, strings.Repeat("é", 200))
	if state, note := mention(incoming{Text: "four"}); state != "refused" || len(note) < 290 {
		t.Error("a long reason that is cut inside a letter:", state, note)
	}
	failure = nil

	exec("update channel_messages set at = now() - interval '40 days' where channel_id = $1", channel)
	exec("update channel_chats set at = now() - interval '40 days' where channel_id = $1", channel)
	if err := a.q.ForgetChannelMessages(ctx); err != nil {
		t.Fatal(err)
	}
	if list, err := a.q.Channels(ctx); err != nil || len(list) != 1 || time.Since(list[0].LastAt) > 41*24*time.Hour {
		t.Error("a quiet channel looks as if it was never used:", list, err)
	}

	// A bot that only some people have.
	ana.must(t, 204, "POST", "/company/catalog", written("bot", "keeper", map[string]any{"private": true, "publish": false}))
	bruno.must(t, 204, "POST", "/company/catalog", written("bot", "hermit", map[string]any{"private": true, "publish": false}))
	bot := func(slug string) (id int64) {
		t.Helper()
		if err := a.pool.QueryRow(ctx, "select id from catalog_items where slug like $1", slug+"-%").Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	keeper, hermit := bot("keeper"), bot("hermit")
	if status, out := ana.do(t, "POST", "/company/admin/channels", map[string]any{"kind": "clickup", "title": "x", "key": "k", "spaceId": space, "itemId": keeper}); status != 400 || !strings.Contains(string(out), "does not have this bot") {
		t.Error("a private bot is offered to a team space:", status, string(out))
	}
	for _, one := range []struct {
		item int64
		in   incoming
		may  bool
	}{
		{keeper, incoming{Text: "a", Conversation: "a"}, false},                // the space does not have it
		{hermit, incoming{Text: "b", Conversation: "b", Private: true}, false}, // an administrator may open it, and their assistant does not have it
		{keeper, incoming{Text: "c", Conversation: "c", Private: true}, true},
	} {
		exec("update channels set item_id = $2 where id = $1", channel, one.item)
		if state, note := mention(one.in); strings.HasPrefix(asked, "$bot-") != one.may || (state == "answered") != one.may {
			t.Error(one.in.Text, state, note, asked, said)
		}
	}
	exec("delete from catalog_items where id = any($1)", []int64{keeper, hermit})
}

package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestOpenGroups(t *testing.T) {
	google := func(state, audience string, guests bool) chatGroup {
		var s listedSpace
		s.AccessSettings.AccessState, s.AccessSettings.Audience, s.ExternalUserAllowed = state, audience, guests
		return s.group()
	}
	if g := google("DISCOVERABLE", "audiences/default", false); !g.Open || g.Audience != "" {
		t.Error("a group that everyone can join is open")
	}
	if g := google("DISCOVERABLE", "audiences/crew", false); !g.Open || g.Audience == "" {
		t.Error("an administrator has to say who the crew is")
	}
	if !(slackChannel{ID: "C1", IsChannel: true}).group().Open {
		t.Error("a public channel is open")
	}
	for name, g := range map[string]chatGroup{
		"private": google("PRIVATE", "", false), "seen by all, joined by invitation": google("DISCOVERABLE", "", false),
		"with guests": google("DISCOVERABLE", "audiences/default", true), "unknown": google("", "", false),
		"private in Slack": slackChannel{IsChannel: true, IsPrivate: true}.group(), "with another company": slackChannel{IsChannel: true, Shared: true}.group(),
		"soon with another company": slackChannel{IsChannel: true, PendingToShare: true}.group(), "archived": slackChannel{IsChannel: true, IsArchived: true}.group(),
		"a direct message": slackChannel{}.group(),
	} {
		if g.Open {
			t.Errorf("%s: what is said there would reach everyone", name)
		}
	}
}

func TestOnlyWhatEveryoneThereSees(t *testing.T) {
	if (writtenMessage{Text: "Only for you", PrivateMessageViewer: &struct{ Name string }{"users/1"}}).counts() {
		t.Error("a message that only one person sees is left out")
	}
}

func TestLink(t *testing.T) {
	for name, want := range map[string]string{
		"spaces/A/messages/T.M": "https://chat.google.com/room/A/T/M",
		"spaces/A/messages/T":   "https://chat.google.com/room/A",
	} {
		if got := (writtenMessage{Name: name}).link(); got != want {
			t.Errorf("%s: %s", name, got)
		}
	}
}

func TestSlackTime(t *testing.T) {
	const ts = "1512085950.000216"
	if got := slackStamp(slackTime(ts)); got != ts {
		t.Error("a message would be read twice, or never:", got)
	}
}

func TestSlackWords(t *testing.T) {
	s := &slack{names: map[string]string{"U1": "Bruno"}}
	got, err := s.plain(t.Context(), "<@U1> asks in <#C1|general>, <!here>: a &lt; b, see <https://x.test/a|the plan> or <https://x.test/b>")
	if want := "@Bruno asks in #general, @here: a < b, see the plan (https://x.test/a) or https://x.test/b"; err != nil || got != want {
		t.Error(got, err)
	}
}

func TestInParts(t *testing.T) {
	zone := time.FixedZone("", 3600)
	at := func(text, size string) chatMessage {
		when, _ := time.Parse(time.RFC3339, text)
		return chatMessage{At: when, Text: size}
	}
	long := strings.Repeat("a", longestRead)
	all := []chatMessage{at("2026-01-01T22:30:00Z", "a"), at("2026-01-01T23:30:00Z", "b")} // the second is after midnight there
	for i := range mostRead/longestRead + 1 {
		all = append(all, at(fmt.Sprintf("2026-01-03T10:00:%02dZ", i), long))
	}
	parts := inParts(all, zone)
	if len(parts) != 4 || len(parts[0]) != 1 || len(parts[1]) != 1 || len(parts[2]) != mostRead/longestRead || len(parts[3]) != 1 {
		t.Error(len(parts), "parts")
	}
	all[len(all)-1].At = all[len(all)-2].At
	if parts := inParts(all, zone); len(parts) != 3 {
		t.Error("two of the same moment stay together, or the second would never be read after a failure")
	}
}

func TestRivals(t *testing.T) {
	one, two, gone := int64(1), int64(2), int64(9)
	all := []db.NotesForRow{{ID: 4, Against: &gone}, {ID: 3}, {ID: two, Against: &one}, {ID: one}}
	if out := rivals(all); len(out) != 2 || out[one].ID != two || out[two].ID != one {
		t.Error("both know of each other, and one whose rival is gone stands alone:", out)
	}
}

func checkListening(t *testing.T, a *App, ana *tester) {
	ctx := t.Context()
	seen, answer := "", ""
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			io.WriteString(w, `{"data":[{"id":"m/one","pricing":{"prompt":"0","completion":"0"}}]}`)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		seen = string(raw)
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": answer}}}})
	}))
	defer provider.Close()
	defer func(before string) { a.OpenRouterURL = before }(a.OpenRouterURL)
	a.OpenRouterURL = provider.URL
	user, err := a.q.User(ctx, ana.id)
	if err != nil {
		t.Fatal(err)
	}
	if err := a.q.Listen(ctx, db.ListenParams{Place: "spaces/x", Name: "News", ReaderID: ana.id, Since: time.Now().Add(-time.Hour)}); err != nil {
		t.Fatal(err)
	}
	groups, err := a.q.Listened(ctx)
	if err != nil || len(groups) != 1 {
		t.Fatal(groups, err)
	}
	l := &Listening{App: a}
	at, _ := time.Parse(time.RFC3339, "2026-12-29T01:30:00Z")
	part := []chatMessage{{Text: "The rent is 900 from tomorrow", At: at, Link: "first"}, {Text: "ok", At: at, Link: "second"}}
	heard := func() (n int) {
		t.Helper()
		if err := a.pool.QueryRow(ctx, "select count(*) from notes where listened_id = $1", groups[0].ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	answer = `{"notes":[{"text":"The rent is 900 euros","message":"1","until":null}]}`
	if err := l.learn(ctx, nil, groups[0], user, part, part, time.FixedZone("", -5*3600)); err != nil || heard() != 0 {
		t.Error("a day that is left out saves notes:", heard(), err)
	}
	if !strings.Contains(seen, "2026-12-28T20:30:00-05:00") {
		t.Error("the model gets another day than the one people wrote on:", seen)
	}

	// A note is of use until its last day ends where the company is, and one that comes back stays.
	day := func(text string) pgtype.Date {
		d, _ := time.Parse(time.DateOnly, text)
		return pgtype.Date{Time: d, Valid: true}
	}
	old, err := a.q.AddHeardNote(ctx, db.AddHeardNoteParams{Text: "old", AuthorID: ana.id, ListenedID: &groups[0].ID, Until: day("2020-01-05")})
	if err != nil {
		t.Fatal(err)
	}
	ends := func(today string) bool {
		t.Helper()
		if err := a.q.EndPastNotes(ctx, day(today)); err != nil {
			t.Fatal(err)
		}
		note, err := a.q.NoteFor(ctx, db.NoteForParams{ID: old, UserID: ana.id})
		if err != nil {
			t.Fatal(err)
		}
		return note.EndedAt != nil
	}
	if ends("2020-01-05") {
		t.Error("it ends on its last day")
	}
	corrected, err := a.q.AddNote(ctx, db.AddNoteParams{Text: "new", AuthorID: ana.id})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.q.EndNotes(ctx, db.EndNotesParams{ReplacedBy: &corrected, Ids: []int64{old}}); err != nil {
		t.Fatal(err)
	}
	if _, err := a.q.ReviveReplaced(ctx, &corrected); err != nil {
		t.Fatal(err)
	}
	if ends("2020-01-06") {
		t.Error("what an undo brought back is gone again")
	}
}

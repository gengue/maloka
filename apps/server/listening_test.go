package main

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"platform/db"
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

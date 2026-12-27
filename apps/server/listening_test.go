package main

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"platform/db"
)

func TestOpenGroups(t *testing.T) {
	group := func(state, audience string, guests bool) (g chatGroup) {
		g.AccessSettings.AccessState, g.AccessSettings.Audience, g.ExternalUserAllowed = state, audience, guests
		return g
	}
	if !group("DISCOVERABLE", "audiences/default", false).open() {
		t.Error("a group that everyone can join is open")
	}
	for name, g := range map[string]chatGroup{
		"private": group("PRIVATE", "", false), "seen by all, joined by invitation": group("DISCOVERABLE", "", false),
		"with guests": group("DISCOVERABLE", "audiences/default", true), "unknown": {},
	} {
		if g.open() {
			t.Errorf("%s: what is said there would reach everyone", name)
		}
	}
}

func TestOnlyWhatEveryoneThereSees(t *testing.T) {
	if (chatMessage{Text: "Only for you", PrivateMessageViewer: &struct{ Name string }{"users/1"}}).counts() {
		t.Error("a message that only one person sees is left out")
	}
}

func TestLink(t *testing.T) {
	for name, want := range map[string]string{
		"spaces/A/messages/T.M": "https://chat.google.com/room/A/T/M",
		"spaces/A/messages/T":   "https://chat.google.com/room/A",
	} {
		if got := (chatMessage{Name: name}).link(); got != want {
			t.Errorf("%s: %s", name, got)
		}
	}
}

func TestInParts(t *testing.T) {
	zone := time.FixedZone("", 3600)
	at := func(text, size string) chatMessage {
		when, _ := time.Parse(time.RFC3339, text)
		return chatMessage{CreateTime: when, Text: size}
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
	all[len(all)-1].CreateTime = all[len(all)-2].CreateTime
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

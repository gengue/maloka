package main

import (
	"testing"
	"time"

	"platform/internal/t3"
)

func TestMadeBy(t *testing.T) {
	at := func(minute int) time.Time { return time.Date(2026, 1, 1, 9, minute, 0, 0, time.UTC) }
	work := func(from, to int, files ...string) []t3.Work {
		until := at(to)
		if to == 0 {
			return []t3.Work{{From: at(from), Files: files}}
		}
		return []t3.Work{{From: at(from), To: &until, Files: files}}
	}
	chats := map[string]chatWorked{}
	for _, one := range []chatWorked{
		{"offers", "", "offer-writer", work(0, 10)},
		{"notes", "", "", work(5, 15, "/home/node/work/notes.md")},
		{"main-1", "", "", work(20, 40)},
		{"thread:delegated-task:1", "main-1", "", work(22, 30)},
		{"helper", "notes", "", work(50, 55)},
		{"goes-on", "", "", work(58, 0)},
	} {
		chats[one.chat] = one
	}
	for name, want := range map[string]struct {
		file string
		at   time.Time
		chat string
	}{
		"the only one at work":             {"a.csv", at(2), "offers"},
		"two at work, and none says so":    {"a.csv", at(7), ""},
		"two at work, and one named it":    {"notes.md", at(7), "notes"},
		"nobody at work":                   {"a.csv", at(17), ""},
		"a bot, while the main chat waits": {"a.csv", at(25), "thread:delegated-task:1"},
		"the main chat, after the bot":     {"a.csv", at(35), "main-1"},
		"a helper is part of its chat":     {"a.csv", at(52), "notes"},
		"a chat that is still working":     {"a.csv", at(59), "goes-on"},
		"just before the next one started": {"a.csv", at(5).Add(-time.Millisecond), "offers"},
	} {
		got := madeBy(chats, true, want.file, want.at)
		if want.chat == "" && got != nil || want.chat != "" && (got == nil || got.Chat != want.chat) {
			t.Errorf("%s: %+v", name, got)
		}
	}
	if by := madeBy(chats, true, "a.csv", at(2)); by.Bot != "offer-writer" {
		t.Error("its bot is", by.Bot)
	}
	if madeBy(chats, false, "a.csv", at(2)) != nil || madeBy(chats, false, "notes.md", at(7)) == nil {
		t.Error("while some chats are not known, only one that named the file counts")
	}
}

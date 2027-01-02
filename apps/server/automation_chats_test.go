package main

import (
	"testing"
	"time"

	"platform/internal/t3"
)

func TestTheChatOfAnAutomation(t *testing.T) {
	chats := map[string]t3.Listed{"here": {}, "other": {}}
	task := func(id, mode, chat string) t3.Task {
		one := t3.Task{ID: id, ThreadMode: mode, ThreadID: chat, Enabled: true, ProjectID: "work"}
		one.Schedule.Type = "fixed_time"
		return one
	}
	changed := task("a~2", "continue", "")
	changed.Prompt = "Something else."
	off, away := task("a", "continue", "archived"), task("a", "continue", "archived")
	off.Enabled, away.Away = false, true
	elsewhere := task("a~2", "continue", "")
	elsewhere.ProjectID = "harbor"
	for name, one := range map[string]struct {
		tasks []t3.Task
		want  map[string]string
	}{
		"its other times follow the first run":  {[]t3.Task{task("a", "continue", ""), task("a~2", "continue", "here"), task("a~3", "continue", "")}, map[string]string{"a": "here", "a~3": "here"}},
		"before the first run there is nothing": {[]t3.Task{task("a", "continue", ""), task("a~2", "continue", "")}, nil},
		"an archived one is left":               {[]t3.Task{task("a", "continue", "archived"), task("a~2", "continue", "archived")}, map[string]string{"a": "", "a~2": ""}},
		"for the one that the others have":      {[]t3.Task{task("a", "continue", "archived"), task("a~2", "continue", "here")}, map[string]string{"a": "here"}},
		"also by a paused one":                  {[]t3.Task{off}, map[string]string{"a": ""}},
		"one of a project put away waits":       {[]t3.Task{away}, nil},
		"a new chat each time stays so":         {[]t3.Task{task("a", "new_thread", ""), task("a~2", "continue", "here")}, nil},
		"two that began at once come together":  {[]t3.Task{task("a~2", "continue", "other"), task("a", "continue", "here")}, map[string]string{"a~2": "here"}},
		"nor one changed on T3 Code's page":     {[]t3.Task{task("a", "continue", "here"), changed}, nil},
		"nor another automation":                {[]t3.Task{task("a", "continue", "here"), task("b", "continue", "")}, nil},
		"nor another project":                   {[]t3.Task{task("a", "continue", "here"), elsewhere}, nil},
	} {
		got := map[string]string{}
		for _, m := range moves(one.tasks, chats) {
			got[m.task.ID] = m.chat
		}
		if len(got) != len(one.want) {
			t.Errorf("%s: %v", name, got)
		}
		for id, chat := range one.want {
			if to, moved := got[id]; !moved || to != chat {
				t.Errorf("%s: %v", name, got)
			}
		}
	}
}

func TestAChatIsPutAwayOnlyIfNothingIsMissed(t *testing.T) {
	now := time.Now()
	ago := func(minutes int) *time.Time { at := now.Add(-time.Duration(minutes) * time.Minute); return &at }
	unread := ago(1)
	*unread = unread.Add(-time.Millisecond)
	for name, one := range map[string]struct {
		chat t3.Listed
		want bool
	}{
		"the first run":                 {t3.Listed{LatestRunCompletedAt: ago(1)}, true},
		"what came before was seen":     {t3.Listed{LatestRunCompletedAt: ago(1), LastResultAt: ago(60), LastVisitedAt: ago(50)}, true},
		"or put away":                   {t3.Listed{LatestRunCompletedAt: ago(1), LastResultAt: ago(60), UnsettledAt: ago(2)}, true},
		"what came before was not seen": {t3.Listed{LatestRunCompletedAt: ago(1), LastResultAt: ago(60), LastVisitedAt: ago(70), UnsettledAt: ago(80)}, false},
		"the person is there":           {t3.Listed{LatestRunCompletedAt: ago(1), LastVisitedAt: ago(0)}, false},
		"the person marked it unread":   {t3.Listed{LatestRunCompletedAt: ago(1), LastVisitedAt: unread}, false},
		"it is pinned":                  {t3.Listed{LatestRunCompletedAt: ago(1), PinnedAt: ago(90)}, false},
		"the person brought it back":    {t3.Listed{LatestRunCompletedAt: ago(1), SettledOverride: "active"}, false},
		"it was long ago":               {t3.Listed{LatestRunCompletedAt: ago(9)}, false},
		"it waits for another day":      {t3.Listed{LatestRunCompletedAt: ago(1), SnoozedUntil: ago(-60)}, false},
		"it waited until today":         {t3.Listed{LatestRunCompletedAt: ago(1), SnoozedUntil: ago(60)}, true},
		"it still works":                {t3.Listed{}, false},
	} {
		if mayBePutAway(one.chat, now) != one.want {
			t.Errorf("%s: not %v", name, one.want)
		}
	}
}

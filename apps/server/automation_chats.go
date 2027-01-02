package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"platform/internal/t3"
)

// T3 Code runs an automation in the same chat each time if it is told to. What it does not do is here: an automation with several
// times is several tasks for it, a chat that was archived makes each run fail, and "Nothing new." is an answer like any other.

// keepChats looks after the chats where automations go on.
func keepChats(ctx context.Context, address, token string, tasks []t3.Task, chats map[string]t3.Listed) (err error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	looked := map[string]bool{}
	for _, task := range tasks {
		if chat, there := chats[task.ThreadID]; there && !looked[task.ThreadID] && mayBePutAway(chat, time.Now()) {
			looked[task.ThreadID] = true
			err = errors.Join(err, t3.SettleQuiet(ctx, address, token, task.ThreadID, chat.Run, nothingNew))
		}
	}
	for _, next := range moves(tasks, chats) {
		err = errors.Join(err, t3.GoOn(ctx, address, token, next.task, next.chat))
	}
	return err
}

type move struct {
	task t3.Task
	chat string // empty: the next run starts one
}

// moves are the tasks that have to go on in another chat: that of the first time of their automation that has one, or a new one if
// theirs was archived. Those of a project that is put away wait, because it brings its chats back.
func moves(tasks []t3.Task, chats map[string]t3.Listed) (out []move) {
	tasks = slices.SortedFunc(slices.Values(tasks), func(x, y t3.Task) int {
		return cmp.Or(cmp.Compare(len(x.ID), len(y.ID)), cmp.Compare(x.ID, y.ID))
	})
	shared := map[string]string{}
	for _, task := range tasks {
		if _, there := chats[task.ThreadID]; there && shared[together(task)] == "" {
			shared[together(task)] = task.ThreadID
		}
	}
	for _, task := range tasks {
		if to := shared[together(task)]; !task.Away && task.OneChat() && to != task.ThreadID {
			out = append(out, move{task, to})
		}
	}
	return out
}

// together is the same for the tasks that the page shows as one automation (schedule.ts). One that was changed on T3 Code's own page
// stands alone.
func together(task t3.Task) string {
	if task.Schedule.Type != "fixed_time" {
		return task.ID
	}
	return fmt.Sprintf("%q", []string{automationOf(task.ID), task.ProjectID, task.Title, task.Prompt, fmt.Sprint(task.Schedule.Weekdays), task.GateScript, task.ThreadMode})
}

// mayBePutAway says whether a chat can go to Done if its last run, which ended a moment ago, had nothing new. Not if the person
// keeps it in sight, has looked at it since, or has not seen what came before.
func mayBePutAway(chat t3.Listed, now time.Time) bool {
	ended := chat.LatestRunCompletedAt
	if ended == nil || now.Sub(*ended) > 5*time.Minute || chat.SettledOverride != "" ||
		chat.PinnedAt != nil || chat.SnoozedUntil != nil && chat.SnoozedUntil.After(now) || chat.AutoSettleDisabledAt != nil {
		return false
	}
	if chat.LastVisitedAt != nil && chat.LastVisitedAt.Equal(ended.Add(-time.Millisecond)) {
		return false // the person marked it as unread
	}
	since := func(at, then *time.Time) bool { return at != nil && then != nil && !at.Before(*then) }
	return !since(chat.LastVisitedAt, ended) &&
		(chat.LastResultAt == nil || since(chat.LastVisitedAt, chat.LastResultAt) || since(chat.UnsettledAt, chat.LastResultAt))
}

// Package t3 is the only Go code that knows T3 Code's internal protocol. The web tests have their own client, tests/t3.ts.
package t3

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"maps"
	"net"
	"net/http"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

// Transport keeps connections to environments open between requests. They are near, so one that takes longer to connect
// went down by itself, and has to be turned on again.
var Transport = &http.Transport{MaxIdleConnsPerHost: 8, IdleConnTimeout: 30 * time.Second,
	DialContext: (&net.Dialer{Timeout: 3 * time.Second}).DialContext}

type Task struct {
	ID, Title, Prompt, LastRunStatus string
	Enabled                          bool
	LastRunAt, NextRunAt             *time.Time
	Schedule                         struct {
		Type, RunAt string
		Weekdays    []int
	}
	GateScript        string
	LastRunQueued     bool
	LastRunInProgress bool
	ProjectID         string
	ThreadID          string // the chat where it always goes on, if it has one
	ThreadMode        string
	Model             Model `json:"modelSelection"`
	Away              bool  `json:"-"` // its project is put away, and with it its chats
	whole             json.RawMessage
}

// Unfinished says whether the last run may still end in another way: it waits, it goes on, or T3 Code tries again by itself,
// which it does with a routine for one time whose folder could not be prepared.
func (t Task) Unfinished() bool {
	if t.LastRunQueued || t.LastRunInProgress {
		return true
	}
	if t.LastRunStatus != "failed" || t.Schedule.Type != "once" || t.LastRunAt == nil || t.NextRunAt == nil {
		return false
	}
	// Someone may also have run it by hand before its time, and that is not tried again.
	at, err := time.Parse(time.RFC3339, t.Schedule.RunAt)
	return err == nil && !t.LastRunAt.Before(at)
}

// OneChat says whether all its runs go to the same chat, which the first of them starts.
func (t Task) OneChat() bool {
	return t.ThreadMode == "continue" || t.ThreadMode == "fresh_session" || t.ThreadMode == "" && t.ThreadID != ""
}

// Model is what a chat or a routine uses.
type Model struct{ InstanceID, Model string }

func (t *Task) UnmarshalJSON(raw []byte) error {
	type plain Task
	err := json.Unmarshal(raw, (*plain)(t))
	t.whole = slices.Clone(raw)
	return err
}

// Waiting is a chat that cannot go on without the person.
type Waiting struct {
	Thread, Title, Request string
	Since                  time.Time
}

// Listed is a chat as the sidebar knows it. T3 Code leaves out those that were archived.
type Listed struct {
	Model           Model  `json:"modelSelection"`
	Run             string `json:"latestRunId"`
	SettledOverride string // "settled" if it is done, "active" if the person brought it back
	PinnedAt, SnoozedUntil, AutoSettleDisabledAt, UnsettledAt, LastVisitedAt,
	LastResultAt, // the last one before the latest run, if that was a routine's
	LatestRunCompletedAt *time.Time
}

// Busy says whether an agent is working, which routines there are, which chats wait for the person, and all chats.
func Busy(ctx context.Context, address, token string) (busy bool, tasks []Task, waits []Waiting, chats map[string]Listed, err error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	t, err := dial(ctx, address, token)
	if err != nil {
		return false, nil, nil, nil, err
	}
	defer t.conn.CloseNow()

	var list struct{ Tasks []Task }
	if err := t.call(ctx, "scheduledTasks.subscribe", nil, &list); err != nil {
		return false, nil, nil, nil, err
	}
	threads, projects, err := t.shell(ctx)
	if err != nil {
		return false, nil, nil, nil, err
	}
	for i, task := range list.Tasks {
		list.Tasks[i].Away = !slices.ContainsFunc(projects, func(p Project) bool { return p.ID == task.ProjectID && p.ArchivedAt == nil })
	}
	chats = map[string]Listed{}
	for _, thread := range threads {
		chats[thread.ID] = thread.Listed
		busy = busy || slices.Contains([]string{"preparing", "queued", "starting", "running"}, thread.Status)
		// What a helper asks goes to the chat that gave it the work, and a sign-in is renewed without anyone.
		if asks := thread.Asks; asks != nil && asks.Kind != "auth_refresh" && (asks.Blocking == nil || *asks.Blocking) &&
			thread.ArchivedAt == nil && !thread.helper() {
			waits = append(waits, Waiting{thread.ID, thread.Title, asks.ID, asks.CreatedAt})
		}
	}
	return busy, list.Tasks, waits, chats, nil
}

// thread is a chat in the list of all.
type thread struct {
	Listed
	ID, ProjectID, Title, Status string
	UpdatedAt                    time.Time
	ArchivedAt                   *time.Time
	Lineage                      struct{ ParentThreadID, RelationshipToParent string }
	Quiet                        bool `json:"latestRunQuiet"`
	Asks                         *struct {
		ID, Kind  string
		CreatedAt time.Time
		Blocking  *bool
	} `json:"pendingRuntimeRequest"`
}

// helper says whether another chat gave it its work.
func (t thread) helper() bool { return t.Lineage.RelationshipToParent == "subagent" }

func (t *connection) shell(ctx context.Context) ([]thread, []Project, error) {
	var shell struct {
		Kind     string
		Snapshot struct {
			Threads  []thread
			Projects []Project
		}
	}
	err := t.call(ctx, "orchestration.subscribeShell", nil, &shell)
	if err == nil && shell.Kind != "snapshot" {
		err = fmt.Errorf("unexpected %q", shell.Kind)
	}
	return shell.Snapshot.Threads, shell.Snapshot.Projects, err
}

// Change gives a routine another model, and the chat where it goes on as well, because that is the one such a routine uses. "Gone" says
// whether a model has to change: the person may have chosen another one a moment ago.
func Change(ctx context.Context, address, token string, task Task, to string, gone func(Model) bool) error {
	return talk(ctx, address, token, func(t *connection) error {
		if gone(task.Model) {
			if err := t.save(ctx, task, map[string]any{"modelSelection": Selection(to)}); err != nil {
				return err
			}
		}
		if task.ThreadID == "" {
			return nil
		}
		chat, err := t.chat(ctx, task.ThreadID)
		if errors.Is(err, ErrChatGone) {
			return nil
		} else if err != nil {
			return err
		}
		var has Model
		if json.Unmarshal(chat.Thread.ModelSelection, &has) != nil || !gone(has) {
			return nil
		}
		return t.command(ctx, map[string]any{"type": "thread.model-selection.set", "threadId": task.ThreadID, "modelSelection": Selection(to)})
	})
}

// GoOn makes a routine go on in this chat. Without one, its next run starts another.
func GoOn(ctx context.Context, address, token string, task Task, thread string) error {
	change := map[string]any{"threadId": thread}
	if thread == "" {
		change = map[string]any{"unbindThread": true}
	}
	return talk(ctx, address, token, func(t *connection) error { return t.save(ctx, task, change) })
}

// save changes a routine, unless it is no longer as we read it: whoever changed it in between, or a run that began, goes first.
func (t *connection) save(ctx context.Context, task Task, change map[string]any) error {
	var list struct{ Tasks []Task }
	if err := t.call(ctx, "scheduledTasks.subscribe", nil, &list); err != nil {
		return err
	}
	if !slices.ContainsFunc(list.Tasks, func(now Task) bool { return bytes.Equal(now.whole, task.whole) }) {
		return nil
	}
	var all map[string]json.RawMessage
	if err := json.Unmarshal(task.whole, &all); err != nil {
		return err
	}
	// Only what T3 Code takes when a person changes one. What is left out stays, also the secret of a webhook.
	save := map[string]any{"requireExisting": true}
	for _, name := range []string{"id", "title", "prompt", "enabled", "schedule", "projectId", "workspaceStrategy", "modelSelection", "runtimeMode", "interactionMode"} {
		save[name] = all[name]
	}
	maps.Copy(save, change)
	return t.call(ctx, "scheduledTasks.upsert", save, nil)
}

// Question is a message for a chat. Its numbers are chosen by whoever asks, so asking again after a failure does no harm.
type Question struct {
	Thread, Message, Title, Text string
	Models                       []string        // which it may use, as OpenCode calls them. A new chat takes the first
	Selection                    json.RawMessage // T3 Code's own way to say which model. Empty: the chat's, or one of Models
}

var (
	ErrChatGone = errors.New("the chat is not there anymore")
	ErrAsked    = errors.New("the agent could not finish")
	ErrNoAnswer = fmt.Errorf("%w: it gave no answer", ErrAsked) // it finished, and wrote nothing
)

// Ask puts a message in a chat, or starts one with it, and waits for the answer.
func Ask(ctx context.Context, address, token string, first bool, ask Question) (string, error) {
	t, err := dial(ctx, address, token)
	if err != nil {
		return "", err
	}
	defer t.conn.CloseNow()
	if err := t.send(ctx, address, token, first, ask); err != nil {
		return "", err
	}
	for wait := time.Second; ; {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(wait):
		}
		began := time.Now()
		chat, err := t.chat(ctx, ask.Thread)
		wait = pause(began)
		if err != nil {
			return "", err
		}
		if question := chat.asks(); question != "" {
			// Where this answer goes there are no question cards. The next message answers it.
			run, _ := chat.run(ask.Message)
			err := t.command(ctx, map[string]any{"type": "run.interrupt", "threadId": ask.Thread, "runId": run})
			return question, err
		}
		if done, answer, err := chat.outcome(ask.Message); done {
			return answer, err
		}
	}
}

// Tell puts a message in a chat and does not wait for the answer.
func Tell(ctx context.Context, address, token string, ask Question) error {
	return talk(ctx, address, token, func(t *connection) error {
		return t.send(ctx, address, token, false, ask)
	})
}

// pause is how long to wait before a chat is read again. All of it comes each time, so a long one is read less often.
func pause(began time.Time) time.Duration {
	return min(max(time.Second, 10*time.Since(began)), 10*time.Second)
}

// sending keeps two requests with the same message from both finding that it is not there yet.
// ponytail: messages share 64 locks, so an unrelated one may wait a little.
var sending [64]sync.Mutex

// send puts the message in the chat unless it is there.
func (t *connection) send(ctx context.Context, address, token string, first bool, ask Question) error {
	h := fnv.New32a()
	h.Write([]byte(ask.Message))
	lock := &sending[h.Sum32()%uint32(len(sending))]
	lock.Lock()
	defer lock.Unlock()
	chat, err := t.chat(ctx, ask.Thread)
	if err != nil && !errors.Is(err, ErrChatGone) || errors.Is(err, ErrChatGone) && !first {
		return err
	}
	if chat.has(ask.Message) {
		return nil
	}
	model := ask.Selection
	if len(model) == 0 {
		if model, err = chat.model(ask.Models); err != nil {
			return err
		}
	}
	if first {
		if err := MakeHome(ctx, address, token); err != nil {
			return err
		}
		return t.call(ctx, "orchestration.launchThread", map[string]any{
			"commandId": rand.Text(), "threadId": ask.Thread, "projectId": HomeProject, "title": ask.Title, "modelSelection": model,
			"runtimeMode": "full-access", "interactionMode": "default", "workspaceStrategy": map[string]string{"type": "root"},
			"initialMessage": map[string]any{"messageId": ask.Message, "text": ask.Text, "attachments": []any{}}}, nil)
	}
	return t.command(ctx, map[string]any{"type": "message.dispatch", "threadId": ask.Thread, "messageId": ask.Message, "text": ask.Text,
		"attachments": []any{}, "createdBy": "user", "creationSource": "web", "modelSelection": model,
		"dispatchMode": map[string]string{"type": "start_immediately"}})
}

// model is the one the chat has, or the first of those allowed if it has none of them.
func (c Chat) model(allowed []string) (json.RawMessage, error) {
	var has struct{ InstanceID, Model string }
	json.Unmarshal(c.Thread.ModelSelection, &has)
	if has.InstanceID != "" && has.InstanceID != "opencode" {
		return nil, fmt.Errorf("%w: this chat uses a subscription of its own, so it only goes on in the app", ErrAsked)
	}
	if slices.Contains(allowed, has.Model) {
		return c.Thread.ModelSelection, nil
	}
	return json.Marshal(Selection(allowed[0]))
}

// Selection is how T3 Code writes a model that the company pays for.
func Selection(model string) map[string]any {
	return map[string]any{"instanceId": "opencode", "model": model}
}

// Environment is the name that T3 Code gives itself in its addresses.
func Environment(ctx context.Context, address, token string) (string, error) {
	var about struct{ EnvironmentID string }
	err := request(ctx, address, token, "GET", "/.well-known/t3/environment", nil, &about)
	return about.EnvironmentID, err
}

// Stop ends what a chat is doing, if anything, with the jobs it gave.
func Stop(ctx context.Context, address, token, thread string) error {
	return talk(ctx, address, token, func(t *connection) error {
		if _, err := t.chat(ctx, thread); err != nil {
			return err
		}
		return t.command(ctx, map[string]any{"type": "thread.stop", "threadId": thread})
	})
}

// Settle puts a chat away, unless someone went on with it after this message.
func Settle(ctx context.Context, address, token, thread, message string) error {
	return talk(ctx, address, token, func(t *connection) error {
		chat, err := t.chat(ctx, thread)
		if err != nil {
			return err
		}
		run, _ := chat.run(message)
		return t.command(ctx, map[string]any{"type": "thread.settle", "threadId": thread, "expectedLatestRunId": run})
	})
}

// SettleQuiet does the same after this run of a routine, if it still is the last one and "quiet" says that its answer is nothing to look at.
func SettleQuiet(ctx context.Context, address, token, thread, run string, quiet func(answer string) bool) error {
	return talk(ctx, address, token, func(t *connection) error {
		chat, err := t.chat(ctx, thread)
		if err != nil || len(chat.Runs) == 0 {
			return err
		}
		last := chat.Runs[len(chat.Runs)-1]
		if _, answer, _ := chat.outcome(last.UserMessageID); last.ID != run || !quiet(answer) || !slices.ContainsFunc(chat.Messages, func(m written) bool {
			return m.ID == last.UserMessageID && m.ScheduledTaskID != ""
		}) {
			return nil
		}
		return t.command(ctx, map[string]any{"type": "thread.settle", "threadId": thread, "expectedLatestRunId": run})
	})
}

// Create makes an empty chat in a project, which T3 Code does not put among the finished ones after a week without use.
func Create(ctx context.Context, address, token, project, id, title string, model map[string]any) error {
	return talk(ctx, address, token, func(t *connection) error {
		err := t.command(ctx, map[string]any{"type": "thread.create", "threadId": id, "projectId": project, "title": title, "titleRenamed": true,
			"createdBy": "user", "creationSource": "web", "modelSelection": model,
			"runtimeMode": "full-access", "interactionMode": "default", "branch": nil, "worktreePath": nil})
		if err != nil {
			return err
		}
		return t.command(ctx, map[string]any{"type": "thread.auto-settle.set", "threadId": id, "enabled": false})
	})
}

func Read(ctx context.Context, address, token, id string) (Chat, error) {
	t, err := dial(ctx, address, token)
	if err != nil {
		return Chat{}, err
	}
	defer t.conn.CloseNow()
	return t.chat(ctx, id)
}

// Job is work that a chat gave to a subthread of its own. Its result stays empty until the first time it is done.
type Job struct {
	ID, ChildThreadID, Status string
	Result                    *string
}

func (j Job) Done() bool {
	return slices.Contains([]string{"completed", "failed", "cancelled", "interrupted"}, j.Status)
}

func (j Job) Answer() string {
	if j.Result == nil {
		return "It could not finish: " + j.Status
	}
	return *j.Result
}

const (
	jobID     = "node:delegated-task:"   // with the number of the command that gave it
	subthread = "thread:delegated-task:" // with the number of the command that started it
)

// Subthread is the id of the chat that Give starts with a number.
func Subthread(number string) string { return subthread + number }

// Give starts a subthread of a chat that is answering, or goes on with one of its own. Whoever gives a job also has to
// Take its answer or let T3 Code Bring it: until then it may stay where it is.
func Give(ctx context.Context, address, token string, parent Chat, first bool, ask Question) (job string, err error) {
	t, err := dial(ctx, address, token)
	if err != nil {
		return "", err
	}
	defer t.conn.CloseNow()
	if first {
		number := strings.TrimPrefix(ask.Thread, subthread)
		run, node := parent.atWork()
		err := t.commandAs(ctx, number, map[string]any{"type": "delegated_task.request", "createdBy": "agent", "creationSource": "mcp",
			"parentThreadId": parent.Thread.ID, "parentRunId": run, "parentNodeId": node, "task": ask.Text, "title": ask.Title, "modelSelection": ask.Selection,
			"runtimeMode": "full-access", "interactionMode": "default", "completionWake": waits})
		if err != nil {
			return "", err
		}
		return jobID + number, nil
	}
	err = t.commandAs(ctx, ask.Message, map[string]any{"type": "message.dispatch", "threadId": ask.Thread, "messageId": ask.Message, "text": ask.Text,
		"attachments": []any{}, "createdBy": "agent", "creationSource": "mcp", "senderThreadId": parent.Thread.ID, "modelSelection": ask.Selection,
		"dispatchMode": map[string]string{"type": "start_immediately"}})
	if err != nil {
		return "", err
	}
	job = jobID + ask.Message
	_ = t.wake(ctx, parent, job, waits) // if it fails, the answer only comes sooner
	return job, nil
}

// What T3 Code does with an answer while the chat that asked is still working.
const waits, comes = "settled_only", "always"

func (t *connection) wake(ctx context.Context, parent Chat, job, how string) error {
	return t.command(ctx, map[string]any{"type": "delegated_task.wake-policy", "parentThreadId": parent.Thread.ID, "taskId": job, "completionWake": how})
}

// Bring makes T3 Code bring the answer to a job as a message, also if it is there already.
func Bring(ctx context.Context, address, token string, parent Chat, job string) error {
	return talk(ctx, address, token, func(t *connection) error {
		return t.wake(ctx, parent, job, comes)
	})
}

// Take tells T3 Code that a chat which is answering has the result of a job, so that it does not come again as a message.
func Take(ctx context.Context, address, token string, parent Chat, job string) error {
	return talk(ctx, address, token, func(t *connection) error {
		run, _ := parent.atWork()
		return t.command(ctx, map[string]any{"type": "delegated_task.completion-delivery.acknowledge", "parentThreadId": parent.Thread.ID, "taskId": job, "observedByRunId": run})
	})
}

// Last says how the last message of a chat went.
func Last(ctx context.Context, address, token, thread string) (done bool, answer string, err error) {
	t, err := dial(ctx, address, token)
	if err != nil {
		return false, "", err
	}
	defer t.conn.CloseNow()
	chat, err := t.chat(ctx, thread)
	if err != nil {
		return false, "", err
	}
	last := ""
	for _, r := range chat.Runs {
		last = r.UserMessageID
	}
	return chat.outcome(last)
}

// Ran finds what a routine answered in its last run. It is quiet if it showed nothing at all, not even a page.
func Ran(ctx context.Context, address, token string, task Task) (answer string, quiet bool, err error) {
	t, err := dial(ctx, address, token)
	if err != nil {
		return "", false, err
	}
	defer t.conn.CloseNow()
	threads, _, err := t.shell(ctx)
	if err != nil {
		return "", false, err
	}
	if task.LastRunAt == nil {
		return "", false, nil
	}
	// In a chat where it goes on there are also its earlier runs, and there may be a later one already.
	latest, own := task.LastRunAt.Add(-time.Second), fmt.Sprintf("scheduled-task-message:%s:%d:", task.ID, task.LastRunAt.UnixMilli())
	for _, thread := range threads {
		if thread.UpdatedAt.Before(*task.LastRunAt) {
			continue
		}
		chat, err := t.chat(ctx, thread.ID)
		if err != nil {
			continue
		}
		for _, m := range chat.Messages {
			if m.ScheduledTaskID == task.ID && m.CreatedAt.After(latest) {
				_, answer, _ = chat.outcome(m.ID)
				run, _ := chat.run(m.ID)
				quiet, latest = thread.Quiet && thread.Run == run, m.CreatedAt
				if strings.HasPrefix(m.ID, own) {
					return answer, quiet, nil
				}
			}
		}
	}
	return answer, quiet, nil
}

// Work is when a chat was working, and on which files if it said so. "To" is empty while it goes on.
type Work struct {
	From  time.Time  `json:"from"`
	To    *time.Time `json:"to"`
	Files []string   `json:"files"`
}

type Worked struct {
	Chat, Parent string
	First        string // what it was asked first
	UpdatedAt    time.Time
	Work         []Work
}

// WorkSince reads the chats that went on after we last read them, the latest first, and gives each one to "keep".
func WorkSince(ctx context.Context, address, token string, read map[string]time.Time, keep func(Worked) error) error {
	return talk(ctx, address, token, func(t *connection) error {
		list, projects, err := t.shell(ctx)
		if err != nil {
			return err
		}
		folders := map[string]string{}
		for _, p := range projects {
			folders[p.ID] = p.WorkspaceRoot
		}
		slices.SortFunc(list, func(x, y thread) int { return y.UpdatedAt.Compare(x.UpdatedAt) })
		for _, thread := range list {
			if last, ok := read[thread.ID]; ok && !thread.UpdatedAt.After(last) {
				continue
			}
			chat, err := t.chat(ctx, thread.ID)
			if errors.Is(err, ErrChatGone) {
				continue
			} else if err != nil {
				return err
			}
			one := Worked{Chat: thread.ID, UpdatedAt: thread.UpdatedAt, Work: chat.work(thread.UpdatedAt)}
			for _, work := range one.Work {
				for i, name := range work.Files {
					if folder := folders[thread.ProjectID]; folder != "" && !path.IsAbs(name) {
						work.Files[i] = path.Join(folder, name)
					}
				}
			}
			if thread.helper() {
				one.Parent = thread.Lineage.ParentThreadID
			}
			if len(chat.Messages) > 0 {
				one.First = chat.Messages[0].Text
			}
			if err := keep(one); err != nil {
				return err
			}
		}
		return nil
	})
}

func (c Chat) work(until time.Time) []Work {
	out := []Work{}
	for _, r := range c.Runs {
		if r.StartedAt == nil {
			continue
		}
		one := Work{From: *r.StartedAt, To: r.CompletedAt, Files: []string{}}
		if one.To == nil && !r.working() {
			one.To = &until
		}
		for _, item := range c.Items {
			if item.Type != "file_change" || item.RunID != r.ID {
				continue
			}
			for _, change := range item.Changes {
				one.Files = append(one.Files, change.Path)
			}
			if len(item.Changes) == 0 {
				one.Files = append(one.Files, item.FileName)
			}
		}
		out = append(out, one)
	}
	return out
}

// Caller is the chat that uses a tool, by its id or by what its agent calls it. The chat of a helper is none: it answers to another chat.
func Caller(ctx context.Context, address, token, name string) (Chat, error) {
	if name == "" {
		return Chat{}, ErrChatGone
	}
	t, err := dial(ctx, address, token)
	if err != nil {
		return Chat{}, err
	}
	defer t.conn.CloseNow()
	threads, _, err := t.shell(ctx)
	if err != nil {
		return Chat{}, err
	}
	for _, thread := range threads {
		if thread.ID != name && !slices.Contains([]string{"running", "waiting"}, thread.Status) {
			continue
		}
		chat, err := t.chat(ctx, thread.ID)
		if errors.Is(err, ErrChatGone) {
			continue
		} else if err != nil {
			return Chat{}, err
		}
		found := thread.ID == name
		for _, agent := range chat.Agents {
			found = found || agent.Name.ID == name
		}
		if !found {
			continue
		}
		if thread.helper() {
			break
		}
		return chat, nil
	}
	return Chat{}, ErrChatGone
}

// Named finds a chat by its id, or by what its agent calls it.
func Named(ctx context.Context, address, token, name string) (id, title string, err error) {
	t, err := dial(ctx, address, token)
	if err != nil {
		return "", "", err
	}
	defer t.conn.CloseNow()
	list, _, err := t.shell(ctx)
	if err != nil {
		return "", "", err
	}
	for _, thread := range list {
		if thread.ID == name {
			return thread.ID, thread.Title, nil
		}
	}
	// It is using the screen now, so it is one of the last.
	slices.SortFunc(list, func(x, y thread) int { return y.UpdatedAt.Compare(x.UpdatedAt) })
	for _, thread := range list[:min(len(list), 20)] {
		chat, err := t.chat(ctx, thread.ID)
		if err != nil {
			continue
		}
		for _, agent := range chat.Agents {
			if agent.Name.ID == name {
				return thread.ID, thread.Title, nil
			}
		}
	}
	return "", "", ErrChatGone
}

// HomeProject is where the chats are that are in no other project. Every environment has it.
const HomeProject = "work"

type Project struct {
	ID, Title, WorkspaceRoot string
	ArchivedAt               *time.Time
}

func Projects(ctx context.Context, address, token string) ([]Project, error) {
	var list struct{ Projects []Project }
	err := request(ctx, address, token, "GET", "/api/projects", nil, &list)
	return list.Projects, err
}

// MakeHome makes that project, in an environment that nobody has opened yet.
func MakeHome(ctx context.Context, address, token string) error {
	list, err := Projects(ctx, address, token)
	if err != nil || slices.ContainsFunc(list, func(p Project) bool { return p.ID == HomeProject }) {
		return err
	}
	return MakeProject(ctx, address, token, HomeProject, "Work", "/home/node/work")
}

func MakeProject(ctx context.Context, address, token, id, title, folder string) error {
	return changeProject(ctx, address, token, id, map[string]any{"type": "project.create", "title": title, "workspaceRoot": folder, "createWorkspaceRootIfMissing": true})
}

// ArchiveProject only marks it. Its chats and routines stay as they are.
func ArchiveProject(ctx context.Context, address, token, id string, archived bool) error {
	return changeProject(ctx, address, token, id, map[string]any{"type": "project.update", "archived": archived})
}

// DeleteProject leaves its folder.
func DeleteProject(ctx context.Context, address, token, id string) error {
	return changeProject(ctx, address, token, id, map[string]any{"type": "project.delete", "force": true})
}

func changeProject(ctx context.Context, address, token, id string, change map[string]any) error {
	change["commandId"], change["projectId"] = rand.Text(), id
	return request(ctx, address, token, "POST", "/api/projects/mutate", change, nil)
}

// Enable turns routines on or off. One that T3 Code does not take stays as it is: it was deleted, or its only time has passed.
func Enable(ctx context.Context, address, token string, tasks []string, on bool) error {
	return talk(ctx, address, token, func(t *connection) error {
		for _, id := range tasks {
			err := t.call(ctx, "scheduledTasks.setEnabled", map[string]any{"id": id, "enabled": on}, nil)
			var refused refusal
			if err != nil && !errors.As(err, &refused) {
				return err
			}
		}
		return nil
	})
}

// StopAll ends what the chats of a project are doing, with the jobs they gave.
func StopAll(ctx context.Context, address, token, project string) error {
	return talk(ctx, address, token, func(t *connection) error {
		threads, _, err := t.shell(ctx)
		if err != nil {
			return err
		}
		for _, thread := range threads {
			if thread.ProjectID == project { // also one that looks finished: a program can still run behind it
				err := t.command(ctx, map[string]any{"type": "thread.stop", "threadId": thread.ID})
				var refused refusal // there was nothing to stop
				if err != nil && !errors.As(err, &refused) {
					return err
				}
			}
		}
		return nil
	})
}

// Pair gives a code with which one of T3 Code's own apps signs in, once.
func Pair(ctx context.Context, address, token string) (code string, until time.Time, err error) {
	var made struct {
		Credential string
		ExpiresAt  time.Time
	}
	err = request(ctx, address, token, "POST", "/api/auth/pairing-token", struct{}{}, &made)
	if err == nil && made.Credential == "" {
		err = errors.New("T3 Code gave no code")
	}
	return made.Credential, made.ExpiresAt, err
}

func request(ctx context.Context, address, token, method, path string, body, into any) error {
	sent, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://"+address+path, bytes.NewReader(sent))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	res, err := Transport.RoundTrip(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 16<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 300 {
		return fmt.Errorf("%s: %d %s", path, res.StatusCode, raw[:min(len(raw), 300)])
	}
	if into == nil {
		return nil
	}
	return json.Unmarshal(raw, into)
}

type Chat struct {
	Thread struct {
		ID, ProjectID         string
		DeletedAt, ArchivedAt *string
		ModelSelection        json.RawMessage
	}
	Runs     []run
	Messages []written
	Jobs     []Job                         `json:"subagents"`
	Requests []struct{ ID, Status string } `json:"runtimeRequests"`
	Agents   []struct {
		Name struct {
			ID string `json:"nativeId"`
		} `json:"nativeThreadRef"`
	} `json:"providerThreads"`
	Items []struct {
		Type, RunID, RequestID string
		FileName               string
		Changes                []struct{ Path string }
		Failure                struct{ Message string }
		Questions              []struct {
			Question string
			Options  []struct{ Label string }
		}
	} `json:"turnItems"`
}

type run struct {
	ID, UserMessageID, Status, RootNodeID string
	StartedAt, CompletedAt                *time.Time
}

type written struct {
	ID, RunID, Role, Text, ScheduledTaskID string
	CreatedAt                              time.Time
}

func (c Chat) has(message string) bool {
	return slices.ContainsFunc(c.Messages, func(m written) bool { return m.ID == message })
}

// outcome is the answer to a message, once there is one.
func (c Chat) outcome(message string) (done bool, answer string, err error) {
	run, status := c.run(message)
	if status == "" || slices.Contains([]string{"preparing", "queued", "starting", "running", "waiting"}, status) {
		return false, "", nil
	}
	if status != "completed" {
		return true, "", fmt.Errorf("%w: %s", ErrAsked, cmp.Or(c.failure(run), status))
	}
	if answer = c.answer(run); answer == "" {
		err = ErrNoAnswer
	}
	return true, answer, err
}

// Asks says what the chat is waiting for, if it still is.
func (c Chat) Asks(request string) (text string, waits bool) {
	c.Requests = slices.DeleteFunc(slices.Clone(c.Requests), func(r struct{ ID, Status string }) bool { return r.ID != request || r.Status != "pending" })
	return c.asks(), len(c.Requests) > 0
}

// Working says whether its agent is busy.
func (c Chat) Working() bool {
	return slices.ContainsFunc(c.Runs, run.working)
}

func (r run) working() bool {
	return slices.Contains([]string{"preparing", "starting", "running", "waiting"}, r.Status)
}

// atWork is what its agent is doing.
func (c Chat) atWork() (run, node string) {
	for _, r := range c.Runs {
		if r.Status == "running" {
			run, node = r.ID, r.RootNodeID
		}
	}
	return run, node
}

func (c Chat) run(message string) (id, status string) {
	for _, r := range c.Runs {
		if r.UserMessageID == message {
			return r.ID, r.Status
		}
	}
	return "", ""
}

func (c Chat) answer(run string) (text string) {
	for _, m := range c.Messages {
		if m.RunID == run && m.Role == "assistant" && strings.TrimSpace(m.Text) != "" {
			text = m.Text
		}
	}
	return text
}

func (c Chat) failure(run string) (text string) {
	for _, item := range c.Items {
		if item.Type == "error" && item.RunID == run {
			text = item.Failure.Message
		}
	}
	return text
}

// asks writes out the questions that the agent is waiting on.
func (c Chat) asks() string {
	var out []string
	for _, r := range c.Requests {
		if r.Status != "pending" {
			continue
		}
		for _, item := range c.Items {
			if item.Type != "user_input_request" || item.RequestID != r.ID {
				continue
			}
			for _, q := range item.Questions {
				text := q.Question
				for _, o := range q.Options {
					text += "\n- " + o.Label
				}
				out = append(out, text)
			}
		}
	}
	return strings.Join(out, "\n\n")
}

type connection struct {
	conn *websocket.Conn
	last int
}

func dial(ctx context.Context, address, token string) (*connection, error) {
	conn, _, err := websocket.Dial(ctx, "ws://"+address+"/ws?orchestrationProtocol=2",
		&websocket.DialOptions{HTTPClient: &http.Client{Transport: Transport}, HTTPHeader: http.Header{"Authorization": {"Bearer " + token}}})
	if err != nil {
		return nil, err
	}
	conn.SetReadLimit(64 << 20)
	return &connection{conn: conn}, nil
}

// talk is for what takes one conversation and gives nothing back.
func talk(ctx context.Context, address, token string, say func(t *connection) error) error {
	t, err := dial(ctx, address, token)
	if err != nil {
		return err
	}
	defer t.conn.CloseNow()
	return say(t)
}

func (t *connection) command(ctx context.Context, command map[string]any) error {
	return t.commandAs(ctx, rand.Text(), command)
}

func (t *connection) commandAs(ctx context.Context, number string, command map[string]any) error {
	command["commandId"] = number
	return t.call(ctx, "orchestration.dispatchCommand", command, nil)
}

func (t *connection) chat(ctx context.Context, id string) (Chat, error) {
	var item struct {
		Kind       string
		Projection Chat
	}
	err := t.call(ctx, "orchestration.subscribeThread", map[string]string{"threadId": id}, &item)
	var refused refusal
	if errors.As(err, &refused) || err == nil && (item.Projection.Thread.DeletedAt != nil || item.Projection.Thread.ArchivedAt != nil) {
		return Chat{}, ErrChatGone
	}
	if err == nil && item.Kind != "snapshot" {
		err = fmt.Errorf("unexpected %q", item.Kind)
	}
	return item.Projection, err
}

type refusal string

func (r refusal) Error() string { return string(r) }

// call makes one call and keeps its answer, or the first value of those that keep on giving.
func (t *connection) call(ctx context.Context, tag string, payload, into any) error {
	t.last++
	id := strconv.Itoa(t.last)
	if payload == nil {
		payload = map[string]any{}
	}
	err := wsjson.Write(ctx, t.conn, map[string]any{"_tag": "Request", "id": id, "tag": tag, "payload": payload, "headers": []any{}})
	if err != nil {
		return err
	}
	type frame struct {
		Tag       string `json:"_tag"`
		RequestID string `json:"requestId"`
		Values    []json.RawMessage
		Exit      struct {
			Tag   string `json:"_tag"`
			Value json.RawMessage
		}
	}
	keep := func(raw json.RawMessage) error {
		if into == nil {
			return nil
		}
		return json.Unmarshal(raw, into)
	}
	for {
		_, raw, err := t.conn.Read(ctx)
		if err != nil {
			return err
		}
		var frames []frame
		if !bytes.HasPrefix(raw, []byte("[")) {
			raw = slices.Concat([]byte("["), raw, []byte("]"))
		}
		if err := json.Unmarshal(raw, &frames); err != nil {
			return err
		}
		for _, f := range frames {
			switch {
			case f.Tag == "Chunk" && f.RequestID == id && len(f.Values) > 0:
				if err := wsjson.Write(ctx, t.conn, map[string]string{"_tag": "Interrupt", "requestId": id}); err != nil {
					return err
				}
				return keep(f.Values[0])
			case f.Tag == "Chunk":
				if err := wsjson.Write(ctx, t.conn, map[string]string{"_tag": "Ack", "requestId": f.RequestID}); err != nil {
					return err
				}
			case f.Tag == "Exit" && f.RequestID == id && f.Exit.Tag == "Success":
				return keep(f.Exit.Value)
			case f.Tag == "Defect", f.Tag == "ClientProtocolError", f.Tag == "Exit" && f.RequestID == id:
				return refusal(tag + ": " + string(raw[:min(len(raw), 300)]))
			}
		}
	}
}

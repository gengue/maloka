package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type slack struct {
	address, key string
	site         string            // of the workspace, for the links
	names        map[string]string // of the people mentioned
}

func newSlack(l *Listening, key string) chatSource {
	return &slack{address: l.SlackURL + "/api/", key: "Bearer " + key, names: map[string]string{}}
}

const (
	slackPlaces = "slack/"
	// Slack gives a thread's answers only thread by thread. An answer to one that began longer before the last reading is missed.
	slackThreads = 14 * 24 * time.Hour
)

type slackChannel struct {
	ID, Name       string
	IsChannel      bool `json:"is_channel"`
	IsPrivate      bool `json:"is_private"`
	IsArchived     bool `json:"is_archived"`
	Shared         bool `json:"is_ext_shared"` // with another company
	PendingToShare bool `json:"is_pending_ext_shared"`
}

func (c slackChannel) group() chatGroup {
	return chatGroup{Place: slackPlaces + c.ID, Name: "#" + c.Name, Open: c.IsChannel && !c.IsPrivate && !c.IsArchived && !c.Shared && !c.PendingToShare}
}

type slackMessage struct {
	Subtype, Text, TS string
	ThreadTS          string `json:"thread_ts"`
	LatestReply       string `json:"latest_reply"`
}

// counts leaves out what Slack itself writes, like who joined.
func (m slackMessage) counts() bool {
	return slices.Contains([]string{"", "bot_message", "file_share", "me_message", "thread_broadcast"}, m.Subtype) && strings.TrimSpace(m.Text) != ""
}

func (m slackMessage) reply() bool { return m.ThreadTS != "" && m.ThreadTS != m.TS }

// slackTime reads "1512085950.000216". A float would lose the end of it.
func slackTime(ts string) time.Time {
	seconds, micros, _ := strings.Cut(ts, ".")
	s, _ := strconv.ParseInt(seconds, 10, 64)
	us, _ := strconv.ParseInt(micros, 10, 64)
	return time.Unix(s, us*1000)
}

func slackStamp(t time.Time) string { return fmt.Sprintf("%d.%06d", t.Unix(), t.Nanosecond()/1000) }

// ask calls one of Slack's methods. A refusal comes as a normal answer that says "ok": false.
func (s *slack) ask(ctx context.Context, method string, with url.Values, into any) error {
	for try := 0; ; try++ {
		var raw json.RawMessage
		err := fetch(ctx, "GET", s.address+method+"?"+with.Encode(), s.key, nil, &raw)
		if status, ok := errors.AsType[httpStatus](err); ok && status.code == http.StatusTooManyRequests && try < 5 {
			select { // its limits are for each minute
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(20 * time.Second):
			}
			continue
		}
		if err != nil {
			return err
		}
		var said struct {
			OK    bool
			Error string
		}
		if err := json.Unmarshal(raw, &said); err != nil {
			return err
		}
		switch {
		case said.OK:
			return json.Unmarshal(raw, into)
		case slices.Contains([]string{"invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive", "missing_scope"}, said.Error):
			return errNotConnected
		case said.Error == "channel_not_found":
			return errNotInGroup
		}
		return fmt.Errorf("%s: %s", method, said.Error)
	}
}

type slackPage struct {
	Channels []slackChannel
	Messages []slackMessage
	Next     struct {
		Cursor string `json:"next_cursor"`
	} `json:"response_metadata"`
}

func (s *slack) pages(ctx context.Context, method string, with url.Values, each func(slackPage)) error {
	with.Set("limit", "200")
	for {
		var page slackPage
		if err := s.ask(ctx, method, with, &page); err != nil {
			return err
		}
		each(page)
		if page.Next.Cursor == "" {
			return nil
		}
		with.Set("cursor", page.Next.Cursor)
	}
}

func (s *slack) groups(ctx context.Context) (out []chatGroup, err error) {
	err = s.pages(ctx, "users.conversations", url.Values{"types": {"public_channel"}, "exclude_archived": {"true"}}, func(page slackPage) {
		for _, c := range page.Channels {
			if g := c.group(); g.Open {
				out = append(out, g)
			}
		}
	})
	return out, err
}

func (s *slack) group(ctx context.Context, place string) (chatGroup, error) {
	var said struct{ Channel slackChannel }
	err := s.ask(ctx, "conversations.info", url.Values{"channel": {strings.TrimPrefix(place, slackPlaces)}}, &said)
	return said.Channel.group(), err
}

func (s *slack) messages(ctx context.Context, place string, after, before time.Time) ([]chatMessage, error) {
	channel := strings.TrimPrefix(place, slackPlaces)
	var found []slackMessage
	threads := []string{}
	err := s.pages(ctx, "conversations.history", url.Values{"channel": {channel}, "oldest": {slackStamp(after.Add(-slackThreads))}, "latest": {slackStamp(before)}}, func(page slackPage) {
		for _, m := range page.Messages {
			found = append(found, m)
			if m.LatestReply != "" && slackTime(m.LatestReply).After(after) {
				threads = append(threads, m.TS)
			}
		}
	})
	if err != nil {
		return nil, err
	}
	for _, ts := range threads {
		err := s.pages(ctx, "conversations.replies", url.Values{"channel": {channel}, "ts": {ts}, "oldest": {slackStamp(after)}, "latest": {slackStamp(before)}}, func(page slackPage) {
			found = append(found, page.Messages...)
		})
		if err != nil {
			return nil, err
		}
	}
	found = slices.DeleteFunc(found, func(m slackMessage) bool { return !slackTime(m.TS).After(after) || !slackTime(m.TS).Before(before) })
	return s.clean(ctx, channel, found)
}

func (s *slack) thread(ctx context.Context, place, thread string) ([]chatMessage, error) {
	channel := strings.TrimPrefix(place, slackPlaces)
	var found []slackMessage
	err := s.pages(ctx, "conversations.replies", url.Values{"channel": {channel}, "ts": {thread}}, func(page slackPage) {
		found = append(found, page.Messages...)
	})
	if err != nil {
		return nil, err
	}
	return s.clean(ctx, channel, found)
}

// clean puts them in order, each once: Slack gives the first of a thread with every page of its answers.
func (s *slack) clean(ctx context.Context, channel string, found []slackMessage) ([]chatMessage, error) {
	slices.SortStableFunc(found, func(a, b slackMessage) int { return slackTime(a.TS).Compare(slackTime(b.TS)) })
	found = slices.CompactFunc(found, func(a, b slackMessage) bool { return a.TS == b.TS })
	if s.site == "" && len(found) > 0 {
		var said struct{ URL string }
		if err := s.ask(ctx, "auth.test", nil, &said); err != nil {
			return nil, err
		}
		s.site = strings.TrimSuffix(said.URL, "/")
	}
	out := []chatMessage{}
	for _, m := range found {
		if !m.counts() {
			continue
		}
		text, err := s.plain(ctx, m.Text)
		if err != nil {
			return nil, err
		}
		link := s.site + "/archives/" + channel + "/p" + strings.Replace(m.TS, ".", "", 1)
		if m.reply() {
			link += "?" + url.Values{"thread_ts": {m.ThreadTS}, "cid": {channel}}.Encode()
		}
		out = append(out, chatMessage{Text: text, Thread: m.ThreadTS, Link: link, At: slackTime(m.TS), Reply: m.reply()})
	}
	return out, nil
}

var (
	slackMark    = regexp.MustCompile(`<([^<>|]+)(?:\|([^<>]*))?>`)
	slackEscapes = strings.NewReplacer("&lt;", "<", "&gt;", ">", "&amp;", "&")
)

// plain turns Slack's marks into words: <@U1> into a name, <#C1|general> into #general, <https://…|here> into its text and address.
func (s *slack) plain(ctx context.Context, text string) (string, error) {
	var failed error
	text = slackMark.ReplaceAllStringFunc(text, func(mark string) string {
		parts := slackMark.FindStringSubmatch(mark)
		what, label := parts[1], parts[2]
		switch {
		case strings.HasPrefix(what, "@"):
			name, err := s.name(ctx, what[1:])
			failed = errors.Join(failed, err)
			return "@" + name
		case strings.HasPrefix(what, "#"):
			return "#" + label
		case strings.HasPrefix(what, "!"): // <!here>, <!subteam^S1|@crew>, <!date^…|tomorrow>
			if label != "" {
				return label
			}
			return "@" + what[1:]
		case label != "" && label != what:
			return label + " (" + what + ")"
		}
		return what
	})
	return slackEscapes.Replace(text), failed
}

func (s *slack) name(ctx context.Context, id string) (string, error) {
	if name, ok := s.names[id]; ok {
		return name, nil
	}
	var said struct {
		User struct {
			Name     string
			RealName string `json:"real_name"`
		}
	}
	s.ask(ctx, "users.info", url.Values{"user": {id}}, &said)
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	// Also when Slack does not say who it is, the message is worth reading.
	name := cmp.Or(said.User.RealName, said.User.Name, "someone")
	s.names[id] = name
	return name, nil
}

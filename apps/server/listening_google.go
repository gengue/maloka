package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"golang.org/x/sync/errgroup"
)

type googleReader struct{ address, key string }

func newGoogleChat(l *Listening, key string) chatSource {
	return googleReader{l.GoogleChatURL + "/v1/", "Bearer " + key}
}

type listedSpace struct {
	Name, DisplayName   string
	ExternalUserAllowed bool
	AccessSettings      struct{ AccessState, Audience string }
}

// Google names an audience, but not who is in it. Its own default is everyone.
const googleEveryone = "audiences/default"

func (s listedSpace) group() chatGroup {
	g := chatGroup{Place: s.Name, Name: s.DisplayName, Audience: s.AccessSettings.Audience}
	g.Open = s.AccessSettings.AccessState == "DISCOVERABLE" && g.Audience != "" && !s.ExternalUserAllowed
	if g.Audience == googleEveryone {
		g.Audience = ""
	}
	return g
}

type writtenMessage struct {
	Name, Text           string
	CreateTime           time.Time
	ThreadReply          bool
	Thread               struct{ Name string }
	PrivateMessageViewer *struct{ Name string } // only this person sees it
}

func (m writtenMessage) counts() bool {
	return m.PrivateMessageViewer == nil && strings.TrimSpace(m.Text) != ""
}

// link opens it in Google Chat. Its name is spaces/GROUP/messages/THREAD.MESSAGE.
func (m writtenMessage) link() string {
	group, id, _ := strings.Cut(strings.TrimPrefix(m.Name, "spaces/"), "/messages/")
	thread, message, ok := strings.Cut(id, ".")
	if !ok {
		return "https://chat.google.com/room/" + group
	}
	return "https://chat.google.com/room/" + group + "/" + thread + "/" + message
}

func (c googleReader) group(ctx context.Context, place string) (chatGroup, error) {
	var s listedSpace
	err := fetch(ctx, "GET", c.address+place, c.key, nil, &s)
	if status, ok := errors.AsType[httpStatus](err); ok && (status.code == http.StatusForbidden || status.code == http.StatusNotFound) {
		err = errNotInGroup
	}
	return s.group(), err
}

func (c googleReader) groups(ctx context.Context) ([]chatGroup, error) {
	var all []listedSpace
	for page := ""; ; {
		var some struct {
			Spaces        []listedSpace
			NextPageToken string
		}
		ask := url.Values{"pageSize": {"1000"}, "filter": {`spaceType = "SPACE"`}, "pageToken": {page}}
		if err := fetch(ctx, "GET", c.address+"spaces?"+ask.Encode(), c.key, nil, &some); err != nil {
			return nil, err
		}
		all = append(all, some.Spaces...)
		if page = some.NextPageToken; page == "" {
			break
		}
	}
	// Google says who may join only when asked for one of them.
	out := make([]chatGroup, len(all))
	each, ctx := errgroup.WithContext(ctx)
	each.SetLimit(8)
	for i := range all {
		each.Go(func() (err error) {
			out[i], err = c.group(ctx, all[i].Name)
			return err
		})
	}
	err := each.Wait()
	return slices.DeleteFunc(out, func(g chatGroup) bool { return !g.Open }), err
}

func (c googleReader) messages(ctx context.Context, place string, after, before time.Time) ([]chatMessage, error) {
	return c.written(ctx, place, fmt.Sprintf(`createTime > "%s" AND createTime < "%s"`, after.UTC().Format(time.RFC3339Nano), before.UTC().Format(time.RFC3339Nano)))
}

func (c googleReader) thread(ctx context.Context, place, thread string) ([]chatMessage, error) {
	return c.written(ctx, place, "thread.name = "+thread)
}

func (c googleReader) written(ctx context.Context, place, filter string) (all []chatMessage, err error) {
	for page := ""; ; {
		var some struct {
			Messages      []writtenMessage
			NextPageToken string
		}
		ask := url.Values{"pageSize": {"200"}, "orderBy": {"createTime asc"}, "filter": {filter}, "pageToken": {page}}
		if err := fetch(ctx, "GET", c.address+place+"/messages?"+ask.Encode(), c.key, nil, &some); err != nil {
			return nil, err
		}
		for _, m := range some.Messages {
			if m.counts() {
				all = append(all, chatMessage{Text: m.Text, Thread: m.Thread.Name, Link: m.link(), At: m.CreateTime, Reply: m.ThreadReply})
			}
		}
		if page = some.NextPageToken; page == "" {
			return all, nil
		}
	}
}

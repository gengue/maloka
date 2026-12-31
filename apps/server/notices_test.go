package main

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"platform/db"
	"platform/internal/t3"
)

func TestMailServerThatDoesNotAnswer(t *testing.T) {
	quiet, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer quiet.Close()
	before := mailPatience
	mailPatience = 100 * time.Millisecond
	defer func() { mailPatience = before }()
	done := make(chan error, 1)
	go func() {
		done <- deliver(&url.URL{Host: quiet.Addr().String()}, "a@example.test", "b@example.test", "Hello")
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Error("it says that it was sent")
		}
	case <-time.After(5 * time.Second):
		t.Error("it waits forever")
	}
}

func TestARunIsToldOnce(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	if err := a.q.AddNotice(ctx, db.AddNoticeParams{AccountID: ana.ID, UserID: ana.ID}); err != nil {
		t.Fatal(err)
	}
	last := time.Now().UTC().Truncate(time.Second)
	told := func(at time.Time) {
		if err := a.q.SetMain(ctx, db.SetMainParams{UserID: ana.ID}); err != nil {
			t.Fatal(err)
		}
		if err := a.q.SetTold(ctx, db.SetToldParams{UserID: ana.ID, Told: encode(map[string]time.Time{"x": at})}); err != nil {
			t.Fatal(err)
		}
	}
	told(last.Add(-time.Hour))
	var asked atomic.Int32
	arrived, goOn := make(chan bool, 2), make(chan bool)
	there := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked.Add(1)
		arrived <- true
		<-goOn
		w.WriteHeader(http.StatusTeapot)
	}))
	defer there.Close()
	look := func(at time.Time) error {
		return a.tellNews(ctx, ana.ID, strings.TrimPrefix(there.URL, "http://"), "", []t3.Task{{ID: "x", LastRunAt: &at, LastRunStatus: "succeeded"}}, nil)
	}
	first, second := make(chan error, 1), make(chan error, 1)
	go func() { first <- look(last) }()
	<-arrived
	go func() { second <- look(last) }()
	select {
	case <-second:
	case <-arrived:
		t.Error("two looks at once tell the same run")
	}
	close(goOn)
	<-first
	// A look that began earlier knows only the run before.
	asked.Store(0)
	told(last)
	if err := look(last.Add(-time.Hour)); err != nil || asked.Load() != 0 {
		t.Error("an old run is told again:", err)
	}
}

func TestARunThatIsTriedAgainHasNotFailedYet(t *testing.T) {
	ran := time.Now()
	soon, past := ran.Add(time.Minute), ran.Add(-time.Second)
	for name, one := range map[string]struct {
		schedule   string
		at         time.Time
		next       *time.Time
		unfinished bool
	}{
		"tried again":         {"once", past, &soon, true},
		"no more tries":       {"once", past, nil, false},
		"run by hand before":  {"once", soon, &soon, false},
		"one that comes back": {"interval", past, &soon, false},
	} {
		task := t3.Task{LastRunStatus: "failed", LastRunAt: &ran, NextRunAt: one.next}
		task.Schedule.Type, task.Schedule.RunAt = one.schedule, one.at.Format(time.RFC3339Nano)
		if task.Unfinished() != one.unfinished {
			t.Errorf("%s: not %v", name, one.unfinished)
		}
	}
}

func TestNothingNew(t *testing.T) {
	for answer, quiet := range map[string]bool{"Nothing new.": true, "**nothing new**\n": true, "": false, "Nothing new in the shop, but the lamp broke.": false} {
		if nothingNew(answer) != quiet {
			t.Errorf("%q: not %v", answer, quiet)
		}
	}
}

package main

import (
	"archive/tar"
	"io"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestMemory(t *testing.T) {
	got := parseMemory("MemTotal:        8000000 kB\nMemFree:          100000 kB\nMemAvailable:    1200000 kB\n")
	if got != (room{1200000 << 10, 8000000 << 10}) {
		t.Fatal(got)
	}
	if !got.under(16) || got.under(15) {
		t.Error("15% is free, no more and no less")
	}
	if !got.without(400000 << 10).under(15) {
		t.Error("what is still starting counts")
	}
	if got.without(1<<60).Free != 0 {
		t.Error("it cannot go under zero")
	}
	if (room{}).under(90) || got.under(0) {
		t.Error("nothing is turned off if the memory is unknown, or if nobody wants any kept free")
	}
}

func TestTheLongestUnusedGoesFirst(t *testing.T) {
	e := &Environments{all: map[int64]*environment{}}
	for id, idle := range map[int64]time.Duration{1: 5 * time.Minute, 2: time.Hour, 3: time.Second, 4: 2 * time.Hour} {
		e.of(id).last = time.Now().Add(-idle)
	}
	e.of(4).open = 1 // a tab, or an answer on its way
	if got := e.idlest(map[int64]bool{1: true, 2: true, 3: true, 4: true}); !slices.Equal(got, []int64{2, 1}) {
		t.Error(got)
	}
}

func TestWhenACopyIsDue(t *testing.T) {
	at := func(day, hour int) time.Time { return time.Date(2030, 1, day, hour, 0, 0, 0, time.UTC) }
	for _, c := range []struct {
		name        string
		last, tried time.Time
		now         time.Time
		due         bool
	}{
		{"the first one", time.Time{}, time.Time{}, at(5, 1), true},
		{"before tonight's hour", at(4, 3), at(4, 3), at(5, 2), false},
		{"tonight", at(4, 3), at(4, 3), at(5, 3), true},
		{"the server was off at that hour", at(3, 3), at(3, 3), at(5, 9), true},
		{"it failed a moment ago", at(4, 3), at(5, 3), at(5, 3).Add(time.Minute), false},
		{"it failed an hour ago", at(4, 3), at(5, 3), at(5, 4), true},
		{"it is done", at(5, 3), at(5, 3), at(5, 23), false},
	} {
		if got := (backupState{Last: c.last, Tried: c.tried}).due(c.now, 3); got != c.due {
			t.Errorf("%s: %v", c.name, got)
		}
	}
}

func TestWhichCopyIsRestored(t *testing.T) {
	at := func(day int) time.Time { return time.Date(2030, 1, day, 3, 0, 0, 0, time.UTC) }
	all := []snapshot{
		{ID: "b", Time: at(2), Paths: []string{"/homes/1"}}, {ID: "a", Time: at(1), Paths: []string{"/homes/1"}}, {ID: "c", Time: at(3), Paths: []string{"/homes/1"}},
		{ID: "d", Time: at(3), Paths: []string{"/homes/2"}},
		{ID: "e", Time: at(2).Add(time.Minute), Paths: []string{"/homes/1"}, Tags: []string{draft}}, {ID: "f", Time: at(1), Paths: []string{"/homes/3"}, Tags: []string{draft}},
	}
	got := latest(all, at(2).Add(time.Hour))
	if len(got) != 2 || got["/homes/1"].ID != "b" || got["/homes/3"].ID != "f" {
		t.Error(got)
	}
}

func TestKeysAreNotShown(t *testing.T) {
	r := &restic{Environments: &Environments{Config: Config{Restic: []string{"RESTIC_PASSWORD=opensesame", "AWS_SECRET_ACCESS_KEY=hidden", "RESTIC_REPOSITORY=rest:https://me:word@copies.test/x"}}}}
	if got := r.clean("Fatal: rest:https://me:word@copies.test/x opensesame hidden\n"); got != "Fatal: rest:https://copies.test/x ... ..." {
		t.Error(got)
	}
}

func TestTheGoogleKeyGoesInAFile(t *testing.T) {
	file := tar.NewReader(tarred("google.json", backupKey("eyJ0eXBlIjoieCJ9")))
	head, err := file.Next()
	if err != nil || head.Name != "google.json" || head.Mode != 0o600 {
		t.Fatal(head, err)
	}
	if got, _ := io.ReadAll(file); string(got) != `{"type":"x"}` {
		t.Error(string(got))
	}
	for _, one := range resticVariables([]string{"RESTIC_REPOSITORY=gs:bucket:/x", "RESTIC_PASSWORD=p", "GOOGLE_BACKUP_KEY=k", "GOOGLE_URL=u"}) {
		if strings.HasPrefix(one, "GOOGLE_") {
			t.Error("it would be seen in the variables of the container:", one)
		}
	}
}

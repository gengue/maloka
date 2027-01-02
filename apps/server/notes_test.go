package main

import (
	"testing"
	"time"

	"platform/db"
)

func TestClosest(t *testing.T) {
	notes := []db.NotesForRow{
		{ID: 1, Text: "Harbor Foods wants its invoices on the first of the month", Meaning: []byte{100, 0, 0}},
		{ID: 2, Text: "The office closes at noon on Fridays", Meaning: []byte{0, 100, 0}},
		{ID: 3, Text: "Nordwind gives a discount of 7%", Meaning: nil},
	}
	first := func(query string, meaning []byte) int64 {
		found := closest(notes, query, meaning, 10)
		if len(found) == 0 {
			return 0
		}
		return found[0].ID
	}
	if got := first("when do we bill", []byte{90, 10, 0}); got != 1 {
		t.Errorf("by meaning alone it finds %d", got)
	}
	if got := first("nordwind", nil); got != 3 {
		t.Errorf("by words alone, without numbers, it finds %d", got)
	}
	if got := first("zebra", nil); got != 0 {
		t.Errorf("what nobody wrote finds %d", got)
	}
	if closest(nil, "x", nil, 10) == nil || likeness([]byte{1}, []byte{1, 2}) != 0 {
		t.Error("nothing to compare is no failure")
	}
	if got := likeness([]byte{byte(0x81)}, []byte{127}); got > -0.99 { // -127 in one byte
		t.Errorf("opposites are alike: %v", got)
	}
}

func TestCleanNote(t *testing.T) {
	for _, secret := range []string{"The password is hunter2", "wifi password: abc123", "Contraseña: sol2026", "sk-or-v1-0123456789abcdef0123", "key ghp_0123456789abcdefghijABCDEFGHIJ", "-----BEGIN KEY"} {
		if _, err := cleanNote(secret); err == nil {
			t.Errorf("%q would be saved", secret)
		}
	}
	for _, fine := range []string{"Passwords are changed every 90 days", "The token for the coffee machine costs 2 EUR", "Harbor Foods pays in 30 days"} {
		if _, err := cleanNote(fine); err != nil {
			t.Errorf("%q would not be saved: %v", fine, err)
		}
	}
	if got, _ := cleanNote(" two\n lines "); got != "two lines" {
		t.Errorf("%q", got)
	}
}

func TestMayChange(t *testing.T) {
	team := int64(1)
	member, editor := db.User{ID: 1, Role: "member"}, db.User{ID: 2, Role: "content"}
	if !mayChange(member, &team, 9) || !mayChange(member, nil, 1) || mayChange(member, nil, 9) || !mayChange(editor, nil, 9) {
		t.Error("a team's notes belong to all of it, the company's to who wrote them and to editors")
	}
}

func TestWhatANewNoteDoes(t *testing.T) {
	group, now := int64(1), time.Now()
	later := now.Add(time.Hour)
	editor := db.User{ID: 9, Role: "content"}
	all := noteVerdict{Old: []int64{1}, Past: []int64{2}, Unclear: []int64{3}, Repeated: []int64{4}}
	for name, c := range map[string]struct {
		byPerson, heard bool // who says the new one, and where the saved one is from
		id              int64
		said            time.Time
		kept            *time.Time
		open            bool
		user            db.User
		want            outcome
	}{
		"another thing":                           {byPerson: true, id: 5, want: bothStay},
		"a person's news":                         {byPerson: true, id: 1, want: savedGoes},
		"a person's, of what an editor wrote":     {byPerson: true, id: 1, user: db.User{ID: 2}, want: bothStay},
		"a person's, of what a group said":        {byPerson: true, heard: true, id: 1, user: db.User{ID: 2}, want: savedGoes},
		"a person's, unclear":                     {byPerson: true, id: 3, want: bothStay},
		"a group's, of what a person wrote":       {id: 1, want: nobodyKnows},
		"a group's, of what a group said":         {heard: true, id: 1, want: savedGoes},
		"a group's, unclear":                      {heard: true, id: 3, want: nobodyKnows},
		"a group's, that a person wrote":          {id: 4, want: newGoes},
		"a group's, that a group said":            {heard: true, id: 4, want: savedGoes},
		"a group's, over before a person wrote":   {id: 2, said: later, want: newGoes},
		"a group's, over before a group said so":  {heard: true, id: 2, said: later, want: newIsOlder},
		"a group's, not over":                     {heard: true, id: 2, want: bothStay},
		"a group's, unclear, and chosen after it": {heard: true, id: 3, kept: &later, want: newGoes},
		"a group's, unclear, and open again":      {heard: true, id: 3, kept: &later, open: true, want: nobodyKnows},
	} {
		note, saved := db.NotesForRow{ID: 10, SaidAt: now}, db.NotesForRow{ID: c.id, SaidAt: now.Add(-time.Hour), KeptAt: c.kept, Role: "content", AuthorID: 7}
		if !c.byPerson {
			note.ListenedID = &group
		}
		if c.heard {
			saved.ListenedID = &group
		}
		if !c.said.IsZero() {
			saved.SaidAt = c.said
		}
		if c.user.ID == 0 {
			c.user = editor
		}
		if got := all.about(c.user, note, saved, c.open); got != c.want {
			t.Errorf("%s: %d, not %d", name, got, c.want)
		}
	}
}

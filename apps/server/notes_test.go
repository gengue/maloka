package main

import (
	"testing"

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

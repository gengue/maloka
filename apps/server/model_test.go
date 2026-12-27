package main

import (
	"slices"
	"testing"

	"platform/db"
)

func TestAllowedTo(t *testing.T) {
	company := []string{"a", "b", "c"}
	for _, one := range []struct {
		teams [][]string
		want  []string
	}{
		{nil, company},
		{[][]string{{}}, company},             // a team without a list of its own
		{[][]string{{"c", "b"}}, company[1:]}, // in the company's order, so the first is the default
		{[][]string{{"b"}, {"a"}, {}}, company[:2]},
		{[][]string{{"gone"}}, nil},
	} {
		var teams []db.UserGroupsRow
		for _, models := range one.teams {
			teams = append(teams, db.UserGroupsRow{Models: models})
		}
		if got := allowedTo(teams, company); !slices.Equal(got, one.want) {
			t.Errorf("%v: got %v, want %v", one.teams, got, one.want)
		}
	}
}

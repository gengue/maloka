package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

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

func TestCostWithoutTheProvidersWord(t *testing.T) {
	answers := true
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !answers {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		io.WriteString(w, `{"data":[{"id":"a/one","pricing":{"prompt":"0.5","completion":"2"}},{"id":"a/sorter","pricing":{"prompt":"0","completion":"0","request":"0.25"}}]}`)
	}))
	defer provider.Close()
	a := &App{}
	a.OpenRouterURL = provider.URL
	said := 0.0
	if got := a.costOf(t.Context(), "a/one", usage{Input: 2, Output: 1, Cost: &said}); got != 0 {
		t.Error("what the provider says comes first, got", got)
	}
	for range 2 { // the second time the list is old and there is no other
		if got := a.costOf(t.Context(), "a/one", usage{Input: 2, Output: 1}); got != 3 {
			t.Error("got", got)
		}
		if got := a.costOf(t.Context(), "a/sorter", usage{Total: 150, Units: 2}); got != 0.5 {
			t.Error("by search units, got", got)
		}
		answers, a.catalogue.at = false, time.Time{}
	}
}

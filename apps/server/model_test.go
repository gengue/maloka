package main

import (
	"io"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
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
	router := a.providerOf(openRouter, "", "")
	said := 0.0
	if got, _ := a.costOf(t.Context(), router, "a/one", usage{Input: 2, Output: 1, Cost: &said}); got != 0 {
		t.Error("what the provider says comes first, got", got)
	}
	if _, known := a.costOf(t.Context(), router, "a/stranger", usage{Input: 2}); known {
		t.Error("the cost of a model that is not on the list is not known")
	}
	for range 2 { // the second time the provider did not give another list
		if got, _ := a.costOf(t.Context(), router, "a/one", usage{Input: 2, Output: 1}); got != 3 {
			t.Error("got", got)
		}
		if got, _ := a.costOf(t.Context(), router, "a/sorter", usage{Total: 150, Units: 2}); got != 0.5 {
			t.Error("by search units, got", got)
		}
		answers = false
		a.renew(t.Context(), router)
	}
}

func TestOldModelsWhileTheProviderIsSlow(t *testing.T) {
	asked, answer := make(chan bool, 10), make(chan string)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked <- true
		io.WriteString(w, `{"data":[{"id":"`+<-answer+`"}]}`)
	}))
	defer provider.Close()
	a := &App{}
	a.OpenRouterURL = provider.URL
	router := a.providerOf(openRouter, "", "")
	a.catalogue.of, a.catalogue.models = router, []model{{ID: "old"}}
	for range 3 {
		if got, err := a.offeredBy(t.Context(), router); err != nil || got[0].ID != "old" {
			t.Fatal("got", got, err)
		}
	}
	<-asked
	answer <- "new"
	for tries := 0; ; tries++ {
		if got, _ := a.offeredBy(t.Context(), router); got[0].ID == "new" {
			break
		} else if tries > 200 {
			t.Fatal("the new list never came")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(asked) != 0 {
		t.Error("it asked more than once")
	}
}

func TestOutsideFiles(t *testing.T) {
	inline := regexp.MustCompile(`data:[a-z]+/[^"]*`)
	check := func(request string) {
		t.Helper()
		if got, want := outsideFiles([]byte(request)), len(inline.ReplaceAllString(request, "")); got != want {
			t.Fatalf("%q has %d letters outside of its files, not %d", request, got, want)
		}
	}
	check(`{"url":"data:image/png;base64,AAAA"},{"text":"hello"}`)
	check(`data:abcdata:x/ "after"`) // the first is no file, and the second starts inside of it
	parts := []string{"data:", "data", ":", "image", "x", "/", `"`, "A", "\n", "é", "\xff"}
	for range 100_000 {
		var request strings.Builder
		for range rand.IntN(12) {
			request.WriteString(parts[rand.IntN(len(parts))])
		}
		check(request.String())
	}
}

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"platform/db"
)

// Many calls at once must not go over a limit, and what a call cost must not be forgotten.
func TestSpending(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	ctx := t.Context()
	a := newApp(ctx, t.TempDir())
	sql := func(query string, args ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	spent := func() (calls int, usd float64) {
		t.Helper()
		if err := a.pool.QueryRow(ctx, "select count(*), coalesce(sum(usd), 0)::float8 from usage").Scan(&calls, &usd); err != nil {
			t.Fatal(err)
		}
		return calls, usd
	}
	sql("truncate users, usage, spend_limits restart identity cascade")
	defer a.pool.Exec(context.Background(), "truncate users, usage, spend_limits restart identity cascade")
	user, err := signIn(ctx, a.q, "spender@example.test", "spender", "member")
	if err != nil {
		t.Fatal(err)
	}

	drop := false
	status, answer := http.StatusOK, `{"usage":{"cost":0.04}}`
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			io.WriteString(w, `{"data":[{"id":"m/one","pricing":{"prompt":"0.001","completion":"0.001"}}]}`)
			return
		}
		if drop {
			panic(http.ErrAbortHandler)
		}
		time.Sleep(300 * time.Millisecond)
		w.WriteHeader(status)
		io.WriteString(w, answer)
	}))
	defer provider.Close()
	a.OpenRouterURL = provider.URL
	proxy := &ModelProxy{App: a, alone: true, holder: func(context.Context, string) (db.User, bool) { return user, true }}
	call := func() int {
		w := httptest.NewRecorder()
		proxy.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/images", strings.NewReader(`{"model":"m/one","prompt":"x"}`)))
		return w.Code
	}

	sql("insert into spend_limits (kind, ref_id, period, usd) values ('user', $1, 'day', 0.2)", user.ID)
	if got := call(); got != http.StatusOK {
		t.Fatal("the first call:", got)
	}
	var wait sync.WaitGroup
	for range 40 {
		wait.Go(func() { call() })
	}
	wait.Wait()
	if calls, usd := spent(); calls != 5 || usd > 0.2001 {
		t.Errorf("40 calls at once with a limit of $0.20: %d went through, for $%.2f", calls, usd)
	}

	sql("truncate usage, spend_limits")
	status = http.StatusBadGateway
	call()
	if calls, _ := spent(); calls != 0 {
		t.Error("a call that failed was charged")
	}
	status = http.StatusOK

	answer = `{"usage":{"cost":0.07}}`
	sql("alter table usage add constraint broken check (usd <> 0.07)")
	defer a.pool.Exec(context.Background(), "alter table usage drop constraint if exists broken")
	call()
	if calls, usd := spent(); calls != 1 || usd == 0 {
		t.Errorf("a cost that could not be saved was forgotten: %d calls, $%.2f", calls, usd)
	}
	sql("alter table usage drop constraint broken")

	answer = `{"choices":[` // cut short
	sql("truncate usage")
	call()
	if calls, usd := spent(); calls != 1 || usd == 0 {
		t.Errorf("an answer without its cost was free: %d calls, $%.2f", calls, usd)
	}

	sql("truncate usage")
	drop = true
	call()
	if calls, usd := spent(); calls != 1 || usd == 0 {
		t.Errorf("a call that the provider got but did not answer was free: %d calls, $%.2f", calls, usd)
	}
	drop = false
	sql("truncate usage")
	untrusted := httptest.NewTLSServer(http.NotFoundHandler())
	defer untrusted.Close()
	for _, a.OpenRouterURL = range []string{"http://127.0.0.1:1", untrusted.URL} {
		call()
		if calls, _ := spent(); calls != 0 {
			t.Error("a call that never reached the provider was charged:", a.OpenRouterURL)
		}
	}
	a.OpenRouterURL = provider.URL

	// The platform's own calls keep to the same limits.
	answer = `{"usage":{"cost":0.04}}`
	sql("truncate usage")
	sql("insert into spend_limits (kind, ref_id, period, usd) values ('user', $1, 'day', 0.2)", user.ID)
	var into json.RawMessage
	if err := a.askProvider(ctx, a.providerOf(openRouter, "", ""), user, "embeddings", "m/one", map[string]any{}, &into); err != nil {
		t.Fatal(err)
	}
	for range 40 {
		wait.Go(func() {
			var into json.RawMessage
			a.askProvider(ctx, a.providerOf(openRouter, "", ""), user, "embeddings", "m/one", map[string]any{}, &into)
		})
	}
	wait.Wait()
	if calls, usd := spent(); calls != 5 || usd > 0.2001 {
		t.Error("the platform's own calls went over:", fmt.Sprintf("%d for $%.2f", calls, usd))
	}
}

func TestDatabaseWithoutJIT(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	pool := newApp(t.Context(), t.TempDir()).pool
	if most := pool.Config().MaxConns; most < 20 {
		t.Errorf("the pool stops at %d connections", most)
	}
	var jit string
	if err := pool.QueryRow(t.Context(), "show jit").Scan(&jit); err != nil || jit != "off" {
		t.Errorf("jit is %q: %v", jit, err)
	}
}

// Who spent nothing this month is listed too, with 0.
func TestMonthOfPeople(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	ctx := t.Context()
	a := newApp(ctx, t.TempDir())
	clean := "truncate users, usage restart identity cascade"
	defer a.pool.Exec(context.Background(), clean)
	for _, query := range []string{clean,
		"insert into users (email, name) values ('a@example.test', 'now'), ('b@example.test', 'before'), ('c@example.test', 'never')",
		`insert into usage (user_id, model, input_tokens, output_tokens, usd, at) values (1, 'm', 1, 1, 0.25, now()), (1, 'm', 1, 1, 0.5, now()),
			(1, 'm', 1, 1, 4, date_trunc('month', now()) - interval '1 day'), (2, 'm', 1, 1, 8, date_trunc('month', now()) - interval '1 day')`} {
		if _, err := a.pool.Exec(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	people, err := a.q.People(ctx)
	if err != nil {
		t.Fatal(err)
	}
	got := ""
	for _, p := range people {
		got += fmt.Sprintf("%s %v, ", p.Name, p.MonthUsd)
	}
	if want := "now 0.75, before 0, never 0, "; got != want {
		t.Errorf("this month: %s instead of %s", got, want)
	}
}

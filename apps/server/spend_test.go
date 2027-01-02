package main

import (
	"context"
	"encoding/json"
	"errors"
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
	proxy := &ModelProxy{App: a, who: func(context.Context, string) (db.User, caller, bool) { return user, keyUser{}, true }}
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
	if limit := pool.Config().ConnConfig.ConnectTimeout; limit == 0 || limit > 10*time.Second {
		t.Errorf("connecting may take %s, and calls to models wait for it", limit)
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

// Two copies of the server share the limits, and calls that wait for their turn leave the database to everyone else.
func TestSpendingQueue(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	ctx := t.Context()
	one, two := newApp(ctx, t.TempDir()), newApp(ctx, t.TempDir()) // the model has no price, so each call holds $0.05
	defer one.pool.Close()
	defer two.pool.Close()
	sql := func(query string, args ...any) {
		t.Helper()
		if _, err := two.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	sql("truncate users, usage, spend_limits restart identity cascade")
	defer two.pool.Exec(context.Background(), "truncate users, usage, spend_limits restart identity cascade")
	user, err := signIn(ctx, two.q, "spender@example.test", "spender", "member")
	if err != nil {
		t.Fatal(err)
	}
	sql("insert into spend_limits (kind, ref_id, period, usd) values ('user', $1, 'day', 0.2)", user.ID)

	var wait sync.WaitGroup
	many := func(a *App, calls int) {
		for range calls {
			wait.Go(func() {
				if _, err := a.hold(ctx, user.ID, model{ID: "m/one"}, nil, nil); err != nil && !errors.Is(err, errLimit) {
					t.Error(err)
				}
			})
		}
	}
	for round := range 5 { // without the database's lock, not every round goes over
		sql("truncate usage")
		many(one, 10)
		many(two, 10)
		wait.Wait()
		var held int
		if err := two.pool.QueryRow(ctx, "select count(*) from usage").Scan(&held); err != nil {
			t.Fatal(err)
		}
		if held != 4 {
			t.Fatalf("round %d: %d calls held with a limit for 4", round, held)
		}
	}

	sql("truncate usage, spend_limits")
	turn, err := two.pool.Begin(ctx) // the other copy has the turn and keeps it
	if err != nil {
		t.Fatal(err)
	}
	defer wait.Wait()
	defer turn.Rollback(context.Background())
	if err := two.q.WithTx(turn).LockSpending(ctx); err != nil {
		t.Fatal(err)
	}
	soon, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	calls := int(one.pool.Config().MaxConns) + 10
	many(one, calls)
	for waiting := false; !waiting; {
		if err := two.pool.QueryRow(soon, "select exists (select 1 from pg_locks where locktype = 'advisory' and not granted)").Scan(&waiting); err != nil {
			t.Fatal("no call waits for its turn:", err)
		}
	}
	for range 20 {
		if err := one.pool.Ping(soon); err != nil {
			t.Fatal("while calls wait for their turn, nothing else reaches the database:", err)
		}
	}

	gone, leave := context.WithCancel(ctx)
	left := make(chan error, 1)
	wait.Go(func() {
		_, err := one.hold(gone, user.ID, model{ID: "m/one"}, nil, nil)
		left <- err
	})
	leave()
	select {
	case err := <-left:
		if !errors.Is(err, context.Canceled) {
			t.Error("a call that nobody waits for any more:", err)
		}
	case <-soon.Done():
		t.Fatal("a call that nobody waits for any more keeps its place in the queue")
	}
	turn.Rollback(ctx)
	wait.Wait()
	var held int
	if err := two.pool.QueryRow(ctx, "select count(*) from usage").Scan(&held); err != nil || held != calls {
		t.Errorf("%d calls held instead of %d: %v", held, calls, err)
	}
}

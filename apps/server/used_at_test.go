package main

import (
	"context"
	"os"
	"testing"
	"time"
)

// A key and a computer's pass work on every call, and that they were used is written at most once a minute.
func TestUsedAt(t *testing.T) {
	if os.Getenv("INTEG_DB") == "" {
		t.Skip("needs INTEG_DB")
	}
	ctx := context.Background()
	a := newApp(ctx, t.TempDir())
	exec := func(sql string) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	const rows = `insert into api_keys (account_id, author_id, name, token_hash) values (1, 1, 'k', sha256('used key')) on conflict do nothing;
		insert into computers (user_id, name, pass_hash, key_hash) values (1, 'c', sha256('used pass'), sha256('used computer')) on conflict do nothing`
	keyWorks := func() bool { _, err := a.q.KeyUsed(ctx, hash("used key")); return err == nil }
	passWorks := func() bool { _, err := a.q.ComputerUsed(ctx, hash("used pass")); return err == nil }
	for _, one := range []struct {
		table string
		works func() bool
		ends  string
	}{
		{"api_keys", keyWorks, "delete from api_keys"},
		{"computers", passWorks, "update computers set used_at = now() - interval '31 days'"},
	} {
		exec("truncate users restart identity cascade")
		exec("insert into users (email, name) values ('used@example.test', 'Ana')")
		exec(rows)
		// The row's version changes with each write.
		version := func() (is string, fresh bool) {
			t.Helper()
			if err := a.pool.QueryRow(ctx, "select xmin::text, coalesce(used_at > now() - interval '30 seconds', false) from "+one.table).Scan(&is, &fresh); err != nil {
				t.Fatal(err)
			}
			return is, fresh
		}
		for _, before := range []string{"null", "now() - interval '61 seconds'"} {
			exec("update " + one.table + " set used_at = " + before)
			first := one.works()
			written, fresh := version()
			second := one.works()
			if again, _ := version(); !first || !second || !fresh || again != written {
				t.Errorf("%s from %s: works %v and %v, written %v, once %v", one.table, before, first, second, fresh, again == written)
			}
		}
		exec("update users set disabled_at = now()")
		if one.works() {
			t.Error(one.table, "works for someone without access")
		}
		exec("update users set disabled_at = null")
		if !one.works() {
			t.Error(one.table, "does not work again")
		}
		// A call that comes while its row is being deleted waits, and is refused.
		for _, before := range []string{"now()", "null"} {
			exec("update " + one.table + " set used_at = " + before)
			tx, err := a.pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx)
			if _, err := tx.Exec(ctx, "delete from "+one.table); err != nil {
				t.Fatal(err)
			}
			answer := make(chan bool, 1)
			go func() { answer <- one.works() }()
			waits := false
			for end := time.Now().Add(5 * time.Second); !waits && len(answer) == 0 && time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
				if err := a.pool.QueryRow(ctx, "select exists (select from pg_locks where not granted)").Scan(&waits); err != nil {
					t.Fatal(err)
				}
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if works := <-answer; works || !waits {
				t.Errorf("%s used at %s, while it is deleted: works %v, waits %v", one.table, before, works, waits)
			}
			exec(rows)
		}
		exec(one.ends)
		if one.works() {
			t.Error(one.table, "works after:", one.ends)
		}
	}
}

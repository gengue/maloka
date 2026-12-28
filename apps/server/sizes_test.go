package main

import (
	"context"
	"runtime"
	"testing"
)

func TestASizeFitsItsServer(t *testing.T) {
	power := Size{16, 8, 50}
	for _, c := range []struct {
		name   string
		memory uint64
		cpus   int
		want   Size
	}{
		{"a large server", 64 << 30, 16, power},
		{"a small one keeps a quarter for everyone else", 16 << 30, 4, Size{12, 4, 50}},
		{"an agent does not fit in less", 2 << 30, 1, Size{2, 1, 50}},
		{"unknown memory", 0, 8, power},
	} {
		if got := power.within(c.memory, c.cpus); got != c.want {
			t.Errorf("%s: %v", c.name, got)
		}
	}
}

// checkSizes: a team gives Power to its people, and what is set for one person wins.
func checkSizes(t *testing.T, a *App, ana, bruno *tester) {
	a.Normal = Size{4, 2, 20}
	a.envs.Normal = a.Normal
	a.envs.own.at = serverState{CPUs: 8, Arch: runtime.GOARCH}
	ctx := context.Background()
	var team int64
	if err := a.pool.QueryRow(ctx, "insert into groups (name) values ('Builders') returning id").Scan(&team); err != nil {
		t.Fatal(err)
	}
	power := func() bool {
		t.Helper()
		var is bool
		if err := a.pool.QueryRow(ctx, "select exists (select from power_users where user_id = $1)", bruno.id).Scan(&is); err != nil {
			t.Fatal(err)
		}
		return is
	}
	people, one := "/company/admin/people", "/company/admin/people/"+itoa(bruno.id)
	if ana.must(t, 204, "PATCH", people, map[string]any{"ids": []int64{bruno.id}, "join": team}); power() {
		t.Error("Power without asking for it")
	}
	if ana.must(t, 204, "PATCH", "/company/admin/groups/"+itoa(team), map[string]any{"power": true}); !power() {
		t.Error("the team gives nothing")
	}
	if ana.must(t, 204, "PATCH", one, map[string]any{"size": "normal"}); power() {
		t.Error("a person's own size does not win")
	}
	if ana.must(t, 204, "PATCH", people, map[string]any{"ids": []int64{bruno.id}, "size": ""}); !power() {
		t.Error("automatic is not what the team gives")
	}
	ana.must(t, 400, "PATCH", one, map[string]any{"size": "huge"})

	sizes := Sizes{Size{3, 1, 10}, Size{8, 1, 30}}
	if status, _ := bruno.do(t, "PUT", "/company/admin/sizes", sizes); status != 403 {
		t.Error("a member changed the sizes:", status)
	}
	ana.must(t, 400, "PUT", "/company/admin/sizes", Sizes{Size{1, 1, 10}, Size{8, 1, 30}})
	ana.must(t, 204, "PUT", "/company/admin/sizes", sizes)
	if got, err := a.envs.sizeOf(ctx, bruno.id); err != nil || got != sizes.Power {
		t.Error(got, err)
	}
	env := a.envs.of(bruno.id)
	if env.files.Store(29 << 30); env.over() {
		t.Error("under what Power allows")
	}
	if env.files.Store(31 << 30); !env.over() {
		t.Error("over what Power allows")
	}
	env.files.Store(0)
	ana.must(t, 204, "DELETE", "/company/admin/groups/"+itoa(team), nil)
}

package main

import (
	"context"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/tunnel"
)

// The checks need a database and the simulated services: INTEG_DB and INTEG_SIM.
const (
	appAt     = "localhost:29220"
	modelAt   = "127.0.0.1:29221"
	egressAt  = "127.0.0.1:29222"
	replicaAt = "127.0.0.1:29223"
)

func newApp(ctx context.Context, shared string) *App {
	config := Config{Product: "Workspace", AppURL: "http://" + appAt, Secret: "0123456789abcdef0123456789abcdef", SharedDir: shared,
		Prefix: "integ-test", OpenRouterKey: "test", Models: []string{"m/one"}, Images: []string{"x"}}
	config.WebDir = shared
	os.WriteFile(shared+"/index.html", []byte("<html></html>"), 0o600)
	os.WriteFile(shared+"/manifest.webmanifest", []byte("{}"), 0o600)
	pool, err := connect(ctx, os.Getenv("INTEG_DB"))
	if err != nil {
		panic(err)
	}
	if err := migrate(ctx, pool); err != nil {
		panic(err)
	}
	a := &App{Config: config, pool: pool, q: db.New(pool), modelCalls: tunnel.NewQueue(), wayOut: tunnel.NewQueue(),
		spending: make(chan struct{}, 1)}
	a.folderSoon = a.newFolderSoon()
	a.auth = &Auth{Config: config, q: a.q, provider: provider(os.Getenv("INTEG_SIM") + "/dcr")}
	a.envs = newEnvironments(config, a.q)
	a.envs.own.docker = &docker.Client{HTTP: &http.Client{Transport: noDocker{}}} // the tests start no environments
	a.envs.authorities = []byte("test")
	return a
}

// With REPLICA, this program is a second copy of the server, so locks that only live in one process do not help.
func TestMain(m *testing.M) {
	if os.Getenv("REPLICA") != "" {
		dir, _ := os.MkdirTemp("", "integ")
		panic(http.ListenAndServe(replicaAt, &ModelProxy{App: newApp(context.Background(), dir)}))
	}
	os.Exit(m.Run())
}

type noDocker struct{}

func (noDocker) RoundTrip(*http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("[]"))}, nil
}

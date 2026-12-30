package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/base64"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"platform/internal/t3"
)

// An answer that begins before its question has ended is not cut, whichever way it goes.
func TestEarlyAnswers(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	for _, one := range []string{
		"insert into shares (id, account_id, author_id, kind, source, title, content, access, people, version, last) values ('s', $1, $1, 'app', 'votes', 'Votes', '', 'private', '{}', 1, 1)",
		"insert into programs (id, share_id) select 1, 's' where $1 > 0",
		"insert into connectors (slug, title, url, access, kind) select 'tide', 'Tide', 'http://there.test/api', 'open', 'api' where $1 > 0",
	} {
		if _, err := a.pool.Exec(ctx, one, ana.ID); err != nil {
			t.Fatal(err)
		}
	}
	there := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Early") == "" {
			w.Write([]byte(`{"credential":"once"}`))
			return
		}
		http.NewResponseController(w).EnableFullDuplex()
		w.WriteHeader(200)
		http.NewResponseController(w).Flush()
		io.Copy(w, r.Body)
	}))
	defer there.Close()
	dial := func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, there.Listener.Addr().String())
	}
	oldT3, oldOut, oldDefault := t3.Transport.DialContext, egressTransport.DialContext, http.DefaultTransport
	defer func() {
		t3.Transport.DialContext, egressTransport.DialContext, http.DefaultTransport = oldT3, oldOut, oldDefault
	}()
	t3.Transport.DialContext, egressTransport.DialContext = dial, dial
	plain := &http.Transport{DialContext: dial}
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		r.URL.Scheme = "http"
		return plain.RoundTrip(r)
	})
	a.envs.of(ana.ID).ready = true
	a.programs.of(1).ready = true
	if err := a.connectApp(httptest.NewRecorder(), httptest.NewRequest("POST", "/company/apps", nil), ana); err != nil {
		t.Fatal(err)
	}
	own, err := a.q.AppsOf(ctx, ana.ID)
	if err != nil {
		t.Fatal(err)
	}
	pass := a.envs.Pass(ana.ID, 1)

	for name, handler := range map[string]http.HandlerFunc{
		"environment": func(w http.ResponseWriter, r *http.Request) {
			if err := a.toEnvironment(w, r, ana, false); err != nil {
				t.Error(err)
			}
		},
		"apps of T3 Code": func(w http.ResponseWriter, r *http.Request) { r.Host = own + ".apps.test"; a.fromApp(w, r) },
		"program": func(w http.ResponseWriter, r *http.Request) {
			r.AddCookie(a.programCookie(a.sealText(hash("ana"), "app:s")))
			a.toProgram(w, r, "s")
		},
		"connector": func(w http.ResponseWriter, r *http.Request) {
			(&ModelProxy{App: a}).connector(w, r, ana, nil, "api", "tide", "x")
		},
		"way out": func(w http.ResponseWriter, r *http.Request) {
			r.URL.Scheme, r.URL.Host = "http", "there.test"
			r.Header.Set("Proxy-Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte("x:"+pass)))
			(&Egress{App: a}).ServeHTTP(w, r)
		},
	} {
		t.Run(name, func(t *testing.T) {
			server := httptest.NewServer(handler)
			defer server.Close()
			conn, err := net.Dial("tcp", server.Listener.Addr().String())
			if err != nil {
				t.Fatal(err)
			}
			asksSlowly(t, conn)
		})
	}
	t.Run("program with a key", func(t *testing.T) {
		mine, its := net.Pipe()
		go (&Egress{App: a}).open(ctx, its, ana, "there.test:443", nil)
		asksSlowly(t, tls.Client(mine, &tls.Config{InsecureSkipVerify: true}))
	})
}

func asksSlowly(t *testing.T, conn net.Conn) {
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	question, rest := io.Pipe()
	r, _ := http.NewRequest("POST", "http://there.test/api/x", question)
	r.Header.Set("X-Early", "yes")
	go func() {
		for range 5 {
			time.Sleep(50 * time.Millisecond)
			io.WriteString(rest, "more")
		}
		rest.Close()
	}()
	go r.Write(conn)
	res, err := http.ReadResponse(bufio.NewReader(conn), r)
	if err != nil {
		t.Fatal(err)
	}
	if text, err := io.ReadAll(res.Body); err != nil || string(text) != strings.Repeat("more", 5) {
		t.Errorf("cut: %d %q, %v", res.StatusCode, text, err)
	}
}

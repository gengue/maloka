package tunnel

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

func pair(t *testing.T) (main, worker *Link) {
	a, b := net.Pipe()
	worker, err := Over(a, true)
	if err != nil {
		t.Fatal(err)
	}
	if main, err = Over(b, false); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { main.Close(); worker.Close() })
	return main, worker
}

func TestATunnelCarriesWebRequestsAndLargeAnswers(t *testing.T) {
	main, worker := pair(t)
	queue := NewQueue()
	defer queue.Close()
	go http.Serve(queue, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n, _ := io.Copy(io.Discard, r.Body) // all of it has to arrive before anything is answered
		if n != 5<<20 {
			w.WriteHeader(http.StatusTeapot)
		}
		io.WriteString(w, strings.Repeat("x", 20<<20))
	}))
	go worker.Serve(func(name string) (func(net.Conn), error) {
		if name != "web" {
			return nil, errors.New("there is no " + name)
		}
		return queue.Add, nil
	})
	client := http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return main.Dial(ctx, "web") }}}
	res, err := client.Post("http://worker/", "text/plain", strings.NewReader(strings.Repeat("y", 5<<20)))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if got, err := io.Copy(io.Discard, res.Body); err != nil || got != 20<<20 || res.StatusCode != 200 {
		t.Error(got, res.StatusCode, err)
	}
	if _, err := main.Dial(context.Background(), "nothing"); err == nil || !strings.Contains(err.Error(), "there is no nothing") {
		t.Error(err)
	}
}

func TestHalfOfAConnectionCanBeOver(t *testing.T) {
	main, worker := pair(t)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go func() {
		conn, _ := l.Accept()
		said, _ := io.ReadAll(conn) // ends only when the other side has said everything
		time.Sleep(50 * time.Millisecond)
		conn.Write(append(said, " and back"...))
		conn.Close()
	}()
	go worker.Serve(func(string) (func(net.Conn), error) {
		out, err := net.Dial("tcp", l.Addr().String())
		return func(in net.Conn) { Join(in, out) }, err
	})
	conn, err := main.Dial(context.Background(), "it")
	if err != nil {
		t.Fatal(err)
	}
	io.WriteString(conn, "there")
	conn.Close()
	if got, err := io.ReadAll(conn); string(got) != "there and back" {
		t.Error(string(got), err)
	}
}

func TestWhatIsOpenEndsWithTheLink(t *testing.T) {
	main, worker := pair(t)
	go worker.Serve(func(string) (func(net.Conn), error) { return func(net.Conn) {}, nil })
	conn, err := main.Dial(context.Background(), "it")
	if err != nil {
		t.Fatal(err)
	}
	worker.Close()
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := conn.Read(make([]byte, 1)); err == nil || errors.Is(err, context.DeadlineExceeded) {
		t.Error(err)
	}
	select {
	case <-main.Done():
	case <-time.After(5 * time.Second):
		t.Error("the other side did not notice")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if _, err := main.Dial(ctx, "it"); err == nil {
		t.Error("opened in a link that is over")
	}
}

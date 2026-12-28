// Package tunnel carries many connections inside the one that another server opens to us, so that server needs no open port.
package tunnel

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/hashicorp/yamux"
)

// Link is what joins two servers. Either side can open connections in it.
type Link struct{ session *yamux.Session }

// Over makes a link of a connection. Exactly one of its two sides is the first.
func Over(conn net.Conn, first bool) (*Link, error) {
	config := yamux.DefaultConfig()
	config.LogOutput = io.Discard
	config.KeepAliveInterval = 10 * time.Second
	config.ConnectionWriteTimeout = 20 * time.Second
	config.MaxStreamWindowSize = 8 << 20  // or files would go slowly to a server far away
	config.StreamCloseTimeout = time.Hour // half of a long download can be over
	config.AcceptBacklog = 1024
	side := yamux.Server
	if first {
		side = yamux.Client
	}
	session, err := side(conn, config)
	if err != nil {
		return nil, err
	}
	return &Link{session}, nil
}

func (l *Link) Close() error          { return l.session.Close() }
func (l *Link) Done() <-chan struct{} { return l.session.CloseChan() }

// Dial opens a connection to something that the other side knows by this name.
func (l *Link) Dial(ctx context.Context, name string) (net.Conn, error) {
	stream, err := l.session.OpenStream()
	if err != nil {
		return nil, failed(err)
	}
	stop := context.AfterFunc(ctx, func() { stream.SetDeadline(time.Unix(1, 0)) })
	stream.SetDeadline(time.Now().Add(15 * time.Second))
	_, err = io.WriteString(stream, name+"\n")
	var answer string
	if err == nil {
		answer, err = line(stream)
	}
	if err == nil && answer != "" {
		err = errors.New(answer)
	}
	if !stop() && err == nil {
		err = ctx.Err()
	}
	if err != nil {
		stream.Close()
		return nil, failed(err)
	}
	stream.SetDeadline(time.Time{})
	return stream, nil
}

// failed is as when a server on the same network does not answer.
func failed(err error) error { return &net.OpError{Op: "dial", Net: "tunnel", Err: err} }

// Serve opens what the other side asks for until the link ends. Whoever opens it gets a connection that is ready to use.
func (l *Link) Serve(open func(name string) (func(net.Conn), error)) {
	for {
		stream, err := l.session.AcceptStream()
		if err != nil {
			return
		}
		go func() {
			stream.SetDeadline(time.Now().Add(15 * time.Second))
			name, err := line(stream)
			if err != nil {
				stream.Close()
				return
			}
			use, err := open(name)
			answer := ""
			if err != nil {
				answer = strings.ReplaceAll(err.Error(), "\n", " ")
			}
			if _, wrong := io.WriteString(stream, answer+"\n"); err != nil || wrong != nil {
				stream.Close()
				return
			}
			stream.SetDeadline(time.Time{})
			use(stream)
		}()
	}
}

// line reads no more than the line: what follows is for others.
func line(r io.Reader) (string, error) {
	var out []byte
	for one := make([]byte, 1); len(out) < 512; {
		if _, err := io.ReadFull(r, one); err != nil {
			return "", err
		}
		if one[0] == '\n' {
			return string(out), nil
		}
		out = append(out, one[0])
	}
	return "", bufio.ErrTooLong
}

// Join passes everything between two connections. When one side has said all it had to, the other can still answer.
func Join(a, b net.Conn) {
	done := make(chan struct{})
	pass := func(to, from net.Conn) {
		io.Copy(to, from)
		if half, ok := to.(interface{ CloseWrite() error }); ok {
			half.CloseWrite()
		} else {
			to.Close() // of a connection in a link this closes only our half
		}
		done <- struct{}{}
	}
	go pass(a, b)
	go pass(b, a)
	<-done
	<-done
	a.Close()
	b.Close()
}

// Queue is a net.Listener of connections that come some other way.
type Queue struct {
	arrived chan net.Conn
	closed  chan struct{}
	once    sync.Once
}

func NewQueue() *Queue { return &Queue{arrived: make(chan net.Conn), closed: make(chan struct{})} }

func (q *Queue) Add(conn net.Conn) {
	select {
	case q.arrived <- conn:
	case <-q.closed:
		conn.Close()
	}
}

func (q *Queue) Accept() (net.Conn, error) {
	select {
	case conn := <-q.arrived:
		return conn, nil
	case <-q.closed:
		return nil, net.ErrClosed
	}
}

func (q *Queue) Close() error {
	q.once.Do(func() { close(q.closed) })
	return nil
}

func (q *Queue) Addr() net.Addr { return &net.TCPAddr{} }

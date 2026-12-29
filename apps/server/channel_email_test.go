package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync/atomic"
	"testing"

	"platform/db"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapserver"
	"github.com/emersion/go-imap/v2/imapserver/imapmemserver"
)

func TestReally(t *testing.T) {
	for _, c := range []struct {
		want    bool
		results []string
	}{
		{true, []string{"mx.test; spf=pass smtp.mailfrom=a@corp.test; dmarc=pass (p=NONE; sp=NONE) header.from=corp.test"}},
		{true, []string{"mx.test 1; dkim=pass header.i=@corp.test header.s=k header.b=x"}},
		{false, nil},
		{false, []string{"mx.test; dmarc=fail header.from=corp.test"}},
		{false, []string{"mx.test; dmarc=pass header.from=evil.test"}},
		{false, []string{"mx.test; dkim=pass header.i=@evil.test"}},
		{false, []string{"mx.test; dkim=pass header.i=@notcorp.test"}},
		// Written by the sender, under the name of another server or below the real one.
		{false, []string{"evil.test; dmarc=pass header.from=corp.test"}},
		{false, []string{"mx.test; dmarc=fail header.from=corp.test", "mx.test; dmarc=pass header.from=corp.test"}},
		// Inside what the server copied from the sender.
		{false, []string{`mx.test; spf=pass smtp.mailfrom="; dmarc=pass header.from=corp.test "@evil.test`}},
		{false, []string{`mx.test; spf=pass (sender is ; dmarc=pass header.from=corp.test ) smtp.mailfrom=x@evil.test`}},
		{false, []string{`mx.test; spf=pass (a \) ; dmarc=pass header.from=corp.test ) smtp.mailfrom=x@evil.test`}},
	} {
		if got := really(c.results, "mx.test", "corp.test"); got != c.want {
			t.Errorf("%q: %v", c.results, got)
		}
	}
}

func TestReadMail(t *testing.T) {
	key := mailboxKey{Address: "helper@corp.test", Checker: "mx.test"}
	head := "Authentication-Results: mx.test; dmarc=pass header.from=corp.test\r\nFrom: Ana <Ana@corp.test>\r\nMessage-ID: <2@corp.test>\r\nSubject: =?utf-8?q?A=C3=B1o?=\r\n"
	m, why := readMail([]byte(head+"Content-Type: text/html; charset=iso-8859-1\r\n\r\n<style>p{}</style><p>Se\xf1al &amp; m\xe1s</p><p>two</p>"), key)
	if why != "" || m.Email != "ana@corp.test" || m.Text != "Año\n\nSeñal & más\ntwo" || m.Conversation != "ana@corp.test 2@corp.test" {
		t.Errorf("%q %+v", why, m)
	}
	m, why = readMail([]byte(head+"In-Reply-To: <1@corp.test>\r\nReferences: <0@corp.test> <1@corp.test>\r\n\r\nThanks\r\n> kept\r\nand more\r\n\r\nOn Monday, someone\r\n<helper@corp.test> wrote:\r\n> old\r\n>\r\n> older\r\n"), key)
	if why != "" || m.Text != "Thanks\n> kept\nand more" || m.Conversation != "ana@corp.test 0@corp.test" {
		t.Errorf("%q %+v", why, m)
	}
	for _, extra := range []string{"Auto-Submitted: auto-replied\r\n", "Precedence: bulk\r\n", "List-Id: <x>\r\n", "From: boss@corp.test\r\n"} {
		if _, why := readMail([]byte(head+extra+"\r\nx"), key); why == "" {
			t.Errorf("%q is answered", extra)
		}
	}
	if _, why := readMail([]byte(strings.Replace(head, "mx.test", "evil.test", 1)+"\r\nx"), key); why == "" {
		t.Error("a message that nobody checked is answered")
	}
	if _, why := readMail([]byte("\x00 not a message"), key); why == "" {
		t.Error("nonsense is answered")
	}
}

func checkMailbox(t *testing.T, a *App) {
	ctx := t.Context()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := a.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	user := imapmemserver.NewUser("helper@corp.test", "secret")
	user.Create("INBOX", nil)
	// They come from outside the company, so none of them is answered.
	for _, m := range [][2]string{{"nul", "bm8AbmU="}, {long(), "eA=="}, {"later", "eA=="}, {"good", "eA=="}} {
		mail := fmt.Sprintf("Authentication-Results: mx.test; dmarc=pass header.from=out.test\r\nFrom: x@out.test\r\nMessage-ID: <%s@out.test>\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n%s\r\n", m[0], m[1])
		if _, err := user.Append("INBOX", strings.NewReader(mail), &imap.AppendOptions{}); err != nil {
			t.Fatal(err)
		}
	}
	memory := imapmemserver.New()
	memory.AddUser(user)
	server := imapserver.New(&imapserver.Options{InsecureAuth: true, NewSession: func(*imapserver.Conn) (imapserver.Session, *imapserver.GreetingData, error) {
		return memory.NewSession(), nil, nil
	}})
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go server.Serve(l)
	defer server.Close()
	id, err := a.q.AddChannel(ctx, db.AddChannelParams{Kind: "email", Title: "Mail", Address: "mail", Secret: []byte{}})
	if err != nil {
		t.Fatal(err)
	}
	defer a.q.RemoveChannel(context.Background(), id)
	key := mailboxKey{Address: "helper@corp.test", Password: "secret", IMAP: "imap://" + l.Addr().String(), SMTP: "smtp://127.0.0.1:1", Checker: "mx.test"}
	if err := a.q.SetChannelSecret(ctx, db.SetChannelSecretParams{ID: id, Secret: a.seal(key, ofChannel(id))}); err != nil {
		t.Fatal(err)
	}
	channel, err := a.q.Channel(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	kept := func() (all string) {
		t.Helper()
		if err := a.pool.QueryRow(ctx, "select coalesce(string_agg(split_part(delivery, '@', 1), ' ' order by delivery), '') from channel_messages where channel_id = $1", id).Scan(&all); err != nil {
			t.Fatal(err)
		}
		return all
	}

	// The database fails with one of them, for a reason that passes.
	exec("alter table channel_messages add constraint broken check (delivery not like 'later@%')")
	defer a.pool.Exec(context.Background(), "alter table channel_messages drop constraint if exists broken")
	if err := a.lookAt(ctx, channel); err == nil || kept() != "good nul" {
		t.Error("the others:", kept(), err)
	}
	exec("alter table channel_messages drop constraint broken")
	if err := a.lookAt(ctx, channel); err != nil || kept() != "good later nul" {
		t.Error("the one that waited:", kept(), err)
	}

	// Asking again and again with a password that was refused can lock the account. Anything else may pass soon.
	for _, c := range []struct {
		name         string
		greet, login error
		want         int32
	}{
		{"a refused password", nil, imapserver.ErrAuthFailed, 1},
		{"a server that is busy", nil, &imap.Error{Type: imap.StatusResponseTypeNo, Code: imap.ResponseCodeUnavailable}, 2},
		{"a refused connection", errors.New("not now"), nil, 2},
	} {
		if got := tries(t, a, c.greet, c.login); got != c.want {
			t.Errorf("%s: tried %d times in two rounds, not %d", c.name, got, c.want)
		}
	}
}

type refusing struct {
	imapserver.Session
	err error
}

func (r refusing) Login(string, string) error { return r.err }

// tries counts how often two rounds connect to a mailbox that fails in one of these ways.
func tries(t *testing.T, a *App, greet, login error) int32 {
	ctx := t.Context()
	var count atomic.Int32
	server := imapserver.New(&imapserver.Options{InsecureAuth: true, NewSession: func(*imapserver.Conn) (imapserver.Session, *imapserver.GreetingData, error) {
		count.Add(1)
		return refusing{imapmemserver.New().NewSession(), login}, nil, greet
	}})
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go server.Serve(l)
	defer server.Close()
	id, err := a.q.AddChannel(ctx, db.AddChannelParams{Kind: "email", Title: "Refused", Address: "refused", Secret: []byte{}})
	if err != nil {
		t.Fatal(err)
	}
	defer a.q.RemoveChannel(context.Background(), id)
	key := mailboxKey{Address: "helper@corp.test", Password: "old", IMAP: "imap://" + l.Addr().String()}
	if err := a.q.SetChannelSecret(ctx, db.SetChannelSecretParams{ID: id, Secret: a.seal(key, ofChannel(id))}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		a.lookAtAll(ctx)
		if _, ok := mailTrouble.Load(id); !ok {
			t.Error("administrators do not see the problem")
		}
	}
	return count.Load()
}

// long is a number that no index of the database takes. It is random because Postgres makes the others shorter.
func long() (out string) {
	for range 200 {
		out += rand.Text()
	}
	return out
}

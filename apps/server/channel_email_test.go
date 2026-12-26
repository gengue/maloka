package main

import (
	"strings"
	"testing"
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

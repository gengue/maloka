package main

import (
	"bytes"
	"cmp"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/smtp"
	"path"
	"slices"
	"strings"
	"sync"
	"time"

	"platform/db"
	"platform/internal/richtext"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	_ "github.com/emersion/go-message/charset"
	"github.com/emersion/go-message/mail"
)

// mailbox is an address where people write to their own assistant, or to that of a team space. It is read over IMAP and
// answers over SMTP, which every mail provider has.
type mailbox struct {
	app  *App
	name string // who its answers are from
	key  mailboxKey
}

type mailboxKey struct {
	Address, Password string
	IMAP, SMTP        string
	Checker           string // how the provider signs its checks of who really wrote, in Authentication-Results
}

const (
	maxMail  = 25 << 20
	mailTime = 60 * time.Second
	mailWait = 15 * time.Second // between looks at a mailbox
	mailRest = 5 * time.Minute  // after its password was refused, because asking again and again can lock the account
)

func (b *mailbox) open(ctx context.Context) error {
	k := &b.key
	k.Address = strings.ToLower(strings.TrimSpace(k.Address))
	if a, err := mail.ParseAddress(k.Address); err != nil || a.Address != k.Address {
		return problem{http.StatusBadRequest, "The address is not valid."}
	}
	k.IMAP, k.SMTP, k.Checker = strings.TrimSpace(k.IMAP), strings.TrimSpace(k.SMTP), strings.ToLower(strings.TrimSpace(k.Checker))
	if k.IMAP == "" && k.SMTP == "" && k.Checker == "" {
		k.IMAP, k.SMTP, k.Checker = "imap.gmail.com", "smtp.gmail.com", "mx.google.com"
	}
	if k.IMAP == "" || k.SMTP == "" || k.Checker == "" {
		return problem{http.StatusBadRequest, "The mail servers are missing."}
	}
	c, err := b.in(ctx)
	if err != nil {
		log.Println("email:", err)
		return problem{http.StatusBadGateway, "The mailbox does not open with this password."}
	}
	c.Close()
	out, err := b.out(ctx)
	if err != nil {
		log.Println("email:", err)
		return problem{http.StatusBadGateway, "The mailbox opens, but it cannot send."}
	}
	out.Close()
	return nil
}

func (b *mailbox) close(context.Context) error { return nil }

func (b *mailbox) read(*http.Request, []byte) ([]incoming, error) { return nil, errNotTheirs } // nobody calls: it is looked at

func (b *mailbox) around(context.Context, *incoming, time.Time) (string, error) { return "", nil }

// server splits what an administrator wrote. "imap://" and "smtp://" are for servers without encryption.
func server(written, plain, port string) (address string, open bool) {
	address, open = strings.CutPrefix(written, plain+"://")
	if _, _, err := net.SplitHostPort(address); err != nil {
		address = net.JoinHostPort(address, port)
	}
	return address, open
}

func (b *mailbox) dial(ctx context.Context, address string, open bool) (net.Conn, error) {
	d := &net.Dialer{Timeout: 15 * time.Second}
	var conn net.Conn
	var err error
	if open {
		conn, err = d.DialContext(ctx, "tcp", address)
	} else {
		conn, err = (&tls.Dialer{NetDialer: d}).DialContext(ctx, "tcp", address)
	}
	if err == nil {
		conn.SetDeadline(time.Now().Add(mailTime))
	}
	return conn, err
}

var errPassword = errors.New("the mailbox refused the password")

// in signs in to the mailbox and opens its inbox.
func (b *mailbox) in(ctx context.Context) (*imapclient.Client, error) {
	address, open := server(b.key.IMAP, "imap", "993")
	conn, err := b.dial(ctx, address, open)
	if err != nil {
		return nil, err
	}
	c := imapclient.New(conn, nil)
	if err = c.Login(b.key.Address, b.key.Password).Wait(); err == nil {
		_, err = c.Select("INBOX", nil).Wait()
	} else if no, ok := errors.AsType[*imap.Error](err); ok && no.Type == imap.StatusResponseTypeNo && no.Code != imap.ResponseCodeUnavailable {
		err = fmt.Errorf("%w: %w", errPassword, err)
	}
	if err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}

// out signs in to the server that sends.
func (b *mailbox) out(ctx context.Context) (*smtp.Client, error) {
	address, open := server(b.key.SMTP, "smtp", "587")
	host, port, _ := net.SplitHostPort(address)
	conn, err := b.dial(ctx, address, open || port != "465")
	if err != nil {
		return nil, err
	}
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		conn.Close()
		return nil, err
	}
	if !open && port != "465" {
		err = c.StartTLS(&tls.Config{ServerName: host})
	}
	if err == nil {
		auth := smtp.PlainAuth("", b.key.Address, b.key.Password, host)
		if open {
			auth = unencrypted{auth}
		}
		err = c.Auth(auth)
	}
	if err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}

// unencrypted signs in to a server that an administrator chose to use without encryption.
type unencrypted struct{ smtp.Auth }

func (u unencrypted) Start(s *smtp.ServerInfo) (string, []byte, error) {
	with := *s
	with.TLS = true
	return u.Auth.Start(&with)
}

// ---- Reading ----

var (
	mailTrouble sync.Map // by channel, why its mailbox could not be read the last time
	mailRefused sync.Map // by channel, when its password was refused; a new password comes with a new channel
)

// mailboxes looks for new mail in each one, for as long as the server runs.
func (a *App) mailboxes(ctx context.Context) {
	for ; ctx.Err() == nil; time.Sleep(mailWait) {
		a.lookAtAll(ctx)
	}
}

func (a *App) lookAtAll(ctx context.Context) {
	channels, err := a.q.Mailboxes(ctx)
	if err != nil {
		log.Println("email:", err)
		return
	}
	var all sync.WaitGroup
	for _, c := range channels {
		if at, ok := mailRefused.Load(c.ID); ok && time.Since(at.(time.Time)) < mailRest {
			continue
		}
		all.Go(func() {
			ctx, cancel := context.WithTimeout(ctx, mailTime)
			defer cancel()
			if err := a.lookAt(ctx, c); err != nil {
				log.Printf("channel %d: %v", c.ID, err)
				mailTrouble.Store(c.ID, "The mailbox could not be read.")
				if errors.Is(err, errPassword) {
					mailRefused.Store(c.ID, time.Now())
				}
			} else {
				mailTrouble.Delete(c.ID)
			}
		})
	}
	all.Wait()
}

func (a *App) lookAt(ctx context.Context, c db.Channel) error {
	s, err := a.service(c)
	if err != nil {
		return err
	}
	b := s.(*mailbox)
	in, err := b.in(ctx)
	if err != nil {
		return err
	}
	defer in.Close()
	found, err := in.UIDSearch(&imap.SearchCriteria{NotFlag: []imap.Flag{imap.FlagSeen}}, nil).Wait()
	if err != nil {
		return err
	}
	uids := found.AllUIDs()
	var failed error
	for _, uid := range uids[:min(len(uids), 20)] {
		m, why, err := b.message(in, uid)
		if err != nil {
			return err
		}
		if why != "" {
			log.Printf("channel %d: a message was left out: %s", c.ID, why)
		} else {
			m.Private = c.SpaceID == nil
			if err := a.write(ctx, c.ID, m); err != nil {
				failed = err // it stays unread, for the next time, and those after it do not wait
				continue
			}
		}
		// Marked only once it is written down here, so nothing is lost in between.
		if err := in.Store(imap.UIDSetNum(uid), &imap.StoreFlags{Op: imap.StoreFlagsAdd, Silent: true, Flags: []imap.Flag{imap.FlagSeen}}, nil).Close(); err != nil {
			return err
		}
	}
	return failed
}

func fetchMail(in *imapclient.Client, uid imap.UID) ([]byte, error) {
	size, err := in.Fetch(imap.UIDSetNum(uid), &imap.FetchOptions{RFC822Size: true}).Collect()
	if err != nil || len(size) == 0 || size[0].RFC822Size > maxMail {
		return nil, err
	}
	whole := &imap.FetchItemBodySection{Peek: true}
	got, err := in.Fetch(imap.UIDSetNum(uid), &imap.FetchOptions{BodySection: []*imap.FetchItemBodySection{whole}}).Collect()
	if err != nil || len(got) == 0 {
		return nil, err
	}
	return got[0].FindBodySection(whole), nil
}

// message reads one, or says why it gets no answer.
func (b *mailbox) message(in *imapclient.Client, uid imap.UID) (m incoming, why string, err error) {
	raw, err := fetchMail(in, uid)
	if err != nil || raw == nil {
		return m, "it is gone or too large", err
	}
	m, why = readMail(raw, b.key)
	return m, why, nil
}

func readMail(raw []byte, key mailboxKey) (m incoming, why string) {
	r, err := mail.CreateReader(bytes.NewReader(raw))
	if err != nil {
		return m, "it cannot be read"
	}
	h := r.Header
	from, err := h.AddressList("From")
	if err != nil || len(from) != 1 || len(h.Values("From")) != 1 {
		return m, "it does not say who it is from"
	}
	m.Email = strings.ToLower(from[0].Address)
	_, domain, _ := strings.Cut(m.Email, "@")
	auto := strings.ToLower(h.Get("Auto-Submitted"))
	switch {
	case m.Email == key.Address, auto != "" && auto != "no", h.Get("List-Id") != "",
		slices.Contains([]string{"bulk", "junk", "list"}, strings.ToLower(h.Get("Precedence"))):
		return m, "a program wrote it"
	case !really(h.Values("Authentication-Results"), key.Checker, domain):
		return m, "the mail server did not confirm who wrote it"
	}
	id, _ := h.MessageID()
	if id == "" {
		return m, "it has no number"
	}
	before, _ := h.MsgIDList("In-Reply-To")
	first, _ := h.MsgIDList("References")
	first = append(first, before...)
	first = append(first, id)
	m.Delivery, m.Thread = id, id
	m.Conversation = m.Email + " " + first[0] // an answer to someone else's message is another conversation
	m.Subject, _ = h.Subject()
	m.Subject = strings.Join(strings.Fields(m.Subject), " ")

	plain, rich := "", ""
	for {
		p, err := r.NextPart()
		if err != nil {
			break
		}
		if name := attachment(p); name != "" {
			m.Files++
			continue
		}
		kind, _, _ := mime.ParseMediaType(p.Header.Get("Content-Type"))
		content, _ := io.ReadAll(io.LimitReader(p.Body, 1<<20))
		switch text := strings.ToValidUTF8(string(content), ""); {
		case (kind == "" || kind == "text/plain") && plain == "":
			plain = text
		case kind == "text/html" && rich == "":
			rich = text
		}
	}
	m.Text = strings.TrimSpace(strings.ReplaceAll(cmp.Or(strings.TrimSpace(plain), richtext.WithoutTags(rich)), "\r\n", "\n"))
	if len(before) > 0 {
		m.Text = withoutQuote(m.Text)
	} else {
		m.Text = strings.TrimSpace(m.Subject + "\n\n" + m.Text)
	}
	if m.Text == "" && m.Files > 0 {
		m.Text = "See the attached files."
	}
	return m, ""
}

func attachment(p *mail.Part) string {
	a, ok := p.Header.(*mail.AttachmentHeader)
	if !ok {
		return ""
	}
	name, _ := a.Filename()
	name = strings.Map(func(r rune) rune {
		if r < ' ' || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, strings.ToValidUTF8(name, ""))
	name = strings.TrimLeft(strings.TrimSpace(name), ".-")
	if len(name) > 120 {
		end := path.Ext(name)
		end = end[:min(len(end), 20)]
		name = strings.ToValidUTF8(name[:120-len(end)], "") + end
	}
	return cmp.Or(name, "file")
}

type mailFile struct {
	name    string
	content []byte
}

// files gets a message's attachments again, when it is its turn.
func (b *mailbox) files(ctx context.Context, m incoming) ([]mailFile, error) {
	in, err := b.in(ctx)
	if err != nil {
		return nil, err
	}
	defer in.Close()
	found, err := in.UIDSearch(&imap.SearchCriteria{Header: []imap.SearchCriteriaHeaderField{{Key: "Message-ID", Value: m.Thread}}}, nil).Wait()
	if err != nil {
		return nil, err
	}
	var files []mailFile
	for _, uid := range found.AllUIDs() {
		raw, err := fetchMail(in, uid)
		if err != nil {
			return nil, err
		}
		// Someone else can send a message with the same number.
		if same, why := readMail(raw, b.key); why != "" || same.Email != m.Email || same.Delivery != m.Delivery {
			continue
		}
		r, err := mail.CreateReader(bytes.NewReader(raw))
		if err != nil {
			return nil, err
		}
		for {
			p, err := r.NextPart()
			if err != nil {
				return files, nil
			}
			if name := attachment(p); name != "" {
				content, err := io.ReadAll(p.Body)
				if err != nil {
					return nil, err
				}
				files = append(files, mailFile{name, content})
			}
		}
	}
	return files, nil
}

// keepFiles puts what came with an email in the account's files, and says where.
func (a *App) keepFiles(ctx context.Context, account db.User, b *mailbox, m incoming, key string) ([]string, error) {
	files, err := b.files(ctx, m)
	if err != nil {
		return nil, err
	}
	defer a.envs.Use(account.ID)()
	if _, _, err := a.envs.Start(ctx, account.ID, false); err != nil {
		return nil, err
	}
	names := []string{}
	for i, f := range files {
		name := f.name
		if slices.ContainsFunc(files[:i], func(o mailFile) bool { return o.name == name }) {
			name = fmt.Sprintf("%d %s", i+1, name)
		}
		// A folder of its own, so that nothing there is replaced. The key is the same if this has to be done again.
		name = "inbox/email-" + key[:8] + "/" + name
		if err := a.put(ctx, account.ID, name, time.Now(), int64(len(f.content)), bytes.NewReader(f.content)); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, nil
}

// really says whether the mail server confirmed that a message comes from its sender's domain. What other servers, or
// the sender, wrote about it does not count.
func really(results []string, checker, domain string) bool {
	for _, result := range results {
		parts := strings.Split(bare(result), ";")
		if by := strings.Fields(parts[0]); len(by) == 0 || !strings.EqualFold(by[0], checker) {
			continue
		}
		// The server puts its own on top, so any below that says the same is not to be trusted.
		for _, part := range parts[1:] {
			words := strings.Fields(strings.ToLower(part))
			if len(words) == 0 {
				continue
			}
			about := map[string]string{}
			for _, word := range words[1:] {
				name, value, _ := strings.Cut(word, "=")
				about[name] = value
			}
			switch words[0] {
			case "dmarc=pass":
				if about["header.from"] == domain {
					return true
				}
			case "dkim=pass":
				if about["header.d"] == domain || strings.HasSuffix(about["header.i"], "@"+domain) {
					return true
				}
			}
		}
		return false
	}
	return false
}

// bare leaves out comments and what is between quotes, which the sender may have chosen.
func bare(header string) string {
	var out strings.Builder
	depth, quoted, escaped := 0, false, false
	for _, r := range header {
		switch {
		case escaped:
			escaped = false
		case r == '\\' && (quoted || depth > 0):
			escaped = true
		case r == '"' && depth == 0:
			quoted = !quoted
			out.WriteRune('"')
		case quoted:
		case r == '(':
			depth++
			out.WriteRune(' ')
		case r == ')' && depth > 0:
			depth--
		case depth == 0:
			out.WriteRune(r)
		}
	}
	return out.String()
}

// withoutQuote leaves out the earlier message that mail programs put below an answer.
func withoutQuote(text string) string {
	lines := strings.Split(text, "\n")
	end := len(lines)
	for end > 0 && (strings.HasPrefix(lines[end-1], ">") || strings.TrimSpace(lines[end-1]) == "") {
		end--
	}
	if !slices.ContainsFunc(lines[end:], func(l string) bool { return strings.HasPrefix(l, ">") }) {
		return text
	}
	// "On ... wrote:", in one line or two
	for n := 0; n < 2 && end > 0 && strings.TrimSpace(lines[end-1]) != ""; n++ {
		if n == 0 && !strings.HasSuffix(strings.TrimSpace(lines[end-1]), ":") {
			break
		}
		end--
	}
	return cmp.Or(strings.TrimSpace(strings.Join(lines[:end], "\n")), text)
}

// ---- Answering ----

func (b *mailbox) say(ctx context.Context, to incoming, key, answer string) error {
	message, err := b.write(to, key, answer)
	if err != nil {
		return err
	}
	c, err := b.out(ctx)
	if err != nil {
		return err
	}
	defer c.Close()
	return hand(c, b.key.Address, to.Email, message)
}

func (b *mailbox) write(to incoming, key, answer string) ([]byte, error) {
	_, domain, _ := strings.Cut(b.key.Address, "@")
	subject := cmp.Or(to.Subject, "Your message")
	if !strings.HasPrefix(strings.ToLower(subject), "re:") {
		subject = "Re: " + subject
	}
	_, first, _ := strings.Cut(to.Conversation, " ") // keeps the next answer in the same conversation
	var rich, out bytes.Buffer
	if err := richtext.Markdown.Convert([]byte(answer), &rich); err != nil {
		return nil, err
	}
	for _, line := range []string{
		"From: " + (&mail.Address{Name: b.name, Address: b.key.Address}).String(),
		"To: " + (&mail.Address{Address: to.Email}).String(),
		"Subject: " + mime.QEncoding.Encode("utf-8", subject),
		"Date: " + time.Now().Format(time.RFC1123Z),
		"Message-ID: <" + key + "@" + domain + ">",
		"In-Reply-To: <" + to.Thread + ">",
		"References: <" + first + "> <" + to.Thread + ">",
		"Auto-Submitted: auto-replied", // so that no program answers it
		"MIME-Version: 1.0",
		`Content-Type: multipart/alternative; boundary="` + key + `"`,
	} {
		out.WriteString(line + "\r\n")
	}
	for _, part := range [][2]string{{"plain", asText(answer)}, {"html", rich.String()}} {
		fmt.Fprintf(&out, "\r\n--%s\r\nContent-Type: text/%s; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n", key, part[0])
		for encoded := base64.StdEncoding.EncodeToString([]byte(part[1])); encoded != ""; {
			n := min(76, len(encoded))
			out.WriteString(encoded[:n] + "\r\n")
			encoded = encoded[n:]
		}
	}
	fmt.Fprintf(&out, "\r\n--%s--\r\n", key)
	return out.Bytes(), nil
}

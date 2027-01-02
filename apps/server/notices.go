package main

import (
	"cmp"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"log"
	"mime"
	"net"
	"net/http"
	"net/smtp"
	"net/url"
	"slices"
	"strings"
	"time"

	"platform/db"
	"platform/internal/richtext"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// Telling people things when they are not looking: in their direct messages with the assistant or, without them, by email.

type noticeState struct {
	On  bool   `json:"on"`
	How string `json:"how"` // "Google Chat", "email" or, if there is no way yet, empty
	// The chat app that the person has to write to first.
	First string `json:"first"`
}

func (a *App) noticesOf(ctx context.Context, account, user db.User) (n noticeState, err error) {
	if n.On, err = a.q.Notice(ctx, db.NoticeParams{AccountID: account.ID, UserID: user.ID}); err != nil {
		return n, err
	}
	_, err = a.q.ChannelPerson(ctx, user.ID)
	switch {
	case err == nil:
		n.How = services["google"]
	case !errors.Is(err, pgx.ErrNoRows):
		return n, err
	case a.SMTPURL != "":
		n.How = "email"
	default:
		n.First, err = a.q.GoogleChannel(ctx)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return n, err
}

func (a *App) setNotices(w http.ResponseWriter, r *http.Request, account db.User, in struct{ On bool }) error {
	user := person(r, account)
	var err error
	if in.On {
		err = a.q.AddNotice(r.Context(), db.AddNoticeParams{AccountID: account.ID, UserID: user.ID})
	} else {
		err = a.q.RemoveNotice(r.Context(), db.RemoveNoticeParams{AccountID: account.ID, UserID: user.ID})
	}
	return done(w, err)
}

// quietRule is how work that nobody is waiting for ends in silence. Without a word it cannot: OpenCode then asks for one.
const quietRule = "If this work started on its own and there is nothing the person needs to know or do, answer only: Nothing new."

// againRule is for an automation that goes on in one chat. Told only to say what is new, the default model often answered without looking again.
const againRule = "When the same task comes again in a chat, do all of it again with fresh information, since things may have changed. " +
	"Then tell only what your earlier answers do not say, and if that is nothing, answer only: Nothing new."

func nothingNew(answer string) bool {
	return strings.EqualFold(strings.Trim(answer, " \n.*_`\""), "nothing new")
}

// waitingLong is how long a chat waits before the person hears of it: they may be in front of it.
const waitingLong = 5 * time.Minute

// tellNews tells those who asked about each run of a routine that has finished since the last look, and about each chat
// that waits for them.
func (a *App) tellNews(ctx context.Context, id int64, address, token string, tasks []t3.Task, waits []t3.Waiting) error {
	people, err := a.q.Notices(ctx, id)
	if err != nil || len(people) == 0 {
		return err
	}
	// Two looks at once would both find the same run and tell it twice. What one leaves out, the next one finds.
	telling := &a.envs.of(id).telling
	if !telling.TryLock() {
		return nil
	}
	defer telling.Unlock()
	env, err := a.q.Environment(ctx, id)
	if err != nil {
		return err
	}
	before, now := map[string]time.Time{}, map[string]time.Time{}
	if err := json.Unmarshal(env.Told, &before); err != nil {
		return err
	}
	type news struct {
		at                time.Time
		title, text, chat string
	}
	var all []news
	found := false
	for _, task := range tasks {
		if task.LastRunAt == nil {
			continue
		}
		if !task.LastRunAt.After(before[task.ID]) || task.Unfinished() || task.LastRunStatus != "succeeded" && task.LastRunStatus != "failed" {
			now[task.ID] = before[task.ID]
			continue
		}
		now[task.ID], found = *task.LastRunAt, true
		answer, quiet, err := t3.Ran(ctx, address, token, task)
		if err != nil {
			return err
		}
		if task.LastRunStatus == "failed" {
			answer = cmp.Or(answer, "It failed.")
		} else if quiet || nothingNew(answer) {
			continue
		}
		all = append(all, news{at: *task.LastRunAt, title: task.Title, text: cmp.Or(answer, "Finished.")})
	}
	for _, wait := range waits {
		key := "waits:" + wait.Request
		if at, told := before[key]; told {
			now[key] = at
			continue
		}
		if time.Since(wait.Since) < waitingLong {
			continue
		}
		chat, err := t3.Read(ctx, address, token, wait.Thread)
		if err != nil {
			return err
		}
		question, still := chat.Asks(wait.Request)
		if !still {
			continue
		}
		now[key], found = wait.Since, true
		all = append(all, news{wait.Since, wait.Title, cmp.Or(question, "It needs your OK."), wait.Thread})
	}
	if !found {
		return nil
	}
	// Written down first: a message that is lost is better than one that comes every minute.
	if err := a.q.SetTold(ctx, db.SetToldParams{UserID: id, Told: encode(now)}); err != nil {
		return err
	}
	if len(all) == 0 {
		return nil
	}
	account, err := a.q.User(ctx, id)
	if err != nil {
		return err
	}
	for _, one := range all {
		a.tellThem(ctx, account, slices.DeleteFunc(slices.Clone(people), func(p db.NoticesRow) bool { return !one.at.After(p.Since) }), one.title, one.text, one.chat)
	}
	return nil
}

// tellAll tells whoever asked for this account's notices.
func (a *App) tellAll(ctx context.Context, account db.User, title, text, chat string) {
	people, err := a.q.Notices(ctx, account.ID)
	if err != nil {
		log.Printf("telling account %d: %v", account.ID, err)
	}
	a.tellThem(ctx, account, people, title, text, chat)
}

func (a *App) tellThem(ctx context.Context, account db.User, people []db.NoticesRow, title, text, chat string) {
	if len(people) == 0 {
		return
	}
	text = "**" + title + "**\n\n" + text
	if chat != "" {
		if link := a.chatLink(ctx, account, chat); link != "" {
			text += "\n\n[Open the chat](" + link + ")"
		}
	}
	for _, p := range people {
		if err := a.tell(ctx, p.User, text); err != nil {
			log.Printf("telling person %d: %v", p.User.ID, err)
		}
	}
}

func (a *App) tell(ctx context.Context, user db.User, text string) error {
	at, err := a.q.ChannelPerson(ctx, user.ID)
	if err == nil {
		s, err := a.service(at.Channel)
		if err != nil {
			return err
		}
		return s.say(ctx, incoming{Place: at.Place}, numbered(a.Secret, "tell "+text+time.Now().String(), user.ID), text)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if a.SMTPURL == "" {
		return errors.New("there is no way to reach them")
	}
	return a.email(user.Email, text)
}

// email sends plain text. Its first line is the subject.
func (a *App) email(to, markdown string) error {
	server, err := url.Parse(a.SMTPURL)
	if err != nil {
		return errors.New("SMTP_URL is not valid")
	}
	subject, body, _ := strings.Cut(asText(markdown), "\r\n")
	message := "From: " + a.EmailFrom + "\r\nTo: " + to + "\r\nSubject: " + mime.QEncoding.Encode("utf-8", strings.Join(strings.Fields(subject), " ")) +
		"\r\nDate: " + time.Now().Format(time.RFC1123Z) + "\r\nAuto-Submitted: auto-generated\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n" +
		strings.TrimLeft(body, "\r\n") + "\r\n" + a.AppURL + "\r\n"
	return deliver(server, a.EmailFrom, to, message)
}

var mailPatience = 30 * time.Second

// deliver is smtp.SendMail with an end: a mail server that does not answer would hold back everything else.
func deliver(server *url.URL, from, to, message string) error {
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(server.Hostname(), cmp.Or(server.Port(), "587")), mailPatience)
	if err != nil {
		return err
	}
	conn.SetDeadline(time.Now().Add(mailPatience))
	c, err := smtp.NewClient(conn, server.Hostname())
	if err != nil {
		conn.Close()
		return err
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: server.Hostname()}); err != nil {
			return err
		}
	}
	if server.User != nil {
		password, _ := server.User.Password()
		// It refuses to send the password without TLS.
		if err := c.Auth(smtp.PlainAuth("", server.User.Username(), password, server.Hostname())); err != nil {
			return err
		}
	}
	return hand(c, from, to, []byte(message))
}

// hand gives a mail server one message.
func hand(c *smtp.Client, from, to string, message []byte) error {
	if err := errors.Join(c.Mail(from), c.Rcpt(to)); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(message); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	c.Quit() // it is sent already
	return nil
}

// asText writes Markdown the way plain emails do.
func asText(markdown string) string {
	var out strings.Builder
	for _, l := range richtext.Lines(markdown) {
		out.WriteString(strings.Repeat("  ", l.Indent) + map[string]string{"bullet": "- ", "ordered": l.Number + ". "}[l.Kind])
		for _, s := range l.Spans {
			out.WriteString(s.Text)
			if s.Link != "" && s.Link != s.Text {
				out.WriteString(" (" + s.Link + ")")
			}
		}
		out.WriteString("\r\n")
	}
	return out.String()
}

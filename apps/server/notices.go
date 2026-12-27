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

func (a *App) setNotices(w http.ResponseWriter, r *http.Request, account db.User) error {
	var in struct{ On bool }
	if err := read(r, &in); err != nil {
		return err
	}
	user := person(r, account)
	var err error
	if in.On {
		err = a.q.AddNotice(r.Context(), db.AddNoticeParams{AccountID: account.ID, UserID: user.ID})
	} else {
		err = a.q.RemoveNotice(r.Context(), db.RemoveNoticeParams{AccountID: account.ID, UserID: user.ID})
	}
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// tellRuns tells those who asked about each run of a routine that has finished since the last look.
func (a *App) tellRuns(ctx context.Context, id int64, address, token string, tasks []t3.Task) error {
	people, err := a.q.Notices(ctx, id)
	if err != nil || len(people) == 0 {
		return err
	}
	env, err := a.q.Environment(ctx, id)
	if err != nil {
		return err
	}
	before, now := map[string]time.Time{}, map[string]time.Time{}
	if err := json.Unmarshal(env.Told, &before); err != nil {
		return err
	}
	type news struct {
		at   time.Time
		text string
	}
	var all []news
	for _, task := range tasks {
		if task.LastRunAt == nil {
			continue
		}
		if task.LastRunAt.Equal(before[task.ID]) || task.LastRunQueued || task.LastRunInProgress || task.LastRunStatus != "succeeded" && task.LastRunStatus != "failed" {
			now[task.ID] = before[task.ID]
			continue
		}
		now[task.ID] = *task.LastRunAt
		answer, err := t3.Ran(ctx, address, token, task)
		if err != nil {
			return err
		}
		if answer == "" {
			answer = "Finished."
			if task.LastRunStatus == "failed" {
				answer = "It failed."
			}
		}
		all = append(all, news{*task.LastRunAt, "**" + task.Title + "**\n\n" + answer})
	}
	if len(all) == 0 {
		return nil
	}
	// Written down first: a message that is lost is better than one that comes every minute.
	if err := a.q.SetTold(ctx, db.SetToldParams{UserID: id, Told: encode(now)}); err != nil {
		return err
	}
	for _, one := range all {
		for _, p := range people {
			if one.at.After(p.Since) {
				if err := a.tell(ctx, p.User, one.text); err != nil {
					log.Printf("telling person %d: %v", p.User.ID, err)
				}
			}
		}
	}
	return nil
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
		"\r\nDate: " + time.Now().Format(time.RFC1123Z) + "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n" +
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
	if err := errors.Join(c.Mail(from), c.Rcpt(to)); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write([]byte(message)); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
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

// ---- Feedback ----

func (a *App) giveFeedback(w http.ResponseWriter, r *http.Request, user db.User) error {
	var in struct{ Text string }
	if err := read(r, &in); err != nil {
		return err
	}
	in.Text = strings.TrimSpace(in.Text)
	if in.Text == "" || len(in.Text) > 5000 {
		return problem{http.StatusBadRequest, "Write between 1 and 5000 characters."}
	}
	if err := a.q.AddFeedback(r.Context(), db.AddFeedbackParams{UserID: user.ID, Text: in.Text}); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) feedback(w http.ResponseWriter, r *http.Request, _ db.User) error {
	list, err := a.q.Feedback(r.Context())
	if err != nil {
		return err
	}
	return reply(w, list)
}

func (a *App) finishFeedback(w http.ResponseWriter, r *http.Request, _ db.User) error {
	if n, err := a.q.FinishFeedback(r.Context(), pathID(r)); err != nil {
		return err
	} else if n == 0 {
		return pgx.ErrNoRows
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

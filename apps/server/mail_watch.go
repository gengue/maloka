package main

import (
	"cmp"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"mime"
	"net/http"
	"net/mail"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"platform/db"
	"platform/internal/richtext"

	"golang.org/x/sync/errgroup"
)

// Work that starts when an email arrives. We look in the account's own Gmail, so that waiting costs neither AI nor an
// environment that is on. What arrives goes the way of the hooks.

const (
	gmailScope  = "https://www.googleapis.com/auth/gmail.readonly"
	mailOverlap = 10 * time.Minute // Gmail can find a message some time after it arrived
	mailAtOnce  = 8                // accounts
	mailText    = 50_000           // characters of an email that the assistant gets
	reconnect   = "Connect Gmail again."
)

// mailFilter says which emails. Empty is all of them.
type mailFilter struct {
	From    string `json:"from"` // addresses and domains, with commas
	Subject string `json:"subject"`
}

func (a *App) watchMail(ctx context.Context) {
	for ; ctx.Err() == nil; time.Sleep(time.Minute) {
		hooks, err := a.q.MailHooks(ctx)
		if err != nil {
			log.Println("mail:", err)
			continue
		}
		var all errgroup.Group
		all.SetLimit(mailAtOnce)
		for len(hooks) > 0 { // they come in the order of their accounts
			n := slices.IndexFunc(hooks, func(one db.MailHooksRow) bool { return one.Hook.AccountID != hooks[0].Hook.AccountID })
			if n < 0 {
				n = len(hooks)
			}
			some := hooks[:n]
			hooks = hooks[n:]
			all.Go(func() error {
				ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
				defer cancel()
				if err := a.lookForMail(ctx, some); err != nil {
					log.Printf("mail of account %d: %v", some[0].Hook.AccountID, err)
				}
				return nil
			})
		}
		all.Wait()
	}
}

// lookForMail looks for what one account's automations wait for.
func (a *App) lookForMail(ctx context.Context, hooks []db.MailHooksRow) error {
	account := hooks[0].Hook.AccountID
	_, key, err := a.ownConnection(ctx, gmailScope, account)
	if errors.Is(err, errNotConnected) {
		return a.mailEnded(ctx, account, hooks)
	}
	if err != nil {
		return err
	}
	box := gmail{address: a.GmailURL + "/gmail/v1/users/me/", key: "Bearer " + key, read: map[string]*gmailMessage{}}
	for _, one := range hooks {
		err := a.lookFor(ctx, box, one)
		if status, ok := errors.AsType[httpStatus](err); ok && (status.code == http.StatusUnauthorized || strings.Contains(status.body, "insufficient")) {
			log.Printf("mail of account %d: %v", account, err)
			return a.mailEnded(ctx, account, hooks)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func (a *App) lookFor(ctx context.Context, box gmail, one db.MailHooksRow) error {
	h, room, start := one.Hook, hooksHourly-one.Lately, time.Now()
	var filter mailFilter
	if err := json.Unmarshal(h.Mail, &filter); err != nil {
		return err
	}
	after := h.ReadTo.Add(-mailOverlap)
	if after.Before(h.Since) {
		after = h.Since
	}
	found, err := box.find(ctx, filter.query(after, a.EmailFrom))
	if err != nil {
		return err
	}
	known, err := a.q.MailCalls(ctx, db.MailCallsParams{HookID: h.ID, Deliveries: found})
	if err != nil {
		return err
	}
	slices.Reverse(found) // the oldest first
	readTo := start
	for _, id := range found {
		if slices.Contains(known, id) {
			continue
		}
		m, err := box.get(ctx, id)
		if err != nil {
			return err
		}
		if m == nil || m.at().Before(h.Since) || !filter.matches(m) {
			continue
		}
		if room <= 0 { // the rest waits for the next hour
			readTo = m.at()
			break
		}
		thread := numbered(a.Secret, "hook:"+itoa(h.ID)+":"+id, 0)
		body := []byte(m.text())
		added, err := a.q.AddMailCall(ctx, db.AddMailCallParams{ID: h.ID, Since: h.Since, Text: h.Text, AuthorID: h.AuthorID, Delivery: id, ThreadID: thread, Body: body})
		if err != nil {
			return err
		}
		if added == 0 {
			return nil // it was paused or changed meanwhile
		}
		room--
		// Not with this look's end: an answer takes longer.
		go a.answerHook(context.WithoutCancel(ctx), db.HookCallsLeftRow{Hook: h, Delivery: id, ThreadID: thread, Body: body})
	}
	return a.q.MailRead(ctx, db.MailReadParams{ID: h.ID, Since: h.Since, ReadTo: readTo, Trouble: ""})
}

// mailEnded says once that Gmail is not connected anymore. What arrives meanwhile is found when it is again.
func (a *App) mailEnded(ctx context.Context, id int64, hooks []db.MailHooksRow) error {
	told := true
	for _, one := range hooks {
		if one.Hook.Trouble == reconnect {
			continue
		}
		told = false
		if err := a.q.MailRead(ctx, db.MailReadParams{ID: one.Hook.ID, Since: one.Hook.Since, ReadTo: one.Hook.ReadTo, Trouble: reconnect}); err != nil {
			return err
		}
	}
	if told {
		return nil
	}
	account, err := a.q.User(ctx, id)
	if err == nil {
		a.tellAll(ctx, account, "Gmail", reconnect+" Your automations wait for it.", "")
	}
	return err
}

var oneSender = regexp.MustCompile(`^([a-z0-9._%+'&=~-]+@)?[a-z0-9.-]+\.[a-z]{2,}$`)

func (f mailFilter) senders() []string {
	all := strings.FieldsFunc(strings.ToLower(f.From), func(r rune) bool { return strings.ContainsRune(",; \t\r\n", r) })
	for i := range all {
		all[i] = strings.TrimPrefix(all[i], "@")
	}
	return all
}

func (f mailFilter) query(after time.Time, notFrom string) string {
	q := "in:inbox after:" + strconv.FormatInt(after.Unix(), 10)
	if notFrom != "" { // our own notices would start it again, forever
		q += " -from:" + notFrom
	}
	if senders := f.senders(); len(senders) > 0 {
		q += " from:(" + strings.Join(senders, " OR ") + ")"
	}
	if f.Subject != "" {
		q += ` subject:"` + strings.ReplaceAll(f.Subject, `"`, " ") + `"`
	}
	return q
}

// matches looks at the address itself: Gmail also finds what the sender calls themselves.
func (f mailFilter) matches(m *gmailMessage) bool {
	if strings.EqualFold(m.header("Auto-Submitted"), "auto-replied") { // two programs would go on answering each other
		return false
	}
	senders := f.senders()
	if len(senders) == 0 {
		return true
	}
	from, err := mail.ParseAddress(m.header("From"))
	if err != nil {
		return false
	}
	address := strings.ToLower(from.Address)
	return slices.ContainsFunc(senders, func(one string) bool {
		if strings.Contains(one, "@") {
			return address == one
		}
		return strings.HasSuffix(address, "@"+one) || strings.HasSuffix(address, "."+one)
	})
}

type gmail struct {
	address, key string
	read         map[string]*gmailMessage // several automations can wait for the same one
}

// find lists the numbers of all that match, the newest first.
func (g gmail) find(ctx context.Context, query string) (found []string, err error) {
	for page := ""; ; {
		var list struct {
			Messages      []struct{ ID string }
			NextPageToken string
		}
		ask := url.Values{"q": {query}, "maxResults": {"500"}}
		if page != "" {
			ask.Set("pageToken", page)
		}
		if err := fetch(ctx, "GET", g.address+"messages?"+ask.Encode(), g.key, nil, &list); err != nil {
			return nil, err
		}
		for _, m := range list.Messages {
			found = append(found, m.ID)
		}
		if page = list.NextPageToken; page == "" {
			return found, nil
		}
	}
}

type gmailMessage struct {
	ID           string
	InternalDate int64 `json:",string"` // in milliseconds
	Snippet      string
	Payload      gmailPart
}

type gmailPart struct {
	MimeType, Filename string
	Headers            []struct{ Name, Value string }
	Body               struct{ Data string }
	Parts              []gmailPart
}

// get reads one, or nothing if it was deleted meanwhile.
func (g gmail) get(ctx context.Context, id string) (*gmailMessage, error) {
	if m, ok := g.read[id]; ok {
		return m, nil
	}
	m := &gmailMessage{}
	err := fetch(ctx, "GET", g.address+"messages/"+url.PathEscape(id)+"?format=full", g.key, nil, m)
	if _, tooLarge := errors.AsType[*json.SyntaxError](err); tooLarge { // then how it begins has to do
		m = &gmailMessage{}
		err = fetch(ctx, "GET", g.address+"messages/"+url.PathEscape(id)+"?format=metadata", g.key, nil, m)
	}
	if status, ok := errors.AsType[httpStatus](err); ok && status.code == http.StatusNotFound {
		m, err = nil, nil
	}
	if err == nil {
		g.read[id] = m
	}
	return m, err
}

func (m *gmailMessage) at() time.Time { return time.UnixMilli(m.InternalDate) }

func (m *gmailMessage) header(name string) string {
	for _, h := range m.Payload.Headers {
		if strings.EqualFold(h.Name, name) {
			if value, err := new(mime.WordDecoder).DecodeHeader(h.Value); err == nil {
				return value
			}
			return h.Value
		}
	}
	return ""
}

// text is what the assistant gets. With the number, its own tools can open the files or write a draft.
func (m *gmailMessage) text() string {
	plain, rich, files := "", "", []string{}
	var walk func(gmailPart)
	walk = func(p gmailPart) {
		if p.Filename != "" {
			files = append(files, p.Filename)
		} else if content, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(p.Body.Data, "=")); err == nil {
			switch {
			case p.MimeType == "text/plain" && plain == "":
				plain = string(content)
			case p.MimeType == "text/html" && rich == "":
				rich = string(content)
			}
		}
		for _, part := range p.Parts {
			walk(part)
		}
	}
	walk(m.Payload)
	var out strings.Builder
	for _, name := range []string{"From", "To", "Cc", "Date", "Subject"} {
		if value := m.header(name); value != "" {
			out.WriteString(name + ": " + value + "\n")
		}
	}
	out.WriteString("Gmail message ID: " + m.ID + "\n")
	if len(files) > 0 {
		out.WriteString("Attachments: " + strings.Join(files, ", ") + "\n")
	}
	text := []rune(cmp.Or(strings.TrimSpace(plain), richtext.WithoutTags(rich), m.Snippet))
	return out.String() + "\n" + string(text[:min(len(text), mailText)])
}

// ---- What the web asks for ----

type mailView struct {
	Connector   int64               `json:"connector"` // 0 if the company has no Gmail
	Connected   bool                `json:"connected"`
	Automations []db.MailHooksOfRow `json:"automations"`
}

func (a *App) mailHooks(w http.ResponseWriter, r *http.Request, account db.User) error {
	list, err := a.q.MailHooksOf(r.Context(), account.ID)
	if err != nil {
		return err
	}
	id, _, err := a.ownConnection(r.Context(), gmailScope, account.ID)
	if err != nil && id == 0 && !errors.Is(err, errNotConnected) {
		return err
	}
	return reply(w, mailView{Connector: id, Connected: err == nil, Automations: list})
}

// mailAddress says whose mail it is.
func (a *App) mailAddress(w http.ResponseWriter, r *http.Request, account db.User) error {
	_, key, err := a.ownConnection(r.Context(), gmailScope, account.ID)
	if errors.Is(err, errNotConnected) {
		return problem{http.StatusConflict, reconnect}
	}
	if err != nil {
		return err
	}
	var of struct {
		EmailAddress string `json:"emailAddress"`
	}
	if err := fetch(r.Context(), "GET", a.GmailURL+"/gmail/v1/users/me/profile", "Bearer "+key, nil, &of); err != nil {
		log.Printf("mail of account %d: %v", account.ID, err)
		return problem{http.StatusBadGateway, "Gmail does not answer. Try again."}
	}
	return reply(w, of)
}

func (a *App) saveMailHook(w http.ResponseWriter, r *http.Request, account db.User) error {
	var in struct{ Title, Text, From, Subject string }
	if err := read(r, &in); err != nil {
		return err
	}
	filter := mailFilter{From: strings.TrimSpace(in.From), Subject: strings.Join(strings.Fields(in.Subject), " ")}
	in.Title, in.Text = title(in.Title), strings.TrimSpace(in.Text)
	if in.Title == "" || in.Text == "" || utf8.RuneCountInString(in.Text) > 20_000 || len(filter.From) > 2_000 || len(filter.Subject) > 200 {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if slices.ContainsFunc(filter.senders(), func(one string) bool { return !oneSender.MatchString(one) }) {
		return problem{http.StatusBadRequest, "From takes addresses or domains, like ana@example.com or example.com."}
	}
	id, author := pathID(r), person(r, account).ID
	if r.Method == http.MethodPost {
		var err error
		if id, err = a.q.AddMailHook(r.Context(), db.AddMailHookParams{AccountID: account.ID, AuthorID: author, Title: in.Title, Text: in.Text, Mail: encode(filter)}); err != nil {
			return err
		}
		return reply(w, map[string]int64{"id": id})
	}
	changed, err := a.q.ChangeMailHook(r.Context(), db.ChangeMailHookParams{ID: id, AccountID: account.ID, AuthorID: author, Title: in.Title, Text: in.Text, Mail: encode(filter)})
	if err != nil {
		return err
	}
	if changed == 0 {
		return problem{http.StatusNotFound, "Not found."}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// turnMailHook changes nothing else: what the page shows of it may be old.
func (a *App) turnMailHook(w http.ResponseWriter, r *http.Request, account db.User) error {
	var in struct{ On bool }
	if err := read(r, &in); err != nil {
		return err
	}
	if err := a.q.PauseMailHook(r.Context(), db.PauseMailHookParams{ID: pathID(r), AccountID: account.ID, AuthorID: person(r, account).ID, Paused: !in.On}); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

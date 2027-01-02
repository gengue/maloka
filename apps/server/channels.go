package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"platform/db"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Channels are chat apps outside where an assistant answers. In a room it is a team space's assistant, so everyone there
// talks to the same one. In a direct message it is the person's own, and a mailbox can be either.

// incoming is what someone wrote there, in the same form for every service.
type incoming struct {
	Delivery, Conversation string
	Email, Text            string
	Private                bool // a direct message: nobody else reads it
	Place, Thread          string
	Asker                  string // the service's own number for the person
	Subject                string // of an email, or a task's name
	Files                  int    // how many came with it
	Assigned               bool   // a task was given to it, so it has to read it as it is now
}

// service is a chat app with a channel's keys in it.
//
//sumtype:decl
type service interface {
	// read checks that the request comes from the service, and says what people wrote.
	read(r *http.Request, body []byte) ([]incoming, error)
	// say answers in the same place. The same key twice is the same message.
	say(ctx context.Context, to incoming, key, markdown string) error
	// around is what the assistant should know of the place, besides the message. It can also give the message a subject.
	around(ctx context.Context, m *incoming, since time.Time) (string, error)
	// close undoes there what connecting it did.
	close(ctx context.Context) error
}

var errNotTheirs = errors.New("the request does not come from the service")

func ofChannel(id int64) string { return fmt.Sprintf("channel:%d", id) }

func (a *App) service(c db.Channel) (service, error) {
	switch c.Kind {
	case "google":
		g := &googleChat{app: a, address: a.AppURL + "/channels/" + c.Address}
		return g, a.unseal(c.Secret, ofChannel(c.ID), &g.key)
	case "clickup":
		u := &clickUp{app: a, address: a.AppURL + "/channels/" + c.Address}
		return u, a.unseal(c.Secret, ofChannel(c.ID), &u.key)
	case "email":
		return a.mailbox(c)
	}
	return nil, fmt.Errorf("unknown channel %q", c.Kind)
}

func (a *App) mailbox(c db.Channel) (*mailbox, error) {
	b := &mailbox{app: a, name: a.Product}
	if c.SpaceID != nil {
		b.name = c.Title
	}
	return b, a.unseal(c.Secret, ofChannel(c.ID), &b.key)
}

// hear takes what a service sends. It is only written down: services do not wait for an agent.
func (a *App) hear(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, err := a.q.ChannelAt(ctx, r.PathValue("address"))
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	var heard []incoming
	if err == nil {
		var body []byte
		if body, err = io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20)); err != nil {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
			return
		}
		var s service
		if s, err = a.service(c); err == nil {
			heard, err = s.read(r, body)
		}
	}
	if errors.Is(err, errNotTheirs) {
		log.Printf("channel %d: %v", c.ID, err)
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	for _, m := range heard {
		if err != nil {
			break
		}
		err = a.write(ctx, c.ID, m)
	}
	if err != nil {
		log.Printf("channel %d: %v", c.ID, err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte("{}"))
}

// write puts a message in line to be answered.
func (a *App) write(ctx context.Context, channel int64, m incoming) error {
	m.Text, m.Subject = strings.TrimSpace(storable(m.Text)), storable(m.Subject)
	if m.Text == "" || m.Conversation == "" || m.Delivery == "" {
		return nil
	}
	m.Text = shortened(m.Text, 20_000)
	added, err := a.q.AddChannelMessage(ctx, db.AddChannelMessageParams{ChannelID: channel, Delivery: m.Delivery, Conversation: m.Conversation, Payload: encode(m)})
	if added > 0 {
		go a.answerNext(context.WithoutCancel(ctx), channel, m.Conversation)
	}
	var no *pgconn.PgError
	if errors.As(err, &no) && (strings.HasPrefix(no.Code, "22") || strings.HasPrefix(no.Code, "54")) {
		// Its data is not valid, or over a limit such as that of an index. It would be refused each time that it is sent.
		log.Printf("channel %d: a message was left out: %v", channel, err)
		return nil
	}
	return err
}

// storable leaves out what Postgres refuses in a text.
func storable(text string) string {
	return strings.ReplaceAll(strings.ToValidUTF8(text, ""), "\x00", "")
}

// resume answers what was left waiting when the server stopped.
func (a *App) resume(ctx context.Context) {
	if err := a.q.ForgetChannelMessages(ctx); err != nil {
		log.Println("channels:", err)
	}
	channels, err := a.q.ChannelsOf(ctx, new(int64))
	if err != nil {
		log.Println("channels:", err)
		return
	}
	for _, c := range channels {
		// ClickUp stops calling an address that has been failing, as it does while this server is off.
		if s, err := a.service(c); err != nil {
			log.Printf("channel %d: %v", c.ID, err)
		} else if u, ok := s.(*clickUp); ok {
			if err := u.wake(ctx); err != nil {
				log.Printf("channel %d: %v", c.ID, err)
			}
		}
	}
	waiting, err := a.q.WaitingConversations(ctx)
	if err != nil {
		log.Println("channels:", err)
	}
	for _, w := range waiting {
		go func() {
			for a.answerNext(ctx, w.ChannelID, w.Conversation) {
			}
		}()
	}
}

var conversations sync.Map // one answer at a time in each

// answerNext answers the oldest message that waits in a conversation, and says whether to go on with the next.
func (a *App) answerNext(ctx context.Context, channel int64, conversation string) bool {
	lock, _ := conversations.LoadOrStore(fmt.Sprint(channel, " ", conversation), &sync.Mutex{})
	lock.(*sync.Mutex).Lock()
	defer lock.(*sync.Mutex).Unlock()
	row, err := a.q.NextChannelMessage(ctx, db.NextChannelMessageParams{ChannelID: channel, Conversation: conversation})
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			log.Printf("channel %d: %v", channel, err)
		}
		return false
	}
	state, note := "answered", ""
	for try := time.Duration(1); ; try++ {
		err = a.answer(ctx, row)
		if no, ok := errors.AsType[refusal](err); ok {
			state, note, err = "refused", no.why, nil
		}
		if err == nil || try == 3 || ctx.Err() != nil {
			break
		}
		log.Printf("channel %d: %v", channel, err)
		time.Sleep(try * 3 * time.Second)
	}
	if ctx.Err() != nil {
		return false // it stays waiting
	}
	if err != nil {
		log.Printf("channel %d: %v", channel, err)
		state, note = "failed", err.Error()
	}
	if err := a.q.FinishChannelMessage(ctx, db.FinishChannelMessageParams{ID: row.ID, State: state, Note: shortened(storable(note), 300)}); err != nil {
		log.Printf("channel %d: %v", channel, err)
		return false // it still waits, and would be answered again at once
	}
	return true
}

// refusal is an answer that does not come from the assistant.
type refusal struct {
	why  string
	text string // what is said there. Without it, nothing is
}

func (r refusal) Error() string { return r.why }

func (a *App) answer(ctx context.Context, row db.ChannelMessage) error {
	var m incoming
	if err := json.Unmarshal(row.Payload, &m); err != nil {
		return err
	}
	c, err := a.q.Channel(ctx, row.ChannelID)
	if err != nil {
		return err
	}
	s, err := a.service(c)
	if err != nil {
		return err
	}
	key := numbered(a.Secret, "channel", row.ID)
	text, err := a.answerTo(ctx, row.ID, c, s, &m, key)
	if no, ok := errors.AsType[refusal](err); ok && no.text != "" {
		text = no.text
	} else if err != nil {
		return err
	}
	return cmp.Or(s.say(ctx, m, key, text), err)
}

func (a *App) answerTo(ctx context.Context, row int64, c db.Channel, s service, m *incoming, key string) (string, error) {
	who, account, err := a.whose(ctx, c, *m)
	if err != nil {
		return "", err
	}
	if strings.EqualFold(strings.Trim(m.Text, " ./"), "new chat") {
		return "Your next message starts a new chat.", a.q.EndChannelChat(ctx, db.EndChannelChatParams{ChannelID: c.ID, Conversation: m.Conversation})
	}
	bot, err := a.botOf(ctx, c, account)
	if err != nil {
		return "", err
	}
	chat, err := a.q.ChannelChat(ctx, db.ChannelChatParams{ChannelID: c.ID, Conversation: m.Conversation})
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	first := err != nil || chat.AccountID != account.ID
	known := time.Now() // what others write while it answers is for the next time
	around, err := s.around(ctx, m, chat.At)
	if err != nil {
		return "", err
	}
	text, files := m.Text, ""
	if !m.Private {
		text = cmp.Or(who.Name, who.Email) + ": " + text
	}
	how := "in " + services[c.Kind] + ". Your answer is sent there as one short message."
	if mail, ok := s.(*mailbox); ok {
		how = "by email. Your answer is sent back as one email."
		if m.Files > 0 {
			names, err := a.keepFiles(ctx, account, mail, *m, key)
			if err != nil {
				return "", err
			}
			files = "\n\nAttached files: " + strings.Join(names, ", ")
		}
	} else {
		// If it takes a while, people should know that they were heard. Nobody waits in front of an email.
		to := *m // it can still change below
		defer time.AfterFunc(20*time.Second, func() {
			if err := s.say(ctx, to, numbered(a.Secret, "slow", row), "Working on it…"); err != nil {
				log.Printf("channel %d: %v", c.ID, err)
			}
		}).Stop()
	}

	thread, reply := chat.ThreadID, ""
	if !first {
		reply, err = a.asks(ctx, account, false, t3.Question{Thread: thread, Message: key, Text: text + around + files})
		if errors.Is(err, t3.ErrChatGone) {
			// What the old chat knew of the place is gone with it.
			first, known = true, time.Now()
			if around, err = s.around(ctx, m, time.Time{}); err != nil {
				return "", err
			}
		}
	}
	if first {
		thread = numbered(a.Secret, "chat", row)
		ending := files + "\n\n(Written " + how + " If you need to ask something, ask it in your answer.)"
		reply, err = a.asks(ctx, account, true, t3.Question{Thread: thread, Message: key, Title: title(cmp.Or(m.Subject, m.Text)), Text: bot + text + around + ending})
	}
	switch {
	case errors.Is(err, t3.ErrAsked):
		err = refusal{err.Error(), "I could not finish. " + strings.TrimPrefix(err.Error(), t3.ErrAsked.Error()+": ")}
	case errors.Is(err, context.DeadlineExceeded):
		place := a.AppURL
		if !m.Private {
			place += "/?space=" + itoa(account.ID)
		}
		err = refusal{err.Error(), "This is taking long. You will find the answer at " + place}
	case err != nil:
		return "", err
	}
	if err := a.q.SetChannelChat(ctx, db.SetChannelChatParams{ChannelID: c.ID, Conversation: m.Conversation, AccountID: account.ID, ThreadID: thread, At: known}); err != nil {
		return "", err
	}
	return reply, err
}

// whose says who wrote a message, and whose assistant answers it.
func (a *App) whose(ctx context.Context, c db.Channel, m incoming) (who, account db.User, err error) {
	who, err = a.q.PersonByEmail(ctx, strings.ToLower(m.Email))
	if errors.Is(err, pgx.ErrNoRows) {
		if _, domain, _ := strings.Cut(strings.ToLower(m.Email), "@"); !slices.Contains(a.Domains, domain) {
			return who, who, refusal{why: "someone from outside the company"}
		}
		return who, who, refusal{"someone who has not signed in yet", "Sign in once at " + a.AppURL + " and then write to me again."}
	}
	if err != nil {
		return who, who, err
	}
	if m.Private {
		if m.Place != "" { // an email says by itself where its answer goes
			err = a.q.SetChannelPerson(ctx, db.SetChannelPersonParams{ChannelID: c.ID, UserID: who.ID, Place: m.Place})
		}
		return who, who, err
	}
	if account, err = a.q.User(ctx, *c.SpaceID); err != nil || !c.MembersOnly {
		return who, account, err
	}
	if _, _, err := a.space(ctx, itoa(account.ID), who, "editor"); err != nil {
		return who, account, refusal{"not a member of " + account.Name, "Only members of " + account.Name + " can ask me here."}
	}
	return who, account, nil
}

// botOf is how a chat begins that is with the channel's bot, if it has one.
func (a *App) botOf(ctx context.Context, c db.Channel, account db.User) (string, error) {
	if c.ItemID == nil {
		return "", nil
	}
	item, err := a.q.Item(ctx, *c.ItemID)
	if err != nil {
		return "", err
	}
	// What its assistant gets, which is less than what an administrator may open.
	seen, err := a.q.CatalogFor(ctx, db.CatalogForParams{UserID: account.ID, Brief: true})
	if err != nil {
		return "", err
	}
	if !slices.ContainsFunc(seen, func(i db.CatalogForRow) bool { return i.ID == item.ID }) || item.CurrentRevision == nil {
		return "", refusal{"no access to the bot", "You do not have access to this bot."}
	}
	if err := a.q.Install(ctx, db.InstallParams{UserID: account.ID, ItemID: item.ID}); err != nil {
		return "", err
	}
	return "$" + botPrefix + item.Slug + " ", a.envs.WriteCatalog(ctx, account.ID)
}

var services = map[string]string{"google": "Google Chat", "clickup": "ClickUp", "email": "email"}

// ask puts a question to an account's assistant, with the models the account may use.
func (a *App) ask(ctx context.Context, account db.User, first bool, q t3.Question) (string, error) {
	models, err := a.envs.modelsFor(ctx, account.ID)
	if err != nil {
		return "", err
	}
	if len(models) == 0 {
		return "", fmt.Errorf("%w: there is no model it may use", t3.ErrAsked)
	}
	q.Models = models
	defer a.envs.Use(account.ID)()
	address, token, err := a.envs.Start(ctx, account.ID, false)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	return t3.Ask(ctx, address, token, first, q)
}

func title(text string) string {
	short := []rune(strings.Join(strings.Fields(text), " "))
	return string(short[:min(len(short), 60)])
}

// numbered gives a row an identifier that is always the same, and that nobody can guess.
func numbered(secret, what string, id int64) string {
	h := sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%d", secret, what, id)))
	return dashed(h[:16])
}

func dashed(b []byte) string {
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// ---- What the web asks for ----

func (a *App) channels(w http.ResponseWriter, r *http.Request, _ db.User) error {
	list, err := a.q.Channels(r.Context())
	if err != nil {
		return err
	}
	type view struct {
		db.ChannelsRow
		Address string `json:"address"`
	}
	out := []view{}
	for _, c := range list {
		if trouble, ok := mailTrouble.Load(c.ID); ok {
			c.Note = trouble.(string)
		}
		out = append(out, view{c, a.AppURL + "/channels/" + c.Address})
	}
	return reply(w, out)
}

var addingMailbox sync.Mutex // one mailbox at a time, so that none is connected twice

func (a *App) addChannel(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	var in struct {
		Kind, Title, Key, Workspace string
		SpaceID                     int64
		ItemID                      *int64
		MembersOnly                 bool
		Mail                        mailboxKey
	}
	if err := read(r, &in); err != nil {
		return err
	}
	in.Title, in.Key = strings.TrimSpace(in.Title), strings.TrimSpace(in.Key)
	if in.Title == "" || utf8.RuneCountInString(in.Title) > 80 || in.Key == "" && in.Kind != "email" {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	// Whoever connects a space to a room shows it to others, so it takes one of its owners.
	space, of, place := user, (*int64)(nil), "everyone" // in a mailbox of no space, everyone writes to their own assistant
	if in.Kind != "email" || in.SpaceID != 0 {
		var err error
		if space, _, err = a.space(ctx, itoa(in.SpaceID), user, "owner"); err != nil {
			return err
		}
		of, place = &space.ID, space.Name
	}
	if in.ItemID != nil {
		item, err := a.q.Item(ctx, *in.ItemID)
		if err != nil {
			return err
		}
		if role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: item.ID, Person: space.ID}); err != nil {
			return err
		} else if role == "" || item.Kind != "bot" || item.CurrentRevision == nil {
			return problem{http.StatusBadRequest, "That team space does not have this bot."}
		}
	}
	if in.Kind == "email" {
		addingMailbox.Lock()
		defer addingMailbox.Unlock()
		// Two that read the same inbox would each take some of its messages, and a team space shows its own to others.
		all, err := a.q.ChannelsOf(ctx, new(int64))
		if err != nil {
			return err
		}
		for _, c := range all {
			if c.Kind != "email" {
				continue
			}
			if b, err := a.mailbox(c); err != nil {
				return err
			} else if strings.EqualFold(b.key.Address, strings.TrimSpace(in.Mail.Address)) {
				return problem{http.StatusConflict, "This mailbox is already connected."}
			}
		}
	}
	address := strings.ToLower(rand.Text())
	var secret any
	var s service
	var err error
	switch in.Kind {
	case "google":
		g := &googleChat{app: a}
		err, s = g.open(ctx, in.Key), g
		secret = g.key
	case "clickup":
		u := &clickUp{app: a, address: a.AppURL + "/channels/" + address}
		err, s = u.open(ctx, in.Key, strings.TrimSpace(in.Workspace)), u
		secret = u.key
	case "email":
		b := &mailbox{app: a, key: in.Mail}
		err, s = b.open(ctx), b
		secret = b.key
	default:
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if err != nil {
		return err
	}
	err = inTx(ctx, a.pool, func(q *db.Queries) error {
		id, err := q.AddChannel(ctx, db.AddChannelParams{Kind: in.Kind, Title: in.Title, SpaceID: of, ItemID: in.ItemID, MembersOnly: in.MembersOnly, Address: address, Secret: []byte{}})
		if err != nil {
			return err
		}
		return q.SetChannelSecret(ctx, db.SetChannelSecretParams{ID: id, Secret: a.seal(secret, ofChannel(id))})
	})
	if err != nil {
		s.close(ctx)
		return err
	}
	return a.noted(w, r, user, "connect "+services[in.Kind], in.Title+": "+place)
}

func (a *App) removeChannel(w http.ResponseWriter, r *http.Request, user db.User) error {
	c, err := a.q.Channel(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	if err := a.closeChannel(r.Context(), c); err != nil {
		return err
	}
	return a.noted(w, r, user, "disconnect "+services[c.Kind], c.Title)
}

func (a *App) closeChannel(ctx context.Context, c db.Channel) error {
	// Even if the service does not answer: from here on its calls find nobody.
	if s, err := a.service(c); err != nil {
		log.Printf("channel %d: %v", c.ID, err)
	} else if err := s.close(ctx); err != nil {
		log.Printf("channel %d: %v", c.ID, err)
	}
	return a.q.RemoveChannel(ctx, c.ID)
}

// ---- Asking the services ----

type httpStatus struct {
	code int
	body string
}

func (s httpStatus) Error() string { return fmt.Sprintf("status %d: %s", s.code, s.body) }

// fetch makes a JSON request to a service.
func fetch(ctx context.Context, method, address, authorization string, body, into any) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = strings.NewReader(string(raw))
	}
	req, err := http.NewRequestWithContext(ctx, method, address, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", authorization)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		if where, ok := errors.AsType[*url.Error](err); ok {
			err = where.Err // the address may hold more than a log should
		}
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 300 {
		return httpStatus{res.StatusCode, string(raw[:min(len(raw), 200)])}
	}
	if into == nil {
		return nil
	}
	return json.Unmarshal(raw, into)
}

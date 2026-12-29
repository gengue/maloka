package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptrace"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// ModelProxy swaps a person's pass for the real key, checks their limits and writes down the cost.
type ModelProxy struct {
	*App
	// holder says whose pass it is. Without it, the pass has to be an environment's.
	holder func(ctx context.Context, pass string) (db.User, bool)
	// alone is for programs that call a model themselves, without an assistant.
	alone bool
}

// modelCalls are the provider's addresses that say what a call cost in the answer itself.
var modelCalls = map[string]string{
	"/api/v1/chat/completions":   "chat/completions",
	"/api/v1/embeddings":         "embeddings",
	"/api/v1/rerank":             "rerank",
	"/api/v1/images":             "images",
	"/api/v1/images/generations": "images", // what OpenAI's libraries call it
}

// model is what we read of the provider's description. The rest passes through untouched.
type model struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Parameters []string `json:"supported_parameters"`
	Pricing    struct{ Prompt, Completion, Request string }
	About      struct {
		Outputs []string `json:"output_modalities"`
	} `json:"architecture"`
	raw json.RawMessage
}

// gives says whether any of these is among what the model answers with.
func (m model) gives(kinds ...string) bool {
	return slices.ContainsFunc(kinds, func(kind string) bool { return slices.Contains(m.About.Outputs, kind) })
}

// prices are in dollars for one token.
func (m model) prices() (input, output float64) {
	input, _ = strconv.ParseFloat(m.Pricing.Prompt, 64)
	output, _ = strconv.ParseFloat(m.Pricing.Completion, 64)
	return input, output
}

// catalogue keeps the provider's list of models for a while.
type catalogue struct {
	mu     sync.Mutex
	models []model
	at     time.Time
	asking bool // for a new list, while the old one is in use
}

func (p *ModelProxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	pass := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	var user db.User
	var ok bool
	var app *db.ProgramRow
	if p.holder != nil { // from outside, where the pass of an app is worth nothing
		user, ok = p.holder(r.Context(), pass)
	} else if user, ok = p.envs.Holder(r.Context(), pass); !ok {
		if found, is := p.programBy(r.Context(), pass); is {
			// An app has its owner's place, but only for the integrations and models it was allowed.
			var err error
			user, err = p.q.User(r.Context(), found.AccountID)
			app, ok = &found, err == nil
		}
	}
	if !ok {
		refuse(w, http.StatusUnauthorized, "This pass is not valid")
		return
	}
	if slug, ok := strings.CutPrefix(r.URL.Path, "/connectors/"); ok {
		p.connector(w, r, user, app, "mcp", slug, "")
		return
	}
	if app != nil && !strings.HasPrefix(r.URL.Path, "/api/v1/") && !strings.HasPrefix(r.URL.Path, "/apis/") {
		refuse(w, http.StatusNotFound, "Not available")
		return
	}
	if r.URL.Path == "/"+botsServer {
		answering(w, r, func() error { return p.botsTool(w, r, user) })
		return
	}
	if r.URL.Path == "/"+memoryServer {
		answering(w, r, func() error { return p.memoryTool(w, r, user) })
		return
	}
	if name, ok := strings.CutPrefix(r.URL.Path, "/pages/"); ok && r.Method == "PUT" {
		answering(w, r, func() error { return p.publish(w, r, user, name) })
		return
	}
	if name, ok := strings.CutPrefix(r.URL.Path, "/pages/"); ok && r.Method == "GET" {
		answering(w, r, func() error { return p.aboutProgram(w, r, user, name) })
		return
	}
	if path, ok := strings.CutPrefix(r.URL.EscapedPath(), "/apis/"); ok {
		slug, rest, _ := strings.Cut(path, "/")
		p.connector(w, r, user, app, "api", slug, rest)
		return
	}
	if app != nil && !mayHave(app.Program).AI {
		refuse(w, http.StatusForbidden, "This app is not allowed to use AI")
		return
	}
	models, err := p.modelsFor(r.Context(), user.ID)
	if err != nil {
		log.Println("models:", err)
		refuse(w, http.StatusInternalServerError, "Try again")
		return
	}
	more, err := p.moreModelsFor(r.Context(), user.ID)
	if err != nil {
		log.Println("models:", err)
		refuse(w, http.StatusInternalServerError, "Try again")
		return
	}
	call, isCall := modelCalls[r.URL.Path]
	switch {
	case r.Method == "GET" && (r.URL.Path == "/api/v1/models" || r.URL.Path == "/api/v1/models/user"):
		if p.alone { // an assistant would offer them for its chats
			models = slices.Concat(models, more)
		}
		p.models(w, r, models)
	case r.Method == "POST" && isCall:
		p.call(w, r, user, app, slices.Concat(models, more), call)
	default:
		refuse(w, http.StatusNotFound, "Not available")
	}
}

func refuse(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{"code": status, "message": message}})
}

// modelsFor joins the lists of the person's groups. Without any, the company's list applies.
func (a *App) modelsFor(ctx context.Context, id int64) ([]string, error) {
	groups, err := a.q.UserGroups(ctx, id)
	if err != nil {
		return nil, err
	}
	models, err := a.envs.AllModels(ctx)
	return allowedTo(groups, models), err
}

// moreModelsFor are those that assistants do not offer: for images, embeddings and the like.
func (a *App) moreModelsFor(ctx context.Context, id int64) ([]string, error) {
	groups, err := a.q.UserGroups(ctx, id)
	if err != nil {
		return nil, err
	}
	models, err := a.envs.MoreModels(ctx)
	return allowedTo(groups, models), err
}

func allowedTo(groups []db.UserGroupsRow, models []string) []string {
	var allowed []string
	limited := false
	for _, g := range groups {
		limited = limited || len(g.Models) > 0
		allowed = append(allowed, g.Models...)
	}
	if !limited {
		return models
	}
	return slices.DeleteFunc(slices.Clone(models), func(m string) bool { return !slices.Contains(allowed, m) })
}

func (p *ModelProxy) models(w http.ResponseWriter, r *http.Request, allowed []string) {
	all, err := p.catalogue.list(r.Context(), p.OpenRouterURL)
	if err != nil {
		log.Println("models:", err)
		refuse(w, http.StatusBadGateway, "The model provider does not answer")
		return
	}
	out := []json.RawMessage{}
	for _, m := range all {
		if slices.Contains(allowed, m.ID) {
			out = append(out, m.raw)
		}
	}
	reply(w, map[string]any{"data": out})
}

// list only makes people wait the first time. Later, the old list is in use until there is a new one, for what calls cost too.
func (c *catalogue) list(ctx context.Context, provider string) ([]model, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.models) == 0 {
		list, err := readModels(ctx, provider)
		if err == nil {
			c.models, c.at = list, time.Now()
		}
		return list, err
	}
	c.refresh(ctx, provider)
	return c.models, nil
}

// known is the list as it is now, maybe empty, for who cannot wait for the provider.
func (c *catalogue) known(ctx context.Context, provider string) []model {
	if !c.mu.TryLock() {
		return nil
	}
	defer c.mu.Unlock()
	c.refresh(ctx, provider)
	return c.models
}

// refresh asks for a new list in the background if this one is old. Whoever calls it has the lock.
func (c *catalogue) refresh(ctx context.Context, provider string) {
	if time.Since(c.at) >= 10*time.Minute && !c.asking {
		c.asking = true
		go c.renew(context.WithoutCancel(ctx), provider)
	}
}

func (c *catalogue) renew(ctx context.Context, provider string) {
	list, err := readModels(ctx, provider)
	c.mu.Lock()
	defer c.mu.Unlock()
	c.asking = false
	if err != nil {
		log.Println("models:", err)
		c.at = time.Now().Add(-9 * time.Minute) // it asks again in a minute
		return
	}
	c.models, c.at = list, time.Now()
}

func readModels(ctx context.Context, provider string) ([]model, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", provider+"/api/v1/models?output_modalities=all", nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var body struct{ Data []json.RawMessage }
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return nil, err
	}
	list := make([]model, 0, len(body.Data))
	for _, raw := range body.Data {
		m := model{raw: raw}
		if json.Unmarshal(raw, &m) == nil {
			list = append(list, m)
		}
	}
	if len(list) == 0 {
		return nil, errors.New("the provider lists no models")
	}
	return list, nil
}

func (p *ModelProxy) call(w http.ResponseWriter, r *http.Request, user db.User, app *db.ProgramRow, allowed []string, path string) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32<<20))
	if err != nil {
		refuse(w, http.StatusRequestEntityTooLarge, "The request is too large")
		return
	}
	var body map[string]json.RawMessage
	var model string
	if json.Unmarshal(raw, &body) != nil || json.Unmarshal(body["model"], &model) != nil {
		refuse(w, http.StatusBadRequest, "The request is not valid")
		return
	}
	// Both name further models, which would go around the list.
	delete(body, "models")
	delete(body, "preset")
	if !slices.Contains(allowed, model) {
		refuse(w, http.StatusForbidden, "This model is not allowed")
		return
	}
	var program *int64
	if app != nil {
		// Whoever opens it spends from its owner's limits, so it has one of its own too.
		program = &app.Program.ID
		calls := &p.programs.of(app.Program.ID).calls
		defer calls.Add(-1)
		if calls.Add(1) > 3 {
			refuse(w, http.StatusTooManyRequests, "This app is using AI too much at once")
			return
		}
	} else if !p.alone {
		defer p.envs.Use(user.ID)()
		if why := p.envs.full(r.Context(), user.ID); why != "" {
			refuse(w, http.StatusForbidden, why)
			return
		}
	}

	raw, _ = json.Marshal(body)
	held, err := p.hold(r.Context(), user.ID, model, raw, program)
	if errors.Is(err, errLimit) || errors.Is(err, errAppLimit) {
		refuse(w, http.StatusPaymentRequired, err.Error())
		return
	} else if err != nil {
		log.Println("limits:", err)
		refuse(w, http.StatusInternalServerError, "Try again")
		return
	}

	// The call goes on if the person closes the page, because it is paid for and its cost comes at the end.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 15*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", p.OpenRouterURL+"/api/v1/"+path, bytes.NewReader(raw))
	if err != nil {
		p.release(ctx, held)
		refuse(w, http.StatusInternalServerError, "Try again")
		return
	}
	req.Header.Set("Authorization", "Bearer "+p.OpenRouterKey)
	req.Header.Set("Content-Type", "application/json")
	res, err := p.askHeld(req, held)
	if err != nil {
		log.Println("model call:", err)
		refuse(w, http.StatusBadGateway, "The model provider does not answer")
		return
	}
	defer res.Body.Close()
	w.Header().Set("Content-Type", res.Header.Get("Content-Type"))
	w.WriteHeader(res.StatusCode)
	flush := http.NewResponseController(w)
	var head, tail []byte // the cost comes after a picture or before it
	chunk := make([]byte, 32<<10)
	for {
		n, err := res.Body.Read(chunk)
		if n > 0 {
			w.Write(chunk[:n])
			flush.Flush()
			head = append(head, chunk[:min(n, 64<<10-len(head))]...)
			if tail = append(tail, chunk[:n]...); len(tail) > 128<<10 {
				tail = slices.Clone(tail[len(tail)-64<<10:])
			}
		}
		if err != nil {
			break
		}
	}
	if res.StatusCode != http.StatusOK {
		log.Printf("model call of user %d: %d", user.ID, res.StatusCode)
		return
	}
	u, ok := lastUsage(tail)
	if !ok {
		u, ok = lastUsage(head)
	}
	if !ok { // it was cut short, and is paid for all the same
		log.Println("model call: no usage reported by", model)
		return
	}
	if usd, known := p.costOf(ctx, model, u); known {
		p.settle(ctx, held, u, usd)
	}
}

var (
	errLimit    = errors.New("Spending limit reached")
	errAppLimit = errors.New("This app has used its AI for today")
)

// outsideFiles is the length of a request without the files inside of it (data:[a-z]+/[^"]*), which cost far less than text of their size.
// It searches for bytes because a regular expression takes a quarter of a second for 11 MB.
func outsideFiles(request []byte) int {
	n := len(request)
	for {
		_, rest, found := bytes.Cut(request, []byte("data:"))
		if !found {
			return n
		}
		request = rest // also after what is no file: the next one can start right here
		kind := 0
		for kind < len(rest) && 'a' <= rest[kind] && rest[kind] <= 'z' {
			kind++
		}
		if kind == 0 || kind == len(rest) || rest[kind] != '/' {
			continue
		}
		end := bytes.IndexByte(rest, '"')
		if end < 0 {
			end = len(rest)
		}
		n -= len("data:") + end
		request = rest[end:]
	}
}

// hold writes a call down before it is made, with what it may cost, so that many at once cannot go over a limit.
// It stays that way if the real cost never comes or cannot be saved.
// ponytail: the last call can go over, and so can those that cost more than the latest ones, by the difference.
func (a *App) hold(ctx context.Context, user int64, name string, request []byte, program *int64) (id int64, err error) {
	least := 0.0
	known := a.catalogue.known(ctx, a.OpenRouterURL)
	if at := slices.IndexFunc(known, func(m model) bool { return m.ID == name }); at >= 0 {
		input, _ := known[at].prices()
		least = max(0, input*float64(outsideFiles(request)/4)) // about four letters a token
	}
	err = pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockSpending(ctx); err != nil {
			return err
		}
		limits, err := q.LimitsFor(ctx, user)
		if err != nil {
			return err
		}
		if slices.ContainsFunc(limits, func(l db.LimitsForRow) bool { return l.Spent >= l.Usd }) {
			return errLimit
		}
		if program != nil {
			if spent, err := q.ProgramSpent(ctx, program); err != nil {
				return err
			} else if spent >= a.AppsUSD {
				return errAppLimit
			}
		}
		id, err = q.HoldUsage(ctx, db.HoldUsageParams{UserID: user, Model: name, LeastUsd: least, ProgramID: program})
		return err
	})
	return id, err
}

func (a *App) settle(ctx context.Context, id int64, u usage, usd float64) {
	a.saveUsage(ctx, func(ctx context.Context) error {
		return a.q.SettleUsage(ctx, db.SettleUsageParams{ID: id, InputTokens: u.Input, OutputTokens: u.Output, Usd: usd})
	})
}

// askHeld makes the call that was held. If it never reached the provider it costs nothing, but without an answer it may have been paid for.
func (a *App) askHeld(req *http.Request, held int64) (*http.Response, error) {
	var sent atomic.Bool
	req = req.WithContext(httptrace.WithClientTrace(req.Context(), &httptrace.ClientTrace{
		WroteRequest: func(wrote httptrace.WroteRequestInfo) { sent.Store(wrote.Err == nil) },
	}))
	res, err := http.DefaultClient.Do(req)
	unsent := err != nil && !sent.Load() && req.Context().Err() == nil // when it ran out of time, nobody knows
	if unsent || (err == nil && res.StatusCode != http.StatusOK) {
		a.release(req.Context(), held)
	}
	return res, err
}

// release is for a call that was not made, or that the provider refused.
func (a *App) release(ctx context.Context, id int64) {
	a.saveUsage(ctx, func(ctx context.Context) error { return a.q.DropUsage(ctx, id) })
}

// saveUsage tries again for a moment, even when whoever asked has gone.
func (a *App) saveUsage(ctx context.Context, save func(context.Context) error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	err := save(ctx)
	for try := 0; err != nil && try < 2; try++ {
		time.Sleep(time.Second)
		err = save(ctx)
	}
	if err != nil {
		log.Println("usage: what was held stays:", err)
	}
}

type usage struct {
	Input  int64    `json:"prompt_tokens"`
	Output int64    `json:"completion_tokens"`
	Total  int64    `json:"total_tokens"`
	Units  int64    `json:"search_units"` // what some models that put results in order are paid by
	Cost   *float64 `json:"cost"`
}

// costOf is what the provider says a call cost. Some answers, such as embeddings, may only say how many tokens it took,
// and then it is what they cost on the provider's list.
func (a *App) costOf(ctx context.Context, id string, u usage) (usd float64, ok bool) {
	if u.Cost != nil {
		return *u.Cost, true
	}
	log.Println("model call: no cost reported by", id)
	known, err := a.catalogue.list(ctx, a.OpenRouterURL)
	if err != nil {
		log.Println("models:", err)
		return 0, false
	}
	at := slices.IndexFunc(known, func(m model) bool { return m.ID == id })
	if at < 0 {
		return 0, false
	}
	input, output := known[at].prices()
	unit, _ := strconv.ParseFloat(known[at].Pricing.Request, 64)
	tokens := cmp.Or(u.Input, u.Total-u.Output)
	return float64(tokens)*input + float64(u.Output)*output + float64(u.Units)*unit, true
}

// lastUsage finds the last usage block, which the provider puts at the end of streams and of most plain answers.
func lastUsage(tail []byte) (u usage, ok bool) {
	key := []byte(`"usage":`)
	for end := len(tail); ; {
		at := bytes.LastIndex(tail[:end], key)
		if at < 0 {
			return usage{}, false
		}
		var found *usage
		if json.NewDecoder(bytes.NewReader(tail[at+len(key):])).Decode(&found) == nil && found != nil {
			return *found, true
		}
		end = at
	}
}

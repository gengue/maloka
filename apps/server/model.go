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
)

// ModelProxy swaps a person's pass for the real key, checks their limits and writes down the cost.
type ModelProxy struct {
	*App
	// who says whose pass it is, and what calls with it. Without it, the pass has to be an environment's or an app's.
	who func(ctx context.Context, pass string) (db.User, caller, bool)
}

// caller is what calls in someone's name.
//
//sumtype:decl
type caller interface{ calls() }

type (
	assistant struct{}                // in an environment or on a computer of theirs
	keyUser   struct{}                // a program with a key, which calls a model without an assistant
	hosted    struct{ db.ProgramRow } // an app of theirs
)

func (assistant) calls() {}
func (keyUser) calls()   {}
func (hosted) calls()    {}

// inside knows the passes of environments and apps, which are worth nothing from outside.
func (a *App) inside(ctx context.Context, pass string) (db.User, caller, bool) {
	if user, ok := a.envs.Holder(ctx, pass); ok {
		return user, assistant{}, true
	}
	app, ok := a.programBy(ctx, pass)
	if !ok {
		return db.User{}, nil, false
	}
	// An app has its owner's place, but only for the integrations and models it was allowed.
	user, err := a.q.User(ctx, app.AccountID)
	return user, hosted{app}, err == nil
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
	Rates   []rates `json:"rates,omitempty"`   // of direct providers, which do not say what a call cost
	Context int     `json:"context,omitempty"` // tokens, if an address of the company's own says it
	raw     json.RawMessage
}

// gives says whether any of these is among what the model answers with.
func (m model) gives(kinds ...string) bool {
	return slices.ContainsFunc(kinds, func(kind string) bool { return slices.Contains(m.About.Outputs, kind) })
}

// prices are in dollars for one token.
func (m model) prices() (input, output float64) {
	if len(m.Rates) > 0 {
		return m.Rates[0].Input, m.Rates[0].Output
	}
	input, _ = strconv.ParseFloat(m.Pricing.Prompt, 64)
	output, _ = strconv.ParseFloat(m.Pricing.Completion, 64)
	return input, output
}

// described is what programs that ask for the list get.
func (m model) described() json.RawMessage {
	if m.raw != nil {
		return m.raw
	}
	return encode(map[string]string{"id": m.ID, "object": "model", "name": m.Name})
}

// catalogue keeps the provider's list of models for a while.
type catalogue struct {
	mu     sync.Mutex
	of     Provider
	models []model
	next   time.Time // when it is old
	asking bool      // for a new list, while the old one is in use
}

func (p *ModelProxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	who := p.who
	if who == nil {
		who = p.inside
	}
	user, by, ok := who(r.Context(), passIn(r))
	if !ok {
		refuse(w, http.StatusUnauthorized, "This pass is not valid")
		return
	}
	if slug, ok := strings.CutPrefix(r.URL.Path, "/connectors/"); ok {
		p.connector(w, r, user, by, "mcp", slug, "")
		return
	}
	if _, isApp := by.(hosted); isApp && !strings.HasPrefix(r.URL.Path, "/api/v1/") && !strings.HasPrefix(r.URL.Path, "/apis/") {
		refuse(w, http.StatusNotFound, "Not available")
		return
	}
	page, isPage := strings.CutPrefix(r.URL.Path, "/pages/")
	file, isFile := strings.CutPrefix(r.URL.Path, "/team-files/")
	var tool func() error
	switch {
	case r.URL.Path == "/"+botsServer:
		tool = func() error { return p.botsTool(w, r, user) }
	case r.URL.Path == "/"+memoryServer:
		tool = func() error { return p.memoryTool(w, r, user) }
	case isPage && r.Method == "PUT":
		tool = func() error { return p.publish(w, r, user, page) }
	case isPage && r.Method == "GET":
		tool = func() error { return p.aboutProgram(w, r, user, page) }
	case isFile && (r.Method == "GET" || r.Method == "PUT"):
		tool = func() error { return p.teamFileTool(w, r, user, file) }
	}
	if tool != nil {
		answering(w, r, tool)
		return
	}
	if path, ok := strings.CutPrefix(r.URL.EscapedPath(), "/apis/"); ok {
		slug, rest, _ := strings.Cut(path, "/")
		p.connector(w, r, user, by, "api", slug, rest)
		return
	}
	if err := p.useModel(w, r, user, by); err != nil {
		no, known := errors.AsType[problem](err)
		if !known {
			log.Println("models:", err)
			no = problem{http.StatusInternalServerError, "Try again"}
		}
		refuse(w, no.status, no.message)
	}
}

// useModel gives the list of models, or passes a call on to one. It fails only before anything was answered.
func (p *ModelProxy) useModel(w http.ResponseWriter, r *http.Request, user db.User, by caller) error {
	if app, ok := by.(hosted); ok && !mayHave(app.Program).AI {
		return problem{http.StatusForbidden, "This app is not allowed to use AI"}
	}
	provider, err := p.modelProvider(r.Context(), p.q) // from here on this one, even if another one is chosen meanwhile
	if err != nil {
		return err
	}
	providers := []Provider{provider}
	_, isAssistant := by.(assistant)
	if isAssistant {
		providers = append(providers, p.earlier.still(provider)...)
	}
	ways := []way{}
	for i, one := range providers {
		models, more, err := p.allowedOf(r.Context(), one, user.ID)
		if err != nil {
			return err
		}
		if i == 0 && r.Method == "GET" && (r.URL.Path == "/api/v1/models" || r.URL.Path == "/api/v1/models/user") {
			if by == (keyUser{}) { // an assistant would offer them for its chats
				models = slices.Concat(models, more)
			}
			return p.models(w, r, one, models)
		}
		call, isCall := modelCalls[r.URL.Path]
		how := modelCall{path: call}
		if isCall {
			isCall = one.calls(call)
		} else if isAssistant {
			how, isCall = one.nativeCall(r.URL.Path)
		}
		if isCall {
			ways = append(ways, way{one, how, slices.Concat(models, more)})
		}
	}
	if r.Method != "POST" || len(ways) == 0 {
		return problem{http.StatusNotFound, "Not available"}
	}
	return p.call(w, r, user, by, ways)
}

// way is how a call can be made: whom to ask, in which language and for which models.
type way struct {
	provider Provider
	how      modelCall
	allowed  []string
}

func refuse(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{"code": status, "message": message}})
}

// allowedOf joins the lists of the person's groups. Without any, the company's applies. "More" are those that assistants do not
// offer: for images, embeddings and the like.
func (a *App) allowedOf(ctx context.Context, p Provider, id int64) (models, more []string, err error) {
	groups, err := a.q.UserGroups(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	if models, err = a.envs.modelsOf(ctx, p); err != nil {
		return nil, nil, err
	}
	more, err = a.envs.moreModelsOf(ctx, p.Kind)
	return allowedTo(groups, models), allowedTo(groups, more), err
}

// modelsFor are those that a person's chats can use, as T3 Code calls them.
func (e *Environments) modelsFor(ctx context.Context, id int64) ([]string, error) {
	p, err := e.modelProvider(ctx, e.q)
	if err != nil {
		return nil, err
	}
	groups, err := e.q.UserGroups(ctx, id)
	if err != nil {
		return nil, err
	}
	models, err := e.modelsOf(ctx, p)
	return p.named(allowedTo(groups, models)), err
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

func (p *ModelProxy) models(w http.ResponseWriter, r *http.Request, provider Provider, allowed []string) error {
	all, err := p.offeredBy(r.Context(), provider)
	if err != nil {
		log.Println("models:", err)
		return problem{http.StatusBadGateway, "The model provider does not answer"}
	}
	out := []json.RawMessage{}
	for _, m := range all {
		if slices.Contains(allowed, m.ID) {
			out = append(out, m.described())
		}
	}
	reply(w, map[string]any{"data": out})
	return nil
}

// offeredBy only makes people wait the first time. Later, the old list is in use until there is a new one, for what calls cost too.
func (a *App) offeredBy(ctx context.Context, p Provider) ([]model, error) {
	c := a.catalogueOf(p)
	c.mu.Lock()
	defer c.mu.Unlock()
	c.turnTo(p)
	if len(c.models) == 0 {
		c.models = a.lastOffers(ctx, p)
	}
	if len(c.models) == 0 {
		list, err := a.readOffers(ctx, p)
		if err == nil {
			c.keep(list)
			a.permit(ctx, p, list)
		}
		return list, err
	}
	a.refresh(ctx, c)
	return c.models, nil
}

// knownModels is the list as it is now, maybe empty, for who cannot wait for the provider.
func (a *App) knownModels(ctx context.Context, p Provider) []model {
	c := a.catalogueOf(p)
	if !c.mu.TryLock() {
		return nil
	}
	defer c.mu.Unlock()
	c.turnTo(p)
	a.refresh(ctx, c)
	return c.models
}

// catalogueOf keeps apart the list of the provider that was changed, or both would take each other's place while it is still in use.
func (a *App) catalogueOf(p Provider) *catalogue {
	if old := a.earlier.of(p); old != nil {
		return old
	}
	return &a.catalogue
}

// turnTo forgets the list of another provider. Whoever calls it has the lock.
func (c *catalogue) turnTo(p Provider) {
	if c.of != p {
		c.of, c.models, c.next, c.asking = p, nil, time.Time{}, false
	}
}

// refresh asks for a new list in the background if this one is old. Whoever calls it has the lock.
func (a *App) refresh(ctx context.Context, c *catalogue) {
	if time.Now().After(c.next) && !c.asking {
		c.asking = true
		go a.renew(context.WithoutCancel(ctx), c.of)
	}
}

func (a *App) renew(ctx context.Context, p Provider) {
	list, err := a.readOffers(ctx, p)
	c := a.catalogueOf(p)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.of != p { // it is another one's turn now
		return
	}
	c.asking = false
	if err != nil {
		log.Println("models:", err)
		c.next = time.Now().Add(time.Minute)
		return
	}
	c.keep(list)
	a.permit(ctx, p, list)
}

func (c *catalogue) keep(list []model) {
	c.models, c.next = list, time.Now().Add(10*time.Minute)
	if len(list) > 0 && len(list[0].Rates) > 0 { // models.dev is large, and changes little
		c.next = time.Now().Add(6 * time.Hour)
	}
}

// readModels only has what the key may use: OpenRouter's account can leave some out, with its guardrails for example.
func readModels(ctx context.Context, p Provider) ([]model, error) {
	req, err := p.request(ctx, "GET", "models/user?output_modalities=all", nil, false)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, refusedKey{res.StatusCode}
	}
	var body struct{ Data []json.RawMessage }
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return nil, err
	}
	list := make([]model, 0, len(body.Data))
	for _, raw := range body.Data {
		m := model{raw: raw}
		// A preset is the account's own name for other models, and would go around the list.
		if json.Unmarshal(raw, &m) == nil && !strings.HasPrefix(m.ID, "@preset/") {
			m.Rates, m.Context = nil, 0
			list = append(list, m)
		}
	}
	if len(list) == 0 {
		return nil, errNoModels
	}
	return list, nil
}

func (p *ModelProxy) call(w http.ResponseWriter, r *http.Request, user db.User, by caller, ways []way) error {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32<<20))
	if err != nil {
		return problem{http.StatusRequestEntityTooLarge, "The request is too large"}
	}
	var body map[string]json.RawMessage
	model := ways[0].how.model // Gemini's
	if json.Unmarshal(raw, &body) != nil || body == nil || model == "" && json.Unmarshal(body["model"], &model) != nil {
		return problem{http.StatusBadRequest, "The request is not valid"}
	}
	at := slices.IndexFunc(ways, func(one way) bool { return slices.Contains(one.allowed, model) })
	if at < 0 {
		return problem{http.StatusForbidden, "This model is not allowed"}
	}
	provider, how := ways[at].provider, ways[at].how
	if provider.Kind == openRouter {
		// Both name further models, which would go around the list.
		delete(body, "models")
		delete(body, "preset")
	} else if err := provider.clean(how.speaks, raw, body); err != nil {
		return problem{http.StatusBadRequest, err.Error()}
	}
	about, err := p.priced(r.Context(), provider, model)
	if err != nil {
		log.Println("models:", err)
		return problem{http.StatusBadGateway, "This model is not available now"}
	}
	var program *int64
	switch by := by.(type) {
	case keyUser:
	case hosted:
		// Whoever opens it spends from its owner's limits, so it has one of its own too.
		program = &by.Program.ID
		calls := &p.programs.of(by.Program.ID).calls
		defer calls.Add(-1)
		if calls.Add(1) > 3 {
			return problem{http.StatusTooManyRequests, "This app is using AI too much at once"}
		}
	case assistant:
		defer p.envs.Use(user.ID)()
		if why := p.envs.full(r.Context(), user.ID); why != "" {
			return problem{http.StatusForbidden, why}
		}
	}

	if provider.Kind != openRouter && how.path == "chat/completions" && string(body["stream"]) == "true" {
		body["stream_options"] = json.RawMessage(`{"include_usage":true}`) // or it would not say what it took
	}
	raw, _ = json.Marshal(body)
	held, err := p.hold(r.Context(), user.ID, about, raw, program)
	if errors.Is(err, errLimit) || errors.Is(err, errAppLimit) {
		return problem{http.StatusPaymentRequired, err.Error()}
	} else if err != nil {
		return err
	}

	// The call goes on if the person closes the page, because it is paid for and its cost comes at the end.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 15*time.Minute)
	defer cancel()
	req, err := provider.request(ctx, "POST", how.path, bytes.NewReader(raw), how.speaks != common)
	if err != nil {
		p.release(ctx, held)
		return err
	}
	if how.speaks == messages { // which of its newer abilities the assistant uses
		for _, name := range []string{"Anthropic-Version", "Anthropic-Beta"} {
			if v := r.Header.Values(name); len(v) > 0 {
				req.Header[name] = v
			}
		}
	}
	res, err := p.askHeld(provider.client(), req, held)
	if err != nil {
		log.Println("model call:", err)
		return problem{http.StatusBadGateway, "The model provider does not answer"}
	}
	defer res.Body.Close()
	w.Header().Set("Content-Type", res.Header.Get("Content-Type"))
	w.WriteHeader(res.StatusCode)
	flush := http.NewResponseController(w)
	var head, tail []byte // the cost comes after a picture or before it
	counts := &meter{off: provider.Kind == openRouter, speaks: how.speaks, stream: strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream")}
	chunk := make([]byte, 32<<10)
	for {
		n, err := res.Body.Read(chunk)
		if n > 0 {
			w.Write(chunk[:n])
			flush.Flush()
			counts.Write(chunk[:n])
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
		return nil
	}
	if provider.Kind != openRouter {
		if u, usd, ok := about.paid(counts); ok {
			p.settle(ctx, held, u, usd)
		} else {
			log.Println("model call: no usage reported by", model)
		}
		return nil
	}
	u, ok := lastUsage(tail)
	if !ok {
		u, ok = lastUsage(head)
	}
	if !ok { // it was cut short, and is paid for all the same
		log.Println("model call: no usage reported by", model)
		return nil
	}
	if usd, known := p.costOf(ctx, provider, model, u); known {
		p.settle(ctx, held, u, usd)
	}
	return nil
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
func (a *App) hold(ctx context.Context, user int64, m model, request []byte, program *int64) (id int64, err error) {
	input, _ := m.prices()
	least := max(0, input*float64(outsideFiles(request)/4)) // about four letters a token
	// Calls wait here and not each with a connection. The lock in the database is for other copies of the server.
	select {
	case a.spending <- struct{}{}:
		defer func() { <-a.spending }()
	case <-ctx.Done():
		return 0, ctx.Err()
	}
	err = inTx(ctx, a.pool, func(q *db.Queries) error {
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
		id, err = q.HoldUsage(ctx, db.HoldUsageParams{UserID: user, Model: m.ID, LeastUsd: least, ProgramID: program})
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
func (a *App) askHeld(client *http.Client, req *http.Request, held int64) (*http.Response, error) {
	var sent atomic.Bool
	req = req.WithContext(httptrace.WithClientTrace(req.Context(), &httptrace.ClientTrace{
		WroteRequest: func(wrote httptrace.WroteRequestInfo) { sent.Store(wrote.Err == nil) },
	}))
	res, err := client.Do(req)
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
func (a *App) costOf(ctx context.Context, p Provider, id string, u usage) (usd float64, ok bool) {
	if u.Cost != nil {
		return *u.Cost, true
	}
	log.Println("model call: no cost reported by", id)
	known, err := a.offeredBy(ctx, p)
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

// paid is what a call to a direct provider cost, by its prices, or as a gateway says itself.
func (m model) paid(counts *meter) (u usage, usd float64, ok bool) {
	took, said, ok := counts.took()
	if input, output := m.prices(); !ok && (input > 0 || output > 0) {
		return u, 0, false
	}
	u = usage{Input: took.input(), Output: took.output}
	if said != nil && *said > 0 {
		return u, *said, true
	}
	return u, took.cost(m.Rates), true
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

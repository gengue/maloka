package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"math"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"platform/db"
)

// Who answers the models that the company pays for: OpenRouter, a provider directly, any address that speaks as OpenAI does,
// or nobody. One at a time: who wants several has OpenRouter, or a gateway such as LiteLLM.

type providerKind string

const (
	openRouter providerKind = "openrouter"
	openAI     providerKind = "openai"
	anthropic  providerKind = "anthropic"
	gemini     providerKind = "google" // as models.dev and OpenCode call it
	custom     providerKind = "custom"
	nobody     providerKind = "none" // each person uses an account of their own
)

// Provider is the one in use. A request keeps the one it began with.
type Provider struct {
	Kind providerKind
	URL  string // up to what comes before "/chat/completions"
	key  string
}

// savedProvider is how the setting "provider" has it. Without one, the installation goes by OPENROUTER_API_KEY.
type savedProvider struct {
	Kind providerKind `json:"kind"`
	URL  string       `json:"url,omitempty"`
	Key  []byte       `json:"key,omitempty"` // sealed
}

const aboutProvider = "provider"

// earlier are the providers until a moment ago. An assistant that was working goes on with the one it knows until it starts again: it
// has no other models and speaks no other language. Their keys go when the hour does.
type earlier struct {
	mu   sync.Mutex
	list []*earlierOne
}

type earlierOne struct {
	Provider
	until  time.Time
	offers catalogue
}

// change keeps the one that was, and forgets those that have the kind of the new one: their key may be known to someone. With nobody,
// the company stops paying at once.
func (e *earlier) change(was, now Provider) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.list = slices.DeleteFunc(e.list, func(one *earlierOne) bool { return one.Kind == now.Kind || one.Kind == was.Kind || now.Kind == nobody })
	if was.Kind != now.Kind && now.Kind != nobody && was.Kind != nobody {
		e.list = append(e.list, &earlierOne{Provider: was, until: time.Now().Add(time.Hour)})
	}
}

func (e *earlier) still(now Provider) (out []Provider) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.list = slices.DeleteFunc(e.list, func(one *earlierOne) bool { return time.Now().After(one.until) })
	for _, one := range e.list {
		if one.Kind != now.Kind { // it may have changed since the call came
			out = append(out, one.Provider)
		}
	}
	return out
}

func (e *earlier) of(p Provider) *catalogue {
	e.mu.Lock()
	defer e.mu.Unlock()
	if at := slices.IndexFunc(e.list, func(one *earlierOne) bool { return one.Provider == p }); at >= 0 {
		return &e.list[at].offers
	}
	return nil
}

func (c Config) modelProvider(ctx context.Context, q *db.Queries) (Provider, error) {
	saved, err := setting[savedProvider](ctx, q, "provider")
	if err != nil {
		return Provider{}, err
	}
	if saved.Kind == "" {
		saved.Kind = nobody
		if c.OpenRouterKey != "" {
			saved.Kind = openRouter
		}
	}
	key := ""
	if len(saved.Key) > 0 {
		if err := c.unseal(saved.Key, aboutProvider, &key); err != nil { // APP_SECRET is another one now
			log.Println("provider: its key cannot be read:", err)
		}
	}
	return c.providerOf(saved.Kind, saved.URL, key), nil
}

func (c Config) providerOf(kind providerKind, address, key string) Provider {
	switch kind {
	case openRouter:
		return Provider{kind, c.OpenRouterURL + "/api/v1", cmp.Or(key, c.OpenRouterKey)}
	case openAI:
		return Provider{kind, c.OpenAIURL + "/v1", key}
	case anthropic:
		return Provider{kind, c.AnthropicURL + "/v1", key}
	case gemini:
		return Provider{kind, c.GeminiURL + "/v1beta", key}
	case custom:
		return Provider{kind, address, key}
	default:
		return Provider{Kind: nobody}
	}
}

// prefix is what T3 Code and OpenCode call the provider: its models are "openrouter/..." or "company/...".
func (p Provider) prefix() string {
	if p.Kind == openRouter {
		return "openrouter/"
	}
	return "company/"
}

// named puts the prefix before some models.
func (p Provider) named(models []string) []string {
	out := []string{}
	for _, m := range models {
		out = append(out, p.prefix()+m)
	}
	return out
}

// paidByCompany says whether T3 Code's name for a model is one of ours, of any provider, now or before.
func paidByCompany(model string) bool {
	return strings.HasPrefix(model, "openrouter/") || strings.HasPrefix(model, "company/")
}

// Changing any makes the numbers of the notes that have them useless: notes.meaning_by says whose they are.
var meaningModels = map[providerKind]string{openRouter: "qwen/qwen3-embedding-8b", openAI: "text-embedding-3-small", gemini: "gemini-embedding-001"}

// calls are the addresses of modelCalls that this provider has.
func (p Provider) calls(what string) bool {
	switch p.Kind {
	case openRouter:
		return true
	case openAI, gemini:
		return what == "chat/completions" || what == "embeddings"
	case anthropic, custom:
		return what == "chat/completions"
	default:
		return false
	}
}

// opencode is what OpenCode has to know of the provider: its own language, because in OpenAI's common form some lose the cache
// of what was said before, which costs several times more, or do not think while they use tools.
func (p Provider) opencode(models []string, names map[string]string, sizes map[string]customModel) map[string]any {
	list := map[string]any{} // OpenCode adds any model it finds here, so only those the person can use
	for _, id := range models {
		one := map[string]any{}
		if names[id] != "" {
			one["name"] = names[id]
		}
		if p.Kind == openRouter { // it has them all in its own list
			if len(one) > 0 {
				list[id] = one
			}
			continue
		}
		if size := sizes[id].Context; size > 0 {
			one["limit"] = map[string]int{"context": size}
		}
		if p.Kind == custom && strings.Contains(strings.ToLower(id), "claude") {
			one["compatibility"] = map[string]string{"cacheFormat": "anthropic"}
		}
		list[id] = one
	}
	at := ourAddress + "/api/v1"
	if p.Kind == openRouter {
		return map[string]any{"openrouter": map[string]any{"settings": map[string]string{"baseURL": at}, "models": list}}
	}
	settings := map[string]string{"baseURL": at, "apiKey": "{env:OPENROUTER_API_KEY}"}
	out := map[string]any{"name": "Company", "settings": settings, "models": list, "package": "@opencode/ai/providers/openai-compatible"}
	if p.Kind != custom {
		out["package"] = "@opencode/ai/providers/" + string(p.Kind)
		out["canonical"] = p.Kind // so it knows how long each one's chats can be, and how it thinks
	}
	if p.Kind == gemini {
		settings["baseURL"] = ourAddress + "/api/v1beta"
	}
	if p.Kind == openAI {
		settings["transport"] = "http"
	}
	return map[string]any{"company": out}
}

// ---- Asking it ----

// request makes a call to the provider with its key. "native" is for its own language instead of OpenAI's.
func (p Provider) request(ctx context.Context, method, path string, body io.Reader, native bool) (*http.Request, error) {
	at := p.URL + "/" + path
	if p.Kind == gemini && !native {
		at = p.URL + "/openai/" + path
	}
	req, err := http.NewRequestWithContext(ctx, method, at, body)
	if err != nil {
		return nil, err
	}
	if method == "POST" {
		req.Header.Set("Content-Type", "application/json")
	}
	switch {
	case p.key == "":
	case native && p.Kind == anthropic:
		req.Header.Set("X-Api-Key", p.key)
		req.Header.Set("Anthropic-Version", "2023-06-01")
	case native && p.Kind == gemini:
		req.Header.Set("X-Goog-Api-Key", p.key)
	default:
		req.Header.Set("Authorization", "Bearer "+p.key)
	}
	return req, nil
}

func dontFollow(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

// noDetours never follows to another address, which would get the key.
var noDetours = &http.Client{CheckRedirect: dontFollow}

// nearOnly is for addresses without encryption: only on this server or a private network. It is checked on the address dialled.
var nearOnly = &http.Client{CheckRedirect: dontFollow, Transport: &http.Transport{IdleConnTimeout: 30 * time.Second, DialContext: (&net.Dialer{Timeout: 10 * time.Second,
	Control: func(_, address string, _ syscall.RawConn) error {
		to, err := netip.ParseAddrPort(address)
		if err != nil {
			return err
		}
		if ip := to.Addr().Unmap(); public(ip) || ip.IsLinkLocalUnicast() {
			return errNotNear
		}
		return nil
	}}).DialContext}}

var errNotNear = errors.New("an address on the internet needs https")

func (p Provider) client() *http.Client {
	switch {
	case p.Kind == openRouter:
		return http.DefaultClient
	case p.Kind == custom && strings.HasPrefix(p.URL, "http://"):
		return nearOnly
	}
	return noDetours
}

// ---- What it offers ----

// rates are in dollars for one token. A model has more than one if long chats cost more.
type rates struct {
	From   int64   `json:"from,omitempty"` // tokens of input above which these count
	Input  float64 `json:"input"`
	Output float64 `json:"output"`
	Read   float64 `json:"read"`            // of the cache
	Write  float64 `json:"write"`           // to the cache
	Audio  float64 `json:"audio,omitempty"` // what sound costs more than text
}

// customModel is what administrators say of a model of an address of their own: USD for a million tokens.
type customModel struct {
	Input   float64 `json:"input"`
	Output  float64 `json:"output"`
	Context int     `json:"context,omitempty"` // tokens, if the address says it
}

// read asks the provider which models it has now, with what they cost.
func (c Config) read(ctx context.Context, p Provider) ([]model, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if p.Kind == openRouter {
		return readModels(ctx, p)
	}
	if p.Kind == nobody {
		return nil, nil
	}
	has, err := p.list(ctx)
	if err != nil {
		return nil, err
	}
	var known map[string]pricedModel
	if p.Kind != custom {
		if known, err = c.pricesOf(ctx, p.Kind); err != nil {
			return nil, fmt.Errorf("prices: %w", err)
		}
	}
	list := []model{}
	for _, one := range has {
		m := model{ID: one.ID, Name: one.ID, Context: one.size(), Parameters: []string{"tools"}}
		m.About.Outputs = []string{"text"}
		if p.Kind != custom {
			about, ok := known[one.ID]
			if !ok || about.Cost == nil {
				continue
			}
			if about.Type == "embedding" {
				m.Parameters, m.About.Outputs = nil, []string{"embeddings"}
			} else if !about.Tools || !slices.Contains(about.Modalities.Output, "text") {
				continue
			} else if about.Status == "deprecated" { // not offered, and who has it can go on
				m.Parameters = nil
			}
			m.Name, m.Rates = cmp.Or(about.Name, one.ID), about.Cost.rates()
		}
		list = append(list, m)
	}
	if len(list) == 0 {
		return nil, errNoModels
	}
	return list, nil
}

var errNoModels = errors.New("the provider lists no models")

type refusedKey struct{ status int }

func (r refusedKey) Error() string { return fmt.Sprintf("the provider answered %d", r.status) }

type listedModel struct {
	ID      string `json:"id"`
	Longest int    `json:"max_model_len"`  // as vLLM says it
	Context int    `json:"context_length"` // and others
}

func (m listedModel) size() int { return max(m.Longest, m.Context) }

func (p Provider) list(ctx context.Context) ([]listedModel, error) {
	path := "models"
	if p.Kind == anthropic {
		path = "models?limit=1000"
	}
	req, err := p.request(ctx, "GET", path, nil, p.Kind == anthropic)
	if err != nil {
		return nil, err
	}
	res, err := p.client().Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, refusedKey{res.StatusCode}
	}
	var body struct{ Data []listedModel }
	if err := json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(&body); err != nil {
		return nil, err
	}
	out := []listedModel{}
	for _, m := range body.Data {
		if m.ID = strings.TrimPrefix(m.ID, "models/"); m.ID != "" && len(m.ID) <= 200 { // Gemini's have it
			out = append(out, m)
		}
	}
	return out, nil
}

// pricedModel is what models.dev says of a model. No provider gives its prices in its own list.
type pricedModel struct {
	Name, Type, Status string
	Tools              bool `json:"tool_call"`
	Modalities         struct{ Output []string }
	Cost               *listCost
}

type listCost struct {
	Input, Output float64
	Read          *float64 `json:"cache_read"`
	Write         *float64 `json:"cache_write"`
	Audio         *float64 `json:"input_audio"`
	Tiers         []struct {
		listCost
		Tier struct {
			Type string
			Size int64
		}
	}
}

func (c listCost) rates() []rates {
	one := func(c listCost, from int64) rates {
		r := rates{from, c.Input / 1e6, c.Output / 1e6, c.Input / 1e6, c.Input / 1e6, 0}
		if c.Read != nil {
			r.Read = *c.Read / 1e6
		}
		if c.Write != nil {
			r.Write = *c.Write / 1e6
		}
		if c.Audio != nil {
			r.Audio = max(0, *c.Audio-c.Input) / 1e6
		}
		return r
	}
	out := []rates{one(c, 0)}
	for _, t := range c.Tiers {
		if t.Tier.Type == "context" {
			out = append(out, one(t.listCost, t.Tier.Size))
		}
	}
	slices.SortFunc(out, func(x, y rates) int { return cmp.Compare(x.From, y.From) })
	return out
}

func (c Config) pricesOf(ctx context.Context, kind providerKind) (map[string]pricedModel, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", c.ModelsDevURL+"/api.json", nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("models.dev answered %d", res.StatusCode)
	}
	var all map[providerKind]json.RawMessage
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(&all); err != nil {
		return nil, err
	}
	var one struct{ Models map[string]pricedModel }
	if err := json.Unmarshal(all[kind], &one); err != nil {
		return nil, err
	}
	return one.Models, nil
}

// readOffers is read for the provider in use. What it said last is kept, for when it or models.dev does not answer: without prices
// no limit would count.
func (a *App) readOffers(ctx context.Context, p Provider) ([]model, error) {
	list, err := a.read(ctx, p)
	if err != nil || p.Kind == openRouter || p.Kind == nobody {
		return list, err
	}
	if err := a.q.SetSetting(ctx, db.SetSettingParams{Key: "offers:" + string(p.Kind), Value: encode(offers{p.URL, list})}); err != nil {
		log.Println("models:", err)
	}
	return list, nil
}

type offers struct {
	URL  string  `json:"url"`
	List []model `json:"list"`
}

// lastOffers are those of an earlier time, if they are still of the same provider.
func (a *App) lastOffers(ctx context.Context, p Provider) []model {
	if p.Kind == openRouter || p.Kind == nobody {
		return nil
	}
	saved, err := setting[offers](ctx, a.q, "offers:"+string(p.Kind))
	if err != nil {
		log.Println("models:", err)
	}
	if saved.URL != p.URL {
		return nil
	}
	return saved.List
}

// priced finds a model with what it costs. OpenRouter says the cost of each call itself, so there nobody waits for the list.
func (a *App) priced(ctx context.Context, p Provider, id string) (model, error) {
	if p.Kind == custom {
		prices, err := setting[map[string]customModel](ctx, a.q, "prices")
		if err != nil {
			return model{}, err
		}
		price, ok := prices[id]
		if !ok {
			return model{}, fmt.Errorf("the price of %s is not known", id)
		}
		input := price.Input / 1e6
		return model{ID: id, Rates: []rates{{Input: input, Output: price.Output / 1e6, Read: input, Write: input}}}, nil
	}
	var known []model
	if p.Kind == openRouter {
		known = a.knownModels(ctx, p)
	} else {
		var err error
		if known, err = a.offeredBy(ctx, p); err != nil {
			return model{}, err
		}
	}
	if at := slices.IndexFunc(known, func(m model) bool { return m.ID == id }); at >= 0 {
		return known[at], nil
	}
	if p.Kind == openRouter {
		return model{ID: id}, nil
	}
	// It was taken off the list after it was chosen. Its last price would be a guess.
	return model{}, fmt.Errorf("the price of %s is not known", id)
}

// ---- What administrators choose ----

// modelsOf are the chosen models that the company's key may still use, the default first.
func (e *Environments) modelsOf(ctx context.Context, p Provider) ([]string, error) {
	models, err := e.chosenOf(ctx, p.Kind)
	if can := e.permitted.Load(); can != nil && can.of == p {
		models = slices.DeleteFunc(slices.Clone(models), func(id string) bool { return !can.has(id) })
	}
	return models, err
}

// permitted are the models that OpenRouter lets a key use. Until they are known, all that were chosen count.
type permitted struct {
	of     Provider
	models map[string]bool
}

// has also knows the endings that can be put after any model and that OpenRouter does not list.
func (c *permitted) has(id string) bool {
	base, ending, _ := strings.Cut(id, ":")
	return c.models[id] || slices.Contains([]string{"nitro", "floor", "exacto", "online"}, ending) && c.models[base]
}

// permit remembers what a key may use, and has the assistants follow if it takes away or gives back one of the chosen models.
func (a *App) permit(ctx context.Context, p Provider, list []model) {
	if p.Kind != openRouter || a.envs == nil {
		return
	}
	now := &permitted{p, map[string]bool{}}
	for _, m := range list {
		now.models[m.ID] = true
	}
	chosen, err := a.envs.chosenOf(ctx, p.Kind)
	was := a.envs.permitted.Swap(now)
	if err != nil {
		log.Println("models:", err)
		return
	}
	could := func(id string) bool { return was == nil || was.of != p || was.has(id) }
	if slices.ContainsFunc(chosen, func(id string) bool { return could(id) != now.has(id) }) {
		go func() { // whoever asked for the list does not wait for it
			if err := a.modelsChanged(context.WithoutCancel(ctx)); err != nil {
				log.Println("models:", err)
			}
		}()
	}
}

// watchModels keeps up with what the key may use, also while nobody asks a model anything.
func (a *App) watchModels(ctx context.Context) {
	for {
		a.lookAtModels(ctx)
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Minute):
		}
	}
}

func (a *App) lookAtModels(ctx context.Context) {
	p, err := a.modelProvider(ctx, a.q)
	if err == nil && p.Kind == openRouter {
		_, err = a.offeredBy(ctx, p)
	}
	if err != nil {
		log.Println("models:", err)
	}
}

// chosenOf are the models chosen for a kind of provider, the default first. Each kind keeps its own, so going back finds them.
func (e *Environments) chosenOf(ctx context.Context, kind providerKind) ([]string, error) {
	if kind == nobody {
		return nil, nil
	}
	models, err := setting[[]string](ctx, e.q, modelsKey(kind))
	if err == nil && len(models) == 0 && kind == openRouter {
		models = e.Models
	}
	return models, err
}

func (e *Environments) moreModelsOf(ctx context.Context, kind providerKind) ([]string, error) {
	if (Provider{Kind: kind}).calls("embeddings") {
		return setting[[]string](ctx, e.q, "more-"+modelsKey(kind))
	}
	return nil, nil
}

func modelsKey(kind providerKind) string {
	if kind == openRouter {
		return "models"
	}
	return "models:" + string(kind)
}

// wantedProvider is what the page sends, to look at what a provider has and to change to it.
type wantedProvider struct {
	Kind   providerKind
	URL    string
	Key    string // empty: the one that is there
	Models []string
	Prices map[string]customModel
}

// wanted reads and checks it, without its models.
func (a *App) wanted(r *http.Request) (in wantedProvider, p Provider, err error) {
	if err := read(r, &in); err != nil {
		return in, p, err
	}
	in.Key, in.URL = strings.TrimSpace(in.Key), strings.TrimSuffix(strings.TrimSpace(in.URL), "/")
	if !slices.Contains([]providerKind{openRouter, openAI, anthropic, gemini, custom, nobody}, in.Kind) || len(in.Key) > 1000 || strings.ContainsFunc(in.Key, func(r rune) bool { return r <= ' ' || r > '~' }) {
		return in, p, problem{http.StatusBadRequest, "The request is not valid."}
	}
	if in.Kind != custom {
		in.URL = ""
	} else if at, err := url.Parse(in.URL); err != nil || at.Scheme != "https" && at.Scheme != "http" || at.Host == "" || at.User != nil || at.RawQuery != "" || at.Fragment != "" || len(in.URL) > 500 {
		return in, p, problem{http.StatusBadRequest, "Write an address such as https://models.example.com/v1."}
	}
	if in.Key == "" { // a key never goes to another address than the one it was given for
		now, err := a.modelProvider(r.Context(), a.q)
		if err != nil {
			return in, p, err
		}
		if next := a.providerOf(in.Kind, in.URL, ""); now.Kind == next.Kind && now.URL == next.URL {
			in.Key = now.key
		}
	}
	p = a.providerOf(in.Kind, in.URL, in.Key)
	if p.key == "" && p.Kind != custom && p.Kind != nobody {
		return in, p, problem{http.StatusBadRequest, "Write the key."}
	}
	return in, p, nil
}

// check asks the provider for its models, which also tells whether the key is good.
func (a *App) check(ctx context.Context, p Provider) ([]model, error) {
	list, err := a.read(ctx, p)
	var refused refusedKey
	switch {
	case err == nil:
		return list, nil
	case errors.As(err, &refused) && (refused.status == http.StatusUnauthorized || refused.status == http.StatusForbidden || refused.status == http.StatusBadRequest):
		return nil, problem{http.StatusBadRequest, "The provider does not accept this key."}
	case errors.Is(err, errNotNear):
		return nil, problem{http.StatusBadRequest, "An address on the internet needs https."}
	case errors.Is(err, errNoModels):
		return nil, problem{http.StatusBadRequest, "It lists no models."}
	}
	log.Println("provider:", err)
	return nil, problem{http.StatusBadGateway, "The model provider does not answer."}
}

// lookAtProvider says what a provider has before anything changes, and what was chosen there the last time.
func (a *App) lookAtProvider(w http.ResponseWriter, r *http.Request, _ db.User) error {
	ctx := r.Context()
	in, p, err := a.wanted(r)
	if err != nil {
		return err
	}
	list, err := a.check(ctx, p)
	if err != nil {
		return err
	}
	chosen, err := a.envs.chosenOf(ctx, p.Kind)
	if err != nil {
		return err
	}
	prices, err := setting[map[string]customModel](ctx, a.q, "prices")
	if err != nil {
		return err
	}
	chosen = slices.DeleteFunc(slices.Clone(chosen), func(id string) bool { return !hasModel(list, id, "text") })
	return reply(w, map[string]any{"offered": offersFor(in.Kind, list, chosen, prices), "chosen": append([]string{}, chosen...)})
}

func (a *App) changeProvider(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	in, p, err := a.wanted(r)
	if err != nil {
		return err
	}
	list, err := a.check(ctx, p)
	if err != nil {
		return err
	}
	if p.Kind != nobody {
		if err := checkModels(list, in.Models); err != nil {
			return err
		}
	}
	was, err := a.modelProvider(ctx, a.q)
	if err != nil {
		return err
	}
	save := savedProvider{Kind: in.Kind, URL: in.URL}
	if in.Key != "" && !(p.Kind == openRouter && in.Key == a.OpenRouterKey) { // that one stays where it is, and can be changed there
		save.Key = a.seal(in.Key, aboutProvider)
	}
	if err := inTx(ctx, a.pool, func(q *db.Queries) error {
		if p.Kind != nobody {
			if p.Kind == custom {
				if err := savePrices(ctx, q, list, in.Models, in.Prices); err != nil {
					return err
				}
			}
			if p.Kind != openRouter {
				if err := q.SetSetting(ctx, db.SetSettingParams{Key: "offers:" + string(p.Kind), Value: encode(offers{p.URL, list})}); err != nil {
					return err
				}
			}
			if err := q.SetSetting(ctx, db.SetSettingParams{Key: modelsKey(p.Kind), Value: encode(in.Models)}); err != nil {
				return err
			}
		}
		if err := q.SetSetting(ctx, db.SetSettingParams{Key: "provider", Value: encode(save)}); err != nil {
			return err
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "change provider", Target: strings.TrimSpace(string(in.Kind) + " " + in.URL)})
	}); err != nil {
		return err
	}
	a.earlier.change(was, p)
	if err := a.modelsChanged(ctx); err != nil {
		return err
	}
	if err := a.programs.providerChanged(ctx); err != nil {
		log.Println("apps:", err)
	}
	return done(w, nil)
}

func hasModel(list []model, id string, gives ...string) bool {
	return slices.ContainsFunc(list, func(m model) bool { return m.ID == id && m.gives(gives...) })
}

func checkModels(list []model, chosen []string) error {
	if len(chosen) == 0 || len(chosen) > 50 {
		return problem{http.StatusBadRequest, "Choose at least one model."}
	}
	for _, id := range chosen {
		if !hasModel(list, id, "text") {
			return problem{http.StatusBadRequest, "There is no model " + id + "."}
		}
	}
	return nil
}

// savePrices adds what administrators say that the models of their own address cost. Every one needs it, or no limit would count it.
func savePrices(ctx context.Context, q *db.Queries, list []model, chosen []string, given map[string]customModel) error {
	prices, err := setting[map[string]customModel](ctx, q, "prices")
	if err != nil {
		return err
	}
	prices = maps.Clone(prices)
	if prices == nil {
		prices = map[string]customModel{}
	}
	good := func(usd float64) bool { return usd >= 0 && usd <= 1e6 && !math.IsNaN(usd) }
	for _, id := range chosen {
		price, ok := given[id]
		if !ok {
			price, ok = prices[id]
		}
		if !ok || !good(price.Input) || !good(price.Output) {
			return problem{http.StatusBadRequest, "Write what " + id + " costs, or 0."}
		}
		if at := slices.IndexFunc(list, func(m model) bool { return m.ID == id }); at >= 0 {
			price.Context = list[at].Context
		}
		prices[id] = price
	}
	return q.SetSetting(ctx, db.SetSettingParams{Key: "prices", Value: encode(prices)})
}

type offer struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Input  *float64 `json:"input"` // USD for a million tokens. Nothing if nobody has said it
	Output *float64 `json:"output"`
}

// offersFor are the models for assistants among those of a provider. An agent needs one that can use tools.
func offersFor(kind providerKind, list []model, chosen []string, prices map[string]customModel) []offer {
	out := []offer{}
	for _, m := range list {
		if !slices.Contains(m.Parameters, "tools") && !slices.Contains(chosen, m.ID) {
			continue
		}
		one := offer{ID: m.ID, Name: m.Name}
		if kind != custom {
			input, output := m.prices()
			input, output = perMillion(input), perMillion(output)
			one.Input, one.Output = &input, &output
		} else if price, ok := prices[m.ID]; ok {
			one.Input, one.Output = &price.Input, &price.Output
		}
		out = append(out, one)
	}
	slices.SortFunc(out, func(x, y offer) int { return strings.Compare(x.Name, y.Name) })
	return out
}

func perMillion(usd float64) float64 {
	n, _ := strconv.ParseFloat(strconv.FormatFloat(usd*1e6, 'g', 12, 64), 64)
	return n
}

// modelsChanged makes everyone's assistant follow, also those of the automations that named another model.
func (a *App) modelsChanged(ctx context.Context) error {
	if err := a.spread(ctx); err != nil {
		return err
	}
	on, err := a.envs.Running(ctx)
	if err != nil {
		return err
	}
	// Before they start again: an automation may be about to run.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	busy := make(chan struct{}, 8)
	done := make(chan struct{})
	for id := range on {
		go func() {
			defer func() { done <- struct{}{} }()
			busy <- struct{}{}
			defer func() { <-busy }()
			if _, _, err := a.envs.busy(ctx, id); err != nil {
				log.Printf("environment %d: its automations: %v", id, err) // the look of each minute tries again
			}
		}()
	}
	for range on {
		<-done
	}
	return a.envs.Again(ctx)
}

package main

import (
	"context"
	"encoding/json"
	"errors"
	"html/template"
	"log"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// What administrators decide in the app instead of in the server's variables.

// Prompt is a suggestion on the page of a new chat.
type Prompt struct {
	Title string `json:"title"`
	Text  string `json:"text"`
}

type Announcement struct {
	ID   string `json:"id"` // a new one shows again to those who closed the last
	Text string `json:"text"`
}

// Company is whose Maloka this is. Without a name or a logo, the product's are shown.
type Company struct {
	Name string `json:"name"`
	Logo string `json:"logo"` // a data: address
}

var logoFormat = regexp.MustCompile(`^data:image/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$`)

// Picture is the logo for a template, which would not take a data: address as a string.
func (c Company) Picture() template.URL {
	if !logoFormat.MatchString(c.Logo) {
		return ""
	}
	return template.URL(c.Logo)
}

// company for the pages that the server makes. They open without it too.
func (a *App) company(ctx context.Context) Company {
	company, err := setting[Company](ctx, a.q, "company")
	if err != nil {
		log.Println("company:", err)
	}
	return company
}

func setting[T any](ctx context.Context, q *db.Queries, key string) (value T, err error) {
	raw, err := q.Setting(ctx, key)
	if errors.Is(err, pgx.ErrNoRows) {
		return value, nil
	}
	if err != nil {
		return value, err
	}
	return value, json.Unmarshal(raw, &value)
}

// Lab is one of T3 Code's experiments as the company wants it. What a person chose stays, unless it is locked.
type Lab struct {
	On     bool `json:"on"`
	Locked bool `json:"locked"`
}

// labNames are those that the company decides about, as T3 Code calls them. All are on until an administrator says otherwise. Its guest links
// are not here: they need T3 Connect, which would bring people from outside around the company's sign-in.
var labNames = []string{"threadGroupsEnabled", "backgroundCompactionEnabled", "deleteOldToolCalls"}

func labs(ctx context.Context, q *db.Queries) (map[string]Lab, error) {
	said, err := setting[map[string]Lab](ctx, q, "labs")
	all := map[string]Lab{}
	for _, name := range labNames {
		lab, ok := said[name]
		if !ok {
			lab = Lab{On: true}
		}
		all[name] = lab
	}
	return all, err
}

// AllModels are those the company allows, the default first.
func (e *Environments) AllModels(ctx context.Context) ([]string, error) {
	p, err := e.modelProvider(ctx, e.q)
	if err != nil {
		return nil, err
	}
	return e.modelsOf(ctx, p)
}

// MoreModels are for other programs and for what assistants make, such as pictures. Nobody chats with them.
func (e *Environments) MoreModels(ctx context.Context) ([]string, error) {
	p, err := e.modelProvider(ctx, e.q)
	if err != nil {
		return nil, err
	}
	return e.moreModelsOf(ctx, p.Kind)
}

// moreKinds are what those models answer with. Only kinds with an address in modelCalls.
var moreKinds = []string{"image", "embeddings", "rerank"}

var harnessNames = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_-]{0,63}$`)

type changeSettingsBody struct {
	Prompts      *[]Prompt
	Announcement *string
	Company      *Company
	Models       *[]string
	Prices       map[string]customModel // of those that the company's own address adds
	MoreModels   *[]string
	Start        *Start
	OwnComputers *bool              // people use their computers from their others
	OpenMarket   *bool              // people publish for everyone without a review
	Labs         map[string]Lab     // those not here stay
	ModelNames   *map[string]string // what people see instead of the provider's name. Those not here stay
}

func (a *App) changeSettings(w http.ResponseWriter, r *http.Request, user db.User, in changeSettingsBody) error {
	ctx := r.Context()
	if (in.Company != nil || in.Models != nil || in.MoreModels != nil || in.Start != nil || in.ModelNames != nil || in.OpenMarket != nil || in.OwnComputers != nil || in.Labs != nil) && !administers(user) {
		return problem{http.StatusForbidden, "Only for administrators."}
	}
	save := func(q *db.Queries, key string, value any) error {
		if err := q.SetSetting(ctx, db.SetSettingParams{Key: key, Value: encode(value)}); err != nil {
			return err
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "change " + key})
	}
	// keep saves what was checked, if it was right.
	keep := func(key string) func(value any, err error) error {
		return func(value any, err error) error {
			if err != nil {
				return err
			}
			return save(a.q, key, value)
		}
	}
	return done(w, inOrder(
		step{in.Prompts != nil, func() error { return keep("prompts")(checkPrompts(*in.Prompts)) }},
		step{in.Announcement != nil, func() error { return keep("announcement")(newAnnouncement(*in.Announcement)) }},
		step{in.Company != nil, func() error { return keep("company")(in.Company.checked()) }},
		step{in.OwnComputers != nil, func() error { return save(a.q, ownComputers, *in.OwnComputers) }},
		step{in.OwnComputers != nil, func() error { a.reached.look(ctx); return nil }},
		step{in.Labs != nil, func() error { return keep("labs")(withLabs(ctx, a.q, in.Labs)) }},
		step{in.Labs != nil, func() error { return a.spreadAgain(ctx) }},
		step{in.OpenMarket != nil, func() error {
			return inTx(ctx, a.pool, func(q *db.Queries) error {
				if err := q.LockMarket(ctx); err != nil { // who publishes now finishes first
					return err
				}
				return save(q, openMarket, *in.OpenMarket)
			})
		}},
		step{in.Models != nil || in.MoreModels != nil, func() error { return a.changeModels(ctx, in, save) }},
		step{in.Start != nil, func() error { return keep("start")(in.Start.checked()) }},
		step{in.Start != nil, func() error { return a.spreadAgain(ctx) }},
		step{in.ModelNames != nil, func() error { return keep("model-names")(a.withNames(ctx, *in.ModelNames)) }},
		step{in.ModelNames != nil, func() error { return a.spread(ctx) }},
	))
}

// step is one of the things that a request may ask for.
type step struct {
	asked bool
	do    func() error
}

// inOrder does those that were asked for, in this order, until one fails.
func inOrder(steps ...step) error {
	for _, one := range steps {
		if !one.asked {
			continue
		}
		if err := one.do(); err != nil {
			return err
		}
	}
	return nil
}

// spreadAgain is spread for what T3 Code reads only when it starts.
func (a *App) spreadAgain(ctx context.Context) error {
	if err := a.spread(ctx); err != nil {
		return err
	}
	return a.envs.Again(ctx)
}

func checkPrompts(list []Prompt) ([]Prompt, error) {
	for i, p := range list {
		p.Title, p.Text = strings.TrimSpace(p.Title), strings.TrimSpace(p.Text)
		if p.Title == "" || p.Text == "" || utf8.RuneCountInString(p.Title) > 80 || utf8.RuneCountInString(p.Text) > 4000 {
			return nil, problem{http.StatusBadRequest, "Each prompt needs a title and a text."}
		}
		list[i] = p
	}
	if len(list) > 12 {
		return nil, problem{http.StatusBadRequest, "Up to 12 prompts."}
	}
	return list, nil
}

func newAnnouncement(text string) (Announcement, error) {
	text = strings.TrimSpace(text)
	if utf8.RuneCountInString(text) > 500 {
		return Announcement{}, problem{http.StatusBadRequest, "That is too long."}
	}
	return Announcement{ID: strconv.FormatInt(time.Now().UnixMilli(), 36), Text: text}, nil
}

func (c Company) checked() (Company, error) {
	c.Name = strings.TrimSpace(c.Name)
	if utf8.RuneCountInString(c.Name) > 80 {
		return c, problem{http.StatusBadRequest, "That name is too long."}
	}
	if c.Logo != "" && (len(c.Logo) > 60_000 || !logoFormat.MatchString(c.Logo)) {
		return c, problem{http.StatusBadRequest, "That image cannot be used."}
	}
	return c, nil
}

func (s Start) checked() (Start, error) {
	if s.Harness == "opencode" {
		return Start{}, nil // the first of Models
	}
	if !harnessNames.MatchString(s.Harness) || s.Model == "" || len(s.Model) > 200 {
		return s, problem{http.StatusBadRequest, "Choose a model."}
	}
	return s, nil
}

// withLabs is all of them, with these changed.
func withLabs(ctx context.Context, q *db.Queries, changed map[string]Lab) (map[string]Lab, error) {
	all, err := labs(ctx, q)
	if err != nil {
		return nil, err
	}
	for name, lab := range changed {
		if !slices.Contains(labNames, name) {
			return nil, problem{http.StatusBadRequest, "There is no setting " + name + "."}
		}
		all[name] = lab
	}
	return all, nil
}

func (a *App) changeModels(ctx context.Context, in changeSettingsBody, save func(q *db.Queries, key string, value any) error) error {
	p, err := a.modelProvider(ctx, a.q)
	if err != nil {
		return err
	}
	if p.Kind == nobody {
		return problem{http.StatusConflict, "Choose a provider first."}
	}
	known, err := a.offeredBy(ctx, p)
	if err != nil {
		log.Println("models:", err)
		return problem{http.StatusBadGateway, "The model provider does not answer."}
	}
	if in.Models != nil {
		if err := checkModels(known, *in.Models); err != nil {
			return err
		}
		if err := inTx(ctx, a.pool, func(q *db.Queries) error {
			if p.Kind == custom {
				if err := savePrices(ctx, q, known, *in.Models, in.Prices); err != nil {
					return err
				}
			}
			return save(q, modelsKey(p.Kind), *in.Models)
		}); err != nil {
			return err
		}
		if err := a.modelsChanged(ctx); err != nil {
			return err
		}
	}
	if in.MoreModels == nil {
		return nil
	}
	if len(*in.MoreModels) > 50 {
		return problem{http.StatusBadRequest, "Up to 50 models."}
	}
	for _, id := range *in.MoreModels {
		if !hasModel(known, id, moreKinds...) {
			return problem{http.StatusBadRequest, "There is no model " + id + "."}
		}
	}
	return save(a.q, "more-"+modelsKey(p.Kind), *in.MoreModels)
}

// modelNames are what people see instead of the provider's names.
func modelNames(ctx context.Context, q *db.Queries) (map[string]string, error) {
	names, err := setting[map[string]string](ctx, q, "model-names")
	return orEmpty(names), err
}

// withNames is all of them, with these changed. An empty one goes back to the provider's.
func (a *App) withNames(ctx context.Context, changed map[string]string) (map[string]string, error) {
	models, err := a.envs.AllModels(ctx)
	if err != nil {
		return nil, err
	}
	names, err := modelNames(ctx, a.q)
	if err != nil {
		return nil, err
	}
	for id, name := range changed {
		if name = strings.TrimSpace(name); utf8.RuneCountInString(name) > 60 {
			return nil, problem{http.StatusBadRequest, "That name is too long."}
		}
		if name == "" {
			delete(names, id)
		} else if slices.Contains(models, id) {
			names[id] = name
		}
	}
	return names, nil
}

// settings are the switches that no other page of the administration shows.
func (a *App) settings(w http.ResponseWriter, r *http.Request, _ db.User) error {
	var computers *bool // nothing without an address for them
	if a.AppsURL != "" {
		on, err := a.usesComputers(r.Context())
		if err != nil {
			return err
		}
		computers = &on
	}
	all, err := labs(r.Context(), a.q)
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"ownComputers": computers, "labs": all})
}

// offeredModels is what the provider has, for administrators to choose from.
func (a *App) offeredModels(w http.ResponseWriter, r *http.Request, _ db.User) error {
	ctx := r.Context()
	p, err := a.modelProvider(ctx, a.q)
	if err != nil {
		return err
	}
	silent := false // the page opens all the same, or nobody could choose another provider
	known, err := a.offeredBy(ctx, p)
	if err != nil {
		log.Println("models:", err)
		silent = true
	}
	chosen, err := a.envs.chosenOf(ctx, p.Kind)
	if err != nil {
		return err
	}
	more, err := a.envs.moreModelsOf(ctx, p.Kind)
	if err != nil {
		return err
	}
	names, err := modelNames(ctx, a.q)
	if err != nil {
		return err
	}
	prices, err := setting[map[string]customModel](ctx, a.q, "prices")
	if err != nil {
		return err
	}
	start, err := setting[Start](ctx, a.q, "start")
	if err != nil {
		return err
	}
	type otherOffer struct {
		ID    string   `json:"id"`
		Name  string   `json:"name"`
		Gives []string `json:"gives"`
	}
	others := []otherOffer{}
	for _, m := range known {
		if m.gives(moreKinds...) || slices.Contains(more, m.ID) {
			others = append(others, otherOffer{m.ID, m.Name, m.About.Outputs})
		}
	}
	slices.SortFunc(others, func(x, y otherOffer) int { return strings.Compare(x.Name, y.Name) })
	address := ""
	if p.Kind == custom {
		address = p.URL
	}
	return reply(w, map[string]any{"offered": offersFor(p.Kind, known, chosen, prices), "chosen": append([]string{}, chosen...), "others": others, "more": append([]string{}, more...),
		"names": names, "start": start, "silent": silent, "prefix": p.prefix(),
		"provider": map[string]any{"kind": p.Kind, "url": address, "key": p.key != "", "openRouterKey": a.OpenRouterKey != ""}})
}

// first is the default one, or nothing.
func first(models []string) string {
	if len(models) == 0 {
		return ""
	}
	return models[0]
}

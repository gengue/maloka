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

func (a *App) changeSettings(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx := r.Context()
	var in struct {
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
	if err := read(r, &in); err != nil {
		return err
	}
	if (in.Company != nil || in.Models != nil || in.MoreModels != nil || in.Start != nil || in.ModelNames != nil || in.OpenMarket != nil || in.OwnComputers != nil || in.Labs != nil) && !administers(user) {
		return problem{http.StatusForbidden, "Only for administrators."}
	}
	save := func(q *db.Queries, key string, value any) error {
		if err := q.SetSetting(ctx, db.SetSettingParams{Key: key, Value: encode(value)}); err != nil {
			return err
		}
		return q.AddAudit(ctx, db.AddAuditParams{ActorID: &user.ID, Action: "change " + key})
	}
	if in.Prompts != nil {
		list := []Prompt{}
		for _, p := range *in.Prompts {
			p.Title, p.Text = strings.TrimSpace(p.Title), strings.TrimSpace(p.Text)
			if p.Title == "" || p.Text == "" || utf8.RuneCountInString(p.Title) > 80 || utf8.RuneCountInString(p.Text) > 4000 {
				return problem{http.StatusBadRequest, "Each prompt needs a title and a text."}
			}
			list = append(list, p)
		}
		if len(list) > 12 {
			return problem{http.StatusBadRequest, "Up to 12 prompts."}
		}
		if err := save(a.q, "prompts", list); err != nil {
			return err
		}
	}
	if in.Announcement != nil {
		text := strings.TrimSpace(*in.Announcement)
		if utf8.RuneCountInString(text) > 500 {
			return problem{http.StatusBadRequest, "That is too long."}
		}
		if err := save(a.q, "announcement", Announcement{ID: strconv.FormatInt(time.Now().UnixMilli(), 36), Text: text}); err != nil {
			return err
		}
	}
	if in.Company != nil {
		company := Company{strings.TrimSpace(in.Company.Name), in.Company.Logo}
		if utf8.RuneCountInString(company.Name) > 80 {
			return problem{http.StatusBadRequest, "That name is too long."}
		}
		if company.Logo != "" && (len(company.Logo) > 60_000 || !logoFormat.MatchString(company.Logo)) {
			return problem{http.StatusBadRequest, "That image cannot be used."}
		}
		if err := save(a.q, "company", company); err != nil {
			return err
		}
	}
	if in.OwnComputers != nil {
		if err := save(a.q, ownComputers, *in.OwnComputers); err != nil {
			return err
		}
		a.reached.look(ctx)
	}
	if in.Labs != nil {
		all, err := labs(ctx, a.q)
		if err != nil {
			return err
		}
		for name, lab := range in.Labs {
			if !slices.Contains(labNames, name) {
				return problem{http.StatusBadRequest, "There is no setting " + name + "."}
			}
			all[name] = lab
		}
		if err := save(a.q, "labs", all); err != nil {
			return err
		}
		if err := a.spread(ctx); err != nil {
			return err
		}
		if err := a.envs.Again(ctx); err != nil { // T3 Code reads them when it starts
			return err
		}
	}
	if in.OpenMarket != nil {
		if err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			q := a.q.WithTx(tx)
			if err := q.LockMarket(ctx); err != nil { // who publishes now finishes first
				return err
			}
			return save(q, openMarket, *in.OpenMarket)
		}); err != nil {
			return err
		}
	}
	if in.Models != nil || in.MoreModels != nil {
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
			if err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
				q := a.q.WithTx(tx)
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
		if in.MoreModels != nil {
			if len(*in.MoreModels) > 50 {
				return problem{http.StatusBadRequest, "Up to 50 models."}
			}
			for _, id := range *in.MoreModels {
				if !hasModel(known, id, moreKinds...) {
					return problem{http.StatusBadRequest, "There is no model " + id + "."}
				}
			}
			if err := save(a.q, "more-"+modelsKey(p.Kind), *in.MoreModels); err != nil {
				return err
			}
		}
	}
	if in.Start != nil {
		start := *in.Start
		if start.Harness == "opencode" {
			start = Start{} // the first of Models
		} else if !harnessNames.MatchString(start.Harness) || start.Model == "" || len(start.Model) > 200 {
			return problem{http.StatusBadRequest, "Choose a model."}
		}
		if err := save(a.q, "start", start); err != nil {
			return err
		}
		if err := a.spread(ctx); err != nil {
			return err
		}
		if err := a.envs.Again(ctx); err != nil {
			return err
		}
	}
	if in.ModelNames != nil {
		models, err := a.envs.AllModels(ctx)
		if err != nil {
			return err
		}
		names, err := setting[map[string]string](ctx, a.q, "model-names")
		if err != nil {
			return err
		}
		if names == nil {
			names = map[string]string{}
		}
		for id, name := range *in.ModelNames {
			if name = strings.TrimSpace(name); utf8.RuneCountInString(name) > 60 {
				return problem{http.StatusBadRequest, "That name is too long."}
			}
			if name == "" {
				delete(names, id)
			} else if slices.Contains(models, id) {
				names[id] = name
			}
		}
		if err := save(a.q, "model-names", names); err != nil {
			return err
		}
		if err := a.spread(ctx); err != nil {
			return err
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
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
	names, err := setting[map[string]string](ctx, a.q, "model-names")
	if err != nil {
		return err
	}
	if names == nil {
		names = map[string]string{}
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

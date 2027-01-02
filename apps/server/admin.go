package main

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"platform/db"
)

const maxAtOnce = 1000

func (a *App) noted(w http.ResponseWriter, r *http.Request, actor db.User, action, target string) error {
	actor = person(r, actor)
	return done(w, a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &actor.ID, Action: action, Target: target}))
}

type setLimitBody struct {
	Kind   string
	RefID  int64
	Period string
	Usd    *float64 // null removes it
}

func (a *App) setLimit(w http.ResponseWriter, r *http.Request, actor db.User, in setLimitBody) error {
	shared := in.Kind == "company" || in.Kind == "person"
	if !shared && in.Kind != "group" && in.Kind != "user" || shared != (in.RefID == 0) ||
		!slices.Contains([]string{"day", "week", "month"}, in.Period) || !limitOK(in.Usd) {
		return problem{http.StatusBadRequest, "The limit is not valid."}
	}
	whom := map[string]string{"company": "the whole company", "person": "each person"}[in.Kind]
	var err error
	switch in.Kind {
	case "group":
		whom, err = a.q.GroupName(r.Context(), in.RefID)
	case "user":
		var person db.User
		person, err = a.q.User(r.Context(), in.RefID)
		whom = person.Email
	}
	if err != nil {
		return err
	}
	value, err := putLimit(r.Context(), a.q, in)
	if err != nil {
		return err
	}
	return a.noted(w, r, actor, "limit", whom+", per "+in.Period+": "+value)
}

func limitOK(usd *float64) bool { return usd == nil || *usd >= 0 && *usd <= 1e6 }

// putLimit sets a limit or removes it, and says how much it is now.
func putLimit(ctx context.Context, q *db.Queries, to setLimitBody) (string, error) {
	if to.Usd == nil {
		return "none", q.ClearLimit(ctx, db.ClearLimitParams{Kind: to.Kind, RefID: to.RefID, Period: to.Period})
	}
	return strconv.FormatFloat(*to.Usd, 'f', 2, 64), q.SetLimit(ctx, db.SetLimitParams{Kind: to.Kind, RefID: to.RefID, Period: to.Period, Usd: *to.Usd})
}

func (a *App) usage(w http.ResponseWriter, r *http.Request, _ db.User) error {
	ctx := r.Context()
	byDay, err := a.q.UsageByDay(ctx)
	if err != nil {
		return err
	}
	byPerson, err := a.q.UsageByPerson(ctx)
	if err != nil {
		return err
	}
	byGroup, err := a.q.UsageByGroup(ctx)
	if err != nil {
		return err
	}
	byModel, err := a.q.UsageByModel(ctx)
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"days": byDay, "people": byPerson, "groups": byGroup, "models": byModel})
}

func (a *App) auditLog(w http.ResponseWriter, r *http.Request, _ db.User) error {
	ask := r.URL.Query()
	before, _ := strconv.ParseInt(ask.Get("before"), 10, 64)
	list, err := a.q.Audit(r.Context(), db.AuditParams{Before: before, Words: strings.TrimSpace(ask.Get("words")), About: append([]string{}, ask["about"]...)})
	return answer(w, list, err)
}

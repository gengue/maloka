package main

import (
	"net/http"
	"slices"
	"strconv"
	"strings"

	"platform/db"
)

const maxAtOnce = 1000

func (a *App) noted(w http.ResponseWriter, r *http.Request, actor db.User, action, target string) error {
	actor = person(r, actor)
	if err := a.q.AddAudit(r.Context(), db.AddAuditParams{ActorID: &actor.ID, Action: action, Target: target}); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) setLimit(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in struct {
		Kind   string
		RefID  int64
		Period string
		Usd    *float64 // null removes it
	}
	if err := read(r, &in); err != nil {
		return err
	}
	shared := in.Kind == "company" || in.Kind == "person"
	if !shared && in.Kind != "group" && in.Kind != "user" || shared != (in.RefID == 0) ||
		!slices.Contains([]string{"day", "week", "month"}, in.Period) || in.Usd != nil && (*in.Usd < 0 || *in.Usd > 1e6) {
		return problem{http.StatusBadRequest, "The limit is not valid."}
	}
	value := "none"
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
	if in.Usd == nil {
		err = a.q.ClearLimit(r.Context(), db.ClearLimitParams{Kind: in.Kind, RefID: in.RefID, Period: in.Period})
	} else {
		value = strconv.FormatFloat(*in.Usd, 'f', 2, 64)
		err = a.q.SetLimit(r.Context(), db.SetLimitParams{Kind: in.Kind, RefID: in.RefID, Period: in.Period, Usd: *in.Usd})
	}
	if err != nil {
		return err
	}
	return a.noted(w, r, actor, "limit", whom+", per "+in.Period+": "+value)
}

func (a *App) usage(w http.ResponseWriter, r *http.Request, _ db.User) error {
	days, err := strconv.Atoi(r.URL.Query().Get("days"))
	if err != nil || days < 1 || days > 366 {
		days = 30
	}
	n, ctx := int32(days), r.Context()
	byDay, err := a.q.UsageByDay(ctx, n)
	if err != nil {
		return err
	}
	byPerson, err := a.q.UsageByPerson(ctx, n)
	if err != nil {
		return err
	}
	byGroup, err := a.q.UsageByGroup(ctx, n)
	if err != nil {
		return err
	}
	byModel, err := a.q.UsageByModel(ctx, n)
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"days": byDay, "people": byPerson, "groups": byGroup, "models": byModel})
}

func (a *App) auditLog(w http.ResponseWriter, r *http.Request, _ db.User) error {
	ask := r.URL.Query()
	before, _ := strconv.ParseInt(ask.Get("before"), 10, 64)
	list, err := a.q.Audit(r.Context(), db.AuditParams{Before: before, Words: strings.TrimSpace(ask.Get("words")), About: append([]string{}, ask["about"]...)})
	if err != nil {
		return err
	}
	return reply(w, list)
}

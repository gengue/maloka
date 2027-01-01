package main

import (
	"log"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"platform/db"
)

func (a *App) me(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, using := r.Context(), user
	var space map[string]any
	if id := spaceOf(r); id != "" {
		found, role, err := a.space(ctx, id, user, "viewer")
		if err != nil {
			return err
		}
		using, space = found, map[string]any{"id": found.ID, "name": found.Name, "role": role}
	}
	go a.learnAgain(person(r, user))
	groups, err := a.q.UserGroups(ctx, user.ID)
	if err != nil {
		return err
	}
	spaces, err := a.q.SpacesOf(ctx, user.ID)
	if err != nil {
		return err
	}
	limits, err := a.q.LimitsFor(ctx, using.ID)
	if err != nil {
		return err
	}
	prompts, err := setting[[]Prompt](ctx, a.q, "prompts")
	if err != nil {
		return err
	}
	announcement, err := setting[Announcement](ctx, a.q, "announcement")
	if err != nil {
		return err
	}
	company, err := setting[Company](ctx, a.q, "company")
	if err != nil {
		return err
	}
	waiting, err := a.waiting(ctx, user)
	if err != nil {
		return err
	}
	notices, err := a.noticesOf(ctx, using, user)
	if err != nil {
		return err
	}
	_, screen, err := a.envs.imageOf(ctx, using)
	if err != nil { // Docker can be down, and an administrator still gets in to see that
		log.Println("screen:", err)
	}
	feedbackTo, err := a.feedbackTo(ctx)
	if err != nil {
		return err
	}
	models, err := a.envs.modelsFor(ctx, using.ID)
	if err != nil {
		return err
	}
	// Others' spending is not this person's business: for shared limits, only the share used.
	type limit struct {
		Kind   string  `json:"kind"`
		Period string  `json:"period"`
		Used   float64 `json:"used"`
	}
	used := []limit{}
	for _, l := range limits {
		part := 1.0
		if l.Usd > 0 {
			part = min(1, l.Spent/l.Usd)
		}
		used = append(used, limit{l.Kind, l.Period, part})
	}
	return reply(w, map[string]any{"product": a.Product, "company": company, "name": user.Name, "email": user.Email, "admin": administers(user), "owner": user.Role == "owner", "content": edits(user),
		"mode": user.Mode, "about": user.About, "profile": user.Profile, "groups": groups, "limits": used,
		"space": space, "spaces": spaces, "prompts": prompts, "announcement": announcement, "waiting": waiting, "publicLinks": a.PublicLinks, "notices": notices, "screen": screen, "feedbackTo": feedbackTo, "ai": len(models) > 0,
		"trySidebars": slices.Contains(a.TrySidebars, strings.ToLower(user.Email))})
}

func (a *App) changeMe(w http.ResponseWriter, r *http.Request, user db.User) error {
	var in struct{ Mode, About *string }
	if err := read(r, &in); err != nil {
		return err
	}
	if in.Mode != nil {
		if *in.Mode != "simple" && *in.Mode != "advanced" {
			return problem{http.StatusBadRequest, "The request is not valid."}
		}
		if err := a.q.SetMode(r.Context(), db.SetModeParams{ID: user.ID, Mode: in.Mode}); err != nil {
			return err
		}
	}
	if in.About != nil {
		if utf8.RuneCountInString(*in.About) > 10_000 {
			return problem{http.StatusBadRequest, "That is too long."}
		}
		if err := a.q.SetAbout(r.Context(), db.SetAboutParams{ID: user.ID, About: strings.TrimSpace(*in.About)}); err != nil {
			return err
		}
		if err := a.envs.WriteCatalog(r.Context(), user.ID); err != nil {
			return err
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

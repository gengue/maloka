package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"

	"platform/db"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// The assistant's screen: programs that are not made for the terminal, which the person can watch and take over. It is in
// the person's own environment (apps/environment/screen), and what is here is the way to it. Team spaces have none: every member would
// use what one of them signed in to.

const (
	screenPort  = 6080
	screenImage = "-screen" // what an environment image with a screen has at the end of its name
	screenCheck = 30 * time.Second
	screenRules = `You have a screen with programs, such as a browser and an office suite, in the tools of "screen". Use it when a task needs one of those programs or the person asks to see it; files and commands are faster for the rest. Save what you make there in ~/work. The person can watch it and take control: your tools of the screen wait until they give it back.`
	// Codex only asks before using a tool outside full access, and T3 Code does not show that question.
	codexScreen = "\n[mcp_servers.screen]\ncommand = \"python3\"\nargs = [\"/opt/screen/mcp.py\"]\ndefault_tools_approval_mode = \"approve\"\n"
)

func (a *App) screenRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /company/screen", a.signedIn(a.watchScreen))
	m.HandleFunc("GET /company/screen/chat/{name}", a.signedIn(a.screenChat))
	m.HandleFunc("PUT /company/admin/people/{id}/screen", a.admin(a.setScreen))
}

// imageOf is the image of someone's environment, and whether it comes with a screen.
func (e *Environments) imageOf(ctx context.Context, user db.User) (image string, screen bool, err error) {
	record, err := e.q.EnvironmentNow(ctx, user.ID) // GET /company/me asks each time, and Environment always writes
	if errors.Is(err, pgx.ErrNoRows) {
		record, err = e.q.Environment(ctx, user.ID)
	}
	if err != nil {
		return "", false, err
	}
	image = e.versionOf(record)
	if !record.Screen || user.Space {
		return image, false, nil
	}
	s := e.on(user.ID)
	if s != e.own && s.linked() == nil {
		return image + screenImage, true, nil // nobody can ask it now, and it is asked before anything starts there
	}
	if screen, err = s.hasImage(ctx, image+screenImage); err != nil {
		return "", false, err
	}
	if !screen {
		// Better an assistant without a screen than none.
		log.Printf("environment %d: there is no image %s%s", user.ID, image, screenImage)
		return image, false, nil
	}
	return image + screenImage, true, nil
}

// addScreen gives the three harnesses the tools of the screen.
func addScreen(opencode map[string]any, codex *string, claude map[string]any) {
	opencode["screen"] = map[string]any{"type": "local", "command": []string{"python3", "/opt/screen/mcp.py"}}
	claude["screen"] = map[string]any{"type": "stdio", "command": "python3", "args": []string{"/opt/screen/mcp.py"}}
	*codex += codexScreen
}

// withoutScreen takes them out of what goes to the person's own computer, where there is no such screen.
func withoutScreen(files map[string]string) error {
	files["codex.toml"] = strings.ReplaceAll(strings.ReplaceAll(files["codex.toml"], codexScreen, ""), quoted(screenRules), "")
	files["RULES.md"] = strings.ReplaceAll(files["RULES.md"], screenRules, "")
	return withoutServer(files, "screen")
}

// withoutServer takes one of our tools out of what OpenCode and Claude Code read.
func withoutServer(files map[string]string, server string) error {
	for name, path := range map[string][]string{"opencode.json": {"mcp", "servers"}, "claude-mcp.json": {"mcpServers"}} {
		var all map[string]any
		if err := json.Unmarshal([]byte(files[name]), &all); err != nil {
			return err
		}
		servers := all
		for _, key := range path {
			servers, _ = servers[key].(map[string]any)
		}
		delete(servers, server)
		files[name] = string(encode(all))
	}
	return nil
}

// quoted is a text as it is inside a JSON string.
func quoted(text string) string {
	raw := encode(text)
	return string(raw[1 : len(raw)-1])
}

// setScreen turns someone's screen on or off. Their environment starts again as soon as the assistant has nothing to do.
func (a *App) setScreen(w http.ResponseWriter, r *http.Request, actor db.User) error {
	ctx := r.Context()
	var in struct{ On bool }
	if err := read(r, &in); err != nil {
		return err
	}
	person, err := a.q.User(ctx, pathID(r))
	if err != nil {
		return err
	}
	if person.Space {
		return problem{http.StatusBadRequest, "Team spaces cannot have a screen."}
	}
	record, err := a.q.Environment(ctx, person.ID)
	if err != nil {
		return err
	}
	if in.On {
		if ok, err := a.envs.on(person.ID).hasImage(ctx, a.envs.versionOf(record)+screenImage); err != nil {
			return err
		} else if !ok {
			return problem{http.StatusConflict, "The server does not have the programs for a screen yet. docs/operate/install.md says how to add them."}
		}
	}
	if err := a.q.SetScreen(ctx, db.SetScreenParams{UserID: person.ID, Screen: in.On}); err != nil {
		return err
	}
	if !in.On {
		a.envs.PartWith(person.ID, person.ID)
	}
	if on, err := a.envs.Running(ctx); err != nil {
		return err
	} else if on[person.ID] {
		if err := a.envs.WriteCatalog(ctx, person.ID); err != nil {
			return err
		}
	}
	action := "turn off the screen"
	if in.On {
		action = "turn on the screen"
	}
	return a.noted(w, r, actor, action, person.Email)
}

// watchScreen joins a person's page and their own screen. The service there only lets the mouse and keyboard through while
// the person has control.
func (a *App) watchScreen(w http.ResponseWriter, r *http.Request, user db.User) error {
	if spaceOf(r) != "" {
		return problem{http.StatusForbidden, "Team spaces have no screen."}
	}
	// Browsers let any page open a WebSocket with this person's cookie.
	if r.Header.Get("Origin") != a.AppURL {
		return problem{http.StatusForbidden, "Not allowed from another site."}
	}
	if _, on, err := a.envs.imageOf(r.Context(), user); err != nil {
		return err
	} else if !on {
		return problem{http.StatusNotFound, "Your company has not turned this on."}
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	defer a.envs.Visit(user.ID, user.ID, cancel)()
	defer a.envs.Use(user.ID)()
	env := a.envs.of(user.ID)
	env.screens.Add(1)
	defer env.screens.Add(-1)
	if _, _, err := a.envs.Start(ctx, user.ID, false); err != nil {
		log.Printf("environment %d: %v", user.ID, err)
		return notStarted(err)
	}
	var token string
	for tries := 0; token == ""; tries++ {
		if token = a.envs.on(user.ID).shelf.token(ctx, user.ID, "screen"); token != "" {
			break
		}
		if tries > 30 || ctx.Err() != nil {
			return problem{http.StatusServiceUnavailable, "The screen is not ready yet."}
		}
		time.Sleep(100 * time.Millisecond)
	}
	go func() {
		defer cancel()
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(screenCheck):
			}
			if _, ok := a.auth.User(r); !ok {
				return // signed out, or without access anymore
			}
		}
	}()
	forward(&httputil.ReverseProxy{
		Transport: t3.Transport,
		Rewrite: func(p *httputil.ProxyRequest) {
			p.Out.URL = &url.URL{Scheme: "http", Host: fmt.Sprintf("%s:%d", a.envs.address(user.ID, 3), screenPort), Path: "/screen"}
			p.Out.Header.Del("Cookie")
			p.Out.Header.Set("Authorization", "Bearer "+token)
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) { w.WriteHeader(http.StatusBadGateway) },
	}, w, r.WithContext(ctx))
	return nil
}

// screenChat says which chat has the screen. OpenCode calls a chat by a name of its own.
func (a *App) screenChat(w http.ResponseWriter, r *http.Request, user db.User) error {
	if spaceOf(r) != "" {
		return problem{http.StatusForbidden, "Team spaces have no screen."}
	}
	defer a.envs.Use(user.ID)()
	address, token, err := a.envs.Start(r.Context(), user.ID, false)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	id, title, err := t3.Named(ctx, address, token, r.PathValue("name"))
	if errors.Is(err, t3.ErrChatGone) {
		return problem{http.StatusNotFound, "There is no such chat."}
	} else if err != nil {
		return err
	}
	return reply(w, map[string]string{"id": id, "title": title})
}

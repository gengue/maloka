package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

const maxRepeated = 4 << 20 // a longer request is not kept to be sent again

// People choose their own integrations, so those are only reached the way an environment would: never inside.
var outsideClient = &http.Client{Transport: egressTransport, Timeout: 30 * time.Second}

const connectCookie = "ws_connect"

// Connectors are MCP servers. An environment only knows this server's address for them, and the key is added on the way.

// ---- What the web asks for ----

type connectorView struct {
	ID      int64  `json:"id"`
	GroupID *int64 `json:"groupId"`
	Kind    string `json:"kind"`
	Mine    bool   `json:"mine"` // added by the person or the team space
	Title   string `json:"title"`
	URL     string `json:"url,omitempty"`
	Access  string `json:"access"`
	Ready   bool   `json:"ready"`
	People  int64  `json:"people"`
	About   string `json:"about"`
	Family  string `json:"family"` // those with the same one share a sign-in
	// Only of an uploaded program.
	Command   string     `json:"command,omitempty"`
	UpdatedAt *time.Time `json:"updatedAt,omitempty"`
	Source    string     `json:"source,omitempty"`
	Trouble   string     `json:"trouble,omitempty"` // why it did not update
	PartOf    *int64     `json:"partOf,omitempty"`  // the program that it is another environment of
}

func (a *App) myConnectors(w http.ResponseWriter, r *http.Request, user db.User) error {
	list, err := a.q.ConnectorsFor(r.Context(), user.ID)
	if err != nil {
		return err
	}
	out := []connectorView{}
	for _, c := range list {
		out = append(out, connectorView{ID: c.ID, GroupID: c.GroupID, Kind: c.Kind, Mine: c.OwnerID != nil, Title: c.Title, Access: c.Access, Ready: c.Ready, About: c.About, Family: c.Family, Command: c.Command, PartOf: c.PartOf})
	}
	return reply(w, out)
}

func (a *App) connectors(w http.ResponseWriter, r *http.Request, _ db.User) error {
	list, err := a.q.Connectors(r.Context())
	if err != nil {
		return err
	}
	out := []connectorView{}
	for _, c := range list {
		one := connectorView{ID: c.ID, GroupID: c.GroupID, Kind: c.Kind, Title: c.Title, URL: c.Url, Access: c.Access, People: c.People, About: c.About, Family: c.Family, Command: c.Command}
		if c.Command != "" {
			one.UpdatedAt, one.Source, one.Trouble, one.PartOf = &c.UpdatedAt, c.Source, c.Trouble, c.PartOf
		}
		out = append(out, one)
	}
	return reply(w, out)
}

// connectorOf finds the one in the address, if this person may use it.
func (a *App) connectorOf(r *http.Request, user db.User) (c db.Connector, err error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return c, pgx.ErrNoRows
	}
	list, err := a.q.ConnectorsFor(r.Context(), user.ID)
	if err != nil {
		return c, err
	}
	if !slices.ContainsFunc(list, func(one db.ConnectorsForRow) bool { return one.ID == id }) {
		return c, pgx.ErrNoRows
	}
	return a.q.Connector(r.Context(), id)
}

var envNames = regexp.MustCompile(`^[A-Z][A-Z0-9_]{1,60}$`)

var headerNames = regexp.MustCompile(`^[A-Za-z0-9-]{1,60}$`)

func validKey(key string) bool {
	return key != "" && len(key) < 8000 && !strings.ContainsFunc(key, func(r rune) bool { return r < ' ' || r > '~' })
}

const maxOwnConnectors = 20

// addConnector is for the company or, with own, for the person or the team space that asks.
func (a *App) addConnector(own bool) handler {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		var in struct {
			Kind, Title, URL, Access, Header, Key, Env, Spec string
			GroupID                                          *int64
			Entry                                            Entry
			About, Family                                    string
			Parts                                            []Part // instead of one address
		}
		if err := read(r, &in); err != nil {
			return err
		}
		in.Title, in.URL, in.Key, in.Header = strings.TrimSpace(in.Title), strings.TrimSpace(in.URL), strings.TrimSpace(in.Key), cmp.Or(strings.TrimSpace(in.Header), "Authorization")
		if len(in.Parts) > 0 {
			if own || in.Kind != "mcp" || !whichSignsIn(in.Access) || in.Entry.AuthURL == "" || in.Entry.TokenURL == "" || len(in.Parts) > 20 {
				return problem{http.StatusBadRequest, "The request is not valid."}
			}
			in.URL, in.Family = in.Parts[0].Address, in.Title
		} else {
			in.Family = ""
		}
		if len(in.About) > 300 {
			return problem{http.StatusBadRequest, "The description is too long."}
		}
		name := slug(in.Title)
		target, err := url.Parse(in.URL)
		if name == "" || ourServer(name) || len(name) > 40 || err != nil || target.Host == "" || target.User != nil || (target.Scheme != "https" && target.Scheme != "http") || !headerNames.MatchString(in.Header) {
			return problem{http.StatusBadRequest, "The name or the address is not valid."}
		}
		row := db.AddConnectorParams{GroupID: in.GroupID, Slug: name, Title: in.Title, Url: in.URL, Access: in.Access, Header: in.Header, Kind: cmp.Or(in.Kind, "mcp"), Env: in.Env, Spec: in.Spec, About: in.About, Family: in.Family}
		client := companyClient(r.Context(), target.Hostname())
		if own {
			list, err := a.q.ConnectorsFor(r.Context(), user.ID)
			if err != nil {
				return err
			}
			mine := 0
			for _, c := range list {
				if c.OwnerID != nil {
					mine++
				}
			}
			if mine >= maxOwnConnectors {
				return problem{http.StatusConflict, "Remove an integration first."}
			}
			// Names are shared by everyone, so someone's own carries their number.
			row.GroupID, row.OwnerID, row.Slug, client = nil, &user.ID, name+"-"+itoa(user.ID), outsideClient
		}
		switch {
		case row.Kind != "mcp" && row.Kind != "api" && row.Kind != "cli", own && (in.Access == "key" || in.Access == "shared"),
			row.Kind != "mcp" && whichSignsIn(in.Access) && in.Entry.Issuer == "" && in.Entry.AuthURL == "",
			row.Kind == "cli" && (!envNames.MatchString(in.Env) || slices.Contains(reservedEnv, in.Env) || target.Scheme != "https" || in.Access == "open"),
			row.Kind != "cli" && in.Env != "", in.Spec != "" && !strings.HasPrefix(in.Spec, "https://") && !strings.HasPrefix(in.Spec, "http://"):
			return problem{http.StatusBadRequest, "The request is not valid."}
		}
		var secret any
		if len(in.Parts) > 0 && in.Entry.ClientID == "" {
			// More of a family that is there: with the same application, for the same people.
			first, door, err := a.familyDoor(r.Context(), in.Family, in.Parts)
			if err != nil {
				return err
			}
			row.Access, row.GroupID, secret = first.Access, first.GroupID, door
		} else if secret, err = a.secretOf(r.Context(), client, name, in.Access, in.Key, in.URL, in.Entry); err != nil {
			return err
		}
		type one struct {
			row    db.AddConnectorParams
			secret any
		}
		all := []one{{row, secret}}
		if len(in.Parts) > 0 {
			all = nil
			for _, part := range in.Parts {
				at, err := url.Parse(part.Address)
				if slug(part.Name) == "" || ourServer(slug(part.Name)) || len(part.Name) > 40 || len(part.About) > 300 || err != nil || at.Host == "" || at.User != nil || at.Scheme != "https" && at.Scheme != "http" || len(part.Scopes) == 0 {
					return problem{http.StatusBadRequest, "The name or the address is not valid."}
				}
				mine, door := row, secret.(Door)
				mine.Slug, mine.Title, mine.Url, mine.About, door.Scopes = slug(part.Name), part.Name, part.Address, part.About, part.Scopes
				all = append(all, one{mine, door})
			}
		}
		err = pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
			q := a.q.WithTx(tx)
			for _, one := range all {
				id, err := q.AddConnector(r.Context(), one.row)
				if err != nil {
					return err
				}
				if one.secret == nil {
					continue
				}
				if err := q.SetConnectorSecret(r.Context(), db.SetConnectorSecretParams{ID: id, Secret: a.seal(one.secret, ofCompany(id))}); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil && strings.Contains(err.Error(), "23505") {
			return problem{http.StatusConflict, "That name is already in use."}
		}
		if err != nil {
			return err
		}
		if err := a.connectorsChanged(r.Context(), own, user); err != nil {
			return err
		}
		return a.noted(w, r, user, "add connector", row.Slug)
	}
}

// secretOf is what a connector keeps for the company: its key, or how people sign in.
func (a *App) secretOf(ctx context.Context, client *http.Client, name, access, key, address string, entry Entry) (any, error) {
	switch {
	case access == "open", access == "key":
		return nil, nil
	case access == "company":
		if !validKey(key) {
			return nil, problem{http.StatusBadRequest, "The key is not valid."}
		}
		return key, nil
	case whichSignsIn(access):
		ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		door, err := findDoor(ctx, client, address, a.AppURL, a.Product, entry)
		if errors.Is(err, errNeedsApplication) {
			// The web then asks for the application's number and secret, and shows the address to write there.
			return nil, problem{http.StatusUnprocessableEntity, "Make an application there with the address " + a.AppURL + "/connected"}
		}
		if err != nil {
			log.Printf("connector %s: %v", name, err)
			return nil, problem{http.StatusBadGateway, "People cannot sign in there from here. Use a key instead."}
		}
		return door, nil
	}
	return nil, problem{http.StatusBadRequest, "The request is not valid."}
}

// familyDoor finds one that the company already has of a family, and where people sign in to it. Only parts from the files on this
// server can use that, because people's sign-ins go to the part's address.
func (a *App) familyDoor(ctx context.Context, family string, parts []Part) (c db.ConnectorsRow, door Door, err error) {
	known, err := a.definitions()
	if err != nil {
		return c, door, err
	}
	list, err := a.q.Connectors(ctx)
	if err != nil {
		return c, door, err
	}
	at := slices.IndexFunc(list, func(one db.ConnectorsRow) bool { return one.Family == family })
	its := slices.IndexFunc(known, func(d Definition) bool { return d.Name == family })
	missing := problem{http.StatusBadRequest, "The client ID is missing."}
	if at < 0 || its < 0 {
		return c, door, missing
	}
	for _, part := range parts {
		if !slices.ContainsFunc(known[its].Parts, func(one Part) bool { return one.Address == part.Address && slices.Equal(one.Scopes, part.Scopes) }) {
			return c, door, missing
		}
	}
	return list[at], door, a.unseal(list[at].Secret, ofCompany(list[at].ID), &door)
}

func (a *App) removeConnector(own bool) handler {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		which := db.RemoveConnectorParams{ID: pathID(r)}
		if own {
			which.OwnerID = &user.ID
		}
		c, err := a.q.Connector(r.Context(), which.ID)
		if err != nil {
			return err
		}
		if c.PartOf != nil { // it goes with the first one
			return pgx.ErrNoRows
		}
		family, err := a.q.Family(r.Context(), which.ID)
		if err != nil {
			return err
		}
		family = slices.DeleteFunc(family, func(one db.Connector) bool { return one.PartOf != nil && *one.PartOf == c.ID }) // they go with it
		held, err := a.q.ConnectionsOf(r.Context(), which.ID)
		if err != nil {
			return err
		}
		slug, err := a.q.RemoveConnector(r.Context(), which)
		if err != nil {
			return err
		}
		// People's sign-ins there end with it, unless something else still uses them.
		if whichSignsIn(c.Access) && len(family) < 2 {
			go func() {
				for _, one := range held {
					a.leave(context.WithoutCancel(r.Context()), c, one.UserID, one.Secret)
				}
			}()
		}
		if err := a.connectorsChanged(r.Context(), own, user); err != nil {
			return err
		}
		return a.noted(w, r, user, "remove connector", slug)
	}
}

func (a *App) connectorsChanged(ctx context.Context, own bool, user db.User) error {
	if own {
		return a.envs.WriteCatalog(ctx, user.ID)
	}
	err := a.spread(ctx)
	a.envs.tidyTools(ctx)
	return err
}

// ---- What each harness reads ----

func ourServer(name string) bool { return name == botsServer || name == memoryServer }

// connectorFiles gives the three harnesses the same connectors, each in its own form.
func connectorFiles(list []db.ConnectorsForRow) (opencode map[string]any, codex string, claude map[string]any) {
	opencode, claude = map[string]any{}, map[string]any{}
	var toml strings.Builder
	add := func(name, path string) {
		at := "http://platform:8090" + path
		opencode[name] = map[string]any{"type": "remote", "url": at, "oauth": false, "headers": map[string]string{"Authorization": "Bearer {env:OPENROUTER_API_KEY}"}}
		claude[name] = map[string]any{"type": "http", "url": at, "headers": map[string]string{"Authorization": "Bearer ${OPENROUTER_API_KEY}"}}
		fmt.Fprintf(&toml, "\n[mcp_servers.%s]\nurl = %q\nbearer_token_env_var = \"OPENROUTER_API_KEY\"\n", name, at)
	}
	for _, c := range list {
		if c.Ready && c.Kind == "mcp" && !ourServer(c.Slug) {
			add(c.Slug, "/connectors/"+c.Slug)
		}
	}
	// Also for who has no bots yet: agents start again when this changes, and the first bot is no moment for that.
	add(botsServer, "/"+botsServer)
	add(memoryServer, "/"+memoryServer)
	return opencode, toml.String(), claude
}

// Names of tools that only read start like this. What does not fit is asked about, which is the safe side.
// ponytail: names, because asking each server which tools only read needs the person's sign-in every time this is written.
var readers = []string{"get", "list", "search", "find", "read", "fetch", "filter", "download"}

// askBeforeWriting are OpenCode's rules for connectors, which it would let write in every mode. In "Acts on its own" T3 Code
// adds a later rule that allows everything, so these count only in the modes that ask.
func askBeforeWriting(list []db.ConnectorsForRow) []map[string]string {
	rules := []map[string]string{}
	add := func(tools, effect string) {
		rules = append(rules, map[string]string{"action": tools, "resource": "*", "effect": effect})
	}
	for _, c := range list {
		if !c.Ready || c.Kind != "mcp" || ourServer(c.Slug) {
			continue
		}
		add(c.Slug+"_*", "ask")
		for _, verb := range readers {
			add(c.Slug+"_"+verb+"*", "allow")
			add(c.Slug+"_"+c.Slug+"_"+verb+"*", "allow") // some repeat their own name
		}
		add(c.Slug+"_*_or_*", "ask") // like get_or_create
		add(c.Slug+"_*_and_*", "ask")
	}
	return rules
}

// apiRules tells the assistant which addresses it may call without a key.
func apiRules(list []db.ConnectorsForRow) string {
	out := ""
	for _, c := range list {
		if c.Ready && c.Kind == "api" {
			out += "\n- " + c.Title + ": call http://platform:8090/apis/" + c.Slug + "/ instead of " + strings.TrimSuffix(c.Url, "/") + "/"
			if c.Spec != "" {
				out += " (what it can do: GET http://platform:8090/apis/" + c.Slug + "/?find=words)"
			}
		}
		if c.Ready && c.Kind == "cli" && c.Command == "" { // an uploaded one has its skill
			out += "\n- " + c.Title + ": programs that read " + c.Env + " already work with " + c.Url + ". The variable holds a stand-in, not the key."
		}
	}
	if out == "" {
		return ""
	}
	return "APIs you can call, also from scripts. Send the header \"Authorization: Bearer $OPENROUTER_API_KEY\" and the right key is put in its place. Never ask anyone for these keys.\n" + out
}

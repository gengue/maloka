package main

import (
	"cmp"
	"context"
	_ "embed"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

const maxRepeated = 4 << 20 // a longer request is not kept to be sent again

// People choose their own integrations, so those are only reached the way an environment would: never inside.
var outsideClient = &http.Client{Transport: egressTransport, Timeout: 30 * time.Second}

const connectCookie = "ws_connect"

// ourAddress is where environments reach this server. A computer gets another in its place.
const ourAddress = "http://platform:8090"

// A connector is an MCP server, an API or a command line program. An environment never has the key: it is added on the way.

// ---- What the web asks for ----

type connectorView struct {
	ID       int64  `json:"id"`
	Slug     string `json:"slug"` // its name in the harnesses
	GroupID  *int64 `json:"groupId"`
	Kind     string `json:"kind"`
	Mine     bool   `json:"mine"` // added by the person or the team space
	Title    string `json:"title"`
	URL      string `json:"url,omitempty"`
	Access   string `json:"access"`
	Ready    bool   `json:"ready"`
	People   int64  `json:"people"`
	About    string `json:"about"`
	Family   string `json:"family"`         // those with the same one share a sign-in
	Icon     string `json:"icon"`           // the logo of the service, if we have it
	Logo     string `json:"logo,omitempty"` // its own, where Icon is that of its family
	Category string `json:"category,omitempty"`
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
	known, err := a.definitions()
	if err != nil {
		return err
	}
	out := []connectorView{}
	for _, c := range list {
		out = append(out, connectorView{ID: c.ID, Slug: c.Slug, GroupID: c.GroupID, Kind: c.Kind, Mine: c.OwnerID != nil, Title: c.Title, Access: c.Access, Ready: c.Ready, About: c.About, Family: c.Family, Icon: a.logoFor(c.Url, c.Family, c.Title), Logo: a.logoFor(c.Url, c.Title, c.Family), Category: categoryOf(known, c.Url, c.Family, c.Title), Command: c.Command, PartOf: c.PartOf})
	}
	return reply(w, out)
}

func (a *App) connectors(w http.ResponseWriter, r *http.Request, _ db.User) error {
	list, err := a.q.Connectors(r.Context())
	if err != nil {
		return err
	}
	known, err := a.definitions()
	if err != nil {
		return err
	}
	out := []connectorView{}
	for _, c := range list {
		one := connectorView{ID: c.ID, Slug: c.Slug, GroupID: c.GroupID, Kind: c.Kind, Title: c.Title, URL: c.Url, Access: c.Access, People: c.People, About: c.About, Family: c.Family, Icon: a.logoFor(c.Url, c.Title, c.Family), Category: categoryOf(known, c.Url, c.Family, c.Title), Command: c.Command, Source: c.Source, Trouble: c.Trouble, PartOf: c.PartOf}
		if c.Command != "" {
			one.UpdatedAt = &c.UpdatedAt
		}
		out = append(out, one)
	}
	return reply(w, out)
}

// connectorOf finds the one in the address, if this person may use it.
func (a *App) connectorOf(r *http.Request, user db.User) (c db.Connector, err error) {
	id := pathID(r)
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

type connectorBody struct {
	Kind, Title, URL, Access, Header, Key, Env, Spec string
	GroupID                                          *int64
	Entry                                            Entry
	About, Family                                    string
	Parts                                            []Part // instead of one address
}

// newConnector is one to add, with what it keeps for the company.
type newConnector struct {
	db.AddConnectorParams
	secret companySecret
}

// addConnector is for the company or, with own, for the person or the team space that asks.
func (a *App) addConnector(own bool) handler {
	return body(func(w http.ResponseWriter, r *http.Request, user db.User, in connectorBody) error {
		all, err := a.newConnectors(r.Context(), user, own, in)
		if err != nil {
			return err
		}
		err = inTx(r.Context(), a.pool, func(q *db.Queries) error {
			for _, one := range all {
				if _, err := a.insertConnector(r.Context(), q, one); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return nameTaken(err)
		}
		return a.connectorsNoted(w, r, user, own, "add connector", strings.TrimSpace(in.Title))
	})
}

func (a *App) insertConnector(ctx context.Context, q *db.Queries, one newConnector) (int64, error) {
	id, err := q.AddConnector(ctx, one.AddConnectorParams)
	if err != nil {
		return 0, err
	}
	return id, a.keepSecret(ctx, q, id, one.secret)
}

// newConnectors checks what was asked for. It is one connector, or one for each part.
func (a *App) newConnectors(ctx context.Context, user db.User, own bool, in connectorBody) ([]newConnector, error) {
	wrong, noPlace := problem{http.StatusBadRequest, "The request is not valid."}, problem{http.StatusBadRequest, "The name or the address is not valid."}
	in.Title, in.URL, in.Key, in.Header = strings.TrimSpace(in.Title), strings.TrimSpace(in.URL), strings.TrimSpace(in.Key), cmp.Or(strings.TrimSpace(in.Header), "Authorization")
	in.Family = ""
	if len(in.Parts) > 0 {
		if own || in.Kind != "mcp" || !whichSignsIn(in.Access) || in.Entry.AuthURL == "" || in.Entry.TokenURL == "" || len(in.Parts) > 20 {
			return nil, wrong
		}
		in.URL, in.Family = in.Parts[0].Address, in.Title
	}
	if len(in.About) > 300 {
		return nil, problem{http.StatusBadRequest, "The description is too long."}
	}
	in.Kind = cmp.Or(in.Kind, "mcp")
	name := slug(in.Title)
	target, ok := siteOf(in.URL)
	if name == "" || ourServer(name) || len(name) > 40 || !ok || !headerNames.MatchString(in.Header) {
		return nil, noPlace
	}
	in.Entry = in.Entry.at(target)
	row := db.AddConnectorParams{GroupID: in.GroupID, Slug: name, Title: in.Title, Url: in.URL, Access: in.Access, Header: in.Header, Kind: in.Kind, Env: in.Env, Spec: in.Spec, About: in.About, Family: in.Family}
	client := companyClient(ctx, target.Hostname())
	if own {
		list, err := a.q.ConnectorsFor(ctx, user.ID)
		if err != nil {
			return nil, err
		}
		if mine := slices.DeleteFunc(list, func(c db.ConnectorsForRow) bool { return c.OwnerID == nil }); len(mine) >= maxOwnConnectors {
			return nil, problem{http.StatusConflict, "Remove a connection first."}
		}
		// Names are shared by everyone, so someone's own carries their number.
		row.GroupID, row.OwnerID, row.Slug, client = nil, &user.ID, name+"-"+itoa(user.ID), outsideClient
	}
	switch {
	case !slices.Contains(connectorKinds, in.Kind), own && (in.Access == "key" || in.Access == "shared"),
		in.Kind != "mcp" && whichSignsIn(in.Access) && in.Entry.Issuer == "" && in.Entry.AuthURL == "",
		in.Kind == "cli" && (!envNames.MatchString(in.Env) || slices.Contains(reservedEnv, in.Env) || target.Scheme != "https" || in.Access == "open"),
		in.Kind != "cli" && in.Env != "", in.Spec != "" && !strings.HasPrefix(in.Spec, "https://") && !strings.HasPrefix(in.Spec, "http://"):
		return nil, wrong
	}
	if len(in.Parts) == 0 {
		secret, err := a.secretOf(ctx, client, name, in.Access, in.Key, in.URL, in.Entry)
		return []newConnector{{row, secret}}, err
	}
	var door Door
	var err error
	if in.Entry.ClientID != "" {
		door, err = a.doorTo(ctx, client, name, in.URL, in.Entry)
	} else { // More of a family that is there: with the same application, for the same people.
		var first db.ConnectorsRow
		first, door, err = a.familyDoor(ctx, in.Family, in.Parts)
		row.Access, row.GroupID = first.Access, first.GroupID
	}
	if err != nil {
		return nil, err
	}
	all := []newConnector{}
	for _, part := range in.Parts {
		if _, ok := siteOf(part.Address); !ok || slug(part.Name) == "" || ourServer(slug(part.Name)) || !part.validKind() || len(part.Name) > 40 || len(part.About) > 300 || len(part.Scopes) == 0 {
			return nil, noPlace
		}
		row.Slug, row.Title, row.Url, row.About, row.Kind, door.Scopes = slug(part.Name), part.Name, part.Address, part.About, cmp.Or(part.Kind, "mcp"), part.Scopes
		all = append(all, newConnector{row, door})
	}
	return all, nil
}

// siteOf reads the address of a connector, which has nothing left to fill in and nobody's name.
func siteOf(address string) (*url.URL, bool) {
	at, err := url.Parse(address)
	return at, err == nil && at.Host != "" && !inBraces(address) && at.User == nil && (at.Scheme == "https" || at.Scheme == "http")
}

// companySecret is what a connector keeps for the company: nothing, its key, or how people sign in.
//
//sumtype:decl
type companySecret interface{ companySecret() }

type (
	noSecret struct{}
	givenKey string
)

func (noSecret) companySecret() {}
func (givenKey) companySecret() {}
func (Door) companySecret()     {}

func (a *App) keepSecret(ctx context.Context, q *db.Queries, id int64, secret companySecret) error {
	switch secret.(type) {
	case noSecret:
		return nil
	case givenKey, Door:
	}
	return q.SetConnectorSecret(ctx, db.SetConnectorSecretParams{ID: id, Secret: a.seal(secret, ofCompany(id))})
}

func (a *App) secretOf(ctx context.Context, client *http.Client, name, access, key, address string, entry Entry) (companySecret, error) {
	switch {
	case access == "open", access == "key":
		return noSecret{}, nil
	case access == "company" && !validKey(key):
		return nil, problem{http.StatusBadRequest, "The key is not valid."}
	case access == "company":
		return givenKey(key), nil
	case whichSignsIn(access):
		return a.doorTo(ctx, client, name, address, entry)
	}
	return nil, problem{http.StatusBadRequest, "The request is not valid."}
}

// doorTo finds out how people sign in, and says what the administrator can do if that fails.
func (a *App) doorTo(ctx context.Context, client *http.Client, name, address string, entry Entry) (Door, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	door, err := findDoor(ctx, client, address, a.AppURL, a.Product, entry)
	switch {
	case err == nil:
		return door, nil
	case errors.Is(err, errTenant):
		return door, problem{http.StatusBadRequest, "Write the ID or a domain of your company's own tenant."}
	}
	log.Printf("connector %s: %v", name, err)
	if errors.Is(err, errNeedsApplication) {
		// The web then asks for the application's number and secret, and shows the address to write there.
		return door, problem{http.StatusUnprocessableEntity, "Make an application there with the address " + a.AppURL + "/connected"}
	}
	return door, problem{http.StatusBadGateway, "People cannot sign in there from here. Use a key instead."}
}

// doorOf is how people sign in to a connector that is there.
func (a *App) doorOf(id int64, secret []byte) (door Door, err error) {
	err = a.unseal(secret, ofCompany(id), &door)
	return door, err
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
		if !slices.ContainsFunc(known[its].Parts, func(one Part) bool {
			return one.Address == part.Address && one.Kind == part.Kind && slices.Equal(one.Scopes, part.Scopes)
		}) {
			return c, door, missing
		}
	}
	door, err = a.doorOf(list[at].ID, list[at].Secret)
	return list[at], door, err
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
		if _, err := a.q.RemoveConnector(r.Context(), which); err != nil {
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
		return a.connectorsNoted(w, r, user, own, "remove connector", c.Title)
	}
}

func (a *App) connectorsNoted(w http.ResponseWriter, r *http.Request, user db.User, own bool, action, title string) error {
	if err := a.connectorsChanged(r.Context(), own, user); err != nil {
		return err
	}
	return a.noted(w, r, user, action, title)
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

// relayFile is for the tools that need to know which chat uses them. Agents say it to a program of their own, never to an address.
const relayFile = "/catalog/relay.py"

//go:embed relay.py
var relay []byte

var codexBots = fmt.Sprintf("\n[mcp_servers.%s]\ncommand = \"python3\"\nargs = [%q, %q]\nenv_vars = [\"OPENROUTER_API_KEY\"]\ntool_timeout_sec = 120\n", botsServer, relayFile, ourAddress+"/"+botsServer)

// connectorFiles gives the three harnesses the same connectors, each in its own form.
func connectorFiles(list []db.ConnectorsForRow) (opencode map[string]any, codex string, claude map[string]any) {
	opencode, claude = map[string]any{}, map[string]any{}
	var toml strings.Builder
	add := func(name, path string) {
		at := ourAddress + path
		opencode[name] = map[string]any{"type": "remote", "url": at, "oauth": false, "headers": map[string]string{"Authorization": "Bearer {env:OPENROUTER_API_KEY}"}}
		claude[name] = map[string]any{"type": "http", "url": at, "headers": map[string]string{"Authorization": "Bearer ${OPENROUTER_API_KEY}"}}
		fmt.Fprintf(&toml, "\n[mcp_servers.%s]\nurl = %q\nbearer_token_env_var = \"OPENROUTER_API_KEY\"\n", name, at)
	}
	for _, c := range list {
		if c.Ready && c.Kind != "cli" && !ourServer(c.Slug) {
			add(c.Slug, "/connectors/"+c.Slug)
		}
	}
	// Also for who has no bots yet: agents start again when this changes, and the first bot is no moment for that.
	args := []string{relayFile, ourAddress + "/" + botsServer}
	opencode[botsServer] = map[string]any{"type": "local", "command": append([]string{"python3"}, args...)}
	claude[botsServer] = map[string]any{"type": "stdio", "command": "python3", "args": args, "env": map[string]string{"OPENROUTER_API_KEY": "${OPENROUTER_API_KEY}"}}
	toml.WriteString(codexBots)
	add(memoryServer, "/"+memoryServer)
	return opencode, toml.String(), claude
}

// apiRules tells the assistant which addresses it may call without a key.
func apiRules(list []db.ConnectorsForRow) string {
	out := ""
	for _, c := range list {
		if c.Ready && c.Kind == "api" {
			out += "\n- " + c.Title + ": call " + ourAddress + "/apis/" + c.Slug + "/ instead of " + strings.TrimSuffix(c.Url, "/") + "/"
			if c.Spec != "" {
				out += " (what it can do: GET " + ourAddress + "/apis/" + c.Slug + "/?find=words)"
			}
		}
		if c.Ready && c.Kind == "cli" && c.Command == "" { // an uploaded one has its skill
			out += "\n- " + c.Title + ": programs that read " + c.Env + " already work with " + c.Url + ". The variable holds a stand-in, not the key."
			if c.Env == gitLabToken {
				out += " So do glab, and git over https."
			}
		}
	}
	if out == "" {
		return ""
	}
	return "APIs that scripts can call. In a chat, use the tool with the same name. A script sends the header \"Authorization: Bearer $OPENROUTER_API_KEY\" and the right key is put in its place. Never ask anyone for these keys.\n" + out
}

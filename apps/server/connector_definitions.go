package main

import (
	"bytes"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"

	"platform/db"

	"go.yaml.in/yaml/v3"
)

// Definition is one connector in a small file, which any company can write. It never holds a key.
type Definition struct {
	Name     string `yaml:"name" json:"title"`
	About    string `yaml:"about" json:"about"`
	Category string `yaml:"category" json:"category,omitempty"` // where the lists put it
	Kind     string `yaml:"kind" json:"kind"`                   // mcp, api or cli
	Address  string `yaml:"address" json:"url"`                 // of the server, the API, or the one host that gets the key
	SignIn   string `yaml:"sign-in" json:"access"`              // open, company, key, account or shared
	Header   string `yaml:"header" json:"header,omitempty"`     // that takes the key; Authorization unless said
	Env      string `yaml:"env" json:"env,omitempty"`           // cli: the variable that the program reads
	OpenAPI  string `yaml:"openapi" json:"spec,omitempty"`      // api: where its description is
	Help     string `yaml:"help" json:"help,omitempty"`         // where to get the key, or to make the application
	OAuth    Entry  `yaml:"oauth" json:"entry"`                 // only if the system does not say it by itself. The form asks for a {tenant} in its addresses

	OwnAddress bool     `yaml:"own-address" json:"ownAddress,omitempty"` // every company has its own; the one here is an example
	SelfHosted bool     `yaml:"self-hosted" json:"selfHosted,omitempty"` // a company may have its own; the address is the usual one
	Steps      []string `yaml:"steps" json:"steps,omitempty"`            // what to do there first. {callback} is our address
	Parts      []Part   `yaml:"parts" json:"parts,omitempty"`            // several servers with one sign-in
	Icon       string   `yaml:"-" json:"icon"`                           // the logo of the service, if we have it
	Chosen     bool     `yaml:"-" json:"chosen"`                         // from CONNECTIONS_DIR: this company starts with it

	// Only in the program.yaml of an uploaded program.
	Command  string            `yaml:"command" json:"command,omitempty"`   // what one types; the name of the file unless said
	Hosts    []string          `yaml:"hosts" json:"hosts,omitempty"`       // the addresses that get the key, each only from its path on
	Settings map[string]string `yaml:"settings" json:"settings,omitempty"` // variables it always runs with, none of them a secret

	Environments []Environment `yaml:"environments" json:"environments,omitempty"` // more places where the same program works
	Defined      bool          `yaml:"-" json:"defined,omitempty"`                 // there is a program.yaml
}

// Environment is one more place where a program works, with a command of its own. People connect to all of them at once. It takes
// nothing from the first one, so that what is meant for one never reaches the other by an oversight.
type Environment struct {
	Name     string            `yaml:"name" json:"title"`
	Command  string            `yaml:"-" json:"command"`
	Hosts    []string          `yaml:"hosts" json:"hosts"`
	Settings map[string]string `yaml:"settings" json:"-"`
	Exchange *Exchange         `yaml:"exchange" json:"-"`
}

// Part is one server of a system that has several.
type Part struct {
	Name    string   `yaml:"name" json:"title"`
	About   string   `yaml:"about" json:"about"`
	Kind    string   `yaml:"kind" json:"kind,omitempty"` // mcp unless said, or api
	Address string   `yaml:"address" json:"url"`
	Scopes  []string `yaml:"scopes" json:"scopes"`
	Off     bool     `yaml:"off" json:"off,omitempty"`     // not marked in the form
	Steps   []string `yaml:"steps" json:"steps,omitempty"` // what to do there for it
}

func (p Part) validKind() bool { return p.Kind == "" || p.Kind == "mcp" || p.Kind == "api" }

var signIns = []string{"open", "company", "key", "account", "shared"}

//go:embed connectors/*.yaml
var known embed.FS

func readDefinition(raw []byte) (d Definition, err error) {
	in := yaml.NewDecoder(bytes.NewReader(raw))
	in.KnownFields(true) // a misspelt word is an error, and so is a secret written here
	if err := in.Decode(&d); err != nil {
		return d, err
	}
	at, err := url.Parse(d.Address)
	filled := d.OAuth
	filled.Tenant = "example"
	switch {
	case d.Command != "" || len(d.Hosts) > 0 || len(d.Settings) > 0 || len(d.Environments) > 0:
		return d, errors.New("command, hosts, settings and environments are for a program.yaml")
	case d.Name == "", !slices.Contains([]string{"mcp", "api", "cli"}, d.Kind), !slices.Contains(signIns, d.SignIn):
		return d, errors.New("name, kind or sign-in is missing or wrong")
	case len(d.Category) > 40:
		return d, errors.New("category is too long")
	case err != nil || at.Host == "" || inBraces(d.Address) || at.Scheme != "https" && at.Scheme != "http" || at.User != nil:
		return d, errors.New("address is wrong")
	case filled.at(at).inBraces():
		return d, errors.New("only {tenant} can be in braces, in the addresses of authorize, token, revoke and issuer")
	case (d.Kind == "cli") != (d.Env != ""):
		return d, errors.New("env is for programs (cli), and they need it")
	case d.Kind != "mcp" && whichSignsIn(d.SignIn) && d.OAuth.Issuer == "" && d.OAuth.AuthURL == "":
		return d, errors.New("oauth has to say where to sign in")
	case len(d.Parts) > 0 && (d.Kind != "mcp" || d.SignIn != "account" || d.OAuth.AuthURL == "" || d.OAuth.TokenURL == ""):
		return d, errors.New("parts are for mcp with sign-in: account, and oauth has to say authorize and token")
	}
	for _, p := range d.Parts {
		if at, err := url.Parse(p.Address); p.Name == "" || !p.validKind() || err != nil || at.Host == "" || inBraces(p.Address) || len(p.Scopes) == 0 {
			return d, errors.New("a part needs a name, an address and scopes, and its kind is mcp or api")
		}
	}
	return d, nil
}

// readProgramFile reads the program.yaml that comes with an uploaded program.
func readProgramFile(raw []byte) (d Definition, err error) {
	in := yaml.NewDecoder(bytes.NewReader(raw))
	in.KnownFields(true)
	if err := in.Decode(&d); err != nil {
		return d, err
	}
	switch {
	case !slices.Contains(signIns, d.SignIn):
		return d, errors.New("sign-in is missing or wrong")
	case d.Address != "" || d.Category != "" || d.Header != "" || d.OpenAPI != "" || len(d.Parts) > 0 || d.OwnAddress || d.SelfHosted || d.Kind != "" && d.Kind != "cli":
		return d, errors.New("it has something that is not for programs")
	case whichSignsIn(d.SignIn) && (d.OAuth.AuthURL == "" || d.OAuth.TokenURL == ""):
		return d, errors.New("oauth has to say authorize and token")
	case d.OAuth.inBraces(): // a new version has to lead to the same place, and nobody is asked then
		return d, errors.New("oauth cannot have braces in its addresses: write your company's own")
	case d.Command != "" && !commandFormat.MatchString(d.Command):
		return d, errors.New("command can only have lowercase letters, numbers and hyphens")
	case len(d.Environments) > 5 || len(d.Environments) > 0 && (!whichSignsIn(d.SignIn) || d.OAuth.Exchange == nil):
		return d, errors.New("environments are for programs that people sign in to with an exchange, and there can be five more")
	}
	d.Defined = true
	for _, one := range d.Environments {
		if slug(one.Name) == "" || one.Exchange == nil {
			return d, errors.New("each environment needs a name and an exchange")
		}
		if err := checkRun(d.SignIn, d.Env, one.Hosts, one.Settings); err != nil {
			return d, err
		}
	}
	return d, checkRun(d.SignIn, d.Env, d.Hosts, d.Settings)
}

func (a *App) knownConnectors(w http.ResponseWriter, _ *http.Request, _ db.User) error {
	all, err := a.definitions()
	if err != nil {
		return err
	}
	for n := range all {
		all[n].Icon = a.logoFor(all[n].Address, all[n].Name)
	}
	return reply(w, all)
}

// definitions are the ones this company chose to start with, and then the files that come with this server.
func (a *App) definitions() ([]Definition, error) {
	out := []Definition{}
	if a.ConnectionsDir != "" {
		files := os.DirFS(a.ConnectionsDir)
		names, err := fs.Glob(files, "*.yaml")
		if err != nil {
			return nil, err
		}
		for _, name := range names {
			raw, err := fs.ReadFile(files, name)
			var d Definition
			if err == nil {
				d, err = readDefinition(raw)
			}
			if err != nil { // someone's file with a mistake must not hide the others
				log.Printf("connection %s: %v", name, err)
				continue
			}
			d.Chosen = true
			if !isNamed(out, d.Name) {
				out = append(out, d)
			}
		}
	}
	all, err := included()
	for _, d := range all {
		if !isNamed(out, d.Name) {
			out = append(out, d)
		}
	}
	return out, err
}

func isNamed(all []Definition, name string) bool {
	return slices.ContainsFunc(all, func(one Definition) bool { return one.Name == name })
}

// included are the files that come with this server, which never change while it runs.
var included = sync.OnceValues(func() (out []Definition, err error) {
	names, err := fs.Glob(known, "connectors/*.yaml")
	if err != nil {
		return nil, err
	}
	for _, name := range names {
		raw, err := known.ReadFile(name)
		if err != nil {
			return nil, err
		}
		d, err := readDefinition(raw)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		out = append(out, d)
	}
	return out, nil
})

// categoryOf is that of a connection that someone set up: by the first of its names that is known, or else by where it is.
func categoryOf(all []Definition, address string, names ...string) string {
	for _, name := range names {
		if at := slices.IndexFunc(all, func(d Definition) bool { return d.Name == name }); at >= 0 {
			return all[at].Category
		}
	}
	at, err := url.Parse(address)
	if err != nil || at.Host == "" {
		return ""
	}
	found := []string{}
	for _, d := range all {
		if d.Address == address {
			return d.Category
		}
		if its, err := url.Parse(d.Address); err == nil && strings.EqualFold(its.Host, at.Host) && !slices.Contains(found, d.Category) {
			found = append(found, d.Category)
		}
	}
	if len(found) != 1 { // several on one site that are for different things
		return ""
	}
	return found[0]
}

// readConnector turns a file that an administrator chose into the fields of the form.
func (a *App) readConnector(w http.ResponseWriter, r *http.Request, _ db.User) error {
	var in struct{ Text string }
	if err := read(r, &in); err != nil {
		return err
	}
	d, err := readDefinition([]byte(in.Text))
	if err != nil {
		return problem{http.StatusBadRequest, "The file is not valid: " + err.Error()}
	}
	return reply(w, d)
}

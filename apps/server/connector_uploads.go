package main

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"debug/elf"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// Programs that an administrator uploads, each with the skill that explains it. They are "cli" connectors with files: the
// connector says who has one and how people sign in, and every environment that has it finds it by its name.

const (
	maxTool    = 300 << 20
	toolPrefix = "program-" // of their skills
)

var commandFormat = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,39}$`)

// upload is what an administrator sent.
type upload struct {
	Definition
	skill  *Skill
	builds map[string][]byte // by processor; "" is a script, for any
	from   source            // where it was fetched from, if it was not sent
}

// ---- What the web asks for ----

// readTool says what is in the files, so that the form only asks for the rest. It saves nothing.
func (a *App) readTool(w http.ResponseWriter, r *http.Request, _ db.User) error {
	up, _, err := a.readUpload(w, r)
	return answer(w, struct {
		Definition
		Seen string `json:"seen,omitempty"` // which file this was, if it came from an address
	}{up.Definition, up.from.hash}, err)
}

func (a *App) addTool(w http.ResponseWriter, r *http.Request, user db.User) error {
	up, form, err := a.readUpload(w, r)
	if err != nil {
		return err
	}
	var in struct {
		Title, About, Command, Access, Env, Key string
		GroupID                                 *int64
		Hosts                                   []string
		Entry                                   Entry
	}
	if err := json.Unmarshal(form, &in); err != nil {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	in.Title, in.About, in.Key = strings.TrimSpace(in.Title), strings.TrimSpace(in.About), strings.TrimSpace(in.Key)
	in.Entry.Exchange = up.OAuth.Exchange // the form does not show it
	if in.Access == "open" {
		in.Env, in.Hosts = "", nil
	}
	name := slug(in.Title)
	switch {
	case name == "" || ourServer(name) || utf8.RuneCountInString(in.Title) > 40:
		return problem{http.StatusBadRequest, "The name is not valid."}
	case utf8.RuneCountInString(in.About) > 300:
		return problem{http.StatusBadRequest, "The description is too long."}
	case !commandFormat.MatchString(in.Command):
		return problem{http.StatusBadRequest, "The command can only have lowercase letters, numbers and hyphens."}
	case len(up.Environments) > 0 && in.Access != up.SignIn:
		return problem{http.StatusBadRequest, "The request is not valid."}
	case whichSignsIn(in.Access) && (in.Entry.AuthURL == "" || in.Entry.TokenURL == ""):
		return problem{http.StatusBadRequest, "To let people sign in, the files need a program.yaml that says where."}
	}
	if err := checkRun(in.Access, in.Env, in.Hosts, up.Settings); err != nil {
		return problem{http.StatusBadRequest, err.Error()}
	}
	var at string
	if len(in.Hosts) > 0 {
		at = in.Hosts[0]
	}
	up.Command, up.Hosts = in.Command, in.Hosts
	all := []newPlace{}
	for _, place := range up.places() {
		in.Entry.Exchange = place.Exchange
		secret, err := a.secretOf(r.Context(), http.DefaultClient, name, in.Access, in.Key, at, in.Entry)
		if err != nil {
			return err
		}
		all = append(all, newPlace{place, secret})
	}
	err = inTx(r.Context(), a.pool, func(q *db.Queries) error {
		var first *int64
		for _, one := range all {
			id, err := a.addPlace(r.Context(), q, db.AddConnectorParams{GroupID: in.GroupID, Title: in.Title, Access: in.Access, Env: in.Env, About: in.About, PartOf: first}, one, up)
			if err != nil {
				return err
			}
			if first == nil {
				first = &id
			}
		}
		if err := saveBuilds(r.Context(), q, *first, in.Title, up); err != nil || up.from.Address == "" {
			return err
		}
		return a.saveSource(r.Context(), q, *first, up.from)
	})
	if err != nil && strings.Contains(err.Error(), "23505") {
		return problem{http.StatusConflict, "That name or command is already in use."}
	}
	if err != nil {
		return err
	}
	return a.connectorsNoted(w, r, user, false, "add program", in.Title)
}

// places are all those where a program works. The first one has no name.
func (up upload) places() []Environment {
	return append([]Environment{{Command: up.Command, Hosts: up.Hosts, Settings: up.Settings, Exchange: up.OAuth.Exchange}}, up.Environments...)
}

// addPlace adds a program in one environment. about has what is the same in all of them.
func (a *App) addPlace(ctx context.Context, q *db.Queries, about db.AddConnectorParams, place newPlace, up upload) (int64, error) {
	about.Title = strings.TrimSpace(about.Title + " " + place.Name)
	about.Slug, about.Header, about.Kind, about.Hosts = slug(about.Title), "Authorization", "cli", place.Hosts
	id, err := a.insertConnector(ctx, q, newConnector{about, place.secret})
	if err != nil {
		return 0, err
	}
	return id, setTool(ctx, q, id, place.Command, up, encode(orEmpty(place.Settings)))
}

// changeTool puts a new version in the place of the one there is. People stay signed in, unless it says that they connect in another way.
func (a *App) changeTool(w http.ResponseWriter, r *http.Request, user db.User) error {
	up, form, err := a.readUpload(w, r)
	if err != nil {
		return err
	}
	var in struct{ Reconnect bool }
	if len(form) > 0 && json.Unmarshal(form, &in) != nil {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	a.updates.Lock()
	defer a.updates.Unlock()
	c, old, err := a.tool(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	if err := a.replaceTool(r.Context(), c, old, up, false, in.Reconnect); err != nil {
		return err
	}
	return a.noted(w, r, user, "update program", c.Title)
}

func (a *App) tool(ctx context.Context, id int64) (c db.Connector, t db.Tool, err error) {
	if c, err = a.q.Connector(ctx, id); err != nil {
		return c, t, err
	}
	if c.PartOf != nil { // it changes with the first one
		return c, t, pgx.ErrNoRows
	}
	t, err = a.q.Tool(ctx, id)
	return c, t, err
}

// placeChange is what a new version does to a program in one environment.
//
//sumtype:decl
type placeChange interface {
	breaks() bool // people have to connect again, or to something else
}

type (
	// keepPlace has what the connector and the tool are from now on, as the next two do.
	keepPlace struct{ db.ToolPartsRow }
	// leaveElsewhere changes only the address to end a sign-in.
	leaveElsewhere struct {
		db.ToolPartsRow
		door Door
	}
	// enterElsewhere changes how people sign in, so those who did have to do it again.
	enterElsewhere struct {
		db.ToolPartsRow
		door Door
	}
	dropPlace struct{ id int64 }
	newPlace  struct {
		Environment
		secret companySecret
	}
)

func (keepPlace) breaks() bool      { return false }
func (leaveElsewhere) breaks() bool { return false }
func (enterElsewhere) breaks() bool { return true }
func (dropPlace) breaks() bool      { return true }
func (newPlace) breaks() bool       { return true }

// replaceTool changes a program for another version of it, in all its environments or in none. One that came by itself, from an
// address, may not take its key to more places than the administrator saw. One uploaded by hand may have other environments, or
// exchange the sign-in elsewhere: the client is kept, and reconnect says that the administrator knows that people connect again.
func (a *App) replaceTool(ctx context.Context, c db.Connector, old db.Tool, up upload, byItself, reconnect bool) error {
	if up.Command != old.Command {
		return problem{http.StatusConflict, "This is another program: " + up.Command + ", not " + old.Command + "."}
	}
	parts, err := a.q.ToolParts(ctx, c.ID)
	if err != nil {
		return err
	}
	plan, err := a.planTool(ctx, c, parts, up, byItself)
	if err != nil {
		return err
	}
	if !reconnect && slices.ContainsFunc(plan, placeChange.breaks) {
		return problem{http.StatusPreconditionRequired, "This version works in other places, or asks for other permissions. People will have to connect again."}
	}
	err = inTx(ctx, a.pool, func(q *db.Queries) error {
		for _, one := range plan {
			if err := a.changePlace(ctx, q, c, up, one); err != nil {
				return err
			}
		}
		if err := saveBuilds(ctx, q, c.ID, c.Title, up); err != nil || !byItself {
			return err
		}
		return a.saveSource(ctx, q, c.ID, up.from)
	})
	if err != nil && strings.Contains(err.Error(), "23505") {
		return problem{http.StatusConflict, "The name or command of an environment is already in use."}
	}
	if err != nil {
		return err
	}
	return a.connectorsChanged(ctx, false, db.User{})
}

// planTool says what a new version changes in each environment, and changes nothing yet. Those that go come first, so that
// a new one can have their name.
func (a *App) planTool(ctx context.Context, c db.Connector, parts []db.ToolPartsRow, up upload, byItself bool) (plan []placeChange, err error) {
	if !up.Defined {
		for _, part := range parts {
			plan = append(plan, keepPlace{part})
		}
		return plan, nil
	}
	entry, mayMove := up.OAuth, false
	if !byItself && whichSignsIn(c.Access) && up.SignIn == c.Access && up.Env == c.Env {
		door, err := a.doorOf(c.ID, c.Secret)
		if err != nil {
			return nil, err
		}
		entry.ClientID, entry.ClientSecret = door.ClientID, door.ClientSecret
		mayMove = door.AuthURL == entry.AuthURL && door.TokenURL == entry.TokenURL && (entry.RevokeURL == "" || door.RevokeURL == entry.RevokeURL) // the client's secret goes nowhere else
	}
	doorAt := func(place Environment) (Door, error) {
		entry.Exchange = place.Exchange
		return a.doorTo(ctx, http.DefaultClient, c.Slug, place.Hosts[0], entry)
	}
	stay, places := []placeChange{}, up.places()
	for _, part := range parts {
		at := slices.IndexFunc(places, func(p Environment) bool { return p.Command == part.Tool.Command })
		if at < 0 {
			plan = append(plan, dropPlace{part.Connector.ID})
			continue
		}
		place := places[at]
		places = slices.Delete(places, at, at+1)
		door, same, err := a.follow(&part, up, place, byItself)
		switch {
		case err != nil:
			return nil, err
		case !same && byItself:
			return nil, problem{http.StatusConflict, "People connect to this version in another way. Upload it by hand, or remove the program and add it again."}
		case !same && !mayMove:
			return nil, problem{http.StatusConflict, "People connect to this version in another way. Remove the program and add it again."}
		case !same:
			if door, err = doorAt(place); err != nil {
				return nil, err
			}
			stay = append(stay, enterElsewhere{part, door})
		case !whichSignsIn(c.Access) || up.OAuth.RevokeURL == "" || up.OAuth.RevokeURL == door.RevokeURL:
			stay = append(stay, keepPlace{part})
		case !sameHost(up.OAuth.RevokeURL, door.TokenURL): // the client's secret goes there too
			return nil, problem{http.StatusConflict, "This version ends sign-ins at another address. Remove the program and add it again."}
		default:
			door.RevokeURL = up.OAuth.RevokeURL
			stay = append(stay, leaveElsewhere{part, door})
		}
	}
	if len(plan)+len(places) > 0 && !mayMove { // what is left of the places is new
		return nil, problem{http.StatusConflict, "This version has other environments. Upload it by hand, or remove the program and add it again."}
	}
	plan = append(plan, stay...)
	for _, place := range places {
		door, err := doorAt(place)
		if err != nil {
			return nil, err
		}
		plan = append(plan, newPlace{place, door})
	}
	return plan, nil
}

func (a *App) changePlace(ctx context.Context, q *db.Queries, c db.Connector, up upload, change placeChange) error {
	switch one := change.(type) {
	case dropPlace:
		_, err := q.RemoveConnector(ctx, db.RemoveConnectorParams{ID: one.id})
		return err
	case keepPlace:
		return a.setPlace(ctx, q, one.ToolPartsRow, up, noSecret{})
	case leaveElsewhere:
		return a.setPlace(ctx, q, one.ToolPartsRow, up, one.door)
	case enterElsewhere:
		if err := a.setPlace(ctx, q, one.ToolPartsRow, up, one.door); err != nil {
			return err
		}
		return q.DisconnectAll(ctx, one.Connector.ID) // a key from the other place must not reach this one
	case newPlace:
		_, err := a.addPlace(ctx, q, db.AddConnectorParams{GroupID: c.GroupID, Title: c.Title, Access: c.Access, Env: c.Env, About: c.About, PartOf: &c.ID}, one, up)
		return err
	}
	return nil
}

func (a *App) setPlace(ctx context.Context, q *db.Queries, part db.ToolPartsRow, up upload, secret companySecret) error {
	id := part.Connector.ID
	if err := q.SetConnectorHosts(ctx, db.SetConnectorHostsParams{ID: id, Hosts: append([]string{}, part.Connector.Hosts...)}); err != nil {
		return err
	}
	if err := setTool(ctx, q, id, part.Tool.Command, up, part.Tool.Settings); err != nil {
		return err
	}
	return a.keepSecret(ctx, q, id, secret)
}

func sameHost(one, other string) bool {
	a, err := url.Parse(one)
	b, wrong := url.Parse(other)
	return err == nil && wrong == nil && a.Scheme == b.Scheme && a.Host == b.Host
}

// follow changes what a program runs with in one environment for what the program.yaml of a new version says. It may leave the
// choice of sign-in to whoever filled in the form. same: what people connected with still works, through door if they sign in.
func (a *App) follow(part *db.ToolPartsRow, up upload, place Environment, byItself bool) (door Door, same bool, err error) {
	c, signsIn := &part.Connector, whichSignsIn(part.Connector.Access)
	switch {
	case up.SignIn != c.Access:
		same = !whichSignsIn(up.SignIn) && !signsIn && up.SignIn != "open" && c.Access != "open"
	case up.Env != c.Env || !signsIn:
		same = up.Env == c.Env
	default:
		if door, err = a.doorOf(c.ID, c.Secret); err != nil {
			return door, false, err
		}
		sorted := func(scopes []string) []string { return slices.Compact(slices.Sorted(slices.Values(scopes))) }
		same = door.AuthURL == up.OAuth.AuthURL && door.TokenURL == up.OAuth.TokenURL && slices.Equal(sorted(door.Scopes), sorted(up.OAuth.Scopes)) && reflect.DeepEqual(door.Exchange, place.Exchange)
	}
	had := c.Hosts
	if c.Access != "open" {
		c.Hosts = place.Hosts
	}
	if byItself && slices.ContainsFunc(c.Hosts, func(one string) bool { return !slices.Contains(had, one) }) {
		return door, same, problem{http.StatusConflict, "The new version sends its key to other addresses. If that is right, upload it by hand."}
	}
	if err := checkRun(c.Access, c.Env, c.Hosts, place.Settings); err != nil {
		return door, same, problem{http.StatusBadRequest, err.Error()}
	}
	part.Tool.Settings = encode(orEmpty(place.Settings))
	return door, same, nil
}

func setTool(ctx context.Context, q *db.Queries, id int64, command string, up upload, settings []byte) error {
	return q.SetTool(ctx, db.SetToolParams{ConnectorID: id, Command: command, Settings: settings,
		Description: up.skill.Description, Body: up.skill.Body, Files: encode(orEmpty(up.skill.Files))})
}

// saveBuilds keeps the program itself, once for all its environments, and makes those a family.
func saveBuilds(ctx context.Context, q *db.Queries, id int64, title string, up upload) error {
	if up.Defined {
		if len(up.Environments) == 0 {
			title = ""
		}
		if err := q.SetFamily(ctx, db.SetFamilyParams{ID: id, Family: title}); err != nil {
			return err
		}
	}
	if err := q.ClearToolBuilds(ctx, id); err != nil {
		return err
	}
	for arch, content := range up.builds {
		if err := q.AddToolBuild(ctx, db.AddToolBuildParams{ConnectorID: id, Arch: arch, Hash: fmt.Sprintf("%x", sha256.Sum256(content)), Content: content}); err != nil {
			return err
		}
	}
	return nil
}

// checkRun looks at what a program runs with and at where its key may go.
func checkRun(access, env string, hosts []string, settings map[string]string) error {
	if access != "open" && (!envNames.MatchString(env) || slices.Contains(reservedEnv, env)) {
		return errors.New("The variable for the key is not valid.")
	}
	if access != "open" && len(hosts) == 0 || len(hosts) > 20 {
		return errors.New("Say which addresses get the key.")
	}
	for _, host := range hosts {
		at, err := url.Parse(host)
		if err != nil || at.Scheme != "https" || at.Hostname() == "" || at.User != nil || at.RawQuery != "" || at.Fragment != "" || at.Path != "" && at.Path != path.Clean(at.Path) && at.Path != path.Clean(at.Path)+"/" {
			return errors.New("An address that gets the key is not valid: " + host)
		}
	}
	for name, value := range settings {
		if !envNames.MatchString(name) || slices.Contains(reservedEnv, name) || name == env || len(value) > 2000 || strings.ContainsAny(value, "\x00\n\r") {
			return errors.New("A setting is not valid: " + name)
		}
	}
	return nil
}

// ---- What is in the files ----

// readUpload takes a zip or the files themselves, and what was written in the form. Without files, the form says where to get them.
func (a *App) readUpload(w http.ResponseWriter, r *http.Request) (up upload, form []byte, err error) {
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(10 * time.Minute))
	r.Body = http.MaxBytesReader(w, r.Body, maxTool)
	parts, err := r.MultipartReader()
	if err != nil {
		return up, nil, problem{http.StatusBadRequest, "The request is not valid."}
	}
	files, left := map[string][]byte{}, int64(2*maxTool)
	for {
		part, err := parts.NextPart()
		if err == io.EOF { //nolint:errorlint // a wrapped one means that the files did not arrive whole
			break
		}
		var raw []byte
		if err == nil {
			raw, err = io.ReadAll(part)
		}
		if err != nil {
			return up, nil, problem{http.StatusBadRequest, "The files are too large, or did not arrive whole."}
		}
		switch {
		case part.FormName() == "form":
			form = raw
		case bytes.HasPrefix(raw, []byte("PK\x03\x04")):
			if err := expand(raw, files, &left); err != nil {
				return up, nil, problem{http.StatusBadRequest, "The zip could not be read, or is too large."}
			}
		case part.FileName() != "":
			files[path.Base(part.FileName())] = raw
		}
	}
	var in struct{ Source source }
	if len(files) == 0 && json.Unmarshal(form, &in) == nil && in.Source.Address != "" {
		up, _, err = fetchTool(r.Context(), in.Source)
		return up, form, err
	}
	if up, err = sortUpload(files); err != nil {
		return up, nil, problem{http.StatusBadRequest, err.Error()}
	}
	return up, form, nil
}

func expand(raw []byte, into map[string][]byte, left *int64) error {
	archive, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return err
	}
	for _, f := range archive.File {
		if !f.Mode().IsRegular() || strings.HasPrefix(f.Name, "__MACOSX/") || !filepath.IsLocal(f.Name) || strings.Contains(f.Name, `\`) {
			continue
		}
		in, err := f.Open()
		if err != nil {
			return err
		}
		content, err := io.ReadAll(io.LimitReader(in, *left+1))
		in.Close()
		if *left -= int64(len(content)); err != nil || *left < 0 || len(into) > 2000 {
			return errors.Join(errors.New("too large"), err)
		}
		into[path.Clean(f.Name)] = content
	}
	return nil
}

var buildWords = regexp.MustCompile(`([-_.](linux|gnu|musl|amd64|x86_64|x64|arm64|aarch64|v\d[\d.]*))+$`)

// sortUpload tells the program, its skill and its program.yaml apart. What it says goes to the administrator.
func sortUpload(files map[string][]byte) (up upload, err error) {
	texts, programs, scripts := map[string][]byte{}, map[string]string{}, []string{}
	home := "\x00" // the folder of the skill
	for name := range files {
		if path.Base(name) == "SKILL.md" {
			if home != "\x00" {
				return up, errors.New("There is more than one SKILL.md.")
			}
			home = path.Dir(name)
		}
	}
	for name, content := range files {
		base := path.Base(name)
		arch, is, err := processor(content)
		switch {
		case strings.HasPrefix(base, "."):
		case base == "program.yaml" || base == "program.yml":
			if up.Defined {
				return up, errors.New("There is more than one program.yaml.")
			}
			if up.Definition, err = readProgramFile(content); err != nil {
				return up, errors.New("program.yaml is not valid: " + err.Error())
			}
		case err != nil:
			return up, errors.New(base + " " + err.Error())
		case is && arch != "":
			programs[name] = arch
		default:
			texts[name] = content
			if is && (path.Dir(name) == home || home != "." && !strings.HasPrefix(name, home+"/")) {
				scripts = append(scripts, name)
			}
		}
	}
	// Next to a binary, or in a folder of the skill, a script is the skill's. Without one, it is the program.
	if len(programs) == 0 {
		for _, name := range scripts {
			programs[name] = ""
			delete(texts, name)
		}
	}
	skills, unread := skillsIn(texts)
	if len(unread) > 0 {
		return up, errors.New(unreadable)
	}
	if len(skills) != 1 || skills[0].Description == "" || skills[0].Body == "" {
		return up, errors.New("Add a SKILL.md with a name, a description and how to use the program.")
	}
	up.skill, up.builds = &skills[0], map[string][]byte{}
	for name, content := range up.skill.others { // a program's have to be texts, of any length
		if utf8.Valid(content) && bytes.IndexByte(content, 0) < 0 {
			up.skill.Files[name] = string(content)
		}
	}
	total := len(up.skill.Body)
	for name, content := range up.skill.Files {
		total += len(name) + len(content)
	}
	if total > 1<<20 || len(up.skill.Files) > 200 || len(up.skill.Description) > 1024 {
		return up, errors.New("The skill is too long.")
	}
	command := ""
	for _, name := range slices.Sorted(maps.Keys(programs)) {
		arch := programs[name]
		if _, there := up.builds[arch]; there {
			return up, errors.New("There is more than one program, or two for the same processor.")
		}
		up.builds[arch] = files[name]
		if command == "" {
			command = strings.ToLower(buildWords.ReplaceAllString(strings.TrimSuffix(strings.TrimSuffix(path.Base(name), ".sh"), ".py"), ""))
		}
	}
	_, script := up.builds[""]
	switch {
	case len(up.builds) == 0:
		return up, errors.New("There is no program for Linux in the files.")
	case !script && up.builds[runtime.GOARCH] == nil:
		return up, errors.New("This server needs the program for Linux on " + runtime.GOARCH + ".")
	}
	up.Command = cmp.Or(up.Command, command)
	for i, one := range up.Environments {
		its := up.Command + "-" + slug(one.Name)
		if !commandFormat.MatchString(its) || slices.ContainsFunc(up.Environments[:i], func(other Environment) bool { return other.Command == its }) {
			return up, errors.New("An environment's name is too long, or there twice: " + one.Name)
		}
		up.Environments[i].Command = its
	}
	up.Kind, up.SignIn = "cli", cmp.Or(up.SignIn, "open")
	up.Name, up.About = cmp.Or(up.Name, up.Command), cmp.Or(up.About, strings.ToValidUTF8(up.skill.Description[:min(len(up.skill.Description), 300)], ""))
	return up, nil
}

// processor says whether a file is a program that an environment can run, and on what.
func processor(content []byte) (arch string, is bool, err error) {
	start := string(content[:min(len(content), 4)])
	switch {
	case strings.HasPrefix(start, "#!"):
		return "", true, nil
	case start == elf.ELFMAG:
		file, err := elf.NewFile(bytes.NewReader(content))
		if err != nil {
			return "", false, errors.New("is damaged.")
		}
		switch file.Machine {
		case elf.EM_X86_64:
			return "amd64", true, nil
		case elf.EM_AARCH64:
			return "arm64", true, nil
		default:
			return "", false, errors.New("is for a processor that servers do not use.")
		}
	case strings.HasPrefix(start, "MZ"):
		return "", false, errors.New("is for Windows. Assistants use Linux.")
	case start == "\xcf\xfa\xed\xfe", start == "\xca\xfe\xba\xbe":
		return "", false, errors.New("is for Mac. Assistants use Linux.")
	}
	return "", false, nil
}

// ---- In the environments ----

// toolFiles are what a person's environment gets of the programs they have: a small script by the program's name, which
// knows what to run it with, and its skill. programs says which file each script runs, by its hash.
func toolFiles(list []db.ConnectorsForRow, tools []db.ToolsHereRow, files map[string][]byte) (programs map[string]db.ToolsHereRow, err error) {
	programs = map[string]db.ToolsHereRow{}
	for _, c := range list {
		at := slices.IndexFunc(tools, func(t db.ToolsHereRow) bool { return t.Tool.ConnectorID == c.ID })
		if at < 0 {
			continue
		}
		t := tools[at].Tool
		var settings, more map[string]string
		if err := errors.Join(json.Unmarshal(t.Settings, &settings), json.Unmarshal(t.Files, &more)); err != nil {
			return nil, err
		}
		programs["programs/"+t.Command] = tools[at]
		files["bin/"+t.Command] = []byte(starter(c, settings))
		if c.PartOf != nil { // the first one's skill is for all
			continue
		}
		folder := "skills/" + toolPrefix + c.Slug
		for name, content := range more {
			files[folder+"/"+name] = []byte(content)
		}
		files[folder+"/SKILL.md"] = document(map[string]any{"name": toolPrefix + c.Slug, "description": t.Description}, t.Body+environmentsOf(c, list))
	}
	return programs, nil
}

// environmentsOf tells the assistant about the other commands of a program, and to say where an answer comes from.
func environmentsOf(c db.ConnectorsForRow, list []db.ConnectorsForRow) string {
	var others string
	for _, one := range list {
		if one.PartOf != nil && *one.PartOf == c.ID {
			others += "- `" + one.Command + "`: " + one.Title + "\n"
		}
	}
	if others == "" {
		return ""
	}
	return "\n\n## Environments\n\nEach has its own command, used in the same way, and its own data:\n\n- `" + c.Command + "`: " + c.Title + "\n" + others +
		"\nUse `" + c.Command + "` unless the person asks for another one. Never go on in another one because one fails. In each answer, say which one it is from.\n"
}

func starter(c db.ConnectorsForRow, settings map[string]string) string {
	if !c.Ready {
		return "#!/bin/sh\necho " + inShell(c.Title+" is not connected. Ask the person to open Connections and connect it.") + " >&2\nexit 1\n"
	}
	out := "#!/bin/sh\n"
	for _, name := range slices.Sorted(maps.Keys(settings)) {
		out += "export " + name + "=" + inShell(settings[name]) + "\n"
	}
	if c.Access != "open" {
		out += "export " + c.Env + "=" + wordOf(c) + "\n"
		for _, name := range trustNames {
			out += "export " + name + "=/catalog/ca.pem\n"
		}
	}
	return out + "exec /catalog/programs/" + c.Command + ` "$@"` + "\n"
}

func inShell(text string) string { return "'" + strings.ReplaceAll(text, "'", `'\''`) + "'" }

// place puts a program where an environment sees it. It is a link to the only copy there is, however many people have it.
func (e *Environments) place(ctx context.Context, t db.ToolsHereRow, at string) error {
	e.tools.Lock()
	defer e.tools.Unlock()
	return link(filepath.Join(e.SharedDir, "tools", t.Hash), at, func() ([]byte, error) { return e.q.ToolBuild(ctx, t.Hash) })
}

// link gives the only copy of something one more name. The first time, load brings what is in it.
func link(only, at string, load func() ([]byte, error)) error {
	if _, err := os.Stat(only); errors.Is(err, os.ErrNotExist) {
		content, err := load()
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(only), 0o755); err != nil {
			return err
		}
		if err := writeWhole(only, content); err != nil {
			return err
		}
	}
	one, err := os.Stat(only)
	if err != nil {
		return err
	}
	if there, err := os.Stat(at); err == nil && os.SameFile(one, there) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
		return err
	}
	// Whoever is using it goes on with the file they started with.
	next := filepath.Join(filepath.Dir(at), ".next-"+rand.Text())
	if err := os.Link(only, next); err != nil {
		return err
	}
	defer os.Remove(next)
	return os.Rename(next, at)
}

func writeWhole(at string, content []byte) error {
	file, err := os.CreateTemp(filepath.Dir(at), ".next-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(content)
	if err := errors.Join(err, file.Chmod(0o755), file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), at)
}

// tidyTools removes the copies of programs that nobody can have any more.
func (e *Environments) tidyTools(ctx context.Context) {
	e.tools.Lock()
	defer e.tools.Unlock()
	hashes, err := e.q.ToolHashes(ctx)
	if err != nil {
		log.Println("programs:", err)
		return
	}
	there, _ := os.ReadDir(filepath.Join(e.SharedDir, "tools"))
	for _, file := range there {
		if !strings.HasPrefix(file.Name(), ".") && !slices.Contains(hashes, file.Name()) {
			os.Remove(filepath.Join(e.SharedDir, "tools", file.Name()))
		}
	}
}

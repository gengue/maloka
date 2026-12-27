package main

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"debug/elf"
	"encoding/hex"
	"encoding/json"
	"errors"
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
	defined bool              // it has a program.yaml
	skill   *Skill            //
	builds  map[string][]byte // by processor; "" is a script, for any
}

// ---- What the web asks for ----

// readTool says what is in the files, so that the form only asks for the rest. It saves nothing.
func (a *App) readTool(w http.ResponseWriter, r *http.Request, _ db.User) error {
	up, _, err := readUpload(w, r)
	if err != nil {
		return err
	}
	return reply(w, up.Definition)
}

func (a *App) addTool(w http.ResponseWriter, r *http.Request, user db.User) error {
	up, form, err := readUpload(w, r)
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
	case name == "" || name == botsServer || len(in.Title) > 40:
		return problem{http.StatusBadRequest, "The name is not valid."}
	case len(in.About) > 300:
		return problem{http.StatusBadRequest, "The description is too long."}
	case !commandFormat.MatchString(in.Command):
		return problem{http.StatusBadRequest, "The command can only have lowercase letters, numbers and hyphens."}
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
	secret, err := a.secretOf(r.Context(), http.DefaultClient, name, in.Access, in.Key, at, in.Entry)
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		id, err := q.AddConnector(r.Context(), db.AddConnectorParams{GroupID: in.GroupID, Slug: name, Title: in.Title, Access: in.Access, Header: "Authorization",
			Kind: "cli", Env: in.Env, About: in.About, Hosts: in.Hosts})
		if err != nil {
			return err
		}
		if secret != nil {
			if err := q.SetConnectorSecret(r.Context(), db.SetConnectorSecretParams{ID: id, Secret: a.seal(secret, ofCompany(id))}); err != nil {
				return err
			}
		}
		return saveTool(r.Context(), q, id, in.Command, up, encode(orEmpty(up.Settings)))
	})
	if err != nil && strings.Contains(err.Error(), "23505") {
		return problem{http.StatusConflict, "That name or command is already in use."}
	}
	if err != nil {
		return err
	}
	if err := a.connectorsChanged(r.Context(), false, user); err != nil {
		return err
	}
	return a.noted(w, r, user, "add program", name)
}

// changeTool puts a new version in the place of the one there is. People stay signed in.
func (a *App) changeTool(w http.ResponseWriter, r *http.Request, user db.User) error {
	up, _, err := readUpload(w, r)
	if err != nil {
		return err
	}
	c, err := a.q.Connector(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	old, err := a.q.Tool(r.Context(), c.ID)
	if err != nil {
		return err
	}
	if up.Command != old.Command {
		return problem{http.StatusConflict, "This is another program: " + up.Command + ", not " + old.Command + "."}
	}
	settings, hosts := []byte(old.Settings), c.Hosts
	if up.defined {
		if same, err := a.sameDoor(c, up.Definition); err != nil {
			return err
		} else if !same {
			return problem{http.StatusConflict, "People connect to this version in another way. Remove the program and add it again."}
		}
		settings = encode(orEmpty(up.Settings))
		if c.Access != "open" {
			hosts = up.Hosts
		}
		if err := checkRun(c.Access, c.Env, hosts, up.Settings); err != nil {
			return problem{http.StatusBadRequest, err.Error()}
		}
	}
	err = pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.SetConnectorHosts(r.Context(), db.SetConnectorHostsParams{ID: c.ID, Hosts: append([]string{}, hosts...)}); err != nil {
			return err
		}
		return saveTool(r.Context(), q, c.ID, old.Command, up, settings)
	})
	if err != nil {
		return err
	}
	if err := a.connectorsChanged(r.Context(), false, user); err != nil {
		return err
	}
	return a.noted(w, r, user, "update program", c.Slug)
}

// sameDoor: what people connected with still works if the program.yaml of a new version is followed. It may leave the choice
// to whoever filled in the form.
func (a *App) sameDoor(c db.Connector, now Definition) (bool, error) {
	if now.SignIn != c.Access {
		return !whichSignsIn(now.SignIn) && !whichSignsIn(c.Access) && now.SignIn != "open" && c.Access != "open", nil
	}
	if now.Env != c.Env {
		return false, nil
	}
	if !whichSignsIn(c.Access) {
		return true, nil
	}
	var door Door
	if err := a.unseal(c.Secret, ofCompany(c.ID), &door); err != nil {
		return false, err
	}
	return door.AuthURL == now.OAuth.AuthURL && door.TokenURL == now.OAuth.TokenURL && reflect.DeepEqual(door.Exchange, now.OAuth.Exchange), nil
}

func saveTool(ctx context.Context, q *db.Queries, id int64, command string, up upload, settings []byte) error {
	if err := q.SetTool(ctx, db.SetToolParams{ConnectorID: id, Command: command, Settings: settings,
		Description: up.skill.Description, Body: up.skill.Body, Files: encode(orEmpty(up.skill.Files))}); err != nil {
		return err
	}
	if err := q.ClearToolBuilds(ctx, id); err != nil {
		return err
	}
	for arch, content := range up.builds {
		sum := sha256.Sum256(content)
		if err := q.AddToolBuild(ctx, db.AddToolBuildParams{ConnectorID: id, Arch: arch, Hash: hex.EncodeToString(sum[:]), Content: content}); err != nil {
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

// readUpload takes a zip or the files themselves, and what was written in the form.
func readUpload(w http.ResponseWriter, r *http.Request) (up upload, form []byte, err error) {
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(10 * time.Minute))
	r.Body = http.MaxBytesReader(w, r.Body, maxTool)
	parts, err := r.MultipartReader()
	if err != nil {
		return up, nil, problem{http.StatusBadRequest, "The request is not valid."}
	}
	files, left := map[string][]byte{}, int64(2*maxTool)
	for {
		part, err := parts.NextPart()
		if err == io.EOF {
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
			if up.defined {
				return up, errors.New("There is more than one program.yaml.")
			}
			if up.Definition, err = readProgramFile(content); err != nil {
				return up, errors.New("program.yaml is not valid: " + err.Error())
			}
			up.defined = true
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
	skills := skillsIn(texts)
	if len(skills) != 1 || skills[0].Description == "" || skills[0].Body == "" {
		return up, errors.New("Add a SKILL.md with a name, a description and how to use the program.")
	}
	up.skill, up.builds = &skills[0], map[string][]byte{}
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
		}
		return "", false, errors.New("is for a processor that servers do not use.")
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
		folder := "skills/" + toolPrefix + c.Slug
		for name, content := range more {
			files[folder+"/"+name] = []byte(content)
		}
		files[folder+"/SKILL.md"] = document(map[string]any{"name": toolPrefix + c.Slug, "description": t.Description}, t.Body)
	}
	return programs, nil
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
	only := filepath.Join(e.SharedDir, "tools", t.Hash)
	if _, err := os.Stat(only); errors.Is(err, os.ErrNotExist) {
		content, err := e.q.ToolBuild(ctx, db.ToolBuildParams{ConnectorID: t.Tool.ConnectorID, Hash: t.Hash})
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
	// One that is running goes on with the file it started with.
	next := at + ".next"
	os.Remove(next)
	if err := os.Link(only, next); err != nil {
		return err
	}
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

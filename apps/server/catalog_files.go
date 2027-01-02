package main

import (
	"cmp"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

//go:embed review.ts
var reviewPlugin string

// WriteCatalog puts what a person may use where their environment reads it.
// Files are rewritten in place: a running OpenCode notices that, but not a link that changes.
func (e *Environments) WriteCatalog(ctx context.Context, id int64) (err error) {
	env := e.of(id)
	env.catalog.Lock() // before reading, so that what is written last is what was true last
	defer env.catalog.Unlock()
	defer func() { env.behind.Store(err != nil) }()
	user, err := e.q.User(ctx, id)
	if err != nil {
		return err
	}
	files, links, err := e.catalogOf(ctx, user)
	if err != nil {
		return err
	}
	root := e.catalog(id)
	keep := maps.Clone(files)
	for name := range links {
		keep[name] = nil
	}
	for _, dir := range []string{"skills", "bin", "programs", "teams"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0o755); err != nil {
			return err
		}
		if err := prune(root, dir, keep); err != nil {
			return err
		}
	}
	for _, name := range slices.Sorted(maps.Keys(links)) { // programs first
		if err := links[name](filepath.Join(root, name)); err != nil && !errors.Is(err, pgx.ErrNoRows) { // it was changed a moment ago, and its turn comes
			return err
		}
	}
	for name, content := range files {
		if err := e.writeChanged(ctx, id, name, content); err != nil {
			return err
		}
	}
	return e.on(id).receives(ctx, e.SharedDir, strconv.FormatInt(id, 10)+"/catalog")
}

// catalogOf is what a catalog has, by path: what is in each file, and how to put those there that many catalogs share.
func (e *Environments) catalogOf(ctx context.Context, user db.User) (files map[string][]byte, links map[string]func(at string) error, err error) {
	id := user.ID
	items, err := e.q.CatalogFor(ctx, db.CatalogForParams{UserID: id})
	if err != nil {
		return nil, nil, err
	}
	company, err := e.q.CompanyFiles(ctx)
	if err != nil {
		return nil, nil, err
	}
	files, links = map[string][]byte{}, map[string]func(at string) error{}
	attached := map[string]string{} // the hash of each attachment
	skill := func(i db.CatalogForRow, name, description, body string) error {
		var own map[string]string
		var large map[string]keptFile
		if err := errors.Join(json.Unmarshal(i.Files, &own), json.Unmarshal(i.Attached, &large)); err != nil {
			return err
		}
		folder := "skills/" + name + "/"
		for name, content := range own {
			files[folder+name] = []byte(content)
		}
		for name, one := range large {
			attached[folder+name] = one.Hash
			links[folder+name] = func(at string) error { return e.placeAttached(ctx, one.Hash, at) }
		}
		files[folder+"SKILL.md"] = document(map[string]any{"name": name, "description": description}, body)
		return nil
	}
	var texts []string
	for _, i := range items {
		switch {
		case i.Revision == 0:
		case i.Kind == "context":
			texts = append(texts, i.Body)
		case i.Kind == "skill" && i.Mine:
			err = skill(i, i.Slug, i.Description, i.Body)
		case i.Kind == "bot" && i.Mine:
			body := i.Body
			if len(i.Needs) > 0 {
				body += "\n\nSkills to use: " + strings.Join(i.Needs, ", ") + "."
			}
			// Every harness knows skills, and T3 Code offers them by name, so a bot is a skill that a chat starts with.
			err = skill(i, botPrefix+i.Slug, "Only when the person names it. "+i.Description, "For the rest of this conversation you are "+cmp.Or(i.Title, i.Slug)+".\n\n"+body)
		}
		if err != nil {
			return nil, nil, err
		}
	}
	files[attachedList] = encode(attached)
	provider, err := e.modelProvider(ctx, e.q)
	if err != nil {
		return nil, nil, err
	}
	models, err := e.modelsOf(ctx, provider)
	if err != nil {
		return nil, nil, err
	}
	var members []db.MembersRow
	if user.Space {
		if members, err = e.q.Members(ctx, id); err != nil {
			return nil, nil, err
		}
	}
	connectors, err := e.q.ConnectorsFor(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	teams, err := e.q.UserGroups(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	repos, err := e.q.ReposFor(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	for _, rules := range []string{apiRules(connectors), botRules(botsOf(items)), questionRules, memoryRules(teams), pageRules, repoRules(repos)} {
		if rules != "" {
			texts = append(texts, rules)
		}
	}
	files["repo"], files["repos"] = []byte(repoScript), repoList(user, repos)
	if len(teams) > 0 {
		mine, err := e.q.TeamFilesFor(ctx, id)
		if err != nil {
			return nil, nil, err
		}
		for name, version := range teamPaths(teams, mine) {
			links[name] = func(at string) error { return e.placeTeamFile(ctx, version, at) }
		}
		texts = append(texts, teamFileRules)
		files["team"] = []byte(teamScript)
	}
	models = allowedTo(teams, models) // the first is what they start with
	names, err := modelNames(ctx, e.q)
	if err != nil {
		return nil, nil, err
	}
	var sizes map[string]customModel
	if provider.Kind == custom {
		if sizes, err = setting[map[string]customModel](ctx, e.q, "prices"); err != nil {
			return nil, nil, err
		}
	}
	_, screen, err := e.imageOf(ctx, user)
	if err != nil {
		return nil, nil, err
	}
	if screen {
		texts = append(texts, screenRules)
	}
	if e.AppsURL != "" {
		texts = append(texts, appRules)
		files["APPS.md"] = []byte(programRules)
	}
	rules := contextFor(user, members, texts, len(company) > 0)
	// Claude Code puts the file named after "@" in its place, and OpenCode is told about it in its settings.
	files["publish"] = []byte(publishScript)
	files["review/index.ts"] = []byte(reviewPlugin)
	files["RULES.md"] = []byte(rules + "\n\n@" + memoryFile + "\n")
	if slices.ContainsFunc(connectors, func(c db.ConnectorsForRow) bool { return c.Kind == "cli" }) {
		files["ca.pem"] = e.authorities
	}
	tools, err := e.q.ToolsHere(ctx, runtime.GOARCH)
	if err != nil {
		return nil, nil, err
	}
	programs, err := toolFiles(connectors, tools, files)
	if err != nil {
		return nil, nil, err
	}
	for name, tool := range programs {
		links[name] = func(at string) error { return e.place(ctx, tool, at) }
	}
	files["profile.d/programs.sh"] = []byte("PATH=\"$PATH:/catalog/bin\"\n") // a login shell starts with a PATH of its own
	opencode, codex, claude := connectorFiles(connectors)
	files["relay.py"] = relay
	if screen {
		addScreen(opencode, &codex, claude)
	}
	files["claude-mcp.json"] = encode(map[string]any{"mcpServers": claude})
	files["codex.toml"] = []byte("developer_instructions = " + string(encode(rules)) + codexRules + codex)
	settings := map[string]any{
		"$schema": "https://opencode.ai/config.json", "autoupdate": false,
		// OpenCode's free models are not among those the company allows, and may learn from what they read. GitLab's come by themselves with
		// the token of a connection. An assistant that a person adds may have others, with an account of their own.
		"disabled_providers": []string{"opencode", "gitlab"},
		"instructions":       []string{"/catalog/RULES.md", memoryFile},
		"mcp":                map[string]any{"servers": opencode},
		"plugins":            []string{"/catalog/review"},
	}
	if provider.Kind != openRouter { // the variable with the pass has its name, so OpenCode would offer all it has
		settings["disabled_providers"] = []string{"opencode", "gitlab", "openrouter"}
	}
	if len(models) > 0 {
		settings["model"] = provider.prefix() + models[0]
		settings["providers"] = provider.opencode(models, names, sizes)
	}
	files["opencode.json"] = encode(settings)
	files["environment"] = []byte(strings.Join(cliEnv(connectors), "\n")) // what it was started with, or will be
	start, err := setting[Start](ctx, e.q, "start")
	if err != nil {
		return nil, nil, err
	}
	experiments, err := labs(ctx, e.q)
	if err != nil {
		return nil, nil, err
	}
	files["t3/policy.json"] = encode(e.policy(provider, first(provider.named(models)), start, experiments))

	return files, links, nil
}

// writeChanged writes a file of a catalog, unless it says the same already.
func (e *Environments) writeChanged(ctx context.Context, id int64, name string, content []byte) error {
	path := filepath.Join(e.catalog(id), name)
	old, err := os.ReadFile(path)
	shares := err == nil && linked(path)
	if err == nil && string(old) == string(content) && !shares {
		return nil
	}
	// What is read only at the start. A new Maloka may also write T3 Code's settings otherwise.
	atStart := name == "opencode.json" || name == "environment" || name == "t3/policy.json"
	if err == nil && atStart && !e.of(id).stale.Swap(true) {
		go e.lookAgain(context.WithoutCancel(ctx), id)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	// May be starting right now. And OpenCode, if it reads half of its settings, offers what it finds by itself. What was an
	// attachment has other names, and would change under all of them.
	if strings.HasPrefix(name, "bin/") || name == "opencode.json" || shares {
		return writeWhole(path, content)
	}
	return os.WriteFile(path, content, 0o644)
}

// prune removes what is no longer in the catalog.
func prune(root, dir string, keep map[string][]byte) error {
	return filepath.WalkDir(filepath.Join(root, dir), func(path string, d fs.DirEntry, err error) error {
		name, _ := filepath.Rel(root, path)
		if err != nil || name == dir {
			return err
		}
		if !d.IsDir() {
			if _, ok := keep[name]; ok {
				return nil
			}
			return os.Remove(path)
		}
		for wanted := range keep {
			if strings.HasPrefix(wanted, name+"/") {
				return nil
			}
		}
		if err := os.RemoveAll(path); err != nil {
			return err
		}
		return filepath.SkipDir
	})
}

// document is Markdown with a header, the form skills have. JSON is valid YAML.
func document(header map[string]any, body string) []byte {
	raw, _ := json.Marshal(header)
	return []byte("---\n" + string(raw) + "\n---\n\n" + body + "\n")
}

func encode(v any) []byte {
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		panic(err) // only our own plain values get here
	}
	return raw
}

// Start is what new chats begin with. Empty: OpenCode with the first of the person's models, which the company pays for.
// Any other harness of T3 Code's needs an account of each person's.
type Start struct {
	Harness string `json:"harness"`
	Model   string `json:"model"`
}

// policy is T3 Code's own administrator policy. Without a model of the company's, T3 Code goes by the accounts that the person has.
func (e *Environments) policy(provider Provider, model string, start Start, experiments map[string]Lab) map[string]any {
	setting := func(value any, locked bool) map[string]any { return map[string]any{"value": value, "locked": locked} }
	// OpenCode offers all the models of whatever it finds a key for, also one that a connection brought for a program. The company's
	// assistant only has the company's.
	only := encode(map[string]any{"enabled_providers": []string{strings.TrimSuffix(provider.prefix(), "/")}})
	settings := map[string]any{
		"providerInstances.opencode": setting(map[string]any{"driver": "opencode", "enabled": model != "", "config": map[string]any{},
			"environment": []any{map[string]any{"name": "OPENCODE_CONFIG_CONTENT", "value": string(only), "sensitive": false}}}, true),
	}
	for name, lab := range experiments {
		settings[name] = setting(lab.On, lab.Locked)
	}
	if model != "" {
		company := map[string]any{"instanceId": "opencode", "model": model}
		settings["defaultModelSelection"] = setting(company, false)
		settings["fallbackModelSelection"] = setting(company, false) // for whoever has no account there, or has used it up
		settings["textGenerationModelSelection.instanceId"] = setting("opencode", false)
		settings["textGenerationModelSelection.model"] = setting(model, false)
		settings["textGenerationModelSelection.options"] = setting([]any{}, false)
	}
	if start.Harness != "" {
		settings["defaultModelSelection"] = setting(map[string]any{"instanceId": start.Harness, "model": start.Model}, false)
	}
	return map[string]any{
		"schemaVersion": 1, "organization": e.Product, "settings": settings,
		"limits": map[string]any{
			"connect": false, "telemetry": false, "webhookTasks": false, "previewTunnel": false, "linkedEnvironments": false,
			"updates": map[string]string{"mode": "off"},
		},
	}
}

// spread rewrites the catalogs of these people, also when one fails. Without ids, everyone's.
// Environments that are off get theirs when they start.
func (a *App) spread(ctx context.Context, only ...int64) error {
	for _, id := range only {
		a.envs.of(id).behind.Store(true) // until it is written
	}
	a.envs.changes.Add(1)
	on, err := a.envs.Running(ctx)
	if err != nil {
		return err
	}
	turn := make(chan struct{}, 4) // few, because the database may have only 20 connections and others need them too
	var wait sync.WaitGroup
	var mu sync.Mutex // held while adding to err
	for id := range on {
		if len(only) > 0 && !slices.Contains(only, id) {
			continue
		}
		wait.Go(func() {
			turn <- struct{}{}
			defer func() { <-turn }()
			if failed := a.envs.WriteCatalog(ctx, id); failed != nil {
				mu.Lock()
				defer mu.Unlock()
				err = errors.Join(err, fmt.Errorf("environment %d: %w", id, failed))
			}
		})
	}
	wait.Wait()
	return err
}

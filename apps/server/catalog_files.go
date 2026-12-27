package main

import (
	"cmp"
	"context"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"platform/db"
)

// WriteCatalog puts what a person may use where their environment reads it.
// Files are rewritten in place: a running OpenCode notices that, but not a link that changes.
func (e *Environments) WriteCatalog(ctx context.Context, id int64) error {
	user, err := e.q.User(ctx, id)
	if err != nil {
		return err
	}
	items, err := e.q.CatalogFor(ctx, id)
	if err != nil {
		return err
	}
	company, err := e.q.CompanyFiles(ctx)
	if err != nil {
		return err
	}
	files := map[string][]byte{}
	attach := func(folder string, own []byte) error {
		var more map[string]string
		if err := json.Unmarshal(own, &more); err != nil {
			return err
		}
		for name, content := range more {
			files[folder+"/"+name] = []byte(content)
		}
		return nil
	}
	var texts []string
	for _, i := range items {
		switch {
		case i.Revision == 0:
		case i.Kind == "context":
			texts = append(texts, i.Body)
		case i.Kind == "skill" && i.Mine:
			if err := attach("skills/"+i.Slug, i.Files); err != nil {
				return err
			}
			files["skills/"+i.Slug+"/SKILL.md"] = document(map[string]any{"name": i.Slug, "description": i.Description}, i.Body)
		case i.Kind == "bot" && i.Mine:
			if err := attach("skills/"+botPrefix+i.Slug, i.Files); err != nil {
				return err
			}
			body := i.Body
			if len(i.Needs) > 0 {
				body += "\n\nSkills to use: " + strings.Join(i.Needs, ", ") + "."
			}
			// Every harness knows skills, and T3 Code offers them by name, so a bot is a skill that a chat starts with.
			files["skills/"+botPrefix+i.Slug+"/SKILL.md"] = document(map[string]any{"name": botPrefix + i.Slug,
				"description": "Only when the person names it. " + i.Description}, "For the rest of this conversation you are "+cmp.Or(i.Title, i.Slug)+".\n\n"+body)
		}
	}
	models, err := e.AllModels(ctx)
	if err != nil {
		return err
	}
	var members []db.MembersRow
	if user.Space {
		if members, err = e.q.Members(ctx, id); err != nil {
			return err
		}
	}
	connectors, err := e.q.ConnectorsFor(ctx, id)
	if err != nil {
		return err
	}
	if apis := apiRules(connectors); apis != "" {
		texts = append(texts, apis)
	}
	if bots := botRules(botsOf(items)); bots != "" {
		texts = append(texts, bots)
	}
	texts = append(texts, pageRules)
	_, screen, err := e.imageOf(ctx, user)
	if err != nil {
		return err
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
	files["RULES.md"] = []byte(rules + "\n\n@" + memoryFile + "\n")
	if len(cliEnv(connectors)) > 0 {
		files["ca.pem"] = e.authorities
	}
	opencode, codex, claude := connectorFiles(connectors)
	if screen {
		addScreen(opencode, &codex, claude)
	}
	files["claude-mcp.json"] = encode(map[string]any{"mcpServers": claude})
	files["codex.toml"] = []byte("developer_instructions = " + string(encode(rules)) + codexRules + codex)
	files["opencode.json"] = encode(map[string]any{
		"$schema": "https://opencode.ai/config.json", "autoupdate": false,
		"disabled_providers": []string{"opencode"}, // its free models are not among those the company allows, and may learn from what they read
		"model":              "openrouter/" + models[0], "instructions": []string{"/catalog/RULES.md", memoryFile},
		"mcp":         map[string]any{"servers": opencode},
		"permissions": askBeforeWriting(connectors),
		"providers":   map[string]any{"openrouter": map[string]any{"settings": map[string]string{"baseURL": "http://platform:8090/api/v1"}}},
	})
	files["t3/policy.json"] = encode(e.policy(models[0]))

	env := e.of(id)
	env.catalog.Lock()
	defer env.catalog.Unlock()
	root := e.shared(id, "catalog")
	if err := os.MkdirAll(filepath.Join(root, "skills"), 0o755); err != nil {
		return err
	}
	if err := prune(root, "skills", files); err != nil {
		return err
	}
	for name, content := range files {
		path := filepath.Join(root, name)
		old, err := os.ReadFile(path)
		if err == nil && string(old) == string(content) {
			continue
		}
		if err == nil && name == "opencode.json" && !env.stale.Swap(true) {
			go e.look(context.WithoutCancel(ctx), id, e.Idle)
		}
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(path, content, 0o644); err != nil {
			return err
		}
	}
	return nil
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

// policy is T3 Code's own administrator policy.
func (e *Environments) policy(model string) map[string]any {
	setting := func(value any, locked bool) map[string]any { return map[string]any{"value": value, "locked": locked} }
	return map[string]any{
		"schemaVersion": 1, "organization": e.Product,
		"settings": map[string]any{
			"providerInstances.opencode":              setting(map[string]any{"driver": "opencode", "enabled": true, "config": map[string]any{}}, true),
			"defaultModelSelection":                   setting(map[string]any{"instanceId": "opencode", "model": "openrouter/" + model}, false),
			"textGenerationModelSelection.instanceId": setting("opencode", false),
			"textGenerationModelSelection.model":      setting("openrouter/"+model, false),
			"textGenerationModelSelection.options":    setting([]any{}, false),
		},
		"limits": map[string]any{
			"connect": false, "telemetry": false, "webhookTasks": false, "previewTunnel": false, "linkedEnvironments": false,
			"providers": map[string]any{"allowedDrivers": []string{"opencode", "claudeAgent", "codex"}},
			"updates":   map[string]string{"mode": "off"},
		},
	}
}

// spread rewrites everyone's catalog. Environments that are off get theirs when they start.
func (a *App) spread(ctx context.Context) error {
	on, err := a.envs.Running(ctx)
	if err != nil {
		return err
	}
	for id := range on {
		if err := a.envs.WriteCatalog(ctx, id); err != nil {
			return err
		}
	}
	return nil
}

package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// On the person's own computer there is no /opt/screen: an assistant told about it there would only fail.
func TestScreenStaysInTheEnvironment(t *testing.T) {
	opencode, claude := map[string]any{"bots": 1}, map[string]any{"bots": 1}
	codex := "[mcp_servers.bots]\nurl = \"x\"\n"
	before := codex
	addScreen(opencode, &codex, claude)
	files := map[string]string{
		"codex.toml":      "developer_instructions = " + string(encode("Before.\n\n"+screenRules+"\n\nAfter.")) + "\n" + codex,
		"RULES.md":        "Before.\n\n" + screenRules + "\n\nAfter.",
		"opencode.json":   string(encode(map[string]any{"model": "m", "mcp": map[string]any{"servers": opencode}})),
		"claude-mcp.json": string(encode(map[string]any{"mcpServers": claude})),
	}
	for name, text := range files {
		if name != "RULES.md" && !strings.Contains(text, "/opt/screen/mcp.py") {
			t.Errorf("%s does not have the tools: %s", name, text)
		}
	}
	if err := withoutScreen(files); err != nil {
		t.Fatal(err)
	}
	for name, text := range files {
		if strings.Contains(text, "screen") {
			t.Errorf("%s still speaks of the screen: %s", name, text)
		}
		if name != "RULES.md" && !strings.Contains(text, "bots") {
			t.Errorf("%s lost something else: %s", name, text)
		}
		if strings.HasSuffix(name, ".json") && !json.Valid([]byte(text)) {
			t.Errorf("%s is not valid", name)
		}
	}
	if !strings.HasSuffix(files["codex.toml"], before) || !strings.Contains(files["codex.toml"], `"Before.\n\n\n\nAfter."`) {
		t.Errorf("codex.toml: %s", files["codex.toml"])
	}
}

func TestAskingForTheImageWritesNothing(t *testing.T) {
	a, _, person := withEngine(t)
	ctx, ana := context.Background(), person("ana")
	if _, err := a.pool.Exec(ctx, "delete from environments where user_id = $1", ana.ID); err != nil {
		t.Fatal(err)
	}
	version := func() (xmin string) {
		t.Helper()
		if _, _, err := a.envs.imageOf(ctx, ana); err != nil {
			t.Fatal(err)
		}
		if err := a.pool.QueryRow(ctx, "select xmin::text from environments where user_id = $1", ana.ID).Scan(&xmin); err != nil {
			t.Fatal(err)
		}
		return xmin
	}
	if first := version(); version() != first {
		t.Error("asking again writes the row again")
	}
}

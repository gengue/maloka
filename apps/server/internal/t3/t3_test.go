package t3

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestChatModel(t *testing.T) {
	allowed := []string{"a/one", "b/two"}
	for has, want := range map[string]string{
		"": `{"instanceId":"opencode","model":"openrouter/a/one"}`,
		`{"instanceId":"opencode","model":"openrouter/b/two","options":[1]}`: `{"instanceId":"opencode","model":"openrouter/b/two","options":[1]}`,
		`{"instanceId":"opencode","model":"openrouter/c/gone"}`:              `{"instanceId":"opencode","model":"openrouter/a/one"}`,
	} {
		var c Chat
		c.Thread.ModelSelection = json.RawMessage(has)
		if got, err := c.model(allowed); err != nil || string(got) != want {
			t.Errorf("%s: got %s, %v", has, got, err)
		}
	}
	var c Chat
	c.Thread.ModelSelection = json.RawMessage(`{"instanceId":"claudeAgent","model":"x"}`)
	if _, err := c.model(allowed); !errors.Is(err, ErrAsked) {
		t.Errorf("a subscription's chat went on: %v", err)
	}
}

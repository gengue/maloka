package t3

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestChatModel(t *testing.T) {
	allowed := []string{"openrouter/a/one", "openrouter/b/two"}
	for has, want := range map[string]string{
		"": `{"instanceId":"opencode","model":"openrouter/a/one"}`,
		`{"instanceId":"opencode","model":"openrouter/b/two","options":[1]}`: `{"instanceId":"opencode","model":"openrouter/b/two","options":[1]}`,
		`{"instanceId":"opencode","model":"openrouter/c/gone"}`:              `{"instanceId":"opencode","model":"openrouter/a/one"}`,
		`{"instanceId":"opencode","model":"company/one","options":[1]}`:      `{"instanceId":"opencode","model":"openrouter/a/one"}`, // of another provider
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

func TestARunFailsForItsOwnReason(t *testing.T) {
	var c Chat
	if err := json.Unmarshal([]byte(`{"runs":[{"id":"r1","userMessageId":"m1","status":"failed"},{"id":"r2","userMessageId":"m2","status":"interrupted"}],
		"turnItems":[{"type":"error","runId":"r1","failure":{"message":"over the limit"}}]}`), &c); err != nil {
		t.Fatal(err)
	}
	for message, want := range map[string]string{"m1": ErrAsked.Error() + ": over the limit", "m2": ErrAsked.Error() + ": interrupted"} {
		if _, _, err := c.outcome(message); err == nil || err.Error() != want {
			t.Errorf("%s: %v", message, err)
		}
	}
}

package main

import (
	"encoding/json"
	"strings"
	"testing"
)

const sample = "# Tides\n\nHigh at **noon**, _low_ at `six`.\nSee [the table](https://example.test/t).\n\n- one\n  - inner **bold**\n- two\n\n1. first\n2. second\n\n```sh\necho *hi*\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<users/all> done"

func TestGoogleText(t *testing.T) {
	want := "*Tides*\n\nHigh at *noon*, _low_ at `six`.\nSee <https://example.test/t|the table>.\n\n• one\n    • inner *bold*\n• two\n\n1. first\n2. second\n\n```\necho *hi*\n```\n\n*a* | *b*\n1 | 2\n\n<\u200busers/all> done"
	if got := googleText(sample); got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestClickUpText(t *testing.T) {
	raw, _ := json.Marshal(clickUpText(sample))
	for _, want := range []string{
		`{"attributes":{"bold":true},"text":"noon"}`,
		`{"attributes":{"link":"https://example.test/t"},"text":"the table"}`,
		`{"attributes":{},"text":"one"},{"attributes":{"list":{"list":"bullet"}},"text":"\n"}`,
		`{"attributes":{"indent":1,"list":{"list":"bullet"}},"text":"\n"}`,
		`{"attributes":{"list":{"list":"ordered"}},"text":"\n"}`,
		`{"attributes":{"code-block":{"code-block":"plain"}},"text":"\n"}`,
	} {
		if !strings.Contains(string(raw), want) {
			t.Errorf("missing %s in %s", want, raw)
		}
	}
}

package main

import (
	"strings"
	"testing"
)

func TestFolderName(t *testing.T) {
	for name, want := range map[string]string{
		"New email app": "New email app", "../../etc": "etc", "a/b": "a b", "-rf": "rf", ".git": "git", "🚀": "Project",
		"Año 2027: plan": "Año 2027 plan", "x $(reboot) `y`": "x reboot y", strings.Repeat("a", 80): strings.Repeat("a", 60), "v1.": "v1",
	} {
		if got := folderName(name); got != want {
			t.Errorf("%q: %q, not %q", name, got, want)
		}
	}
}

// What the person or an assistant wrote in AGENTS.md is theirs, whatever happens to the goal.
func TestGoalText(t *testing.T) {
	repo := "https://git.example.test/tides/tables"
	text := goalText("", "Ship it", []string{repo})
	if !strings.Contains(text, "Ship it") || !strings.Contains(text, "- /home/node/repos/git.example.test/tides/tables\n") {
		t.Fatal(text)
	}
	if again := goalText(text, "Ship it", []string{repo}); again != text {
		t.Errorf("writing the same changes it:\n%q\n%q", text, again)
	}
	theirs := "# Notes\n\nUse blue.\n"
	changed := goalText(text+"\n"+theirs, "Ship "+goalTo+" that", nil)
	if strings.Contains(changed, "Ship it") || strings.Contains(changed, "tables") || strings.Count(changed, goalTo) != 1 || !strings.HasSuffix(changed, "\n"+theirs) {
		t.Errorf("%q", changed)
	}
	if left := goalText(changed, "", nil); left != theirs {
		t.Errorf("%q", left)
	}
	if left := goalText(theirs, "", nil); left != theirs {
		t.Errorf("%q", left)
	}
}

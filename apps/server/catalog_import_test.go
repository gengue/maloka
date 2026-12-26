package main

import "testing"

func TestSkillsIn(t *testing.T) {
	found := skillsIn(map[string][]byte{
		"a/SKILL.md":           []byte("---\nname: My Skill\ndescription: >\n  Two\n  lines\n---\n# Hi\n---\nmore"),
		"a/scripts/run.py":     []byte("print()"),
		"a/logo.png":           {0, 1},
		"b/SKILL.md":           []byte("no header"),
		"other/not-a-skill.md": []byte("x"),
	})
	if len(found) != 1 {
		t.Fatalf("%+v", found)
	}
	s := found[0]
	if s.Slug != "my-skill" || s.Description != "Two lines" || s.Body != "# Hi\n---\nmore" || len(s.Files) != 1 || s.Files["scripts/run.py"] == "" || s.Skipped != 1 {
		t.Fatalf("%+v", s)
	}
}

func TestSandboxed(t *testing.T) {
	for _, policy := range []string{"", "sandbox allow-scripts allow-same-origin", "default-src *", pagePolicy + " allow-same-origin"} {
		if got := sandboxed(policy); got[:9] != "sandbox; " {
			t.Errorf("%q became %q", policy, got)
		}
	}
	if sandboxed(pagePolicy) != pagePolicy {
		t.Error("a page of the person's own cannot run its scripts")
	}
}

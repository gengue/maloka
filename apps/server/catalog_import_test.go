package main

import (
	"archive/zip"
	"bytes"
	"slices"
	"testing"
)

func TestSkillsIn(t *testing.T) {
	found, unread := skillsIn(map[string][]byte{
		"a/SKILL.md":           []byte("---\nname: My Skill\ndescription: >\n  Two\n  lines\n---\n# Hi\n---\nmore"),
		"a/scripts/run.py":     []byte("print()"),
		"a/logo.png":           {0, 1},
		"b/SKILL.md":           []byte("no header"),
		"other/not-a-skill.md": []byte("x"),
	})
	if len(found) != 1 || !slices.Equal(unread, []string{"b/SKILL.md"}) {
		t.Fatalf("%+v", found)
	}
	s := found[0]
	if s.Slug != "my-skill" || s.Description != "Two lines" || s.Body != "# Hi\n---\nmore" || len(s.Files) != 1 || s.Files["scripts/run.py"] == "" || len(s.others["logo.png"]) != 2 || s.Skipped != 0 {
		t.Fatalf("%+v", s)
	}
}

func TestSkippedForItsSize(t *testing.T) {
	var raw bytes.Buffer
	z := zip.NewWriter(&raw)
	for name, content := range map[string][]byte{"SKILL.md": []byte("---\nname: x\n---\nHi"), "large.txt": bytes.Repeat([]byte("x"), maxFile+1), "long.txt": bytes.Repeat([]byte("x"), maxText+1), "small.txt": []byte("x")} {
		w, _ := z.Create(name)
		w.Write(content)
	}
	z.Close()
	files, err := unzip(raw.Bytes())
	if found, _ := skillsIn(files); err != nil || len(found) != 1 || found[0].Skipped != 1 || len(found[0].Files) != 1 || len(found[0].others) != 1 {
		t.Errorf("%v %.300v", err, found)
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

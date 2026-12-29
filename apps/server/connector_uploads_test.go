package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"net/url"
	"runtime"
	"strings"
	"testing"

	"platform/db"
)

// binaryFor is the start of a program for Linux, which is all that is looked at.
func binaryFor(arch string) []byte {
	machine := map[string]uint16{"amd64": 62, "arm64": 183, "s390x": 22}[arch]
	out := append([]byte("\x7fELF\x02\x01\x01"), make([]byte, 57)...)
	binary.LittleEndian.PutUint16(out[16:], 2)
	binary.LittleEndian.PutUint16(out[18:], machine)
	binary.LittleEndian.PutUint32(out[20:], 1)
	binary.LittleEndian.PutUint16(out[52:], 64)
	return out
}

const toolSkill = "---\nname: tides\ndescription: When someone asks for tides.\n---\nRun it."

func TestUploadedFiles(t *testing.T) {
	here := binaryFor(runtime.GOARCH)
	skill := []byte(toolSkill)
	up, err := sortUpload(map[string][]byte{"dist/tide-linux-amd64": binaryFor("amd64"), "dist/tide-linux-arm64": binaryFor("arm64"), "dist/tides/SKILL.md": skill,
		"dist/tides/scripts/sum.sh": []byte("#!/bin/sh\n"), "dist/tides/more.md": []byte("x"), "dist/.DS_Store": {0}})
	if err != nil || up.Command != "tide" || len(up.builds) != 2 || len(up.skill.Files) != 2 || up.SignIn != "open" {
		t.Errorf("%v %+v", err, up)
	}
	for _, folder := range []string{"", "release/"} {
		up, err = sortUpload(map[string][]byte{folder + "tide.sh": []byte("#!/bin/sh\n"), folder + "SKILL.md": skill, folder + "scripts/sum.sh": []byte("#!/bin/sh\n")})
		if err != nil || up.Command != "tide" || len(up.skill.Files) != 1 {
			t.Errorf("%q: %v %+v", folder, err, up)
		}
	}
	for wrong, files := range map[string]map[string][]byte{
		"is for Mac":                 {"tide": []byte("\xcf\xfa\xed\xfe12345"), "SKILL.md": skill},
		"is for Windows":             {"tide.exe": []byte("MZ12345"), "SKILL.md": skill},
		"Add a SKILL.md":             {"tide": here},
		"could not be read":          {"tide": here, "SKILL.md": []byte("---\nname: tides\ndescription: Tides. Use when: asked\n---\nRun it.")},
		"no program for Linux":       {"SKILL.md": skill},
		"processor that servers":     {"tide": binaryFor("s390x"), "SKILL.md": skill},
		"two for the same processor": {"tide": here, "tide2": here, "SKILL.md": skill},
		"This server needs":          {"tide": binaryFor(map[string]string{"amd64": "arm64", "arm64": "amd64"}[runtime.GOARCH]), "SKILL.md": skill},
		"program.yaml is not valid":  {"tide": here, "SKILL.md": skill, "program.yaml": []byte("sign-in: key\nenv: PATH\nhosts: [https://a.test]")},
		"not valid: http://a.test":   {"tide": here, "SKILL.md": skill, "program.yaml": []byte("sign-in: key\nenv: TOKEN\nhosts: [http://a.test]")},
	} {
		if _, err := sortUpload(files); err == nil || !strings.Contains(err.Error(), wrong) {
			t.Errorf("%s: %v", wrong, err)
		}
	}
}

func TestZipStaysInside(t *testing.T) {
	var raw bytes.Buffer
	z := zip.NewWriter(&raw)
	for _, name := range []string{"../out", "/abs", "in/ok", "__MACOSX/x", `a\..\..\b`} {
		w, _ := z.Create(name)
		w.Write([]byte("x"))
	}
	z.Close()
	files, left := map[string][]byte{}, int64(100)
	if err := expand(raw.Bytes(), files, &left); err != nil || len(files) != 1 || files["in/ok"] == nil {
		t.Error(err, files)
	}
}

func TestStarter(t *testing.T) {
	c := db.ConnectorsForRow{Title: "It's $(x)", Env: "TOKEN", Access: "key", Command: "tide"}
	if out := starter(c, nil); !strings.Contains(out, `'It'\''s $(x) is not connected.`) {
		t.Error(out)
	}
	c.Ready = true
	if out := starter(c, map[string]string{"A": "$HOME"}); !strings.Contains(out, "export A='$HOME'\n") || !strings.Contains(out, "export TOKEN="+"held-for-tide-by-the-workspace\n") || !strings.HasSuffix(out, "exec /catalog/programs/tide \"$@\"\n") {
		t.Error(out)
	}
}

func TestWhatGetsKey(t *testing.T) {
	c := db.ConnectorsForRow{Kind: "cli", Hosts: []string{"https://a.test/v1/", "https://b.test"}}
	for at, want := range map[string]bool{"https://a.test:443/v1": true, "https://a.test:443/v1/x": true, "https://a.test:443/v10": false, "https://a.test:443/": false,
		"https://a.test:443/v1/..;/x": false, "https://a.test:443/v1/%252e%252e/x": false, "https://b.test:443/any": true, "https://c.test:443/v1": false} {
		to, _ := url.Parse(at)
		if getsKey(c, to) != want {
			t.Error(at, !want)
		}
	}
}

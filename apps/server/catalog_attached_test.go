package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"platform/db"
)

func checkAttached(t *testing.T, a *App, ana, bruno *tester) {
	ctx := t.Context()
	keep := func(content string) (one keptFile) {
		t.Helper()
		w := httptest.NewRecorder()
		if err := a.attach(w, httptest.NewRequest("POST", "/company/attached", bytes.NewReader([]byte(content))), db.User{ID: ana.id}); err != nil {
			t.Fatal(err)
		}
		json.Unmarshal(w.Body.Bytes(), &one)
		return one
	}
	save := func(want int, files map[string]string, attached map[string]keptFile) {
		t.Helper()
		ana.must(t, want, "POST", "/company/catalog", written("skill", "brand", map[string]any{"everyone": true, "files": files, "attached": attached}))
	}
	there := func(id int64) string {
		t.Helper()
		if err := a.envs.WriteCatalog(ctx, id); err != nil {
			t.Fatal(err)
		}
		content, _ := os.ReadFile(filepath.Join(a.envs.shared(id, "catalog"), "skills/brand/logo"))
		return string(content)
	}
	logo, other := keep("\x00logo"), keep("\x00other")
	save(400, nil, map[string]keptFile{"logo": {Hash: hashOf([]byte("never sent"))}})
	save(400, nil, map[string]keptFile{"../logo": logo})
	save(400, map[string]string{"logo": "x"}, map[string]keptFile{"logo": logo})
	save(400, map[string]string{"logo/a": "x"}, map[string]keptFile{"logo": logo})
	save(204, nil, map[string]keptFile{"logo": {Hash: logo.Hash, Size: 1}, "copy": logo})
	var size int64
	if err := a.pool.QueryRow(ctx, "select (attached->'logo'->>'size')::bigint from catalog_revisions order by id desc limit 1").Scan(&size); err != nil || size != logo.Size {
		t.Error("the size is the one that was said:", size, err)
	}
	if there(ana.id) != "\x00logo" || there(bruno.id) != "\x00logo" {
		t.Error("someone does not have the file")
	}

	// A text in its place must not change what the others have.
	save(204, map[string]string{"logo": "a text"}, map[string]keptFile{"copy": logo})
	if there(ana.id) != "a text" {
		t.Error("the text is not there")
	}
	if kept, _ := os.ReadFile(filepath.Join(a.envs.SharedDir, "attached", logo.Hash)); string(kept) != "\x00logo" {
		t.Errorf("the only copy changed: %q", kept)
	}
	if there(bruno.id) != "a text" {
		t.Error("the text is not there for the other")
	}

	// Names that look like ours for a moment, and the same text once as an attachment and once as a text.
	save(204, map[string]string{".next-logo/a": "x"}, map[string]keptFile{"logo": other, "copy": logo})
	save(204, map[string]string{".next-logo/a": "x"}, map[string]keptFile{"logo": logo})
	if there(ana.id) != "\x00logo" {
		t.Error("the new file is not there")
	}
	long := keep("a long text")
	save(204, nil, map[string]keptFile{"logo": long})
	there(ana.id)
	save(204, map[string]string{"logo": "a long text"}, map[string]keptFile{"copy": logo})
	if there(ana.id); linked(filepath.Join(a.envs.shared(ana.id, "catalog"), "skills/brand/logo")) {
		t.Error("a text is still an attachment")
	}

	// What nothing names goes after a day.
	keep("\x00never saved")
	if _, err := a.pool.Exec(ctx, "update attachments set used_at = now() - interval '2 days'"); err != nil {
		t.Fatal(err)
	}
	if err := a.q.ForgetAttachments(ctx); err != nil {
		t.Fatal(err)
	}
	left, err := a.q.AttachmentHashes(ctx)
	if err != nil || len(left) != 3 || slices.Contains(left, hashOf([]byte("\x00never saved"))) {
		t.Error("what is left:", left, err)
	}
	os.WriteFile(filepath.Join(a.envs.SharedDir, "attached", "gone"), nil, 0o600)
	if err := a.envs.tidyAttached(ctx); err != nil {
		t.Error(err)
	}
	if files, _ := os.ReadDir(filepath.Join(a.envs.SharedDir, "attached")); slices.ContainsFunc(files, func(f os.DirEntry) bool { return f.Name() == "gone" }) {
		t.Error("copies that are left:", files)
	}

	large := httptest.NewRequest("POST", "/company/attached", bytes.NewReader(make([]byte, maxFile+1)))
	if err := a.attach(httptest.NewRecorder(), large, db.User{ID: ana.id}); err != (problem{http.StatusRequestEntityTooLarge, "The file is over 20 MB."}) {
		t.Error("too large:", err)
	}
	if _, err := a.pool.Exec(ctx, "delete from catalog_items where slug = 'brand'"); err != nil {
		t.Fatal(err)
	}
}

// T3 Code reads its settings when it starts, so an assistant that an older Maloka started has to start again.
func checkOldSettings(t *testing.T, a *App, bruno *tester) {
	write := func() (again bool) {
		t.Helper()
		if err := a.envs.WriteCatalog(t.Context(), bruno.id); err != nil {
			t.Fatal(err)
		}
		return a.envs.of(bruno.id).stale.Swap(false)
	}
	write()
	if write() {
		t.Error("it starts again with the same settings")
	}
	if err := os.WriteFile(filepath.Join(a.envs.shared(bruno.id, "catalog"), "t3/policy.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !write() {
		t.Error("it goes on with the settings of before")
	}
}

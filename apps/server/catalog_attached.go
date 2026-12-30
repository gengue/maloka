package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"syscall"

	"platform/db"
)

// Attachments are the files of a skill or a bot that are not a text to read: a logo, a font, a template. A version names them by
// the hash of what is in them, and the web gets their content only when someone opens one.

const maxText = 256 << 10 // a longer text is an attachment too

const attachedList = "attached.json" // in a catalog, the hash of each attachment by its path

type keptFile struct {
	Hash string `json:"hash"`
	Size int64  `json:"size"`
}

func hashOf(content []byte) string {
	sum := sha256.Sum256(content)
	return hex.EncodeToString(sum[:])
}

// attach keeps a file for a version that is about to be saved.
func (a *App) attach(w http.ResponseWriter, r *http.Request, _ db.User) error {
	content, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFile))
	if err != nil {
		return problem{http.StatusRequestEntityTooLarge, "The file is over 20 MB."}
	}
	one := keptFile{hashOf(content), int64(len(content))}
	if err := a.q.AddAttachment(r.Context(), db.AddAttachmentParams{Hash: one.Hash, Content: content}); err != nil {
		return err
	}
	return reply(w, one)
}

// openAttached needs no more than the hash: only who may see the skill has it, or who has the file already.
func (a *App) openAttached(w http.ResponseWriter, r *http.Request, _ db.User) error {
	content, err := a.q.Attachment(r.Context(), r.PathValue("hash"))
	if err != nil {
		return err
	}
	return download(w, r.URL.Query().Get("name"), content)
}

// attachOthers keeps what a skill that was found has besides texts, as much as a skill can have.
func (a *App) attachOthers(ctx context.Context, s *Skill) error {
	s.Attached = map[string]keptFile{}
	left := maxFile
	for _, name := range slices.Sorted(maps.Keys(s.others)) {
		content := s.others[name]
		if len(content) > left {
			s.Skipped++
			continue
		}
		left -= len(content)
		one := keptFile{hashOf(content), int64(len(content))}
		if err := a.q.AddAttachment(ctx, db.AddAttachmentParams{Hash: one.Hash, Content: content}); err != nil {
			return err
		}
		s.Attached[name] = one
	}
	return nil
}

// useAttached checks that the attachments of a new version are there, and writes how large they really are.
func useAttached(ctx context.Context, q *db.Queries, named map[string]keptFile) error {
	if len(named) == 0 {
		return nil
	}
	hashes := []string{}
	for _, one := range named {
		hashes = append(hashes, one.Hash)
	}
	slices.Sort(hashes)
	there, err := q.UseAttachments(ctx, slices.Compact(hashes))
	if err != nil {
		return err
	}
	sizes, total := map[string]int64{}, int64(0)
	for _, one := range there {
		sizes[one.Hash] = one.Size
	}
	for name, one := range named {
		size, ok := sizes[one.Hash]
		if !ok {
			return problem{http.StatusBadRequest, "Add " + name + " again."}
		}
		named[name] = keptFile{one.Hash, size}
		total += size
	}
	if total > maxFile {
		return problem{http.StatusBadRequest, "The files are over 20 MB together."}
	}
	return nil
}

// placeAttached puts one where an environment sees it. All of them have the same copy.
func (e *Environments) placeAttached(ctx context.Context, hash, at string) error {
	e.attached.Lock()
	defer e.attached.Unlock()
	return link(filepath.Join(e.SharedDir, "attached", hash), at, func() ([]byte, error) { return e.q.Attachment(ctx, hash) })
}

// linked tells whether a file has other names.
func linked(path string) bool {
	info, err := os.Lstat(path)
	if err != nil {
		return false
	}
	is, ok := info.Sys().(*syscall.Stat_t)
	return ok && is.Nlink > 1
}

// tidyAttached removes the copies of those that are gone.
func (e *Environments) tidyAttached(ctx context.Context) error {
	e.attached.Lock()
	defer e.attached.Unlock()
	folder := filepath.Join(e.SharedDir, "attached")
	there, err := os.ReadDir(folder)
	if err != nil || len(there) == 0 {
		if errors.Is(err, os.ErrNotExist) {
			err = nil
		}
		return err
	}
	live, err := e.q.AttachmentHashes(ctx) // in order
	if err != nil {
		return err
	}
	for _, one := range there {
		if _, ok := slices.BinarySearch(live, one.Name()); !ok {
			err = errors.Join(err, os.Remove(filepath.Join(folder, one.Name())))
		}
	}
	return err
}

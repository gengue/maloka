package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"platform/db"
)

func isProgram(raw []byte) bool { return bytes.HasPrefix(raw, []byte{0x1f, 0x8b}) }

// eachFile reads an archive that an agent made. Hidden files stay out, as in a page.
func eachFile(raw []byte, do func(name string, mode fs.FileMode, content io.Reader) error) error {
	unzipped, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return errors.New("The folder could not be read.")
	}
	limited := &io.LimitedReader{R: unzipped, N: programSize}
	for archive, files := tar.NewReader(limited), 0; ; {
		h, err := archive.Next()
		if limited.N <= 0 {
			return errors.New("The app is larger than 200 MB.")
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return errors.New("The folder could not be read.")
		}
		name := path.Clean(h.Name)
		if h.Typeflag != tar.TypeReg || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") {
			continue
		}
		if !fs.ValidPath(name) || len(name) > 500 || strings.ContainsAny(name, "\\\x00") {
			return errors.New("A file has a name that is not valid.")
		}
		if files++; files > programFiles {
			return fmt.Errorf("An app can have up to %d files.", programFiles)
		}
		if err := do(name, h.FileInfo().Mode().Perm()&0o111|0o644, archive); err != nil {
			return err
		}
	}
}

func (p *Programs) unpack(ctx context.Context, row db.ProgramRow, version int32) error {
	to := p.folder(row.Program.ID, "code", strconv.Itoa(int(version)))
	if _, err := os.Stat(to); err == nil {
		return nil
	}
	file, err := p.q.PageFile(ctx, db.PageFileParams{ShareID: row.Program.ShareID, Version: version, Path: "app.tar.gz"})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	making, err := os.MkdirTemp(filepath.Dir(to), "new-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(making)
	err = eachFile(file.Content, func(name string, mode fs.FileMode, content io.Reader) error {
		at := filepath.Join(making, name)
		if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
			return err
		}
		out, err := os.OpenFile(at, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, content)
		return errors.Join(err, out.Close())
	})
	if err != nil {
		return err
	}
	if err := os.Chmod(making, 0o755); err != nil {
		return err
	}
	return os.Rename(making, to)
}

// ---- Versions ----

// use puts a version in place. The program is off meanwhile, because two versions must not write the same data, and if the
// new one does not work both the earlier version and the data as it was come back. "opened" is part of putting it in place.
func (p *Programs) use(ctx context.Context, id, account int64, version int32, opened func(ctx context.Context, q *db.Queries) error) error {
	return p.hold(ctx, id, account, func(ctx context.Context, row db.ProgramRow) error {
		if row.Program.Off {
			return errOff
		}
		if err := p.unpack(ctx, row, version); err != nil {
			return err
		}
		raw, err := os.ReadFile(p.folder(id, "code", strconv.Itoa(int(version)), "app.json"))
		if err != nil {
			return err
		}
		m, err := readManifest(raw)
		if err != nil {
			return problem{http.StatusBadRequest, err.Error()}
		}
		if err := p.stop(ctx, id); err != nil {
			return err
		}
		if err := p.finish(ctx, row); err != nil {
			return err
		}
		before, err := p.keepFirst(ctx, row, version, m, "before-update")
		if err != nil {
			return err
		}
		if err = p.run(ctx, row, version, m, true); err != nil {
			said := p.undo(ctx, row, before)
			if _, known := errors.AsType[problem](err); known {
				return err
			}
			return problem{http.StatusUnprocessableEntity, strings.TrimSpace("The app did not start. " + err.Error() + "\n" + said)}
		}
		if err = p.oneByOne(ctx, func(q *db.Queries) error { return p.open(ctx, q, row, version, m, opened) }); err != nil {
			p.undo(ctx, row, before)
			return err
		}
		env := p.of(id)
		env.ready, env.started, env.failed, env.tries = true, time.Now(), time.Time{}, 0
		env.inUse()()
		// Only the version in use needs its files outside of the database.
		old, _ := os.ReadDir(p.folder(id, "code"))
		for _, one := range old {
			if one.Name() != strconv.Itoa(int(version)) {
				os.RemoveAll(p.folder(id, "code", one.Name()))
			}
		}
		return nil
	})
}

// open writes down that a version is the one in use.
func (p *Programs) open(ctx context.Context, q *db.Queries, row db.ProgramRow, version int32, m manifest, opened func(ctx context.Context, q *db.Queries) error) error {
	id := row.Program.ID
	if n, err := q.OpenPageVersion(ctx, db.OpenPageVersionParams{ID: row.Program.ShareID, AccountID: row.AccountID, Version: version}); err != nil || n == 0 {
		return errors.Join(err, errors.New("the version is gone"))
	}
	if err := q.SetManifest(ctx, db.SetManifestParams{ID: id, Manifest: encode(m)}); err != nil {
		return err
	}
	if !mayHave(row.Program).AlwaysOn {
		if err := p.fitAlwaysOn(ctx, q, func(r db.ProgramsRow) bool { return r.Program.ID == id }); err != nil {
			return err
		}
	}
	if opened == nil {
		return nil
	}
	return opened(ctx, q)
}

// undo brings back the earlier version and its data after another one did not work, and gives what that one wrote.
func (p *Programs) undo(ctx context.Context, row db.ProgramRow, before dataBefore) string {
	// The new version may have used up the time there was.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	id := row.Program.ID
	said, _ := p.logs(ctx, row)
	err := p.stop(ctx, id)
	switch {
	case err != nil, before == uncopied: // never what was there and has no copy
	case before == copied && row.Version > 0:
		if err = p.choose(id, "before-update"); err == nil {
			err = p.putBack(ctx, row)
		}
	default:
		err = p.empty(ctx, id)
	}
	if err != nil {
		log.Printf("app %d: its data did not come back: %v", id, err)
	}
	return said
}

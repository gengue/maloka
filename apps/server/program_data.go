package main

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"platform/db"
	"platform/internal/docker"

	"github.com/jackc/pgx/v5"
)

var errHalfway = problem{http.StatusConflict, "Going back to a copy of the data did not finish. Choose a copy again, in the app's settings."}

// halfway is a file that is there while the data is changed for a copy. If that stops before the end, what is in the volume
// is only a part of it: the app does not run with that, and it does not take the place of a good copy.
func (p *Programs) halfway(id int64) string { return p.folder(id, "halfway") }

func (p *Programs) isHalfway(id int64) bool {
	_, err := os.Stat(p.halfway(id))
	return !errors.Is(err, os.ErrNotExist)
}

func (p *Programs) volume(id int64) string { return fmt.Sprintf("%s-data-%d", p.Prefix, id) }

// keep writes a copy of the data of a program that is off or paused. It says whether there was any.
func (p *Programs) keep(ctx context.Context, id int64, name string) (bool, error) {
	if p.isHalfway(id) {
		return false, errHalfway
	}
	data, err := p.envs.own.docker.Open(ctx, "GET", "/containers/"+p.name(id)+"/archive?path="+programData, nil)
	if docker.Missing(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer data.Close()
	to := p.folder(id, "copies", name+".tar.gz")
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return false, err
	}
	out, err := os.OpenFile(to+".new", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return false, err
	}
	zipped, _ := gzip.NewWriterLevel(out, gzip.BestSpeed)
	// Files with holes take little room on the disk, and all of it in a copy.
	n, err := io.Copy(zipped, io.LimitReader(data, 2*programSpace))
	if err == nil && n == 2*programSpace {
		err = problem{http.StatusConflict, "The app keeps too much data to make a copy of it."}
	}
	if err = errors.Join(err, zipped.Close(), out.Close()); err != nil {
		os.Remove(to + ".new")
		return false, err
	}
	return true, os.Rename(to+".new", to)
}

// keepFirst writes that copy before something changes the data. The data can be there without a container, as after a
// backup was restored: then it makes one of this version to read it with. It also says whether there was a volume at all.
func (p *Programs) keepFirst(ctx context.Context, row db.ProgramRow, version int32, m manifest, name string) (kept, had bool, err error) {
	id := row.Program.ID
	if had, err = p.envs.own.volumeExists(ctx, p.volume(id)); err != nil || !had {
		return false, false, err
	}
	if kept, err = p.keep(ctx, id, name); err != nil || kept {
		return kept, true, err
	}
	if err = p.create(ctx, row, version, m); err != nil {
		return false, true, err
	}
	if kept, err = p.keep(ctx, id, name); err == nil && !kept {
		// Only a container that is still there says that there is nothing to copy.
		err = p.envs.own.docker.Do(ctx, "GET", "/containers/"+p.name(id)+"/json", nil, nil)
	}
	return kept, true, err
}

// empty leaves a program that is off without data, and without its container.
func (p *Programs) empty(ctx context.Context, id int64) error {
	for _, thing := range []string{"/containers/" + p.name(id), "/volumes/" + p.volume(id)} {
		if err := p.envs.own.docker.Do(ctx, "DELETE", thing, nil, nil); err != nil && !docker.Missing(err) {
			return err
		}
	}
	return nil
}

// putBack changes the data of a program that is off for one of its copies.
func (p *Programs) putBack(ctx context.Context, row db.ProgramRow, name string) error {
	// Time of its own: stopped halfway, the data would be gone.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Minute)
	defer cancel()
	id := row.Program.ID
	from, err := os.Open(p.folder(id, "copies", name+".tar.gz"))
	if err != nil {
		return err
	}
	defer from.Close()
	if err := os.WriteFile(p.halfway(id), nil, 0o600); err != nil {
		return err
	}
	if err := p.empty(ctx, id); err != nil {
		return err
	}
	if err := p.create(ctx, row, row.Version, manifestOf(row.Program.Manifest)); err != nil {
		return err
	}
	if err := p.envs.own.docker.Do(ctx, "PUT", "/containers/"+p.name(id)+"/archive?copyUIDGID=1&path="+programHome, from, nil); err != nil {
		return err
	}
	return os.Remove(p.halfway(id))
}

type programCopy struct {
	Name string    `json:"name"`
	At   time.Time `json:"at"`
}

// copies are the ones there are, the newest first.
func (p *Programs) copies(id int64) []programCopy {
	list := []programCopy{}
	files, _ := os.ReadDir(p.folder(id, "copies"))
	for _, f := range files {
		name, ok := strings.CutSuffix(f.Name(), ".tar.gz")
		if info, err := f.Info(); ok && err == nil {
			list = append(list, programCopy{name, info.ModTime()})
		}
	}
	slices.SortFunc(list, func(a, b programCopy) int { return b.At.Compare(a.At) })
	return list
}

// unfinished is what there was before a restore, until it ends. The copy from before the last one is not touched until then,
// because it may be the one to go back to.
const unfinished = "unfinished-restore"

// restore goes back to a copy, and keeps what there was as one more. After one that did not finish, that is there already.
func (p *Programs) restore(ctx context.Context, id, account int64, name string) error {
	if !slices.ContainsFunc(p.copies(id), func(c programCopy) bool { return c.Name == name }) {
		return pgx.ErrNoRows
	}
	return p.hold(ctx, id, account, func(ctx context.Context, row db.ProgramRow) error {
		if err := p.stop(ctx, id); err != nil {
			return err
		}
		if !p.isHalfway(id) {
			if _, _, err := p.keepFirst(ctx, row, row.Version, manifestOf(row.Program.Manifest), unfinished); err != nil {
				return err
			}
		}
		if err := p.putBack(ctx, row, name); err != nil {
			return err
		}
		was := p.folder(id, "copies", unfinished+".tar.gz")
		if name == unfinished { // it is what there is now
			return os.Remove(was)
		}
		if err := os.Rename(was, p.folder(id, "copies", "before-restore.tar.gz")); !errors.Is(err, os.ErrNotExist) { // there may have been nothing
			return err
		}
		return nil
	})
}

// daily keeps a copy a day of what has been on, and the last few of them.
func (p *Programs) daily(ctx context.Context, id int64, on bool) error {
	days := slices.DeleteFunc(p.copies(id), func(c programCopy) bool { _, err := time.Parse(time.DateOnly, c.Name); return err != nil })
	if len(days) > 0 && time.Since(days[0].At) < 24*time.Hour {
		return nil
	}
	if on {
		// A copy of what is being written could not be used. Paused, it is as after a power cut, which SQLite recovers from.
		defer p.envs.own.unpause(p.name(id))
		if err := p.envs.own.docker.Do(ctx, "POST", "/containers/"+p.name(id)+"/pause", nil, nil); err != nil {
			return err
		}
	}
	if kept, err := p.keep(ctx, id, time.Now().UTC().Format(time.DateOnly)); err != nil || !kept {
		return err
	}
	for i, c := range days {
		if i >= programCopies-1 {
			os.Remove(p.folder(id, "copies", c.Name+".tar.gz"))
		}
	}
	return nil
}

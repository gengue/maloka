package main

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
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

// What a copy is put back with, next to the folder of the copies.
const (
	// The copy that is going to be the data. While it is there, what is in the volume is not good for anything else, and
	// whatever needs the data finishes that first, also the nightly copy, which has none of these files.
	halfway = "halfway.tar.gz"
	chosen  = "chosen.tar.gz" // the same, before anything was changed
	// What there was before a restore, until the volume is changed. Then it is "before-restore".
	replaced = "replaced"
	// One that could not be put back, if it is not among the others.
	unfinished = "unfinished-restore"
)

var errFinished = problem{http.StatusConflict, "The last restore had stopped halfway, and it has finished now. Look at the data, and restore another copy if you need it."}

func (p *Programs) isHalfway(id int64) bool {
	_, err := os.Stat(p.folder(id, halfway))
	return !errors.Is(err, os.ErrNotExist)
}

func (p *Programs) volume(id int64) string { return fmt.Sprintf("%s-data-%d", p.Prefix, id) }

// keep writes a copy of the data of a program that is off or paused. It says whether there was any.
func (p *Programs) keep(ctx context.Context, id int64, name string) (bool, error) {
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

// dataBefore is what there was before something changes the data of a program.
type dataBefore int

const (
	noVolume dataBefore = iota
	uncopied            // there is a volume, and nothing in it that could be copied
	copied
)

// keepFirst writes that copy before something changes the data. The data can be there without a container, as after a
// backup was restored: then it makes one of this version to read it with.
func (p *Programs) keepFirst(ctx context.Context, row db.ProgramRow, version int32, m manifest, name string) (dataBefore, error) {
	id := row.Program.ID
	if there, err := p.envs.own.volumeExists(ctx, p.volume(id)); err != nil || !there {
		return noVolume, err
	}
	if kept, err := p.keep(ctx, id, name); err != nil || kept {
		return copied, err
	}
	if err := p.create(ctx, row, version, m); err != nil {
		return uncopied, err
	}
	if kept, err := p.keep(ctx, id, name); err != nil || kept {
		return copied, err
	}
	// Only a container that is still there says that there is nothing to copy.
	return uncopied, p.envs.own.docker.Do(ctx, "GET", "/containers/"+p.name(id)+"/json", nil, nil)
}

// empty leaves a program that is off without data, and without its container.
func (p *Programs) empty(ctx context.Context, id int64) error {
	if err := p.envs.own.docker.Remove(ctx, "/containers/"+p.name(id)); err != nil {
		return err
	}
	return p.envs.own.removeVolume(ctx, p.volume(id))
}

// choose takes one of the copies, whatever happens to its name from now on.
func (p *Programs) choose(id int64, name string) error {
	os.Remove(p.folder(id, chosen))
	return os.Link(p.folder(id, "copies", name+".tar.gz"), p.folder(id, chosen))
}

// putBack changes the data of a program that is off for the copy that was chosen.
func (p *Programs) putBack(ctx context.Context, row db.ProgramRow) error {
	if err := os.Rename(p.folder(row.Program.ID, chosen), p.folder(row.Program.ID, halfway)); err != nil {
		return err
	}
	return p.finish(ctx, row)
}

// finish does what is left of putting a copy back, if there is anything. The program is off.
func (p *Programs) finish(ctx context.Context, row db.ProgramRow) error {
	id := row.Program.ID
	from, err := os.Open(p.folder(id, halfway))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer from.Close()
	if err := os.Rename(p.folder(id, "copies", replaced+".tar.gz"), p.folder(id, "copies", "before-restore.tar.gz")); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Minute)
	defer cancel()
	if err := p.empty(ctx, id); err != nil {
		return err
	}
	if err := p.create(ctx, row, row.Version, manifestOf(row.Program.Manifest)); err != nil {
		return err
	}
	if err := p.envs.own.docker.Do(ctx, "PUT", "/containers/"+p.name(id)+"/archive?copyUIDGID=1&path="+programHome, from, nil); err != nil {
		return err
	}
	return os.Remove(p.folder(id, halfway))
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
		if info, err := f.Info(); ok && err == nil && name != replaced {
			list = append(list, programCopy{name, info.ModTime()})
		}
	}
	slices.SortFunc(list, func(a, b programCopy) int { return b.At.Compare(a.At) })
	return list
}

// restore goes back to a copy, and keeps what there was as one more.
func (p *Programs) restore(ctx context.Context, id, account int64, name string) error {
	return p.hold(ctx, id, account, func(ctx context.Context, row db.ProgramRow) error {
		if !slices.ContainsFunc(p.copies(id), func(c programCopy) bool { return c.Name == name }) {
			return pgx.ErrNoRows
		}
		if err := p.stop(ctx, id); err != nil {
			return err
		}
		if err := p.choose(id, name); err != nil {
			return err
		}
		if p.isHalfway(id) {
			err := p.finish(ctx, row)
			if err == nil {
				return errFinished
			}
			log.Printf("app %d: another copy is put back, because this one was not: %v", id, err)
			if err := p.setAside(id); err != nil {
				return err
			}
		} else {
			if err := os.Remove(p.folder(id, "copies", replaced+".tar.gz")); err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			if _, err := p.keepFirst(ctx, row, row.Version, manifestOf(row.Program.Manifest), replaced); err != nil {
				return err
			}
		}
		return p.putBack(ctx, row)
	})
}

// setAside keeps the copy that could not be put back, if it is the only one of that moment.
func (p *Programs) setAside(id int64) error {
	it, err := os.Stat(p.folder(id, halfway))
	if err != nil {
		return err
	}
	for _, c := range p.copies(id) {
		if other, err := os.Stat(p.folder(id, "copies", c.Name+".tar.gz")); err == nil && os.SameFile(it, other) {
			return nil
		}
	}
	to := p.folder(id, "copies", unfinished+".tar.gz")
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return err
	}
	os.Remove(to + ".new")
	if err := os.Link(p.folder(id, halfway), to+".new"); err != nil {
		return err
	}
	return os.Rename(to+".new", to)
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

package main

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// A shelf is the folder that a server shares with the environments on it. On the platform's own server it is at hand;
// on another one, the worker there does what we ask.
type shelf interface {
	// prepare makes the folder where an environment leaves its tokens, without those of its last run.
	prepare(ctx context.Context, id int64) error
	token(ctx context.Context, id int64, name string) string
	remove(ctx context.Context, id int64) error
	state(ctx context.Context) (serverState, error)
}

type serverState struct {
	Memory room   `json:"memory"`
	Disk   room   `json:"disk"`
	CPUs   int    `json:"cpus"`
	Arch   string `json:"arch"`
	Self   string `json:"self"` // the container that is ours there
}

type localShelf struct {
	dir, self string
}

func (s localShelf) of(id int64, name string) string {
	return filepath.Join(s.dir, strconv.FormatInt(id, 10), name)
}

func (s localShelf) prepare(_ context.Context, id int64) error {
	handoff := s.of(id, "handoff")
	if err := os.MkdirAll(handoff, 0o700); err != nil {
		return err
	}
	if err := os.Chown(handoff, envUser, envUser); err != nil {
		return err
	}
	dir, err := os.OpenRoot(handoff)
	if err != nil {
		return err
	}
	defer dir.Close()
	for _, name := range []string{"token", "reads", "screen"} {
		dir.Remove(name)
	}
	return nil
}

// The person controls this folder, so a link in it must not lead to anyone else's.
func (s localShelf) token(_ context.Context, id int64, name string) string {
	dir, err := os.OpenRoot(s.of(id, "handoff"))
	if err != nil {
		return ""
	}
	defer dir.Close()
	info, err := dir.Lstat(name)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	file, err := dir.Open(name)
	if err != nil {
		return ""
	}
	defer file.Close()
	raw, _ := io.ReadAll(io.LimitReader(file, 4096))
	return strings.TrimSpace(string(raw))
}

func (s localShelf) remove(_ context.Context, id int64) error {
	return os.RemoveAll(filepath.Join(s.dir, strconv.FormatInt(id, 10)))
}

func (s localShelf) state(context.Context) (serverState, error) {
	return serverState{memory(), diskOf(s.dir), runtime.NumCPU(), runtime.GOARCH, s.self}, nil
}

// diskOf is the one with Docker's volumes: the shared folder is one of them.
func diskOf(dir string) room {
	var s syscall.Statfs_t
	if err := syscall.Statfs(dir, &s); err != nil {
		return room{}
	}
	return room{s.Bavail * uint64(s.Bsize), s.Blocks * uint64(s.Bsize)}
}

// remoteShelf asks the worker of another server.
type remoteShelf struct{ http *http.Client }

func (s remoteShelf) ask(ctx context.Context, method, path string, body io.Reader, out any) error {
	req, err := http.NewRequestWithContext(ctx, method, "http://worker"+path, body)
	if err != nil {
		return err
	}
	res, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		said, _ := io.ReadAll(io.LimitReader(res.Body, 300))
		return fmt.Errorf("the worker answered %d: %s", res.StatusCode, bytes.TrimSpace(said))
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(out)
}

func (s remoteShelf) prepare(ctx context.Context, id int64) error {
	return s.ask(ctx, "POST", "/handoff/"+itoa(id), nil, nil)
}

func (s remoteShelf) token(ctx context.Context, id int64, name string) string {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var token string
	s.ask(ctx, "GET", "/handoff/"+itoa(id)+"/"+name, nil, &token)
	return token
}

func (s remoteShelf) remove(ctx context.Context, id int64) error {
	return s.ask(ctx, "DELETE", "/people/"+itoa(id), nil, nil)
}

func (s remoteShelf) state(ctx context.Context) (now serverState, err error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return now, s.ask(ctx, "GET", "/state", nil, &now)
}

// ---- Folders that every server has the same ----

// paper is one file of such a folder. One with the same size and time is the same.
type paper struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
	Time int64  `json:"time"`
	Runs bool   `json:"runs"`
}

// send makes a folder on the other server equal to ours. Only what changed travels.
// ponytail: a program that an administrator uploaded is there once for each person who has it, where ours is one file with
// many names. Send its hash, and link it there, if that takes too much disk.
func (s remoteShelf) send(ctx context.Context, dir, folder string) error {
	root := filepath.Join(dir, folder)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}
	list := []paper{}
	err := filepath.WalkDir(root, func(at string, d fs.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		name, _ := filepath.Rel(root, at)
		list = append(list, paper{name, info.Size(), info.ModTime().UnixNano(), info.Mode()&0o111 != 0})
		return nil
	})
	if err != nil {
		return err
	}
	var missing []string
	where := "/files?folder=" + url.QueryEscape(folder)
	if err := s.ask(ctx, "POST", where, bytes.NewReader(encode(list)), &missing); err != nil || len(missing) == 0 {
		return err
	}
	ours, err := os.OpenRoot(root)
	if err != nil {
		return err
	}
	defer ours.Close()
	from, to := io.Pipe()
	defer from.Close()
	go func() {
		t := tar.NewWriter(to)
		var err error
		for _, name := range missing {
			if err = pack(t, ours, name); err != nil {
				break
			}
		}
		to.CloseWithError(errors.Join(err, t.Close()))
	}()
	return s.ask(ctx, "PUT", where, from, nil)
}

func pack(t *tar.Writer, from *os.Root, name string) error {
	file, err := from.Open(name)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if err := t.WriteHeader(&tar.Header{Format: tar.FormatPAX, Name: name, Size: info.Size(), Mode: int64(info.Mode().Perm()), ModTime: info.ModTime()}); err != nil {
		return err
	}
	_, err = io.Copy(t, file)
	return err
}

// compare takes away what is not in the list, and says what is missing or is another version.
func compare(root string, list []paper) ([]string, error) {
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, err
	}
	want := map[string]paper{}
	folders := map[string]bool{".": true}
	for _, one := range list {
		if !filepath.IsLocal(one.Path) {
			return nil, errors.New("not a name: " + one.Path)
		}
		want[one.Path] = one
		for dir := path.Dir(one.Path); !folders[dir]; dir = path.Dir(dir) {
			folders[dir] = true
		}
	}
	err := filepath.WalkDir(root, func(at string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		name, _ := filepath.Rel(root, at)
		if d.IsDir() {
			// Containers have these two in front of them, also when they are empty.
			if folders[name] || name == "profile.d" || name == "bin" {
				return nil
			}
			if err := os.RemoveAll(at); err != nil {
				return err
			}
			return filepath.SkipDir
		}
		one, ok := want[name]
		if !ok {
			return os.Remove(at)
		}
		if info, err := d.Info(); err == nil && d.Type().IsRegular() && info.Size() == one.Size && info.ModTime().UnixNano() == one.Time {
			delete(want, name)
		}
		return nil
	})
	missing := []string{}
	for name := range want {
		missing = append(missing, name)
	}
	return missing, err
}

// unwrap writes files where they were missing. In place, because a running OpenCode notices that, but not another file
// with the same name. Programs are changed whole: one may be starting right now.
func unwrap(root string, from io.Reader) error {
	for t := tar.NewReader(from); ; {
		head, err := t.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if !filepath.IsLocal(head.Name) || head.Typeflag != tar.TypeReg {
			return errors.New("not a file: " + head.Name)
		}
		at := filepath.Join(root, head.Name)
		if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
			return err
		}
		to, runs := at, head.Mode&0o111 != 0
		if runs {
			to = filepath.Join(filepath.Dir(at), ".next-"+filepath.Base(at))
		}
		file, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, fs.FileMode(head.Mode).Perm())
		if err != nil {
			return err
		}
		_, err = io.Copy(file, t)
		// The time goes last: a file cut short is another version, and is sent again.
		if err = errors.Join(err, file.Close()); err == nil {
			err = os.Chtimes(to, head.ModTime, head.ModTime)
		}
		if err == nil && runs {
			err = os.Rename(to, at)
		}
		if err != nil {
			return err
		}
	}
}

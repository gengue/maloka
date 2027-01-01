package main

import (
	"archive/tar"
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"text/template"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
)

// What every conversation starts from: the company's words and files, and who the person is.

const (
	maxFile   = 20 << 20
	maxFolder = 500 << 20
	// How long the next file of an upload can take.
	folderWait = 20 * time.Second

	// In the work folder, so that the web can open it like any other file. The dot keeps it out of the list.
	memoryFile = "/home/node/work/.memory.md"
)

// contextFor puts together the rules an environment starts with.
func contextFor(user db.User, members []db.MembersRow, texts []string, files bool) string {
	parts := texts
	if files {
		parts = append(parts, "The company's files are in /company. You can read them, not change them. Look there when a question is about the company.")
	}
	about := []string{"The person you work for:", "", "- Name: " + user.Name, "- Email: " + user.Email}
	if user.Profile != "" {
		about = append(about, "", user.Profile)
	}
	if user.About != "" {
		about = append(about, "", "In their own words:", "", user.About)
	}
	memory := "What you learned about them in earlier chats is in " + memoryFile + "; read it if you do not have it in front of you. " +
		"When you learn something lasting that will help in later chats (what they work on, how they like things, decisions, names), add it there in one short line, without asking. " +
		"Correct what is no longer true. Keep it under 40 lines: before you add to a longer one, join what belongs together and take out what is over. Never write passwords or keys in it."
	if user.Space {
		about = []string{"You are shared by a team, in a space called \"" + user.Name + "\". Each message starts with the name of who writes it. The team:", ""}
		for _, m := range members {
			about = append(about, "- "+cmp.Or(m.Name, m.Email)+" ("+m.Email+")")
		}
		if user.About != "" {
			about = append(about, "", "What the team says about this space:", "", user.About)
		}
	}
	return strings.Join(append(parts, strings.Join(about, "\n"), memory,
		// The web turns such links into something the person can open.
		"When you make a file for the person, link to it in your answer in Markdown, with its full path.",
		"Some work starts on its own: a scheduled task, or something that arrived. "+quietRule), "\n\n")
}

// ---- The company folder ----

func (a *App) companyFiles(w http.ResponseWriter, r *http.Request, _ db.User) error {
	files, err := a.q.CompanyFiles(r.Context())
	if err != nil {
		return err
	}
	return reply(w, files)
}

func filePath(r *http.Request) (string, error) {
	name := r.PathValue("path")
	if !fs.ValidPath(name) || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") || len(name) > 300 || strings.ContainsAny(name, "\\\x00\n\r") {
		return "", problem{http.StatusBadRequest, "The name is not valid."}
	}
	return name, nil
}

func (a *App) openCompanyFile(w http.ResponseWriter, r *http.Request, _ db.User) error {
	name, err := filePath(r)
	if err != nil {
		return err
	}
	file, err := a.q.CompanyFile(r.Context(), name)
	if err != nil {
		return err
	}
	w.Header().Set("X-Version", file.UpdatedAt.Format(time.RFC3339Nano))
	return download(w, name, file.Content)
}

func download(w http.ResponseWriter, name string, content []byte) error {
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(name)}))
	_, err := w.Write(content)
	return err
}

// saveCompanyFile keeps a file. Who edited one says which version they had, so that they do not undo what a colleague did meanwhile.
func (a *App) saveCompanyFile(w http.ResponseWriter, r *http.Request, user db.User) error {
	name, err := filePath(r)
	if err != nil {
		return err
	}
	content, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFile))
	if err != nil {
		return problem{http.StatusRequestEntityTooLarge, "The file is too large."}
	}
	version, action := r.URL.Query().Get("version"), "add file"
	had := time.Time{}
	if version != "" {
		action = "change file"
		if version != "none" { // the file is not there
			if had, err = time.Parse(time.RFC3339Nano, version); err != nil {
				return problem{http.StatusBadRequest, "The version is not valid."}
			}
		}
	}
	err = pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
		q := a.q.WithTx(tx)
		if err := q.LockCompanyFiles(r.Context()); err != nil {
			return err
		}
		files, err := q.CompanyFiles(r.Context())
		if err != nil {
			return err
		}
		size := int64(len(content))
		total := size
		for _, f := range files {
			if f.Path != name {
				total += f.Size
			}
			if strings.HasPrefix(f.Path, name+"/") || strings.HasPrefix(name, f.Path+"/") {
				return problem{http.StatusConflict, "That name is already in use."}
			}
		}
		if total > maxFolder {
			return problem{http.StatusRequestEntityTooLarge, "The folder is full."}
		}
		n := int64(1)
		switch version {
		case "":
			err = q.SaveCompanyFile(r.Context(), db.SaveCompanyFileParams{Path: name, Content: content, Size: size})
		case "none":
			n, err = q.AddCompanyFile(r.Context(), db.AddCompanyFileParams{Path: name, Content: content, Size: size})
		default:
			n, err = q.ChangeCompanyFile(r.Context(), db.ChangeCompanyFileParams{Path: name, Content: content, Size: size, UpdatedAt: had})
		}
		if err == nil && n == 0 {
			return problem{http.StatusConflict, "Someone changed this file meanwhile."}
		}
		return err
	})
	if err != nil {
		return err
	}
	if r.URL.Query().Has("more") { // others follow, and the last one brings them all to the assistants
		a.folderSoon.Reset(folderWait)
		return a.noted(w, r, user, action, name)
	}
	return a.folderChanged(w, r, user, action, name)
}

func (a *App) removeCompanyFile(w http.ResponseWriter, r *http.Request, user db.User) error {
	name, err := filePath(r)
	if err != nil {
		return err
	}
	if err := a.q.DeleteCompanyFile(r.Context(), name); err != nil {
		return err
	}
	return a.folderChanged(w, r, user, "remove file", name)
}

func (a *App) folderChanged(w http.ResponseWriter, r *http.Request, user db.User, action, name string) error {
	a.folderSoon.Stop()
	if err := a.bringFolder(r.Context()); err != nil {
		a.folderSoon.Reset(folderWait) // whoever sent it can be gone, and the files are there
		return err
	}
	return a.noted(w, r, user, action, name)
}

func (a *App) bringFolder(ctx context.Context) error {
	if err := a.envs.WriteCompany(ctx); err != nil {
		return err
	}
	return a.spread(ctx)
}

// newFolderSoon brings the files when the last one of an upload never came.
func (a *App) newFolderSoon() *time.Timer {
	t := time.AfterFunc(folderWait, func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
		defer cancel()
		if err := a.bringFolder(ctx); err != nil {
			log.Println("company files:", err)
			a.folderSoon.Reset(folderWait)
		}
	})
	t.Stop()
	return t
}

// WriteCompany makes the shared folder equal to what the database has.
func (e *Environments) WriteCompany(ctx context.Context) error {
	e.folder.Lock()
	defer e.folder.Unlock()
	root := filepath.Join(e.SharedDir, "company")
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}
	files, err := e.q.CompanyFiles(ctx)
	if err != nil {
		return err
	}
	want := map[string]db.CompanyFilesRow{}
	for _, f := range files {
		want[f.Path] = f
	}
	var old, folders []string
	err = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || p == root {
			return err
		}
		name, _ := filepath.Rel(root, p)
		if d.IsDir() {
			folders = append(folders, p)
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if f, ok := want[name]; ok && info.Size() == f.Size && info.ModTime().Equal(f.UpdatedAt.Truncate(time.Microsecond)) {
			delete(want, name)
		} else if !ok {
			old = append(old, p)
		}
		return nil
	})
	for _, p := range old {
		err = errors.Join(err, os.Remove(p))
	}
	for i := len(folders) - 1; i >= 0; i-- {
		os.Remove(folders[i]) // only works on empty ones
	}
	for name, f := range want {
		file, readErr := e.q.CompanyFile(ctx, name)
		if readErr != nil {
			return errors.Join(err, readErr)
		}
		p := filepath.Join(root, name)
		err = errors.Join(err, os.MkdirAll(filepath.Dir(p), 0o755), os.WriteFile(p, file.Content, 0o644), os.Chtimes(p, f.UpdatedAt, f.UpdatedAt.Truncate(time.Microsecond)))
	}
	for _, s := range e.connected() {
		if err := s.receives(ctx, e.SharedDir, "company"); err != nil { // it gets them later
			log.Printf("server %d: %v", s.id, err)
			s.behind.Store(true)
		}
	}
	return err
}

// ---- What the company's own system knows about a person ----

// Profile reads it from any HTTP address that answers in JSON, and only reads.
type Profile struct {
	URL, Body string // {email} stands for the person's address
	Headers   map[string]string
	Template  *template.Template
}

func newProfile(address, body, headers, text string) (*Profile, error) {
	if address == "" {
		return nil, nil
	}
	p := &Profile{URL: address, Body: body}
	if headers != "" {
		if err := json.Unmarshal([]byte(headers), &p.Headers); err != nil {
			return nil, fmt.Errorf("PROFILE_HEADERS: %w", err)
		}
	}
	var err error
	if p.Template, err = template.New("profile").Parse(text); err != nil {
		return nil, fmt.Errorf("PROFILE_TEMPLATE: %w", err)
	}
	return p, nil
}

// Read answers what the assistant may know about a person.
func (p *Profile) Read(ctx context.Context, email string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	method, body := "GET", ""
	if p.Body != "" {
		quoted, _ := json.Marshal(email)
		method, body = "POST", strings.ReplaceAll(p.Body, "{email}", strings.Trim(string(quoted), `"`))
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.ReplaceAll(p.URL, "{email}", url.QueryEscape(email)), strings.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	for name, value := range p.Headers {
		req.Header.Set(name, value)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("answered %d", res.StatusCode)
	}
	var data any
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&data); err != nil {
		return "", err
	}
	var out bytes.Buffer
	if err := p.Template.Execute(&out, data); err != nil {
		return "", err
	}
	text := strings.TrimSpace(strings.ReplaceAll(out.String(), "<no value>", "")) // what a template writes for a field that is not there
	text = strings.ToValidUTF8(text[:min(len(text), 20_000)], "")
	return text, nil
}

// learn brings a person's profile up to date after they sign in. If the system does not answer, the last one stays.
func (a *App) learn(user db.User) {
	if a.profile == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	text, err := a.profile.Read(ctx, user.Email)
	if err == nil && text != user.Profile {
		if err = a.q.SetProfile(ctx, db.SetProfileParams{ID: user.ID, Profile: text}); err == nil {
			err = a.envs.WriteCatalog(ctx, user.ID)
		}
	}
	if err != nil {
		log.Printf("profile of user %d: %v", user.ID, err)
	}
}

// learnAgain reads the records again from time to time, for those who stay signed in.
func (a *App) learnAgain(user db.User) {
	if a.profile == nil || user.Space {
		return
	}
	if due, err := a.q.DueForRecords(context.Background(), user.ID); err == nil && due > 0 {
		a.learn(user)
	}
}

// ---- What an account has done and made ----

func (a *App) ownUsage(w http.ResponseWriter, r *http.Request, user db.User) error {
	days, err := a.q.UsageOf(r.Context(), db.UsageOfParams{UserID: user.ID, Days: 30})
	if err != nil {
		return err
	}
	return reply(w, days)
}

// ownRoom says how much space the files take.
func (a *App) ownRoom(w http.ResponseWriter, r *http.Request, user db.User) error {
	used, total := a.envs.room(r.Context(), user.ID)
	return reply(w, map[string]int64{"used": used, "total": total})
}

// export gives everything in the work folder, as a tar.
func (a *App) export(w http.ResponseWriter, r *http.Request, user db.User) error {
	defer a.envs.Use(user.ID)()
	if _, _, err := a.envs.Start(r.Context(), user.ID, false); err != nil {
		return err
	}
	files, err := a.envs.on(user.ID).docker.Open(r.Context(), "GET", "/containers/"+a.envs.name(user.ID)+"/archive?path="+workFolder, nil)
	if err != nil {
		return err
	}
	defer files.Close()
	w.Header().Set("Content-Type", "application/x-tar")
	w.Header().Set("Content-Disposition", `attachment; filename="files.tar"`)
	_, err = io.Copy(w, files)
	if err != nil {
		log.Printf("export of user %d: %v", user.ID, err)
		panic(http.ErrAbortHandler) // half of the files must not look like all of them
	}
	return nil
}

const (
	workFolder = "/home/node/work"
	maxUpload  = 200 << 20
)

// upload puts a file in the work folder. If the name is taken, it replaces that file or gets a number.
func (a *App) upload(replaces bool) func(http.ResponseWriter, *http.Request, db.User) error {
	return func(w http.ResponseWriter, r *http.Request, user db.User) error {
		name, err := filePath(r)
		if err != nil {
			return err
		}
		if r.ContentLength < 0 || r.ContentLength > maxUpload {
			return problem{http.StatusRequestEntityTooLarge, "The file is too large."}
		}
		defer a.envs.Use(user.ID)()
		if _, _, err := a.startForAPI(r.Context(), user.ID); err != nil {
			return err
		}
		at := time.Now().Truncate(time.Second) // more does not fit in a tar
		if replaces {
			err = a.put(r.Context(), user.ID, name, at, r.ContentLength, r.Body)
		} else {
			name, err = a.add(r.Context(), user.ID, name, at, r.ContentLength, r.Body)
		}
		if err != nil {
			return err
		}
		if err := a.q.AddUpload(r.Context(), db.AddUploadParams{AccountID: user.ID, Path: path.Clean(name), ByID: person(r, user).ID, At: at}); err != nil {
			log.Println("upload:", err) // the file is there
		}
		return reply(w, name)
	}
}

// freeName gives the file $1 the name $2$3, or "$2 (2)$3" if something already has it, and says which. A link is never made
// over what is there, also when the assistant saves something at the same time.
const freeName = `mkdir -p -- "$(dirname -- "$2")" || exit 1
to=$2$3 n=1
until ln -T -- "$1" "$to"; do
  [ -e "$to" ] || [ -L "$to" ] || exit 1
  n=$((n + 1)) to="$2 ($n)$3"
done
rm -- "$1"
printf %s "$to"`

// add writes a file in the work folder of an environment that is on, never over another one, and says the name it got.
func (a *App) add(ctx context.Context, account int64, name string, at time.Time, size int64, content io.Reader) (string, error) {
	run := func(ctx context.Context, command ...string) ([]byte, error) {
		return a.envs.on(account).docker.Run(ctx, a.envs.name(account), workFolder, command...)
	}
	sent, ending := ".upload-"+rand.Text(), path.Ext(name)
	err := a.put(ctx, account, sent, at, size, content)
	var got []byte
	if err == nil {
		got, err = run(ctx, "sh", "-c", freeName, "sh", sent, strings.TrimSuffix(name, ending), ending)
	}
	if err != nil {
		// Also if the person closed the page halfway.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		run(ctx, "rm", "-f", "--", sent)
		return "", err
	}
	return string(got), nil
}

// put writes a file in the work folder of an environment that is on, and "at" is when it says it changed.
func (a *App) put(ctx context.Context, account int64, name string, at time.Time, size int64, content io.Reader) error {
	from, to := io.Pipe()
	defer from.Close()
	go func() {
		t := tar.NewWriter(to)
		var err error
		// Folders are named too, or Docker makes the missing ones as root and the assistant cannot change them.
		for i, letter := range name {
			if letter == '/' && err == nil {
				err = t.WriteHeader(&tar.Header{Typeflag: tar.TypeDir, Name: name[:i+1], Mode: 0o755, Uid: envUser, Gid: envUser, ModTime: at})
			}
		}
		if err == nil {
			err = t.WriteHeader(&tar.Header{Name: name, Size: size, Mode: 0o644, Uid: envUser, Gid: envUser, ModTime: at})
		}
		if err == nil {
			_, err = io.Copy(t, content)
		}
		to.CloseWithError(errors.Join(err, t.Close()))
	}()
	// Docker resolves links inside the container, so none of them leads outside of it.
	return a.envs.on(account).docker.Do(ctx, "PUT", "/containers/"+a.envs.name(account)+"/archive?copyUIDGID=1&path="+workFolder, from, nil)
}

// removeWork deletes a file or folder of the work folder.
func (a *App) removeWork(w http.ResponseWriter, r *http.Request, user db.User) error {
	name, err := filePath(r)
	if err != nil {
		return err
	}
	defer a.envs.Use(user.ID)()
	if _, _, err := a.envs.Start(r.Context(), user.ID, false); err != nil {
		return err
	}
	if found, err := a.runIn(r.Context(), user.ID, "find", "./"+name, "-name", projectMark, "-print", "-quit"); err == nil && len(found) > 0 {
		return problem{http.StatusConflict, "This is the folder of a project, or has one in it. Archive the project instead."}
	}
	if _, err := a.runIn(r.Context(), user.ID, "rm", "-r", "--", name); err != nil {
		log.Printf("files of user %d: %v", user.ID, err)
		return problem{http.StatusConflict, "The file could not be deleted."}
	}
	return reply(w, name)
}

package main

import (
	"archive/tar"
	"bytes"
	"cmp"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"platform/db"
	"platform/internal/docker"

	"github.com/jackc/pgx/v5/pgxpool"
)

// A copy of everything outside of this server, every night: the database, the shared folder, and the files of every
// assistant and app. restic encrypts it, and sends only what changed. See docs/operate/backups.md.

const (
	databaseFile = "/database.sql"
	copiesOf     = "--host=platform"   // the same everywhere: another server, with other names, can restore them
	pausedFor    = 2 * time.Minute     // at most, while the last changes of an environment are copied
	forgetAfter  = 30 * 24 * time.Hour // that something is gone from here, its copies go too
	checkEvery   = 7 * 24 * time.Hour
)

type Backups struct {
	*App
	now     chan struct{}
	working atomic.Bool
}

// backupState is kept in the settings.
type backupState struct {
	Last    time.Time `json:"last"`    // when the last good copy began
	Tried   time.Time `json:"tried"`   // when the last one began, good or not
	Checked time.Time `json:"checked"` // when the copies were last looked over
	Problem string    `json:"problem"` // of the last one
	Place   string    `json:"place"`   // which restic repository is ours
	// Since when something in the copies is no longer here.
	Gone map[string]time.Time `json:"gone"`
}

// resticVariables are those of restic and of the places where it can write.
func resticVariables(all []string) []string {
	var found []string
	values := map[string]string{}
	for _, one := range all {
		key, value, _ := strings.Cut(one, "=")
		if value != "" && slices.ContainsFunc([]string{"RESTIC_", "AWS_", "B2_", "AZURE_", "GOOGLE_PROJECT_ID"}, func(p string) bool { return strings.HasPrefix(key, p) }) {
			found = append(found, one)
			values[key] = value
		}
	}
	place := values["RESTIC_REPOSITORY"]
	if place == "" {
		return nil
	}
	if !slices.ContainsFunc([]string{"gs:", "s3:", "b2:", "azure:", "rest:"}, func(p string) bool { return strings.HasPrefix(place, p) }) {
		log.Fatal("RESTIC_REPOSITORY has to begin with gs:, s3:, b2:, azure: or rest:, somewhere outside of this server")
	}
	if values["RESTIC_PASSWORD"] == "" {
		log.Fatal("RESTIC_PASSWORD is missing: without it nobody can read the copies")
	}
	return found
}

// backupKey is the file of a Google service account. In base64 it fits in a variable.
func backupKey(text string) []byte {
	if text == "" {
		return nil // on one of Google's own servers none is needed
	}
	key, err := base64.StdEncoding.DecodeString(text)
	if err != nil || !json.Valid(key) {
		log.Fatal("GOOGLE_BACKUP_KEY has to be the JSON file of a service account, in base64")
	}
	return key
}

// Watch makes a copy every night, and when someone asks for it.
func (b *Backups) Watch(ctx context.Context) {
	if len(b.Restic) == 0 {
		return
	}
	zone, err := time.LoadLocation(b.TimeZone)
	if err != nil {
		log.Println("backup: TIME_ZONE:", err)
		zone = time.UTC
	}
	for {
		asked := false
		select {
		case <-ctx.Done():
			return
		case <-b.now:
			asked = true
		case <-time.After(time.Minute):
		}
		state, err := setting[backupState](ctx, b.q, "backup")
		if err != nil {
			log.Println("backup:", err)
			continue
		}
		if !asked && !state.due(time.Now().In(zone), b.BackupHour) {
			continue
		}
		b.working.Store(true)
		b.attempt(ctx, state)
		b.working.Store(false)
	}
}

// due says whether tonight's copy is missing. One that failed is tried again every hour.
func (s backupState) due(now time.Time, hour int) bool {
	night := time.Date(now.Year(), now.Month(), now.Day(), hour, 0, 0, 0, now.Location())
	if now.Before(night) {
		night = night.AddDate(0, 0, -1)
	}
	return s.Last.Before(night) && now.Sub(s.Tried) >= time.Hour
}

func (b *Backups) attempt(ctx context.Context, state backupState) {
	state.Tried = time.Now()
	err := b.backUp(ctx, &state)
	if ctx.Err() != nil {
		return // we are being turned off: it is tried again afterwards
	}
	before := state.Problem
	state.Problem = ""
	if err != nil {
		state.Problem = err.Error()
		log.Println("backup:", err)
	} else {
		state.Last = state.Tried
		log.Printf("backup done in %d s", int(time.Since(state.Tried).Seconds()))
	}
	if err := b.save(ctx, state); err != nil {
		log.Println("backup:", err)
		return
	}
	if before == "" && state.Problem != "" {
		b.tellAdministrators(ctx, "**The backup failed**\n\nIt is tried again every hour. The reason is in Admin, Server.")
	}
}

func (a *App) tellAdministrators(ctx context.Context, text string) {
	people, err := a.q.Administrators(ctx)
	if err != nil {
		log.Println("telling administrators:", err)
	}
	for _, p := range people {
		if err := a.tell(ctx, p, text); err != nil {
			log.Printf("telling person %d: %v", p.ID, err)
		}
	}
}

func (b *Backups) save(ctx context.Context, state backupState) error {
	return b.q.SetSetting(ctx, db.SetSettingParams{Key: "backup", Value: encode(state)})
}

func (b *Backups) backUp(ctx context.Context, state *backupState) error {
	r, err := b.envs.restic(ctx)
	if err != nil {
		return err
	}
	if err := b.claim(ctx, r, state); err != nil {
		return err
	}
	if _, err := r.run(ctx, nil, "restic", "unlock"); err != nil {
		return err
	}
	// Listed before the database is copied, so every folder in the copies belongs to someone who is in it.
	homes, err := b.homes(ctx)
	if err != nil {
		return err
	}
	// The database before the folders: whatever it speaks of is then in them.
	if _, err := r.run(ctx, nil, "restic", "backup", "--quiet", copiesOf, "--stdin-filename", databaseFile,
		"--stdin-from-command", "--", "sh", "-c", `exec pg_dump --no-owner "$DATABASE_URL"`); err != nil {
		return fmt.Errorf("the database: %w", err)
	}
	for tries := 1; ; tries++ {
		err := r.copy(ctx, b.SharedVolume, "/shared", false)
		if errors.Is(err, errUnread) && tries < 3 {
			continue // something went away while it was being read
		}
		if err != nil {
			return fmt.Errorf("the shared folder: %w", err)
		}
		break
	}
	here := map[string]bool{databaseFile: true, "/shared": true}
	var wrong []error
	for _, one := range homes {
		copied, err := b.copyHome(ctx, r, one)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil { // the others still get their copy
			wrong = append(wrong, fmt.Errorf("%s: %w", one.path, err))
		}
		here[one.path] = copied || err != nil
	}
	if len(wrong) > 0 {
		return errors.Join(wrong...)
	}
	return b.forget(ctx, r, state, here)
}

// claim makes sure that the copies in that place are of this installation, or that there are none.
func (b *Backups) claim(ctx context.Context, r *restic, state *backupState) error {
	place, err := r.place(ctx)
	var ended exited
	if errors.As(err, &ended) && ended.code == 10 { // there is nothing there yet
		if _, err := r.run(ctx, nil, "restic", "init"); err != nil {
			return err
		}
		place, err = r.place(ctx)
	}
	if err != nil || place == state.Place {
		return err
	}
	copies, err := r.copies(ctx)
	if err != nil {
		return err
	}
	if len(copies) > 0 {
		return errors.New("there are copies of another installation in that place: restore them, or use an empty place")
	}
	state.Place, state.Checked, state.Gone = place, time.Time{}, nil
	// Before the database is copied, so a restored one knows that these copies are its own.
	return b.save(ctx, *state)
}

type home struct {
	env                     *environment
	container, volume, path string
}

// homes are the files of every environment and app.
func (b *Backups) homes(ctx context.Context) ([]home, error) {
	var list []home
	for _, kind := range volumeKinds {
		ids, err := b.envs.volumes(ctx, kind.label)
		if err != nil {
			return nil, err
		}
		for _, id := range ids {
			one := home{b.envs.of(id), b.envs.name(id), kind.volume(b.Prefix, id), kind.path(id)}
			if kind.label == "data" {
				one.env, one.container = b.programs.of(id), b.programs.name(id)
			}
			list = append(list, one)
		}
	}
	return list, nil
}

// copyHome copies the files of an environment or app, and says whether they still exist. The first copy is only a draft, made
// while it can be used. The second has little left to do, and is made with it paused: T3 Code's database is only good if
// all of it is from the same moment.
func (b *Backups) copyHome(ctx context.Context, r *restic, one home) (bool, error) {
	// Asked just before, because Docker would make a volume that is missing.
	if exists, err := b.envs.volumeExists(ctx, one.volume); err != nil || !exists {
		return false, err
	}
	if err := r.copy(ctx, one.volume, one.path, true); err != nil && !errors.Is(err, errUnread) {
		return true, err
	}
	one.env.lock.Lock()
	defer one.env.lock.Unlock()
	if exists, err := b.envs.volumeExists(ctx, one.volume); err != nil || !exists {
		return false, err
	}
	var found struct{ State struct{ Running bool } }
	if err := b.envs.docker.Do(ctx, "GET", "/containers/"+one.container+"/json", nil, &found); err != nil && !docker.Missing(err) {
		return true, err
	}
	ctx, cancel := context.WithTimeout(ctx, pausedFor)
	defer cancel()
	if found.State.Running {
		defer b.envs.unpause(one.container)
		if err := b.envs.docker.Do(ctx, "POST", "/containers/"+one.container+"/pause", nil, nil); err != nil {
			return true, err
		}
	}
	err := r.copy(ctx, one.volume, one.path, false)
	if ctx.Err() == context.DeadlineExceeded {
		err = errors.New("too much changed while it was being copied")
	}
	return true, err
}

// unpause does not give up, or someone's assistant would stay frozen.
func (e *Environments) unpause(container string) {
	try := func() bool {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := e.docker.Do(ctx, "POST", "/containers/"+container+"/unpause", nil, nil)
		if refused, ok := err.(docker.Error); err == nil || ok && (refused.Status == http.StatusConflict || refused.Status == http.StatusNotFound) {
			return true // or it was not paused, or it is gone
		}
		log.Printf("%s stays paused: %v", container, err)
		return false
	}
	for range 3 {
		if try() {
			return
		}
		time.Sleep(time.Second)
	}
	go func() {
		for !try() {
			time.Sleep(10 * time.Second)
		}
	}()
}

// forget keeps one copy of each of the last 7 days, 4 weeks and 6 months. Of what is gone from here, none after some time.
func (b *Backups) forget(ctx context.Context, r *restic, state *backupState, here map[string]bool) error {
	const waitForLock = "--retry-lock=35m" // one that was cut short leaves its lock for half an hour
	if _, err := r.run(ctx, nil, "restic", "forget", waitForLock, "--quiet", copiesOf, "--tag", draft, "--unsafe-allow-remove-all"); err != nil {
		return err
	}
	if _, err := r.run(ctx, nil, "restic", "forget", waitForLock, "--quiet", copiesOf, "--group-by", "host,paths",
		"--keep-daily", "7", "--keep-weekly", "4", "--keep-monthly", "6"); err != nil {
		return err
	}
	copies, err := r.copies(ctx)
	if err != nil {
		return err
	}
	gone := map[string]time.Time{}
	for path := range latest(copies, time.Now()) {
		if here[path] {
			continue
		}
		if gone[path] = state.Gone[path]; gone[path].IsZero() {
			gone[path] = time.Now()
		}
		if time.Since(gone[path]) < forgetAfter {
			continue
		}
		if _, err := r.run(ctx, nil, "restic", "forget", waitForLock, "--quiet", copiesOf, "--path", path, "--unsafe-allow-remove-all"); err != nil {
			return err
		}
	}
	state.Gone = gone
	if time.Since(state.Checked) < checkEvery {
		return nil
	}
	if _, err := r.run(ctx, nil, "restic", "prune", waitForLock, "--quiet"); err != nil {
		return err
	}
	if _, err := r.run(ctx, nil, "restic", "check", waitForLock, "--quiet"); err != nil {
		return fmt.Errorf("the copies are damaged: %w", err)
	}
	state.Checked = time.Now()
	return nil
}

// tidy undoes what a copy leaves behind when the server is turned off in the middle.
func (b *Backups) tidy(ctx context.Context) error {
	if err := b.envs.removeAll(ctx, "backup"); err != nil {
		return err
	}
	for _, kind := range []string{"environment", "app"} {
		paused, err := b.envs.containers(ctx, map[string][]string{"label": {b.Prefix + "=" + kind}, "status": {"paused"}})
		if err != nil {
			return err
		}
		for _, name := range paused {
			b.envs.unpause(name)
		}
	}
	return nil
}

// ---- Bringing it back ----

func command(ctx context.Context, c Config, pool *pgxpool.Pool, args []string) error {
	if args[0] != "restore" || len(args) > 2 {
		return errors.New("the only command is: restore [day, like 2030-01-31]")
	}
	before := time.Now()
	if len(args) == 2 {
		zone, err := time.LoadLocation(c.TimeZone)
		if err != nil {
			return err
		}
		day, err := time.ParseInLocation(time.DateOnly, args[1], zone)
		if err != nil {
			return errors.New("the day has to be like 2030-01-31")
		}
		before = day.AddDate(0, 0, 1)
	}
	return newEnvironments(c, db.New(pool)).restore(ctx, pool, before)
}

// restore brings back the last copy before a moment, on an installation where nobody has signed in.
func (e *Environments) restore(ctx context.Context, pool *pgxpool.Pool, before time.Time) error {
	if len(e.Restic) == 0 {
		return errors.New("RESTIC_REPOSITORY is not set")
	}
	var others, people int
	if err := pool.QueryRow(ctx, "select count(distinct client_addr) from pg_stat_activity where datname = current_database() and client_addr is distinct from inet_client_addr() and client_addr is not null").Scan(&others); err != nil {
		return err
	}
	if others > 0 {
		return errors.New("the platform is on: stop it first")
	}
	var made bool
	if err := pool.QueryRow(ctx, "select to_regclass('public.users') is not null").Scan(&made); err != nil {
		return err
	}
	if made {
		if err := pool.QueryRow(ctx, "select count(*) from users").Scan(&people); err != nil {
			return err
		}
	}
	if people > 0 {
		return errors.New("this installation has people already, and restoring would delete what they have. Do it on an empty one")
	}
	r, err := e.restic(ctx)
	if err != nil {
		return err
	}
	if _, err := r.place(ctx); err != nil {
		return err
	}
	copies, err := r.copies(ctx)
	if err != nil {
		return err
	}
	found := latest(copies, before)
	database, ok := found[databaseFile]
	if !ok {
		return errors.New("there is no copy from before that day")
	}
	log.Println("restoring the copy of", database.Time.Local().Format(time.DateTime))
	for _, kind := range []string{"environment", "app"} { // nobody's, as there are no people
		if err := e.removeAll(ctx, kind); err != nil {
			return err
		}
	}
	paths := []string{}
	for path := range found {
		paths = append(paths, path)
	}
	slices.Sort(paths)
	for _, path := range paths {
		volume, label := e.volumeAt(path)
		if volume == "" {
			continue
		}
		if label != "" {
			if err := e.docker.Do(ctx, "POST", "/volumes/create", map[string]any{"Name": volume, "Labels": map[string]string{e.Prefix: label}}, nil); err != nil {
				return err
			}
		}
		if age := database.Time.Sub(found[path].Time); age > 0 {
			log.Printf("%s (its last copy is %d hours older: it failed since then, or its owner had deleted it)", path, int(age.Hours())+1)
		} else {
			log.Println(path)
		}
		// Deleting the rest matters: a newer journal beside an older database would damage it.
		if _, err := r.run(ctx, []any{volumeMount(volume, path, false)}, "restic", "restore", found[path].ID, "--quiet", "--target", "/", "--include", path, "--delete"); err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
	}
	log.Println("the database")
	// The last, so that whatever fails before can be tried again. In a file first, so half of it is never used.
	if _, err := r.run(ctx, nil, "sh", "-c", `restic dump "$0" `+databaseFile+` > /tmp/database.sql &&
		psql -q "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -o /dev/null -c "set client_min_messages = warning; drop schema public cascade; create schema public" -f /tmp/database.sql`, database.ID); err != nil {
		return err
	}
	log.Println("done: start the platform")
	return nil
}

// ---- What is copied ----

type volumeKind struct{ label, folder string }

var volumeKinds = []volumeKind{{"home", "/homes/"}, {"data", "/data/"}}

func (k volumeKind) path(id int64) string { return k.folder + strconv.FormatInt(id, 10) }
func (k volumeKind) volume(prefix string, id int64) string {
	return fmt.Sprintf("%s-%s-%d", prefix, k.label, id)
}

// volumeAt says which volume goes where in the copies, and its label if it is someone's.
func (e *Environments) volumeAt(path string) (volume, label string) {
	if path == "/shared" {
		return e.SharedVolume, ""
	}
	for _, kind := range volumeKinds {
		if rest, ok := strings.CutPrefix(path, kind.folder); ok {
			if id, err := strconv.ParseInt(rest, 10, 64); err == nil {
				return kind.volume(e.Prefix, id), kind.label
			}
		}
	}
	return "", ""
}

func (e *Environments) volumes(ctx context.Context, label string) ([]int64, error) {
	var list struct{ Volumes []struct{ Name string } }
	err := e.docker.Do(ctx, "GET", "/volumes?filters="+url.QueryEscape(string(encode(map[string][]string{"label": {e.Prefix + "=" + label}}))), nil, &list)
	var ids []int64
	for _, one := range list.Volumes {
		if id, err := strconv.ParseInt(one.Name[strings.LastIndex(one.Name, "-")+1:], 10, 64); err == nil {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids, err
}

func (e *Environments) volumeExists(ctx context.Context, name string) (bool, error) {
	err := e.docker.Do(ctx, "GET", "/volumes/"+name, nil, nil)
	if docker.Missing(err) {
		return false, nil
	}
	return err == nil, err
}

func (e *Environments) containers(ctx context.Context, filters map[string][]string) ([]string, error) {
	var list []struct{ ID string }
	err := e.docker.Do(ctx, "GET", "/containers/json?all=1&filters="+url.QueryEscape(string(encode(filters))), nil, &list)
	var ids []string
	for _, one := range list {
		ids = append(ids, one.ID)
	}
	return ids, err
}

// removeAll takes away the containers of a kind. What they keep is in volumes.
func (e *Environments) removeAll(ctx context.Context, kind string) error {
	list, err := e.containers(ctx, map[string][]string{"label": {e.Prefix + "=" + kind}})
	for _, id := range list {
		if err := e.docker.Do(ctx, "DELETE", "/containers/"+id+"?force=1", nil, nil); err != nil && !docker.Missing(err) {
			return err
		}
	}
	return err
}

// ---- restic ----

// restic runs in a container of its own for each step, from our image: only a new container can mount someone's volume.
type restic struct {
	*Environments
	image string
}

func (e *Environments) restic(ctx context.Context) (*restic, error) {
	var self struct{ Image string }
	err := e.docker.Do(ctx, "GET", "/containers/"+e.self+"/json", nil, &self)
	return &restic{e, self.Image}, err
}

type exited struct {
	code int
	said string
}

func (e exited) Error() string { return cmp.Or(e.said, fmt.Sprintf("restic ended with %d", e.code)) }

func volumeMount(volume, target string, readOnly bool) map[string]any {
	return map[string]any{"Type": "volume", "Source": volume, "Target": target, "ReadOnly": readOnly, "VolumeOptions": map[string]any{"NoCopy": true}}
}

func (r *restic) run(ctx context.Context, mounts []any, command ...string) (string, error) {
	var made struct{ ID string }
	cache := volumeMount(r.Prefix+"-backup-cache", "/cache", false)
	cache["VolumeOptions"] = map[string]any{"Labels": map[string]string{r.Prefix: "cache"}}
	env := append([]string{"DATABASE_URL=" + r.DatabaseURL, "RESTIC_CACHE_DIR=/cache"}, r.Restic...)
	if r.GoogleKey != nil {
		env = append(env, "GOOGLE_APPLICATION_CREDENTIALS=/google.json")
	}
	if err := r.docker.Do(ctx, "POST", "/containers/create", map[string]any{
		"Image": r.image, "Entrypoint": command, "Labels": map[string]string{r.Prefix: "backup"},
		"Env": env,
		"HostConfig": map[string]any{
			"Mounts": append([]any{cache}, mounts...),
			// It reaches the database and the way out as we do.
			"NetworkMode": "container:" + r.self, "CpuShares": 128, "SecurityOpt": []string{"no-new-privileges:true"},
			"LogConfig": map[string]any{"Type": "json-file"},
		},
	}, &made); err != nil {
		return "", err
	}
	defer r.docker.Do(context.WithoutCancel(ctx), "DELETE", "/containers/"+made.ID+"?force=1", nil, nil)
	if r.GoogleKey != nil {
		if err := r.docker.Do(ctx, "PUT", "/containers/"+made.ID+"/archive?path=/", tarred("google.json", r.GoogleKey), nil); err != nil {
			return "", err
		}
	}
	if err := r.docker.Do(ctx, "POST", "/containers/"+made.ID+"/start", nil, nil); err != nil {
		return "", err
	}
	var ended struct{ StatusCode int }
	if err := r.docker.Do(ctx, "POST", "/containers/"+made.ID+"/wait", nil, &ended); err != nil {
		return "", err
	}
	logs, err := r.docker.Open(ctx, "GET", "/containers/"+made.ID+"/logs?stdout=1&stderr=1", nil)
	if err != nil {
		return "", err
	}
	defer logs.Close()
	var out, wrong bytes.Buffer
	if err := docker.Split(logs, &out, &wrong); err != nil {
		return "", err
	}
	if ended.StatusCode != 0 {
		return "", exited{ended.StatusCode, r.clean(wrong.String())}
	}
	return out.String(), nil
}

// tarred is one file, only for root, as Docker takes them.
func tarred(name string, content []byte) *bytes.Buffer {
	var out bytes.Buffer
	t := tar.NewWriter(&out) // writing to memory does not fail
	t.WriteHeader(&tar.Header{Name: name, Size: int64(len(content)), Mode: 0o600})
	t.Write(content)
	t.Close()
	return &out
}

var credentials = regexp.MustCompile(`//[^/@\s]+@`)

// clean makes what restic says fit to be shown: short, and without keys.
func (r *restic) clean(said string) string {
	for _, one := range r.Restic {
		key, value, _ := strings.Cut(one, "=")
		if len(value) > 3 && (strings.Contains(key, "PASSWORD") || strings.Contains(key, "KEY") || strings.Contains(key, "TOKEN") || strings.Contains(key, "SAS")) {
			said = strings.ReplaceAll(said, value, "...")
		}
	}
	said = strings.TrimSpace(credentials.ReplaceAllString(said, "//"))
	return strings.ToValidUTF8(said[max(0, len(said)-500):], "")
}

// draft marks a copy of files that were in use. It is only restored if there is no other.
const draft = "draft"

var errUnread = errors.New("some files could not be read")

// copy makes a copy of a volume.
func (r *restic) copy(ctx context.Context, volume, path string, inUse bool) error {
	command := []string{"restic", "backup", "--quiet", copiesOf,
		"--exclude", "/homes/*/.cache", "--exclude", "/shared/*/handoff", "--exclude", "/shared/apps/*/copies",
		"--exclude", "/shared/tools", "--exclude", "/shared/*/catalog/programs"} // the database has these
	if inUse {
		command = append(command, "--tag", draft)
	}
	_, err := r.run(ctx, []any{volumeMount(volume, path, true)}, append(command, path)...)
	var ended exited
	if errors.As(err, &ended) && ended.code == 3 {
		return errUnread // restic names them, and nobody else should read those names
	}
	return err
}

type snapshot struct {
	ID    string    `json:"id"`
	Time  time.Time `json:"time"`
	Paths []string  `json:"paths"`
	Tags  []string  `json:"tags"`
}

// place says which repository this is.
func (r *restic) place(ctx context.Context) (string, error) {
	// restic goes on trying for a quarter of an hour, also when the bucket does not exist.
	asked, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	out, err := r.run(asked, nil, "restic", "cat", "config", "--quiet")
	if asked.Err() == context.DeadlineExceeded {
		return "", errors.New("the place for the copies does not answer: check its address, that the bucket exists, and its keys")
	}
	if err != nil {
		return "", err
	}
	var config struct{ ID string }
	return config.ID, json.Unmarshal([]byte(out), &config)
}

func (r *restic) copies(ctx context.Context) ([]snapshot, error) {
	out, err := r.run(ctx, nil, "restic", "snapshots", "--json", copiesOf)
	if err != nil {
		return nil, err
	}
	var list []snapshot
	return list, json.Unmarshal([]byte(out), &list)
}

// latest is the last copy of each path before a moment. A draft only counts if there is nothing better.
func latest(copies []snapshot, before time.Time) map[string]snapshot {
	last := map[string]snapshot{}
	for _, one := range copies {
		if len(one.Paths) != 1 || !one.Time.Before(before) {
			continue
		}
		path := one.Paths[0]
		old, found := last[path]
		if better := slices.Contains(old.Tags, draft) && !slices.Contains(one.Tags, draft); !found || better ||
			one.Time.After(old.Time) && slices.Contains(old.Tags, draft) == slices.Contains(one.Tags, draft) {
			last[path] = one
		}
	}
	return last
}

// ---- For administrators ----

func (a *App) server(w http.ResponseWriter, r *http.Request, _ db.User) error {
	on, err := a.envs.Running(r.Context())
	if err != nil {
		return err
	}
	state, err := setting[backupState](r.Context(), a.q, "backup")
	if err != nil {
		return err
	}
	sizes, err := a.envs.sizes(r.Context())
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"memory": a.envs.memory(), "disk": a.disk(), "running": len(on), "sizes": sizes, "full": a.envs.fullOnes(),
		"backup": map[string]any{"on": len(a.Restic) > 0, "working": a.backups.working.Load(), "last": state.Last, "problem": state.Problem}})
}

func (a *App) backUpNow(w http.ResponseWriter, r *http.Request, actor db.User) error {
	if len(a.Restic) == 0 {
		return problem{http.StatusConflict, "There is no place for the copies yet."}
	}
	select {
	case a.backups.now <- struct{}{}:
	default: // one is waiting already
	}
	return a.noted(w, r, actor, "backup", "")
}

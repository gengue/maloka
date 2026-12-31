package main

import (
	"archive/tar"
	"bytes"
	"cmp"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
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
	Problem string    `json:"problem"` // of the last one
	copiesState
	Others map[int64]*copiesState `json:"others"` // each other server has a place of its own
}

type copiesState struct {
	Place   string    `json:"place"`   // which restic repository is ours
	Checked time.Time `json:"checked"` // when the copies were last looked over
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
			b.working.Store(true) // from now, or it looks idle while the settings are read
		case <-time.After(time.Minute):
		}
		state, err := setting[backupState](ctx, b.q, "backup")
		if err != nil {
			log.Println("backup:", err)
			b.working.Store(false)
			continue
		}
		if !asked && !state.dueAgain(time.Now().In(zone), b.BackupHour) {
			continue
		}
		b.working.Store(true)
		b.attempt(ctx, state)
		b.working.Store(false)
	}
}

// night is when the last copy had to begin.
func night(now time.Time, hour int) time.Time {
	begins := time.Date(now.Year(), now.Month(), now.Day(), hour, 0, 0, 0, now.Location())
	if now.Before(begins) {
		begins = begins.AddDate(0, 0, -1)
	}
	return begins
}

// due says whether tonight's copy is missing. One that failed is tried again every hour.
func (s backupState) due(now time.Time, hour int) bool {
	return s.Last.Before(night(now, hour)) && now.Sub(s.Tried) >= time.Hour
}

// dueAgain is due with longer and longer waits in one night, because each try pauses every environment.
func (s backupState) dueAgain(now time.Time, hour int) bool {
	return s.due(now, hour) && now.Sub(s.Tried) >= s.Tried.Sub(night(now, hour))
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
		b.tellAdministrators(ctx, "**The backup failed**\n\nIt is tried again by itself, less and less often until the next night. The reason is in Admin, Server.")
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
	b.envs.still.Lock()
	defer b.envs.still.Unlock()
	r, err := b.open(ctx, state, b.envs.own, ownServer, &state.copiesState)
	if err != nil {
		return err
	}
	// Listed before the database is copied, so every folder in the copies belongs to someone who is in it.
	apps, err := b.appData(ctx)
	if err != nil {
		return err
	}
	servers, err := b.q.Servers(ctx)
	if err != nil {
		return err
	}
	var wrong []error
	homes := map[int64][]home{}
	places := map[int64]*restic{ownServer: r}
	if state.Others == nil {
		state.Others = map[int64]*copiesState{}
	}
	for _, one := range servers {
		s := b.envs.server(one.ID)
		people, err := b.q.PeopleOn(ctx, &one.ID)
		if err != nil {
			return err
		}
		if len(people) == 0 {
			continue
		}
		if !s.isReady() {
			wrong = append(wrong, fmt.Errorf("%s does not answer", one.Name))
			continue
		}
		if homes[s.id], err = b.homes(ctx, s); err == nil && s != b.envs.own {
			// Before the database is copied, so a restored one knows that these copies are its own.
			places[s.id], err = b.openOther(ctx, state, s, s.id)
		}
		if err != nil {
			delete(places, s.id)
			wrong = append(wrong, fmt.Errorf("%s: %w", one.Name, err))
		}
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
	wrong = append(wrong, b.copyHomes(ctx, r, &state.copiesState, append(homes[ownServer], apps...), here))
	// ponytail: one server after another. At the same time, if a night becomes too short.
	for _, one := range servers {
		if one.ID == ownServer || places[one.ID] == nil {
			continue
		}
		if err := b.copyHomes(ctx, places[one.ID], state.Others[one.ID], homes[one.ID], map[string]bool{}); err != nil {
			wrong = append(wrong, fmt.Errorf("%s: %w", one.Name, err))
		}
	}
	// Where nobody is left the copies still have to go in time, also if there is no such server any more.
	for id, its := range state.Others {
		people, err := b.q.PeopleOn(ctx, &id)
		if err == nil && len(people) == 0 {
			var r *restic
			if r, err = b.openOther(ctx, state, b.envs.own, id); err == nil {
				err = b.forget(ctx, r, its, map[string]bool{})
			}
		}
		if err != nil {
			wrong = append(wrong, fmt.Errorf("the copies of server %d: %w", id, err))
		}
	}
	return errors.Join(wrong...)
}

// openOther opens the copies of another server, there or on our own.
func (b *Backups) openOther(ctx context.Context, state *backupState, on *Server, of int64) (*restic, error) {
	if state.Others[of] == nil {
		state.Others[of] = &copiesState{}
	}
	return b.open(ctx, state, on, of, state.Others[of])
}

// open is the place for the copies of a server, ready to be written.
func (b *Backups) open(ctx context.Context, state *backupState, on *Server, of int64, its *copiesState) (*restic, error) {
	r, err := b.envs.restic(ctx, on, of)
	if err != nil {
		return nil, err
	}
	if err := b.claim(ctx, r, state, its); err != nil {
		return nil, err
	}
	_, err = r.run(ctx, nil, "restic", "unlock")
	return r, err
}

// copyHomes goes on when one fails: the others still get their copy.
func (b *Backups) copyHomes(ctx context.Context, r *restic, its *copiesState, homes []home, here map[string]bool) error {
	var wrong []error
	for _, one := range homes {
		copied, err := b.copyHome(ctx, r, one)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			wrong = append(wrong, fmt.Errorf("%s: %w", one.path, err))
		}
		here[one.path] = copied || err != nil
	}
	if len(wrong) > 0 {
		return errors.Join(wrong...)
	}
	return b.forget(ctx, r, its, here)
}

// claim makes sure that the copies in that place are of this installation, or that there are none.
func (b *Backups) claim(ctx context.Context, r *restic, state *backupState, its *copiesState) error {
	place, err := r.place(ctx)
	var ended exited
	if errors.As(err, &ended) && ended.code == 10 { // there is nothing there yet
		if _, err := r.run(ctx, nil, "restic", "init"); err != nil {
			return err
		}
		place, err = r.place(ctx)
	}
	if err != nil || place == its.Place {
		return err
	}
	copies, err := r.copies(ctx)
	if err != nil {
		return err
	}
	if len(copies) > 0 {
		return errors.New("there are copies of another installation in that place: restore them, or use an empty place")
	}
	its.Place, its.Checked, its.Gone = place, time.Time{}, nil
	// Before the database is copied, so a restored one knows that these copies are its own.
	return b.save(ctx, *state)
}

type home struct {
	env                     *environment
	container, volume, path string
	moved                   func() bool
	whole                   func(context.Context) error // finishes a restore that stopped halfway, with the lock of env
}

// appData is the data of every app. While one is restored it has no volume for a moment, so the volumes do not say which.
func (b *Backups) appData(ctx context.Context) ([]home, error) {
	rows, err := b.q.Programs(ctx)
	var list []home
	for _, r := range rows {
		list = append(list, b.homeOf(b.envs.own, volumeKinds[1], r.Program.ID))
	}
	return list, err
}

// homes are the files of every environment on a server.
func (b *Backups) homes(ctx context.Context, s *Server) ([]home, error) {
	ids, err := s.volumes(ctx, b.Prefix, volumeKinds[0].label)
	if err != nil {
		return nil, err
	}
	var list []home
	for _, id := range ids {
		one := b.homeOf(s, volumeKinds[0], id)
		if !one.moved() { // the old files of someone who moved are not theirs any more
			list = append(list, one)
		}
	}
	return list, nil
}

// isThere is asked just before, because Docker would make a volume that is missing.
func (h home) isThere(ctx context.Context, s *Server) (bool, error) {
	h.env.lock.Lock()
	defer h.env.lock.Unlock()
	if err := h.whole(ctx); err != nil {
		return false, err
	}
	return s.volumeExists(ctx, h.volume)
}

func (b *Backups) homeOf(s *Server, kind volumeKind, id int64) home {
	volume, path := kind.volume(b.Prefix, id), kind.path(id)
	if kind.label == "data" {
		return home{b.programs.of(id), b.programs.name(id), volume, path, func() bool { return false }, func(ctx context.Context) error {
			if !b.programs.isHalfway(id) {
				return nil
			}
			row, err := b.q.Program(ctx, db.ProgramParams{ID: &id})
			if err != nil {
				return err
			}
			return b.programs.finish(ctx, row)
		}}
	}
	return home{b.envs.of(id), b.envs.name(id), volume, path, func() bool { return b.envs.on(id) != s }, func(context.Context) error { return nil }}
}

// copyHome copies the files of an environment or app, and says whether they still exist. The first copy is only a draft, made
// while it can be used. The second has little left to do, and is made with it paused: T3 Code's database is only good if
// all of it is from the same moment.
func (b *Backups) copyHome(ctx context.Context, r *restic, one home) (bool, error) {
	if exists, err := one.isThere(ctx, r.s); err != nil || !exists {
		return err != nil, err
	}
	if err := r.copy(ctx, one.volume, one.path, true); err != nil && !errors.Is(err, errUnread) {
		return true, err
	}
	one.env.lock.Lock()
	defer one.env.lock.Unlock()
	if err := one.whole(ctx); err != nil {
		return true, err
	}
	r.s.copying.Lock()
	defer r.s.copying.Unlock()
	if one.moved() {
		return false, nil
	}
	if exists, err := r.s.volumeExists(ctx, one.volume); err != nil || !exists {
		return false, err
	}
	var found struct{ State struct{ Running bool } }
	if err := r.s.docker.Do(ctx, "GET", "/containers/"+one.container+"/json", nil, &found); err != nil && !docker.Missing(err) {
		return true, err
	}
	ctx, cancel := context.WithTimeout(ctx, pausedFor)
	defer cancel()
	if found.State.Running {
		defer r.s.unpause(one.container)
		if err := r.s.docker.Do(ctx, "POST", "/containers/"+one.container+"/pause", nil, nil); err != nil {
			return true, err
		}
	}
	err := r.copy(ctx, one.volume, one.path, false)
	if ctx.Err() == context.DeadlineExceeded {
		err = errors.New("too much changed while it was being copied")
	}
	return true, err
}

// unpause does not give up, or someone's assistant would stay frozen. If the server connects again meanwhile, tidyServer
// does it, after it stops what still reads their files.
func (s *Server) unpause(container string) {
	link := s.linked()
	try := func() bool {
		if s.linked() != link {
			return true
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := s.docker.Do(ctx, "POST", "/containers/"+container+"/unpause", nil, nil)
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
func (b *Backups) forget(ctx context.Context, r *restic, state *copiesState, here map[string]bool) error {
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

// tidyServer undoes what a copy leaves behind when it is cut short, because we or the server were turned off.
func (e *Environments) tidyServer(ctx context.Context, s *Server) error {
	s.copying.Lock()
	defer s.copying.Unlock()
	for _, kind := range []string{"backup", "move"} {
		if err := s.removeAll(ctx, e.Prefix+"="+kind); err != nil {
			return err
		}
	}
	for _, kind := range []string{"environment", "app"} {
		paused, err := s.containers(ctx, map[string][]string{"label": {e.Prefix + "=" + kind}, "status": {"paused"}})
		if err != nil {
			return err
		}
		for _, name := range paused {
			s.unpause(name)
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
	r, err := e.restic(ctx, e.own, ownServer)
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
		if err := e.own.removeAll(ctx, e.Prefix+"="+kind); err != nil {
			return err
		}
	}
	for _, path := range slices.Sorted(maps.Keys(found)) {
		volume, label := e.volumeAt(path)
		if volume == "" {
			continue
		}
		if label != "" {
			if err := e.own.makeVolume(ctx, volume, map[string]string{e.Prefix: label}); err != nil {
				return err
			}
		}
		if age := database.Time.Sub(found[path].Time); age > 0 {
			log.Printf("%s (its last copy is %d hours older: it failed since then, or its owner had deleted it)", path, int(age.Hours())+1)
		} else {
			log.Println(path)
		}
		if err := r.restore(ctx, found[path].ID, volume, path); err != nil {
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

func (s *Server) volumes(ctx context.Context, prefix, label string) ([]int64, error) {
	var list struct{ Volumes []struct{ Name string } }
	err := s.docker.Do(ctx, "GET", "/volumes?filters="+url.QueryEscape(string(encode(map[string][]string{"label": {prefix + "=" + label}}))), nil, &list)
	var ids []int64
	for _, one := range list.Volumes {
		if id, err := strconv.ParseInt(one.Name[strings.LastIndex(one.Name, "-")+1:], 10, 64); err == nil {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids, err
}

func (s *Server) volumeExists(ctx context.Context, name string) (bool, error) {
	err := s.docker.Do(ctx, "GET", "/volumes/"+name, nil, nil)
	if docker.Missing(err) {
		return false, nil
	}
	return err == nil, err
}

func (s *Server) containers(ctx context.Context, filters map[string][]string) ([]string, error) {
	var list []struct{ ID string }
	err := s.docker.Do(ctx, "GET", "/containers/json?all=1&filters="+url.QueryEscape(string(encode(filters))), nil, &list)
	var ids []string
	for _, one := range list {
		ids = append(ids, one.ID)
	}
	return ids, err
}

// removeAll takes away the containers with a label. What they keep is in volumes.
func (s *Server) removeAll(ctx context.Context, label string) error {
	list, err := s.containers(ctx, map[string][]string{"label": {label}})
	for _, id := range list {
		if err := s.docker.Do(ctx, "DELETE", "/containers/"+id+"?force=1", nil, nil); err != nil && !docker.Missing(err) {
			return err
		}
	}
	return err
}

// ---- restic ----

// restic runs in a container of its own for each step, from our image: only a new container can mount someone's volume.
type restic struct {
	*Environments
	s     *Server // where it runs, because the volume is there
	vars  []string
	image string
}

// restic opens the copies of one server on another, or on itself.
func (e *Environments) restic(ctx context.Context, on *Server, of int64) (*restic, error) {
	var self struct{ Image string }
	err := on.docker.Do(ctx, "GET", "/containers/"+on.self()+"/json", nil, &self)
	return &restic{e, on, copiesPlace(e.Restic, of), self.Image}, err
}

// copiesPlace gives each other server a place and a password of its own, made from ours. Whoever has the main ones can open
// them all, and a server can only read its own.
func copiesPlace(ours []string, server int64) []string {
	if server == ownServer {
		return ours
	}
	name := "server-" + strconv.FormatInt(server, 10)
	vars := slices.Clone(ours)
	for i, one := range vars {
		switch key, value, _ := strings.Cut(one, "="); key {
		case "RESTIC_REPOSITORY":
			kind, rest, _ := strings.Cut(value, ":")
			if slices.Contains([]string{"gs", "b2", "azure"}, kind) && !strings.Contains(rest, ":") {
				value += ":" // a bucket, and then a folder in it
			} else if !strings.HasSuffix(value, "/") && !strings.HasSuffix(value, ":") {
				value += "/"
			}
			vars[i] = key + "=" + value + name
		case "RESTIC_PASSWORD":
			mac := hmac.New(sha256.New, []byte(value))
			mac.Write([]byte("copies:" + name))
			vars[i] = key + "=" + hex.EncodeToString(mac.Sum(nil))
		}
	}
	return vars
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
	env := append([]string{"RESTIC_CACHE_DIR=/cache"}, r.vars...)
	if r.s == r.own { // no other server has anything to do with the database
		env = append(env, "DATABASE_URL="+r.DatabaseURL)
	}
	if r.GoogleKey != nil {
		env = append(env, "GOOGLE_APPLICATION_CREDENTIALS=/google.json")
	}
	if err := r.s.docker.Do(ctx, "POST", "/containers/create", map[string]any{
		"Image": r.image, "Entrypoint": command, "Labels": map[string]string{r.Prefix: "backup"},
		"Env": env,
		"HostConfig": map[string]any{
			"Mounts": append([]any{cache}, mounts...),
			// It reaches the database and the way out as we do.
			"NetworkMode": "container:" + r.s.self(), "CpuShares": 128, "SecurityOpt": []string{"no-new-privileges:true"},
			"LogConfig": map[string]any{"Type": "json-file"},
		},
	}, &made); err != nil {
		return "", err
	}
	defer r.s.docker.Do(context.WithoutCancel(ctx), "DELETE", "/containers/"+made.ID+"?force=1", nil, nil)
	if r.GoogleKey != nil {
		if err := r.s.docker.Do(ctx, "PUT", "/containers/"+made.ID+"/archive?path=/", tarred("google.json", r.GoogleKey), nil); err != nil {
			return "", err
		}
	}
	if err := r.s.docker.Do(ctx, "POST", "/containers/"+made.ID+"/start", nil, nil); err != nil {
		return "", err
	}
	var ended struct{ StatusCode int }
	if err := r.s.docker.Do(ctx, "POST", "/containers/"+made.ID+"/wait", nil, &ended); err != nil {
		return "", err
	}
	logs, err := r.s.docker.Open(ctx, "GET", "/containers/"+made.ID+"/logs?stdout=1&stderr=1", nil)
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
	for _, one := range r.vars {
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

// restore puts a copy in a volume. Deleting the rest matters: a newer journal beside an older database would damage it.
func (r *restic) restore(ctx context.Context, id, volume, path string) error {
	_, err := r.run(ctx, []any{volumeMount(volume, path, false)}, "restic", "restore", id, "--quiet", "--target", "/", "--include", path, "--delete")
	return err
}

// notCopied is what the copies leave out. The database has the last two. A restore of an app's data that is not finished ends
// before the data is copied, and its file would undo what was written since then.
var notCopied = []string{"/homes/*/.cache", "/homes/*/.npm/_cacache", "/homes/*/.codex/.tmp/plugins", "/homes/*/.codex/.tmp/plugins-*", "/shared/*/handoff", "/shared/apps/*/copies", "/shared/apps/*/*.tar.gz", "/shared/tools", "/shared/*/catalog/programs"}

func (r *restic) copy(ctx context.Context, volume, path string, inUse bool) error {
	command := []string{"restic", "backup", "--quiet", copiesOf}
	for _, one := range notCopied {
		command = append(command, "--exclude", one)
	}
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
	now := a.envs.own.now(r.Context())
	sizes, err := a.envs.sizes(r.Context())
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"memory": now.Memory, "disk": now.Disk, "running": len(on), "sizes": sizes, "full": a.envs.fullOnes(),
		"backup": map[string]any{"on": len(a.Restic) > 0, "working": a.backups.working.Load() || len(a.backups.now) > 0, "last": state.Last, "problem": state.Problem}})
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

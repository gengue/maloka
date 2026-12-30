package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	_ "embed"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// A program is what is behind an app that an assistant published. An agent wrote it and colleagues open it, so it gets a
// container with nothing of anyone's in it: its files to read, a volume of its own, and a network where only we are.
// It has a pass of its own, which is worth what its owner allowed and nothing else.

const (
	programPort    = 8000
	programHome    = "/home/node"
	programData    = programHome + "/data"
	programLayout  = "1"       // raise it when create changes
	programFiles   = 5000      // in one version
	programSize    = 200 << 20 // of one version, unpacked
	programSpace   = 1 << 30   // of what one app keeps
	programsEach   = 20        // that one account may have
	programCopies  = 7         // daily ones
	programSettled = 10 * time.Minute
	addressesInUse = 4096 // of 8192: accounts count from the first, programs back from the last
)

// programWaits is how long an app that is always on stays off after it failed or crashed, by how often in a row.
// Once it has been on for programSettled, that is forgotten.
var programWaits = [...]time.Duration{0, time.Minute, 2 * time.Minute, 4 * time.Minute, 5 * time.Minute}

//go:embed apps.md
var programRules string

var hostRule = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$`)

// Programs runs them. What it knows of one while it is on is the same as of an environment.
type Programs struct {
	*App
	mu       sync.Mutex
	all      map[int64]*environment
	starting sync.Mutex // held while one takes a place
}

func (p *Programs) of(id int64) *environment {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.all[id] == nil {
		p.all[id] = &environment{id: id, last: time.Now()}
	}
	return p.all[id]
}

func (p *Programs) name(id int64) string { return fmt.Sprintf("%s-app-%d", p.Prefix, id) }
func (p *Programs) slot(id int64) int64  { return 2*addressesInUse - id }
func (p *Programs) folder(id int64, more ...string) string {
	return filepath.Join(append([]string{p.SharedDir, "apps", itoa(id)}, more...)...)
}
func (p *Programs) address(id int64) string {
	return net.JoinHostPort(p.envs.address(p.slot(id), 3), strconv.Itoa(programPort))
}

// programPass is worth something only while the app has the same owner.
func (a *App) programPass(row db.ProgramRow) string {
	return "app" + itoa(row.Program.ID) + "." + a.mac("program:"+row.Program.ShareID+":"+itoa(row.AccountID))
}

// programBy says which program a pass is of, if it still may run.
func (a *App) programBy(ctx context.Context, pass string) (db.ProgramRow, bool) {
	number, _, _ := strings.Cut(strings.TrimPrefix(pass, "app"), ".")
	id, err := strconv.ParseInt(number, 10, 64)
	if err != nil {
		return db.ProgramRow{}, false
	}
	if ctx.Value(fromServer{}) != nil { // apps are all here
		return db.ProgramRow{}, false
	}
	row, err := a.q.Program(ctx, db.ProgramParams{ID: &id})
	return row, err == nil && hmac.Equal([]byte(pass), []byte(a.programPass(row))) && !row.Gone && !row.Program.Off
}

// ---- Turning it on and off ----

var errOff = problem{http.StatusServiceUnavailable, "This app is turned off."}

// Start gives a program's address, turning it on if needed.
func (p *Programs) Start(ctx context.Context, id int64) (string, error) {
	env := p.of(id)
	env.lock.Lock()
	defer env.lock.Unlock()
	if env.ready {
		return p.address(id), nil
	}
	if time.Since(env.failed) < 10*time.Second { // everyone who waits would try again, one after the other
		return "", errors.New("it did not start a moment ago")
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 90*time.Second)
	defer cancel()
	row, err := p.q.Program(ctx, db.ProgramParams{ID: &id})
	if err != nil {
		return "", err
	}
	if row.Program.Off || row.Gone || row.Version == 0 {
		return "", errOff
	}
	if err := p.run(ctx, row, row.Version, manifestOf(row.Program.Manifest), false); err != nil {
		env.failed = time.Now()
		return "", err
	}
	env.ready, env.started = true, time.Now()
	env.inUse()()
	return p.address(id), nil
}

// hold does something to a program while nothing else happens to it, if it still belongs to the account.
func (p *Programs) hold(ctx context.Context, id, account int64, do func(ctx context.Context, row db.ProgramRow) error) error {
	env := p.of(id)
	env.lock.Lock()
	defer env.lock.Unlock()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Minute)
	defer cancel()
	row, err := p.q.Program(ctx, db.ProgramParams{ID: &id})
	if err != nil {
		return err
	}
	if row.AccountID != account {
		return pgx.ErrNoRows
	}
	return do(ctx, row)
}

// stop turns a program off. What it keeps stays in its volume.
func (p *Programs) stop(ctx context.Context, id int64) error {
	env := p.of(id)
	env.ready, env.started = false, time.Time{}
	err := p.envs.own.docker.Do(ctx, "POST", "/containers/"+p.name(id)+"/stop?t=5", nil, nil)
	if docker.Missing(err) {
		return nil
	}
	return err
}

// providerChanged turns off the apps that use AI, which only learn at the start which model there is. The next visit starts them.
func (p *Programs) providerChanged(ctx context.Context) error {
	on, err := p.envs.running(ctx, p.envs.own, "app")
	if err != nil {
		return err
	}
	rows, err := p.q.Programs(ctx)
	if err != nil {
		return err
	}
	for _, r := range rows {
		if id := r.Program.ID; on[id] && mayHave(r.Program).AI {
			env := p.of(id)
			env.lock.Lock()
			err = errors.Join(err, p.stop(ctx, id))
			env.lock.Unlock()
		}
	}
	return err
}

// run starts one version and waits until it answers. With "strict" its first page has to work too.
func (p *Programs) run(ctx context.Context, row db.ProgramRow, version int32, m manifest, strict bool) error {
	id := row.Program.ID
	if err := p.finish(ctx, row); err != nil {
		return err
	}
	started := time.Now()
	err := func() error {
		p.starting.Lock() // or several would take the same free place
		defer p.starting.Unlock()
		if err := p.makeRoom(ctx, id); err != nil {
			return err
		}
		if err := p.create(ctx, row, version, m); err != nil {
			return err
		}
		return p.envs.own.docker.Do(ctx, "POST", "/containers/"+p.name(id)+"/start", nil, nil)
	}()
	if err != nil {
		return err
	}
	err = p.answers(ctx, row, strict)
	if err != nil {
		p.stop(ctx, id)
		return err
	}
	log.Printf("app %d on in %d ms", id, time.Since(started).Milliseconds())
	return nil
}

func (p *Programs) answers(ctx context.Context, row db.ProgramRow, strict bool) error {
	id := row.Program.ID
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	for try := 1; ; try++ {
		if c, err := (&net.Dialer{Timeout: time.Second}).DialContext(ctx, "tcp", p.address(id)); err == nil {
			c.Close()
			break
		}
		if ctx.Err() != nil {
			return errors.New("Nothing answered on $PORT, at 0.0.0.0, in 30 seconds.")
		}
		if try%5 == 0 {
			var found struct{ State struct{ Running bool } }
			if err := p.envs.own.docker.Do(ctx, "GET", "/containers/"+p.name(id)+"/json", nil, &found); err == nil && !found.State.Running {
				return errors.New("It ended right after it started.")
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !strict {
		return nil
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "http://"+p.address(id)+"/", nil)
	if err != nil {
		return err
	}
	introduce(req.Header, row.OwnerEmail, row.Owner)
	res, err := t3.Transport.RoundTrip(req)
	if err != nil {
		return errors.New("Its first page did not answer.")
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return fmt.Errorf("Its first page answers %d.", res.StatusCode)
	}
	return nil
}

// makeRoom keeps how many are on within what the server is given for them: the one unused for longest goes off.
func (p *Programs) makeRoom(ctx context.Context, id int64) error {
	on, err := p.envs.running(ctx, p.envs.own, "app")
	if err != nil || on[id] || len(on) < p.AppsOn {
		return err
	}
	rows, err := p.q.Programs(ctx)
	if err != nil {
		return err
	}
	for _, r := range rows {
		if mayHave(r.Program).AlwaysOn {
			delete(on, r.Program.ID)
		}
	}
	for len(on) > 0 {
		var longest int64
		for other := range on {
			if longest == 0 || p.of(other).idleFor() > p.of(longest).idleFor() {
				longest = other
			}
		}
		env := p.of(longest)
		// Never wait for another one's turn while holding one's own.
		if env.idleFor() > 0 && env.lock.TryLock() {
			err := p.stop(ctx, longest)
			env.lock.Unlock()
			return err
		}
		delete(on, longest)
	}
	return problem{http.StatusServiceUnavailable, "Too many apps are in use. Try again in a while."}
}

// create leaves a stopped container of this version, making it again only if something changed.
func (p *Programs) create(ctx context.Context, row db.ProgramRow, version int32, m manifest) error {
	id, d := row.Program.ID, p.envs.own.docker
	if err := p.unpack(ctx, row, version); err != nil {
		return err
	}
	if err := p.envs.connectTo(ctx, p.envs.own, p.name(id), "app", p.slot(id)); err != nil {
		return err
	}
	models, err := p.envs.AllModels(ctx)
	if err != nil {
		return err
	}
	tag := strings.Join([]string{programLayout, p.Images[0], p.Runtime, strconv.Itoa(int(version)), m.Start, first(models), p.programPass(row)}, "|")
	var found struct {
		State  struct{ Running bool }
		Config struct{ Labels map[string]string }
	}
	err = d.Do(ctx, "GET", "/containers/"+p.name(id)+"/json", nil, &found)
	if err != nil && !docker.Missing(err) {
		return err
	}
	if err == nil {
		if found.State.Running {
			if err := p.stop(ctx, id); err != nil {
				return err
			}
		}
		if found.Config.Labels[p.Prefix+".tag"] == tag {
			return nil
		}
		if err := d.Do(ctx, "DELETE", "/containers/"+p.name(id), nil, nil); err != nil {
			return err
		}
	}
	pass := p.programPass(row)
	proxy := "http://app:" + pass + "@platform:8091"
	host := map[string]any{
		"CapDrop": []string{"ALL"}, "SecurityOpt": []string{"no-new-privileges:true"}, "Init": true, "ReadonlyRootfs": true,
		"Memory": 512 << 20, "MemorySwap": 512 << 20, "NanoCpus": 1_000_000_000, "PidsLimit": 128,
		"Tmpfs":       map[string]string{"/tmp": "size=64m,mode=1777"},
		"Ulimits":     []any{map[string]any{"Name": "fsize", "Soft": programSpace, "Hard": programSpace}},
		"LogConfig":   map[string]any{"Type": "json-file", "Config": map[string]string{"max-size": "1m", "max-file": "2"}},
		"NetworkMode": p.name(id), "ExtraHosts": []string{"platform:" + p.envs.address(p.slot(id), 2)},
		"Mounts": []any{
			// The image's own folder gives the new volume its owner, so the program can write in it.
			map[string]any{"Type": "volume", "Source": p.volume(id), "Target": programHome, "VolumeOptions": map[string]any{"Labels": map[string]string{p.Prefix: "data"}}},
			map[string]any{"Type": "volume", "Source": p.SharedVolume, "Target": "/app", "ReadOnly": true,
				"VolumeOptions": map[string]any{"Subpath": fmt.Sprintf("apps/%d/code/%d", id, version), "NoCopy": true}},
		},
	}
	if p.Runtime != "" {
		host["Runtime"] = p.Runtime
	}
	return d.Do(ctx, "POST", "/containers/create?name="+p.name(id), map[string]any{
		"Image": p.Images[0], "Hostname": "app", "User": strconv.Itoa(envUser), "WorkingDir": "/app", "HostConfig": host,
		"Entrypoint": []string{}, "Cmd": []string{"sh", "-c", "mkdir -p " + programData + ` && exec sh -c "$0"`, m.Start},
		"Env": []string{"PORT=" + strconv.Itoa(programPort), "DATA_DIR=" + programData, "HOME=" + programHome, "TZ=" + p.TimeZone, "NODE_ENV=production",
			"PLATFORM_URL=http://platform:8090", "PLATFORM_KEY=" + pass, "AI_MODEL=" + first(models),
			"HTTP_PROXY=" + proxy, "HTTPS_PROXY=" + proxy, "http_proxy=" + proxy, "https_proxy=" + proxy,
			"NO_PROXY=platform,localhost,127.0.0.1", "no_proxy=platform,localhost,127.0.0.1", "NODE_USE_ENV_PROXY=1"},
		"Labels": map[string]string{p.Prefix: "app", p.Prefix + ".tag": tag},
		"NetworkingConfig": map[string]any{"EndpointsConfig": map[string]any{
			p.name(id): map[string]any{"IPAMConfig": map[string]string{"IPv4Address": p.envs.address(p.slot(id), 3)}}}},
	}, nil)
}

// logs are the last lines that it wrote.
func (p *Programs) logs(ctx context.Context, row db.ProgramRow) (string, error) {
	said, err := p.envs.own.docker.Open(ctx, "GET", "/containers/"+p.name(row.Program.ID)+"/logs?stdout=1&stderr=1&tail=100", nil)
	if err != nil {
		return "", err
	}
	defer said.Close()
	var out bytes.Buffer
	if err := docker.Split(said, &out, &out); err != nil {
		return "", err
	}
	text := strings.ReplaceAll(out.String(), p.programPass(row), "...")
	return strings.ToValidUTF8(text[max(0, len(text)-8000):], ""), nil
}

// Delete removes a program with everything it kept, and its link.
func (p *Programs) Delete(ctx context.Context, id, account int64) error {
	return p.hold(ctx, id, account, p.remove)
}

func (p *Programs) remove(ctx context.Context, row db.ProgramRow) error {
	id := row.Program.ID
	if err := p.stop(ctx, id); err != nil {
		return err
	}
	if err := p.empty(ctx, id); err != nil {
		return err
	}
	d := p.envs.own.docker
	d.Do(ctx, "POST", "/networks/"+p.name(id)+"/disconnect", map[string]any{"Container": p.envs.own.self(), "Force": true}, nil)
	if err := d.Do(ctx, "DELETE", "/networks/"+p.name(id), nil, nil); err != nil && !docker.Missing(err) {
		return err
	}
	if err := os.RemoveAll(p.folder(id)); err != nil {
		return err
	}
	env := p.of(id)
	env.failed, env.tries = time.Time{}, 0 // the next one with this number is another
	_, err := p.q.Unshare(ctx, db.UnshareParams{ID: row.Program.ShareID, AccountID: row.AccountID})
	return err
}

// forget removes a program whose first version did not start: nobody sees it, and it would count as one of the account's.
func (p *Programs) forget(ctx context.Context, id, account int64, page db.PublishAppRow) error {
	err := p.hold(ctx, id, account, func(ctx context.Context, row db.ProgramRow) error {
		versions, err := p.q.PageVersions(ctx, page.ID)
		// It may have been published again since, and that one waits for its turn or has started.
		if err != nil || row.Version > 0 || len(versions) == 0 || versions[0].Version != page.Last {
			return err
		}
		return p.remove(ctx, row)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	return err
}

// DeleteOf removes every app of an account.
func (p *Programs) DeleteOf(ctx context.Context, account int64) error {
	list, err := p.q.ProgramsOf(ctx, account)
	for _, one := range list {
		// One may have been deleted, or given to someone else, since we asked.
		if err := p.Delete(ctx, one.ID, account); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
	}
	return err
}

// ---- Watching over them ----

func (p *Programs) Watch(ctx context.Context) {
	for {
		if err := p.sweep(ctx); err != nil && ctx.Err() == nil {
			log.Println("apps:", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(15 * time.Second):
		}
	}
}

func (p *Programs) sweep(ctx context.Context) error {
	asked := time.Now()
	on, err := p.envs.running(ctx, p.envs.own, "app")
	if err != nil {
		return err
	}
	rows, err := p.q.Programs(ctx)
	if err != nil {
		return err
	}
	var looks sync.WaitGroup
	for _, r := range rows {
		row := db.ProgramRow(r)
		id := row.Program.ID
		always := mayHave(row.Program).AlwaysOn && !row.Program.Off && !row.Gone && row.Version > 0
		if on[id] {
			looks.Go(func() {
				if err := p.look(ctx, row, always); err != nil {
					log.Printf("app %d: %v", id, err)
				}
			})
			continue
		}
		env := p.of(id)
		if !env.lock.TryLock() { // it is starting, or changing
			continue
		}
		if env.started.After(asked) { // it came on after Docker said what was
			env.lock.Unlock()
			continue
		}
		// Whoever turns one off clears when it came on, so this one ended by itself. A visit may have noticed first.
		if !env.started.IsZero() || env.failed.After(env.down) {
			env.down, env.tries = time.Now(), min(env.tries+1, len(programWaits)-1)
		}
		env.ready, env.started = false, time.Time{}
		due := time.Since(env.down) > programWaits[env.tries]
		env.lock.Unlock()
		if always && due {
			go func() { // one that never answers would keep the others from being looked at
				if _, err := p.Start(ctx, id); err != nil {
					log.Printf("app %d: %v", id, err)
				}
			}()
		}
	}
	looks.Wait()
	return nil
}

func (p *Programs) look(ctx context.Context, row db.ProgramRow, always bool) error {
	id := row.Program.ID
	env := p.of(id)
	if !env.lock.TryLock() {
		return nil
	}
	defer env.lock.Unlock()
	if time.Since(env.started) > programSettled {
		env.tries = 0
	}
	if row.Program.Off || row.Gone {
		return p.stop(ctx, id)
	}
	// ponytail: Docker gives volumes no limit, so what a program writes between two looks is not caught. A disk of their own
	// for the volumes, with quotas, if that matters.
	if out, err := p.envs.own.docker.Run(ctx, p.name(id), "/", "du", "-sk", programHome); err == nil {
		if used, _ := strconv.ParseInt(strings.Fields(string(out) + " 0")[0], 10, 64); used<<10 > programSpace {
			if err := p.stop(ctx, id); err != nil {
				return err
			}
			return p.q.SetProgramOff(ctx, db.SetProgramOffParams{ID: id, Off: true, Note: "It used all the space an app can have (1 GB)."})
		}
	}
	// They wake in a second, so there is no need to keep them on as long as an assistant.
	idle := !always && env.idleFor() >= min(p.Idle, 20*time.Minute)
	if idle {
		if err := p.stop(ctx, id); err != nil {
			return err
		}
		log.Printf("app %d off", id)
	}
	return p.daily(ctx, id, !idle)
}

// introduce says who is looking, and leaves out what only we may say. Names can have any letter, and headers cannot.
func introduce(h http.Header, email, name string) {
	for key := range h {
		if name := strings.ReplaceAll(strings.ToLower(key), "_", "-"); strings.HasPrefix(name, "x-user-") || strings.HasPrefix(name, "x-platform-") {
			delete(h, key)
		}
	}
	h.Set("X-User-Email", email)
	h.Set("X-User-Name", url.PathEscape(name))
}

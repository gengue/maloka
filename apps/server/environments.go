package main

import (
	"cmp"
	"context"
	"crypto/hmac"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"platform/db"
	"platform/internal/docker"
	"platform/internal/t3"
)

const (
	envPort   = 3773
	envUser   = 1000 // the unprivileged account inside the image
	layoutTag = "7"  // raise it when createContainer changes, so existing environments are made again
)

// Environments owns one T3 Code per person: a container, a volume and a private network without a way out.
type Environments struct {
	Config
	q           *db.Queries
	own         *Server // the one that we are on
	mu          sync.Mutex
	all         map[int64]*environment
	others      map[int64]*Server
	placing     sync.Mutex
	still       sync.RWMutex  // nobody moves while copies are made, or the database would not match the files in them
	carrying    chan struct{} // as many as may move at the same time
	folder      sync.Mutex    // held while writing the company folder
	tools       sync.Mutex    // held while using the copies of uploaded programs
	attached    sync.Mutex    // the same with the attachments of skills
	changes     atomic.Int64  // how often everyone's catalogs had to change
	authorities []byte        // that an environment trusts: the usual ones and our way out
	permitted   atomic.Pointer[permitted]
	news        func(ctx context.Context, id int64, address, token string, tasks []t3.Task, waits []t3.Waiting) error
}

// hostname is what T3 Code's own apps call an environment.
func hostname(product string) string {
	name := regexp.MustCompile(`[^a-z0-9]+`).ReplaceAllString(strings.ToLower(product), "-")
	return cmp.Or(strings.Trim(name[:min(len(name), 40)], "-"), "workspace")
}

type environment struct {
	stale   atomic.Bool // its agents started before the connectors changed
	id      int64
	server  atomic.Int64 // where it is, 0 if nowhere yet
	giving  sync.Mutex   // held while its chats give jobs to bots
	moving  atomic.Bool  // it is on its way to another, and cannot be used
	catalog sync.Mutex   // held while writing the catalog
	telling sync.Mutex   // held while finding out what to tell about it

	lock  sync.Mutex   // held while starting or stopping
	calls atomic.Int32 // to AI, that an app has going on
	ready bool
	token string
	reads string // the token of those who may only read

	screens atomic.Int32 // people looking at its screen

	behind atomic.Bool // the catalog is not what it should be, and the next look at all of them writes it

	repos   sync.Map     // how each repository of the person's teams is there: a repoState by its address
	synced  atomic.Int64 // when they were last brought up to date
	syncing sync.Mutex   // held while that goes on

	files   atomic.Int64 // bytes that they take, when last counted
	counted atomic.Int64 // when that was
	allowed atomic.Int64 // bytes that they may take

	use   sync.Mutex
	open  int                // requests and connections in progress
	leave context.CancelFunc // stops its move to another server
	last  time.Time
	// Only of an app: when it last failed to start, and when it came on, or zero once it was turned off or seen to be down.
	failed  time.Time
	started time.Time
	// Only of an app: when the sweep last saw that it had failed or crashed, and how often in a row.
	down  time.Time
	tries int
	here  map[int64]map[*context.CancelFunc]bool // in a team space, how to close what each member has open
}

func newEnvironments(c Config, q *db.Queries) *Environments {
	self, _ := os.Hostname()
	shelf := localShelf{c.SharedDir, self}
	now, _ := shelf.state(context.Background())
	return &Environments{Config: c, q: q, all: map[int64]*environment{}, others: map[int64]*Server{}, carrying: make(chan struct{}, 2),
		own: &Server{id: ownServer, docker: docker.New(), shelf: shelf, volume: c.SharedVolume, at: now, ready: true}}
}

func (e *Environments) of(id int64) *environment {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.all[id] == nil {
		e.all[id] = &environment{id: id, last: time.Now()}
	}
	return e.all[id]
}

func (e *Environments) name(id int64) string   { return fmt.Sprintf("%s-env-%d", e.Prefix, id) }
func (e *Environments) volume(id int64) string { return fmt.Sprintf("%s-home-%d", e.Prefix, id) }

// Each person gets 8 addresses of 10.<Subnet>.0.0/16. Docker's own pools run out after about 30 networks.
func (e *Environments) address(id int64, host int) string {
	n := int(id)*8 + host
	return netip.AddrFrom4([4]byte{10, byte(e.Subnet), byte(n >> 8), byte(n)}).String()
}

// Pass is what an environment uses in place of the real model key. Nothing is stored: it is derived again to check it.
func (e *Environments) Pass(id int64, generation int32) string {
	body := fmt.Sprintf("%d.%d", id, generation)
	return body + "." + e.mac("pass:"+body)
}

// Holder says whose pass it is, if it still counts.
func (e *Environments) Holder(ctx context.Context, pass string) (db.User, bool) {
	first, _, _ := strings.Cut(pass, ".")
	id, err := strconv.ParseInt(first, 10, 64)
	if err != nil {
		return db.User{}, false
	}
	found, err := e.q.Holder(ctx, id)
	return found.User, err == nil && hmac.Equal([]byte(pass), []byte(e.Pass(id, found.Generation))) && e.livesThere(ctx, id)
}

// At says whose environment has this address. Only that environment can use it: each one is alone in its network.
func (e *Environments) At(ctx context.Context, address string) (db.User, bool) {
	from, err := netip.ParseAddrPort(address)
	if err != nil {
		return db.User{}, false
	}
	id, ok := e.holderOf(from.Addr())
	if !ok || !e.livesThere(ctx, id) {
		return db.User{}, false
	}
	user, err := e.q.User(ctx, id)
	return user, err == nil && user.DisabledAt == nil
}

func (e *Environments) holderOf(at netip.Addr) (int64, bool) {
	if at = at.Unmap(); !at.Is4() {
		return 0, false
	}
	ip := at.As4()
	id := (int64(ip[2])<<8 | int64(ip[3])) / 8
	return id, id > 0 && id < addressesInUse && at.String() == e.address(id, 3)
}

// Use marks the environment as busy until the returned function is called.
func (e *Environments) Use(id int64) func() { return e.of(id).inUse() }

func (env *environment) inUse() func() {
	env.use.Lock()
	env.open++
	env.use.Unlock()
	return func() {
		env.use.Lock()
		env.open--
		env.last = time.Now()
		env.use.Unlock()
	}
}

// Start returns the address and token of a person's T3 Code, turning it on if needed.
func (e *Environments) Start(ctx context.Context, id int64, reads bool) (address, token string, err error) {
	if id >= addressesInUse {
		return "", "", errors.New("no addresses left for more environments")
	}
	env := e.of(id)
	if env.moving.Load() {
		return "", "", errMoving
	}
	env.lock.Lock()
	defer env.lock.Unlock()
	if env.moving.Load() {
		return "", "", errMoving
	}
	address = fmt.Sprintf("%s:%d", e.address(id, 3), envPort)
	pick := func() string {
		if reads {
			return env.reads
		}
		return env.token
	}
	if env.ready {
		return address, pick(), nil
	}
	// Someone closing the page must not leave a half-made environment.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 90*time.Second)
	defer cancel()
	started := time.Now()
	if err := e.settle(ctx, id); err != nil {
		return "", "", err
	}
	if !e.on(id).isReady() {
		return "", "", errServerAway
	}
	arrived, err := e.makeRoom(ctx, id)
	if err != nil {
		return "", "", err
	}
	defer arrived()
	changes := e.changes.Load()
	if err := e.start(ctx, id); err != nil {
		return "", "", err
	}
	if env.token, err = e.waitReady(ctx, id, address); err != nil {
		return "", "", err
	}
	// Also for those who may do everything, or it would count as on and nobody would look for the token again.
	if env.reads = e.on(id).shelf.token(ctx, id, "reads"); env.reads == "" {
		return "", "", errors.New("the environment gave no token for those who only read")
	}
	env.ready = true
	// Whoever changed something meanwhile did not find it among those that are on.
	if e.changes.Load() != changes {
		if err := e.WriteCatalog(ctx, id); err != nil {
			log.Printf("environment %d: %v", id, err) // the next look at all of them writes it
		}
	}
	go e.syncRepos(context.WithoutCancel(ctx), id)
	log.Printf("environment %d on in %d ms", id, time.Since(started).Milliseconds())
	return address, pick(), nil
}

// Lost forgets that an environment was on, so the next request checks again.
func (e *Environments) Lost(id int64) {
	env := e.of(id)
	env.lock.Lock()
	env.ready = false
	env.lock.Unlock()
}

func (e *Environments) start(ctx context.Context, id int64) error {
	s := e.on(id)
	record, err := e.q.Environment(ctx, id)
	if err != nil {
		return err
	}
	user, err := e.q.User(ctx, id)
	if err != nil {
		return err
	}
	if user.DisabledAt != nil { // whoever asked before it was deleted would make it again
		return errors.New("the account has no access")
	}
	image, _, err := e.imageOf(ctx, user)
	if err != nil {
		return err
	}
	if err := e.WriteCatalog(ctx, id); err != nil {
		return err
	}
	if err := e.connectNetwork(ctx, id); err != nil {
		return err
	}
	models, err := e.AllModels(ctx)
	if err != nil {
		return err
	}
	connectors, err := e.q.ConnectorsFor(ctx, id)
	if err != nil {
		return err
	}
	extra := cliEnv(connectors)
	size, err := e.sizeOf(ctx, id)
	if err != nil {
		return err
	}
	// Without programs that need a key, the tag stays as it was and nobody's environment is made again.
	tag := strings.Join(append([]string{layoutTag, image, e.Runtime, strconv.Itoa(int(record.Generation)), first(models), size.limits()}, extra...), "|")
	var found struct {
		State  struct{ Running bool }
		Config struct{ Labels map[string]string }
	}
	err = s.docker.Do(ctx, "GET", "/containers/"+e.name(id)+"/json", nil, &found)
	if err != nil && !docker.Missing(err) {
		return err
	}
	if err == nil && found.Config.Labels[e.Prefix+".tag"] != tag {
		// A new version waits until the agent finishes; passes that no longer count are stopped elsewhere.
		if found.State.Running {
			if busy, _, err := e.busy(ctx, id); err == nil && busy {
				return nil
			}
		}
		if err := e.stop(ctx, id); err != nil {
			return err
		}
		if err := s.docker.Do(ctx, "DELETE", "/containers/"+e.name(id), nil, nil); err != nil {
			return err
		}
		found.State.Running = false
		err = docker.Error{Status: http.StatusNotFound}
	}
	if docker.Missing(err) {
		if err := e.createContainer(ctx, id, image, tag, e.Pass(id, record.Generation), size, extra); err != nil {
			return err
		}
	}
	if found.State.Running {
		return nil
	}
	if err := s.shelf.prepare(ctx, id); err != nil {
		return err
	}
	e.of(id).stale.Store(false)
	return s.docker.Do(ctx, "POST", "/containers/"+e.name(id)+"/start", nil, nil)
}

func (e *Environments) versionOf(record db.Environment) string {
	if record.Image != nil && slices.Contains(e.Images, *record.Image) {
		return *record.Image
	}
	return e.Images[0]
}

func (e *Environments) shared(id int64, name string) string {
	return filepath.Join(e.SharedDir, strconv.FormatInt(id, 10), name)
}

func (e *Environments) connectNetwork(ctx context.Context, id int64) error {
	return e.connectTo(ctx, e.on(id), e.name(id), "environment", id)
}

// connectTo makes a network where only its container and we are, and joins it.
func (e *Environments) connectTo(ctx context.Context, s *Server, name, kind string, id int64) error {
	// Starting and watching can both find it missing, and Docker refuses the second one.
	s.joining.Lock()
	defer s.joining.Unlock()
	self := s.self()
	var network struct{ Containers map[string]any }
	err := s.docker.Do(ctx, "GET", "/networks/"+name, nil, &network)
	if docker.Missing(err) {
		err = s.docker.Do(ctx, "POST", "/networks/create", map[string]any{
			"Name": name, "Internal": true, "Labels": map[string]string{e.Prefix: kind},
			// Without this the environment could reach whatever listens on the server itself.
			"Options": map[string]string{"com.docker.network.bridge.gateway_mode_ipv4": "isolated"},
			"IPAM":    map[string]any{"Config": []any{map[string]string{"Subnet": e.address(id, 0) + "/29", "Gateway": e.address(id, 1)}}},
		}, nil)
	}
	if err != nil {
		return err
	}
	for container := range network.Containers {
		if strings.HasPrefix(container, self) {
			return nil
		}
	}
	connect := func() error {
		return s.docker.Do(ctx, "POST", "/networks/"+name+"/connect", map[string]any{
			"Container":      self,
			"EndpointConfig": map[string]any{"IPAMConfig": map[string]string{"IPv4Address": e.address(id, 2)}},
		}, nil)
	}
	err = connect()
	if refused, ok := err.(docker.Error); ok && refused.Status == http.StatusForbidden {
		// The container that this one replaced can still be written down there under the same name.
		var ours struct{ Name string }
		if err := s.docker.Do(ctx, "GET", "/containers/"+self+"/json", nil, &ours); err != nil {
			return err
		}
		if err := s.docker.Do(ctx, "POST", "/networks/"+name+"/disconnect", map[string]any{"Container": strings.TrimPrefix(ours.Name, "/"), "Force": true}, nil); err != nil {
			return err
		}
		err = connect()
	}
	return err
}

func (e *Environments) createContainer(ctx context.Context, id int64, image, tag, pass string, size Size, extra []string) error {
	s := e.on(id)
	folder := strconv.FormatInt(id, 10)
	proxy := "http://env:" + pass + "@platform:8091"
	mount := func(target, sub string, readOnly bool) map[string]any {
		return map[string]any{"Type": "volume", "Source": s.volume, "Target": target, "ReadOnly": readOnly,
			"VolumeOptions": map[string]any{"Subpath": sub, "NoCopy": true}}
	}
	host := map[string]any{
		"CapDrop": []string{"ALL"}, "SecurityOpt": []string{"no-new-privileges:true"}, "Init": true,
		"Memory": size.Memory << 30, "NanoCpus": size.CPUs * 1_000_000_000, "PidsLimit": 512 * size.CPUs,
		// When everyone wants the processors at once, the control plane and the database go first.
		"CpuShares": 512, "ShmSize": 512 << 20,
		"LogConfig":   map[string]any{"Type": "json-file", "Config": map[string]string{"max-size": "5m", "max-file": "2"}},
		"NetworkMode": e.name(id),
		// Written down because Docker's own name server does not answer inside gVisor.
		"ExtraHosts": []string{"platform:" + e.address(id, 2)},
		"Mounts": []any{
			map[string]any{"Type": "volume", "Source": e.volume(id), "Target": "/home/node", "VolumeOptions": map[string]any{"Labels": map[string]string{e.Prefix: "home"}}},
			mount("/catalog", folder+"/catalog", true), mount("/handoff", folder+"/handoff", false), mount("/company", "company", true),
			mount("/etc/profile.d", folder+"/catalog/profile.d", true),
		},
	}
	env := []string{"OPENROUTER_API_KEY=" + pass, "TZ=" + e.TimeZone,
		"HTTP_PROXY=" + proxy, "HTTPS_PROXY=" + proxy, "http_proxy=" + proxy, "https_proxy=" + proxy,
		"NO_PROXY=platform,localhost,127.0.0.1", "no_proxy=platform,localhost,127.0.0.1",
		"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/catalog/bin",
		"NODE_USE_ENV_PROXY=1"} // or T3 Code itself, which is a Node program, does not use the proxy
	env = append(env, extra...)
	if e.Runtime != "" {
		host["Runtime"] = e.Runtime
	}
	// Chrome's own sandbox needs rights that neither Docker nor gVisor gives here. The environment is what shuts it in.
	env = append(env, "T3CODE_SERVER_BROWSER_SANDBOX=0")
	return s.docker.Do(ctx, "POST", "/containers/create?name="+e.name(id), map[string]any{
		"Image": image, "Env": env, "Hostname": hostname(e.Product), "HostConfig": host,
		"Labels": map[string]string{e.Prefix: "environment", e.Prefix + ".tag": tag, e.Prefix + ".size": size.limits()},
		"NetworkingConfig": map[string]any{"EndpointsConfig": map[string]any{
			e.name(id): map[string]any{"IPAMConfig": map[string]string{"IPv4Address": e.address(id, 3)}}}},
	}, nil)
}

func (e *Environments) waitReady(ctx context.Context, id int64, address string) (string, error) {
	s, client := e.on(id), http.Client{Timeout: 2 * time.Second, Transport: t3.Transport}
	for try := 1; ; try++ {
		time.Sleep(150 * time.Millisecond)
		if ctx.Err() != nil {
			return "", errors.New("the environment did not answer in time")
		}
		if try%10 == 0 {
			var found struct{ State struct{ Running bool } }
			if err := s.docker.Do(ctx, "GET", "/containers/"+e.name(id)+"/json", nil, &found); err != nil {
				return "", err
			}
			if !found.State.Running {
				return "", errors.New("the environment went off while starting; see its log")
			}
		}
		token := s.shelf.token(ctx, id, "token")
		if token == "" {
			continue
		}
		res, err := client.Get("http://" + address + "/.well-known/t3/environment")
		if err != nil {
			continue
		}
		res.Body.Close()
		if res.StatusCode == http.StatusOK {
			return token, nil
		}
	}
}

// Stop turns an environment off. Files and conversations stay in its volume.
func (e *Environments) Stop(ctx context.Context, id int64) error {
	env := e.of(id)
	if env.moving.Load() {
		return nil // it is off already
	}
	env.lock.Lock()
	defer env.lock.Unlock()
	env.ready = false
	return e.stop(ctx, id)
}

func (e *Environments) stop(ctx context.Context, id int64) error {
	err := e.on(id).docker.Do(ctx, "POST", "/containers/"+e.name(id)+"/stop?t=10", nil, nil)
	if docker.Missing(err) {
		return nil
	}
	return err
}

// Delete removes an environment with everything in it, and then the rest of the account, while nobody can turn it on again.
func (e *Environments) Delete(ctx context.Context, id int64, rest func() error) error {
	env := e.of(id)
	if env.moving.Load() {
		return errMoving
	}
	env.lock.Lock()
	defer env.lock.Unlock()
	env.ready = false
	s := e.on(id)
	if !s.isReady() {
		return errServerAway
	}
	if err := e.takeAway(ctx, s, id, true); err != nil {
		return err
	}
	if err := e.q.ForgetOldFiles(ctx, id); err != nil {
		return err
	}
	return rest()
}

// takeAway removes what a server has of someone.
func (e *Environments) takeAway(ctx context.Context, s *Server, id int64, files bool) error {
	steps := [][2]string{{"DELETE", "/containers/" + e.name(id)}, {"POST", "/networks/" + e.name(id) + "/disconnect"}, {"DELETE", "/networks/" + e.name(id)}}
	if files {
		steps = append(steps, [2]string{"DELETE", "/volumes/" + e.volume(id)})
	}
	if err := s.docker.Do(ctx, "POST", "/containers/"+e.name(id)+"/stop?t=10", nil, nil); err != nil && !docker.Missing(err) {
		return err
	}
	for _, step := range steps {
		var body any
		if step[0] == "POST" {
			body = map[string]any{"Container": s.self(), "Force": true}
		}
		if err := s.docker.Do(ctx, step[0], step[1], body, nil); err != nil && !docker.Missing(err) && step[0] != "POST" {
			if refused, ok := err.(docker.Error); ok && refused.Status == http.StatusConflict {
				return problem{http.StatusConflict, "A copy of these files is being made. Try again in a few minutes."}
			}
			return err
		}
	}
	return s.shelf.remove(ctx, id)
}

// Visit remembers what a member has open in a team space until the returned function is called.
func (e *Environments) Visit(space, member int64, end context.CancelFunc) func() {
	env := e.of(space)
	env.use.Lock()
	defer env.use.Unlock()
	if env.here == nil {
		env.here = map[int64]map[*context.CancelFunc]bool{}
	}
	if env.here[member] == nil {
		env.here[member] = map[*context.CancelFunc]bool{}
	}
	env.here[member][&end] = true
	return func() {
		env.use.Lock()
		defer env.use.Unlock()
		delete(env.here[member], &end)
	}
}

// PartWith closes what a person has open in a team space, or in all of them if space is 0.
func (e *Environments) PartWith(space, member int64) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for id, env := range e.all {
		if space != 0 && id != space {
			continue
		}
		env.use.Lock()
		for end := range env.here[member] {
			(*end)()
		}
		env.use.Unlock()
	}
}

// Again has every environment that is on start again as soon as its agent has nothing to do.
func (e *Environments) Again(ctx context.Context) error {
	on, err := e.Running(ctx)
	for id := range on {
		if !e.of(id).stale.Swap(true) {
			go e.lookAgain(context.WithoutCancel(ctx), id)
		}
	}
	return err
}

// lookAgain has it start again now. If it cannot tell now, because it is just starting, it tries for a while: until then its agents
// go by what they read before. After that, or if its agent works, the look of each minute does it.
func (e *Environments) lookAgain(ctx context.Context, id int64) {
	for range 6 {
		if e.look(ctx, id, e.Idle) {
			return
		}
		time.Sleep(5 * time.Second)
	}
}

// Running lists who has an environment on.
func (e *Environments) Running(ctx context.Context) (map[int64]bool, error) {
	all := map[int64]bool{}
	for _, s := range e.connected() {
		on, err := e.running(ctx, s, "environment")
		if err != nil && s == e.own {
			return nil, err
		} else if err != nil { // the others go on
			log.Printf("server %d: %v", s.id, err)
		}
		maps.Copy(all, on)
	}
	return all, nil
}

func (e *Environments) running(ctx context.Context, s *Server, kind string) (map[int64]bool, error) {
	var list []struct{ Names []string }
	err := s.docker.Do(ctx, "GET", e.listing(kind), nil, &list)
	on := map[int64]bool{}
	for _, c := range list {
		if id, ok := idIn(c.Names); ok && (kind != "environment" || e.on(id) == s) {
			on[id] = true
		}
	}
	return on, err
}

// listing is where Docker says which containers of a kind are on.
func (e *Environments) listing(kind string) string {
	return `/containers/json?filters=%7B%22label%22%3A%5B%22` + e.Prefix + `%3D` + kind + `%22%5D%7D`
}

// idIn takes the names of a container as Docker gives them, or a server that says it is Docker.
func idIn(names []string) (int64, bool) {
	name := strings.Join(names, "")
	id, err := strconv.ParseInt(name[strings.LastIndex(name, "-")+1:], 10, 64)
	return id, err == nil
}

// Watch turns off what nobody uses and turns back on what has routines.
func (e *Environments) Watch(ctx context.Context) {
	go e.watchFiles(ctx)
	for {
		e.sweep(ctx)
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
	}
}

func (e *Environments) sweep(ctx context.Context) {
	on, err := e.Running(ctx)
	if err != nil {
		log.Println("watch:", err)
		return
	}
	if err := e.resize(ctx); err != nil {
		log.Println("watch:", err)
	}
	keep, err := e.q.KeepOnUserIDs(ctx)
	if err != nil {
		log.Println("watch:", err)
		return
	}
	for _, id := range keep {
		if !on[id] {
			e.Lost(id) // it may have gone down by itself
			if _, _, err := e.Start(ctx, id, false); err != nil {
				log.Printf("environment %d: %v", id, err)
			}
		}
	}
	var looks sync.WaitGroup
	for id := range on {
		looks.Go(func() { e.look(ctx, id, e.Idle) })
		if e.of(id).behind.Load() {
			looks.Go(func() {
				if err := e.WriteCatalog(ctx, id); err != nil {
					log.Printf("environment %d: %v", id, err)
				}
			})
		}
		go e.keepRepos(ctx, id)
	}
	looks.Wait()
	for _, s := range e.connected() {
		s.capacity.mu.Lock()
		if s.short(ctx, e.FreeMemory) {
			e.relieve(ctx, s)
		}
		s.capacity.mu.Unlock()
		if s.behind.Load() {
			if err := e.sendCompany(ctx, s); err != nil {
				log.Printf("server %d: %v", s.id, err)
			}
		}
	}
	e.tidyMoves(ctx)
	if err := errors.Join(e.q.DeleteExpiredSessions(ctx), e.q.DeleteOldComputers(ctx)); err != nil {
		log.Println("watch:", err)
	}
	if err := errors.Join(e.q.ForgetNotes(ctx), e.q.ForgetTeamFiles(ctx), e.tidyTeamFiles(ctx), e.q.ForgetAttachments(ctx), e.tidyAttached(ctx)); err != nil {
		log.Println("watch:", err)
	}
}

func (env *environment) idleFor() time.Duration {
	env.use.Lock()
	defer env.use.Unlock()
	if env.open > 0 {
		return 0
	}
	return time.Since(env.last)
}

// look notes whether an environment has routines. If nothing is in progress, it turns it off when nobody has used it for
// some time or when it has to start again. It says whether it could tell.
func (e *Environments) look(ctx context.Context, id int64, unused time.Duration) (told bool) {
	busy, routines, err := e.busy(ctx, id)
	if err != nil {
		// Better to leave it on than to cut work short.
		log.Printf("environment %d: could not tell if it is busy: %v", id, err)
		return false
	}
	if err := e.q.SetKeepOn(ctx, db.SetKeepOnParams{UserID: id, KeepOn: routines}); err != nil || busy {
		return true
	}
	env := e.of(id)
	if size, err := e.sizeOf(ctx, id); err == nil {
		env.allowed.Store(int64(size.Files) << 30)
	}
	if env.screens.Load() > 0 {
		return true // what is open on the screen would be lost in front of them
	}
	if !env.lock.TryLock() { // it is starting, or being copied: another time
		return false
	}
	defer env.lock.Unlock()
	again := env.stale.Load() && (routines || env.idleFor() == 0)
	// Agents read their connectors only when they start. Whoever is there comes back by themself in a moment.
	if !env.stale.Load() && (routines || env.idleFor() < unused) {
		return true
	}
	env.ready = false
	if err := e.stop(ctx, id); err != nil {
		log.Printf("environment %d: %v", id, err)
		return true
	}
	log.Printf("environment %d off", id)
	if again {
		go func() {
			if _, _, err := e.Start(ctx, id, false); err != nil {
				log.Printf("environment %d: %v", id, err)
			}
		}()
	}
	return true
}

func (e *Environments) busy(ctx context.Context, id int64) (busy, routines bool, err error) {
	if err := e.connectNetwork(ctx, id); err != nil {
		return false, false, err
	}
	address, token := fmt.Sprintf("%s:%d", e.address(id, 3), envPort), e.on(id).shelf.token(ctx, id, "token")
	copies, err := e.q.CopiedTasks(ctx, id) // before asking, so that one made meanwhile is not taken for one that is gone
	if err != nil {
		return false, false, err
	}
	busy, tasks, waits, chats, err := t3.Busy(ctx, address, token)
	if err != nil {
		return false, false, err
	}
	// Their agent, or T3 Code's own pages, delete automations without telling us.
	gone := slices.DeleteFunc(copies, func(copy string) bool {
		return slices.ContainsFunc(tasks, func(t t3.Task) bool { return automationOf(t.ID) == automationOf(copy) })
	})
	if len(gone) > 0 {
		if err := e.q.ForgetAutomations(ctx, db.ForgetAutomationsParams{UserID: id, Tasks: gone}); err != nil {
			return false, false, err
		}
		if err := e.WriteCatalog(ctx, id); err != nil { // without the skills that only those needed
			return false, false, err
		}
	}
	if err := e.keepModels(ctx, id, address, token, tasks, chats); err != nil {
		log.Printf("environment %d: models of its automations: %v", id, err)
	}
	if err := e.news(ctx, id, address, token, tasks, waits); err != nil {
		log.Printf("environment %d: notices: %v", id, err)
	}
	return busy, slices.ContainsFunc(tasks, func(t t3.Task) bool { return t.Enabled }), nil
}

var laterTime = regexp.MustCompile(`~\d+$`)

// automationOf is what the tasks of an automation with several times have in common. The page names them so.
func automationOf(task string) string { return laterTime.ReplaceAllString(task, "") }

// keepModels gives the automations that the company pays for its first model when it does not have theirs any more. Nobody looks
// at them while they run, so nobody would choose another one.
func (e *Environments) keepModels(ctx context.Context, id int64, address, token string, tasks []t3.Task, chats map[string]t3.Model) error {
	if len(tasks) == 0 {
		return nil
	}
	models, err := e.modelsFor(ctx, id)
	if err != nil || len(models) == 0 {
		return err
	}
	gone := func(m t3.Model) bool {
		return m.InstanceID == "opencode" && paidByCompany(m.Model) && !slices.Contains(models, m.Model)
	}
	for _, task := range tasks {
		if gone(task.Model) || gone(chats[task.ThreadID]) {
			err = errors.Join(err, t3.Change(ctx, address, token, task, models[0], gone))
		}
	}
	return err
}

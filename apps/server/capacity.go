package main

import (
	"cmp"
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// What everyone on a server shares: what each environment may take of it, and what is turned off when it gets short.

const (
	restTime     = 2 * time.Minute  // an environment used more recently is never turned off to make room
	starterBytes = 600 << 20        // about what an environment takes, kept for those still starting
	measureEvery = 10 * time.Minute // how often the files of an environment that is on are counted
	diskReserve  = 10               // % of the disk under which files are counted every minute, and who goes on filling it is stopped
	lastMemory   = 5                // % of the memory under which nothing else starts, because what is on would begin to fail
)

var errNoRoom = problem{http.StatusServiceUnavailable, "Everything is in use right now. Try again in a few minutes."}

type room struct {
	Free  uint64 `json:"free"`
	Total uint64 `json:"total"`
}

// under says whether less than a part of it is free.
func (r room) under(percent int) bool { return r.Total > 0 && r.Free*100 < r.Total*uint64(percent) }

func (r room) without(taken uint64) room { return room{r.Free - min(taken, r.Free), r.Total} }

// memory is the server's own: Linux shows the same file inside a container.
func memory() room {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return room{}
	}
	return parseMemory(string(raw))
}

func parseMemory(text string) room {
	kb := func(key string) uint64 {
		_, rest, _ := strings.Cut(text, key+":")
		n, _ := strconv.ParseUint(strings.Fields(rest + " 0")[0], 10, 64)
		return n << 10
	}
	return room{kb("MemAvailable"), kb("MemTotal")}
}

// capacity is what has to be known to decide who can start on a server.
type capacity struct {
	mu       sync.Mutex // held while making room, so that each one sees what the one before took
	starting int
}

func (s *Server) short(ctx context.Context, percent int) bool {
	return s.now(ctx).Memory.without(uint64(s.capacity.starting) * starterBytes).under(percent)
}

// makeRoom keeps memory free for one more environment. The returned function says that it has started, or not.
func (e *Environments) makeRoom(ctx context.Context, id int64) (func(), error) {
	s := e.on(id)
	if on, err := e.running(ctx, s, "environment"); err != nil || on[id] {
		return func() {}, err // it has its memory already
	}
	s.capacity.mu.Lock()
	defer s.capacity.mu.Unlock()
	s.capacity.starting++
	if s.short(ctx, e.FreeMemory) {
		e.relieve(ctx, s)
		if s.short(ctx, min(e.FreeMemory, lastMemory)) {
			s.capacity.starting--
			return nil, errNoRoom
		}
	}
	return func() {
		s.capacity.mu.Lock()
		s.capacity.starting--
		s.capacity.mu.Unlock()
	}, nil
}

// relieve turns off what nobody uses, the longest unused first, until enough memory is free. Needs capacity.mu.
func (e *Environments) relieve(ctx context.Context, s *Server) {
	on, err := e.running(ctx, s, "environment")
	if err != nil {
		log.Println("memory:", err)
		return
	}
	for _, id := range e.idlest(on) {
		if !s.short(ctx, e.FreeMemory) {
			return
		}
		e.look(ctx, id, restTime)
	}
}

// idlest are those that could be turned off, the longest unused first.
func (e *Environments) idlest(on map[int64]bool) []int64 {
	idle := map[int64]time.Duration{}
	var list []int64
	for id := range on {
		if idle[id] = e.of(id).idleFor(); idle[id] >= restTime {
			list = append(list, id)
		}
	}
	slices.SortFunc(list, func(a, b int64) int { return cmp.Or(cmp.Compare(idle[b], idle[a]), cmp.Compare(a, b)) })
	return list
}

// measure counts what someone's files take.
// ponytail: Docker gives volumes no limit, so this comes after the fact. A disk with quotas for the volumes, if that matters.
func (e *Environments) measure(ctx context.Context, id int64) {
	if _, err := e.sizeOf(ctx, id); err != nil { // it may be another by now
		log.Printf("environment %d: %v", id, err)
	}
	out, err := e.on(id).docker.Run(ctx, e.name(id), "/", "sh", "-c", "du -skx /home/node 2>/dev/null || true") // some can go away meanwhile
	if err != nil {
		log.Printf("environment %d: could not count its files: %v", id, err)
		return
	}
	kb, err := strconv.ParseInt(strings.Fields(string(out) + " x")[0], 10, 64)
	if err != nil {
		return
	}
	env := e.of(id)
	env.files.Store(kb << 10)
	env.counted.Store(time.Now().Unix())
}

func (env *environment) over() bool {
	allowed := env.allowed.Load()
	return allowed > 0 && env.files.Load() > allowed
}

// full says why someone's assistant cannot go on, if their files take more than they may. It counts again first: they may
// have deleted some.
func (e *Environments) full(ctx context.Context, id int64) string {
	env := e.of(id)
	if env.over() && time.Since(time.Unix(env.counted.Load(), 0)) > 3*time.Second {
		e.measure(ctx, id)
	}
	if !env.over() {
		return ""
	}
	return fmt.Sprintf("Your files take %.1f GB, and you can have %d GB. Delete some in Files to go on.", float64(env.files.Load())/(1<<30), env.allowed.Load()>>30)
}

// room is what someone's files take and may take. Total is 0 if there is no limit, and both are 0 if they were not counted.
func (e *Environments) room(ctx context.Context, id int64) (used, total int64) {
	env := e.of(id)
	if env.counted.Load() == 0 {
		if on, err := e.running(ctx, e.on(id), "environment"); err != nil || !on[id] {
			return 0, 0
		}
		e.measure(ctx, id)
	}
	return env.files.Load(), env.allowed.Load()
}

// watchFiles counts everyone's files from time to time, one after another so that the disk can do something else.
func (e *Environments) watchFiles(ctx context.Context) {
	for ctx.Err() == nil {
		for _, s := range e.connected() {
			on, err := e.running(ctx, s, "environment")
			if err != nil {
				log.Println("files:", err)
			}
			for id := range on {
				e.checkFiles(ctx, s, id)
			}
		}
		select {
		case <-ctx.Done():
		case <-time.After(time.Minute):
		}
	}
}

// checkFiles counts someone's files if it is time to. Whoever is over the limit and goes on filling a disk that is almost
// full is stopped, because everyone shares it.
func (e *Environments) checkFiles(ctx context.Context, s *Server, id int64) {
	env, low := e.of(id), s.now(ctx).Disk.under(diskReserve)
	if !low && !env.over() && time.Since(time.Unix(env.counted.Load(), 0)) < measureEvery {
		return
	}
	before := env.files.Load()
	e.measure(ctx, id)
	if !low || !env.over() || env.files.Load() <= before {
		return
	}
	log.Printf("environment %d: stopped, because the disk is almost full and its files are over the limit", id)
	if err := e.Stop(ctx, id); err != nil {
		log.Printf("environment %d: %v", id, err)
	}
}

// fullOnes are the accounts whose files take more than they may.
func (e *Environments) fullOnes() []int64 {
	e.mu.Lock()
	defer e.mu.Unlock()
	list := []int64{}
	for id, env := range e.all {
		if env.over() {
			list = append(list, id)
		}
	}
	slices.Sort(list)
	return list
}

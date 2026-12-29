package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"slices"

	"platform/db"
)

// How much of the server one assistant may take. There are two sizes, and administrators say what each one gives.

const (
	maxMemory = 1024
	maxCPUs   = 256
	maxFiles  = 100_000
)

type Size struct {
	Memory int `json:"memoryGb"` // at least 2: T3 Code and an agent do not fit in less
	CPUs   int `json:"cpus"`
	Files  int `json:"filesGb"`
}

type Sizes struct {
	Normal Size `json:"normal"`
	Power  Size `json:"power"`
}

func (s Size) valid() bool {
	return s.Memory >= 2 && s.Memory <= maxMemory && s.CPUs >= 1 && s.CPUs <= maxCPUs && s.Files >= 1 && s.Files <= maxFiles
}

// limits are those that a container is made with. Files are counted instead.
func (s Size) limits() string { return fmt.Sprintf("%d GB, %d CPU", s.Memory, s.CPUs) }

// within leaves some of a small server for everyone else.
func (s Size) within(memory uint64, cpus int) Size {
	if gb := int(memory >> 30); gb > 0 {
		s.Memory = min(s.Memory, max(gb*3/4, 2))
	}
	if cpus > 0 {
		s.CPUs = min(s.CPUs, cpus)
	}
	return s
}

func (e *Environments) sizes(ctx context.Context) (Sizes, error) {
	saved, err := setting[Sizes](ctx, e.q, "sizes")
	if err == nil && !saved.Normal.valid() { // nobody has changed them
		saved = Sizes{e.Normal, Size{16, 8, 50}}
	}
	return saved, err
}

func (e *Environments) sizeOf(ctx context.Context, id int64) (Size, error) {
	all, err := e.sizesOf(ctx, id)
	return all[id], err
}

// sizesOf says what each of these may take. To check their files, more counts at once, and less when nobody is working.
func (e *Environments) sizesOf(ctx context.Context, ids ...int64) (map[int64]Size, error) {
	sizes, err := e.sizes(ctx)
	if err != nil {
		return nil, err
	}
	power, err := e.q.PowerUserIDs(ctx)
	if err != nil {
		return nil, err
	}
	all := map[int64]Size{}
	for _, id := range ids {
		size := sizes.Normal
		if slices.Contains(power, id) {
			size = sizes.Power
		}
		at := e.on(id).known()
		all[id] = size.within(at.Memory.Total, at.CPUs)
		if env, files := e.of(id), int64(size.Files)<<30; files > env.allowed.Load() {
			env.allowed.Store(files)
		}
	}
	return all, nil
}

// resize has the environments whose size is another by now start again, each as soon as its agent has nothing to do.
func (e *Environments) resize(ctx context.Context) error {
	made := map[int64]string{}
	ids := []int64{}
	for _, s := range e.connected() {
		var on []struct {
			Names  []string
			Labels map[string]string
		}
		if err := s.docker.Do(ctx, "GET", e.listing("environment"), nil, &on); err != nil && s == e.own {
			return err
		} else if err != nil { // the others go on
			log.Printf("server %d: %v", s.id, err)
		}
		for _, c := range on {
			if id, ok := idIn(c.Names); ok && e.on(id) == s {
				made[id] = c.Labels[e.Prefix+".size"]
				ids = append(ids, id)
			}
		}
	}
	sizes, err := e.sizesOf(ctx, ids...)
	if err != nil {
		return err
	}
	for id, size := range sizes {
		if made[id] != size.limits() {
			e.of(id).stale.Store(true) // whoever looks at them next turns them off
		}
	}
	return nil
}

func isSize(name string) bool { return slices.Contains([]string{"", "normal", "power"}, name) }

func sizeFor(id int64, name string) db.SetSizeParams {
	if name == "" {
		return db.SetSizeParams{UserID: id}
	}
	return db.SetSizeParams{UserID: id, Size: &name}
}

func (a *App) setSizes(w http.ResponseWriter, r *http.Request, actor db.User) error {
	old, err := a.envs.sizes(r.Context())
	if err != nil {
		return err
	}
	in := old // what is not sent stays
	if err := read(r, &in); err != nil {
		return err
	}
	if !in.Normal.valid() || !in.Power.valid() {
		return problem{http.StatusBadRequest, fmt.Sprintf("Memory goes from 2 to %d GB, processors from 1 to %d and files from 1 to %d GB.", maxMemory, maxCPUs, maxFiles)}
	}
	total, cpus := 0, 0 // of the largest server; on a smaller one it is less
	for _, s := range a.envs.connected() {
		at := s.known()
		total, cpus = max(total, int(at.Memory.Total>>30)), max(cpus, at.CPUs)
	}
	for _, one := range [][2]Size{{old.Normal, in.Normal}, {old.Power, in.Power}} {
		if one[0].Memory != one[1].Memory && total > 0 && one[1].Memory > total {
			return problem{http.StatusBadRequest, fmt.Sprintf("The largest server has %d GB of memory.", total)}
		}
		if one[0].CPUs != one[1].CPUs && one[1].CPUs > cpus {
			return problem{http.StatusBadRequest, fmt.Sprintf("The largest server has %d processors.", cpus)}
		}
	}
	if err := a.q.SetSetting(r.Context(), db.SetSettingParams{Key: "sizes", Value: encode(in)}); err != nil {
		return err
	}
	if err := a.envs.resize(r.Context()); err != nil {
		log.Println("sizes:", err) // they are looked at again in a minute
	}
	return a.noted(w, r, actor, "sizes", fmt.Sprintf("normal %s, %d GB of files; power %s, %d GB of files", in.Normal.limits(), in.Normal.Files, in.Power.limits(), in.Power.Files))
}

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"platform/db"
	"platform/internal/docker"
)

// Taking someone's assistant to another server. It waits until the assistant has nothing to do, turns it off, copies every
// file, compares both copies, and only then writes down that they are on the other server. Until that moment anything that
// goes wrong leaves them where they were. The old files stay for a week, or for good if they are the only ones.

var (
	errMoving = problem{http.StatusServiceUnavailable, "Your assistant is moving to another server. It will be back in a few minutes."}
	errNoCopy = errors.New("There is no copy of their files.")
)

const (
	moveFiles = "/files" // where a volume is in the containers that copy it
	// What has to be equal on both sides. Folders have no size, because each kind of disk counts them its own way.
	sameFiles = `cd ` + moveFiles + ` && { find . -type d -printf 'd %m %U %G %T@ %p\0'
		find . ! -type d ! -type s -printf '%y %m %U %G %n %s %T@ %l %p\0'; } | sort -z | sha256sum
		find . -type f -print0 | sort -z | xargs -0r sha256sum | sha256sum`
)

var (
	packed   = []string{"tar", "--format=posix", "--xattrs", "--acls", "-S", "--numeric-owner", "-cf", "-", "."}
	unpacked = []string{"tar", "--xattrs", "--acls", "-S", "--numeric-owner", "--same-owner", "-pxf", "-"}
	tryAgain = 10 * time.Second // to see whether an assistant that was busy is not any more
)

// Move begins to take someone to another server. From is where their files come from: the server that they are on, or the
// copies outside of it if it is lost. With "empty" they come from nowhere, because it is lost and there is no copy.
func (e *Environments) Move(ctx context.Context, id, to int64, lost, empty bool) error {
	env := e.of(id)
	going, cancel := context.WithCancel(context.Background())
	env.use.Lock()
	if env.leave != nil {
		env.use.Unlock()
		cancel()
		return problem{http.StatusConflict, "They are moving already."}
	}
	env.leave = cancel
	env.use.Unlock()
	from, target := e.on(id), e.server(to) // only now, or a move that ends meanwhile makes it wrong
	stayAway := lost && from.giveUp()
	over := func() {
		cancel()
		if stayAway {
			from.givenUp.Add(-1)
		}
		env.use.Lock()
		env.leave = nil
		env.use.Unlock()
	}
	if from == target {
		over()
		return problem{http.StatusConflict, "They are on that server already."}
	}
	if !target.isReady() || !lost && !from.isReady() {
		over()
		return problem{http.StatusConflict, "The server does not answer."}
	}
	if lost && !stayAway {
		over()
		return problem{http.StatusConflict, "This server answers. Move its people instead."}
	}
	move, err := e.q.StartMove(ctx, db.StartMoveParams{UserID: id, FromServer: from.id, ToServer: &to})
	if err != nil {
		over()
		return err
	}
	go func() {
		defer over()
		began := time.Now()
		err := e.carry(going, move, env, from, target, lost, empty)
		if err == nil {
			log.Printf("environment %d went from server %d to %d in %d s", id, from.id, to, int(time.Since(began).Seconds()))
			return
		}
		why := err.Error()
		if going.Err() != nil {
			why = "" // someone stopped it
		} else if !target.isReady() || !lost && !from.isReady() {
			why = "The other server stopped answering."
		}
		log.Printf("environment %d stays on server %d: %v", id, from.id, err)
		for { // or it would be on its way for ever
			err := e.q.FailMove(context.Background(), db.FailMoveParams{ID: move, Problem: &why})
			if err == nil {
				return
			}
			log.Printf("environment %d: %v", id, err)
			time.Sleep(tryAgain)
		}
	}()
	return nil
}

func (e *Environments) carry(ctx context.Context, move int64, env *environment, from, to *Server, lost, empty bool) error {
	open, err := e.close(ctx, env, from, lost)
	if err != nil {
		return err
	}
	defer open()
	if empty {
		err = e.startEmpty(ctx, env.id, from, to)
	} else if lost {
		err = e.fromCopies(ctx, env.id, from, to)
	} else {
		err = e.copyFiles(ctx, env.id, from, e.volume(env.id), to)
	}
	if err == nil {
		err = ctx.Err()
	}
	if err != nil {
		return err
	}
	// Asked until there is an answer: it may be written down or not, and nobody can use it until we know.
	end := db.EndMoveParams{ID: move, Keep: empty}
	done, err := e.q.EndMove(context.Background(), end)
	for tries := 1; err != nil; tries++ {
		log.Printf("environment %d: %v", env.id, err)
		time.Sleep(min(time.Duration(tries)*time.Second, 10*time.Second))
		done, err = e.q.EndMove(context.Background(), end)
	}
	if done == 0 {
		return errors.New("the move was undone")
	}
	env.server.Store(to.id)
	env.counted.Store(0)
	if !lost && from != e.own {
		if err := from.shelf.remove(context.Background(), env.id); err != nil {
			log.Printf("environment %d: %v", env.id, err)
		}
	}
	return nil
}

// close waits for the assistant to have nothing to do, turns it off, and lets nobody turn it on until the returned function
// is called.
func (e *Environments) close(ctx context.Context, env *environment, from *Server, lost bool) (func(), error) {
	rests := func() (bool, error) {
		if lost {
			return true, nil
		}
		on, err := e.running(ctx, from, "environment")
		if err != nil || !on[env.id] {
			return err == nil, err
		}
		busy, _, err := e.busy(ctx, env.id)
		return !busy, err
	}
	for {
		ready, err := rests()
		if err != nil {
			return nil, err
		}
		if ready {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case e.carrying <- struct{}{}:
			}
			if !e.still.TryRLock() { // the copies of everyone are being made
				<-e.carrying
				ready = false
			}
		}
		if ready {
			env.moving.Store(true)
			env.lock.Lock()
			open := func() {
				env.lock.Unlock()
				env.moving.Store(false)
				e.still.RUnlock()
				<-e.carrying
			}
			// It may have been given something to do while we waited.
			if ready, err = rests(); err == nil && ready {
				env.ready = false
				if !lost {
					err = e.takeAway(ctx, from, env.id, false)
				}
				if err == nil {
					return open, nil
				}
			}
			open()
			if err != nil {
				return nil, err
			}
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(tryAgain):
		}
	}
}

func (e *Environments) copyFiles(ctx context.Context, id int64, from *Server, volume string, to *Server) error {
	if there, err := from.volumeExists(ctx, volume); err != nil {
		return err
	} else if !there { // they have no files, and old ones must not come back
		return e.clear(ctx, id, to)
	}
	defer e.mover(id).away(from, to)
	if err := e.mover(id).start(ctx, from, volume, true); err != nil {
		return err
	}
	takes, err := from.docker.Run(ctx, e.mover(id).name, "/", "du", "-sB1", moveFiles)
	if err != nil {
		return err
	}
	size, _ := strconv.ParseUint(strings.Fields(string(takes) + " 0")[0], 10, 64)
	if disk := to.now(ctx).Disk; disk.Total > 0 && disk.without(size).under(diskReserve) {
		return fmt.Errorf("Their files take %.1f GB, and the other server has only %.1f GB free.", float64(size)/(1<<30), float64(disk.Free)/(1<<30))
	}
	if err := e.freshVolume(ctx, id, to); err != nil {
		return err
	}
	if err := e.mover(id).start(ctx, to, e.volume(id), false); err != nil {
		return err
	}
	out, in := io.Pipe()
	read := make(chan error, 1)
	go func() {
		err := from.docker.Pipe(ctx, e.mover(id).name, moveFiles, nil, in, packed...)
		in.CloseWithError(err)
		read <- err
	}()
	err = to.docker.Pipe(ctx, e.mover(id).name, moveFiles, out, io.Discard, unpacked...)
	out.CloseWithError(errors.New("the other server stopped taking them"))
	if err = errors.Join(err, <-read); err != nil {
		return fmt.Errorf("their files did not arrive: %w", err)
	}
	var seen [2]string
	wrong := make(chan error, 2)
	for i, s := range []*Server{from, to} {
		go func() {
			said, err := s.docker.Run(ctx, e.mover(id).name, "/", "bash", "-o", "pipefail", "-c", sameFiles)
			seen[i] = string(said)
			wrong <- err
		}()
	}
	if err := errors.Join(<-wrong, <-wrong); err != nil {
		return err
	}
	if seen[0] != seen[1] || seen[0] == "" {
		return errors.New("their files are not the same on the other server")
	}
	return nil
}

// lastCopy finds the newest copy of someone's files, and where it is. They may have come to the lost server after the last
// copies were made, so it looks in the place of every server. One that cannot be read may have a newer copy, and then it
// is better to stop than to bring older files.
func (e *Environments) lastCopy(ctx context.Context, state backupState, path string, lost int64) (*restic, snapshot, error) {
	places := map[int64]string{ownServer: state.Place, lost: ""}
	for id, its := range state.Others {
		places[id] = its.Place
	}
	var all []snapshot
	in := map[string]*restic{}
	for id, known := range places {
		r, err := e.restic(ctx, e.own, id)
		if err != nil {
			return nil, snapshot{}, err
		}
		place, err := r.place(ctx)
		var ended exited
		if known == "" && errors.As(err, &ended) && ended.code == 10 {
			continue // nothing was ever copied there
		}
		var copies []snapshot
		if err == nil {
			copies, err = r.copies(ctx)
		}
		if err == nil && place != known && (known != "" || len(copies) > 0) {
			err = errors.New("they are of another installation") // where someone else can have the same number
		}
		if err != nil {
			return nil, snapshot{}, fmt.Errorf("The copies of server %d cannot be read, and they may have the newest files: %w", id, err)
		}
		for _, one := range copies {
			in[one.ID] = r
		}
		all = append(all, copies...)
	}
	last, ok := latest(all, time.Now())[path]
	if !ok {
		return nil, snapshot{}, errNoCopy
	}
	return in[last.ID], last, nil
}

// fromCopies brings someone's files from their last copy, because their server is lost. Only our own server opens those
// copies, because everyone else who was there is in them too.
func (e *Environments) fromCopies(ctx context.Context, id int64, lost, to *Server) error {
	state, err := setting[backupState](ctx, e.q, "backup")
	if err != nil {
		return err
	}
	path := volumeKinds[0].path(id)
	r, last, err := e.lastCopy(ctx, state, path, lost.id)
	if err != nil {
		return err
	}
	if to == e.own {
		if err := e.freshVolume(ctx, id, to); err != nil {
			return err
		}
		return r.restore(ctx, last.ID, e.volume(id), path)
	}
	between := e.mover(id).name
	defer func() {
		if err := e.own.removeVolume(context.WithoutCancel(ctx), between); err != nil {
			log.Printf("%s stays: %v", between, err)
		}
	}()
	if err := e.own.removeVolume(ctx, between); err != nil {
		return err
	}
	if err := e.own.makeVolume(ctx, between, map[string]string{e.Prefix: "move"}); err != nil {
		return err
	}
	if err := r.restore(ctx, last.ID, between, path); err != nil {
		return err
	}
	return e.copyFiles(ctx, id, e.own, between, to)
}

// startEmpty gives someone no files, once it is sure that there is no copy of theirs.
func (e *Environments) startEmpty(ctx context.Context, id int64, lost, to *Server) error {
	if len(e.Restic) > 0 {
		state, err := setting[backupState](ctx, e.q, "backup")
		if err != nil {
			return err
		}
		if _, _, err := e.lastCopy(ctx, state, volumeKinds[0].path(id), lost.id); err == nil {
			return errors.New("There is a copy of their files. Open their server and choose Bring people back.")
		} else if !errors.Is(err, errNoCopy) {
			return err
		}
	}
	// They may have left another server a few days ago, and then what they had is still there.
	if err := e.q.KeepOldFiles(ctx, id); err != nil {
		return err
	}
	return e.freshVolume(ctx, id, to)
}

// clear removes what was left there of another time, unless those are the only files they had.
func (e *Environments) clear(ctx context.Context, id int64, on *Server) error {
	if keeps, err := e.q.KeepsFiles(ctx, db.KeepsFilesParams{UserID: id, FromServer: on.id}); err != nil {
		return err
	} else if keeps {
		if there, err := on.volumeExists(ctx, e.volume(id)); err != nil {
			return err
		} else if there {
			return fmt.Errorf("Their files from before are still on that server, and there is no copy of them. Save what they need and remove the volume %s there first.", e.volume(id))
		}
	}
	return on.removeVolume(ctx, e.volume(id))
}

// freshVolume is empty.
func (e *Environments) freshVolume(ctx context.Context, id int64, on *Server) error {
	if err := e.clear(ctx, id, on); err != nil {
		return err
	}
	return on.makeVolume(ctx, e.volume(id), map[string]string{e.Prefix: "home"})
}

func (s *Server) makeVolume(ctx context.Context, name string, labels map[string]string) error {
	return s.docker.Do(ctx, "POST", "/volumes/create", map[string]any{"Name": name, "Labels": labels}, nil)
}

func (s *Server) removeVolume(ctx context.Context, name string) error {
	if err := s.docker.Do(ctx, "DELETE", "/volumes/"+name, nil, nil); err != nil && !docker.Missing(err) {
		return err
	}
	return nil
}

// mover is a container that does nothing but hold someone's files while they are copied.
type mover struct {
	*Environments
	name string
}

func (e *Environments) mover(id int64) mover {
	return mover{e, fmt.Sprintf("%s-move-%d", e.Prefix, id)}
}

func (m mover) start(ctx context.Context, on *Server, volume string, readOnly bool) error {
	if err := on.docker.Do(ctx, "DELETE", "/containers/"+m.name+"?force=1", nil, nil); err != nil && !docker.Missing(err) {
		return err
	}
	if err := on.docker.Do(ctx, "POST", "/containers/create?name="+m.name, map[string]any{
		"Image": m.Images[0], "Entrypoint": []string{"sleep", "infinity"}, "Cmd": []string{}, "User": "0", "Labels": map[string]string{m.Prefix: "move"},
		"HostConfig": map[string]any{"NetworkMode": "none", "Init": true, "CpuShares": 128, "SecurityOpt": []string{"no-new-privileges:true"},
			"Mounts": []any{volumeMount(volume, moveFiles, readOnly)}},
	}, nil); err != nil {
		return err
	}
	return on.docker.Do(ctx, "POST", "/containers/"+m.name+"/start", nil, nil)
}

func (m mover) away(from ...*Server) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	for _, s := range from {
		if err := s.docker.Do(ctx, "DELETE", "/containers/"+m.name+"?force=1", nil, nil); err != nil && !docker.Missing(err) {
			log.Printf("%s stays on server %d: %v", m.name, s.id, err)
		}
	}
}

// tidyMoves removes the old files of those who moved a week ago, and what is left of the moves that did not happen.
func (e *Environments) tidyMoves(ctx context.Context) {
	list, err := e.q.MovesToTidy(ctx)
	if err != nil {
		log.Println("moves:", err)
	}
	for _, m := range list {
		s, env := e.server(m.FromServer), e.of(m.UserID)
		if m.Problem != nil {
			if m.ToServer == nil { // it was removed
				if err := e.q.TidyMove(ctx, m.ID); err != nil {
					log.Printf("moves: environment %d: %v", m.UserID, err)
				}
				continue
			}
			s = e.server(*m.ToServer)
		}
		// While the server where they are now does not answer, the old files may be all there is.
		if !s.isReady() || !e.on(m.UserID).isReady() || !env.lock.TryLock() {
			continue
		}
		err := func() error {
			defer env.lock.Unlock()
			if e.on(m.UserID) != s {
				e.mover(m.UserID).away(s)
				if keeps, err := e.q.KeepsFiles(ctx, db.KeepsFilesParams{UserID: m.UserID, FromServer: s.id}); err != nil {
					return err
				} else if !keeps {
					if err := s.removeVolume(ctx, e.volume(m.UserID)); err != nil {
						return err
					}
				}
			}
			if err := e.own.removeVolume(ctx, e.mover(m.UserID).name); err != nil { // of one that was cut short
				return err
			}
			return e.q.TidyMove(ctx, m.ID)
		}()
		if err != nil {
			log.Printf("moves: environment %d: %v", m.UserID, err)
		}
	}
}

// ---- For administrators ----

func (a *App) movePerson(w http.ResponseWriter, r *http.Request, actor db.User) error {
	var in struct {
		Server int64
		Empty  bool // their server is lost and there is no copy: any other server, without files
	}
	if err := read(r, &in); err != nil {
		return err
	}
	person, err := a.q.User(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	env := a.envs.of(person.ID)
	a.envs.placing.Lock()
	defer a.envs.placing.Unlock()
	if in.Empty {
		if in.Server, err = a.envs.roomiest(r.Context(), person.ID, env.server.Load()); err != nil {
			return err
		}
	}
	name, err := a.serverName(r.Context(), in.Server)
	if err != nil {
		return err
	}
	if in.Empty {
		if err := a.envs.Move(r.Context(), person.ID, in.Server, true, true); err != nil {
			return err
		}
		return a.noted(w, r, actor, "start empty", person.Email+" on "+name)
	}
	if env.server.Load() == 0 { // there is nothing to move
		at, err := a.q.PlaceEnvironment(r.Context(), db.PlaceEnvironmentParams{UserID: person.ID, ServerID: &in.Server})
		if err != nil {
			return err
		}
		env.server.Store(at)
	} else if err := a.envs.Move(r.Context(), person.ID, in.Server, false, false); err != nil {
		return err
	}
	return a.noted(w, r, actor, "move", person.Email+" to "+name)
}

// stayPerson stops a move, if their files are not on the other server yet.
func (a *App) stayPerson(w http.ResponseWriter, r *http.Request, actor db.User) error {
	person, err := a.q.User(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	env := a.envs.of(person.ID)
	env.use.Lock()
	if env.leave != nil {
		env.leave()
	}
	env.use.Unlock()
	return a.noted(w, r, actor, "stop move", person.Email)
}

// emptyServer moves everyone on a server to the others, and has it take nobody else.
func (a *App) emptyServer(w http.ResponseWriter, r *http.Request, actor db.User) error {
	return a.moveEveryone(w, r, actor, "empty server", false)
}

// recoverServer brings everyone on a server that is lost to the others, with their files from the last copy.
func (a *App) recoverServer(w http.ResponseWriter, r *http.Request, actor db.User) error {
	if len(a.Restic) == 0 {
		return problem{http.StatusConflict, "There are no copies outside of the servers."}
	}
	if id := pathID(r); id == ownServer || a.envs.server(id).isReady() {
		return problem{http.StatusConflict, "This server answers. Move its people instead."}
	}
	return a.moveEveryone(w, r, actor, "recover server", true)
}

func (a *App) moveEveryone(w http.ResponseWriter, r *http.Request, actor db.User, action string, lost bool) error {
	ctx, id := r.Context(), pathID(r)
	name, err := a.serverName(ctx, id)
	if err != nil {
		return err
	}
	if err := a.q.PauseServer(ctx, id); err != nil {
		return err
	}
	people, err := a.q.PeopleOn(ctx, &id)
	if err != nil {
		return err
	}
	a.envs.placing.Lock()
	defer a.envs.placing.Unlock()
	for _, person := range people {
		if a.envs.isLeaving(person) {
			continue
		}
		to, err := a.envs.roomiest(ctx, person, id)
		if err != nil {
			return err
		}
		if err := a.envs.Move(ctx, person, to, lost, false); err != nil {
			return err
		}
	}
	return a.noted(w, r, actor, action, name)
}

func (e *Environments) isLeaving(id int64) bool {
	env := e.of(id)
	env.use.Lock()
	defer env.use.Unlock()
	return env.leave != nil
}

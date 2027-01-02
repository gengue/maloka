// The control plane: sign-in, one T3 Code per person, shared catalog, spending limits and administration.
package main

import (
	"context"
	"embed"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata" // the image has none

	"platform/db"
	"platform/internal/t3"
	"platform/internal/tunnel"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/sync/singleflight"
)

type App struct {
	Config
	pool        *pgxpool.Pool
	modelCalls  *tunnel.Queue // from environments on other servers, as is the next one
	wayOut      *tunnel.Queue
	q           *db.Queries
	envs        *Environments
	backups     *Backups
	listening   *Listening
	programs    *Programs
	auth        *Auth
	reached     reached // people's computers that are on
	profile     *Profile
	catalogue   catalogue
	earlier     earlier
	renewals    singleflight.Group
	icons       singleflight.Group                                                                    // one choice at a time for each item
	hookTurns   sync.Map                                                                              // by account, a place for each hook's work at a time
	feedbackNow chan struct{}                                                                         // to look at once for what an app has to get
	folderSoon  *time.Timer                                                                           // brings the company's files to the assistants
	updates     sync.Mutex                                                                            // held while a program is changed for another version
	spending    chan struct{}                                                                         // one place, for the call to a model that is being written down against the limits
	asks        func(ctx context.Context, account db.User, first bool, q t3.Question) (string, error) // asks an assistant
	google      func(context.Context) (*oidc.Provider, error)                                         // who signs what Google Chat sends
}

//go:embed db/migrations/*.sql
var migrations embed.FS

// migrate runs the numbered files that this database has not seen, each once and in order.
func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		var done int
		if _, err := tx.Exec(ctx, "select pg_advisory_xact_lock(1)"); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "create table if not exists migrations (id int primary key)"); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, "select coalesce(max(id), 0) from migrations").Scan(&done); err != nil {
			return err
		}
		for n := done + 1; ; n++ {
			text, err := migrations.ReadFile(fmt.Sprintf("db/migrations/%02d.sql", n))
			if err != nil {
				return nil
			}
			if _, err := tx.Exec(ctx, string(text)); err != nil {
				return fmt.Errorf("migration %d: %w", n, err)
			}
			if _, err := tx.Exec(ctx, "insert into migrations values ($1)", n); err != nil {
				return err
			}
		}
	})
}

// connect opens the database without its JIT: compiling the sums of what was used costs more than it saves.
// It is not in DATABASE_URL because pg_dump and psql refuse it there.
func connect(ctx context.Context, url string) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	if _, set := config.ConnConfig.RuntimeParams["jit"]; !set {
		config.ConnConfig.RuntimeParams["jit"] = "off"
	}
	// Renewing a sign-in holds a connection while the other service answers. pgx's own limit is 4 on a small machine.
	config.MaxConns = max(config.MaxConns, 20)
	// Calls to models wait for the one that is connecting. pgx's own limit is two minutes.
	if config.ConnConfig.ConnectTimeout == 0 {
		config.ConnConfig.ConnectTimeout = 10 * time.Second
	}
	return pgxpool.NewWithConfig(ctx, config)
}

// inTx does all of it or nothing.
func inTx(ctx context.Context, pool *pgxpool.Pool, do func(q *db.Queries) error) error {
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error { return do(db.New(tx)) })
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if len(os.Args) == 2 && os.Args[1] == "worker" {
		if err := work(ctx); err != nil {
			log.Fatal(err)
		}
		return
	}
	config := loadConfig()
	pool, err := connect(ctx, config.DatabaseURL)
	if err != nil {
		log.Fatal(err)
	}
	for tries := 0; pool.Ping(ctx) != nil; tries++ {
		if tries > 30 {
			log.Fatal("the database does not answer")
		}
		time.Sleep(time.Second)
	}
	if len(os.Args) > 1 {
		if err := command(ctx, config, pool, os.Args[1:]); err != nil {
			log.Fatal(err)
		}
		return
	}
	if err := migrate(ctx, pool); err != nil {
		log.Fatal(err)
	}
	app := &App{Config: config, pool: pool, q: db.New(pool), modelCalls: tunnel.NewQueue(), wayOut: tunnel.NewQueue(), feedbackNow: make(chan struct{}, 1),
		spending: make(chan struct{}, 1)}
	app.folderSoon = app.newFolderSoon()
	if err := app.q.NameOwners(ctx, config.Owners); err != nil { // those already signed in do not sign in again
		log.Fatal(err)
	}
	if app.profile, err = newProfile(os.Getenv("PROFILE_URL"), os.Getenv("PROFILE_BODY"), os.Getenv("PROFILE_HEADERS"), os.Getenv("PROFILE_TEMPLATE")); err != nil {
		log.Fatal(err)
	}
	app.auth = &Auth{Config: config, q: app.q, provider: provider(config.Issuer), arrived: func(user db.User) { go app.learn(user) }}
	app.envs = newEnvironments(config, app.q)
	app.envs.news = app.tellNews
	if err := app.envs.learnPlaces(ctx); err != nil {
		log.Fatal(err)
	}
	if err := app.q.CutMoves(ctx); err != nil {
		log.Fatal(err)
	}
	t3.Transport.DialContext = app.envs.dial
	go app.reached.watch(ctx)
	app.programs = &Programs{App: app, all: map[int64]*environment{}}
	app.backups = &Backups{App: app, now: make(chan struct{}, 1)}
	app.listening = &Listening{App: app, now: make(chan struct{}, 1)}
	if err := app.envs.tidyServer(ctx, app.envs.own); err != nil {
		log.Println("backup:", err)
	}
	if err := app.envs.WriteCompany(ctx); err != nil {
		log.Fatal(err)
	}
	app.asks = app.ask
	if app.envs.authorities, err = app.trusted(); err != nil {
		log.Println("programs with a key will not work:", err)
	}
	app.google = provider(config.GoogleURL)
	if err := app.resumeHooks(ctx); err != nil {
		log.Println("hooks:", err)
	}
	go app.envs.Watch(ctx)
	go app.watchModels(ctx)
	go app.programs.Watch(ctx)
	go app.backups.Watch(ctx)
	go app.watchTools(ctx)
	go app.resume(ctx)
	go app.mailboxes(ctx)
	go app.watchMail(ctx)
	go app.listening.Watch(ctx)
	go app.pickIcons(ctx)
	go app.watchFeedback(ctx)

	serve := func(addr string, h http.Handler, more ...*tunnel.Queue) *http.Server {
		s := &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 10 * time.Second, ConnContext: rememberServer}
		own, err := net.Listen("tcp", addr)
		if err != nil {
			log.Fatal(err)
		}
		listeners := []net.Listener{own}
		for _, one := range more {
			listeners = append(listeners, one)
		}
		for _, one := range listeners {
			go func() {
				if err := s.Serve(one); err != http.ErrServerClosed {
					log.Fatal(err)
				}
			}()
		}
		return s
	}
	servers := []*http.Server{
		serve(":8080", app.routes()),
		serve(":8090", &ModelProxy{App: app}, app.modelCalls),
		serve(":8091", &Egress{App: app}, app.wayOut),
	}
	log.Println("ready")
	<-ctx.Done()
	done, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for _, s := range servers {
		s.Shutdown(done)
	}
}

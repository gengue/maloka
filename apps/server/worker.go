package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"platform/internal/tunnel"

	"github.com/coder/websocket"
)

// A worker is what runs on every server but the platform's own: "platform worker", from the same image. It knows nothing
// about people. It calls the platform, and passes on what the platform asks of this server's Docker and environments, and
// what those environments ask of the platform.

const workerVersion = "1" // raise it when the two sides would no longer understand each other

// What the platform opens, by name. An address of an environment is the name of its connection.
const (
	toDocker = "docker"
	toShelf  = "shelf"
)

func work(ctx context.Context) error {
	platform, token, dir := os.Getenv("APP_URL"), os.Getenv("WORKER_TOKEN"), cmp.Or(os.Getenv("SHARED_DIR"), "/shared")
	subnet, err := strconv.Atoi(os.Getenv("SUBNET"))
	if err != nil || platform == "" || token == "" {
		return errors.New("start it with the command that Admin, Server gives")
	}
	self, _ := os.Hostname()
	shelves := tunnel.NewQueue()
	go http.Serve(shelves, workerRoutes(localShelf{dir, self}))
	var link atomic.Pointer[tunnel.Link]
	for _, port := range []string{"8090", "8091"} {
		listener, err := net.Listen("tcp", ":"+port)
		if err != nil {
			return err
		}
		go pass(ctx, listener, port, &link)
	}
	environments := netip.PrefixFrom(netip.AddrFrom4([4]byte{10, byte(subnet)}), 16)
	open := func(name string) (func(net.Conn), error) {
		var out net.Conn
		var err error
		switch at, wrong := netip.ParseAddrPort(name); {
		case name == toShelf:
			return shelves.Add, nil
		case name == toDocker:
			out, err = net.Dial("unix", "/var/run/docker.sock")
		case wrong != nil || !environments.Contains(at.Addr()):
			err = errors.New("not an address of an environment")
		default:
			out, err = (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, "tcp", name)
		}
		return func(in net.Conn) { tunnel.Join(in, out) }, err
	}
	for wait := time.Second; ctx.Err() == nil; {
		began := time.Now()
		err := join(ctx, platform, token, &link, open)
		log.Println("not connected:", err)
		if wait = min(2*wait, 30*time.Second); time.Since(began) > time.Minute {
			wait = time.Second
		}
		select {
		case <-ctx.Done():
		case <-time.After(wait):
		}
	}
	return nil
}

func join(ctx context.Context, platform, token string, current *atomic.Pointer[tunnel.Link], open func(string) (func(net.Conn), error)) error {
	dialing, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	conn, res, err := websocket.Dial(dialing, platform+"/company/worker", &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": {"Bearer " + token}, "X-Worker": {workerVersion}}})
	if err != nil {
		if res != nil && res.StatusCode == http.StatusUnauthorized {
			return errors.New("the platform does not know this server any more")
		}
		return err
	}
	conn.SetReadLimit(-1)
	link, err := tunnel.Over(websocket.NetConn(ctx, conn, websocket.MessageBinary), true)
	if err != nil {
		return err
	}
	defer link.Close()
	current.Store(link)
	log.Println("connected to", platform)
	link.Serve(open)
	return errors.New("the connection ended")
}

// pass takes what environments ask of the platform to it, with the address of who asks.
func pass(ctx context.Context, listener net.Listener, port string, link *atomic.Pointer[tunnel.Link]) {
	for {
		in, err := listener.Accept()
		if err != nil {
			log.Fatal(err)
		}
		go func() {
			to := link.Load()
			if to == nil {
				in.Close()
				return
			}
			out, err := to.Dial(ctx, port+" "+in.RemoteAddr().String())
			if err != nil {
				in.Close()
				return
			}
			tunnel.Join(in, out)
		}()
	}
}

var folders = regexp.MustCompile(`^(company|[1-9][0-9]*/catalog)$`)

// workerRoutes are what a worker does with its server's shared folder.
func workerRoutes(s localShelf) http.Handler {
	m := http.NewServeMux()
	do := func(pattern string, f func(r *http.Request) (any, error)) {
		m.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			out, err := f(r)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			w.Write(encode(out))
		})
	}
	folder := func(r *http.Request) (string, error) {
		name := r.FormValue("folder")
		if !folders.MatchString(name) {
			return "", fmt.Errorf("not a folder: %q", name)
		}
		return filepath.Join(s.dir, name), nil
	}
	do("GET /state", func(r *http.Request) (any, error) { return s.state(r.Context()) })
	do("POST /handoff/{id}", func(r *http.Request) (any, error) { return nil, s.prepare(r.Context(), pathID(r)) })
	do("GET /handoff/{id}/{name}", func(r *http.Request) (any, error) {
		return s.token(r.Context(), pathID(r), r.PathValue("name")), nil
	})
	do("DELETE /people/{id}", func(r *http.Request) (any, error) {
		if pathID(r) <= 0 {
			return nil, errors.New("nobody")
		}
		return nil, s.remove(r.Context(), pathID(r))
	})
	do("POST /files", func(r *http.Request) (any, error) {
		root, err := folder(r)
		if err != nil {
			return nil, err
		}
		var list []paper
		if err := json.NewDecoder(r.Body).Decode(&list); err != nil {
			return nil, err
		}
		if filepath.Base(root) == "catalog" { // containers have it in front of them
			if err := os.MkdirAll(filepath.Join(root, "profile.d"), 0o755); err != nil {
				return nil, err
			}
		}
		return compare(root, list)
	})
	do("PUT /files", func(r *http.Request) (any, error) {
		root, err := folder(r)
		if err != nil {
			return nil, err
		}
		return nil, unwrap(root, r.Body)
	})
	return m
}

// joinScript is what an administrator runs on a new server. It takes the platform's own image from the platform, so the
// server needs nothing but Docker.
func joinScript(app, code, prefix string, subnet int, arch, image string) string {
	names := map[string]string{"amd64": "x86_64|amd64", "arm64": "aarch64|arm64"}
	return strings.NewReplacer("{app}", inShell(app), "{code}", inShell(code), "{prefix}", prefix, "{subnet}", strconv.Itoa(subnet),
		"{machines}", cmp.Or(names[arch], arch), "{arch}", arch, "{image}", inShell(image)).Replace(joinText)
}

const joinText = `#!/bin/sh
# Connects this server to the platform. It runs one container, which has control of Docker and so of this server.
set -eu
say() { echo "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || docker info > /dev/null 2>&1 || say "Run it as root, or as someone who can use Docker."
command -v docker > /dev/null || say "Install Docker first: https://docs.docker.com/engine/install/"
version=$(docker version --format '{{.Server.Version}}') || say "Docker is not running."
[ "${version%%.*}" -ge 28 ] || say "Docker has to be version 28 or later. This one is $version."
case $(uname -m) in {machines}) ;; *) say "This server needs the same kind of processor as the platform: {arch}." ;; esac
! docker ps -a --format '{{.Names}}' | grep -q '^{prefix}-platform-1$' || say "The platform itself runs here."
token=$(curl -fsS -X POST -H "X-Code: "{code} {app}/company/worker/token) || say "The command is no longer valid. Ask for another one in Admin, Server."
echo "Getting the image..."
curl -fsS -H "Authorization: Bearer $token" {app}/company/worker/image | docker load > /dev/null
docker rm -f {prefix}-worker > /dev/null 2>&1 || true
WORKER_TOKEN=$token APP_URL={app} docker run -d --name {prefix}-worker --restart unless-stopped \
  -e WORKER_TOKEN -e APP_URL -e SUBNET={subnet} -e PREFIX={prefix} --label {prefix}=worker \
  -v /var/run/docker.sock:/var/run/docker.sock -v {prefix}-shared:/shared {image} worker > /dev/null
echo "Connected. Admin, Server shows it in a moment."
`

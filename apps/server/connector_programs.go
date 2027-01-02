package main

import (
	"bytes"
	"cmp"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path"
	"slices"
	"strings"
	"sync"
	"time"

	"platform/db"
)

// Programs that read their key from a variable (gh, for example) get a stand-in there. On its way to the one host it is
// for, the stand-in is changed for the key. Only for that host the way out opens the TLS connection.

// standIn is no secret: it is worth nothing anywhere else, and nothing without the environment's own pass.
func standIn(env string) string { return "held-by-the-workspace-" + strings.ToLower(env) }

// wordOf is what a connector's program has for its key. Uploaded ones each have their own, as two could read the same variable.
func wordOf(c db.ConnectorsForRow) string {
	if c.Command != "" {
		return "held-for-" + c.Command + "-by-the-workspace"
	}
	return standIn(c.Env)
}

// Variables that would change how the environment itself works.
var reservedEnv = append([]string{"PATH", "HOME", "SHELL", "USER", "TZ", "NODE_OPTIONS", "OPENROUTER_API_KEY", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "LD_PRELOAD", "BASH_ENV", "ENV"}, trustNames...)

// Where programs look for the authorities to trust.
var trustNames = []string{"SSL_CERT_FILE", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "GIT_SSL_CAINFO", "NODE_EXTRA_CA_CERTS"}

// cliEnv is what an environment is started with, so that its programs find the stand-ins and trust our way out. Those that
// an administrator uploaded do not need it: each is started with its own.
func cliEnv(list []db.ConnectorsForRow) []string {
	var names []string
	for _, c := range list {
		if c.Kind == "cli" && c.Ready && c.Command == "" && !slices.Contains(names, c.Env) {
			names = append(names, c.Env)
		}
	}
	if len(names) == 0 {
		return nil
	}
	slices.Sort(names)
	var out []string
	for _, name := range names {
		out = append(out, name+"="+standIn(name))
	}
	for _, name := range trustNames {
		out = append(out, name+"=/catalog/ca.pem")
	}
	return append(out, gitEnv(list)...)
}

const gitLabToken, gitHubToken, gitHub = "GITLAB_TOKEN", "GH_TOKEN", "https://github.com"

// isGitLab says whether a connector is glab's.
func isGitLab(c db.ConnectorsForRow) bool {
	return c.Kind == "cli" && c.Command == "" && c.Env == gitLabToken
}

// isGitHub says whether a connector is gh's. Git has another address there than programs.
func isGitHub(c db.ConnectorsForRow) bool {
	return c.Kind == "cli" && c.Command == "" && c.Env == gitHubToken && isAt(c.Url, "api.github.com:443")
}

// hostsOf are the addresses besides its own that get a connector's key.
func hostsOf(c db.ConnectorsForRow) []string {
	if isGitHub(c) {
		return append([]string{gitHub}, c.Hosts...)
	}
	return c.Hosts
}

// gitEnv points glab, which T3 Code uses for merge requests, and git at the GitLab and the GitHub that a person connected.
func gitEnv(list []db.ConnectorsForRow) (out []string) {
	var git [][2]string
	var sites []string // start.sh writes them in glab's settings
	signedIn := func(site, host, who string, c db.ConnectorsForRow) {
		git = append(git, [2]string{"http." + site + ".extraHeader", "Authorization: Basic " + base64.StdEncoding.EncodeToString([]byte(who+":"+wordOf(c)))},
			// There is no SSH in an environment.
			[2]string{"url." + site + ".insteadOf", "git@" + host + ":"}, [2]string{"url." + site + ".insteadOf", "ssh://git@" + host + "/"})
	}
	for _, c := range list {
		if c.Ready && isGitHub(c) {
			signedIn(gitHub+"/", "github.com", "x-access-token", c)
			continue
		}
		at, err := url.Parse(c.Url)
		if err != nil || !c.Ready || !isGitLab(c) {
			continue
		}
		under := strings.Trim(at.Path, "/")
		if sites == nil {
			// "OAuth" sends the key in Authorization, where GitLab takes both a sign-in's and a personal one.
			out = []string{"GITLAB_HOST=" + at.Host, "GLAB_IS_OAUTH2=true", "GLAB_GIT_PROTOCOL=https", "GLAB_CHECK_UPDATE=false", "GLAB_SEND_TELEMETRY=false"}
		}
		sites = append(sites, strings.TrimSuffix(at.Host+"/"+under, "/"))
		signedIn("https://"+sites[len(sites)-1]+"/", at.Hostname(), "oauth2", c)
	}
	for i, one := range git {
		out = append(out, fmt.Sprintf("GIT_CONFIG_KEY_%d=%s", i, one[0]), fmt.Sprintf("GIT_CONFIG_VALUE_%d=%s", i, one[1]))
	}
	if len(sites) > 0 {
		out = append(out, "GITLAB_SITES="+strings.Join(sites, " "))
	}
	if len(git) > 0 {
		// Some have another name for SSH, which is not known here. With this answer T3 Code clones over https by itself.
		out = append(out, fmt.Sprintf("GIT_CONFIG_COUNT=%d", len(git)), `GIT_SSH_COMMAND=echo "Permission denied (publickey). Use https." >&2; exit 255 #`)
	}
	return out
}

// cliFor finds the programs' connectors that a connection is for, if any.
func (e *Egress) cliFor(ctx context.Context, user db.User, host string) []db.ConnectorsForRow {
	list, err := e.q.ConnectorsFor(ctx, user.ID)
	if err != nil {
		log.Println("egress:", err)
	}
	return slices.DeleteFunc(list, func(c db.ConnectorsForRow) bool {
		return c.Kind != "cli" || !c.Ready || !slices.ContainsFunc(append([]string{c.Url}, hostsOf(c)...), func(at string) bool { return isAt(at, host) })
	})
}

func isAt(address, host string) bool {
	at, err := url.Parse(address)
	return err == nil && at.Host != "" && strings.ToLower(at.Hostname())+":"+cmp.Or(at.Port(), "443") == strings.ToLower(host)
}

// getsKey: the whole site of a connector's address does, and of its other hosts only what is under their path.
func getsKey(c db.ConnectorsForRow, to *url.URL) bool {
	if isAt(c.Url, to.Host) {
		return true
	}
	return slices.ContainsFunc(hostsOf(c), func(host string) bool {
		at, err := url.Parse(host)
		if err != nil || !isAt(host, to.Host) {
			return false
		}
		under := strings.TrimSuffix(at.Path, "/")
		if under == "" {
			return true
		}
		// A path that others could read in another way gets nothing.
		if to.RawPath != "" || strings.ContainsAny(to.Path, "\\;%") || strings.TrimSuffix(to.Path, "/") != path.Clean(to.Path) {
			return false
		}
		return to.Path == under || strings.HasPrefix(to.Path, under+"/")
	})
}

// open answers a connection as the host itself, and passes each request on with the key in the stand-in's place.
func (e *Egress) open(ctx context.Context, in net.Conn, user db.User, host string, list []db.ConnectorsForRow) {
	name, _, _ := net.SplitHostPort(host)
	cert, err := e.certFor(name)
	if err != nil {
		log.Printf("egress of user %d: %v", user.ID, err)
		in.Close()
		return
	}
	way := http.DefaultTransport // an administrator chose this host, which may be the company's own
	if slices.ContainsFunc(list, func(c db.ConnectorsForRow) bool { return c.OwnerID != nil }) {
		way = egressTransport
	}
	proxy := &httputil.ReverseProxy{FlushInterval: -1, Transport: standing{e, user, way},
		Rewrite: func(p *httputil.ProxyRequest) {
			p.Out.URL.Scheme, p.Out.URL.Host, p.Out.Host = "https", host, name // never the host that the request names
			p.Out.URL.RawQuery = p.In.URL.RawQuery                             // as it was sent, also what Go cannot read
			p.Out.Header.Del("Accept-Encoding")
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			log.Printf("connector %s: %v", list[0].Slug, err)
			refuse(w, http.StatusBadGateway, list[0].Title+" does not answer")
		}}
	one := &single{conn: tls.Server(in, &tls.Config{Certificates: []tls.Certificate{cert}, NextProtos: []string{"http/1.1"}}), done: make(chan struct{})}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { forward(proxy, w, r) }), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: time.Minute,
		BaseContext: func(net.Listener) context.Context {
			return context.WithValue(context.Background(), fromServer{}, ctx.Value(fromServer{}))
		}, ConnState: func(_ net.Conn, s http.ConnState) {
			if s == http.StateClosed || s == http.StateHijacked {
				one.Close()
			}
		}}
	server.Serve(one)
}

type standing struct {
	e    *Egress
	user db.User
	next http.RoundTripper
}

func (s standing) RoundTrip(r *http.Request) (*http.Response, error) {
	if !s.e.envs.livesThere(r.Context(), s.user.ID) {
		return nil, errors.New("they are on another server now")
	}
	var used []string
	for _, c := range s.e.cliFor(r.Context(), s.user, r.URL.Host) { // asked again each time: a connection can outlive what one may do
		word := wordOf(c)
		if !carries(r.Header, word) || !getsKey(c, r.URL) {
			continue
		}
		key, err := s.e.keyOf(r.Context(), c, s.user.ID)
		if err != nil {
			log.Printf("connector %s for user %d: %v", c.Slug, s.user.ID, err)
			body := connectAgain(c.Title)
			return &http.Response{StatusCode: http.StatusForbidden, Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1, Header: http.Header{"Content-Type": {"text/plain"}},
				Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body)), Request: r}, nil
		}
		used = append(used, swap(r.Header, word, key)...)
	}
	res, err := s.next.RoundTrip(r)
	if err != nil {
		return nil, err
	}
	for _, value := range used {
		if err := hide(res, value); err != nil {
			res.Body.Close()
			return nil, err
		}
	}
	return res, nil
}

func basic(value string) (string, bool) {
	coded, ok := strings.CutPrefix(value, "Basic ")
	raw, err := base64.StdEncoding.DecodeString(coded)
	return string(raw), ok && err == nil
}

func carries(h http.Header, word string) bool {
	for _, values := range h {
		for _, v := range values {
			if raw, ok := basic(v); strings.Contains(v, word) || ok && strings.Contains(raw, word) {
				return true
			}
		}
	}
	return false
}

// swap returns the headers it changed, as they are now.
func swap(h http.Header, word, key string) (now []string) {
	for _, values := range h {
		for i, v := range values {
			if raw, ok := basic(v); ok && strings.Contains(raw, word) {
				values[i] = "Basic " + base64.StdEncoding.EncodeToString([]byte(strings.ReplaceAll(raw, word, key)))
			} else if strings.Contains(v, word) {
				values[i] = strings.ReplaceAll(v, word, key)
			} else {
				continue
			}
			now = append(now, values[i], key)
		}
	}
	return now
}

// single is a listener with one connection.
type single struct {
	conn net.Conn
	once sync.Once
	end  sync.Once
	done chan struct{}
}

func (s *single) Accept() (c net.Conn, err error) {
	s.once.Do(func() { c = s.conn })
	if c != nil {
		return c, nil
	}
	<-s.done
	return nil, net.ErrClosed
}
func (s *single) Close() error   { s.end.Do(func() { close(s.done) }); return nil }
func (s *single) Addr() net.Addr { return s.conn.LocalAddr() }

// ---- Our own authority ----

// authority comes from the server's secret, so nothing is stored and every copy of this server has the same one.
func (a *App) authority() (*x509.Certificate, *ecdsa.PrivateKey, error) {
	raw, err := hkdf.Key(sha256.New, []byte(a.Secret), nil, "way out", 32)
	if err != nil {
		return nil, nil, err
	}
	key, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)
	if err != nil {
		return nil, nil, err
	}
	about := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: a.Product + " way out"},
		NotBefore: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), NotAfter: time.Date(2046, 1, 1, 0, 0, 0, 0, time.UTC),
		IsCA: true, BasicConstraintsValid: true, MaxPathLenZero: true, KeyUsage: x509.KeyUsageCertSign}
	der, err := x509.CreateCertificate(nil, about, about, &key.PublicKey, key) // no randomness: always the same bytes
	if err != nil {
		return nil, nil, err
	}
	cert, err := x509.ParseCertificate(der)
	return cert, key, err
}

func (a *App) certFor(host string) (tls.Certificate, error) {
	ca, by, err := a.authority()
	if err != nil {
		return tls.Certificate{}, err
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	number, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
	if err != nil {
		return tls.Certificate{}, err
	}
	about := &x509.Certificate{SerialNumber: number, Subject: pkix.Name{CommonName: host}, DNSNames: []string{host},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, about, ca, &key.PublicKey, by)
	return tls.Certificate{Certificate: [][]byte{der, ca.Raw}, PrivateKey: key}, err
}

// trusted is the usual list of authorities plus ours, for the environment's programs.
func (a *App) trusted() ([]byte, error) {
	ca, _, err := a.authority()
	if err != nil {
		return nil, err
	}
	usual, err := os.ReadFile(cmp.Or(os.Getenv("SSL_CERT_FILE"), "/etc/ssl/certs/ca-certificates.crt"))
	if err != nil {
		return nil, err
	}
	return append(append(bytes.TrimSpace(usual), '\n'), pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: ca.Raw})...), nil
}

package main

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"slices"
	"strings"
	"syscall"
	"time"

	"platform/db"
)

// Egress is the only way from an environment to the internet. It asks for the person's pass and refuses private addresses.
type Egress struct{ *App }

// Checked on the address actually dialled, so a name that points inside does not get through.
var publicOnly = &net.Dialer{Timeout: 10 * time.Second, Control: func(_, address string, _ syscall.RawConn) error {
	to, err := netip.ParseAddrPort(address)
	if err != nil {
		return err
	}
	if !public(to.Addr().Unmap()) || (to.Port() != 80 && to.Port() != 443 && to.Port() != 22) {
		return errors.New("address not allowed")
	}
	return nil
}}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("64:ff9b::/96"), netip.MustParsePrefix("2002::/16"),
}

func public(ip netip.Addr) bool {
	for _, p := range reserved {
		if p.Contains(ip) {
			return false
		}
	}
	return ip.IsGlobalUnicast() && !ip.IsPrivate()
}

var egressTransport = &http.Transport{DialContext: publicOnly.DialContext, Proxy: nil, MaxIdleConnsPerHost: 2, IdleConnTimeout: 30 * time.Second}

func (e *Egress) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var user db.User
	var ok, app bool
	var pass string
	if sent := r.Header.Get("Proxy-Authorization"); sent != "" {
		raw, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(sent, "Basic "))
		_, pass, _ = strings.Cut(string(raw), ":")
		if user, ok = e.envs.Holder(r.Context(), pass); !ok {
			var row db.ProgramRow
			if row, app = e.programBy(r.Context(), pass); app {
				if ok = reaches(row, r); !ok {
					http.Error(w, "This app is not allowed to reach "+r.URL.Hostname(), http.StatusForbidden)
					return
				}
			}
		}
	} else {
		user, ok = e.envs.At(r.Context(), r.RemoteAddr) // Chrome cannot be given a pass beforehand
	}
	if !ok {
		w.Header().Set("Proxy-Authenticate", `Basic realm="environment"`)
		w.WriteHeader(http.StatusProxyAuthRequired)
		return
	}
	if r.Method != http.MethodConnect {
		if !r.URL.IsAbs() {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		(&httputil.ReverseProxy{Rewrite: func(p *httputil.ProxyRequest) { p.Out.URL.RawQuery = p.In.URL.RawQuery }, Transport: egressTransport, FlushInterval: -1,
			ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) { w.WriteHeader(http.StatusBadGateway) }}).ServeHTTP(w, r)
		return
	}
	var list []db.ConnectorsForRow
	// The keys of programs are the owner's, and a browser does not trust us in the place of a site.
	if !app && !strings.HasPrefix(r.UserAgent(), "Mozilla/") {
		list = e.cliFor(r.Context(), user, r.Host)
	}
	if len(list) > 0 {
		w.WriteHeader(http.StatusOK)
		in, buffered, err := http.NewResponseController(w).Hijack()
		if err != nil {
			log.Printf("egress of user %d: %v", user.ID, err)
			return
		}
		e.open(r.Context(), resumed{in, buffered}, user, r.Host, list)
		return
	}
	out, err := publicOnly.DialContext(r.Context(), "tcp", r.Host)
	if err != nil {
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	defer out.Close()
	w.WriteHeader(http.StatusOK)
	in, buffered, err := http.NewResponseController(w).Hijack()
	if err != nil {
		log.Printf("egress of user %d: %v", user.ID, err)
		return
	}
	defer in.Close()
	if app { // what stays open ends when it is no longer allowed
		done := make(chan struct{})
		defer close(done)
		go func() {
			for {
				select {
				case <-done:
					return
				case <-time.After(10 * time.Second):
					if row, ok := e.programBy(context.Background(), pass); !ok || !reaches(row, r) {
						in.Close()
						out.Close()
						return
					}
				}
			}
		}()
	}
	go func() {
		io.Copy(out, buffered)
		out.(*net.TCPConn).CloseWrite()
	}()
	io.Copy(in, out)
}

// resumed is a connection of which something may have been read already: a quick program starts before we take it over.
type resumed struct {
	net.Conn
	read io.Reader
}

func (c resumed) Read(p []byte) (int, error) { return c.read.Read(p) }

// reaches says whether an app may go where a request does. For CONNECT Go puts the target in the URL's host as well.
func reaches(row db.ProgramRow, r *http.Request) bool {
	port := r.URL.Port()
	return (port == "443" || port == "80" || port == "" && r.Method != http.MethodConnect) && slices.Contains(mayHave(row.Program).Hosts, strings.ToLower(r.URL.Hostname()))
}

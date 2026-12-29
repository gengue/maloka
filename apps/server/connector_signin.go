package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"platform/db"

	"github.com/jackc/pgx/v5"
	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/oauthex"
	"golang.org/x/oauth2"
)

// ---- Finding out how to sign in ----

// Door is what the other system says about how people sign in to it, and who we are there.
type Door struct {
	Issuer                                              string
	AuthURL, TokenURL, Resource, ClientID, ClientSecret string
	RevokeURL                                           string
	Scopes                                              []string
	Style                                               oauth2.AuthStyle
	NamesIssuer                                         bool // its answers always say who they come from
	Exchange                                            *Exchange
}

// Entry is what an administrator may have to say about it: an application made by hand, and where to sign in if the
// system does not tell.
type Entry struct {
	Issuer       string   `json:"issuer" yaml:"issuer"`
	AuthURL      string   `json:"authorize" yaml:"authorize"`
	TokenURL     string   `json:"token" yaml:"token"`
	RevokeURL    string   `json:"revoke" yaml:"revoke"`
	ClientID     string   `json:"clientId" yaml:"client-id"`
	ClientSecret string   `json:"clientSecret" yaml:"-"`
	Tenant       string   `json:"tenant" yaml:"-"`                    // of the company there, for {tenant} in the addresses
	Resource     string   `json:"resource,omitempty" yaml:"resource"` // what the server calls itself, if that is not its address
	Scopes       []string `json:"scopes" yaml:"scopes"`
	Register     bool     `json:"register,omitempty" yaml:"register"` // it says that it reads our document, but then refuses it

	Exchange *Exchange `json:"exchange,omitempty" yaml:"exchange"`
}

var tenantFormat = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$`)

// With these, Microsoft signs in people of any company, or with an account of their own. The number is that of consumers.
var anyTenant = []string{"common", "organizations", "consumers", "9188040d-6c67-4c5b-b112-36a304b66dad"}

// at completes the addresses: with the company's tenant, and those that are only a path, for systems that each company can have
// on a site of its own. Without a good tenant they stay unfinished, and findDoor does not take them.
func (e Entry) at(site *url.URL) Entry {
	tenant := strings.TrimSpace(e.Tenant)
	good := tenantFormat.MatchString(tenant) && !slices.Contains(anyTenant, strings.ToLower(tenant))
	for _, one := range []*string{&e.Issuer, &e.AuthURL, &e.TokenURL, &e.RevokeURL} {
		if good {
			*one = strings.ReplaceAll(*one, "{tenant}", tenant)
		}
		if strings.HasPrefix(*one, "/") && !inBraces(*one) { // or the braces would be hidden as %7B
			path, query, _ := strings.Cut(*one, "?")
			to := site.JoinPath(path)
			to.RawQuery = query
			*one = to.String()
		}
	}
	return e
}

// inBraces: something in braces still has to be put in its place in one of them, also if the braces are written as %7B.
func inBraces(addresses ...string) bool {
	return slices.ContainsFunc(addresses, func(one string) bool {
		if strings.ContainsAny(one, "{}") {
			return true
		}
		at, err := url.Parse(one)
		if err != nil {
			return false // not an address, which others say
		}
		query, _ := url.QueryUnescape(at.RawQuery) // may have braces of its own, such as JSON
		return strings.ContainsAny(at.Path, "{}") || strings.Contains(query, "{tenant}")
	})
}

func (e Entry) inBraces() bool {
	if x := e.Exchange; x != nil && inBraces(x.Address, x.Renew) {
		return true
	}
	return inBraces(e.Issuer, e.AuthURL, e.TokenURL, e.RevokeURL, e.Resource)
}

// Exchange is for a system where people sign in with an account of somewhere else, and that gives its own key for it. Both
// addresses are sent JSON and answer with a key, a "refresh_token" and, unless the key says it, when it ends ("expires_in").
type Exchange struct {
	Address string `json:"address" yaml:"address"` // is sent the other key, as "access_token"
	Renew   string `json:"renew" yaml:"renew"`     // is sent the "refresh_token". Without it, people sign in again when the key ends
	Key     string `json:"key" yaml:"key"`         // the name of the key in the answers; access_token unless said
}

func (d Door) config(app string) *oauth2.Config {
	return &oauth2.Config{ClientID: d.ClientID, ClientSecret: d.ClientSecret, Scopes: d.Scopes, RedirectURL: app + "/connected",
		Endpoint: oauth2.Endpoint{AuthURL: d.AuthURL, TokenURL: d.TokenURL, AuthStyle: d.Style}}
}

// errNeedsApplication: it neither knows us nor lets us introduce ourselves.
var errNeedsApplication = errors.New("it needs an application made there by hand")

var errTenant = errors.New("its addresses need the company's tenant")

// Where other systems read who we are, instead of registering us (OAuth Client ID Metadata Documents).
const aboutUs = "/connected/application.json"

func clientDocument(app, product string) map[string]any {
	return map[string]any{"client_id": app + aboutUs, "client_name": product, "client_uri": app, "redirect_uris": []string{app + "/connected"},
		"grant_types": []string{"authorization_code", "refresh_token"}, "response_types": []string{"code"}, "token_endpoint_auth_method": "none", "application_type": "web"}
}

func (a *App) whoWeAre(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	json.NewEncoder(w).Encode(clientDocument(a.AppURL, a.Product))
}

// findDoor follows the MCP rules (2026-07-28): the server says who signs people in. There we are the application made by
// hand if there is one, or else our document, or else we register, which those rules keep only for older systems.
func findDoor(ctx context.Context, client *http.Client, address, app, product string, by Entry) (Door, error) {
	d := Door{Issuer: by.Issuer, Resource: cmp.Or(by.Resource, address), Scopes: by.Scopes, ClientID: by.ClientID, ClientSecret: by.ClientSecret, Style: styleOf(by.ClientSecret, nil), Exchange: by.Exchange}
	if by.inBraces() {
		return d, errTenant
	}
	if at, err := url.Parse(address); by.Resource != "" && (err != nil || !strings.HasPrefix(by.Resource, at.Scheme+"://"+at.Host+"/")) {
		return d, errors.New("what it calls itself is on another site") // which would then get keys that are for that one
	}
	if by.AuthURL != "" && by.TokenURL != "" {
		d.AuthURL, d.TokenURL, d.RevokeURL, d.Resource = by.AuthURL, by.TokenURL, by.RevokeURL, ""
		all := []string{by.AuthURL, by.TokenURL, by.RevokeURL}
		if by.Exchange != nil {
			if by.Exchange.Address == "" || by.RevokeURL != "" {
				return d, errors.New("an exchange needs its address, and no way to revoke")
			}
			all = append(all, by.Exchange.Address, by.Exchange.Renew)
		}
		for _, at := range all {
			if to, err := url.Parse(at); at != "" && (err != nil || to.Scheme != "https" && to.Hostname() != "localhost" && to.Hostname() != "127.0.0.1") {
				return d, errors.New("where to sign in must be an https address")
			}
		}
		if d.ClientID == "" {
			return d, errNeedsApplication
		}
		return d, nil
	}
	if d.Issuer == "" {
		if err := d.ask(ctx, client, address, by.Resource); err != nil {
			return d, err
		}
	}
	server, err := auth.GetAuthServerMetadata(ctx, d.Issuer, client)
	if err != nil {
		return d, err
	}
	if server == nil {
		return d, errors.New("it does not say how to sign in")
	}
	if inBraces(d.Issuer, server.AuthorizationEndpoint, server.TokenEndpoint, server.RevocationEndpoint, server.RegistrationEndpoint) {
		return d, errors.New("it gives addresses that are not finished")
	}
	if offered := server.CodeChallengeMethodsSupported; len(offered) > 0 && !slices.Contains(offered, "S256") {
		return d, errors.New("it does not support PKCE")
	}
	d.AuthURL, d.TokenURL, d.RevokeURL, d.NamesIssuer = server.AuthorizationEndpoint, server.TokenEndpoint, server.RevocationEndpoint, server.AuthorizationResponseIssParameterSupported
	if slices.Contains(server.ScopesSupported, "offline_access") && len(d.Scopes) > 0 && !slices.Contains(d.Scopes, "offline_access") {
		d.Scopes = append(slices.Clone(d.Scopes), "offline_access") // or the sign-in would end in an hour
	}
	offered := server.TokenEndpointAuthMethodsSupported
	switch {
	case d.ClientID != "":
		d.Style = styleOf(d.ClientSecret, offered)
		return d, nil
	case !by.Register && server.ClientIDMetadataDocumentSupported && strings.HasPrefix(app, "https://"):
		d.ClientID, d.Style = app+aboutUs, oauth2.AuthStyleInParams
		return d, nil
	case server.RegistrationEndpoint == "":
		return d, errNeedsApplication
	}
	method, kind := "none", "web"
	if len(offered) > 0 && !slices.Contains(offered, method) {
		method = offered[0]
	}
	if strings.HasPrefix(app, "http://localhost") {
		kind = "native"
	}
	us, err := oauthex.RegisterClient(ctx, server.RegistrationEndpoint, &oauthex.ClientRegistrationMetadata{
		ClientName: product, RedirectURIs: []string{app + "/connected"}, TokenEndpointAuthMethod: method, ApplicationType: kind,
		GrantTypes: []string{"authorization_code", "refresh_token"}, ResponseTypes: []string{"code"}, Scope: strings.Join(d.Scopes, " ")}, client)
	if err != nil { // some let their administrator turn this off
		return d, fmt.Errorf("%w: %w", errNeedsApplication, err)
	}
	d.ClientID, d.ClientSecret, d.Style = us.ClientID, us.ClientSecret, oauth2.AuthStyleInParams
	if cmp.Or(us.TokenEndpointAuthMethod, method) == "client_secret_basic" {
		d.Style = oauth2.AuthStyleInHeader
	}
	return d, nil
}

func styleOf(secret string, offered []string) oauth2.AuthStyle {
	if secret != "" && (len(offered) == 0 || slices.Contains(offered, "client_secret_basic")) {
		return oauth2.AuthStyleInHeader
	}
	return oauth2.AuthStyleInParams
}

// companyClient asks about a system that an administrator adds. The library only looks at public addresses. A system in the
// company's own network may name others there; one outside may not, or it could make this server look around inside.
func companyClient(ctx context.Context, host string) *http.Client {
	found, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil || slices.ContainsFunc(found, func(ip netip.Addr) bool { return public(ip.Unmap()) }) {
		return http.DefaultClient
	}
	way := http.DefaultTransport.(*http.Transport).Clone()
	way.DialContext = (&net.Dialer{Timeout: 10 * time.Second}).DialContext
	return &http.Client{Transport: way, Timeout: 30 * time.Second}
}

// ask learns from an MCP server who signs people in to it, and with which permissions if nobody chose them.
func (d *Door) ask(ctx context.Context, client *http.Client, address, told string) error {
	target, err := url.Parse(address)
	if err != nil {
		return err
	}
	chosen := len(d.Scopes) > 0
	origin := target.Scheme + "://" + target.Host
	name, site := address, origin // it may call itself either, unless we were told what
	if told != "" {
		name, site = told, told
	}
	d.Issuer = origin
	rules, scope := announced(ctx, client, address)
	for _, at := range [][2]string{{rules, name}, {origin + "/.well-known/oauth-protected-resource" + strings.TrimSuffix(target.Path, "/"), name},
		{origin + "/.well-known/oauth-protected-resource", site}, {rules, site}} {
		if at[0] == "" {
			continue
		}
		about, err := oauthex.GetProtectedResourceMetadata(ctx, at[0], at[1], client)
		if err != nil || about == nil {
			continue
		}
		d.Resource = about.Resource
		if !chosen {
			d.Scopes = about.ScopesSupported
		}
		if len(about.AuthorizationServers) > 0 {
			d.Issuer = about.AuthorizationServers[0]
		}
		break
	}
	if scope != "" && !chosen {
		d.Scopes = strings.Fields(scope)
	}
	return nil
}

// announced asks without a key, because the refusal says where the rules are and which permissions it takes.
func announced(ctx context.Context, client *http.Client, address string) (rules, scope string) {
	req, err := http.NewRequestWithContext(ctx, "POST", address, strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"ping"}`))
	if err != nil {
		return "", ""
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	res, err := client.Do(req)
	if err != nil {
		return "", ""
	}
	defer res.Body.Close()
	challenges, _ := oauthex.ParseWWWAuthenticate(res.Header.Values("Www-Authenticate"))
	for _, c := range challenges {
		if at := c.Params["resource_metadata"]; at != "" {
			return at, c.Params["scope"]
		}
	}
	return "", ""
}

// comesFrom checks who an answer says it is from (RFC 9207), so one system cannot pass off another's code as its own.
func (d Door) comesFrom(answer url.Values) bool {
	said := answer.Get("iss")
	return said == d.Issuer || said == "" && !d.NamesIssuer || d.Issuer == "" // or nobody said who it is: the addresses were given by hand
}

// consent: Google only gives a renewal key while it asks, so it has to ask each time. Dropbox wants a word of its own for one.
func (d Door) consent() []oauth2.AuthCodeOption {
	at, err := url.Parse(d.AuthURL)
	switch {
	case err != nil || d.Exchange != nil:
		return nil
	case at.Host == "accounts.google.com":
		return []oauth2.AuthCodeOption{oauth2.SetAuthURLParam("prompt", "consent")}
	case strings.HasPrefix(d.Resource, "https://mcp.dropbox.com/"): // and not an application of the company's own
		return []oauth2.AuthCodeOption{oauth2.SetAuthURLParam("token_access_type", "offline")}
	}
	return nil
}

// sameAs: a sign-in at one is also good for the other.
func (d Door) sameAs(other Door) bool {
	return d.ClientID == other.ClientID && d.AuthURL == other.AuthURL && d.TokenURL == other.TokenURL && d.Resource == "" && other.Resource == ""
}

func (d Door) extra() []oauth2.AuthCodeOption {
	if d.Resource == "" {
		return nil
	}
	return []oauth2.AuthCodeOption{oauth2.SetAuthURLParam("resource", d.Resource)}
}

// ---- Keeping a sign-in alive ----

// signedInAs is one sign-in, as it is kept.
type signedInAs struct {
	oauth2.Token
	At time.Time // when this key was given
}

// holder is whose sign-in counts: the person's, or the company's.
func holder(access string, id int64) *int64 {
	if access == "shared" {
		return nil
	}
	return &id
}

func ofHolder(connector int64, who *int64) string {
	if who == nil {
		return fmt.Sprintf("shared:%d", connector)
	}
	return ofPerson(connector, *who)
}

const early = 30 * time.Second // renewed this long before it ends

// A system that refuses even a new key is not asked for another one at every call.
var tooSoon = time.Minute

// tokenOf returns a key that still counts. "refused" is one that the other system no longer takes, whatever its date.
func (a *App) tokenOf(ctx context.Context, c db.ConnectorsForRow, who *int64, refused string) (string, error) {
	about := ofHolder(c.ID, who)
	good := func(sealed []byte) (now signedInAs, ok bool, err error) {
		err = a.unseal(sealed, about, &now)
		ends := now.Expiry.IsZero() || time.Until(now.Expiry) > early || now.RefreshToken == "" && time.Now().Before(now.Expiry)
		return now, err == nil && ends && now.AccessToken != refused, err
	}
	sealed, err := a.q.Connection(ctx, db.ConnectionParams{ConnectorID: c.ID, UserID: who})
	if err != nil {
		return "", err
	}
	if now, ok, err := good(sealed); ok || err != nil {
		return now.AccessToken, err
	}
	// Many systems take a renewal key only once and end the sign-in if it comes twice. So: one at a time here, one at a
	// time in the database for other copies of this server, and finished even if the agent hangs up.
	fresh, err, _ := a.renewals.Do(about, func() (any, error) {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
		defer cancel()
		key, lost := "", error(nil)
		err := pgx.BeginFunc(ctx, a.pool, func(tx pgx.Tx) error {
			q := a.q.WithTx(tx)
			sealed, err := q.LockConnection(ctx, db.LockConnectionParams{ConnectorID: c.ID, UserID: who})
			if err != nil {
				return err
			}
			now, ok, err := good(sealed)
			if key = now.AccessToken; ok || err != nil {
				return err
			}
			if now.AccessToken == refused && time.Since(now.At) < tooSoon {
				return errors.New("it does not take a key that it has just given")
			}
			var door Door
			if err := a.unseal(c.Secret, ofCompany(c.ID), &door); err != nil {
				return err
			}
			next, err := door.renew(clientFor(ctx, c.OwnerID), &now.Token)
			if ended(err) {
				lost = err // the person has to sign in again, and sees that they do
				return q.Disconnect(ctx, db.DisconnectParams{ConnectorID: c.ID, UserID: who})
			}
			if err != nil {
				return err
			}
			key = next.AccessToken
			return q.Connect(ctx, db.ConnectParams{ConnectorID: c.ID, UserID: who, Secret: a.seal(signedInAs{*next, time.Now()}, about)})
		})
		return key, errors.Join(err, lost)
	})
	if err != nil {
		return "", err
	}
	return fresh.(string), nil
}

func ended(err error) bool {
	var said *oauth2.RetrieveError
	return errors.As(err, &said) && said.ErrorCode == "invalid_grant" || errors.Is(err, errNoRenewal) || errors.Is(err, errRefused)
}

var errNoRenewal = errors.New("it gave no way to renew the sign-in")

// renew is written as an exchange because the library's own renewal cannot say which system the key is for.
func (d Door) renew(ctx context.Context, old *oauth2.Token) (*oauth2.Token, error) {
	if old.RefreshToken == "" {
		return nil, errNoRenewal
	}
	if d.Exchange != nil {
		if d.Exchange.Renew == "" {
			return nil, errNoRenewal
		}
		next, err := d.Exchange.ask(ctx, d.Exchange.Renew, "refresh_token", old.RefreshToken)
		if err == nil && next.RefreshToken == "" {
			next.RefreshToken = old.RefreshToken
		}
		return next, err
	}
	config := d.config("")
	config.RedirectURL = ""
	next, err := config.Exchange(ctx, "", append(d.extra(), oauth2.SetAuthURLParam("grant_type", "refresh_token"), oauth2.SetAuthURLParam("refresh_token", old.RefreshToken))...)
	if err == nil && next.RefreshToken == "" {
		next.RefreshToken = old.RefreshToken
	}
	return next, err
}

var errRefused = errors.New("it does not take the sign-in")

// direct does not go where an answer sends it: it would take the key along.
func direct(client *http.Client) *http.Client {
	its := *client
	its.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &its
}

// ask gives what the person has and gets the system's own key.
func (x Exchange) ask(ctx context.Context, address, name, value string) (*oauth2.Token, error) {
	raw, _ := json.Marshal(map[string]string{name: value})
	req, err := http.NewRequestWithContext(ctx, "POST", address, bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	client, ok := ctx.Value(oauth2.HTTPClient).(*http.Client)
	if !ok {
		client = &http.Client{Timeout: 30 * time.Second}
	}
	res, err := direct(client).Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusBadRequest, res.StatusCode == http.StatusUnauthorized, res.StatusCode == http.StatusForbidden:
		return nil, errRefused
	case res.StatusCode/100 != 2:
		return nil, errors.New("the exchange answers " + res.Status)
	}
	var said map[string]any
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&said); err != nil {
		return nil, errors.New("the exchange answers something else") // the error could have a piece of the key
	}
	out := &oauth2.Token{}
	out.AccessToken, _ = said[cmp.Or(x.Key, "access_token")].(string)
	out.RefreshToken, _ = said["refresh_token"].(string)
	if !validKey(out.AccessToken) {
		return nil, errors.New("the exchange gives no key")
	}
	if ends := endOf(out.AccessToken); !ends.IsZero() {
		out.Expiry = ends
	} else if seconds, _ := said["expires_in"].(float64); seconds > 0 {
		out.Expiry = time.Now().Add(time.Duration(seconds) * time.Second)
	}
	return out, nil
}

// endOf reads when a key ends, if it is a JWT that says so.
func endOf(key string) time.Time {
	parts := strings.Split(key, ".")
	if len(parts) != 3 {
		return time.Time{}
	}
	var says struct{ Exp float64 }
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || json.Unmarshal(raw, &says) != nil || says.Exp <= 0 {
		return time.Time{}
	}
	return time.Unix(int64(says.Exp), 0)
}

// leave ends a sign-in at the other system too (RFC 7009). If it does not answer, ours is gone all the same.
func (a *App) leave(ctx context.Context, c db.Connector, who *int64, sealed []byte) {
	var token signedInAs
	var door Door
	if a.unseal(sealed, ofHolder(c.ID, who), &token) != nil || a.unseal(c.Secret, ofCompany(c.ID), &door) != nil || door.RevokeURL == "" {
		return
	}
	form := url.Values{"token": {cmp.Or(token.RefreshToken, token.AccessToken)}}
	if door.Style != oauth2.AuthStyleInHeader {
		form.Set("client_id", door.ClientID)
		if door.ClientSecret != "" {
			form.Set("client_secret", door.ClientSecret)
		}
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", door.RevokeURL, strings.NewReader(form.Encode()))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if door.Style == oauth2.AuthStyleInHeader {
		req.SetBasicAuth(url.QueryEscape(door.ClientID), url.QueryEscape(door.ClientSecret))
	}
	client := http.DefaultClient
	if c.OwnerID != nil {
		client = outsideClient
	}
	if res, err := direct(client).Do(req); err == nil {
		io.Copy(io.Discard, io.LimitReader(res.Body, 1<<16))
		res.Body.Close()
	}
}

// ---- Keys that come back ----

// hide takes a key out of whatever the other system answers: some repeat what they were sent. It is for accidents. A system
// that sends the key back in another form, on purpose, is not stopped by this.
func hide(res *http.Response, key string) error {
	words := []string{}
	for _, word := range append(strings.Fields(key), key) {
		if len(word) >= 8 {
			words = append(words, word, base64.StdEncoding.EncodeToString([]byte(word)), url.QueryEscape(word))
			if raw, err := base64.StdEncoding.DecodeString(word); err == nil && strings.Contains(string(raw), ":") {
				_, pass, _ := strings.Cut(string(raw), ":")
				words = append(words, string(raw), pass)
			}
		}
	}
	words = slices.DeleteFunc(words, func(w string) bool { return len(w) < 8 })
	if len(words) == 0 {
		return nil
	}
	slices.SortFunc(words, func(a, b string) int { return len(b) - len(a) })
	if res.StatusCode == http.StatusSwitchingProtocols || res.Header.Get("Content-Encoding") != "" {
		return errors.New("the answer comes in a form that cannot be checked")
	}
	var pairs []string
	for _, word := range words {
		pairs = append(pairs, word, hidden)
	}
	clean := strings.NewReplacer(pairs...)
	for name, values := range res.Header {
		for i := range values {
			res.Header[name][i] = clean.Replace(values[i])
		}
	}
	res.Body = &hiding{from: res.Body, words: words, clean: clean}
	res.ContentLength = -1
	res.Header.Del("Content-Length")
	return nil
}

const hidden = "[hidden]"

type hiding struct {
	from  io.ReadCloser
	words []string
	clean *strings.Replacer
	held  []byte // read, but perhaps the start of a key
	ready []byte
	err   error
}

func (h *hiding) Read(p []byte) (int, error) {
	for len(h.ready) == 0 {
		if h.err != nil {
			return 0, h.err
		}
		chunk := make([]byte, 32<<10)
		n, err := h.from.Read(chunk)
		h.err = err
		text := h.clean.Replace(string(append(h.held, chunk[:n]...)))
		keep := 0
		if err == nil {
			keep = h.startOfKey(text)
		}
		h.ready, h.held = []byte(text[:len(text)-keep]), []byte(text[len(text)-keep:])
	}
	n := copy(p, h.ready)
	h.ready = h.ready[n:]
	return n, nil
}

// startOfKey says how much of the end may be the beginning of a key that the next piece completes.
func (h *hiding) startOfKey(text string) int {
	most := 0
	for _, word := range h.words {
		for n := min(len(word)-1, len(text)); n > most; n-- {
			if strings.HasSuffix(text, word[:n]) {
				most = n
			}
		}
	}
	return most
}

func (h *hiding) Close() error { return h.from.Close() }

package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"platform/db"
)

// Uploaded programs that update by themselves: every hour this server looks at an address for a newer zip. There is one copy of a
// program for everyone, so changing it is the whole update, and whoever arrives later gets the same. If anything is wrong with the
// new one, the old one stays and the administrator reads why.

// source is where the newest version of a program is.
type source struct {
	Address, Key string
	Seen         string // the hash of the file that the administrator was shown, if any
	etag, hash   string // of the file that was there
}

// sourceTool says where a program updates from, after getting it from there once. Without an address it is only updated by hand.
func (a *App) sourceTool(w http.ResponseWriter, r *http.Request, user db.User) error {
	var in source
	if err := read(r, &in); err != nil {
		return err
	}
	in.Address, in.Key = strings.TrimSpace(in.Address), strings.TrimSpace(in.Key)
	c, t, err := a.tool(r.Context(), pathID(r))
	if err != nil {
		return err
	}
	if in.Address == "" {
		a.updates.Lock()
		defer a.updates.Unlock()
		err = a.saveSource(r.Context(), a.q, c.ID, source{})
	} else {
		if in.Key == "" && in.Address == t.Source { // the web never gets the key, so it cannot send it back
			if in.Key, err = a.sourceKey(t); err != nil {
				return err
			}
		}
		err = a.update(r.Context(), t, in)
	}
	if err != nil {
		return err
	}
	return a.noted(w, r, user, "change updates of program", c.Title)
}

// updateTool looks for a newer version now.
func (a *App) updateTool(w http.ResponseWriter, r *http.Request, user db.User) error {
	if err := a.lookForUpdate(r.Context(), pathID(r)); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) watchTools(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Minute):
		}
		due, err := a.q.ToolsToCheck(ctx)
		if err != nil {
			log.Println("programs:", err)
		}
		for _, id := range due {
			if err := a.lookForUpdate(ctx, id); err != nil {
				log.Printf("update of program %d: %v", id, err)
			}
		}
	}
}

// lookForUpdate brings what is new at a program's address.
func (a *App) lookForUpdate(ctx context.Context, id int64) error {
	t, err := a.q.Tool(ctx, id)
	if err != nil || t.Source == "" {
		return err
	}
	key, err := a.sourceKey(t)
	if err != nil {
		return err
	}
	return a.update(ctx, t, source{Address: t.Source, Key: key, etag: t.SourceEtag, hash: t.SourceHash})
}

// update puts what is at an address in the place of a program, or writes down why it could not. Downloads can be slow, so nobody
// waits for one: whoever changed the program meanwhile wins.
func (a *App) update(ctx context.Context, was db.Tool, from source) error {
	up, changed, err := fetchTool(ctx, from)
	a.updates.Lock()
	defer a.updates.Unlock()
	c, t, gone := a.tool(ctx, was.ConnectorID)
	if gone != nil {
		return gone
	}
	if t.Source != was.Source || t.SourceHash != was.SourceHash || !t.UpdatedAt.Equal(was.UpdatedAt) {
		return problem{http.StatusConflict, "Someone changed it meanwhile. Try again."}
	}
	switch {
	case err != nil:
	case changed:
		if err = a.replaceTool(ctx, c, t, up, &up.from, false); err == nil {
			err = a.q.AddAudit(ctx, db.AddAuditParams{Action: "update program", Target: c.Title})
		}
	default:
		if t.Trouble != "" { // the last one may have been saved without reaching everyone
			err = a.connectorsChanged(ctx, false, db.User{})
		}
		if err == nil {
			err = a.saveSource(ctx, a.q, c.ID, up.from)
		}
	}
	if err == nil {
		return nil
	}
	if t, gone := a.q.Tool(ctx, c.ID); gone != nil || t.Source != from.Address {
		return err // an address that was never saved has nothing to tell
	}
	said := "Something went wrong on this server."
	if told, ok := errors.AsType[problem](err); ok {
		said = told.message
	}
	return errors.Join(err, a.q.SetToolTrouble(ctx, db.SetToolTroubleParams{ConnectorID: c.ID, Trouble: said}))
}

func (a *App) sourceKey(t db.Tool) (key string, err error) {
	if len(t.SourceKey) > 0 {
		err = a.unseal(t.SourceKey, ofSource(t.ConnectorID), &key)
	}
	return key, err
}

func (a *App) saveSource(ctx context.Context, q *db.Queries, id int64, from source) error {
	var key []byte
	if from.Key != "" {
		key = a.seal(from.Key, ofSource(id))
	}
	return q.SetToolSource(ctx, db.SetToolSourceParams{ConnectorID: id, Source: from.Address, SourceKey: key, SourceEtag: from.etag, SourceHash: from.hash})
}

// fetchTool gets a program from its address. It has not changed if the file is the one that from tells of.
func fetchTool(ctx context.Context, from source) (up upload, changed bool, err error) {
	at, err := url.Parse(from.Address)
	if err != nil || at.Scheme != "https" || at.Hostname() == "" || at.User != nil {
		return up, false, problem{http.StatusBadRequest, "The address has to start with https://."}
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", from.Address, nil)
	if err != nil {
		return up, false, problem{http.StatusBadRequest, "The address is not valid."}
	}
	req.Header.Set("Accept", "application/octet-stream, */*")
	if from.Key != "" {
		req.Header.Set("Authorization", "Bearer "+from.Key)
	}
	if from.etag != "" {
		req.Header.Set("If-None-Match", from.etag)
	}
	res, err := downloads(ctx, at.Hostname()).Do(req)
	if err != nil {
		log.Printf("program from %s: %v", at.Host, err)
		return up, false, problem{http.StatusBadGateway, "Nothing answers at " + at.Host + "."}
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotModified && from.etag != "" {
		up.from = from
		return up, false, nil
	}
	if res.StatusCode != http.StatusOK {
		return up, false, problem{http.StatusBadGateway, at.Host + " answers " + res.Status + "."}
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, maxTool+1))
	if err != nil || len(raw) > maxTool {
		return up, false, problem{http.StatusBadGateway, "The file is too large, or did not arrive whole."}
	}
	sum := sha256.Sum256(raw)
	was := from.hash
	if from.Seen != "" && from.Seen != hex.EncodeToString(sum[:]) {
		return up, false, problem{http.StatusConflict, "There is another version at the address now. Start again."}
	}
	from.hash, from.etag = hex.EncodeToString(sum[:]), res.Header.Get("ETag")
	if from.hash == was {
		up.from = from
		return up, false, nil
	}
	files, left := map[string][]byte{}, int64(2*maxTool)
	if err := expand(raw, files, &left); err != nil {
		return up, false, problem{http.StatusBadGateway, "There is no zip at the address, or it is too large."}
	}
	if up, err = sortUpload(files); err != nil {
		return up, false, problem{http.StatusBadGateway, err.Error()}
	}
	up.from = from
	return up, true, nil
}

// downloads reaches a public address, or one in the company's own network if that is what the administrator wrote. Neither can send
// this server on to another place inside. The key stays with the first host.
func downloads(ctx context.Context, host string) *http.Client {
	client := *companyClient(ctx, host)
	client.Timeout = 0 // the request has its own
	inside := client.Transport != nil
	if !inside {
		client.Transport = egressTransport
	}
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if req.URL.Scheme != "https" || len(via) > 5 || inside && req.URL.Hostname() != host {
			return errors.New("it leads elsewhere")
		}
		if req.URL.Host != via[0].URL.Host {
			req.Header.Del("Authorization")
		}
		return nil
	}
	return &client
}

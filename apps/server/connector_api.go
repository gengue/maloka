package main

import (
	"bytes"
	"cmp"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"platform/db"
)

const maxAPIAnswer = 1 << 20 // the agent is told when there was more

// apiTool makes an API a tool, because the code that agents run in a chat has no pass to call it with.
func (p *ModelProxy) apiTool(w http.ResponseWriter, r *http.Request, user db.User, app *db.ProgramRow, c db.ConnectorsForRow) error {
	base := strings.TrimSuffix(c.Url, "/") + "/"
	about := strings.TrimSpace(c.About + " (" + c.Title + "). Calls the API at " + base + ", with the person's own access.")
	if c.Spec != "" {
		about += ` To see what it can do, GET the path "?find=words".`
	}
	text := func(about string) map[string]any { return map[string]any{"type": "string", "description": about} }
	tool := map[string]any{"name": "request", "title": c.Title, "description": about,
		"inputSchema": map[string]any{"type": "object", "required": []string{"method", "path"}, "additionalProperties": false, "properties": map[string]any{
			"method": map[string]any{"type": "string", "enum": []string{"GET", "POST", "PUT", "PATCH", "DELETE"}},
			"path":   text("What comes after " + base + ", with the query if there is one"),
			"body":   map[string]any{"type": "object", "description": "Sent as JSON"},
		}}}
	return speakMCP(w, r, c.Slug, func() ([]any, error) { return []any{tool}, nil }, func(_ string, arguments json.RawMessage) (string, error) {
		var in struct {
			Method, Path string
			Body         json.RawMessage
		}
		err := json.Unmarshal(arguments, &in)
		rest := strings.TrimPrefix(strings.TrimPrefix(in.Path, base), "/")
		away, _ := url.Parse(rest)
		at, wrong := url.Parse("./" + rest) // or else "spaces:search" is an address that starts with "spaces:"
		if err != nil || wrong != nil || away != nil && away.Host != "" {
			return "", problem{http.StatusBadRequest, "The arguments are not valid."}
		}
		call, err := http.NewRequestWithContext(r.Context(), cmp.Or(in.Method, "GET"), "/?"+at.RawQuery, bytes.NewReader(in.Body))
		if err != nil {
			return "", problem{http.StatusBadRequest, "The arguments are not valid."}
		}
		if len(in.Body) > 0 {
			call.Header.Set("Content-Type", "application/json")
		}
		got := &kept{header: http.Header{}, status: http.StatusOK}
		p.connector(got, call, user, app, "api", c.Slug, strings.TrimPrefix(at.EscapedPath(), "./"))
		answer := got.body.String()
		if got.more {
			answer += "\n(There is more. Ask for less at a time.)"
		}
		if got.status >= 400 {
			return "", problem{got.status, fmt.Sprintf("HTTP %d: %s", got.status, answer)}
		}
		return cmp.Or(answer, fmt.Sprintf("HTTP %d", got.status)), nil
	})
}

// kept is an answer that is read here instead of being sent on.
type kept struct {
	header http.Header
	status int
	body   bytes.Buffer
	more   bool
}

func (k *kept) Header() http.Header { return k.header }

func (k *kept) WriteHeader(status int) {
	if status >= 200 { // the ones before only announce it
		k.status = status
	}
}

func (k *kept) Write(b []byte) (int, error) {
	if left := maxAPIAnswer - k.body.Len(); len(b) > left {
		k.body.Write(b[:left])
		k.more = true
	} else {
		k.body.Write(b)
	}
	return len(b), nil
}

func (k *kept) Flush() {}

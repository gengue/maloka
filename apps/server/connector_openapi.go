package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"platform/db"

	"go.yaml.in/yaml/v3"
)

// An API with a description (OpenAPI) can be searched, so its hundreds of calls cost the agent nothing until it looks.

type described struct {
	calls []call
	at    time.Time
}

type call struct {
	Method string `json:"method"`
	Path   string `json:"path"`
	About  string `json:"about"`
	Inputs any    `json:"inputs,omitempty"`
	Body   any    `json:"body,omitempty"`
}

var descriptions sync.Map // descriptionAt -> described

// descriptionAt keeps apart what the company's connectors read, which can be inside its network, from what people's own can reach.
type descriptionAt struct {
	own  bool
	spec string
}

func (p *ModelProxy) find(w http.ResponseWriter, r *http.Request, c db.ConnectorsForRow) {
	calls, err := descriptionOf(r.Context(), c)
	if err != nil {
		refuse(w, http.StatusBadGateway, c.Title+" does not say what it can do")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"address": "http://platform:8090/apis/" + c.Slug + "/", "calls": best(calls, r.URL.Query().Get("find"), 8)})
}

func descriptionOf(ctx context.Context, c db.ConnectorsForRow) ([]call, error) {
	key := descriptionAt{c.OwnerID != nil, c.Spec}
	if known, ok := descriptions.Load(key); ok && time.Since(known.(described).at) < 10*time.Minute {
		return known.(described).calls, nil
	}
	client := &http.Client{Timeout: 30 * time.Second}
	if c.OwnerID != nil {
		client = outsideClient
	}
	req, err := http.NewRequestWithContext(ctx, "GET", c.Spec, nil)
	if err != nil {
		return nil, err
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil || res.StatusCode != http.StatusOK {
		return nil, errors.Join(err, fmt.Errorf("status %d", res.StatusCode))
	}
	calls, err := readDescription(raw)
	if err == nil {
		descriptions.Store(key, described{calls, time.Now()})
	}
	return calls, err
}

func readDescription(raw []byte) (out []call, err error) {
	var all map[string]any
	if json.Unmarshal(raw, &all) != nil {
		if err := yaml.Unmarshal(raw, &all); err != nil {
			return nil, err
		}
	}
	paths, _ := all["paths"].(map[string]any)
	for path, v := range paths {
		one, _ := v.(map[string]any)
		for _, method := range []string{"get", "post", "put", "patch", "delete"} {
			op, ok := one[method].(map[string]any)
			if !ok {
				continue
			}
			word := func(k string) string { s, _ := op[k].(string); return s }
			about := strings.TrimSpace(word("operationId") + ". " + cmp.Or(word("summary"), word("description")))
			shared, _ := one["parameters"].([]any)
			own, _ := op["parameters"].([]any)
			c := call{Method: strings.ToUpper(method), Path: path, About: about[:min(len(about), 300)]}
			if inputs := append(slices.Clone(shared), own...); len(inputs) > 0 {
				c.Inputs = follow(all, inputs, 4)
			}
			if body := follow(all, op["requestBody"], 6); body != nil {
				c.Body = body
			}
			out = append(out, c)
		}
	}
	if len(out) == 0 {
		return nil, errors.New("it describes no calls")
	}
	slices.SortFunc(out, func(a, b call) int {
		return cmp.Or(strings.Compare(a.Path, b.Path), strings.Compare(a.Method, b.Method))
	})
	return out, nil
}

// follow puts what "$ref" points at in its place, a few levels deep.
func follow(all map[string]any, v any, deep int) any {
	switch v := v.(type) {
	case map[string]any:
		if ref, ok := v["$ref"].(string); ok {
			if deep == 0 {
				return ref[strings.LastIndex(ref, "/")+1:]
			}
			var at any = all
			for part := range strings.SplitSeq(strings.TrimPrefix(ref, "#/"), "/") {
				m, _ := at.(map[string]any)
				at = m[strings.NewReplacer("~1", "/", "~0", "~").Replace(part)]
			}
			return follow(all, at, deep-1)
		}
		out := map[string]any{}
		for k, one := range v {
			if k != "example" && k != "examples" {
				out[k] = follow(all, one, deep)
			}
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i := range v {
			out[i] = follow(all, v[i], deep)
		}
		return out
	}
	return v
}

// best gives the calls that name most of the words. ponytail: counts words; a real index if companies bring huge APIs.
func best(calls []call, asked string, most int) []call {
	words := strings.FieldsFunc(strings.ToLower(asked), func(r rune) bool { return !('a' <= r && r <= 'z' || '0' <= r && r <= '9') })
	points := func(c call) (n int) {
		text := strings.ToLower(c.Method + " " + c.Path + " " + c.About)
		for _, w := range words {
			if strings.Contains(text, strings.TrimSuffix(w, "s")) {
				n++
			}
		}
		return n
	}
	found := slices.DeleteFunc(slices.Clone(calls), func(c call) bool { return len(words) > 0 && points(c) == 0 })
	slices.SortStableFunc(found, func(a, b call) int { return points(b) - points(a) })
	return found[:min(len(found), most)]
}

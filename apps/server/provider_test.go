package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"

	"platform/db"
)

// What costs more than the list says, or belongs to someone else at the provider, does not get there.
func TestCleanRequests(t *testing.T) {
	for _, one := range []struct {
		kind   providerKind
		speaks dialect
		body   string
		good   bool
	}{
		{anthropic, messages, `{"model":"m","messages":[{"role":"user","content":"hello"}],"tools":[{"name":"file_id","input_schema":{"properties":{"file_id":{"type":"string"}}}}]}`, true},
		{anthropic, messages, `{"messages":[{"role":"assistant","content":[{"type":"tool_use","id":"1","name":"x","input":{"file_id":"abc","type":"file"}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"1","content":[{"type":"image","source":{"type":"base64","data":""}}]}]}]}`, true},
		{anthropic, messages, `{"messages":[{"role":"user","content":[{"type":"document","source":{"type":"file","file_id":"file_1"}}]}]}`, false},
		{anthropic, messages, `{"messages":[{"role":"user","content":[{"type":"document","source":{"type":"file","Type":"base64","file_id":"file_1"}}]}]}`, false},
		{anthropic, messages, `{"messages":[{"role":"user","content":[{"type":"document","source":{"type":"file","type":"base64","file_id":"file_1"}}]}]}`, false},
		{anthropic, messages, `{"messages":[{"role":"user","content":[{"type":"tool_result","content":[{"type":"document","source":{"type":"content","content":[{"type":"image","source":{"type":"file"}}]}}]}]}]}`, false},
		{anthropic, messages, `{"messages":[{"role":"user","content":[{"type":"container_upload","file_id":"file_1"}]}]}`, false},
		{anthropic, messages, `{"messages":[],"tools":[{"type":"web_search_20260209","name":"web_search"}]}`, false},
		{anthropic, messages, `{"messages":[{"role":"system","content":[{"type":"tool_addition","tool":{"type":"tool_definition","definition":{"name":"x"}}}]}]}`, true},
		{anthropic, messages, `{"messages":[{"role":"system","content":[{"type":"tool_addition","tool":{"type":"tool_definition","definition":{"type":"code_execution_20260120"}}}]}]}`, false},
		{openAI, responses, `{"input":"hello","tools":[{"type":"function","name":"x"},{"type":"namespace","tools":[{"type":"function"}]}]}`, true},
		{openAI, responses, `{"input":[{"role":"user","content":[{"type":"input_file","file_data":"data:x"}]},{"type":"reasoning","encrypted_content":"x"},{"type":"function_call_output","output":"x"}]}`, true},
		{openAI, responses, `{"input":[{"role":"user","content":[{"type":"input_file","file_id":"file-1"}]}]}`, false},
		{openAI, responses, `{"input":[{"type":"function_call_output","output":[{"type":"input_image","file_id":"file-1"}]}]}`, false},
		{openAI, responses, `{"input":[{"type":"item_reference","id":"msg_1"}]}`, false},
		{openAI, responses, `{"input":[{"id":"msg_1"}]}`, false},
		{openAI, responses, `{"input":"x","tools":[{"type":"namespace","tools":[{"type":"web_search"}]}]}`, false},
		{openAI, responses, `{"input":[{"type":"additional_tools","tools":[{"type":"code_interpreter"}]}]}`, false},
		{openAI, common, `{"messages":[{"role":"user","content":[{"type":"file","file":{"file_data":"x"}}]}]}`, true},
		{openAI, common, `{"messages":[{"role":"user","content":[{"type":"file","file":{"file_id":"x"}}]}]}`, false},
		{gemini, contents, `{"contents":[{"parts":[{"text":"x"},{"functionResponse":{"response":{"fileData":1}}}]}],"tools":[{"functionDeclarations":[]}]}`, true},
		{gemini, contents, `{"contents":[{"parts":[{"file_data":{"fileUri":"x"}}]}]}`, false},
		{gemini, contents, `{"contents":[{"parts":[{"functionResponse":{"parts":[{"fileData":{}}]}}]}]}`, false},
		{gemini, contents, `{"system_instruction":{"parts":[{"fileData":{}}]}}`, false},
		{gemini, contents, `{"tools":[{"functionDeclarations":[],"googleSearch":{}}]}`, false},
		{gemini, common, `{"messages":[{"role":"user","content":[{"type":"input_audio","input_audio":{}}]}]}`, false},
	} {
		var body map[string]json.RawMessage
		json.Unmarshal([]byte(one.body), &body)
		if err := (Provider{Kind: one.kind}).clean(one.speaks, []byte(one.body), body); (err == nil) != one.good {
			t.Errorf("%s %s: %v", one.kind, one.body, err)
		}
	}
	body := map[string]json.RawMessage{"model": json.RawMessage(`"m"`), "input": json.RawMessage(`"x"`), "service_tier": json.RawMessage(`"priority"`),
		"previous_response_id": json.RawMessage(`"r"`), "store": json.RawMessage("true"), "reasoning": json.RawMessage("{}")}
	if err := (Provider{Kind: openAI}).clean(responses, []byte("{}"), body); err != nil || len(body) != 5 || string(body["store"]) != "false" || string(body["service_tier"]) != `"default"` {
		t.Error("left:", body, err)
	}
	// What was left at the provider belongs to whoever has the key, so to everyone.
	body = map[string]json.RawMessage{"model": json.RawMessage(`"m"`), "messages": json.RawMessage(`[]`), "thread": json.RawMessage(`{"id":"t"}`), "extra_body": json.RawMessage(`{"google":{"cached_content":"c"}}`)}
	for _, kind := range []providerKind{anthropic, gemini, custom} {
		left := maps.Clone(body)
		if err := (Provider{Kind: kind}).clean(common, []byte("{}"), left); err != nil || len(left) != 2 {
			t.Error(kind, "left:", left, err)
		}
	}
}

// Each part of a call is paid once, at its own price.
func TestCostOfDirectProviders(t *testing.T) {
	prices := []rates{{Input: 10, Output: 100, Read: 1, Write: 12.5, Audio: 5}, {From: 1000, Input: 20, Output: 200, Read: 2, Write: 25}}
	for name, one := range map[string]struct {
		speaks dialect
		stream bool
		said   string
		want   float64
		known  bool
	}{
		"anthropic, in two parts": {messages, true, "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":3,\"cache_read_input_tokens\":100,\"cache_creation_input_tokens\":10,\"cache_creation\":{\"ephemeral_1h_input_tokens\":4},\"output_tokens\":1}}}\n\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":7}}\n\n",
			30 + 100 + 6*12.5 + 4*20 + 700, true},
		"gemini, with sound": {contents, false, `{"usageMetadata":{"promptTokenCount":100,"promptTokensDetails":[{"modality":"TEXT","tokenCount":60},{"modality":"AUDIO","tokenCount":40}],"candidatesTokenCount":1}}`,
			100*10 + 40*5 + 100, true},
		"gemini, with sound from the cache": {contents, false, `{"usageMetadata":{"promptTokenCount":100,"cachedContentTokenCount":40,"promptTokensDetails":[{"modality":"AUDIO","tokenCount":40}],"cacheTokensDetails":[{"modality":"AUDIO","tokenCount":40}]}}`,
			60*10 + 40*1.5, true},
		"anthropic, cut short": {messages, true, "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":3,\"output_tokens\":1}}}\n\n", 0, false},
		"openai": {responses, true, "data: {\"type\":\"response.created\",\"response\":{\"usage\":null}}\n\ndata: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":100,\"input_tokens_details\":{\"cached_tokens\":60,\"cache_write_tokens\":30,\"cache_write_tokens_details\":{\"ttl_12h_tokens\":10}},\"output_tokens\":2}}}\n\n",
			10*10 + 60 + 20*12.5 + 10*25 + 200, true},
		"gemini, again and again": {contents, true, "data: {\"usageMetadata\":{\"promptTokenCount\":50,\"candidatesTokenCount\":1}}\r\n\r\ndata: {\"usageMetadata\":{\"promptTokenCount\":50,\"cachedContentTokenCount\":20,\"candidatesTokenCount\":3,\"thoughtsTokenCount\":4}}",
			300 + 20 + 700, true},
		"a long chat": {common, false, `{"usage":{"prompt_tokens":1001,"completion_tokens":1}}`, 20020 + 200, true},
		"embeddings":  {common, false, `{"data":[],"usage":{"total_tokens":5}}`, 50, true},
		"nothing":     {common, false, `{"choices":[]}`, 0, false},
		"a gateway":   {common, false, `{"usage":{"prompt_tokens":5,"completion_tokens":1,"cost":0.5}}`, 0.5, true},
	} {
		counts := &meter{speaks: one.speaks, stream: one.stream}
		for part := range bytes.SplitSeq([]byte(one.said), []byte("2")) { // it comes in pieces
			counts.Write(part)
			counts.Write([]byte("2"))
		}
		if !one.stream { // the last 2 is ours
			counts.line = counts.line[:len(counts.line)-1]
		} else if len(counts.line) > 0 {
			counts.line = bytes.TrimSuffix(counts.line, []byte("2"))
		}
		_, usd, known := model{Rates: prices}.paid(counts)
		if known != one.known || math.Abs(usd-one.want) > 1e-9 {
			t.Errorf("%s: %v %v, want %v", name, usd, known, one.want)
		}
	}
	if _, usd, known := (model{Rates: []rates{{}}}).paid(&meter{}); !known || usd != 0 {
		t.Error("a free model that does not say what it took:", usd, known)
	}
}

func TestPlainAddressesOnlyNearby(t *testing.T) {
	p := Provider{Kind: custom, URL: "http://1.1.1.1/v1"}
	if _, err := p.list(t.Context()); err == nil || !strings.Contains(err.Error(), errNotNear.Error()) {
		t.Error("the key went without encryption over the internet:", err)
	}
	elsewhere := false
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { elsewhere = true }))
	defer other.Close()
	near := httptest.NewServer(http.RedirectHandler(other.URL, http.StatusTemporaryRedirect))
	defer near.Close()
	if _, err := (Provider{Kind: custom, URL: near.URL}).list(t.Context()); err == nil || elsewhere {
		t.Error("it followed to another address:", err)
	}
}

// The company goes from OpenRouter to another provider, to its own address, to none, and back.
func TestChangeProvider(t *testing.T) {
	if sim == "" {
		t.Skip("needs INTEG_DB and INTEG_SIM")
	}
	ctx := t.Context()
	a := newApp(ctx, t.TempDir())
	a.programs = &Programs{App: a}
	clear := func() {
		a.pool.Exec(context.Background(), "truncate users, usage, spend_limits, audit_log, notes restart identity cascade")
		a.pool.Exec(context.Background(), "delete from settings where key in ('provider', 'prices', 'models', 'more-models') or key like 'models:%' or key like 'offers:%'")
	}
	clear()
	defer clear()
	admin, err := signIn(ctx, a.q, "admin@example.test", "admin", "admin")
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var got []string
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		key := r.Header.Get("Authorization") + r.Header.Get("X-Api-Key")
		mu.Lock()
		got = append(got, fmt.Sprintln(r.Method, r.URL, key, string(raw)))
		mu.Unlock()
		switch {
		case r.URL.Path == "/api.json":
			io.WriteString(w, `{"anthropic":{"models":{"one":{"name":"One","tool_call":true,"modalities":{"output":["text"]},"cost":{"input":1000000,"output":2000000}},"old":{"tool_call":true,"status":"deprecated","modalities":{"output":["text"]},"cost":{"input":1,"output":1}}}}}`)
		case !strings.HasSuffix(key, "good") && !strings.HasSuffix(key, "Bearer test"):
			w.WriteHeader(http.StatusUnauthorized)
		case r.URL.Path == "/api/v1/models/user": // what the key may use at OpenRouter, without "routed"
			about := `","architecture":{"output_modalities":["text"]},"supported_parameters":["tools"]}`
			io.WriteString(w, `{"data":[{"id":"one`+about+`,{"id":"@preset/any`+about+`]}`)
		case r.Method == "GET":
			io.WriteString(w, `{"data":[{"id":"one"},{"id":"old"},{"id":"unheard-of"}]}`)
		case r.URL.Path == "/v1/messages":
			w.Header().Set("Content-Type", "text/event-stream")
			io.WriteString(w, "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":3}}}\n\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":1}}\n\n")
		default:
			io.WriteString(w, `{"choices":[],"usage":{"prompt_tokens":2,"completion_tokens":1}}`)
		}
	}))
	defer provider.Close()
	a.envs.Models = []string{"one", "routed"}
	a.AnthropicURL, a.ModelsDevURL, a.OpenRouterURL = provider.URL, provider.URL, provider.URL
	change := func(body string) (int, string) {
		w := httptest.NewRecorder()
		err := a.changeProvider(w, httptest.NewRequest("PUT", "/", strings.NewReader(body)), admin)
		if refused, ok := err.(problem); ok {
			return refused.status, refused.message
		} else if err != nil {
			t.Fatal(err)
		}
		return w.Code, w.Body.String()
	}
	by := caller(assistant{})
	proxy := &ModelProxy{App: a, who: func(context.Context, string) (db.User, caller, bool) { return admin, by, true }}
	call := func(path, body string) (int, string) {
		mu.Lock()
		got = nil
		mu.Unlock()
		w := httptest.NewRecorder()
		proxy.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(body)))
		return w.Code, w.Body.String()
	}
	asked := func(what string) bool {
		mu.Lock()
		defer mu.Unlock()
		return strings.Contains(strings.Join(got, ""), what)
	}
	spent := func() (usd float64) {
		a.pool.QueryRow(ctx, "select coalesce(sum(usd), 0)::float8 from usage").Scan(&usd)
		a.pool.Exec(ctx, "truncate usage")
		return usd
	}

	for _, bad := range []string{
		`{"kind":"anthropic","models":["one"]}`,                  // no key
		`{"kind":"anthropic","key":"bad","models":["one"]}`,      // not a good one
		`{"kind":"openrouter","key":"bad","models":["one"]}`,     // the same
		`{"kind":"openrouter","key":"good","models":["routed"]}`, // its key may not use it
		`{"kind":"openrouter","key":"good","models":["@preset/any"]}`,
		`{"kind":"anthropic","key":"good","models":[]}`,             // no model
		`{"kind":"anthropic","key":"good","models":["unheard-of"]}`, // without a price
		`{"kind":"custom","url":"ftp://x","models":["one"]}`,
		`{"kind":"custom","url":"` + provider.URL + `/v1","key":"good","models":["one"]}`, // without a price
		`{"kind":"custom","url":"` + provider.URL + `/v1","key":"good","models":["one"],"prices":{"one":{"input":-1,"output":0}}}`,
		`{"kind":"another"}`,
	} {
		if code, said := change(bad); code < 400 {
			t.Error("accepted:", bad, code, said)
		}
	}
	if p, _ := a.modelProvider(ctx, a.q); p.Kind != openRouter {
		t.Fatal("something was saved:", p.Kind)
	}

	if code, said := change(`{"kind":"anthropic","key":"good","models":["one"]}`); code != http.StatusNoContent {
		t.Fatal(code, said)
	}
	if code, said := call("/api/v1/messages?beta=true", `{"model":"one","speed":"fast","messages":[{"role":"user","content":"x"}]}`); code != http.StatusOK || !strings.Contains(said, "message_delta") {
		t.Error("anthropic:", code, said)
	}
	// An assistant that was in the middle of something goes on with the provider it knows. Another key of the same one ends that.
	a.pool.Exec(ctx, "truncate usage")
	if code, said := call("/api/v1/chat/completions", `{"model":"routed","messages":[]}`); code != http.StatusOK || !asked("/api/v1/chat/completions Bearer test") {
		t.Error("in the middle:", code, said)
	}
	if call("/api/v1/chat/completions", `{"model":"one","messages":[]}`); !asked("/v1/chat/completions Bearer good") {
		t.Error("the one of now does not come first")
	}
	a.pool.Exec(ctx, "truncate usage")
	if code, said := call("/api/v1/messages", `{"model":"one","messages":[{"role":"user","content":"x"}]}`); code != http.StatusOK {
		t.Error("anthropic again:", code, said)
	}
	if last := got[len(got)-1]; !strings.Contains(last, "POST /v1/messages good") || strings.Contains(last, "speed") {
		t.Error("it got", got)
	}
	if usd := spent(); usd != 5 {
		t.Error("cost:", usd)
	}
	for path, want := range map[string]int{"/api/v1/responses": http.StatusNotFound, "/api/v1/rerank": http.StatusForbidden, "/api/v1/embeddings": http.StatusForbidden, "/api/v1/messages": http.StatusForbidden, "/api/v1/chat/completions": http.StatusForbidden} {
		if code, said := call(path, `{"model":"old"}`); code != want {
			t.Error(path, code, said)
		}
	}
	by = keyUser{}
	if code, _ := call("/api/v1/messages", `{"model":"one","messages":[]}`); code != http.StatusNotFound {
		t.Error("from outside only the common form is there:", code)
	}
	by = assistant{}
	var kept string
	a.pool.QueryRow(ctx, "select value::text from settings where key = 'provider'").Scan(&kept)
	if strings.Contains(kept, "good") {
		t.Error("the key is there to read")
	}
	w := httptest.NewRecorder()
	if err := a.offeredModels(w, httptest.NewRequest("GET", "/", nil), admin); err != nil {
		t.Fatal(err)
	}
	if said := w.Body.String(); strings.Contains(said, "good") || !strings.Contains(said, `"prefix":"company/"`) || strings.Contains(said, `"old"`) {
		t.Error("the page got", said)
	}

	// The key of before does not go to a new address.
	own := `{"kind":"custom","url":"` + provider.URL + `/v1","models":["old"],"prices":{"old":{"input":1000000,"output":500000}}`
	if code, _ := change(own + `}`); code != http.StatusBadRequest {
		t.Error("another address got the key of the provider of before:", code)
	}
	if code, said := change(own + `,"key":"good"}`); code != http.StatusNoContent {
		t.Fatal(code, said)
	}
	if code, said := call("/api/v1/chat/completions", `{"model":"old","stream":true,"messages":[]}`); code != http.StatusOK {
		t.Error(code, said)
	}
	if usd := spent(); usd != 2.5 || !strings.Contains(got[len(got)-1], "include_usage") {
		t.Error("of its own:", usd, got)
	}

	if code, said := change(`{"kind":"none"}`); code != http.StatusNoContent {
		t.Fatal(code, said)
	}
	if code, _ := call("/api/v1/chat/completions", `{"model":"one"}`); code != http.StatusNotFound {
		t.Error("with nobody:", code)
	}
	if models, err := a.envs.modelsFor(ctx, admin.ID); err != nil || len(models) != 0 {
		t.Error("with nobody:", models, err)
	}

	if code, said := change(`{"kind":"openrouter","models":["one"]}`); code != http.StatusNoContent {
		t.Fatal(code, said)
	}
	if models, _ := a.envs.modelsFor(ctx, admin.ID); len(models) != 1 || models[0] != "openrouter/one" {
		t.Error("back at OpenRouter:", models)
	}

	// A model that was chosen, and that the key may not use any more, is not offered. It stays chosen, for when it may again.
	a.pool.Exec(ctx, "update settings set value = '[\"routed\", \"one\", \"one:nitro\"]' where key = 'models'")
	a.envs.OpenRouterURL = provider.URL
	a.envs.permitted.Store(nil)
	a.catalogue = catalogue{}
	if models, _ := a.envs.modelsFor(ctx, admin.ID); len(models) != 3 {
		t.Error("before it is known what the key may use:", models)
	}
	a.lookAtModels(ctx)
	if models, _ := a.envs.modelsFor(ctx, admin.ID); !slices.Equal(models, []string{"openrouter/one", "openrouter/one:nitro"}) {
		t.Error("what the key may use:", models)
	}
	if chosen, _ := a.envs.chosenOf(ctx, openRouter); len(chosen) != 3 {
		t.Error("chosen:", chosen)
	}
	if code, _ := call("/api/v1/chat/completions", `{"model":"routed","messages":[]}`); code != http.StatusForbidden {
		t.Error("a model that the key may not use:", code)
	}
}

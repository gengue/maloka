package main

import (
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
)

// The languages of the providers. An assistant speaks to each in its own, through the same limits as the rest.

type dialect int

const (
	common dialect = iota // what OpenAI made common: /chat/completions
	responses
	messages
	contents
)

// modelCall is a call to a model as it came.
type modelCall struct {
	speaks dialect
	path   string // at the provider
	model  string // when the address says it instead of the body
}

const geminiPath = "/api/v1beta/models/"

// nativeCall says what an address of an assistant asks for. Each provider only has its own.
func (p Provider) nativeCall(path string) (modelCall, bool) {
	switch {
	case p.Kind == openAI && path == "/api/v1/responses":
		return modelCall{speaks: responses, path: "responses"}, true
	case p.Kind == anthropic && path == "/api/v1/messages":
		return modelCall{speaks: messages, path: "messages"}, true
	case p.Kind == gemini && strings.HasPrefix(path, geminiPath):
		id, does, _ := strings.Cut(strings.TrimPrefix(path, geminiPath), ":")
		switch does {
		case "streamGenerateContent":
			return modelCall{contents, "models/" + url.PathEscape(id) + ":" + does + "?alt=sse", id}, true
		case "generateContent":
			return modelCall{contents, "models/" + url.PathEscape(id) + ":" + does, id}, true
		}
	}
	return modelCall{}, false
}

func isNative(path string) bool {
	return path == "/api/v1/responses" || path == "/api/v1/messages" || strings.HasPrefix(path, geminiPath)
}

// passIn finds the pass where each provider's own programs put the key.
func passIn(r *http.Request) string {
	pass := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !isNative(r.URL.Path) {
		return pass
	}
	for _, name := range []string{"X-Api-Key", "X-Goog-Api-Key"} {
		if other := r.Header.Get(name); pass == "" {
			pass = other
		} else if other != "" && other != pass {
			return "" // two people at once
		}
	}
	return pass
}

// ---- What may be asked ----

// passedOn are the fields of a request that go on to a direct provider. New ones wait until someone has looked at them: they may cost
// more than the list says, or bring in what others left at the provider with the same key, as threads and files do.
var passedOn = map[dialect]string{
	common: `model messages tools tool_choice functions function_call parallel_tool_calls stream stream_options reasoning_effort thinking verbosity
		max_tokens max_completion_tokens temperature top_p top_k frequency_penalty presence_penalty logit_bias logprobs top_logprobs seed stop n response_format
		prompt_cache_key prompt_cache_retention prompt_cache_options metadata safety_identifier user input dimensions encoding_format`,
	responses: `model input instructions tools tool_choice parallel_tool_calls max_tool_calls stream stream_options reasoning text include truncation
		max_output_tokens temperature top_p frequency_penalty presence_penalty top_logprobs prompt_cache_key prompt_cache_retention prompt_cache_options
		metadata safety_identifier user`,
	messages: `model messages system tools tool_choice stream max_tokens thinking output_config output_format cache_control temperature top_k top_p
		stop_sequences metadata`,
	contents: `contents tools toolConfig tool_config systemInstruction system_instruction generationConfig generation_config safetySettings safety_settings`,
}

// takenOut are those that do not go on to an address of the company's own, where every other one does. They are of gateways.
var takenOut = []string{"service_tier", "serviceTier", "speed", "inference_geo", "previous_response_id", "conversation", "background", "cachedContent", "cached_content",
	"container", "mcp_servers", "prompt", "models", "preset", "fallbacks", "web_search_options", "store", "thread", "extra_body",
	// of gateways such as LiteLLM
	"api_base", "base_url", "api_key", "user_config", "model_list", "context_window_fallbacks"}

type notAllowed string

func (n notAllowed) Error() string { return string(n) + " is not available" }

var errRequest = errors.New("the request is not valid")

// clean leaves in a request to a direct provider only what may be asked. What the person's own programs do is not its business:
// tools that run at the provider are, because they have a price of their own, and so are files that someone else may have put there.
func (p Provider) clean(speaks dialect, raw []byte, body map[string]json.RawMessage) error {
	// A name that is there twice could be one thing here and another one at the provider.
	if !jsontext.Value(raw).IsValid() {
		return errRequest
	}
	if p.Kind == custom { // the company's own
		for _, name := range takenOut {
			delete(body, name)
		}
		return nil
	}
	known := strings.Fields(passedOn[speaks])
	maps.DeleteFunc(body, func(name string, _ json.RawMessage) bool { return !slices.Contains(known, name) })
	if p.Kind == openAI && (speaks == responses || body["messages"] != nil) {
		body["store"] = json.RawMessage("false")
		body["service_tier"] = json.RawMessage(`"default"`) // without it, the project at OpenAI may have a dearer one
	}
	switch speaks {
	case messages:
		return errors.Join(tools(body["tools"]), each(body["messages"], func(m object) error { return anthropicBlocks(m["content"]) }))
	case responses:
		return errors.Join(tools(body["tools"]), openAIItems(body["input"]))
	case contents:
		err := each(body["tools"], func(tool object) error {
			for name := range tool {
				if name != "functionDeclarations" && name != "function_declarations" {
					return notAllowed(name)
				}
			}
			return nil
		})
		err = errors.Join(err, each(body["contents"], geminiParts))
		for _, name := range []string{"systemInstruction", "system_instruction"} {
			if body[name] != nil {
				var said object
				if json.Unmarshal(body[name], &said) != nil {
					return errRequest
				}
				err = errors.Join(err, geminiParts(said))
			}
		}
		return err
	case common:
	}
	return errors.Join(tools(body["tools"]), each(body["messages"], func(m object) error {
		if m["audio"] != nil && !isNull(m["audio"]) { // an answer kept at the provider
			return notAllowed("audio")
		}
		return blocks(m["content"], func(kind string, block object) error {
			switch kind {
			case "text", "image_url", "refusal", "thinking", "redacted_thinking":
				return nil
			case "input_audio":
				if p.Kind == openAI { // Gemini does not say here how much of it was sound, which costs more
					return nil
				}
			case "file":
				return noFile(block["file"])
			}
			return notAllowed(kind)
		})
	}))
}

type object map[string]json.RawMessage

func isNull(raw json.RawMessage) bool { return len(raw) == 0 || string(raw) == "null" }

func (o object) text(name string) string {
	var text string
	json.Unmarshal(o[name], &text)
	return text
}

// each looks at a list of objects. Anything else is refused, because the provider might read it in another way.
func each(raw json.RawMessage, look func(object) error) error {
	if isNull(raw) {
		return nil
	}
	var list []object
	if json.Unmarshal(raw, &list) != nil {
		return errRequest
	}
	for _, one := range list {
		if one == nil {
			return errRequest
		}
		if err := look(one); err != nil {
			return err
		}
	}
	return nil
}

// blocks looks at the parts of a message, which can also be a text alone.
func blocks(raw json.RawMessage, look func(kind string, block object) error) error {
	var text string
	if isNull(raw) || json.Unmarshal(raw, &text) == nil {
		return nil
	}
	return each(raw, func(block object) error { return look(block.text("type"), block) })
}

// isTheirs says whether a tool runs in the assistant's own computer. These have no price of their own.
func isTheirs(kind string) bool {
	return kind == "" || kind == "function" || kind == "custom" ||
		slices.ContainsFunc([]string{"bash_", "text_editor_", "computer_2", "memory_"}, func(begins string) bool { return strings.HasPrefix(kind, begins) })
}

func tools(raw json.RawMessage) error {
	return each(raw, func(tool object) error {
		kind := tool.text("type")
		if kind == "namespace" { // some of them together
			return tools(tool["tools"])
		}
		if !isTheirs(kind) || !isNull(tool["type"]) && kind == "" {
			return notAllowed("the tool " + kind)
		}
		return nil
	})
}

func noFile(raw json.RawMessage) error {
	var file object
	if json.Unmarshal(raw, &file) != nil || !isNull(file["file_id"]) {
		return notAllowed("a file of the provider's")
	}
	return nil
}

func anthropicBlocks(raw json.RawMessage) error {
	return blocks(raw, func(kind string, block object) error {
		switch kind {
		case "text", "thinking", "redacted_thinking", "tool_use", "compaction", "tool_removal", "search_result":
			return nil
		case "tool_result":
			return anthropicBlocks(block["content"])
		case "tool_reference":
			return nil
		case "tool_addition":
			var added struct {
				Type       string
				Definition json.RawMessage
			}
			if json.Unmarshal(block["tool"], &added) != nil || added.Type != "tool_definition" {
				return notAllowed(kind)
			}
			return tools(json.RawMessage("[" + string(added.Definition) + "]"))
		case "image", "document":
			var source object
			if json.Unmarshal(block["source"], &source) != nil {
				return errRequest
			}
			switch source.text("type") {
			case "base64", "url", "text":
				return nil
			case "content":
				return anthropicBlocks(source["content"])
			}
			return notAllowed("a file of the provider's")
		}
		return notAllowed(kind)
	})
}

func openAIItems(raw json.RawMessage) error {
	parts := func(raw json.RawMessage) error {
		return blocks(raw, func(kind string, part object) error {
			switch kind {
			case "input_text", "output_text", "refusal", "input_audio", "text", "summary_text", "reasoning_text":
				return nil
			case "input_image", "input_file":
				if isNull(part["file_id"]) {
					return nil
				}
				return notAllowed("a file of the provider's")
			}
			return notAllowed(kind)
		})
	}
	return blocks(raw, func(kind string, item object) error {
		switch kind {
		case "":
			if item["role"] == nil { // what is only an id means something that is kept there
				return errRequest
			}
			return parts(item["content"])
		case "message":
			return parts(item["content"])
		case "function_call_output", "custom_tool_call_output":
			return parts(item["output"])
		case "additional_tools":
			return tools(item["tools"])
		case "function_call", "custom_tool_call", "reasoning", "compaction", "compaction_trigger":
			return nil
		}
		return notAllowed(kind)
	})
}

func geminiParts(content object) error {
	return each(content["parts"], func(part object) error {
		for name, value := range part {
			switch name {
			case "fileData", "file_data":
				return notAllowed("a file of the provider's")
			case "functionResponse", "function_response":
				var response object
				if json.Unmarshal(value, &response) != nil {
					return errRequest
				}
				if err := geminiParts(response); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// ---- What it took ----

// tokens are how the providers say what a call took. Each has names of its own, so one shape reads them all.
type tokens struct {
	Prompt     int64 `json:"prompt_tokens"`
	Completion int64 `json:"completion_tokens"`
	Total      int64 `json:"total_tokens"`
	PromptOf   split `json:"prompt_tokens_details"`

	Input   int64 `json:"input_tokens"`
	Output  int64 `json:"output_tokens"`
	InputOf split `json:"input_tokens_details"`

	Read  int64 `json:"cache_read_input_tokens"`
	Wrote int64 `json:"cache_creation_input_tokens"`
	Made  struct {
		Hour int64 `json:"ephemeral_1h_input_tokens"`
	} `json:"cache_creation"`

	Asked    int64 `json:"promptTokenCount"`
	Tools    int64 `json:"toolUsePromptTokenCount"`
	Cached   int64 `json:"cachedContentTokenCount"`
	AskedOf  kinds `json:"promptTokensDetails"`
	CachedOf kinds `json:"cacheTokensDetails"`
	Said     int64 `json:"candidatesTokenCount"`
	Thoughts int64 `json:"thoughtsTokenCount"`

	Cost *float64 `json:"cost"` // of some gateways
}

// kinds are how many tokens were of each kind, as Gemini says it.
type kinds []struct {
	Modality string
	Count    int64 `json:"tokenCount"`
}

func (k kinds) audio() (n int64) {
	for _, one := range k {
		if one.Modality == "AUDIO" {
			n += one.Count
		}
	}
	return n
}

type split struct {
	Cached  int64 `json:"cached_tokens"`
	Audio   int64 `json:"audio_tokens"`
	Wrote   int64 `json:"cache_write_tokens"`
	WroteOf struct {
		Long int64 `json:"ttl_12h_tokens"`
	} `json:"cache_write_tokens_details"`
}

// taken is what is paid, each part once.
type taken struct {
	fresh, read, wrote, wroteLong, output int64
	long                                  float64 // what the long part costs, times the price of the input
	audio, audioRead                      int64   // of what was fresh and of what was read: they are also there
}

func (t tokens) taken(speaks dialect) taken {
	all, out, of := t.Prompt, t.Completion, t.PromptOf
	switch speaks {
	case messages: // what it counts as input has nothing of the cache
		return taken{t.Input, t.Read, t.Wrote - min(t.Made.Hour, t.Wrote), min(t.Made.Hour, t.Wrote), t.Output, 2, 0, 0}
	case contents:
		read := t.CachedOf.audio()
		return taken{fresh: max(0, t.Asked+t.Tools-t.Cached), read: t.Cached, output: t.Said + t.Thoughts, audio: max(0, t.AskedOf.audio()-read), audioRead: read}
	case common:
	case responses:
		all, out, of = t.Input, t.Output, t.InputOf
	}
	if all == 0 { // embeddings may only say the total
		all = max(0, t.Total-out)
	}
	long := min(of.WroteOf.Long, of.Wrote)
	return taken{max(0, all-of.Cached-of.Wrote), of.Cached, of.Wrote - long, long, out, 2.5, of.Audio, 0}
}

func (t taken) input() int64 { return t.fresh + t.read + t.wrote + t.wroteLong }

// cost in dollars, with the prices for how long this chat is.
func (t taken) cost(all []rates) float64 {
	var at rates
	for i, r := range all {
		if i == 0 || t.input() > r.From {
			at = r
		}
	}
	audio := float64(t.audio) * at.Audio
	if at.Input > 0 { // from the cache it is as much cheaper as text is
		audio += float64(t.audioRead) * at.Audio * at.Read / at.Input
	}
	return float64(t.fresh)*at.Input + float64(t.read)*at.Read + float64(t.wrote)*at.Write + float64(t.wroteLong)*at.Input*t.long + float64(t.output)*at.Output + audio
}

// meter reads an answer while it goes by, for what it took. A stream says it in parts: Anthropic what went in at the start and what
// came out at the end, others all of it at the end or again and again.
type meter struct {
	off    bool // the provider says the cost itself
	speaks dialect
	stream bool
	line   []byte
	found  tokens
	ended  bool // it said all of it
}

const longestLine = 48 << 20

func (m *meter) Write(p []byte) (int, error) {
	if m.off {
		return len(p), nil
	}
	if !m.stream {
		if len(m.line) < longestLine {
			m.line = append(m.line, p...)
		}
		return len(p), nil
	}
	n := len(p)
	for len(p) > 0 {
		line, rest, whole := bytes.Cut(p, []byte("\n"))
		if len(m.line) < longestLine {
			m.line = append(m.line, line...)
		}
		if whole {
			if data, ok := bytes.CutPrefix(m.line, []byte("data:")); ok {
				m.look(data)
			}
			m.line = m.line[:0]
		}
		p = rest
	}
	return n, nil
}

// took is what the call took, once the answer is over.
func (m *meter) took() (taken, *float64, bool) {
	if len(m.line) > 0 {
		m.look(bytes.TrimPrefix(m.line, []byte("data:")))
	}
	return m.found.taken(m.speaks), m.found.Cost, m.ended
}

func (m *meter) look(event []byte) {
	if !bytes.Contains(event, []byte(`"usage`)) {
		return
	}
	var said struct {
		Type     string
		Usage    json.RawMessage
		Message  struct{ Usage json.RawMessage }
		Response struct{ Usage json.RawMessage }
		Gemini   json.RawMessage `json:"usageMetadata"`
	}
	if json.Unmarshal(event, &said) != nil {
		return
	}
	for _, usage := range []json.RawMessage{said.Usage, said.Message.Usage, said.Response.Usage, said.Gemini} {
		if isNull(usage) || json.Unmarshal(usage, &m.found) != nil { // what a later part does not say stays
			continue
		}
		m.ended = m.ended || said.Type != "message_start"
	}
}

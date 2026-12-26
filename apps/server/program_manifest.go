package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"platform/db"
)

type manifest struct {
	Start        string   `json:"start,omitempty"`
	Hosts        []string `json:"hosts"`
	Integrations []string `json:"integrations"`
	AI           bool     `json:"ai"`
	AlwaysOn     bool     `json:"alwaysOn"`
}

func readManifest(raw []byte) (m manifest, err error) {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&m) != nil {
		return m, errors.New(`app.json is not valid. It takes "start", "hosts", "integrations", "ai" and "alwaysOn".`)
	}
	if m.Start = strings.TrimSpace(m.Start); m.Start == "" || len(m.Start) > 500 {
		return m, errors.New(`app.json needs "start", like "node server.js".`)
	}
	if len(m.Hosts) > 20 || len(m.Integrations) > 20 {
		return m, errors.New("app.json asks for too many places.")
	}
	for i, host := range m.Hosts {
		if m.Hosts[i] = strings.ToLower(host); !hostRule.MatchString(m.Hosts[i]) {
			return m, fmt.Errorf("app.json: %q is not a host. Write it like api.example.com.", host)
		}
	}
	return m, nil
}

func manifestOf(raw json.RawMessage) (m manifest) {
	json.Unmarshal(raw, &m)
	return m
}

// both is what was asked for and also allowed.
func (m manifest) both(allowed manifest) manifest {
	within := func(asked, given []string) []string {
		out := []string{}
		for _, one := range asked {
			if slices.Contains(given, one) {
				out = append(out, one)
			}
		}
		return out
	}
	return manifest{Hosts: within(m.Hosts, allowed.Hosts), Integrations: within(m.Integrations, allowed.Integrations),
		AI: m.AI && allowed.AI, AlwaysOn: m.AlwaysOn && allowed.AlwaysOn}
}

func (m manifest) missing(has manifest) bool {
	return len(m.Hosts) > len(has.Hosts) || len(m.Integrations) > len(has.Integrations) || m.AI && !has.AI || m.AlwaysOn && !has.AlwaysOn
}

func mayHave(p db.Program) manifest { return manifestOf(p.Manifest).both(manifestOf(p.Allowed)) }

// mayUse decides which of its owner's integrations an app has. Once others can open it, only those that every one of them
// has anyway: what came in with the owner's own sign-in, or is only for their team, stays with the owner.
func mayUse(row db.ProgramRow, c db.ConnectorsForRow) bool {
	if !slices.Contains(mayHave(row.Program).Integrations, c.Slug) || c.Kind == "cli" {
		return false
	}
	return row.Access == "private" || forEveryone(c)
}

func forEveryone(c db.ConnectorsForRow) bool {
	return c.OwnerID == nil && c.GroupID == nil && slices.Contains([]string{"open", "company", "shared"}, c.Access)
}

func (m manifest) words() string {
	list := slices.Concat(m.Hosts, m.Integrations)
	if m.AI {
		list = append(list, "AI")
	}
	if m.AlwaysOn {
		list = append(list, "always on")
	}
	if len(list) == 0 {
		return "nothing"
	}
	return strings.Join(list, ", ")
}

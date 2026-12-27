package main

import (
	"net/netip"
	"testing"
)

func TestPublic(t *testing.T) {
	for address, want := range map[string]bool{
		"93.184.216.34": true, "2606:2800:220:1::1": true,
		"127.0.0.1": false, "10.213.0.3": false, "172.17.0.1": false, "192.168.1.1": false, "169.254.169.254": false, "100.100.1.1": false,
		"0.0.0.0": false, "::1": false, "fd00::1": false, "fe80::1": false, "64:ff9b::a00:1": false, "224.0.0.1": false, "255.255.255.255": false,
	} {
		if got := public(netip.MustParseAddr(address).Unmap()); got != want {
			t.Errorf("%s: %v", address, got)
		}
	}
	if public(netip.MustParseAddr("::ffff:10.0.0.1").Unmap()) {
		t.Error("an inside address written as IPv6 got through")
	}
}

func TestLastUsage(t *testing.T) {
	stream := `data: {"choices":[{"delta":{"content":"\"usage\": 3"}}],"usage":null}` + "\n\n" +
		`data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2,"cost":0.004}}` + "\n\ndata: [DONE]\n\n"
	if u, ok := lastUsage([]byte(stream)); !ok || *u.Cost != 0.004 || u.Input != 7 {
		t.Error(u, ok)
	}
	if _, ok := lastUsage([]byte(`data: {"usage":null}`)); ok {
		t.Error("found a cost where there is none")
	}
}

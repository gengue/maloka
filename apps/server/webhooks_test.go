package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/http"
	"testing"
	"time"
)

func TestSigned(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("a key of some length"))
	sign := func(id string, at int64, body string) http.Header {
		mac := hmac.New(sha256.New, []byte("a key of some length"))
		fmt.Fprintf(mac, "%s.%d.%s", id, at, body)
		h := http.Header{}
		h.Set("Webhook-Id", id)
		h.Set("Webhook-Timestamp", fmt.Sprint(at))
		h.Set("Webhook-Signature", "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		return h
	}
	if id, ok := signed(sign("m1", now.Unix(), "{}"), []byte("{}"), secret, now); !ok || id != "m1" {
		t.Error("a good one was refused")
	}
	if _, ok := signed(sign("m1", now.Unix()-3600, "{}"), []byte("{}"), secret, now); ok {
		t.Error("an old one got in")
	}
	if _, ok := signed(sign("m1", now.Unix(), "{}"), []byte("{1}"), secret, now); ok {
		t.Error("a changed one got in")
	}
	if _, ok := signed(http.Header{}, []byte("{}"), secret, now); ok {
		t.Error("an unsigned one got in")
	}
	// GitLab's own way: always a number, and the secret as it is.
	h := http.Header{}
	h.Set("Webhook-Id", "m2")
	h.Set("X-Gitlab-Token", secret)
	if id, ok := signed(h, []byte("{}"), secret, now); !ok || id != "m2" {
		t.Error("GitLab's was refused")
	}
	h.Set("X-Gitlab-Token", "wrong")
	if _, ok := signed(h, []byte("{}"), secret, now); ok {
		t.Error("a wrong secret got in")
	}
	h.Set("X-Gitlab-Token", secret)
	h.Set("Webhook-Signature", "v1,AAAA")
	if _, ok := signed(h, []byte("{}"), secret, now); ok {
		t.Error("a wrong signature got in with the secret")
	}
}

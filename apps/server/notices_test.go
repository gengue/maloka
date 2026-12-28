package main

import (
	"net"
	"net/url"
	"testing"
	"time"
)

func TestMailServerThatDoesNotAnswer(t *testing.T) {
	quiet, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer quiet.Close()
	before := mailPatience
	mailPatience = 100 * time.Millisecond
	defer func() { mailPatience = before }()
	done := make(chan error, 1)
	go func() {
		done <- deliver(&url.URL{Host: quiet.Addr().String()}, "a@example.test", "b@example.test", "Hello")
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Error("it says that it was sent")
		}
	case <-time.After(5 * time.Second):
		t.Error("it waits forever")
	}
}

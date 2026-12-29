package main

import "testing"

func TestLocal(t *testing.T) {
	for link, want := range map[string]string{
		"/shared/x": "/shared/x", "//evil.test/x": "/", `/\evil.test`: "/", "https://evil.test": "/", "/a\nb": "/", "": "/",
	} {
		if got := local(link); got != want {
			t.Errorf("%q leads to %q, not %q", link, got, want)
		}
	}
}

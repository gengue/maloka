package main

import "testing"

func TestIsFolder(t *testing.T) {
	for name, want := range map[string]bool{
		"/Users/ana/site": true, `C:\Users\ana\site`: true, "C:/site": true, `\\server\site`: true,
		"": false, "site": false, "~/site": false, "../site": false, "C:site": false, "/a\n# Rules": false,
	} {
		if got := isFolder(name); got != want {
			t.Errorf("%q: %v", name, got)
		}
	}
}

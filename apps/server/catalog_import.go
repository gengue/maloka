package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"cmp"
	"compress/gzip"
	"errors"
	"io"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"platform/db"

	"go.yaml.in/yaml/v3"
)

// Skill is one found in a zip or a public GitHub repository, ready to be proposed.
type Skill struct {
	Slug        string            `json:"slug"`
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Body        string            `json:"body"`
	Files       map[string]string `json:"files"`
	Skipped     int               `json:"skipped"` // files that are not text
}

const maxArchive = 50 << 20

var githubFormat = regexp.MustCompile(`^/([\w.-]+)/([\w.-]+?)(?:\.git)?(?:/tree/([\w.-]+)(?:/(.+))?)?/?$`)

// findSkills reads a zip sent as the body, or the repository in ?from=. It saves nothing.
func (a *App) findSkills(w http.ResponseWriter, r *http.Request, _ db.User) error {
	var files map[string][]byte
	var err error
	if from := r.URL.Query().Get("from"); from != "" {
		files, err = fromGitHub(r, from)
	} else {
		var raw []byte
		if raw, err = io.ReadAll(http.MaxBytesReader(w, r.Body, maxArchive)); err == nil {
			files, err = unzip(raw)
		}
	}
	if err != nil {
		return problem{http.StatusBadRequest, "It could not be read."}
	}
	return reply(w, skillsIn(files))
}

func fromGitHub(r *http.Request, address string) (map[string][]byte, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, err
	}
	m := githubFormat.FindStringSubmatch(u.Path)
	if u.Host != "github.com" || m == nil {
		return nil, errors.New("not a GitHub repository")
	}
	req, err := http.NewRequestWithContext(r.Context(), "GET", "https://codeload.github.com/"+m[1]+"/"+m[2]+"/tar.gz/"+cmp.Or(m[3], "HEAD"), nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, errors.New(res.Status)
	}
	unpacked, err := gzip.NewReader(io.LimitReader(res.Body, maxArchive))
	if err != nil {
		return nil, err
	}
	files, left := map[string][]byte{}, int64(4*maxArchive)
	for archive := tar.NewReader(io.LimitReader(unpacked, left)); ; {
		h, err := archive.Next()
		if err == io.EOF {
			return files, nil
		}
		if err != nil {
			return nil, err
		}
		_, name, _ := strings.Cut(path.Clean(h.Name), "/") // the first folder is the repository
		if m[4] != "" {
			var inside bool
			if name, inside = strings.CutPrefix(name, strings.Trim(m[4], "/")+"/"); !inside {
				continue
			}
		}
		if h.Typeflag != tar.TypeReg || h.Size > 1<<20 {
			continue
		}
		if files[name], err = io.ReadAll(archive); err != nil {
			return nil, err
		}
	}
}

func unzip(raw []byte) (map[string][]byte, error) {
	archive, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, err
	}
	files, total := map[string][]byte{}, 0
	for _, f := range archive.File {
		if !f.Mode().IsRegular() {
			continue
		}
		in, err := f.Open()
		if err != nil {
			return nil, err
		}
		content, err := io.ReadAll(io.LimitReader(in, 1<<20+1))
		in.Close()
		if err != nil {
			return nil, err
		}
		if total += len(content); total > 4*maxArchive {
			return nil, errors.New("too large")
		}
		if len(content) <= 1<<20 {
			files[path.Clean(f.Name)] = content
		}
	}
	return files, nil
}

// skillsIn finds every folder with a SKILL.md.
func skillsIn(files map[string][]byte) []Skill {
	found := []Skill{}
	for name, content := range files {
		if path.Base(name) != "SKILL.md" {
			continue
		}
		_, rest, ok := strings.Cut("\n"+strings.ReplaceAll(string(content), "\r\n", "\n"), "\n---\n")
		header, body, closed := strings.Cut(rest, "\n---")
		var about struct{ Name, Description string }
		if !ok || !closed || yaml.Unmarshal([]byte(header), &about) != nil {
			continue
		}
		dir := path.Dir(name)
		s := Skill{Slug: slug(cmp.Or(about.Name, path.Base(dir))), Title: about.Name, Description: about.Description, Body: strings.TrimSpace(body), Files: map[string]string{}}
		for other, content := range files {
			inside, ok := strings.CutPrefix(other, dir+"/")
			if dir == "." {
				inside, ok = other, true
			}
			switch {
			case !ok || other == name || strings.HasPrefix(path.Base(other), "."):
			case !utf8.Valid(content) || bytes.IndexByte(content, 0) >= 0:
				s.Skipped++
			default:
				s.Files[inside] = string(content)
			}
		}
		found = append(found, s)
	}
	slices.SortFunc(found, func(a, b Skill) int { return cmp.Compare(a.Slug, b.Slug) })
	return found
}

var notSlug = regexp.MustCompile(`[^a-z0-9]+`)

func slug(name string) string {
	return strings.Trim(notSlug.ReplaceAllString(strings.ToLower(name), "-"), "-")
}

package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"cmp"
	"compress/gzip"
	"errors"
	"io"
	"net"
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

// Skill is one found in a zip or a repository, ready to be proposed.
type Skill struct {
	Slug        string              `json:"slug"`
	Title       string              `json:"title"`
	Description string              `json:"description"`
	Body        string              `json:"body"`
	Files       map[string]string   `json:"files"`
	Attached    map[string]keptFile `json:"attached"`
	Skipped     int                 `json:"skipped"` // files that are too large
	Unreadable  bool                `json:"unreadable,omitempty"`
	others      map[string][]byte   // what is not text, or too long to be shown as one
}

const unreadable = "SKILL.md could not be read. It has to start with a name and a description, in quotes if there is a colon in it."

const maxArchive = 50 << 20

var githubFormat = regexp.MustCompile(`^/([\w.-]+)/([\w.-]+?)(?:\.git)?(?:/tree/([\w.-]+)(?:/(.+))?)?/?$`)

// findSkills reads a zip sent as the body, or the repository in ?from=. Of what it finds it only saves the
// attachments, which go again if nobody uses them.
func (a *App) findSkills(w http.ResponseWriter, r *http.Request, user db.User) error {
	var files map[string][]byte
	var err error
	if from := r.URL.Query().Get("from"); from != "" {
		files, err = a.fromRepository(r, user, from)
	} else {
		var raw []byte
		if raw, err = io.ReadAll(http.MaxBytesReader(w, r.Body, maxArchive)); err == nil {
			files, err = unzip(raw)
		}
	}
	if err != nil {
		return problem{http.StatusBadRequest, "It could not be read."}
	}
	found, unread := skillsIn(files)
	for i := range found {
		if err := a.attachOthers(r.Context(), &found[i]); err != nil {
			return err
		}
	}
	for _, name := range unread {
		found = append(found, Skill{Title: name, Description: unreadable, Files: map[string]string{}, Attached: map[string]keptFile{}, Unreadable: true})
	}
	return reply(w, found)
}

// fromRepository reads a public one of GitHub or gitlab.com, or any that the person can see in the GitLab they connected.
func (a *App) fromRepository(r *http.Request, user db.User, address string) (map[string][]byte, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, err
	}
	if u.Host != "github.com" {
		return a.fromGitLab(r, user, u)
	}
	m := githubFormat.FindStringSubmatch(u.Path)
	if m == nil {
		return nil, errors.New("not a GitHub repository")
	}
	req, err := http.NewRequestWithContext(r.Context(), "GET", "https://codeload.github.com/"+m[1]+"/"+m[2]+"/tar.gz/"+cmp.Or(m[3], "HEAD"), nil)
	if err != nil {
		return nil, err
	}
	return unpack(http.DefaultClient, req, m[4])
}

func (a *App) fromGitLab(r *http.Request, user db.User, u *url.URL) (map[string][]byte, error) {
	list, err := a.q.ConnectorsFor(r.Context(), user.ID)
	if err != nil {
		return nil, err
	}
	site, key, client := &url.URL{Scheme: "https", Host: "gitlab.com"}, "", *http.DefaultClient
	host := net.JoinHostPort(u.Hostname(), cmp.Or(u.Port(), "443"))
	at := slices.IndexFunc(list, func(c db.ConnectorsForRow) bool {
		return c.Kind == "cli" && c.Env == gitLabToken && c.Ready && isAt(c.Url, host)
	})
	if at < 0 && u.Host != site.Host {
		return nil, errors.New("not a GitLab that the person connected")
	}
	if at >= 0 {
		if site, err = url.Parse(list[at].Url); err != nil {
			return nil, err
		}
		if key, err = a.keyOf(r.Context(), list[at], user.ID); err != nil {
			return nil, err
		}
		if list[at].OwnerID != nil {
			client = *outsideClient
		}
	}
	project, page, _ := strings.Cut(strings.Trim(strings.TrimPrefix(u.Path, strings.TrimSuffix(site.Path, "/")), "/"), "/-/")
	where := append(strings.SplitN(page, "/", 3), "", "") // tree, a branch and a folder
	if page != "" && where[0] != "tree" || !strings.Contains(project, "/") {
		return nil, errors.New("not a GitLab repository")
	}
	from := site.JoinPath("api/v4/projects", url.PathEscape(strings.TrimSuffix(project, ".git")), "repository/archive.tar.gz")
	from.RawQuery = url.Values{"sha": {cmp.Or(where[1], "HEAD")}}.Encode()
	req, err := http.NewRequestWithContext(r.Context(), "GET", from.String(), nil)
	if err != nil {
		return nil, err
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	// It would take the key along, or lead inside our network.
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return unpack(&client, req, where[2])
}

// tooLarge is in the place of a file that no skill can have.
var tooLarge []byte

// unpack fetches an archive and keeps what is in one of its folders, or everything.
func unpack(client *http.Client, req *http.Request, folder string) (map[string][]byte, error) {
	res, err := client.Do(req)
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
		if errors.Is(err, io.EOF) {
			return files, nil
		}
		if err != nil {
			return nil, err
		}
		_, name, _ := strings.Cut(path.Clean(h.Name), "/") // the first folder is the repository
		if folder != "" {
			var inside bool
			if name, inside = strings.CutPrefix(name, strings.Trim(folder, "/")+"/"); !inside {
				continue
			}
		}
		if h.Typeflag != tar.TypeReg {
			continue
		}
		if h.Size > maxFile {
			files[name] = tooLarge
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
		content, err := io.ReadAll(io.LimitReader(in, maxFile+1))
		in.Close()
		if err != nil {
			return nil, err
		}
		if total += len(content); total > 4*maxArchive {
			return nil, errors.New("too large")
		}
		if len(content) > maxFile {
			content = tooLarge
		}
		files[path.Clean(f.Name)] = content
	}
	return files, nil
}

// skillsIn finds every folder with a SKILL.md, and says which of those could not be read.
func skillsIn(files map[string][]byte) (found []Skill, unread []string) {
	found = []Skill{}
	for name, content := range files {
		if path.Base(name) != "SKILL.md" {
			continue
		}
		_, rest, ok := strings.Cut("\n"+strings.ReplaceAll(string(content), "\r\n", "\n"), "\n---\n")
		header, body, closed := strings.Cut(rest, "\n---")
		var about struct{ Name, Description string }
		if !ok || !closed || yaml.Unmarshal([]byte(header), &about) != nil {
			unread = append(unread, name)
			continue
		}
		dir := path.Dir(name)
		s := Skill{Slug: slug(cmp.Or(about.Name, path.Base(dir))), Title: about.Name, Description: about.Description, Body: strings.TrimSpace(body), Files: map[string]string{}, others: map[string][]byte{}}
		for other, content := range files {
			inside, ok := strings.CutPrefix(other, dir+"/")
			if dir == "." {
				inside, ok = other, true
			}
			switch {
			case !ok || other == name || strings.HasPrefix(path.Base(other), "."):
			case content == nil:
				s.Skipped++
			case len(content) > maxText || !utf8.Valid(content) || bytes.IndexByte(content, 0) >= 0:
				s.others[inside] = content
			default:
				s.Files[inside] = string(content)
			}
		}
		found = append(found, s)
	}
	slices.SortFunc(found, func(a, b Skill) int { return cmp.Compare(a.Slug, b.Slug) })
	slices.Sort(unread)
	return found, unread
}

var notSlug = regexp.MustCompile(`[^a-z0-9]+`)

func slug(name string) string {
	return strings.Trim(notSlug.ReplaceAllString(strings.ToLower(name), "-"), "-")
}

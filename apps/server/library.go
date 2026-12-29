package main

import (
	"archive/tar"
	"bytes"
	"cmp"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"platform/db"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// The library is what an account has made: the files of its work folder, with who made each, and pictures of its pages and apps.

type libraryFile struct {
	workFile
	By *maker `json:"by"` // not there if we cannot tell
}

// maker is a person, or a chat and the bot it is with, if any.
type maker struct {
	Person string `json:"person,omitempty"`
	Chat   string `json:"chat,omitempty"`
	Bot    string `json:"bot,omitempty"`
}

func (a *App) library(w http.ResponseWriter, r *http.Request, account db.User) error {
	ctx := r.Context()
	defer a.envs.Use(account.ID)()
	address, token, err := a.startForAPI(ctx, account.ID)
	if err != nil {
		return err
	}
	uploads, err := a.q.Uploads(ctx, account.ID)
	if err != nil {
		return err
	}
	files, err := a.workFiles(ctx, account.ID)
	if err != nil {
		return err
	}
	chats, err := a.chatWork(ctx, account.ID, address, token)
	if err != nil {
		return err
	}
	people, gone := map[string]db.UploadsRow{}, []string{}
	for _, one := range uploads {
		if len(files) < maxListed && !slices.ContainsFunc(files, func(file workFile) bool { return file.Path == one.Path }) {
			gone = append(gone, one.Path)
		}
		people[one.Path] = one
	}
	if len(gone) > 0 {
		if err := a.q.ForgetUploads(ctx, db.ForgetUploadsParams{AccountID: account.ID, Paths: gone}); err != nil {
			return err
		}
	}
	listed := make([]libraryFile, len(files))
	for i, file := range files {
		listed[i] = libraryFile{workFile: file}
		if by, ok := people[file.Path]; ok && by.At.Equal(file.Modified) {
			listed[i].By = &maker{Person: cmp.Or(by.Name, by.Email)}
		} else {
			listed[i].By = madeBy(chats, file.Path, file.Modified)
		}
	}
	shares, err := a.q.SharesOf(ctx, account.ID)
	if err != nil {
		return err
	}
	published := map[string]*maker{}
	for _, one := range shares {
		if one.Kind != "page" && one.Kind != "app" {
			continue
		}
		if by := madeBy(chats, "", one.UpdatedAt); by != nil {
			published[one.ID] = by
		}
		if !one.Pictured {
			go a.look(account.ID, one.ID, one.Version)
		}
	}
	return reply(w, map[string]any{"files": listed, "published": published})
}

const chatPatience = 4 * time.Second // the next visit reads the rest

// chatWork is when each chat was working, after asking T3 Code about those that went on.
func (a *App) chatWork(ctx context.Context, account int64, address, token string) ([]chatWorked, error) {
	known, err := a.q.ChatWork(ctx, account)
	if err != nil {
		return nil, err
	}
	read, chats := map[string]time.Time{}, map[string]chatWorked{}
	for _, one := range known {
		var work []t3.Work
		if err := json.Unmarshal(one.Runs, &work); err != nil {
			return nil, err
		}
		read[one.Chat] = one.ReadTo
		chats[one.Chat] = chatWorked{one.Chat, one.Parent, one.Bot, work}
	}
	asking, cancel := context.WithTimeout(ctx, chatPatience)
	defer cancel()
	err = t3.WorkSince(asking, address, token, read, func(one t3.Worked) error {
		if slices.ContainsFunc(one.Work, func(w t3.Work) bool { return w.To == nil }) {
			one.UpdatedAt = time.Unix(0, 0) // it is not over
		}
		bot := ""
		if named := chatBot.FindStringSubmatch(one.First); named != nil {
			bot = named[1]
		}
		chats[one.Chat] = chatWorked{one.Chat, one.Parent, bot, one.Work}
		return a.q.SetChatWork(ctx, db.SetChatWorkParams{AccountID: account, Chat: one.Chat, Parent: one.Parent, Bot: bot, ReadTo: one.UpdatedAt, Runs: encode(one.Work)})
	})
	if err != nil && ctx.Err() == nil {
		log.Printf("chats of user %d: %v", account, err) // the files matter more than who made them
	}
	list := make([]chatWorked, 0, len(chats))
	for _, one := range chats {
		list = append(list, one)
	}
	return list, ctx.Err()
}

var chatBot = regexp.MustCompile(`^\s*\$bot-([\w-]+)`)

type chatWorked struct {
	chat, parent, bot string
	work              []t3.Work
}

// madeBy finds the chat that was working when a file changed. If there were several, only one that named the file counts.
func madeBy(chats []chatWorked, file string, at time.Time) *maker {
	byID := map[string]chatWorked{}
	for _, one := range chats {
		byID[one.chat] = one
	}
	then, named := map[string]bool{}, map[string]bool{}
	for _, one := range chats {
		for _, work := range one.work {
			// The time of a file comes here in whole seconds.
			if at.Before(work.From.Truncate(time.Second)) || work.To != nil && at.After(*work.To) {
				continue
			}
			who := visible(byID, one)
			then[who] = true
			if file != "" && slices.ContainsFunc(work.Files, func(name string) bool { return path.Join(workFolder, file) == name || file == path.Clean(name) }) {
				named[who] = true
			}
		}
	}
	if len(named) > 0 {
		then = named
	}
	// The main chat waits while its bots work.
	for who := range then {
		delete(then, byID[who].parent)
	}
	if len(then) != 1 {
		return nil
	}
	for who := range then {
		return &maker{Chat: who, Bot: byID[who].bot}
	}
	return nil
}

// visible is the chat that a person knows: a helper that a chat started by itself is part of that chat.
func visible(byID map[string]chatWorked, one chatWorked) string {
	for range len(byID) {
		if one.parent == "" || strings.HasPrefix(one.parent, mainPrefix) {
			break
		}
		above, ok := byID[one.parent]
		if !ok {
			return one.parent
		}
		one = above
	}
	return one.chat
}

// ---- Pictures of pages and apps ----

const (
	lookName = ".look.webp"
	maxLook  = 500 << 10
)

//go:embed look.mjs
var lookScript string

var looks struct {
	sync.Mutex          // one at a time, because each opens a browser
	tried      sync.Map // id and version of those that were tried since the server started
}

// look takes the picture of a version in its account's environment, where the code of the page or app has been already.
func (a *App) look(account int64, id string, version int32) {
	if _, tried := looks.tried.LoadOrStore(id+":"+itoa(int64(version)), true); tried {
		return
	}
	looks.Lock()
	defer looks.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if err := a.takeLook(ctx, account, id, version); err != nil {
		log.Printf("picture of %s: %v", id, err)
	}
}

// takePicture unpacks a folder that comes in and says what look.mjs says of it. Nothing it started stays.
const takePicture = `at=$(mktemp -d) && mkdir "$at/page" "$at/data" || exit 1
head -c "$2" | tar -x "$3" -f - -C "$at/page" && timeout -k 2 30 node --input-type=module -e "$1" "$at/page" "$at/data"
said=$?
for one in $(ps -o pid= -s $$); do [ "$one" = $$ ] || kill -KILL "$one" 2> /dev/null; done
rm -rf "$at"
exit $said`

func (a *App) takeLook(ctx context.Context, account int64, id string, version int32) error {
	files, err := a.q.PageFiles(ctx, db.PageFilesParams{ShareID: id, Version: version})
	if err != nil || len(files) == 0 {
		return err
	}
	folder, packed := files[0].Content, "-z"
	if files[0].Path != "app.tar.gz" {
		packed = "--no-same-owner" // that is, not packed
		var out bytes.Buffer
		t := tar.NewWriter(&out)
		for _, file := range files {
			if err := t.WriteHeader(&tar.Header{Name: file.Path, Size: int64(len(file.Content)), Mode: 0o644}); err != nil {
				return err
			}
			if _, err := t.Write(file.Content); err != nil {
				return err
			}
		}
		if err := t.Close(); err != nil {
			return err
		}
		folder = out.Bytes()
	}
	defer a.envs.Use(account)()
	if _, _, err := a.envs.Start(ctx, account, false); err != nil {
		return err
	}
	var picture bytes.Buffer
	if err := a.envs.on(account).docker.Pipe(ctx, a.envs.name(account), "/tmp", bytes.NewReader(folder), &picture, "setsid", "-w", "sh", "-c", takePicture, "sh", lookScript, strconv.Itoa(len(folder)), packed); err != nil {
		return err
	}
	if picture.Len() > maxLook || http.DetectContentType(picture.Bytes()) != "image/webp" {
		return errors.New("that is not a picture")
	}
	return a.q.AddLook(ctx, db.AddLookParams{ID: id, Version: version, Content: picture.Bytes()})
}

func (a *App) showLook(w http.ResponseWriter, r *http.Request) {
	user, _ := a.auth.User(r)
	s, err := a.q.Shared(r.Context(), r.PathValue("id"))
	if err != nil || !a.mayOpen(r.Context(), s, user) {
		http.NotFound(w, r)
		return
	}
	file, err := a.q.PageFile(r.Context(), db.PageFileParams{ShareID: s.ID, Version: s.Version, Path: lookName})
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			log.Println("picture:", err)
		}
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "image/webp")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, max-age=3600") // its address has the version
	h.Set("X-Robots-Tag", "noindex")
	w.Write(file.Content)
}

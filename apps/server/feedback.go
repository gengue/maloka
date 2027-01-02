package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"platform/db"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// What people write to the administrators, and the app that passes it on. We know no issue tracker: an administrator chooses
// an app, it gets every message in the same form, and it knows the tracker.

const (
	feedbackApp    = "feedback-app" // the setting with the app's link
	feedbackImages = 4
	feedbackImage  = 1 << 20
	feedbackHourly = 20
	eventHeader    = "X-Platform-Event" // only we can send it, see introduce
)

// How long to wait after each try that failed. After the last one an administrator has to ask for it.
var feedbackWaits = []time.Duration{time.Minute, 5 * time.Minute, 30 * time.Minute, 2 * time.Hour, 12 * time.Hour}

// feedbackContext is all that goes with a message. The person sees it before sending. Nothing of a chat belongs here, not even
// its title: administrators do not see what people write there.
type feedbackContext struct {
	Page    string `json:"page"`
	Space   string `json:"space"`
	Model   string `json:"model"`
	Device  string `json:"device"`
	Version string `json:"version"`
}

func (a *App) giveFeedback(w http.ResponseWriter, r *http.Request, account db.User) error {
	ctx, user := r.Context(), person(r, account)
	var in struct {
		Text    string
		Context struct{ Page, Model, Device, Version string }
		Images  [][]byte
	}
	if err := read(r, &in); err != nil {
		return err
	}
	in.Text = strings.TrimSpace(in.Text)
	if in.Text == "" || utf8.RuneCountInString(in.Text) > 5000 {
		return problem{http.StatusBadRequest, "Write between 1 and 5000 characters."}
	}
	about := feedbackContext{Page: in.Context.Page, Model: in.Context.Model, Device: in.Context.Device, Version: in.Context.Version}
	for _, one := range []string{about.Page, about.Model, about.Device, about.Version} {
		if len(one) > 200 {
			return problem{http.StatusBadRequest, "The request is not valid."}
		}
	}
	if account.Space {
		about.Space = account.Name
	}
	if len(in.Images) > feedbackImages {
		return problem{http.StatusBadRequest, "Up to " + strconv.Itoa(feedbackImages) + " pictures."}
	}
	for _, image := range in.Images {
		if len(image) > feedbackImage || pictureType(image) == "" {
			return problem{http.StatusBadRequest, "That picture cannot be used."}
		}
	}
	chosen, err := setting[string](ctx, a.q, feedbackApp)
	if err != nil {
		return err
	}
	state := "kept"
	if chosen != "" {
		state = "waiting"
	}
	if err := inTx(ctx, a.pool, func(q *db.Queries) error {
		if err := q.LockUser(ctx, user.ID); err != nil { // or many at once would all count the same
			return err
		}
		if lately, err := q.FeedbackLately(ctx, user.ID); err != nil {
			return err
		} else if lately >= feedbackHourly {
			return problem{http.StatusTooManyRequests, "That is a lot in one hour. Try again later."}
		}
		id, err := q.AddFeedback(ctx, db.AddFeedbackParams{UserID: user.ID, Text: in.Text, Context: encode(about), State: state})
		if err != nil {
			return err
		}
		for n, image := range in.Images {
			if err := q.AddFeedbackImage(ctx, db.AddFeedbackImageParams{FeedbackID: id, N: int32(n), Type: pictureType(image), Content: image}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return err
	}
	a.sendFeedbackNow()
	return done(w, nil)
}

// pictureType looks at what it is, not at what it is called. Empty if it is no picture that every browser shows.
func pictureType(content []byte) string {
	if kind := http.DetectContentType(content); slices.Contains([]string{"image/png", "image/jpeg", "image/webp"}, kind) {
		return kind
	}
	return ""
}

// ---- For administrators ----

func (a *App) feedback(w http.ResponseWriter, r *http.Request, _ db.User) error {
	list, err := a.q.Feedback(r.Context())
	if err != nil {
		return err
	}
	chosen, err := setting[string](r.Context(), a.q, feedbackApp)
	if err != nil {
		return err
	}
	rows, err := a.q.Programs(r.Context())
	if err != nil {
		return err
	}
	type app struct {
		ID    string `json:"id"`
		Title string `json:"title"`
	}
	apps := []app{}
	for _, row := range rows {
		if row.Program.ShareID == chosen || takesFeedback(db.ProgramRow(row)) == nil {
			apps = append(apps, app{row.Program.ShareID, row.Title})
		}
	}
	return reply(w, map[string]any{"list": list, "app": chosen, "apps": apps})
}

func (a *App) feedbackImage(w http.ResponseWriter, r *http.Request, _ db.User) error {
	n, err := strconv.ParseInt(r.PathValue("n"), 10, 32)
	if err != nil {
		return pgx.ErrNoRows
	}
	image, err := a.q.FeedbackImage(r.Context(), db.FeedbackImageParams{FeedbackID: pathID(r), N: int32(n)})
	if err != nil {
		return err
	}
	return showPicture(w, image.Content, "no-store")
}

// showPicture sends one that somebody uploaded, as nothing else than a picture.
func showPicture(w http.ResponseWriter, content []byte, keep string) error {
	w.Header().Set("Content-Type", pictureType(content))
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, "+keep)
	_, err := w.Write(content)
	return err
}

func (a *App) finishFeedback(w http.ResponseWriter, r *http.Request, _ db.User) error {
	return done(w, orNone(pgx.ErrNoRows)(a.q.FinishFeedback(r.Context(), pathID(r))))
}

// sendFeedback sends one that was only kept, or whose tries all failed.
func (a *App) sendFeedback(w http.ResponseWriter, r *http.Request, _ db.User) error {
	if chosen, err := setting[string](r.Context(), a.q, feedbackApp); err != nil {
		return err
	} else if chosen == "" {
		return problem{http.StatusConflict, "Choose first where to send it."}
	}
	defer a.sendFeedbackNow()
	return done(w, orNone(pgx.ErrNoRows)(a.q.SendFeedback(r.Context(), pathID(r))))
}

// orNone makes an error of a change that found nothing to change.
func orNone(none error) func(rows int64, err error) error {
	return func(rows int64, err error) error {
		if err == nil && rows == 0 {
			return none
		}
		return err
	}
}

// chooseFeedbackApp says which app gets what people write from now on. Empty: none.
func (a *App) chooseFeedbackApp(w http.ResponseWriter, r *http.Request, actor db.User, in struct{ App string }) error {
	ctx := r.Context()
	name := "nobody else"
	if in.App != "" {
		row, err := a.q.Program(ctx, db.ProgramParams{ShareID: &in.App})
		if err != nil {
			return err
		}
		if err := takesFeedback(row); err != nil {
			return problem{http.StatusConflict, err.Error()}
		}
		name = row.Title
	}
	if err := inTx(ctx, a.pool, func(q *db.Queries) error {
		if err := q.SetSetting(ctx, db.SetSettingParams{Key: feedbackApp, Value: encode(in.App)}); err != nil || in.App != "" {
			return err
		}
		return q.KeepFeedback(ctx)
	}); err != nil {
		return err
	}
	return a.noted(w, r, actor, "send feedback to", name)
}

// feedbackTo is the name of the app that gets what people write, for them to know. Empty if there is none.
func (a *App) feedbackTo(ctx context.Context) (string, error) {
	chosen, err := setting[string](ctx, a.q, feedbackApp)
	if err != nil || chosen == "" {
		return "", err
	}
	row, err := a.q.Program(ctx, db.ProgramParams{ShareID: &chosen})
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return row.Title, err
}

// takesFeedback says why an app may not get what people write to the administrators. Whoever owns it can read all of that.
func takesFeedback(row db.ProgramRow) error {
	switch {
	case row.Gone || !administers(db.User{Role: row.OwnerRole}):
		return errors.New("The app does not belong to an administrator.")
	case row.Program.Off:
		return errors.New("The app is turned off.")
	case row.Version == 0:
		return errors.New("The app never started.")
	}
	return nil
}

// ---- Passing it on ----

func (a *App) sendFeedbackNow() {
	select {
	case a.feedbackNow <- struct{}{}:
	default: // it is going to look anyway
	}
}

func (a *App) watchFeedback(ctx context.Context) {
	for {
		if err := a.passFeedback(ctx); err != nil && ctx.Err() == nil {
			log.Println("feedback:", err)
		}
		if err := a.q.DropFeedback(ctx); err != nil && ctx.Err() == nil {
			log.Println("feedback:", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-a.feedbackNow:
		case <-time.After(30 * time.Second):
		}
	}
}

// passFeedback sends what waits, one after the other. If the server ends in the middle, the app gets that one again with the same id.
func (a *App) passFeedback(ctx context.Context) error {
	for {
		one, err := a.q.FeedbackToSend(ctx)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		} else if err != nil {
			return err
		}
		issue, err := a.handFeedback(ctx, one)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err == nil {
			if err := a.q.FeedbackSent(ctx, db.FeedbackSentParams{ID: one.ID, Url: issue}); err != nil {
				return err
			}
			continue
		}
		log.Printf("feedback %d: %v", one.ID, err)
		next := db.FeedbackNotSentParams{ID: one.ID, State: "failed", Problem: err.Error(), NextAt: time.Now()}
		if int(one.Tries) < len(feedbackWaits) {
			next.State, next.NextAt = "waiting", time.Now().Add(feedbackWaits[one.Tries])
		}
		if err := a.q.FeedbackNotSent(ctx, next); err != nil {
			return err
		}
	}
}

type feedbackEvent struct {
	Version int             `json:"version"` // of this form
	ID      string          `json:"id"`      // the same if it comes again
	At      time.Time       `json:"at"`
	Text    string          `json:"text"`
	Name    string          `json:"name"` // no address nor teams: the issue can end where others read it
	Context feedbackContext `json:"context"`
	Images  []feedbackFile  `json:"images"`
	Link    string          `json:"link"` // for administrators
}

type feedbackFile struct {
	Name    string `json:"name"`
	Type    string `json:"type"`
	Content []byte `json:"content"` // base64
	Link    string `json:"link"`    // for administrators
}

// handFeedback gives one message to the app, and gets the address of the issue if the app says it.
func (a *App) handFeedback(ctx context.Context, one db.FeedbackToSendRow) (issue string, err error) {
	id, err := a.feedbackTaker(ctx)
	if err != nil {
		return "", err
	}
	images, err := a.q.FeedbackImages(ctx, one.ID)
	if err != nil {
		return "", err
	}
	event := feedbackEvent{Version: 1, ID: itoa(one.ID), At: one.At, Text: one.Text, Name: one.Name, Images: []feedbackFile{}, Link: a.AppURL + "/admin#reviews"}
	if err := json.Unmarshal(one.Context, &event.Context); err != nil {
		return "", err
	}
	for _, i := range images {
		event.Images = append(event.Images, feedbackFile{Name: fmt.Sprintf("screenshot-%d.%s", i.N+1, strings.TrimPrefix(i.Type, "image/")), Type: i.Type, Content: i.Content,
			Link: fmt.Sprintf("%s/company/admin/feedback/%d/images/%d", a.AppURL, one.ID, i.N)})
	}
	defer a.programs.of(id).inUse()()
	address, err := a.programs.Start(ctx, id)
	if err != nil {
		return "", fmt.Errorf("The app did not start: %w", err)
	}
	// Starting takes a moment, and it can have another owner by now.
	if now, err := a.feedbackTaker(ctx); err != nil {
		return "", err
	} else if now != id {
		return "", errors.New("Another app was chosen.")
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", "http://"+address+"/", bytes.NewReader(encode(event)))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(eventHeader, "feedback")
	res, err := t3.Transport.RoundTrip(req) // follows nothing
	if err != nil {
		a.programs.lost(id)
		return "", errors.New("The app did not answer.")
	}
	defer res.Body.Close()
	said, err := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if err != nil {
		return "", errors.New("The app did not finish its answer.")
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		words := []rune(strings.Join(strings.Fields(strings.ToValidUTF8(strings.ReplaceAll(string(said), "\x00", ""), "")), " "))
		return "", fmt.Errorf("The app answered %d: %s", res.StatusCode, cmp.Or(string(words[:min(len(words), 300)]), "nothing"))
	}
	return issueIn(said), nil
}

// feedbackTaker is the app that was chosen, if it still may get what people write.
func (a *App) feedbackTaker(ctx context.Context) (int64, error) {
	chosen, err := setting[string](ctx, a.q, feedbackApp)
	if err != nil {
		return 0, err
	}
	row, err := a.q.Program(ctx, db.ProgramParams{ShareID: &chosen})
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errors.New("The app is gone.")
	} else if err != nil {
		return 0, err
	}
	return row.Program.ID, takesFeedback(row)
}

// issueIn reads {"url": "https://..."}. An app may also say nothing. The address is shown as a link, so it can only be one of the web.
func issueIn(said []byte) string {
	var answer struct{ URL string }
	if json.Unmarshal(said, &answer) != nil || len(answer.URL) > 2000 {
		return ""
	}
	if at, err := url.Parse(answer.URL); err != nil || at.Host == "" || at.User != nil || at.Scheme != "https" && at.Scheme != "http" {
		return ""
	}
	return answer.URL
}

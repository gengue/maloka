package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"platform/internal/richtext"
	"slices"
	"strconv"
	"strings"
	"time"
)

// clickUp is a ClickUp account that answers when someone mentions it in a comment or assigns it a task. Each task is one
// conversation.
type clickUp struct {
	app     *App
	address string
	key     clickUpKey
}

type clickUpKey struct {
	Token   string
	User    int64 // who the token belongs to
	Webhook string
	Secret  string
}

func (u *clickUp) call(ctx context.Context, method, path string, body, into any) error {
	return fetch(ctx, method, u.app.ClickUpURL+"/api/v2/"+path, u.key.Token, body, into)
}

func (u *clickUp) open(ctx context.Context, token, workspace string) error {
	u.key.Token = token
	var me struct{ User struct{ ID int64 } }
	var teams struct{ Teams []struct{ ID, Name string } }
	if err := errors.Join(u.call(ctx, "GET", "user", nil, &me), u.call(ctx, "GET", "team", nil, &teams)); err != nil || me.User.ID == 0 {
		log.Println("clickup:", err)
		return problem{http.StatusBadGateway, "ClickUp does not accept this token."}
	}
	var names []string
	team := ""
	for _, t := range teams.Teams {
		names = append(names, t.Name)
		if len(teams.Teams) == 1 || strings.EqualFold(t.Name, workspace) {
			team = t.ID
		}
	}
	if team == "" {
		return problem{http.StatusBadRequest, "Write which workspace: " + strings.Join(names, ", ") + "."}
	}
	var made struct {
		ID      string
		Webhook struct{ Secret string }
	}
	if err := u.call(ctx, "POST", "team/"+team+"/webhook", map[string]any{"endpoint": u.address, "events": clickUpEvents}, &made); err != nil {
		log.Println("clickup:", err)
		return problem{http.StatusBadGateway, "ClickUp could not connect to " + u.app.AppURL + "."}
	}
	u.key.User, u.key.Webhook, u.key.Secret = me.User.ID, made.ID, made.Webhook.Secret
	return nil
}

var clickUpEvents = []string{"taskCommentPosted", "taskAssigneeUpdated"}

// wake has ClickUp call the address again, in case it had stopped or was connected before we asked for all of these.
func (u *clickUp) wake(ctx context.Context) error {
	return u.call(ctx, "PUT", "webhook/"+u.key.Webhook, map[string]any{"endpoint": u.address, "events": clickUpEvents, "status": "active"}, nil)
}

func (u *clickUp) close(ctx context.Context) error {
	return u.call(ctx, "DELETE", "webhook/"+u.key.Webhook, nil, nil)
}

type clickUpComment struct {
	Parent  any
	Date    string
	Text    string `json:"comment_text"`
	Content string `json:"text_content"`
	User    clickUpUser
	Comment []struct {
		Type, Text string
		User       clickUpUser
	}
}

type clickUpUser struct {
	ID       int64
	Username string
	Email    string
}

func (u *clickUp) read(r *http.Request, body []byte) ([]incoming, error) {
	given, err := hex.DecodeString(r.Header.Get("X-Signature"))
	mac := hmac.New(sha256.New, []byte(u.key.Secret))
	mac.Write(body)
	if err != nil || !hmac.Equal(given, mac.Sum(nil)) {
		return nil, errNotTheirs
	}
	var event struct {
		Event   string
		Webhook string `json:"webhook_id"`
		Task    string `json:"task_id"`
		Items   []struct {
			ID, Field string
			User      clickUpUser
			Comment   *clickUpComment
			After     json.RawMessage // of an assignment, who got it
		} `json:"history_items"`
	}
	if err := json.Unmarshal(body, &event); err != nil || !slices.Contains(clickUpEvents, event.Event) {
		return nil, nil
	}
	var out []incoming
	for _, item := range event.Items {
		if item.User.ID == u.key.User {
			continue
		}
		in := incoming{Delivery: event.Webhook + ":" + item.ID, Conversation: "task:" + event.Task, Email: item.User.Email, Place: event.Task, Asker: strconv.FormatInt(item.User.ID, 10)}
		if event.Event == "taskAssigneeUpdated" {
			var to clickUpUser
			if item.Field == "assignee_add" && json.Unmarshal(item.After, &to) == nil && to.ID == u.key.User {
				in.Assigned, in.Text = true, "This task is now assigned to you. Do it, and say what you did."
				out = append(out, in)
			}
			continue
		}
		c := item.Comment
		if c == nil {
			continue
		}
		mentioned, text := false, ""
		for _, part := range c.Comment {
			if part.Type == "tag" && part.User.ID == u.key.User {
				mentioned = true
				continue
			}
			text += part.Text
		}
		if !mentioned {
			continue
		}
		in.Text = text
		// An answer in a thread stays in it.
		if parent := number(c.Parent); parent != "" && parent != event.Task {
			in.Thread = parent
		}
		if strings.TrimSpace(in.Text) == "" {
			in.Text = "Look at this task."
		}
		out = append(out, in)
	}
	return out, nil
}

// around gives the task the first time and when it is assigned, and what others wrote since the last answer.
func (u *clickUp) around(ctx context.Context, m *incoming, since time.Time) (string, error) {
	var out strings.Builder
	if since.IsZero() || m.Assigned {
		var task struct {
			Name, URL   string
			Description string `json:"markdown_description"`
			Status      struct{ Status string }
		}
		if err := u.call(ctx, "GET", "task/"+m.Place+"?include_markdown_description=true", nil, &task); err != nil {
			return "", err
		}
		m.Subject = task.Name
		out.WriteString("\n\nTask: " + task.Name + "\nStatus: " + task.Status.Status + "\n" + task.URL + "\n\n" + task.Description)
	}
	var list struct{ Comments []clickUpComment }
	if err := u.call(ctx, "GET", "task/"+m.Place+"/comment", nil, &list); err != nil {
		return "", err
	}
	slices.Reverse(list.Comments) // ClickUp gives the 25 newest, newest first
	heading := "\n\nOther comments on the task:"
	for _, c := range list.Comments {
		at, _ := strconv.ParseInt(c.Date, 10, 64)
		text := strings.TrimSpace(c.Text)
		if c.User.ID == u.key.User || text == "" || !time.UnixMilli(at).After(since) || strings.HasSuffix(text, strings.TrimSpace(m.Text)) {
			continue
		}
		out.WriteString(heading + "\n" + c.User.Username + ": " + text)
		heading = ""
	}
	return out.String(), nil
}

func (u *clickUp) say(ctx context.Context, to incoming, _, markdown string) error {
	comment := clickUpText(markdown)
	if id, err := strconv.ParseInt(to.Asker, 10, 64); err == nil {
		comment = append([]map[string]any{{"type": "tag", "user": map[string]int64{"id": id}}, {"text": " "}}, comment...)
	}
	path := "task/" + to.Place + "/comment"
	if to.Thread != "" {
		path = "comment/" + to.Thread + "/reply"
	}
	return u.call(ctx, "POST", path, map[string]any{"comment": comment, "notify_all": false}, nil)
}

// clickUpText writes Markdown in the parts a ClickUp comment has: the end of a line says what kind of line it was.
func clickUpText(markdown string) []map[string]any {
	out := []map[string]any{}
	for _, l := range richtext.Lines(markdown) {
		for _, s := range l.Spans {
			style := map[string]any{}
			if s.Bold || l.Kind == "heading" {
				style["bold"] = true
			}
			if s.Italic {
				style["italic"] = true
			}
			if s.Code && l.Kind != "code" {
				style["code"] = true
			}
			if s.Link != "" {
				style["link"] = s.Link
			}
			out = append(out, map[string]any{"text": s.Text, "attributes": style})
		}
		end := map[string]any{}
		switch l.Kind {
		case "bullet", "ordered":
			end["list"] = map[string]string{"list": l.Kind}
			if l.Indent > 0 {
				end["indent"] = l.Indent
			}
		case "code":
			end["code-block"] = map[string]string{"code-block": "plain"}
		}
		out = append(out, map[string]any{"text": "\n", "attributes": end})
	}
	return out
}

// number reads an identifier that ClickUp writes sometimes as a number and sometimes as text.
func number(v any) string {
	switch v := v.(type) {
	case string:
		return v
	case float64:
		return strconv.FormatInt(int64(v), 10)
	}
	return ""
}

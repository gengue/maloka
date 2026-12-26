package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"net/url"
	"platform/internal/richtext"
	"regexp"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2/jwt"
)

// googleChat is a Google Chat app: Google calls the channel's address, and answers go out with the app's service account.
type googleChat struct {
	app     *App
	address string
	key     googleKey
}

type googleKey struct {
	Type     string `json:"type"`
	Email    string `json:"client_email"`
	Private  string `json:"private_key"`
	TokenURL string `json:"token_uri"`
}

func (g *googleChat) token(ctx context.Context) (string, error) {
	account := jwt.Config{Email: g.key.Email, PrivateKey: []byte(g.key.Private), TokenURL: g.key.TokenURL, Scopes: []string{"https://www.googleapis.com/auth/chat.bot"}}
	token, err := account.TokenSource(ctx).Token()
	if err != nil {
		return "", err
	}
	return "Bearer " + token.AccessToken, nil
}

func (g *googleChat) open(ctx context.Context, key string) error {
	if json.Unmarshal([]byte(key), &g.key) != nil || g.key.Type != "service_account" || g.key.Email == "" || g.key.Private == "" || g.key.TokenURL == "" {
		return problem{http.StatusBadRequest, "That is not the JSON key of a service account."}
	}
	if _, err := g.token(ctx); err != nil {
		log.Println("google chat:", err)
		return problem{http.StatusBadGateway, "Google does not accept this key."}
	}
	return nil
}

func (g *googleChat) close(context.Context) error { return nil }

func (g *googleChat) around(context.Context, incoming, time.Time) (string, error) { return "", nil }

// Who calls: Google Chat itself, or the account Google gives to a project's add-ons. Neither says which app it is, so the
// address is secret too. Who wrote is always filled in by Google.
var googleCaller = regexp.MustCompile(`^(chat@system|service-\d+@gcp-sa-gsuiteaddons\.iam)\.gserviceaccount\.com$`)

type googleSpace struct {
	Name, Type, SpaceType, SpaceThreadingState, SessionState string
	SingleUserBotDm                                          bool
}

type googleMessage struct {
	Name, Text, ArgumentText string
	Space                    googleSpace
	Thread                   struct{ Name string }
	Attachment               []struct{ ContentName string }
}

type googleUser struct{ Name, Email, Type string }

func (g *googleChat) read(r *http.Request, body []byte) ([]incoming, error) {
	bearer, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	provider, err := g.app.google(r.Context())
	if err != nil {
		return nil, err
	}
	token, err := provider.Verifier(&oidc.Config{ClientID: g.address}).Verify(r.Context(), bearer)
	if err != nil {
		log.Println("google chat:", err)
		return nil, errNotTheirs
	}
	var caller struct {
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
	}
	if err := token.Claims(&caller); err != nil || !caller.Verified || !googleCaller.MatchString(caller.Email) {
		return nil, errNotTheirs
	}

	// Apps made since 2025 get the second form, older ones the first.
	type payload struct {
		Space   googleSpace
		Message googleMessage
	}
	var event struct {
		payload
		Type string
		User googleUser
		Chat *struct {
			User           googleUser
			MessagePayload *payload
		}
	}
	if err := json.Unmarshal(body, &event); err != nil {
		return nil, nil
	}
	if event.Chat != nil {
		if event.Chat.MessagePayload == nil {
			return nil, nil
		}
		event.payload, event.User = *event.Chat.MessagePayload, event.Chat.User
	} else if event.Type != "MESSAGE" && event.Type != "ADDED_TO_SPACE" {
		return nil, nil
	}
	m, space := event.Message, event.Space
	if space.Name == "" {
		space = m.Space
	}
	if m.Name == "" || event.User.Type == "BOT" {
		return nil, nil
	}
	in := incoming{Delivery: m.Name, Email: event.User.Email, Text: strings.TrimSpace(m.ArgumentText), Place: space.Name, Thread: m.Thread.Name, Asker: event.User.Name,
		Private: space.SingleUserBotDm || space.Type == "DM"}
	if in.Text == "" {
		in.Text = strings.TrimSpace(m.Text)
	}
	for _, file := range m.Attachment {
		in.Text += "\n[They attached " + file.ContentName + ", which you cannot open from here]"
	}
	// Direct messages and rooms without threads are one long conversation.
	in.Conversation = in.Thread
	if space.SessionState != "THREAD" && (in.Private || in.Thread == "" || space.SpaceType == "GROUP_CHAT" || space.SpaceThreadingState == "UNTHREADED_MESSAGES" || space.SpaceThreadingState == "GROUPED_MESSAGES") {
		in.Conversation = space.Name
	}
	return []incoming{in}, nil
}

const maxGoogleText = 30_000 // Google allows 32,000 bytes for the whole message

func (g *googleChat) say(ctx context.Context, to incoming, key, markdown string) error {
	token, err := g.token(ctx)
	if err != nil {
		return err
	}
	text := googleText(markdown)
	if len(text) > maxGoogleText {
		text = strings.ToValidUTF8(text[:maxGoogleText], "") + "…"
	}
	message := map[string]any{"text": text}
	if to.Thread != "" {
		message["thread"] = map[string]string{"name": to.Thread}
	}
	return fetch(ctx, "POST", g.app.GoogleChatURL+"/v1/"+to.Place+"/messages?messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD&requestId="+url.QueryEscape(key), token, message, nil)
}

// googleText writes Markdown in the few marks Google Chat knows.
func googleText(markdown string) string {
	var out strings.Builder
	code := false
	for _, l := range richtext.Lines(markdown) {
		if (l.Kind == "code") != code {
			code = !code
			out.WriteString("```\n")
		}
		if !code {
			out.WriteString(strings.Repeat("    ", l.Indent) + map[string]string{"bullet": "• ", "ordered": l.Number + ". ", "quote": "> "}[l.Kind])
		}
		for _, s := range l.Spans {
			text := s.Text
			if !code {
				// Written by an assistant, "<users/all>" must not call everyone in the room.
				text = strings.ReplaceAll(text, "<users/", "<\u200busers/")
			}
			trimmed := strings.TrimSpace(text)
			mark := func(sign string) {
				text = strings.Replace(text, trimmed, sign+trimmed+sign, 1)
				trimmed = sign + trimmed + sign
			}
			switch {
			case code, trimmed == "":
			case s.Code:
				mark("`")
			case s.Link != "" && s.Link != trimmed && !strings.ContainsAny(s.Link+trimmed, "|<>"):
				text = strings.Replace(text, trimmed, "<"+s.Link+"|"+trimmed+">", 1)
			default:
				if s.Italic {
					mark("_")
				}
				if s.Bold || l.Kind == "heading" {
					mark("*")
				}
			}
			out.WriteString(text)
		}
		out.WriteString("\n")
	}
	if code {
		out.WriteString("```")
	}
	return strings.TrimSpace(out.String())
}

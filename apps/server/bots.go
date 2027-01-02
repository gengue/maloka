package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log"
	"maps"
	"net/http"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"platform/db"
	"platform/internal/t3"

	"github.com/jackc/pgx/v5"
)

// Any chat gives work to bots with one tool, ask_bots. The platform, not the model, starts
// each bot with its exact definition, in a subthread of that chat that it keeps. T3 Code brings late answers.

const (
	botsServer  = "bots"           // the tool's name in the harnesses, so no integration may have it
	botPatience = 15 * time.Second // after this the person can write again, and answers arrive as messages
	mostJobs    = 30               // of one account in ten minutes, against loops
	mainPrefix  = "main-"
)

type botJob struct {
	Bot, Request string
	Fresh        bool
}

// openMain says which chat is the main one, and makes it if there is none.
func (a *App) openMain(w http.ResponseWriter, r *http.Request, user db.User) error {
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	defer a.envs.Use(user.ID)()
	address, token, err := a.envs.Start(ctx, user.ID, false)
	if err != nil {
		return err
	}
	main, err := a.q.Main(ctx, user.ID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if main != "" {
		if _, err := t3.Read(ctx, address, token, main); err == nil {
			return reply(w, map[string]string{"id": main})
		} else if !errors.Is(err, t3.ErrChatGone) {
			return err
		}
	}
	models, err := a.envs.modelsFor(ctx, user.ID)
	if err != nil {
		return err
	}
	var in struct{ Model map[string]any } // what the page starts chats with, for who only has an account of their own
	if len(models) > 0 {
		in.Model = t3.Selection(models[0])
	} else if err := read(r, &in); err != nil {
		return err
	} else if in.Model == nil {
		return errNoAI
	}
	main = mainPrefix + uuid()
	if err := t3.MakeHome(ctx, address, token); err != nil {
		return err
	}
	if err := t3.Create(ctx, address, token, t3.HomeProject, main, "Assistant", in.Model); err != nil {
		return err
	}
	if err := a.q.SetMain(ctx, db.SetMainParams{UserID: user.ID, Main: main}); err != nil {
		return err
	}
	return reply(w, map[string]string{"id": main})
}

// botsOf are the bots that an account has.
func botsOf(items []db.CatalogForRow) (out []db.CatalogForRow) {
	for _, i := range items {
		if i.Kind == "bot" && i.Mine && i.Revision > 0 {
			out = append(out, i)
		}
	}
	return out
}

// On someone's own computer the platform cannot give jobs, so the assistant gives them with T3 Code's own tool. A chat that is
// called like a bot has its face.
const (
	botsGive = "Give them every request that is their job with the tool ask_bots, instead of doing it yourself, and always when the person names one with an @."
	botsHere = "Give them every request that is their job with T3 Code's tool delegate_task, instead of doing it yourself, and always when the person names one with an @. " +
		"For the bot \"- tides-x1 (@Tide tables): ...\" the arguments are {\"title\": \"Tide tables\", \"task\": \"You are Tide tables. First read the whole file {catalog}/skills/" + botPrefix + "tides-x1/SKILL.md and do exactly what it says. Files it names are in that same folder.\\n\\nREQUEST\"}: " +
		"the title is the bot's name and nothing more, and no role. REQUEST is in the person's own words, with the file names and facts from this chat that the bot needs, also what it answered before. It cannot see this chat. Add no rules. " +
		"Give the job at once, without looking for files or answers first. With several jobs, start them all at once. Then say who is on it and end your turn: each answer arrives here as a message. Pass it on complete, with its exact wording."
)

// questionRules are for what T3 Code says when a delegated task asks: that the chat asks the person again. They see the question over the box.
const questionRules = "If you are told that a delegated task or a bot is blocked on a question, answer it only when this chat has the answer. " +
	"Otherwise leave it open and end your turn without repeating it: the person sees it in this chat and answers it there."

// botsNever keeps a bot from giving its job away.
const botsNever = "If a message told you that you are one of them, you are that bot: do the job yourself and never use ask_bots."

func botRules(bots []db.CatalogForRow) string {
	if len(bots) == 0 {
		return ""
	}
	out := "Bots of this company, each with rules and knowledge that you do not have. " + botsGive + " " +
		botsNever + "\n"
	return out + listed(bots)
}

func listed(bots []db.CatalogForRow) (out string) {
	for _, b := range bots {
		out += "\n- " + b.Slug
		if b.Title != "" && b.Title != b.Slug {
			out += " (@" + b.Title + ")"
		}
		out += ": " + b.Description
	}
	return out
}

func (a *App) botsTool(w http.ResponseWriter, r *http.Request, account db.User) error {
	bots := func(brief bool) ([]db.CatalogForRow, error) {
		items, err := a.q.CatalogFor(r.Context(), db.CatalogForParams{UserID: account.ID, Brief: brief})
		return botsOf(items), err
	}
	return speakMCP(w, r, botsServer, func() ([]any, error) {
		have, err := bots(true)
		return []any{askBots(have)}, err
	}, func(_ string, arguments json.RawMessage) (string, error) {
		var in struct{ Jobs []botJob }
		if err := json.Unmarshal(arguments, &in); err != nil {
			return "", problem{http.StatusBadRequest, "The arguments are not valid."}
		}
		have, err := bots(false) // a job starts with all of the bot's texts
		if err != nil {
			return "", err
		}
		return a.giveJobs(r.Context(), account, r.Header.Get("X-Chat"), have, in.Jobs)
	})
}

// speakMCP is the part of MCP that a server with only tools needs, without sessions or streams.
func speakMCP(w http.ResponseWriter, r *http.Request, name string, tools func() ([]any, error), call func(name string, arguments json.RawMessage) (string, error)) error {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return nil
	}
	var in struct {
		ID     json.RawMessage
		Method string
		Params struct {
			ProtocolVersion, Name string
			Arguments             json.RawMessage
		}
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	if in.ID == nil {
		w.WriteHeader(http.StatusAccepted)
		return nil
	}
	answer := map[string]any{"jsonrpc": "2.0", "id": in.ID}
	switch in.Method {
	case "initialize":
		answer["result"] = map[string]any{"protocolVersion": cmp.Or(in.Params.ProtocolVersion, "2025-06-18"), "capabilities": map[string]any{"tools": map[string]any{}},
			"serverInfo": map[string]string{"name": name, "version": "1"}}
	case "ping":
		answer["result"] = map[string]any{}
	case "tools/list":
		list, err := tools()
		if err != nil {
			return err
		}
		answer["result"] = map[string]any{"tools": list}
	case "tools/call":
		text, err := call(in.Params.Name, in.Params.Arguments)
		var refused problem
		if err != nil && !errors.As(err, &refused) {
			return err
		}
		if err != nil {
			text = refused.message
		}
		answer["result"] = map[string]any{"content": []any{map[string]string{"type": "text", "text": text}}, "isError": err != nil}
	default:
		answer["error"] = map[string]any{"code": -32601, "message": "unknown method"}
	}
	return reply(w, answer)
}

func askBots(bots []db.CatalogForRow) map[string]any {
	text := func(about string) map[string]any { return map[string]any{"type": "string", "description": about} }
	return map[string]any{
		"name": "ask_bots", "title": "Ask bots",
		"description": "Give jobs to the company's bots. Each has its own rules and knowledge that you do not have, so use the bot whenever a request is its job, " +
			"instead of doing it yourself. Put several jobs in one call: they run at the same time. A bot remembers what you asked it before, so send changes and answers to the same bot. " +
			"Pass on its answer complete, with its exact wording. If it asks something, ask the person. If a bot is still working, say so and end your turn: its answer arrives as a message.\nBots:" + listed(bots),
		"inputSchema": map[string]any{"type": "object", "required": []string{"jobs"}, "additionalProperties": false, "properties": map[string]any{
			"jobs": map[string]any{"type": "array", "minItems": 1, "maxItems": 6, "items": map[string]any{
				"type": "object", "required": []string{"bot", "request"}, "additionalProperties": false, "properties": map[string]any{
					"bot":     text("The bot's short name, as in the list. If the list is old, the answer has the new one."),
					"request": text("In the person's own words, with the file names and facts from this chat that the bot needs. It cannot see this chat. Add no rules."),
					"fresh":   map[string]any{"type": "boolean", "description": "Forget what this bot was asked before. Default false."},
				}}}}},
		"annotations": map[string]any{"readOnlyHint": false, "destructiveHint": false, "openWorldHint": false},
	}
}

func (a *App) giveJobs(ctx context.Context, account db.User, chat string, bots []db.CatalogForRow, jobs []botJob) (string, error) {
	no := func(text string) error { return problem{http.StatusConflict, text} }
	defer a.envs.Use(account.ID)()
	address, token, err := a.envs.Start(ctx, account.ID, false)
	if err != nil {
		return "", err
	}
	main, err := t3.Caller(ctx, address, token, chat) // only among this account's own chats, whatever the agent says
	if err != nil && !errors.Is(err, t3.ErrChatGone) {
		return "", err
	}
	if !main.Working() { // a helper, or nobody. Not an error: models went looking for another way
		return "Do it yourself in this chat.", nil
	}
	seen := map[string]bool{}
	for _, j := range jobs {
		if !slices.ContainsFunc(bots, func(b db.CatalogForRow) bool { return b.Slug == j.Bot }) {
			return "", no("There is no bot " + strconv.Quote(j.Bot) + ". These are the bots now:" + listed(bots))
		}
		if strings.TrimSpace(j.Request) == "" || len(j.Request) > 50_000 || seen[j.Bot] {
			return "", no("Each bot gets one job with a request. Put everything for it in that one.")
		}
		seen[j.Bot] = true
	}
	if len(jobs) == 0 || len(jobs) > 6 {
		return "", no("Give between one and six jobs.")
	}
	lately, err := a.q.JobsLately(ctx, account.ID)
	if err != nil {
		return "", err
	}
	if int(lately)+len(jobs) > mostJobs {
		return "", no("Too many jobs in a short time. Tell the person, and wait for their next message.")
	}

	// Two requests of a chat at the same moment would start the same bot twice.
	giving := &a.envs.of(account.ID).giving
	giving.Lock()
	unlock := sync.OnceFunc(giving.Unlock)
	defer unlock()
	if main, err = t3.Read(ctx, address, token, main.Thread.ID); err != nil {
		return "", err
	}
	out, given := []string{}, map[string]string{} // by the job's id, the bot's name
	for _, j := range jobs {
		bot := bots[slices.IndexFunc(bots, func(b db.CatalogForRow) bool { return b.Slug == j.Bot })]
		bot.Title = cmp.Or(bot.Title, bot.Slug) // T3 Code refuses a job without a title
		job, err := a.giveJob(ctx, account, address, token, main, bot, j)
		if err != nil {
			if !errors.As(err, new(problem)) {
				log.Printf("job for bot %d: %v", bot.ID, err)
			}
			out = append(out, bot.Title+" did not get it: "+err.Error())
			continue
		}
		given[job] = bot.Title
	}
	unlock()
	done := map[string]t3.Job{}
	for end := time.Now().Add(botPatience); len(done) < len(given) && time.Now().Before(end) && ctx.Err() == nil; {
		time.Sleep(time.Second)
		now, err := t3.Read(ctx, address, token, main.Thread.ID)
		if err != nil {
			log.Println("jobs:", err)
			break
		}
		for _, job := range now.Jobs {
			if given[job.ID] != "" && job.Done() {
				done[job.ID] = job
			}
		}
	}

	// An answer goes in this reply or T3 Code brings it in a message: never both, never neither.
	heard := ctx.Err() == nil
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	var waiting []string
	for id, name := range given {
		job, ok := done[id]
		if ok && heard {
			err := t3.Take(ctx, address, token, main, id)
			if err == nil {
				out = append(out, name+" answers:\n\n"+job.Answer())
				continue
			}
			log.Printf("%s: %v", id, err)
		}
		if err := t3.Bring(ctx, address, token, main, id); err != nil {
			log.Printf("%s: %v", id, err)
		}
		waiting = append(waiting, name)
	}
	if len(waiting) > 0 {
		out = append(out, strings.Join(waiting, ", ")+": still working. The answer arrives here as a message. Say so and end your turn.")
	}
	return strings.Join(out, "\n\n---\n\n"), nil
}

// giveJob goes on in the bot's subthread, if it has one that finished its first job with the definition of now.
func (a *App) giveJob(ctx context.Context, account db.User, address, token string, main t3.Chat, bot db.CatalogForRow, ask botJob) (id string, err error) {
	last, err := a.q.LastJob(ctx, db.LastJobParams{AccountID: account.ID, ItemID: bot.ID, Main: main.Thread.ID})
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	busy, ready := false, false
	for _, job := range main.Jobs {
		if job.ChildThreadID == last.Chat {
			busy = busy || !job.Done()
			ready = ready || job.Result != nil
		}
	}
	if busy && time.Since(last.At) < time.Hour {
		return "", problem{http.StatusConflict, bot.Title + " is still working on what it was asked before. If you are " + bot.Title + ", that is this job: do it yourself now. Otherwise ask it again once its answer arrives here."}
	}
	goOn := ready && !busy && last.Revision == bot.Revision && !ask.Fresh
	if goOn {
		chat, err := t3.Read(ctx, address, token, last.Chat)
		if err != nil && !errors.Is(err, t3.ErrChatGone) {
			return "", err
		}
		goOn = err == nil && chat.Thread.ProjectID == main.Thread.ProjectID // the chat that asks may have moved
	}
	q := t3.Question{Thread: last.Chat, Message: uuid(), Title: bot.Title, Text: strings.TrimSpace(ask.Request), Selection: main.Thread.ModelSelection}
	if !goOn {
		q.Thread, q.Text = t3.Subthread(uuid()), botBrief(bot)+"\n\n# First job\n\n"+q.Text
	}
	if err := a.q.AddJob(ctx, db.AddJobParams{AccountID: account.ID, ItemID: bot.ID, Revision: bot.Revision, Main: main.Thread.ID, Chat: q.Thread}); err != nil {
		return "", err
	}
	return t3.Give(ctx, address, token, main, !goOn, q)
}

// botBrief is all of a bot. Small models skip files they are only told about, so the texts are here, complete.
func botBrief(bot db.CatalogForRow) string {
	var files map[string]string
	if err := json.Unmarshal(bot.Files, &files); err != nil {
		log.Printf("bot %d: %v", bot.ID, err)
	}
	name, more := cmp.Or(bot.Title, bot.Slug), len(bot.Attached) > len("{}")
	text := "You are " + name + ". Do every job in this chat yourself, exactly as described here, and never ask other bots.\n\n" + bot.Body
	for _, file := range slices.Sorted(maps.Keys(files)) {
		if ext := path.Ext(file); ext == ".md" || ext == ".txt" || ext == ".csv" {
			text += "\n\n## The file " + file + ", complete\n\n" + files[file]
		} else {
			more = true
		}
	}
	if more {
		text += "\n\nIts other files, such as scripts and templates, are in /catalog/skills/" + botPrefix + bot.Slug + "."
	}
	if len(bot.Needs) > 0 {
		text += "\n\nSkills to use: " + strings.Join(bot.Needs, ", ") + "."
	}
	return text + "\n\nFiles that a job names are in the current folder. Open them with a command before you say that you cannot."
}

// ---- Who has a bot or a skill ----

func (a *App) itemPeople(w http.ResponseWriter, r *http.Request, user db.User, item db.CatalogItem) error {
	people, err := a.q.ItemPeople(r.Context(), item.ID)
	if err != nil {
		return err
	}
	return reply(w, map[string]any{"private": item.Private, "people": people})
}

// sharing is what saving who has an item does with it.
type sharing int

const (
	stays  sharing = iota // private, or the whole company's
	opens                 // to the whole company
	closes                // to those who are named
)

func (a *App) setItemPeople(w http.ResponseWriter, r *http.Request, user db.User, item db.CatalogItem) error {
	ctx := r.Context()
	var in struct {
		Private bool
		People  []db.ItemPeopleRow
	}
	if err := read(r, &in); err != nil {
		return err
	}
	if len(in.People) > 500 || item.Kind == "context" {
		return problem{http.StatusBadRequest, "The request is not valid."}
	}
	change := stays
	if item.Private && !in.Private {
		change = opens
	} else if in.Private && !item.Private {
		change = closes
	}
	withText := change == opens && item.CurrentRevision != nil
	if withText {
		if err := a.checkOpens(ctx, item); err != nil {
			return err
		}
	}
	before, err := a.q.ItemPeople(ctx, item.ID)
	if err != nil {
		return err
	}
	kept := map[int64]bool{} // already so, whoever saves now
	for _, p := range before {
		kept[p.GroupID] = p.Given
	}
	var rows []db.AddItemPersonParams
	owned := false
	for _, p := range in.People {
		row, err := a.itemPerson(ctx, user, item, p, kept)
		if err != nil {
			return err
		}
		owned = owned || row.UserID != nil && p.Role == "own"
		if !in.Private && p.Role == "own" {
			row.Role = "edit" // what is the company's belongs to its administrators
		}
		if change == opens && edits(user) {
			row.Role = "use" // it is verified now, so whoever changed it does so through reviews
		}
		rows = append(rows, row)
	}
	if in.Private && !owned {
		return problem{http.StatusConflict, "Someone has to own it."}
	}
	err = inTx(ctx, a.pool, func(q *db.Queries) error {
		if change == opens && !edits(user) {
			if open, err := marketOpen(ctx, q); err != nil {
				return err
			} else if !open {
				return problem{http.StatusForbidden, "Only an administrator or a content editor gives it to the whole company."}
			}
		}
		if locked, role, err := lockItem(ctx, q, user, item.ID); err != nil {
			return err
		} else if role != "own" || locked.Private != item.Private || change == opens && revisionOf(locked) != revisionOf(item) {
			return errChanged
		}
		return inOrder(
			step{change == closes && item.Kind == "skill", func() error { return unneeded(q.NeededBy(ctx, item.Slug)) }},
			step{change == closes, func() error { return q.MakePrivate(ctx, item.ID) }},
			step{change == closes, func() error {
				return q.SendBackProposals(ctx, db.SendBackProposalsParams{ItemID: item.ID, Note: "It is no longer for everyone."})
			}},
			step{withText && edits(user), func() error { return verify(ctx, q, item, *item.CurrentRevision) }},
			// What they wrote before stays theirs.
			step{withText && !edits(user), func() error { return q.DropOlder(ctx, db.DropOlderParams{ItemID: item.ID, ID: *item.CurrentRevision}) }},
			step{change == opens, func() error { return inTurn(ctx, item.ID, q.OpenToAll, q.DropProposals) }},
			step{true, func() error { return q.ClearItemPeople(ctx, item.ID) }},
			step{true, func() error {
				for _, row := range rows {
					if err := q.AddItemPerson(ctx, row); err != nil {
						return err
					}
				}
				return nil
			}},
			step{true, func() error { return q.LoseItem(ctx, item.ID) }},
			step{true, func() error {
				return q.AddItemAudit(ctx, db.AddItemAuditParams{ActorID: user.ID, Action: "share " + item.Kind, ItemID: item.ID})
			}},
		)
	})
	if err != nil {
		return err
	}
	return a.published(w, ctx, true)
}

// itemPerson finds the person or the team that someone shares an item with.
func (a *App) itemPerson(ctx context.Context, user db.User, item db.CatalogItem, p db.ItemPeopleRow, kept map[int64]bool) (db.AddItemPersonParams, error) {
	row := db.AddItemPersonParams{ItemID: item.ID, Role: p.Role}
	if !slices.Contains([]string{"use", "edit", "own"}, p.Role) {
		return row, problem{http.StatusBadRequest, "The request is not valid."}
	}
	if p.GroupID == 0 {
		who, err := a.q.PersonByEmail(ctx, strings.ToLower(strings.TrimSpace(p.Email)))
		if errors.Is(err, pgx.ErrNoRows) {
			err = problem{http.StatusBadRequest, p.Email + " has not signed in yet."}
		}
		row.UserID = &who.ID
		return row, err
	}
	row.GroupID = &p.GroupID
	// Who runs a team, or the company, may have its members get it without asking them.
	if row.Given = p.Given && item.Kind != "routine"; row.Given && !kept[p.GroupID] {
		if may, err := a.canPublish(ctx, user, &p.GroupID); err != nil {
			return row, err
		} else if !may {
			return row, problem{http.StatusForbidden, "Only who runs the team adds it for everyone in it."}
		}
	}
	return row, nil
}

func (a *App) ownItem(r *http.Request, user db.User) (db.CatalogItem, error) {
	item, err := a.q.Item(r.Context(), pathID(r))
	if err != nil {
		return item, err
	}
	role, err := a.q.ItemRole(r.Context(), db.ItemRoleParams{Item: item.ID, Person: user.ID})
	if err == nil && role == "" {
		return item, pgx.ErrNoRows
	}
	if err != nil || role != "own" {
		return item, orForbidden(err)
	}
	return item, nil
}

func (a *App) mayEdit(ctx context.Context, user db.User, item int64) (bool, error) {
	role, err := a.q.ItemRole(ctx, db.ItemRoleParams{Item: item, Person: user.ID})
	return role == "edit" || role == "own", err
}

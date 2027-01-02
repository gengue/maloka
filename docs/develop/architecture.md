# Architecture

Maloka is a control plane around [T3 Code](https://github.com/pingdotgg/t3code). It signs people in, runs one T3 Code server in a container for
each account, and stands between those containers and everything else. T3 Code's server runs unmodified; its web is built with our pages and a
patch.

[How Maloka works](overview.md) explains it with diagrams. This page has the details.

## Parts

| Part | What it does | Where |
| --- | --- | --- |
| Control plane | One Go program: sign-in, people, limits, catalog, connections, the proxies and Docker | `apps/server` |
| Web | T3 Code's web with our pages, served by the control plane | `apps/web` |
| Environment | A container with T3 Code, OpenCode, Codex and Claude Code. One for each person and each team space | `apps/environment` |
| App | A program that an assistant wrote and that keeps running, in a container of its own | `apps/server/programs.go` |
| Worker | The same program on every [other server](../operate/servers.md). It calls the control plane and passes on what goes between that server's Docker and environments and the control plane | `apps/server/worker.go`, `apps/server/servers.go`, `apps/server/internal/tunnel` |
| Postgres | Everything the control plane knows | `apps/server/db` |
| Desktop app | A window on the web, with T3 Code's server beside it on the person's computer. See [desktop app](desktop.md) | `apps/desktop` |

A team space is a row in `users` like a person, with `space` set, and uses the same code. It has no virtual screen, no phone or desktop apps and no local work.

The control plane listens on three ports. Only the first is published:

| Port | For | File |
| --- | --- | --- |
| 8080 | Browsers and other programs | `routes.go` |
| 8090 | Environments and apps: models, connections, memory and bots | `model.go` |
| 8091 | Environments and apps: the way out to the internet | `egress.go` |

## The way of one message

Files without a folder are in `apps/server`.

1. The browser loads the web from `routes.go`. Without a session it is sent to sign in (`auth.go`).
2. The person writes in T3 Code's composer, which sends the message over a WebSocket at `/ws`. If the assistant is still starting, the web keeps the
   message until it is ready (`apps/web/src/company/chat/send-once-awake.ts`). In a team space it adds the space to the address and the author's name to the
   message (`apps/web/src/company/shared/me.ts`).
3. `t3_proxy.go` finds the account from the session, never from the request, and checks the origin and the role in the team space. It takes our
   cookie out and adds the token of that environment.
4. `environments.go` turns the environment on if it is off. `capacity.go` makes room for it, `catalog_files.go` writes its skills, bots, instructions and
   settings, and `apps/environment/start.sh` hands over T3 Code's token.
5. T3 Code gives the message to the harness of the chat. OpenCode calls the model at `http://platform:8090/api/v1`, with a pass in place of a key, in the language of the company's provider.
6. `model.go` finds whose pass it is, checks the model, the spending limits and the space that the account's files take, and calls the provider with the real key. `provider.go`
   knows who that is, and `native.go` what may be asked in the languages of OpenAI, Anthropic and Gemini.
7. The answer streams back the same way. `model.go` writes down its cost, and T3 Code keeps the conversation in the environment's volume.

What differs:

- **Tools** go through port 8090 too. `connector_calls.go` adds the key of a connection and hides it in the answer. `notes.go` is the memory and `bots.go` gives work
  to bots.
- **Own subscriptions** of Claude or ChatGPT go out through `egress.go`, straight to their provider.
- **Messages from other places**, which are the [API](api.md), webhooks, emails that an automation waits for, Google Chat, ClickUp and email, start at step 4. The control plane writes to T3 Code by
  itself, with `internal/t3`.
- **The library** (`library.go`) lists the work folder and compares when each file changed with when each chat was working, which T3 Code says. It also takes a
  picture of each version of a page or app, in the environment of its account, with the browser that the image has for T3 Code (`look.mjs`).
- **Files of a team** (`team_files.go`) are written once in the shared volume, and the catalog of each member has links to them, only to read. Assistants save through port 8090
  with `team.sh`, which says which version it read, so nothing is replaced unseen.
- **Repositories of a team** (`team_repos.go`) are cloned in each member's volume, with the sign-in of that person. `repo.sh` brings what is new, gives each chat a copy of its own
  (a git worktree) and publishes it on top of what others did meanwhile.
- **The desktop app** reaches the models and connections at `/computer/` on port 8080, with a pass that ends when the computer is signed out (`desktop.go`).
- **A person's other computers** call the server, which carries what their browser asks to T3 Code there (`computers.go`). See [desktop app](desktop.md#use-it-from-other-devices).

## Trust boundaries

An environment runs whatever its agent decides, so nothing in it is trusted. What this means for whoever runs the server is in
[security](../operate/security.md).

| Between | What holds |
| --- | --- |
| Browser and control plane | A session in a cookie that ends 30 days after its last use, of which only a hash is stored. Changes asked for by pages of other sites are refused |
| Browser and environment | Our cookie never reaches the environment, and it cannot set one with that name. What it answers opens without our origin, so a page made by an agent cannot act as the person |
| One environment and the others | Each has a network of its own, where only the control plane is. That network has no way out and does not reach the server itself |
| Browser and another computer of the person | An address for each session, under `APPS_URL`. The server checks for each connection that the computer is theirs, allowed there and by the company. Our cookie does not go there |
| Environment and model provider | The environment has a pass, not the key. The pass is derived from `APP_SECRET`, the account and a number. Raising that number ends every earlier pass |
| Environment and connections | Keys stay in the control plane. Command-line programs hold a stand-in, which is changed for the key on its way to the hosts it is for. Only for those hosts does `connector_programs.go` open the TLS connection |
| Environment and internet | Only public addresses, on ports 80, 443 and 22. The address is checked after the name is resolved |
| App and everything else | A container, volume, network and web address of its own. Its pass is worth only what its owner allowed |
| Worker and control plane | A pass of its own, of which only a hash is stored. What comes through its connection counts only for people who are on that server |
| Control plane and server | None: it has Docker's socket, so whoever takes it over has the server |

## What is stored where

| Where | What | In a [backup](../operate/backups.md) |
| --- | --- | --- |
| Postgres | People, the photos behind their chats, sessions, teams, limits, usage and the activity log | Yes |
| | Skills, bots and instructions with their versions and files, the company's files, uploaded programs | Yes |
| | Keys of connections, encrypted with a key derived from `APP_SECRET`. Of API keys, only a hash | Yes |
| | Notes of teams and the company, shared copies of files and chats, files of teams, versions of apps | Yes |
| Volume `<PREFIX>-home-<id>` | A person's or space's `/home/node`: T3 Code's data with the conversations, the files in `work`, the personal memory in `work/.memory.md`, sign-ins to own subscriptions | Yes, without `.cache`, `.npm/_cacache` and `.codex/.tmp/plugins` |
| Volume `<PREFIX>-data-<id>` | The data of an app | Yes |
| Volume `<PREFIX>-shared` | What the control plane writes for environments: the catalog of each one, the company's folder, the code of apps | Yes |
| | T3 Code's tokens, and the daily copies of the data of apps | No |

Conversations live in the volumes. Postgres has only the copies that people share, and messages from webhooks, Gmail, Google Chat, ClickUp and email until they are
answered, so a backup can contain one that was waiting.

## Decisions

- **A bot is a skill** named by the first message of a chat. OpenCode, Codex and Claude Code all know skills, so a bot works in each of them.
- **The platform starts the bots** that the **Assistant** chat gives work to, not the model, so each one gets its exact definition.
- **The catalog's files are rewritten in place.** A running OpenCode notices a changed file, but not a link that points elsewhere.
- **An environment starts again only when its agent has finished**, if its connections or the default image change. When an administrator stops it or gives a
  person another version, it stops at once.
- **The catalog is mounted read-only**, where OpenCode, Codex and Claude Code each look for administrators' files. So is the company's folder, at `/company`.
- **A worker opens the only connection there is**, a WebSocket that carries many others (yamux). Its server needs no open port, and the control plane uses its
  Docker as it uses its own.
- **A person stays on one server.** Their files are there, and a disk shared by all servers would be slower and one more thing to run. Moving them copies the
  files, compares both copies and then changes one row in Postgres (`move.go`).
- **Networks have 8 addresses each**, chosen by us. Docker's own ranges run out after about 30 networks.
- **Hosts are written into each container.** Docker's name server does not answer inside gVisor.
- **Limits are checked before a call.** Its cost is known only at the end, so until then an estimate is written down and counts, and it stays if the cost never
  comes. The last call can still go over a limit. A call goes on after the person closes the page, because it is paid for and its cost comes last.
- **The space of files is counted every 10 minutes.** Docker gives volumes no limit.
- **Ids of messages from outside are derived from what sent them**, so a message that is sent again is not done twice.
- **"Ask when unsure" is ours with OpenCode**, which has no reviewer: T3 Code would ask as often as with "Ask every time". `review.ts` is a plugin in the catalog
  that looks at each question first. Files in the work folder pass, and so do commands that only list folders or look for files by name, where nothing sounds private (`onlyLooks`). A list of steps always asks, and the chat's model decides on the rest from the step and
  the person's own messages. It reads the chat's mode in T3 Code's database, and if anything fails the person is asked. `tests/evals/review.ts` measures it.
- **Questions of MCP servers (elicitation) are refused at once with OpenCode.** T3 Code does not show them, and the agent would wait for hours.
- **A search in shared memory joins two orders**, by words (BM25) and by meaning, with a model of the provider (`meaningModels`). Without one, or without its answer, it goes by words.
- **Assistants speak to OpenAI, Anthropic and Gemini in their own languages,** not in the form that all share. There, some lose the cache of what was said before, which costs several
  times more, or cannot think while they use tools. Only the fields in `passedOn` go on, because everyone's calls have the same key: what one person left at the provider, such as a file or
  a thread, would be within reach of all. Tools that run there are refused: they have prices of their own that Maloka does not count.
- **The company's assistant only has the company's provider.** OpenCode offers the models of every service it finds a key for, also a key that a connection brought for a program,
  such as `GITLAB_TOKEN`. An assistant that a person adds is not limited to it, so it can use an account of their own.
- **OpenCode's own free models are off.** They are not among those the company allows, and may learn from what they read.

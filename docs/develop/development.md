# Development

Needs Docker 28 or later, Go, Node 24 with Corepack, and Chrome for the suites that use the web. Start with
[Try it](../../README.md#try-it): the scripts use its `.env` and its image.

    scripts/source.sh        # once: T3 Code's source in .t3-source, with our patch and pages in it
    scripts/dev.sh           # checks, builds and starts a second setup at http://localhost:48190 (about a minute)
    scripts/dev.sh server    # the same without the web (seconds)
    scripts/check.sh         # how the code is written: names, types, Go and the scripts (seconds)
    scripts/test-server.sh   # the server's own tests
    scripts/test.sh          # every suite, on what dev.sh built (about 20 minutes)
    scripts/test.sh 1-basic 5-company 6-web   # some of them, in this order

The second setup is separate from the one at 48180: other names, ports and data. `PREFIX=next scripts/reset.sh` removes it. For one more, give the scripts
the variables in `scripts/second.sh`.

[tests/README.md](../../tests/README.md) says what each suite checks and which ones run by hand. `scripts/test.sh` deletes the data of the second setup first
and leaves what the suites say in `.dev/results`.

## CI

`.github/workflows/ci.yml` runs on GitHub. A push that changes more than documentation gets `scripts/check.sh`, the server's tests, the web and the suites `1-basic` and `4-files`
(two or three minutes). Every suite and the server's image, before a branch goes into the main one (about nine minutes):

    gh workflow run CI --ref my-branch

The web, the server and the image of an environment are kept in GitHub's cache and made again only when their files change. `18-screen` is
not there, because its image is too large.

## How the code is written

`scripts/check.sh` and `scripts/build.sh` stop at what does not follow this, and so does the CI.

- Files are named in kebab-case. Go's have underscores, and what T3 Code or a tool names keeps its name.
- What runs in Node or Electron is TypeScript, with strict types. They run it as it is, so it only has types that can be taken out.
- Our pages pass T3 Code's own checks and stricter ones on types and on branches per function. `apps/web/lint.ts` says which, and which do not
  apply to them and why.
- Go passes `golangci-lint` with the rules in `apps/server/.golangci.yml`, and the scripts pass `shellcheck`.
- A set of states is one type with a case for each, and a `switch` over it has every case.
- In Go, a handler that takes or answers JSON says so in its type with `body`, `with`, `done` and `answer` (`auth.go`), and what has to be
  saved together goes through `inTx`. In the web, `useAction`, `useDraft` and `FormDialog` (`shared/parts.tsx`) hold what a button or a form does.

## The web

Change it in `.t3-source/apps/web/src`: our pages are in `company/`, and T3 Code's own files can be changed too. Then
`scripts/save-web.sh` brings everything back to `apps/web`. Keep changes to T3 Code's files few and small, because each new version of it
has to take them again.

| `src/company/` | |
| --- | --- |
| `chat` | The sidebar, projects, a new chat, where it runs, its details and the screen |
| `catalog` | The Marketplace: skills, bots and what people share |
| `automations` | Automations and webhooks |
| `files` | Files and sharing |
| `admin` | The Admin pages |
| `account` | Settings, connections, memory, team spaces and the first choice between simple and advanced |
| `shared` | What the others use: calls to the server, who is signed in, small parts, faces |

## The server

One package, with files named after their subject: `connector_*.go` for connections (`connector_uploads.go` for uploaded programs), `program_*.go` for apps
that keep running, `channel_*.go` for Google Chat, ClickUp and email, `catalog*.go` for skills, bots and automations. `routes.go` has every address and is the
best place to start. `internal/` has what does not depend on the rest: `t3` (T3 Code's protocol), `docker`, `richtext` and `tunnel` (the
connection to other servers).

After changing `db/queries.sql` or adding a file to `db/migrations`, run `sqlc generate` in `apps/server`. A migration that has been released
is never changed.

### A new connection or chat source

- **A connection that administrators only have to set up** is a file in `apps/server/connectors/`. `Definition` in `connector_definitions.go` has its fields.
  With `parts`, one file describes several servers that share a sign-in. That only works with systems whose renewal key stays the same after it is used.
- **Another app that the company's memory learns from** is a `chatSource` in `listening.go`, with a file in `apps/server/connectors/` for its sign-in.

## A newer T3 Code

Maloka follows T3 Code's nightlies. On Mondays and Thursdays `.github/workflows/t3-nightly.yml` moves to the last one, runs every suite and leaves a pull request
from the branch `t3-nightly`: ready when everything passed, or saying what broke. `gh workflow run "T3 Code nightly"` does it at once. It merges nothing,
and it does not touch that branch again while it has commits of someone else.

By hand, or when our patch no longer applies:

1. `scripts/update-t3.sh`, with a version if it is not the last nightly. It puts the version in `compose.yaml` and moves `apps/web/t3.patch`.
2. If it names files with conflicts, fix them in `.dev/t3` and bring them back: `git -C .dev/t3 diff HEAD > apps/web/t3.patch`.
3. Remove `.t3-source`, then `scripts/source.sh`, `scripts/images.sh` (`scripts/images.sh screen` if the optional screen is used) and `scripts/dev.sh`. Put the new
   image in `ENVIRONMENT_IMAGES` and run the tests.
4. If they fail in what the server asks of T3 Code, look at `apps/server/internal/t3`, the only Go code that knows its internal protocol.

The desktop app takes T3 Code's version from `compose.yaml` too. Its installers are not made here: start the **Desktop** workflow before offering new ones.

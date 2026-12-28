# Development

Needs Docker 28 or later, Go, Node 24 with Corepack, and Chrome for the suites that use the web. Start with
[Try it](../../README.md#try-it): the scripts use its `.env` and its image.

    scripts/source.sh        # once: T3 Code's source in .t3-source, with our patch and pages in it
    scripts/dev.sh           # checks, builds and starts a second setup at http://localhost:48190 (about a minute)
    scripts/dev.sh server    # the same without the web (seconds)
    scripts/test-server.sh   # the server's own tests
    scripts/test.sh          # every suite, on what dev.sh built (about 20 minutes)
    scripts/test.sh 1-basic 5-company 6-web   # some of them, in this order

The second setup is separate from the one at 48180: other names, ports and data. `PREFIX=next scripts/reset.sh` removes it. For one more, give the scripts
the variables in `scripts/second.sh`.

[tests/README.md](../../tests/README.md) says what each suite checks and which ones run by hand. `scripts/test.sh` deletes the data of the second setup first
and leaves what the suites say in `.dev/results`.

## CI

`.github/workflows/ci.yml` runs on GitHub. A push that changes more than documentation gets the server's tests, the web and the suites `1-basic` and `4-files`
(two or three minutes). Every suite and the server's image, before a branch goes into the main one (about nine minutes):

    gh workflow run CI --ref my-branch

The web, the server and the image of an environment are kept in GitHub's cache and made again only when their files change. `18-screen` is
not there, because its image is too large.

## The web

Change it in `.t3-source/apps/web/src`: our pages are in `company/`, and T3 Code's own files can be changed too. Then
`scripts/save-web.sh` brings everything back to `apps/web`. Keep changes to T3 Code's files few and small, because each new version of it
has to take them again.

| `src/company/` | |
| --- | --- |
| `chat` | The sidebar, a new chat, where it runs, its details and the screen |
| `catalog` | Skills and bots |
| `automations` | Automations and webhooks |
| `files` | Files and sharing |
| `admin` | The Admin pages |
| `account` | Settings, connections, memory, team spaces and the first choice between simple and advanced |
| `shared` | What the others use: calls to the server, who is signed in, small parts, faces |

## The server

One package, with files named after their subject: `connector_*.go` for connections (`connector_uploads.go` for uploaded programs), `program_*.go` for apps
that keep running, `channel_*.go` for Google Chat, ClickUp and email, `catalog*.go` for skills, bots and automations. `routes.go` has every address and is the
best place to start. `internal/` has what does not depend on the rest: `t3` (T3 Code's protocol), `docker` and `richtext`.

After changing `db/queries.sql` or adding a file to `db/migrations`, run `sqlc generate` in `apps/server`. A migration that has been released
is never changed.

### A new connection or chat source

- **A connection that administrators only have to set up** is a file in `apps/server/connectors/`. `Definition` in `connector_definitions.go` has its fields.
  With `parts`, one file describes several servers that share a sign-in. That only works with systems whose renewal key stays the same after it is used.
- **Another app that the company's memory learns from** is a `chatSource` in `listening.go`, with a file in `apps/server/connectors/` for its sign-in.

## A newer T3 Code

1. Put the new tag in `compose.yaml` (`T3_VERSION`). The scripts read it from there.
2. Remove `.t3-source` and run `scripts/source.sh`. If the patch no longer applies, apply it there with `git apply --3way`, fix it and run
   `scripts/save-web.sh`.
3. Check `apps/server/internal/t3`, the only Go code that knows T3 Code's internal protocol.
4. `scripts/images.sh` (`scripts/images.sh screen` if the optional screen is used), put the new image in `ENVIRONMENT_IMAGES`, and run the tests.

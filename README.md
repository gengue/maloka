# Maloka

<img src="brand/logo/logo-on-light.svg" alt="Maloka" width="260">

The company layer around [T3 Code](https://github.com/pingdotgg/t3code), whose server runs unmodified. Each person signs in with
the company account and gets their own T3 Code in a container, with the company's skills, bots, integrations and spending limits.
The name is `PRODUCT_NAME`: change it there. This is not an official T3 Code product.

    browser or desktop app ──> server ──> one container for each person (T3 Code + OpenCode, Codex, Claude Code)
                                 ├──> model provider, integrations and the internet
                                 └──> Postgres

## What is where

| Folder | What it is |
| --- | --- |
| `apps/server` | The control plane, in Go: sign-in, people, limits, catalog, integrations. SQL checked by sqlc in `db/`, no ORM |
| `apps/web` | Our pages (`src/company`) and a small patch for T3 Code's web (`t3.patch`) |
| `apps/environment` | The image of one person's container, and an optional one with a virtual screen (`screen/`) |
| `apps/desktop` | The app for people's own computers: a window on the web and T3 Code's server beside it. It works, but signing it and its installers are paused |
| `tests` | The suites that use the whole product, and what stands in for other companies' services |
| `scripts` | Everything one runs while working on it |
| `docs` | [How it works](docs/how-it-works.md), [settings](docs/settings.md), [backups](docs/backups.md), [public API](docs/public-api.md), [working on it](docs/development.md) |
| `brand` | The logo, the icons and the themes, and what draws them |

## Try it

Needs Docker 28 or later.

    OPENROUTER_API_KEY=... scripts/setup.sh   # writes .env
    scripts/images.sh                         # the image of a person's container
    docker compose up -d --build

Open http://localhost:48180 as `ana@example.test` (administrator), `bruno@example.test` or `carla@example.test`. The password is
`TEST_PASSWORD` in `.env`. Read [Before real use](docs/how-it-works.md#before-real-use) first if it is for more than a try.

`PREFIX=workspace scripts/reset.sh` removes it with **all its data**.

## License

[MIT](LICENSE). See also [other people's work](THIRD_PARTY.md).

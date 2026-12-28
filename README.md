# Maloka

<img src="brand/logo/logo-on-light.svg" alt="Maloka" width="260">

The company layer around [T3 Code](https://github.com/pingdotgg/t3code), whose server runs unmodified. Each person signs in with
the company account and gets their own T3 Code in a container, with the company's skills, bots, connections and spending limits.
This is not an official T3 Code product.

    browser or desktop app ──> server ──> one container for each person (T3 Code + OpenCode, Codex, Claude Code)
                                 ├──> model provider, connections and the internet
                                 └──> Postgres

| Folder | What it is |
| --- | --- |
| `apps/server` | The control plane, in Go |
| `apps/web` | Our pages and a small patch for T3 Code's web |
| `apps/environment` | The image of one person's container |
| `apps/desktop` | The app for people's own computers, for macOS, Windows and Linux |
| `tests`, `scripts` | The suites that use the whole product, and what one runs while working on it |
| `brand` | The logo, the icons and the themes |

## Try it

Needs Docker 28 or later, `openssl`, `htpasswd` (in `apache2-utils` on Debian and Ubuntu) and an [OpenRouter](https://openrouter.ai) key.

    OPENROUTER_API_KEY=... scripts/setup.sh   # writes .env
    scripts/images.sh                         # the image of a person's container
    docker compose up -d --build

Open http://localhost:48180 as `ana@example.test`, the owner, or as `bruno@example.test` or `carla@example.test`, who are members. The password is
`TEST_PASSWORD` in `.env`. For more than a try, follow [Install](docs/operate/install.md).

`PREFIX=workspace scripts/reset.sh` removes it with **all its data**.

## Documentation

[docs/README.md](docs/README.md) has the pages for people who use Maloka, administer it, run it or build on it.

## License

[MIT](LICENSE). See also [other people's work](THIRD_PARTY.md).
x

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo/logo-on-dark.svg">
  <img src="brand/logo/logo-on-light.svg" alt="Maloka" width="260">
</picture>

An AI assistant for everyone in the company, on your own servers. People sign in with the company account, and each gets an assistant with
its own private computer. The company decides what assistants know, which tools they use and how much they may spend.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/chat-dark.webp">
  <img src="docs/images/chat-light.webp" alt="A chat in which the assistant compares three ferry offers in a table and recommends one">
</picture>

Maloka is a layer around [T3 Code](https://github.com/pingdotgg/t3code), whose server runs unmodified, with
OpenCode, Codex and Claude Code inside. It is not an official T3 Code product.

[Try it](#try-it) · [Install](docs/operate/install.md) · [Documentation](docs/README.md)

## For everyone

- **Chats that do the work.** The assistant reads and writes files, runs programs and uses the internet. In the cloud it goes on when
  you close the page, and with the [desktop app](docs/guide/devices.md) it can work on your own computer.
- **[Bots and skills](docs/guide/bots-and-skills.md).** A skill teaches a task, and a bot has one job. Add them from the Marketplace, or
  describe the bot you need and share it.
- **[Connections](docs/guide/connections.md).** Google Workspace, Atlassian, Notion, Linear, ClickUp, Slack, GitHub, GitLab, HubSpot, Airtable, BigQuery,
  Grafana, Outline, and any MCP server or API. With your own sign-in, the assistant can do there what you can, and it never sees the key.
- **[Automations](docs/guide/automations.md).** Tasks at set times, or when another app calls.
- **[Pages and apps](docs/guide/files-and-sharing.md#pages).** Ask for a report or a small [app](docs/guide/apps.md), and share it with a link.
- **[Memory](docs/guide/memory.md).** Assistants remember what matters to you, your team and the company, and you can correct it.
- **[Team spaces](docs/guide/teams.md).** One assistant, with its chats and files, for several people.
- **Where you already are.** Write from Google Chat, ClickUp or email, or use the [phone](docs/guide/devices.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/marketplace-dark.webp">
  <img src="docs/images/marketplace-light.webp" alt="The Marketplace with bots and skills of the company">
</picture>

One message can put several bots to work. Assistant gives each its part and brings the answers back.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/assistant-dark.webp">
  <img src="docs/images/assistant-light.webp" alt="Assistant plans a team day with the answers of three bots, which are listed in the sidebar">
</picture>

## For developers

The advanced view is T3 Code itself: projects, Git, terminal and diffs, with the company's skills and connections already there. Choose
between OpenCode, Codex and Claude Code, and use your own Claude or ChatGPT subscription if you have one. Other programs can use assistants and
models through the [API](docs/develop/api.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/developers-dark.webp">
  <img src="docs/images/developers-light.webp" alt="The advanced view, with a code change, its branch and the lines that changed">
</picture>

## For whoever runs it

- **[People and teams](docs/admin/people.md).** Sign-in with your identity provider, four roles, and team leads who look after their own team.
- **[Spending](docs/admin/control.md#usage-and-limits).** Limits for each person, each team and the whole company, and the models each team may use.
- **[What assistants know](docs/admin/knowledge.md).** Instructions, company files and shared memory. Members propose changes to the
  instructions.
- **[A Marketplace you look after](docs/admin/people.md#reviews).** Review what people publish before it is out, or let them publish at once and mark
  what you have verified. Choose the bots and skills that everyone has.
- **[Your own programs](docs/admin/programs.md).** Upload a command-line tool, and every assistant can use it.
- **[One server or several](docs/operate/servers.md).** Add servers when the first gets full, and move people between them. Give a
  [Power](docs/admin/people.md#sizes) assistant, with more memory and processors, to those who build software.
- **[Isolation](docs/operate/security.md).** One container and network for each person. The company's keys stay outside of it, and no role in
  Maloka shows other people's chats.
- **[Backups](docs/operate/backups.md).** An encrypted copy every night to your own storage, once you set it up.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/usage-dark.webp">
  <img src="docs/images/usage-light.webp" alt="Usage and limits, with the spending of each day, person and team">
</picture>

## Try it

Needs Docker 28 or later, `openssl`, `htpasswd` (in `apache2-utils` on Debian and Ubuntu) and an [OpenRouter](https://openrouter.ai) key.

    OPENROUTER_API_KEY=... scripts/setup.sh   # writes .env
    scripts/images.sh                         # the image of a person's container
    docker compose up -d --build

Open http://localhost:48180 as `ana@example.test`, the owner, or as `bruno@example.test` or `carla@example.test`, who are members. The password is
`TEST_PASSWORD` in `.env`. For more than a try, follow [Install](docs/operate/install.md).

`PREFIX=workspace scripts/reset.sh` removes it with **all its data**.

## How it works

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

[Architecture](docs/develop/architecture.md) has the details, and [Development](docs/develop/development.md) how to change it.

## Documentation

[docs/README.md](docs/README.md) has the pages for people who use Maloka, administer it, run it or build on it.

## License

[MIT](LICENSE). See also [other people's work](THIRD_PARTY.md).

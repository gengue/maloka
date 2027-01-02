<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo/logo-on-dark.svg">
  <img src="brand/logo/logo-on-light.svg" alt="Maloka" width="260">
</picture>

An AI assistant for everyone in the company, on your own servers. People sign in with the company account, and each gets an assistant with
its own private computer. The company decides what assistants know, which tools they use and how much they may spend.

<img src="docs/images/chat.webp" alt="A chat in which the assistant answers with the season's numbers, a chart and what it means">

Maloka is a layer around [T3 Code](https://github.com/pingdotgg/t3code), whose server runs unmodified, with
OpenCode, Codex and Claude Code inside. It is not an official T3 Code product.

[Try it](#try-it) · [Install](docs/operate/install.md) · [Documentation](docs/README.md)

## For everyone

- **Chats that do the work.** The assistant reads and writes files, runs programs and uses the internet. In the cloud it goes on when
  you close the page.
- **[Projects](docs/guide/projects.md).** Work that takes weeks keeps its goal, files and chats together. Any bot can help in it, and you answer its questions there.
- **[Bots and skills](docs/guide/bots-and-skills.md).** A skill teaches a task, and a bot has one job. Add them from the Marketplace, describe
  the bot you need, or make a skill from a chat that went well.
- **[Connections](docs/guide/connections.md).** Google Workspace, Microsoft 365, Slack, Notion, Atlassian, GitHub, Salesforce and
  [about 40 more](docs/admin/tools.md#add-one), and any MCP server or API. With your own sign-in, the assistant can do there what you can, and it never sees the key.
- **[Automations](docs/guide/automations.md).** Tasks at set times, or when another app calls. Share one, and others get a copy of their own.
- **[Pages and apps](docs/guide/files-and-sharing.md#pages).** Ask for a report or a small [app](docs/guide/apps.md), and share it with a link.
  The Library has all of them, with who made each.
- **[Memory](docs/guide/memory.md).** Assistants remember what matters to you, your team and the company, and you can correct it.
- **[Team files](docs/guide/teams.md#files-of-a-team).** What a team adds, every assistant in it can use. A team can add GitLab or GitHub repositories too, which stay up to date.
- **[Team spaces](docs/guide/teams.md).** One assistant, with its chats and files, for several people.
- **[Your own computers](docs/guide/devices.md).** With the desktop app the assistant works with the files there. Ask from your phone, and it works
  on the computer you left on. A project can be in a folder there.
- **Where you already are.** Write from [Google Chat, ClickUp or email](docs/guide/connections.md#write-from-google-chat-clickup-or-email).

<img src="docs/images/project.webp" alt="A project with its main chat: a bot has a question over the message box, and another chat is working">

<img src="docs/images/marketplace.webp" alt="The Marketplace with bots and skills of the company">

<img src="docs/images/library.webp" alt="The Library with pages that the assistant and its bots made: an invitation, a report, a timetable">

One message can put several bots to work. Assistant gives each its part and brings the answers back.

<img src="docs/images/assistant.webp" alt="Assistant gave the parts of a team day to three bots: one is done and two are working">

## For developers

The advanced view is T3 Code itself: Git, terminal and diffs, with the company's skills and connections already there. Choose
between OpenCode, Codex and Claude Code, and use your own Claude or ChatGPT subscription if you have one. Chats can also work on
[your own servers](docs/guide/devices.md#your-servers), over SSH. Other programs can use assistants and
models through the [API](docs/develop/api.md).

<img src="docs/images/developers.webp" alt="The advanced view, with a chat about a code change and its diff beside it">

## For whoever runs it

- **[People and teams](docs/admin/people.md).** Sign-in with your identity provider, four roles, and team leads who look after their own team.
- **[Your model provider](docs/admin/tools.md#model-provider).** OpenRouter, OpenAI, Anthropic, Gemini or any address compatible with OpenAI, also a model on your
  own servers. Or none, and each person uses a subscription of their own.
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
- **[Feedback](docs/admin/people.md#feedback).** People send what is wrong, with screenshots, and a small app can make an issue of it in the tool you use.
- **[Backups](docs/operate/backups.md).** An encrypted copy every night to your own storage, once you set it up.

<img src="docs/images/usage.webp" alt="Usage and limits, with the spending of each day, person and team">

## Try it

Needs Docker 28 or later, `openssl` and `htpasswd` (in `apache2-utils` on Debian and Ubuntu).

    scripts/setup.sh    # writes .env
    scripts/images.sh   # the image of a person's container
    docker compose up -d --build

Open http://localhost:48180 as `ana@example.test`, the owner, or as `bruno@example.test` or `carla@example.test`, who are members. The password is
`TEST_PASSWORD` in `.env`. To chat, sign in to your Claude or ChatGPT account in **Settings**, **AI accounts**, or give the company a
[model provider](docs/admin/tools.md#model-provider) in **Admin**, **Models**. For more than a try, follow [Install](docs/operate/install.md).

`PREFIX=workspace scripts/reset.sh` removes it with **all its data**.

## How it works

<img src="docs/images/overview.svg" alt="People and programs reach Maloka, a roof over one container for each person, team space and app. Maloka is also their way to the model provider, connected tools and the internet">

| Folder | What it is |
| --- | --- |
| `apps/server` | The control plane, in Go |
| `apps/web` | Our pages and a small patch for T3 Code's web |
| `apps/environment` | The image of one person's container |
| `apps/desktop` | The app for people's own computers, for macOS, Windows and Linux |
| `tests`, `scripts` | The suites that use the whole product, and what one runs while working on it |
| `brand` | The logo, the icons and the themes |

[How Maloka works](docs/develop/overview.md) explains it, [Architecture](docs/develop/architecture.md) has the details, and [Development](docs/develop/development.md) how to change it.

## Documentation

[docs/README.md](docs/README.md) has the pages for people who use Maloka, administer it, run it or build on it.

## License

[MIT](LICENSE). See also [other people's work](THIRD_PARTY.md).

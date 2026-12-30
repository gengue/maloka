# How Maloka works

Maloka is a server that gives each person in a company their own [T3 Code](https://github.com/pingdotgg/t3code), and decides what goes in and out
of it. It is not a model or a harness, which is the program that puts a model to work, such as OpenCode, Codex or Claude Code. T3 Code runs the harness, and Maloka adds
what a company needs around it.

![People and programs reach Maloka, a roof over one container for each person, team space and app. Maloka is also their way to the model provider, connected tools and the internet, and keeps its data in Postgres](../images/overview.svg)

- **One container for each person.** It has T3 Code, the harnesses, and the person's files and chats. Each team space has one too, and so has each app that an assistant made.
- **One way in and out.** Containers cannot reach each other. Maloka checks who comes in, and everything that a container sends out passes through it.
- **The company's keys stay outside.** A container has a pass that only works in Maloka, which puts the real key in its place.

## Who does what

| | Does | Comes from |
| --- | --- | --- |
| Model | Writes the answers | The company's [provider](../admin/tools.md#model-provider), or a person's own subscription |
| Harness | Gives the model its tools and carries out what it decides | OpenCode, Codex and Claude Code are ready. People can [add others](../guide/connections.md#your-own-claude-or-chatgpt-subscription), such as Cursor |
| T3 Code | Runs the harnesses and keeps the chats. Also projects, Git, terminal, diffs and scheduled tasks | T3 Code's own release, unmodified |
| Web | The simple and advanced views | T3 Code's web, with our patch and pages |
| Maloka | Sign-in, roles, teams, limits, keys, connections, Marketplace, shared memory, apps and backups | This repository |

Maloka is an independent project, not an official T3 Code product.

## The path of a message

An example: Ana asks for a summary, in a chat with OpenCode and one of the company's models.

![The browser reaches T3 Code through port 8080 of Maloka. OpenCode asks for models and for MCP servers and APIs at port 8090, and commands go out through port 8091](../images/message.svg)

1. Ana writes in the browser. Maloka checks the session to know who is writing.
2. It turns Ana's container on if it was off, and passes the message to the T3 Code in it.
3. T3 Code gives it to OpenCode.
4. OpenCode calls the model through Maloka, with the container's pass.
5. Maloka checks the model and the spending limits, and calls the provider with the company's key. The answer comes back the same way, and Maloka records its cost.

Other things that go out:

- **MCP servers and APIs** that the company or the person connected go through Maloka like the model, from OpenCode, Codex and Claude Code. Maloka adds their key.
- **Commands,** such as `npm install`, reach only public addresses. For a [command-line program](../admin/programs.md) of the company, Maloka also adds its key on the way,
  and it can reach the company's network.
- **The other harnesses,** such as Codex and Claude Code, use the person's own subscription. Its sign-in is in the container, its calls go out like those of a command, and the company's
  spending limits do not count them.

## On other computers

The pictures show work on the server. The [desktop app](../guide/devices.md) also runs T3 Code on the person's computer. There, the company's models, MCP servers
and APIs still go through Maloka, but commands and personal subscriptions use that computer's network, and there is no container. Servers that a person
adds over SSH use their own harnesses and settings.

## What it is made of

| Part | Made with |
| --- | --- |
| Server | One program in Go. It uses Docker directly, without Kubernetes |
| Database | Postgres, with SQL written by hand and [sqlc](https://sqlc.dev) |
| Web | React and TypeScript, built from T3 Code's source |
| Containers | Docker, with [gVisor](https://gvisor.dev) if you want more isolation |
| Desktop app | Electron, with a T3 Code server for work on the person's own computer |

One server is enough. [Others](../operate/servers.md) can run the containers of some people and team spaces.

## Learn more

- [Architecture](architecture.md): the files, ports, trust boundaries, what is stored where and why it is made this way
- [Security](../operate/security.md): what is isolated and what is not
- [Development](development.md): how to change it

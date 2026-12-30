# How Maloka works

Maloka is a server that gives each person in a company a [T3 Code](https://github.com/pingdotgg/t3code) of their own, and decides what goes in and out
of it. It is not a model or an agent. T3 Code runs the agents, which are OpenCode, Codex and Claude Code, and Maloka adds what a company needs around them.

![People and programs reach Maloka, a roof over one container for each person, team space and app. Maloka is also their way to the model provider, connected tools and the internet, and keeps its data in Postgres](../images/overview.svg)

- **One container for each person.** It has T3 Code, the agents, and the person's files and chats. Each team space has one too, and so has each app that an assistant made.
- **One way in and out.** Containers cannot reach each other. Maloka checks who comes in, and everything that goes out passes through it.
- **The company's keys stay outside.** A container has a pass that only works in Maloka, which puts the real key in its place.

## Who does what

| | Does | Comes from |
| --- | --- | --- |
| Model | Writes the answers | The company's [provider](../admin/tools.md#model-provider), or a person's own subscription |
| Agent | Decides what to do, and uses tools | OpenCode, Codex or Claude Code |
| T3 Code | Runs the agents and keeps the chats. Projects, Git, terminal, diffs and scheduled tasks | T3 Code's own release, unmodified |
| Web | The simple and the advanced view | T3 Code's web, with our patch and pages |
| Maloka | Sign-in, roles, teams, limits, keys, connections, Marketplace, shared memory, apps and backups | This repository |

Maloka is an independent project, not an official T3 Code product.

## What happens with a message

![The browser reaches T3 Code through port 8080 of Maloka. The agent asks for models and connected tools at port 8090, and commands reach the internet through port 8091](../images/message.svg)

1. Ana writes in the browser. Maloka knows her by her session.
2. It turns her container on if it was off, and passes the message to her T3 Code.
3. T3 Code gives it to the agent of that chat.
4. The agent asks Maloka for the model, with its pass.
5. Maloka checks the model and the spending limits, and calls the provider with the company's key. The answer comes back the same way, and its cost is written down.

Connected tools work like the model. Other traffic, such as `npm install`, goes out through Maloka too, only to public addresses. A person's own Claude or ChatGPT
subscription also takes that way: its sign-in is in their container, and its cost is not in the company's limits.

## What it is made of

| Part | Made with |
| --- | --- |
| Server | One program in Go. It uses Docker directly, without Kubernetes |
| Database | Postgres, with SQL written by hand and [sqlc](https://sqlc.dev) |
| Web | React and TypeScript, built from T3 Code's source |
| Containers | Docker, with [gVisor](https://gvisor.dev) if you want more isolation |
| Desktop app | Electron, with a T3 Code server for work on the person's own computer |

It runs on one server. [More servers](../operate/servers.md) can take part of the containers.

## Know more

- [Architecture](architecture.md): the files, ports, trust boundaries, what is stored where and why it is made this way
- [Security](../operate/security.md): what is isolated and what is not
- [Development](development.md): how to change it

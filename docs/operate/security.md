# Security

Maloka gives each person's assistant a container of its own and keeps the keys outside of it.
[Architecture](../develop/architecture.md) explains how the parts work together.

## Isolation

- Each person, each team space and each app has its own container, volume and private network. Only Maloka's server is in that network with it.
- An assistant's container has no Linux capabilities and cannot gain rights. Its memory, processors and processes are limited by its [size](../admin/people.md#sizes).
- An app has less: 512 MB of memory, one processor, 128 processes, 1 GB of space, and a read-only system.
- A normal container shares the server's kernel. gVisor puts a second kernel in between.
- A person's own computer can be used from their other devices only if they allow it on it, and only by them. It opens no port. The app's key works for 30 days after its last use, and
  whoever has it can act as that person until it is signed out. [Turn it off](../admin/people.md#peoples-own-computers) for the company if you do not want this.
- [Other servers](servers.md) only speak for the people who are on them. Whoever takes one over can read the files of those people and use their passes, and
  reaches nobody else's.
- What an assistant or an app shows in the browser never runs with the person's session.

## Network

- Assistants reach the internet only through Maloka, on ports 80, 443 and 22. Private addresses are refused, so they do not reach your network.
- An app reaches only the sites its owner allowed.
- The company's connections and `PROFILE_URL` are called by the server, so they can point to your network. Connections that people add for themselves
  cannot.
- Postgres and the ports for assistants (8090 and 8091) are not published.

## Keys

- The key of the [model provider](../admin/tools.md#model-provider) stays on the server, and nobody can read it in Maloka, administrators neither. It is never sent to another address than the one it was given for. An assistant has a pass that works only through Maloka and stops working when the person's access is removed.
- Keys and sign-ins of the model provider, connections, programs and chat apps are encrypted in the database with `APP_SECRET`. They never enter an assistant's container.
- Sessions and API keys are stored only as hashes. A session ends 30 days after its last use.
- Closing someone's company account does not end the sessions they have. [Remove their access](../admin/people.md) in Maloka too, which ends them at once.
- `.env` holds `APP_SECRET`, the sign-in secret, OpenRouter's key if you wrote it there, and the passwords of the database and the backups. Let only the server's administrator read it.
- [Other servers](servers.md) have a pass of their own and never get the database, `APP_SECRET` or the model key. While a copy is made, they hold the keys
  of the place for backups, and a password that only opens their own copies. Those keys can delete the copies of everyone.
- Exception: a person's own Claude or ChatGPT subscription is signed in inside their assistant, and its key is in their files.

## Who can see what

Administrators of Maloka see spending and actions, not conversations. Whoever has root or Docker access on the server can read everything: files, chats, the
database and `.env`. Files, chats and notes are not encrypted on the server's disk. Backups are encrypted before they leave.

## Before real use

- [ ] Give Maloka a server of its own. Its container has Docker's socket, so whoever takes it over controls the server.
- [ ] Install [gVisor](https://gvisor.dev/docs/user_guide/install/) and set `ENVIRONMENT_RUNTIME=runsc`. An assistant then takes 10 to 20 seconds to start
      instead of about 3, and answers a little slower.
- [ ] Serve it [over HTTPS](install.md#6-put-a-proxy-with-https-in-front).
- [ ] [Take out the demo sign-in](install.md#5-take-out-the-demo-sign-in), and check `ALLOWED_DOMAINS` and `OWNER_EMAILS`.
- [ ] Limit who can sign in to the server and read `.env`.
- [ ] Turn on [backups](backups.md) and restore them once on another server.
- [ ] Set [spending limits](../admin/control.md).
- [ ] Leave `PUBLIC_LINKS` off unless people need to share outside the company.

## Known limits

- An assistant can send what it reads to any public site. The network rules protect your network, not the content.
- The space for files is checked every ten minutes. Someone who goes on writing over it is stopped only when less than 10% of the disk is free. Models of a person's
  own subscription keep working over the limit.
- An app over its 1 GB is turned off within about 15 seconds, not at once.
- Calls to models already in progress can go a little over a spending limit.
- An installation has 4,095 account numbers, for people and team spaces. Deleted ones are not used again. Accounts created after the last number cannot start an
  assistant. Installations from before December 28, 2026 used up one with each sign-in, and do not get those back.
- Maloka itself, its database and the apps run on the first server. No other server takes over if it is lost.

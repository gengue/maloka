# Settings

They are variables of the server, in `.env` or `compose.yaml`.

| Setting | For |
| --- | --- |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Sign-in. For Google the issuer is `https://accounts.google.com`, and the redirect address is `APP_URL` + `/callback` |
| `ALLOWED_DOMAINS` | Whose addresses can sign in, like `example.com`. Several are separated by commas |
| `OWNER_EMAILS`, `ADMIN_EMAILS` | Who is always an owner, and always an admin. Without `OWNER_EMAILS`, those of `ADMIN_EMAILS` are owners. The other roles are given in Admin, People |
| `PROFILE_URL`, `PROFILE_HEADERS`, `PROFILE_BODY`, `PROFILE_TEMPLATE` | An address that answers in JSON about `{email}`, and a Go template that turns it into text |
| `APPS_URL` | Where T3 Code's own desktop and phone apps connect, like `https://*.apps.example.com`: every name there has to lead to this server, with a certificate. Apps that people make get their addresses there too, so without it there are none. A name under the one of `APP_URL` is best: Safari blocks sign-in in frames of other sites. Optional |
| `APPS_AT_ONCE`, `APPS_AI_DAILY_USD` | How many apps run at the same time (20; the one idle the longest makes room), and what each may spend on AI a day (1), which also counts for its owner |
| `CONNECTIONS_DIR` | A folder with definition files like those in `apps/server/connectors/`, shown first in Admin, Connections. One with the same name replaces ours. Optional |
| `TIME_ZONE` | Of automations and backups |
| `MEMORY_FREE_PERCENT` | How much of the server's memory to keep free (15). With less, the environments unused for the longest are turned off. 0 turns this off |
| `IDLE_MINUTES` | When an environment is turned off even with memory to spare (600). Apps go off after 20 minutes, or before if this is less |
| `ENVIRONMENT_CPUS`, `HOME_GB` | The processors that one environment can use at once (2), and what someone's files can take (20) |
| `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `GOOGLE_BACKUP_KEY`, `BACKUP_HOUR` | Where the nightly copies go, and at what hour (3). See [backups](backups.md) |
| `SCREEN_MEMORY_GB` | Memory of an environment with a screen (4). The others have 2 |
| `SMTP_URL`, `EMAIL_FROM` | `smtp://user:password@host:587` and the address that notices come from. Optional |
| `INSTALLERS_DIR` | a folder with the app for people's own computers (`.dmg`, `.exe`, `.deb`…). People without it are offered these. Leave it out for now: the app is not signed, so its installers are paused |
| `PUBLIC_LINKS` | `yes` lets people share with anyone who has the link |

Models, suggested prompts and the announcement are set in Admin. `MODELS` is only what a new setup starts with.

## Optional: a virtual screen

Most people do not need it, and it can take about 1 GB more memory for each person who uses it. An administrator can give someone's assistant
a screen with a browser, an office suite and other programs, in Admin, People. It is off for everyone at first, and team spaces cannot have it.
It needs one more image for each in `ENVIRONMENT_IMAGES`, with the same name and `-screen` at the end. Without them Admin does not show it:

    docker build --build-arg ENVIRONMENT=workspace-env:0.1.18-nightly.20261225.6787-4 -t workspace-env:0.1.18-nightly.20261225.6787-4-screen apps/environment/screen

`--build-arg PROGRAMS="chromium gimp"` changes the programs: any Debian packages with a menu entry. There is one screen for each environment. Chats take turns,
and one that does nothing for a minute loses its turn. The person watches it beside the chat and can take control. That pauses the assistant's tools of the screen,
but it is not a lock: an assistant that runs commands in the same environment could still reach the screen with them.

## Email

In Admin, Chat apps, connect a mailbox made for the assistant. Everyone writes there to their own assistant, and only they get the answer. With Google, turn on
2-step verification in that account and make an app password. Other providers need their IMAP and SMTP servers, and the name with which they sign
the `Authentication-Results` header of what they receive: a message counts only if that server confirmed its sender (DMARC or DKIM). The product reads
the mailbox every few seconds, so no public address is needed.

## Google Chat and ClickUp

Both need `APP_URL` to be a public https address. Only `/channels/` has to be reachable from outside.

Google Chat:

1. In a Google Cloud project, turn on the Google Chat API and make a service account with a JSON key. It needs no roles.
2. In Admin, Chat apps, connect it with that key and copy the address.
3. In the Chat API's configuration choose "HTTP endpoint URL", paste the address, choose it as the authentication audience too, and make the app
   visible to your domain.

ClickUp: make a user for the assistant, create its personal API token, and connect it in Admin. The webhook is created by itself. People
mention that user in a task's comments.

## What the company learns from chats

It works with Google Chat, Slack or both, and nothing about it is in `.env`:

1. In Admin, Connections, set up Google Workspace (with its Google Chat part) or Slack. The form says what to do there.
2. In Settings, Connections, sign in to it.
3. In Admin, Memory, turn on the groups to read. Only open ones that you are in are offered, and all are off at first.

Slack: the app has to be made in the company's own workspace, or Slack allows one request a minute. Answers in a thread that began more than two weeks
before the last reading are not seen.

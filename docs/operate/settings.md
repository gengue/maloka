# Settings

These are the variables of the server. Put them in `.env` and run `docker compose up -d`. How `.env` is read is in [install](install.md#4-write-env).
Models, limits, connections and chat apps are set in **Admin** instead.

"Required" means that Maloka does not start without it. An empty variable counts as not set.

## Basics

| Variable | Default | What it is |
| --- | --- | --- |
| `APP_URL` | `http://localhost:48180` in `compose.yaml` | Maloka's address, exactly as in the browser |
| `APP_SECRET` | Required | At least 32 characters. Encrypts the keys of connections. If it changes, those keys are lost |
| `OPENROUTER_API_KEY` | None | Starts a new installation with OpenRouter. The [provider](../admin/tools.md#model-provider) chosen in **Admin**, **Models** replaces it |
| `MODELS` | None | OpenRouter's models of a new installation, separated by commas, the default first. The list saved in **Admin**, **Models** replaces it |
| `PRODUCT_NAME` | `Maloka` | The product's name. The company's own name and logo are set in [Admin](../admin/knowledge.md#home-screen) |
| `TIME_ZONE` | `UTC` | Of automations, backups and the versions of a shared page, like `Europe/Berlin` |

## Sign-in

| Variable | Default | What it is |
| --- | --- | --- |
| `OIDC_ISSUER` | The demo sign-in | Your provider's address. For Google, `https://accounts.google.com` |
| `OIDC_CLIENT_ID` | `platform` | The application you registered there |
| `OIDC_CLIENT_SECRET` | Required | Its secret |
| `ALLOWED_DOMAINS` | `example.test` | Whose addresses can sign in, separated by commas |
| `OWNER_EMAILS` | Those of `ADMIN_EMAILS` | Always owners. Taking an address out does not take the role away |
| `ADMIN_EMAILS` | `ana@example.test` | Administrators from their next sign-in. The other roles are given in **Admin**, **People** |

## Assistants

| Variable | Default | What it is |
| --- | --- | --- |
| `ENVIRONMENT_IMAGES` | Required | Images of the assistants, separated by commas, the default first. See [update](update.md) |
| `ENVIRONMENT_RUNTIME` | Docker's own | `runsc` to use [gVisor](security.md#before-real-use) |
| `ENVIRONMENT_MEMORY_GB` | `4` | Memory of a Normal assistant, from 2. These three only count until someone changes the sizes in [**Admin**, **Server**](../admin/people.md#sizes) |
| `ENVIRONMENT_CPUS` | `2` | Processors that a Normal assistant can use at once |
| `HOME_GB` | `20` | Space for the files of a Normal assistant. Over it, the assistant waits until some are deleted |
| `MEMORY_FREE_PERCENT` | `15` | Memory of the server to keep free, up to 90. With less, the assistants unused the longest are turned off. `0` turns this off |
| `IDLE_MINUTES` | `600` | An unused assistant is turned off after this, even with memory to spare |

## Apps and sharing

| Variable | Default | What it is |
| --- | --- | --- |
| `APPS_URL` | None, or `http://*.localhost` with Maloka's port on localhost | Addresses of apps, of people's own computers and of T3 Code's desktop and phone apps, like `https://*.maloka.example.com`. See [install](install.md#2-point-the-domains-at-it) |
| `APPS_AT_ONCE` | `20` | Apps that run at the same time, from 2. The one idle the longest makes room |
| `APPS_AI_DAILY_USD` | `1` | What one app can spend on AI a day, in whole dollars. It also counts for its owner. `0` gives none |
| `PUBLIC_LINKS` | Off | `yes` lets people share with anyone who has the link |

Apps are turned off after 20 minutes without use, or after `IDLE_MINUTES` if that is less.

## What assistants know and reach

| Variable | Default | What it is |
| --- | --- | --- |
| `PROFILE_URL` | None | An address that answers in JSON about the person who signs in. `{email}` stands for theirs |
| `PROFILE_TEMPLATE` | Empty | A [Go template](https://pkg.go.dev/text/template) that turns that answer into text, like `Job: {{.job}}`. Without it the text is empty |
| `PROFILE_HEADERS` | None | Headers to send, as a JSON object |
| `PROFILE_BODY` | None | A body to send, where `{email}` works too. With it the request is a POST instead of a GET |
| `CONNECTIONS_DIR` | None | A folder in the container with definitions like those of [`apps/server/connectors`](../../apps/server/connectors). They come first, and one with the same name replaces ours |
| `INSTALLERS_DIR` | None | A folder in the container with [installers of the desktop app](../develop/desktop.md), which people are then offered |
| `TRY_SIDEBARS` | None | Emails, with commas. These people can choose another sidebar with projects, in **Settings**, **For developers**. A trial that will go away |
| `SSL_CERT_DIR` | The usual ones | A folder in the container with more certificate authorities to trust |

## Email that Maloka sends

| Variable | Default | What it is |
| --- | --- | --- |
| `SMTP_URL` | None | `smtp://user:password@smtp.example.com:587`. With a password, the server has to offer STARTTLS. Port 465 does not work. Special characters in the password are written as in any URL |
| `EMAIL_FROM` | Required with `SMTP_URL` | The sender's address |

## Backups

| Variable | Default | What it is |
| --- | --- | --- |
| `RESTIC_REPOSITORY` | None | Where the copies go. Without it there are none. See [backups](backups.md) |
| `RESTIC_PASSWORD` | Required with `RESTIC_REPOSITORY` | Encrypts the copies |
| `GOOGLE_BACKUP_KEY` | None | Key of a Google service account, in base64 |
| `BACKUP_HOUR` | `3` | From 0 to 23, in `TIME_ZONE` |

Variables that begin with `RESTIC_`, `AWS_`, `B2_` or `AZURE_`, and `GOOGLE_PROJECT_ID`, are passed to restic.

## Docker Compose

| Variable | Default | What it is |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | Required | Of the database. Letters and digits only. It counts the first time the database starts |
| `PREFIX` | `workspace` | Begins the name of every container, network and volume. Another one lets a second installation run on the same server |
| `SUBNET` | `213` | The second number of `10.213.0.0/16`, where assistants and apps live |
| `PORT` | `48180` | Maloka's port on the server |
| `ENV_FILE` | `.env` | The file passed to the container. To use another one, also give it to Compose with `--env-file` |
| `DEX_PORT`, `TEST_PASSWORD`, `TEST_PASSWORD_HASH` | `48182`, none, none | Only for the demo sign-in |

`PREFIX` and `SUBNET` [cannot change later](install.md#1-prepare-the-server).

`compose.yaml` sets `DATABASE_URL` and `SHARED_VOLUME` itself. `WEB_DIR` (`/web`) and `SHARED_DIR` (`/shared`) are folders of the image.
`OPENROUTER_URL`, `OPENAI_URL`, `ANTHROPIC_URL`, `GEMINI_URL`, `MODELS_DEV_URL`, `GOOGLE_URL`, `GOOGLE_CHAT_URL`, `GMAIL_URL`, `CLICKUP_URL` and `SLACK_URL` point to those services and are changed only by the tests.

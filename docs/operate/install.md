# Install Maloka

Maloka runs with Docker Compose on one Linux server. `compose.yaml` is a [demo](../../README.md#try-it) with invented people. A real installation uses the same file with your
own settings, your company's sign-in and HTTPS in front.

## A real installation

| | Demo | Real |
| --- | --- | --- |
| Address | `http://localhost:48180`, open only to the server itself | Your domain, over HTTPS, through a reverse proxy |
| Sign-in | `dex`, a container with four invented people | Your company's OpenID Connect provider |
| Who gets in | Addresses of `example.test`; `ana@example.test` is the owner | `ALLOWED_DOMAINS` and `OWNER_EMAILS` |

### 1. Prepare the server

- Use a server for Maloka alone. [Security](security.md) says why. If you tried the demo on it, remove the demo and its `.env` first.
- Docker 28 or later, and Docker Compose 2.24.4 or later. x86-64 or arm64.
- Memory: Maloka counts about 600 MB for each assistant that is on, and lets each use more while it works: 4 GB for a Normal one. When memory runs short it turns off the ones nobody uses.
- Disk: 3.1 GB for the image of an assistant, and up to 20 GB for the files of each Normal assistant and 50 GB for those of a Power one ([sizes](../admin/people.md#sizes)).
- The network `10.213.0.0/16` has to be free. If your network uses it, choose another `SUBNET` now.
- `PREFIX` and `SUBNET` cannot change once people have signed in: their files and networks carry them.

### 2. Point the domains at it

Maloka needs one name, like `maloka.example.com`. The apps that people make, their own computers from other devices, and T3 Code's desktop and phone apps
need a wildcard name too, like `*.maloka.example.com`. Without it all three are missing.

The wildcard must not cover Maloka's own name: with `*.example.com` and Maloka at `maloka.example.com`, Maloka is unreachable.

### 3. Register Maloka with your sign-in provider

Create a web application (a confidential client) with the redirect address `https://maloka.example.com/callback`. The provider's ID token has to
carry `email` and `email_verified: true`. Without them people get "No access."

### 4. Write `.env`

Run `scripts/setup.sh`. It creates the secrets, and does not need `htpasswd` for this. Then delete `TEST_PASSWORD`, `TEST_PASSWORD_HASH` and
`OIDC_CLIENT_SECRET`, and add:

    APP_URL=https://maloka.example.com
    APPS_URL=https://*.maloka.example.com
    OIDC_ISSUER=https://accounts.google.com
    OIDC_CLIENT_ID=...
    OIDC_CLIENT_SECRET=...
    ALLOWED_DOMAINS=example.com
    OWNER_EMAILS=ana@example.com
    TIME_ZONE=Europe/Berlin

Compose reads `.env` to fill in `compose.yaml`, and also passes the whole file to Maloka's container. Any variable of [settings](settings.md) can
go there. Put values that contain `$` in single quotes. Keep a copy of the file away from the server.

### 5. Take out the demo sign-in

Create `compose.override.yaml` beside `compose.yaml`. Docker Compose reads it by itself:

    services:
      platform:
        depends_on: !override [postgres]
      dex:
        profiles: [demo]

Folders that Maloka has to read, such as `CONNECTIONS_DIR`, are also mounted here, under `volumes` of `platform`.

### 6. Put a proxy with HTTPS in front

Maloka listens on `127.0.0.1:48180` and does not serve HTTPS. With [Caddy](https://caddyserver.com) installed on the same server:

    maloka.example.com {
        encode zstd gzip
        reverse_proxy 127.0.0.1:48180
    }

    *.maloka.example.com {
        tls /etc/caddy/apps.pem /etc/caddy/apps.key
        reverse_proxy 127.0.0.1:48180
    }

The second block uses a wildcard certificate that you provide. Caddy gets one by itself only with the module of your DNS provider.

The `encode` line compresses what Maloka sends. If your installation is older, add that line, only to the first block.

Another proxy has to:

- Pass the `Host` and `Origin` headers unchanged. Maloka recognizes apps by their name. It does not read `X-Forwarded` headers.
- Pass WebSockets.
- Send answers on as they arrive, without collecting them first.
- Wait at least 15 minutes for an answer. A call to a model can take that long.
- Accept uploads of 300 MB, and keep their `Content-Length`.

A proxy in a container cannot reach `127.0.0.1` of the server. Connect it to the network `workspace_main` and use `platform:8080`.

### 7. Start it

    scripts/images.sh
    docker compose up -d --build
    curl -f http://127.0.0.1:48180/healthz

Sign in with an address of `OWNER_EMAILS`: it is an owner from the first time. In **Admin**, **Models**, choose the [model provider](../admin/tools.md#model-provider), or leave it at each person's own account.
Open a chat and ask something. Then set up [backups](backups.md) and go
through the [checklist](security.md#before-real-use).

## The screen image

An assistant can have a virtual screen with a browser and office programs. It needs one more image, 1.7 GB larger than the assistant's:

    scripts/images.sh screen

It has the same name with `-screen` at the end. Do not add it to `ENVIRONMENT_IMAGES`. Each version listed there needs its own. An administrator then
[turns the screen on for a person](../admin/tools.md). To choose the programs, use Debian packages that have a menu entry:

    image=$(scripts/version.sh image)
    docker build --build-arg ENVIRONMENT=$image --build-arg PROGRAMS="chromium gimp" -t $image-screen apps/environment/screen

## When an assistant does not start

"Everything is in use right now" means that less than 5% of the memory is free and nothing else can be turned off. For "Your environment did not start"
the reason is in the log:

    docker compose logs platform          # look for "environment 12: ..."
    docker logs workspace-env-12          # the assistant's own log, with that number

| The log says | Do this |
| --- | --- |
| `No such image` | Build the image that `ENVIRONMENT_IMAGES` names, on this server. Maloka does not download it |
| `Pool overlaps with other one` | Another network uses the same addresses. Remove it, or choose another `SUBNET` if nobody has signed in yet |
| `unknown or invalid runtime name` | Install gVisor, or take out `ENVIRONMENT_RUNTIME` |
| `went off while starting` | Read the assistant's own log |
| `did not answer in time` | It took more than 90 seconds. Look at the server's memory and disk in **Admin**, **Server** |
| `no addresses left` | The [limit of accounts](security.md#known-limits) is reached |

# Desktop app

A window on the company's Maloka, with T3 Code's server and OpenCode beside it for work on the person's own computer. It is packed with
[electron-builder](https://www.electron.build) from Electron, T3 Code's own server release and OpenCode's npm package, all as they are
published. T3 Code's and OpenCode's versions are those of `compose.yaml` and `apps/environment/Dockerfile`.

People reach their own devices with T3 Code's SSH package, which it does not publish. `parts.ts` makes `.run/ssh.cjs` from T3 Code's source of that
version and `ssh.ts`, and runs it in the app's main process. It uses the `ssh` program of the computer. Signing in with a password was tried only on macOS.

| System | Installer | Notes |
| --- | --- | --- |
| macOS, Apple silicon | `Maloka-arm64.dmg` | T3 Code publishes no server for Macs with Intel |
| Windows, x64 | `Maloka-x64.exe` | Installs for one person, without administrator rights |
| Linux, x64 | `Maloka-amd64.deb`, `Maloka-x86_64.AppImage` | |

The first time, the app asks for the company's address. It accepts only a Maloka, and only with https unless it is on the same computer.

The page hands the app the catalog as texts. For the other files of a skill (`catalog_attached.go`) it gets their hashes, and asks the server once for each. Version 0.5.1 and
older do not know them and work without those files.

New chats start with **Ask when unsure**. What the person chooses in Settings stays when the app opens again; version 0.6.0 and older go back to the default.
Those of **Admin**, **Chats** that are not locked come apart, as `defaults`, and stay too. Older versions do not know them.

A chat can have a window of its own (`popouts` in `preload.cjs`). T3 Code's web draws it from the main window, so it closes with that one.

## Use it from other devices

`line.ts` makes this work without opening a port on the computer:

1. Signing in gives the app a key of its own, which the server keeps only as a hash. It ends 30 days after its last use. The app keeps it with the safe storage of
   the system. Where there is none, and on a Mac without a signed app, it forgets the key when it closes and the person signs in again.
2. With the key, the app gets a session for its window (`POST /desktop/renew`).
3. When the person allows it, the app opens a WebSocket to `/desktop/link` and keeps it. It stays on without its window, with an icon in the bar of the system.
4. For each connection that somebody opens to this computer, the server asks on that line, and the app opens one more WebSocket that carries it to T3 Code. T3 Code listens only on
   the computer itself.
5. A browser reaches it at an address under `APPS_URL` that only works for one session of its owner. To enter, T3 Code gives a code that works once. It cannot let others in or
   change T3 Code itself.

Signing out, turning it off, removing the person or the switch of the company cuts what is open and refuses what comes after (`computers.go`).

## Make an installer

Each is made on its own system:

    cd apps/desktop
    npm ci
    npm run pack     # leaves it in dist
    npm run check    # opens the app that was packed and starts T3 Code in it

On Arch Linux the `.deb` needs `libxcrypt-compat`.

These variables change what is made:

| Variable | What it does |
| --- | --- |
| `MALOKA_URL` | The app opens this company and does not ask |
| `MALOKA_UPDATES` | An https folder where the app looks for new versions, when it opens and every four hours, or with **Check for updates…** in its menu. Once one is there, **Restart to update** appears in the sidebar. Otherwise it installs when the app closes |

The **Desktop** workflow in GitHub Actions makes and tries all of them. Start it by hand. It publishes nothing: the installers stay with the
run for three days.

## Offer it

Put the installers in the folder of [`INSTALLERS_DIR`](../operate/settings.md). People see them at `/get`, and from **Add a computer** in a new chat.

For updates, put everything from `dist` that starts with `Maloka-` or ends in `.yml` in the folder of `MALOKA_UPDATES`. On a Mac they need a signed app.

## Sign it

Without a signature, macOS and Windows warn or refuse to open the app. The workflow signs when you mark **Sign them**. Its secrets go in an
environment of the repository named `signing`, which should allow only the branch `main` and ask for your approval. The
signed installers wait in a draft release, and nobody else sees them until you publish it.

| System | Secrets | From |
| --- | --- | --- |
| macOS | `MAC_CERTIFICATE`, `MAC_CERTIFICATE_PASSWORD` | A "Developer ID Application" certificate, exported as `.p12` and written in base64 |
| macOS | `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | A key of App Store Connect, the text of its `.p8`, for notarizing |
| Windows | `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | An application in Microsoft Entra that may sign |
| Windows | `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`, `AZURE_SIGNING_PUBLISHER` | Azure Artifact Signing. The publisher is the name on the certificate |

People see the name on the certificate.

On your own Mac, `CSC_NAME` can name a certificate of your keychain instead of `CSC_LINK`: the name without "Developer ID Application: ", or
the team's ID. `APPLE_API_KEY` is then the path of the `.p8`. A build never uses a certificate that you did not give or name.

Linux has no such signature.

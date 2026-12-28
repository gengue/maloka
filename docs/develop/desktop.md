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
| `MALOKA_UPDATES` | An https folder where the app looks for new versions, when it opens and every four hours. They install themselves when it closes |

The **Desktop** workflow in GitHub Actions makes and tries all of them. Start it by hand. It publishes nothing: the installers stay with the
run for three days.

## Offer it

Put the installers in the folder of [`INSTALLERS_DIR`](../operate/settings.md). People see them under **This computer** in a new chat.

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

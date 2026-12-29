# Your company's own programs

A program is a command-line tool of your company, uploaded with a skill that tells the assistant how to use it. Everyone gets it, or one team, and assistants can use it in a moment.
Preparing the files needs someone who programs. Uploading them does not.

In **Admin**, **Programs**, choose **Upload program** and pick a zip, or the files themselves. Fill in what the form asks, choose **Who gets it?**, and add it.

| File | What it is |
| --- | --- |
| The program | For Linux, on the processor of the server: one file for each, like `tide-linux-amd64` and `tide-linux-arm64`. Or a script that starts with `#!`. A program made for another Linux system may miss libraries; one without dependencies always works |
| `SKILL.md` | When to use the program and how, with a `name` and a `description` at the top. Other files in its folder come too |
| `program.yaml` | Optional. Answers what the form would ask, and says how people sign in |

An upload can have up to 300 MB. Never put secrets in these files: everyone who has the program can read them.

**New version** replaces all the files. People stay connected, unless you are asked to confirm that they have to connect again.

## Automatic updates

A program can update from a link to its zip. Choose **From an address** for a new program, or **Updates** for one that is already there. The address starts with `https://` and always has the newest version, like
`https://example.com/latest/program.zip`. If you give a key, it is sent as `Authorization: Bearer …`, and only to that address.

The server looks there every hour, or at once with **Update now**. A new file reaches everyone who has the program at the same time.

If the download fails or something in the file is wrong, the current version stays, the list says why, and the server tries again an hour later. Some changes always need you:

| The new version | What to do |
| --- | --- |
| Sends its key to other addresses | Upload it with **New version** |
| Has other environments, asks for other `scopes`, or exchanges the sign-in at another address | Upload it with **New version**. People connect again |
| Signs people in somewhere else, or not at all, or ends sign-ins (`revoke`) at another host | Remove the program and add it again |

The server does not notice a version that arrives well but does not work. Upload the earlier one with **New version**: it stays until there is another file at the address.

Whoever can change the file at that address decides what runs in everyone's environment. Keep it where only your releases can write.

## The key of a program

The rest of this page is for whoever prepares the files.

A program that needs a key reads it from a variable. The variable has a stand-in, and the server changes it for the real key when a request leaves for one of the addresses in `hosts`. So the program has to send
the key in a header, as it is, and cannot read what is in it.

Each address is https and counts from its path on: `https://api.example.com/v1` gets the key in `/v1` and `/v1/…`, but not in `/admin`.

```yaml
name: Tide tables
about: Look up tides and change them
command: tide                 # the name of the file unless you say it
sign-in: account              # open, company, key, account or shared
env: TIDE_TOKEN
hosts:
  - https://api.example.com/v1
settings:                     # variables it always runs with. No secrets
  TIDE_REGION: north
oauth:
  authorize: https://accounts.google.com/o/oauth2/v2/auth
  token: https://oauth2.googleapis.com/token
  scopes: [openid, email]
  # Only if your system gives its own key to whoever signed in with the other account.
  exchange:
    address: https://auth.example.com/google     # is sent {"access_token": "…"}
    renew: https://auth.example.com/refresh      # is sent {"refresh_token": "…"}
    key: token                                   # where the key is in both answers. A new "refresh_token" is kept too
```

The values of `sign-in` are the choices explained in [tools](tools.md#something-else). `account` and `shared` need a `program.yaml`, because only it can say where people sign in.

With `account`, each person connects once in **Marketplace** or in **Settings**, **Connections**. You create a client where they sign in, with the redirect address that the form shows (`APP_URL` + `/connected`), and write
its ID and secret in the form.

With a `program.yaml`, the form does not ask for the variable or the addresses. It shows the addresses under **Where people's keys go**.

## Staging and production

One program can work in several environments. The top of `program.yaml` is the usual one. Up to five more have a name each:

```yaml
environments:
  - name: Staging
    hosts: [https://api.staging.example.com/v1]
    settings:
      TIDE_REGION: test
    exchange:                 # needed here and in oauth: each environment gives its own key
      address: https://auth.staging.example.com/google
      renew: https://auth.staging.example.com/refresh
      key: token
```

- An environment takes nothing from the top, so that what is meant for one never reaches the other by mistake. Write all its settings.
- Only programs that people sign in to, with an `exchange`, can have environments. All of them use the same client.
- Each has its own command, `tide` and `tide-staging`, and its own key, which only goes to its addresses.
- People connect once, and are connected in every environment that knows them. To keep someone out of one, do it in your own system.
- The assistant uses the first unless asked for another, and is told to say which one an answer is from.
- Scripts in the skill that run the program have to take the command as a parameter. Say so in `SKILL.md`.

To add, remove or change an environment, use **New version**. The client is kept, so there is no secret to copy, and people connect again where something changed.

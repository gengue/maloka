# Your company's own programs

In Admin, Programs, upload a command-line program with the skill that explains it. It is in everyone's environment, or in those of one team, in a moment: no
image is built and nothing starts again.

Pick a zip or the files themselves:

| File | |
| --- | --- |
| The program | For Linux, on the processor of the server (one file for each, like `tide-linux-amd64` and `tide-linux-arm64`), or a script that starts with `#!`. A program made for other Linux systems may miss libraries: one without dependencies always works |
| `SKILL.md` | When to use it and how, with a `name` and a `description` at the top. Other files in its folder come too |
| `program.yaml` | Optional. What the form would ask, and how people sign in |

Files cannot have secrets in them: everyone who has the program can read it. "New version" replaces all of it, and people stay connected.

## Updates by itself

"From an address" adds a program from a link to its zip, and "Updates" sets one for a program that is there. It starts with https and always has the newest
version, like `https://example.com/latest/program.zip`. If a key is needed, it is sent as `Authorization: Bearer …`, and only to that address.

The server looks there every hour, or at once with "Update now". There is one copy of each program for everyone, so no script is needed: when a
new file is there, everyone has it at once, and new people start with it. People stay connected.

If the download fails, or the file has something wrong, the version there is stays and the list says why. The server tries again an hour later. These need an administrator:

- The new version sends its key to other addresses: upload it by hand.
- It has other environments, or exchanges the sign-in elsewhere: upload it by hand. The client is kept, and people connect again.
- People sign in somewhere else, or not at all: remove the program and add it again.

A version that arrives well but does not work is not noticed. Upload the one before with "New version": it stays until there is another file at the address.
Whoever can change that file decides what runs in everyone's environment, so keep it where only your releases can write.

## Its key

A program that needs a key reads it from a variable. There it finds a stand-in, which is changed for the person's key on the way out, and only at the addresses
in `hosts`, each from its path on: `https://api.example.com/v1` gets it in `/v1` and `/v1/…`, but not in `/admin`. So the program has to send the key in a
header, as it is, and cannot read what is in it. Addresses are https.

    name: Tide tables
    about: Look up tides and change them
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
      # Only if the system gives its own key to whoever signed in with the other account.
      exchange:
        address: https://auth.example.com/google     # is sent {"access_token": "…"}
        renew: https://auth.example.com/refresh      # is sent {"refresh_token": "…"}
        key: token                                   # where the key is in both answers. A new "refresh_token" is kept too

With `account` each person connects once in Marketplace, Connections. The administrator adds the client's ID and secret in the form; its redirect address is
`APP_URL` + `/connected`.

With a `program.yaml`, the form does not ask for the variable or the addresses. It shows them under "Where people's keys go".

## Staging and production

One program can work in several environments. The top of `program.yaml` is the usual one, and each of the others has a name:

    environments:
      - name: Staging
        hosts: [https://api.staging.example.com/v1]
        settings:
          TIDE_REGION: test
        exchange:                 # needed here and in oauth: each environment gives its own key
          address: https://auth.staging.example.com/google
          renew: https://auth.staging.example.com/refresh
          key: token

It takes nothing from the top, so what is meant for one never reaches the other by an oversight: say all its settings. Only programs that people sign in to can have
environments, and all of them use the same client.

Each has its own command, `tide` and `tide-staging`, and its own key, which only goes to its addresses. People connect once, and are connected wherever the system knows them.
The assistant uses the first unless asked for another, and is told to say which one an answer is from. Someone who should not use one of them has to be kept out by the system itself.

Files of the skill that run the program, like a script, have to take the command to use. Say so in `SKILL.md`.

To add, take away or change an environment, use "New version". The sign-in client is kept, so there is no secret to copy, and people connect again where it changed.
An update by address never does this.

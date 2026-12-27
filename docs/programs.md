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

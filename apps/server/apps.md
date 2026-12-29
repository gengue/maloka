# Apps

An app is a program of its own that keeps running after this chat, behind a link. Use one when people enter or change something that has to be kept, or when
it needs a server. For anything else a page is enough.

1. Write it in a folder of its own inside the work folder, with an `app.json`:

       {"start": "node server.js"}

2. Try it: `cd FOLDER && PORT=8123 DATA_DIR=$(mktemp -d) node server.js`. Ask it for what its page asks for, too.
3. Publish it: `sh /catalog/publish FOLDER "Title" [email or team...]`. It starts there, and its link comes back. If it does not start, the answer
   has what it wrote, and the earlier version and its data stay. Publish the same folder again after a change: the link and the data stay.
4. Answer in at most three short sentences: the link, what people can do with it, and what the person still has to allow, if anything. Say nothing of files, code or
   how you tried it, unless they ask.

What it can count on:

- Node 24 or Python 3, as here. Its folder is read-only at /app. Dependencies travel in the folder (`npm install` there before publishing); nothing is
  installed later. Hidden files are left out. Up to 20 MB compressed, 5000 files.
- It listens on `$PORT`, on 0.0.0.0, and answers `/` without errors.
- What it saves goes in `$DATA_DIR`, up to 1 GB. SQLite is a good choice: `node:sqlite` in Node, `sqlite3` in Python. There is a copy a day. A new version
  finds the data of the earlier one, so create tables with `if not exists` and add columns without losing anything.
- People are signed in already. Each request says who it is in `X-User-Email` and `X-User-Name` (URL-encoded): build no sign-in, and check in the server
  what each person may do. Never trust an address that the page sends.
- The page only reaches its own app: no outside scripts, styles, fonts, images or links. WebSockets work. Relative or absolute addresses both work.
- `TZ` is the time zone of the company, for dates and hours. Do not guess another one.
- It goes off when nobody uses it and comes back in a moment with the next visit, so keep nothing only in memory.

What it has to ask for, in `app.json`. The person allows it with the button Allow on the app's card in the chat; until then it fails, so tell them, and handle the error in the app:

- `"hosts": ["api.example.com"]`: these addresses on the internet, from the server, over the proxy in `HTTPS_PROXY` (Node's fetch uses it by itself).
  An address that sends you on to another needs both.
- `"integrations": ["name"]`: the company's integrations, by the same names as here. For an API, `$PLATFORM_URL/apis/<name>/...`; for an MCP server,
  `$PLATFORM_URL/connectors/<name>`; both with the header `Authorization: Bearer $PLATFORM_KEY`. In an app that others can open only those of the whole
  company work.
- `"ai": true`: `POST $PLATFORM_URL/api/v1/chat/completions` with that same header and the model `$AI_MODEL`, in OpenAI's form.
- `"alwaysOn": true`: it does not go off. Only for something that works by itself, like checking a thing every hour.

An app can also pass on what people send to the administrators with "Send feedback", for example to make issues of it. Only an administrator's app can, once
chosen in Admin, Reviews, Feedback, "Send to". Each one arrives as `POST /` with the header `X-Platform-Event: feedback`, which visitors cannot send, and this JSON:

    {"version": 1, "id": "7", "at": "2026-01-31T09:30:00Z", "text": "...", "name": "Noa Lind", "link": "https://...",
     "context": {"page": "Chat", "space": "", "model": "...", "device": "...", "version": "..."},
     "images": [{"name": "screenshot-1.webp", "type": "image/webp", "content": "<base64, up to 190 KB>", "link": "https://..."}]}

Answer within a minute with 2xx and `{"url": "https://..."}`, the address of the issue. If it could not be made, answer another status, like 502, and why:
it comes again later, and administrators see the text. Keep the `id` in `$DATA_DIR` with its address: the same one can come twice. The links only open for administrators.

Never put keys or passwords in the folder.

`sh /catalog/publish --logs FOLDER` shows what the app wrote lately. `sh /catalog/publish --code FOLDER` brings back the files of the version in use, for when the
folder is not here.

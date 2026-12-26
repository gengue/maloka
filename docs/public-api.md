# Public API

curl APP_URL/v1/messages -H "Authorization: Bearer ws_..." -d '{"text": "Summarize this: ..."}'
    {"chat": "6f1c...", "status": "done", "answer": "..."}

- `chat` in a later request goes on in the same chat. `bot` starts a new one with a bot that is installed.
- After a minute without an answer the status is 202 and `working`. Ask `GET /v1/chats/<chat>` until it is `done` or `failed`.
- Files go first and are named in the message: `curl -T report.pdf APP_URL/v1/files/inbox/report.pdf -H "Authorization: ..."`. `GET /v1/files`
  lists the assistant's files, the newest first, and `GET /v1/files/<path>` downloads one.
- A key sends messages, reads their answers, and reads and writes the account's files. It spends from its account's limits.

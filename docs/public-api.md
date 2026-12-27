# Public API

Make a key in Settings, API keys. It is for one account, a person's or a team space's, and spends from that account's limits.

## The assistant

    curl APP_URL/v1/messages -H "Authorization: Bearer ws_..." -d '{"text": "Summarize this: ..."}'
    {"chat": "6f1c...", "status": "done", "answer": "...", "link": "https://..."}

- `chat` in a later request goes on in the same chat, with that chat's model. A chat that uses someone's own subscription only goes on in the app.
- `bot` starts a new chat with a bot that is installed. `GET /v1/bots` lists them.
- After a minute without an answer the status is 202 and `working`. Ask `GET /v1/chats/<chat>` until it is `done` or `failed`.
  `POST /v1/chats/<chat>/stop` stops it.
- With an `Idempotency-Key` header, a message sent again is the same message and gets the same answer.
- Files go first and are named in the message: `curl -T report.pdf APP_URL/v1/files/inbox/report.pdf -H "Authorization: ..."`. `GET /v1/files`
  lists the assistant's files, the newest first, and `GET /v1/files/<path>` downloads one.

## The models

Tools made for OpenAI work with `APP_URL/v1` as the address and the key. `GET /v1/models` lists what the account may use: the models in Admin, Models.

| | |
| --- | --- |
| `POST /v1/chat/completions` | Text, also with pictures, sound or PDF in the question |
| `POST /v1/images` or `/v1/images/generations` | Pictures |
| `POST /v1/embeddings` | Embeddings |
| `POST /v1/rerank` | Putting results in order |

Requests and answers are [OpenRouter's](https://openrouter.ai/docs). A limit is checked before each call, so the last one can go over it.

# API

With an API key, a program can send messages to an assistant, read and write its files, and call the company's models. Other systems can
also start work by calling a [webhook](#webhooks), without a key.

The examples use these two variables:

```sh
MALOKA=https://maloka.example.com   # the address where you open Maloka
KEY=ws_...
```

## Keys

A key belongs to one account: a person's or a team space's. It uses that account's assistant, files, models and spending limits.

- **Your own**: in the menu behind your name, **Settings**, **For developers**. In the advanced view: **Company**, **My account**,
  **For developers**.
- **A team space's**: switch to the space, then **Team settings**, **API keys**. You need the role **Can chat and edit** or **Owner**.

Write what it is for and press **Create key**. The key is shown once. An account can have 20.

Send it with every request as `Authorization: Bearer ws_...`. It stops working when someone deletes it, when its account is disabled, or when
the person who made it is disabled or can no longer chat in the team space.

Call the API from a server, not from a web page: requests from pages of other sites are refused, and the key would be visible there.

## Assistant

The assistant is turned on if it is off, which takes some seconds. It works without asking for approval.

### POST /v1/messages

| Field | |
| --- | --- |
| `text` | Required. Up to 200,000 bytes |
| `chat` | The id of a chat to go on in. Without it, a new chat starts, with the first model that the account may use |
| `bot` | The name of a bot from `GET /v1/bots`, for a new chat. Not together with `chat` |

Unknown fields are refused.

```sh
curl "$MALOKA/v1/messages" -H "Authorization: Bearer $KEY" \
  -H "Idempotency-Key: order-7" -d '{"text": "Say hello in French."}'
```

```json
{"chat": "6f1c2a9e-0b7d-4c35-9e21-5d8a7f3b1c60", "status": "done", "answer": "Bonjour !", "link": "https://maloka.example.com/..."}
```

| HTTP | `status` | Meaning |
| --- | --- | --- |
| 200 | `done` | `answer` has the text. If the assistant needs to ask something, `answer` is its question: reply in the same `chat` |
| 200 | `failed` | The assistant could not finish, and `answer` says why. Check `status`, not only the HTTP code |
| 202 | `working` | There was no answer in 60 seconds. The work goes on: ask `GET /v1/chats/{id}` |

`link` opens the chat in the app. It can be missing.

**Idempotency-Key** is optional, up to 200 bytes. When you repeat a request with the same key and the same `chat` or `bot`, the message is not sent twice:
its new `text` is ignored, and you get the answer to the first one, also if that one failed. Use the same key to repeat a request that got no answer, and a new
one to try again after `failed`. Keys are counted for each account, not for each API key.

A chat that uses someone's own subscription only goes on in the app: a message to it answers 200 with `failed`.

### GET /v1/chats/{id}

Answers 200 with the same fields as `POST /v1/messages`, at once. `status` and `answer` are about the last message of the chat, whoever
sent it. While it is `working`, `answer` is empty.

```sh
curl "$MALOKA/v1/chats/6f1c2a9e-0b7d-4c35-9e21-5d8a7f3b1c60" -H "Authorization: Bearer $KEY"
```

```json
{"chat": "6f1c2a9e-0b7d-4c35-9e21-5d8a7f3b1c60", "status": "working", "answer": "", "link": "https://maloka.example.com/..."}
```

- Archived and deleted chats answer 404. If you get 404 for the chat of a 202, the message did not reach it: send it again with the same
  `Idempotency-Key`.
- If the assistant asks something after the 60 seconds, its work is interrupted and `status` is `failed`. The question is in the chat.

### POST /v1/chats/{id}/stop

Stops the work in a chat, with the jobs it gave to bots. It has no body and answers 204.

```sh
curl -i -X POST "$MALOKA/v1/chats/6f1c2a9e-0b7d-4c35-9e21-5d8a7f3b1c60/stop" -H "Authorization: Bearer $KEY"
```

### GET /v1/bots

```sh
curl "$MALOKA/v1/bots" -H "Authorization: Bearer $KEY"
```

```json
[{"bot": "minutes", "title": "Minutes", "description": "Writes the minutes of a meeting"}]
```

These are the bots that the account has added or was given. Without any, the answer is `[]`.

## Files

These routes read and write the assistant's work folder. To give the assistant a file, upload it first and name its path in the message.

A path has up to 300 bytes. No part of it can start with a dot, and it cannot have backslashes or line breaks. Percent-encode spaces and other
special characters.

### GET /v1/files

```sh
curl "$MALOKA/v1/files" -H "Authorization: Bearer $KEY"
```

```json
[{"path": "inbox/report.pdf", "size": 48213, "modified": "2026-01-15T09:30:00Z"}]
```

The newest 5,000 files, the newest first; `size` is in bytes. There are no further pages. Hidden files and `node_modules` are left out.

### GET /v1/files/{path}

```sh
curl "$MALOKA/v1/files/inbox/report.pdf" -H "Authorization: Bearer $KEY" -o report.pdf
```

Answers 200 with the content, as `application/octet-stream`. A folder answers 404.

### PUT /v1/files/{path}

```sh
curl -T report.pdf "$MALOKA/v1/files/inbox/report.pdf" -H "Authorization: Bearer $KEY"
```

```json
"inbox/report.pdf"
```

The body is the file itself, up to 200 MiB. `Content-Length` is required: without it the answer is 413. Missing folders are made, and a file
with the same name is replaced. The answer is 200 in both cases.

## Errors of the assistant and files

```json
{"error": "This key is not valid."}
```

| HTTP | When |
| --- | --- |
| 400 | The body is not valid JSON, has an unknown field or is over 4 MiB; `text` is empty or too long; `chat` is not an id, or comes with `bot`; `Idempotency-Key` is too long; or the path of the file is not valid |
| 401 | The key is missing or not valid |
| 404 | The chat, the bot or the file is not there. Paths and methods that are not on this page also answer 404, without this body |
| 413 | The file is over 200 MiB, or has no `Content-Length` |
| 500 | Something failed. Try again |
| 502 | The assistant did not start or did not answer. Try again |
| 503 | The assistant cannot be turned on now: there is no memory free, its server does not answer, or it is moving to another one. Try again in a few minutes. `POST /v1/messages` answers 502 for this |

A spending limit is not an HTTP error here: the assistant fails, and `status` is `failed`.

## Models

These routes call a model of the company's [provider](../admin/tools.md#model-provider) without the assistant. They have the form that OpenAI made common, so its libraries work with
`$MALOKA/v1` as the address. The fields that a request can have are the provider's:

| Provider | Routes | Fields |
| --- | --- | --- |
| OpenRouter | All | Linked in each route below |
| OpenAI | Chat and embeddings | [OpenAI](https://platform.openai.com/docs/api-reference/chat) |
| Gemini | Chat and embeddings | [Compatibility with OpenAI](https://ai.google.dev/gemini-api/docs/openai) |
| Anthropic | Chat | [Compatibility with OpenAI](https://platform.claude.com/docs/en/api/openai-sdk) |
| Another address | Chat | Its own |
| Nobody | None | |

Maloka reads `model` and passes on the rest, except fields that name other models. With OpenAI, Anthropic and Gemini only the usual fields
go on: not those that change the price or use something stored there. Files stored there and tools that run there are refused, and so is sound in a chat with Gemini.

- The account's models are those in **Admin**, **Models**, less those that its teams may not use. Models for pictures, embeddings and
  reranking are there only if an administrator added them.
- A request can have up to 32 MiB and take up to 15 minutes. It goes on, and is paid for, also if you close the connection.
- A spending limit is checked before each call, so the last one can go over it.

### GET /v1/models

```sh
curl "$MALOKA/v1/models" -H "Authorization: Bearer $KEY"
```

```json
{"data": [{"id": "deepseek/deepseek-v4.1-flash", "name": "...", "context_length": 128000, "pricing": {"prompt": "...", "completion": "..."}}]}
```

This is OpenRouter's answer, with [its fields](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties). With the others, a model has `id`, `object` and `name`. Use its `id` as
`model` in the other routes. The models in the examples below may not be in your list.

### POST /v1/chat/completions

```sh
curl "$MALOKA/v1/chat/completions" -H "Authorization: Bearer $KEY" \
  -d '{"model": "deepseek/deepseek-v4.1-flash", "messages": [{"role": "user", "content": "Say hello."}]}'
```

```json
{"choices": [{"index": 0, "message": {"role": "assistant", "content": "Hello!"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "cost": 0.00001}}
```

With `"stream": true` the answer comes in parts, as server-sent events. [All fields](https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion).

### POST /v1/images and POST /v1/images/generations

Both do the same. The second is the path that OpenAI's libraries use.

```sh
curl "$MALOKA/v1/images" -H "Authorization: Bearer $KEY" \
  -d '{"model": "bytedance-seed/seedream-4.5", "prompt": "A lighthouse at night"}' | jq -r '.data[0].b64_json' | base64 -d > lighthouse.png
```

```json
{"created": 1768469400, "data": [{"b64_json": "..."}], "usage": {"cost": 0.04}}
```

[All fields](https://openrouter.ai/docs/api/api-reference/images/generate-an-image).

### POST /v1/embeddings

```sh
curl "$MALOKA/v1/embeddings" -H "Authorization: Bearer $KEY" \
  -d '{"model": "qwen/qwen3-embedding-8b", "input": ["First text", "Second text"]}'
```

```json
{"data": [{"index": 0, "embedding": [0.012, -0.034]}, {"index": 1, "embedding": [0.027, 0.008]}], "usage": {"prompt_tokens": 5}}
```

[All fields](https://openrouter.ai/docs/api/api-reference/embeddings/submit-an-embedding-request).

### POST /v1/rerank

```sh
curl "$MALOKA/v1/rerank" -H "Authorization: Bearer $KEY" \
  -d '{"model": "cohere/rerank-v3.5", "query": "tide", "documents": ["A crane", "The tide table"]}'
```

```json
{"results": [{"index": 1, "relevance_score": 0.9, "document": {"text": "The tide table"}}, {"index": 0, "relevance_score": 0.1, "document": {"text": "A crane"}}], "usage": {"search_units": 1}}
```

[All fields](https://openrouter.ai/docs/api/api-reference/rerank/submit-a-rerank-request).

## Errors of the models

```json
{"error": {"code": 403, "message": "This model is not allowed"}}
```

| HTTP | When |
| --- | --- |
| 400 | The body is not a JSON object with a `model`, or asks for a tool or a file of the provider |
| 401 | The key is missing or not valid |
| 402 | A spending limit is reached |
| 403 | The account may not use this model |
| 413 | The request is over 32 MiB |
| 500 | Something failed. Try again |
| 404 | The provider does not have this route |
| 502 | The provider does not answer, or the price of the model is not known |

Errors of the provider pass through with its own status and body.

## Webhooks

A webhook is an address that another system calls to give the assistant a task. Make one in **Automations**, **Start from another app**,
**Set up**: write a **Name** and **What should the assistant do?**, and press **Create**. The **Address** and the **Secret** are shown once. In a
team space, the space's assistant does the work.

### POST /hooks/{address}

The body can be anything up to 256 KiB. Each call starts a new chat with your instructions and the body, which the assistant is told to
treat as data and not as instructions. The caller gets no answer from the assistant.

A call has to prove that it knows the secret, in one of these ways:

| Headers | How | What identifies a delivery |
| --- | --- | --- |
| `Webhook-Id`, `Webhook-Timestamp`, `Webhook-Signature` | [Standard Webhooks](https://www.standardwebhooks.com). The time can be off by 5 minutes at most | `Webhook-Id` |
| `X-Hub-Signature-256` | As GitHub does: `sha256=` and the HMAC-SHA256 of the body in hexadecimal. The key is the whole secret, with `whsec_` | The body |
| `X-Gitlab-Token` | As GitLab does: the secret itself | `Idempotency-Key`, else `Webhook-Id`, else the body |

A delivery that arrives again is answered with 202 and not done again. If it never reached the assistant, it is tried once more. If the assistant
started and failed, send it as a new delivery. Where the body identifies it, two calls with the same
body are one delivery: put something in it that changes, such as an order number.

```sh
HOOK=https://maloka.example.com/hooks/...
SECRET=whsec_...
body='{"order": 7}'
signature=$(printf %s "$body" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')
curl -i "$HOOK" -H "X-Hub-Signature-256: sha256=$signature" --data-binary "$body"
```

The answers have no body:

| HTTP | When |
| --- | --- |
| 202 | Accepted. The work starts now, and goes on after a restart of the server |
| 401 | The secret or the signature is wrong, or the time is off |
| 404 | There is no such webhook, or whoever made it may no longer use the account |
| 413 | The body is over 256 KiB |
| 429 | There were 60 deliveries in the last hour. `Retry-After` is 3600 seconds |
| 500 | Something failed. Send it again |

## Send and wait

This script sends a message and waits for as long as it takes. It needs `curl` and `jq`, and `MALOKA` and `KEY` in its environment.

```sh
#!/bin/sh
# Usage: ask.sh "What to do"
set -eu
auth="Authorization: Bearer $KEY"
once="ask-$(date +%s)-$$"
get() { printf %s "$result" | jq -r "$1"; }

send() {
  jq -n --arg text "$1" '{text: $text}' |
    curl -fsS --retry 3 "$MALOKA/v1/messages" -H "$auth" -H "Idempotency-Key: $once" -d @-
}

result=$(send "$1")
while [ "$(get .status)" = working ]; do
  sleep 5
  # Asking fails if the message never reached the chat. Sending it again is safe, because the key is the same.
  result=$(curl -fsS --retry 3 "$MALOKA/v1/chats/$(get .chat)" -H "$auth" || send "$1")
done
get .answer
[ "$(get .status)" = done ]
```

## Use an OpenAI client

Give the client `/v1` as its address and your key. Only the routes above work, so use chat completions and not the Responses API.

```python
import os
from openai import OpenAI

client = OpenAI(base_url=os.environ["MALOKA"] + "/v1", api_key=os.environ["KEY"])

stream = client.chat.completions.create(
    model="deepseek/deepseek-v4.1-flash",
    messages=[{"role": "user", "content": "Write a haiku about rain."}],
    stream=True,
)
for part in stream:
    if part.choices and part.choices[0].delta.content:
        print(part.choices[0].delta.content, end="", flush=True)
print()
```

Without `stream=True` the call returns the whole answer, in `choices[0].message.content`.

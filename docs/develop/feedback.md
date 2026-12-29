# Feedback

Maloka knows no issue tracker. An administrator chooses one of their [apps](../guide/apps.md), Maloka gives it each feedback in the same form, and the app makes the issue. An app that works
with ClickUp today works with another tool after changing a few lines, and Maloka stays the same. How to choose the app is in [people](../admin/people.md#feedback).

## What the app receives

`POST /` with the header `X-Platform-Event: feedback`. Visitors of the app cannot send this header, so check it.

```json
{
  "version": 1,
  "id": "7",
  "at": "2026-01-31T09:30:00Z",
  "text": "The table is cut off on the right.",
  "name": "Noa Lind",
  "context": {
    "page": "Chat",
    "space": "",
    "model": "swift-2, opencode",
    "device": "Chrome 143, macOS, 1440 × 900",
    "version": "T3 Code 0.1.19"
  },
  "images": [
    {
      "name": "screenshot-1.webp",
      "type": "image/webp",
      "content": "<base64>",
      "link": "https://maloka.example.com/company/admin/feedback/7/images/0"
    }
  ],
  "link": "https://maloka.example.com/admin#reviews"
}
```

- `context` can have empty values: `space` in a personal account, and `model` outside of a chat.
- A picture sent from Maloka's page has up to 190 KB, because some tools take no more. It is `image/webp`, `image/jpeg` or `image/png`.
- The links only open for administrators.

## What it answers

| Answer | What Maloka does |
| --- | --- |
| 2xx with `{"url": "https://..."}` | Shows the way to the issue |
| 2xx with anything else | Counts it as delivered |
| Another status, or none within a minute | Shows the text of the answer to administrators, and tries again after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours |

The same feedback always has the same `id`. It comes twice if the first answer got lost, so keep the ids in `$DATA_DIR`. If the app stops between making the issue and keeping its id, there can
be two issues.

The app has to belong to an administrator, be turned on and have started once. Maloka checks that each time, so an app that changes hands stops receiving feedback.

## An example

[`feedback/`](feedback/) has a whole app: [`app.json`](feedback/app.json) and [`server.js`](feedback/server.js). It uses a connection of the company, so it has no keys. The tests run it as it is.
Change the name of the connection in both files, and these two lines in `server.js`:

| Tool | `TOOL` | `issue` |
| --- | --- | --- |
| ClickUp | `clickup_create_task` | `{ list_id: "...", name: titleOf(feedback), markdown_description: bodyOf(feedback) }` |
| GitHub | `issue_write` | `{ method: "create", owner: "...", repo: "...", title: titleOf(feedback), body: bodyOf(feedback) }` |

For another tool, ask your assistant which tools the connection has. The example puts links to the pictures in the issue. If your tool takes files, send `content` with a second call.

The connection has to be one that the whole company has and that needs no personal sign-in. An app that only its owner can open may also use the owner's own sign-in.

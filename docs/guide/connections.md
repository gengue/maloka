# Connections

A connection lets your assistant use another tool, such as your mail, calendar or task list. It acts there with your permissions: it can see and do what you can.

## Connect a tool

1. Open **Settings**, **Connections**.
2. Choose **Connect** next to the tool.
3. Sign in on the tool's own page within 10 minutes, or paste your key if it asks for one.

Which tools are there depends on what your administrators [set up](../admin/tools.md). Some work without a sign-in. You also find them in the **Marketplace**, and on the page of each bot that works with them.

One sign-in can cover several tools. If you allow only some of the permissions, the other tools stay unconnected. Choose **Connect** again to add them.

The assistant never sees your password or key. **Disconnect** removes your sign-in from Maloka.

## Add your own

With **Add connection** you can add a tool that your company does not offer. You need its address, and you choose whether it is **Tools (MCP)** or an **API** and how you connect: **By signing in**, **With a key** or **No key needed**. The tool's documentation has these details.

Your own connections are not offered to anyone else. You can have up to 20, and they only reach addresses on the public internet.

## In a team space

Connections made in a [team space](teams.md) belong to the space. Everyone who can chat there works with that sign-in, so what one person connects, the others can use through the assistant.

## Your own Claude or ChatGPT subscription

In **Settings**, **AI accounts**, you can sign in with your own subscription and then choose its models in a chat. If your company has no models of its own, you need this to chat: the first screen has **Connect your AI account**.

- **Claude**: the sign-in ends with a code. Copy it and paste it in Maloka.
- **ChatGPT**: the last page may not load. Copy its address and paste it in Maloka.

**Add account** adds a second account, or another assistant such as Cursor or Antigravity. **More** there shows those that need some setup by hand.

These chats go to that provider under your own account. They do not count toward your [spending limit](privacy-and-limits.md#spending-limit).

## Write from Google Chat, ClickUp or email

This works once an administrator has set it up, and you have signed in to Maloka once or been added by an administrator.

| Where | How | Who answers |
| --- | --- | --- |
| Google Chat, in a room | Mention the assistant | The assistant of a team space |
| Google Chat, direct message | Write to it | Your own assistant |
| ClickUp | Mention it in a comment on a task, or assign it the task | The assistant of a team space |
| Email | Write from your company address to the address in **Settings**, **Devices** | Your own assistant |
| Email, to a team's address | Write from your company address | The assistant of a team space |

If a team space answers, all its members can read the conversation in Maloka. An administrator chooses the space, and can allow only its members to ask.

Your replies continue the same chat. Write "new chat" to start another one. In ClickUp, the assistant reads the task and up to 25 of its newest comments first. Files attached to an email are saved in **Library**, in the folder `inbox`. Files attached in Google Chat cannot be opened.

Connecting the phone and desktop apps is in [Devices](devices.md). **API keys** are for programs that use Maloka: see [API](../develop/api.md).

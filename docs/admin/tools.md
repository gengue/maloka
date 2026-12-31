# Tools: connections, chat apps, models and screen

## Connections

A connection lets assistants use another system, such as Notion or Google Workspace. The server adds the key to each request, so the assistant never sees it.

### Add one

1. In **Admin**, **Connections**, choose one under **Ready to set up** (called **More** once you have some). The list has Airtable, Amplitude, Asana, Atlassian, BigQuery, Box, Calendly, Canva, ClickUp, Datadog, Dropbox, Fathom, Fireflies, Front, GitHub, GitLab, Gong, Google Workspace, Grafana, Grafana Cloud, Granola, HubSpot, Klaviyo, Linear, Mailchimp, Microsoft 365, Miro, Mixpanel, monday.com, Notion, Otter, Outline, PagerDuty, PostHog, Salesforce, Sentry, Slack, Smartsheet, Snowflake, tl;dv, Todoist, Typeform, Vercel, Wispr Flow and Zoom.
2. Follow the steps in the form. Some systems want an app made there first: copy the **Redirect address** from the form, and paste the app's **Client ID** and **Client secret** back into it.
3. Under **Who can see it?** choose everyone or one team, then **Add**.
4. If each person signs in, tell them to do it in **Marketplace** or in **Settings**, **Connections**. The list under **In use** shows how many have connected.

Assistants that are on restart to get the change, as soon as they finish what they are doing.

About some of them:

- **Google Workspace** has parts, such as Gmail, Google Calendar and Google Drive, with one sign-in for all. Google Docs, Sheets, Slides and Contacts are not marked at first. A part you leave out
  appears later under **More**. After you add it, people connect again to allow it.
- **GitLab** gives assistants tools for issues and merge requests. **GitLab (glab)** is for people who write code: it covers git over https and the `glab` program. For your own GitLab, change the address in the form.
- **GitHub (gh)** is the same for GitHub's `gh` program, with a key from each person.
- With **GitLab (glab)** or **GitHub (gh)**, a team lead can also give the team [repositories](../guide/teams.md#repositories-of-a-team) that every assistant in it has up to date.
- **Atlassian** is Jira and Confluence. An Atlassian administrator allows this site there first, or nobody can sign in.
- **monday.com** lets nobody sign in until one of its administrators has turned on MCP access and allowed this site there. The easiest way to allow it is that an administrator signs in first.
- **Miro** keeps one connection for each person. If someone connects Miro to another AI tool, or to another team, this one stops until they sign in again. On Enterprise, an administrator may have to add this
  product to the allowed clients there, by its name: `PRODUCT_NAME` in the [settings](../operate/settings.md), or Maloka.
- **Box** decides itself what assistants may do: in its Admin Console, under **Integrations**, **Box MCP Server**, you can allow only the tools that read. Not every plan has Box AI.
- **Zoom** only reads. The app you make there only works for people of your own Zoom account.
- **BigQuery** can run any SQL that the person's roles in Google Cloud allow, also SQL that changes data. Give roles that only read if that is what you want.
- **Microsoft 365** uses Microsoft's Work IQ. You need an app in Entra for your company only, and its **Tenant**: the Directory (tenant) ID, or a domain of your company there.
  Microsoft charges your company for each use, in [Copilot Credits](https://learn.microsoft.com/en-us/copilot/plan/usage-based-billing-overview-copilot-credits). At first Microsoft
  blocks changes, such as sending mail, and your Microsoft 365 administrator can allow them. The app's secret ends on the date you chose in Entra: before that, remove the connection
  and add it with a new one. People then sign in again.
- **Salesforce** only reads. To let assistants also create, change and delete records, activate SObject All there and write `sobject-all` instead of `sobject-reads` in the address, under **Details**.
  In production Salesforce needs usage-based billing and may charge for the use.
- **Datadog** can change and delete what the person's role allows, such as monitors and notebooks. A Datadog administrator allows this site there first, and can turn off **MCP Write Access**
  so that it only reads. That counts for every AI tool the company connects to Datadog.
- **Sentry** asks each person what to allow when they sign in. At first it marks reading and Seer, Sentry's own AI, which spends your company's Seer credit. People can also allow changes there.
- **Vercel** can do there what the person can: change projects, deploy, change settings and buy domains, which costs money. We found no way to ask it only for reading, so what limits it is the person's role in Vercel.
  Vercel has to be able to read this site from the internet.
- **Snowflake** has the tools that you put in its MCP server. The one for SQL only reads unless you change that, and agents work with the person's role. A stored procedure
  normally [runs with the rights of its owner](https://docs.snowflake.com/en/developer-guide/stored-procedure/stored-procedures-rights), so it can change data that the person's role cannot. Look at what it does and whose rights it has before you offer one, also
  through an agent. Snowflake charges for the use, such as the warehouse and the tokens of its agents.
- **Canva** can create and edit designs, and some of that uses the person's Canva credits. It does not ask to upload pictures, write comments or change folders, so tools for that may fail.
  On plans other than Enterprise, try it with a second person before you announce it.
- **Dropbox** is a beta and only asks to read. When 50 people have connected to your app there, Dropbox has to approve it within two weeks, or no more can connect.
- **Calendly** can also book, change and cancel meetings. It does not let us ask for only reading.
- **Amplitude**, **PagerDuty**, **PostHog** and **Typeform** are asked only for reading. Some tools of PostHog use its own AI, which PostHog may charge for.
- **Klaviyo** only reads because its address ends in `?read-only=true`. Do not take that out under **Details**: without it, assistants can also change your data there and send campaigns.
- **Mailchimp** is asked only for reading, but each person sees the permissions **Write** and **Send** when they sign in, and can turn them on. Tell people to leave both off, and to check it at every sign-in,
  because Mailchimp does not remember the choice. We have not tried if what we ask for prevents it.
- **Front** does what you allow in the app that you make there. If you choose send, assistants can send messages to your customers.
- **Gong** is asked only for reading. It also has a tool that runs your company's Gong agents, which can change data in Gong or in your CRM. We do not know if it works with only that permission.
  What Gong analyzes with AI [uses your company's credits](https://help.gong.io/docs/how-mcp-server-tools-and-apis-consume-credits): questions about accounts, deals and conversations, briefs, and agents.
  Searching calls and reading transcripts does not.
- **Smartsheet** can also change and delete, because each person's token can do all that the person can do there. Its administrators can set how long a token lasts.
- **Fireflies** can also rename and move meetings, and share them with any email address, if the person owns the meeting or administers the Fireflies team.
- **Granola** can also add notes from a transcript, edit notes and summaries, put notes in folders that others see and, in some assistants, share them. It can switch the person's active workspace, also in Granola itself. It has no permission for only reading. On its Enterprise plan,
  an admin [can turn off adding, editing, organizing and sharing](https://docs.granola.ai/help-center/admin/enterprise-mcp-and-ema.md#permissions) there.
- **Wispr Flow** can also add and change tasks. It shows all of the person's meetings, Scratchpad notes and the calendar connected there, without asking for each meeting, and never what people dictate.
- **Fathom**, **Otter** and **tl;dv** only have tools to read.
- What people say in meetings can be private, such as interviews or salaries. With all of these each person signs in, so assistants only reach what that person can see there.
- **Mixpanel** can also change data, such as the descriptions of events. We ask only for the permissions that Mixpanel calls mandatory.
- **Todoist** can also add and change tasks. Each person can choose **Read-only** when they sign in.
- **Klaviyo**, **PostHog**, **Todoist** and **Typeform** read who we are from this server when people sign in. That fails if it is only inside your network.
- **Grafana Cloud** only reads, and people sign in.
- **Grafana** is for one on your own servers. It needs [Grafana's MCP server](https://github.com/grafana/mcp-grafana) next to it, and each person adds the token of a service account
  as their key. Give it an https address that this server can reach. This is how to run it so that it only reads and never works without a person's key:

      docker run -d -p 127.0.0.1:8000:8000 -e GRAFANA_URL=https://grafana.example.com grafana/mcp-grafana:2.10.0 -t streamable-http \
        --address 0.0.0.0:8000 --allowed-hosts grafana-mcp.example.com --require-user-credentials --disable-write

**Remove** takes a connection away from everyone.

### Something else

**Add connection** takes any MCP server, API or command-line program that is already in the environments. For your company's own programs, see [programs](programs.md).

| How do people connect? | What it means |
| --- | --- |
| **Each person signs in** | The assistant can do what that person can do there. The best choice where the system allows it |
| **Each person adds their own key** | The same, for systems without a sign-in |
| **One key for the whole company** | Everyone's assistant has the rights of that key |
| **I sign in once, for everyone** | Everyone's assistant acts as you there. Use an account made for this, and choose **Connect** after adding it |
| **No key needed** | The system is open |

Connections you add can lead to a system inside your company's network. The ones people add for themselves only reach the internet.

If an MCP server asks the person a question while a tool runs (an elicitation), assistants on OpenCode refuse it at once, because the question cannot be shown yet.

### From a file

**From a file** fills in the form from a small YAML file, so that someone technical can prepare it for you. A key never goes in the file.

```yaml
name: Tickets
about: Find and answer support tickets
kind: mcp                 # mcp, api or cli
address: https://tickets.example.com/mcp
sign-in: account          # account, key, company, shared or open
help: https://example.com/help
steps:
  - Ask the support team for access first.
```

If people sign in at an address with your company's tenant in it, write `{tenant}` in its place, in the addresses under `oauth`. The form then asks for it.

An MCP server says what it calls itself, and that has to be its address. If it leaves something out, such as settings after a `?`, write what it says as `resource` under `oauth`. It has to be on the same site.

The files of the ready connections are in [apps/server/connectors](../../apps/server/connectors) and show the other fields. To offer your own files to every administrator
under **Chosen for your company**, set `CONNECTIONS_DIR` in the [settings](../operate/settings.md).
The files there can also have a `category`, such as `Meetings`: the heading that long lists show it under. It does not count in a file that is opened with **From a file**.

## Chat apps

People can write to the assistant from Google Chat, ClickUp or email. How they do it, and which assistant answers, is in
[connections](../guide/connections.md#write-from-google-chat-clickup-or-email).

Only people who have signed in once, or whom an administrator [added](people.md#add-people), get an answer. Others in your company are asked to sign in first, and people from outside are ignored.

A team space answers in Google Chat and ClickUp, and can answer a mailbox. Before you connect one to it:

- Create a [team space](../guide/teams.md), or become an owner of one. Everyone in the room can ask its assistant, and so can reach what the space knows.
  **Only members of the team space can ask** limits that.
- For Google Chat and ClickUp, the server needs a public https address. Only the addresses under `/channels/` have to be reachable from outside.

In each form you can also choose a **Bot** that answers.

### Google Chat

1. In a Google Cloud project, turn on the Google Chat API. Create a service account and download a JSON key for it. It needs no roles.
2. In **Admin**, **Chat apps**, choose **Connect** and the app **Google Chat**. Write a name, choose the key file and the team space, and connect.
3. In the list, choose **Copy address**.
4. In the configuration of the Google Chat API, turn on interactive features and choose **HTTP endpoint URL**. Paste the address, and choose it as the authentication audience too.
5. Make the app visible to your domain.

Use another project than the one of the Google Workspace connection if that has **Google Chat sending**: there the interactive features are off.

### ClickUp

1. In ClickUp, create a user for the assistant and give it access to the tasks it should see.
2. Create a personal API token with that user.
3. In **Admin**, **Chat apps**, choose **Connect** and the app **ClickUp**. Paste the token and choose the team space. If the user is in several workspaces, write the name of one.

The product creates the webhook in ClickUp. People mention that user in a comment or assign it a task, and the answer comes as a comment. With a **Bot** chosen, the user works as that bot: give both the same name.
Tasks that a ClickUp automation assigns are left alone, because no person asked.

### Email

1. Create a mailbox that only the assistant uses, such as one for each bot. Every unread message in its inbox is read and marked as read.
2. With Google, turn on 2-step verification for that account and create an app password.
3. In **Admin**, **Chat apps**, choose **Connect** and the app **Email**. Write the address and the password. Under **Who answers?**, choose a team space, or leave **Each person's own assistant**.
   The answers of a team space are from the **Name** you write here.
4. With another provider, choose **Another provider** and write its IMAP and SMTP servers. Then open an email that the mailbox received, find the header
   `Authentication-Results`, and copy its first word, such as `mx.example.com`.

The mailbox is checked every 15 seconds, so no public address is needed. A message counts only if the mail server confirmed its sender (DMARC or DKIM). Newsletters, automatic
messages and messages over 25 MB get no answer.

## Models

**Admin**, **Models** decides which models the company pays for.

### Model provider

Under **Provider**, **Change** says who answers. There is one at a time, and Maloka asks it for its models before it saves.

| Provider | What to know |
| --- | --- |
| **OpenRouter** | Models of nearly every maker with one key. The only one here with models for images and rerank. Maloka offers only what the key may use, so the guardrails and privacy settings of your OpenRouter account count |
| **OpenAI**, **Anthropic**, **Gemini** | Your key of that maker (with Anthropic, one of a single workspace). Maloka counts the cost of each call with the prices of [models.dev](https://models.dev), and offers only models that have one |
| **Another address** | Any that speaks as OpenAI does (`/chat/completions` and `/models`), such as a gateway like LiteLLM, or a model on your own servers with vLLM or Ollama. Write what each model costs, or 0: limits count with it. Without https, only on a private network |
| **Nobody** | Each person signs in to [their own account](../guide/connections.md#your-own-claude-or-chatgpt-subscription) |

With **Nobody**, what works in the company's name is off: chat apps, webhooks, emails that start a task, [API](../develop/api.md) keys, AI in apps, drafts of bots and skills, and learning from
chats. Chats, automations at set times and the memory that people write go on, and memory is then found by its words only.

When you change it, assistants finish what they are doing with the earlier provider, for an hour at most, and start again. With only another key of the same provider, the earlier key is not used any more, and with **Nobody** what the company pays for stops at once. Chats go on with the first model of the new list, and so do automations that used one of the company's. The
lists of [teams](people.md#teams) name models of one provider: a team with a list has none of the new ones until you choose them. Each provider's list is kept for when you go back.

### The list

- **New chats start with** sets the tool and model that a new chat begins with. If you choose one that people use with their own Claude or ChatGPT account, each person has to sign in to it.
- **Paid by the company** lists the models people can choose, with prices for a million tokens. **Rename** gives a model a name people understand.
- The price of a model at **another address** can be changed beside its name.
- If OpenRouter stops allowing the key a model on the list, people stop seeing it within about 20 minutes. It stays on the list, for when it is allowed again.
- **Add a model** searches what the provider offers. For chats it only finds models that can use tools.
- **Not for chats** has the models for images, embeddings and rerank, if the provider has them. Assistants, and programs that use the [API](../develop/api.md), can call them.

The first model on the list also does work in the background, such as reading chat groups for the company's memory, and is the one that apps use. Choose one that is good and not too expensive.

To give a team fewer models, see [teams](people.md#teams). To limit spending, see [usage and limits](control.md#usage-and-limits).

## The assistant's screen

The screen is a desktop with a browser and office programs that the assistant can use while the person watches. Most people do not need it: files, commands and connections are faster.

It is off for everyone at first. To turn it on, open the person in **Admin**, **People**, and switch on **Virtual screen (optional)**. Their assistant restarts when it has nothing to do. It takes much more
memory while it is on, so turn it on for a few people first and watch [the server](control.md#server).

If you do not see the switch, the server does not have the screen's image yet: see [install](../operate/install.md). Team spaces cannot have a screen. How to use it is in
[devices](../guide/devices.md).

# Research: more connections for companies

Checked on 2026-12-29. No sign-in was completed. Added afterwards: Grafana on one's own servers and, still to be tried with real accounts, Atlassian, Airtable, HubSpot, Grafana Cloud, BigQuery, Salesforce, Datadog, Google Slides, Google Contacts, Asana, monday.com, Miro, Zoom, Box, Microsoft 365, Sentry, Vercel, Snowflake, Canva and Dropbox. Then, from the [second round](#second-round): Smartsheet, Front, Gong, PagerDuty, Calendly, Klaviyo, PostHog, Amplitude, Mixpanel, Todoist, Fireflies, Mailchimp and Typeform. And for meetings: Granola, Fathom, Otter, tl;dv and Wispr Flow.

## What makes a service easy

A connection is one YAML file in [apps/server/connectors](../../apps/server/connectors). It needs no code if the service has a remote MCP server and one of these:

- **A. Nothing to prepare.** The service accepts our client document (CIMD) or registers us by itself (DCR), like Linear and Notion.
- **B. The customer's administrator allows us there.** One change in the service's own settings.
- **C. The customer makes an app there** and pastes its client ID and secret, like Slack and Google Workspace.

It is not easy if the vendor itself has to approve each callback. Every customer has a domain of their own, so each one would have to ask.

**How this was checked.** 89 addresses went through the real `findDoor` in `connector_signin.go`, with the registration request blocked so that no client was created. This proves that we find the way to sign in. It does not prove that the vendor accepts our callback. Where the vendor's documentation says so, it is cited.

## Recommended first

| Service | Address | Group | What the customer does | Source |
| --- | --- | --- | --- | --- |
| Microsoft 365 (Work IQ) | `https://workiq.svc.cloud.microsoft/mcp` | C, [see below](#microsoft-365) | Entra app, admin consent and Copilot Credits billing | [Foundry guide](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/work-iq), [Claude guide](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/claude) |
| Atlassian (Jira, Confluence) | `https://mcp.atlassian.com/v2/mcp` | B | Atlassian Administration, Connectors, Atlassian MCP server, Add domain | [address](https://github.com/atlassian/atlassian-mcp-server), [domains](https://support.atlassian.com/security-and-access-policies/docs/control-atlassian-mcp-server-settings/) |
| Salesforce | `https://api.salesforce.com/platform/mcp/v1/platform/sobject-reads` | C | Turns the server on and registers an agent in the Headless Toolkit app. Enterprise Edition or above, and usage-based billing in production | [setup](https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/setup-overview.html) |
| HubSpot | `https://mcp.hubspot.com` | C | Development, MCP Connectors, Create MCP connector | [guide](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server) |
| Asana | `https://mcp.asana.com/v2/mcp` | C | Makes an "MCP app" and allows its workspace under Manage distribution | [guide](https://developers.asana.com/docs/integrating-with-asanas-mcp-server) |
| monday.com | `https://mcp.monday.com/mcp` | B | An administrator turns on MCP access, and signs in first or approves the request (early access) | [dynamic connectors](https://developer.monday.com/api-reference/docs/mcp-dynamic-connectors) |
| Airtable | `https://mcp.airtable.com/mcp` | A | Nothing. If the company limits integrations, its administrator [allows ours by its client ID](https://support.airtable.com/docs/using-the-airtable-mcp-server). All plans | [other clients](https://airtable.com/developers/agents/mcp/other) |
| Miro | `https://mcp.miro.com/` | A | Nothing. On Enterprise, an administrator turns MCP on, and adds our client if only specific ones are allowed | [questions](https://developers.miro.com/docs/miro-mcp-server-frequently-asked-questions) |
| Box | `https://mcp.box.com` | C | Admin Console, Integrations, Box MCP server, Configure, Add Integration Credentials | [guide](https://developer.box.com/guides/box-mcp/setup) |
| Zoom | `https://mcp.zoom.us/mcp/zoom/streamable` | C | Makes a General app in the Marketplace and adds its scopes | [guide](https://developers.zoom.us/docs/mcp/servers/connect-to-zoom-mcp-servers/) |
| Datadog | `https://mcp.datadoghq.com/v1/mcp`, and one for each other site | B | Organization Settings, MCP, MCP OAuth Redirect URLs. People need a role with MCP Read | [setup](https://docs.datadoghq.com/mcp_server/setup/) |
| Sentry | `https://mcp.sentry.dev/mcp` | A | Nothing. Each person chooses what to allow when they sign in | [source code](https://github.com/getsentry/sentry-mcp/blob/main/docs/cloudflare/oauth-architecture.md) |
| Vercel | `https://mcp.vercel.com/` | A | Nothing | [guide](https://vercel.com/docs/agent-resources/vercel-mcp) |
| Snowflake | `https://<account>/api/v2/databases/…/mcp-servers/<name>` | C | Makes the MCP server, a role and the OAuth client with SQL | [guide](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp) |
| Canva | `https://api.canva.com/connect/v1/mcp` | C | Makes an app in the Developer Portal and turns on Canva MCP | [guide](https://www.canva.dev/docs/apps/quickstart/) |
| Dropbox | `https://mcp.dropbox.com/mcp` | C, beta | Makes an app in the App Console | [guide](https://help.dropbox.com/integrations/connect-dropbox-mcp-server) |
| Grafana Cloud | `https://mcp.grafana.com/mcp` | A | Has Grafana Assistant on, and people have the role Assistant Cloud MCP User | [guide](https://grafana.com/docs/grafana-cloud/ai-tools/mcp-servers/cloud-mcp/) |
| BigQuery | `https://bigquery.googleapis.com/mcp` | C | Turns on the API, gives roles and makes a client in Google Cloud | [guide](https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp) |

**Grafana on one's own servers** uses the open source [mcp-grafana](https://github.com/grafana/mcp-grafana). It has no sign-in, but takes each person's service account token in `X-Grafana-Service-Account-Token`, which `sign-in: key` with `header` already covers. Tried with version 2.10.0 and a real Grafana.

**Salesforce** changed in December 2026. An administrator no longer makes an External Client App by hand: [registering an agent](https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/setup-overview.html) makes it, and the old ones [stop working on December 8, 2027](https://help.salesforce.com/s/articleView?id=005471176&language=en_US&type=1). The older [wiki](https://github.com/forcedotcom/mcp-hosted/wiki) still describes the old way.

- Its metadata offers DCR, but Salesforce [does not support it for these servers](https://github.com/forcedotcom/mcp-hosted/wiki/Configuring-an-External-Client-App#why-not-dynamic-client-registration). So the form asks for a client ID and secret.
- The file uses [the server that only reads](https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/sobject-reads.html). `sobject-all` also creates, changes and deletes. The permissions we ask for are the same for both: `mcp_api` and `refresh_token`, and `offline_access`, which Salesforce lists together with `refresh_token`.
- Sandboxes and companies that turned off login.salesforce.com have [other addresses](https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/server-urls.html), such as `/v1/sandbox/platform/sobject-reads` and `/v1/d/<My Domain>/platform/sobject-reads`. `findDoor` finds the right place to sign in for each. The administrator changes the address under Details.

**Datadog** has [an address for each site](https://docs.datadoghq.com/mcp_server/setup/): US1, US3, US5, EU1, AP1, AP2 and UK1. The government sites have none. All end in `/v1/mcp`, so `self-hosted` fits: the form shows the one of US1 and only the site has to be changed. The server says no permissions to ask for, so we ask for none and the person's role decides. Its usual tools can also change and delete. [What limits them](https://docs.datadoghq.com/account_management/rbac/mcp_access/) is MCP Write Access for the whole company, or the role.

**Google Slides** and **Google contacts** are the cheapest of all: two more `parts` in `google-workspace.yaml`. Google lists both as [generally available](https://developers.google.com/workspace/guides/configure-mcp-servers): `https://slidesmcp.googleapis.com/mcp/v1` and `https://people.googleapis.com/mcp/v1`. The variant `/mcp/v1self` that we use for the others answers for Slides. Contacts does not have it, and its three tools only read.

What the vendors' pages say about five of them, and what is still open:

- **Asana**: its guide says to send the scope `default` or none, and further down that any scope gives an error. Its server declares `default`, so we send that. The guide has `https://mcp.asana.com/v2` as the
  `resource`, but the server says `https://mcp.asana.com/v2/mcp`, and we send what the server says. If the sign-in fails, look at these two first.
- **monday.com**: takes our client document as well as DCR, and [both need the approval](https://developer.monday.com/api-reference/docs/mcp-dynamic-client-registration). It recommends the document, but reads it only on the usual https port,
  and we do not fall back to DCR. So the file has `register: true`, with which it reads nothing from our server. monday.com still decides which redirect addresses it accepts, and a company can block connectors on local addresses. The early access is of the approval, not of DCR alone. It declares no scopes: the assistant can do
  what the person can. To limit it, the company makes [an app of its own](https://developer.monday.com/api-reference/docs/control-mcp-access-with-oauth-app) with fewer scopes.
  Its [help](https://support.monday.com/hc/en-us/articles/35696101067154) says that MCP access is separate, under AI governance, AI permissions, and who can have it: admins and members, and guests on Enterprise if an administrator allows them. The page does not open for us: this is from a search result of it.
- **Miro**: only DCR. `boards:write` also shares boards and changes who can do what in them. No list of allowed callbacks was found in its documentation. A person has [one connection at a time](https://developers.miro.com/docs/miro-mcp-server-faq-and-troubleshooting), also across AI tools.
  Its [guide for administrators](https://help.miro.com/hc/en-us/articles/31625761037202) does not open for us. A search result of it says that Enterprise can allow only specific clients, under Access control, and that an administrator adds others by name. We register with the product's name, `PRODUCT_NAME`.
- **Zoom**: the server declares 22 scopes, also to delete meetings and to control live ones. [Each tool has its scope](https://developers.zoom.us/docs/mcp/zoom/), and we ask for the five that read meetings, recordings
  and notes. `agentic_search:read:search` is left out because it also searches chats, text messages and voicemail. Zoom says that a private app can be [shared within the account](https://developers.zoom.us/docs/distribute/sharing-private-and-beta-apps/).
  Some posts in its forum say that people also need a developer role. Try it with a second person. `recordings_list` needs a Pro plan and Cloud Recording on. The licence people need is on the page of
  [Zoom's own integrations](https://developers.zoom.us/docs/mcp/plug-ins-and-connectors/), which use the same server.
- **Box**: declares no scopes, so the ones chosen in the Admin Console count. A refresh token [works once and for 60 days](https://developer.box.com/guides/authentication/tokens/refresh).

What was read about the five that came next, and what is still open:

- **Sentry**: its server is open source. In the [version of December 28, 2026](https://github.com/getsentry/sentry-mcp), no list of allowed clients or domains was found, for CIMD or DCR: the callback only has to be one that the client gave. That the server in
  use runs the same code was not checked. We use CIMD. The scopes do not limit it: Sentry [always asks for the same ones](https://github.com/getsentry/sentry-mcp/blob/main/docs/operations/security.md), and what the person marks decides. A sign-in lasts 30 days.
  [Seer costs credit](https://docs.sentry.io/pricing/).
- **Vercel**: clients with CIMD [connect without a review](https://vercel.com/docs/agent-resources/vercel-mcp#client-identification-with-cimd), and the callback must be https, a loopback address or a scheme of its own. The page names no limit on domains, but no sign-in from
  another domain was tried. Clients that register instead need Vercel's approval, so a server that Vercel cannot read does not work. It declares only the scope `openid`, so there is none for only reading. Its tools can [buy domains](https://vercel.com/docs/agent-resources/vercel-mcp/tools/billing).
- **Snowflake**: no account was at hand, so not even its metadata was seen. By default its server names only `session:role:all`, which is [the same as naming no role](https://docs.snowflake.com/en/sql-reference/parameters#label-oauth-scopes-supported). We ask for
  [`refresh_token`](https://docs.snowflake.com/en/user-guide/oauth-custom) instead, or the sign-in would end after ten minutes. A company can name others with `OAUTH_SCOPES_SUPPORTED`, but ours count more, so it is always the person's default role. A company that signs in to Snowflake's MCP server with
  its own provider (External OAuth) needs other scopes, and this file does not cover it.
- **Canva**: the address in its guide is not `mcp.canva.com`, which is for the AI tools that Canva knows. With CIMD, the callback [has to be registered by Canva](https://www.canva.dev/blog/developers/canva-mcp-ga/). Its server names 16 scopes and the file asks for 9 of them. Canva
  does not say which tool needs which scope: if one fails, look there. [Private apps need Enterprise](https://www.canva.dev/docs/apps/quickstart/). For other plans, Canva says that a public app [can be used as a draft for testing](https://www.canva.dev/blog/developers/canva-and-coding-agents-platforms/) and
  needs a review to be available to all, but not who can sign in to a draft.
- **Dropbox**: registers by itself only [a trusted set of clients](https://help.dropbox.com/integrations/connect-dropbox-mcp-server), so the customer makes an app. It gives a renewal key [only with `token_access_type=offline`](https://docs.dropboxapi.com/dropbox-api/docs/oauth), which `consent` in `connector_signin.go` adds. Its guide marks eight
  permissions and we ask for the four that read, without those for file requests. An app [starts with only its owner's account](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide), and needs approval after 50 people.

For Canva and Dropbox, removing a sign-in here may not end it there: Canva's metadata names no address for that, and Dropbox [documents](https://www.dropbox.com/developers/documentation/http/documentation#auth-token-revoke) another kind of request for its own.

## Second round

These offer CIMD or DCR and pass `findDoor`, but **their rules for unknown callbacks were not read**. Try one sign-in before adding any of them:

- Sales and support: Apollo, ZoomInfo, Attio, Close, Outreach, Clay, Pylon, Plain
- Meetings: Circleback, Grain
- Data and product: Hex
- Engineering: New Relic, Neon, Buildkite, Postman, Netlify
- Marketing and content: Ahrefs, Jotform, Gamma, Lucid, Contentful, Sanity
- Work: Shortcut, Coda, Guru, Egnyte, Zapier, Make
- Money: Ramp, Brex, Mercury, PayPal, Square, Gusto. These can move money or show salaries, so they should start with read-only permissions.

### Added from it

The vendors' own pages were read, and `findDoor` was run on every address with registering blocked. Nobody has signed in. "Any client" means that the documentation says so, not that our callback was tried.

| Service | Group | What its documentation says about clients like ours | Still open |
| --- | --- | --- | --- |
| Smartsheet | a key of each person | [Other assistants use an API token](https://developers.smartsheet.com/ai-mcp/smartsheet/install-the-smartsheet-mcp-server/manually-configure-the-mcp-server). Its OAuth is for the tools that it names, so there is no app to make | |
| Front | C | [An app with the feature Front MCP](https://dev.frontapp.com/docs/mcp-server). No DCR | Its general [OAuth page](https://dev.frontapp.com/docs/oauth) says that only admins can authorize an app. The one about MCP says any teammate |
| Gong | C | [A manual integration with our redirect address](https://help.gong.io/docs/create-an-integration-to-connect-to-the-mcp-server). Its DCR is only for approved addresses | Whether `run_agent` works with only `mcp:read` |
| PagerDuty | C | [An OAuth app of the customer](https://support.pagerduty.com/main/docs/pagerduty-mcp-server). CIMD is only for the clients on its list | |
| Calendly | A | [DCR for any https address](https://developer.calendly.com/docs/mcp/calendly-mcp-server) | Its server refuses to register an application that does not ask for both reading and writing, tried on 2026-12-29 |
| Klaviyo | A | [Any client, with CIMD or DCR](https://developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server) | It names no permissions. That it only reads depends on `read-only=true` in the address, which an administrator can change |
| PostHog | A | [CIMD on any domain, without registering](https://posthog.com/docs/api/oauth), and [any MCP client](https://posthog.com/docs/model-context-protocol/faq) | If the seven groups of permissions are enough for its tools |
| Amplitude | A | [Any client with OAuth](https://amplitude.com/docs/amplitude-ai/amplitude-mcp/other-clients) | It does not say CIMD or DCR. We register |
| Mixpanel | A | [DCR for other clients](https://docs.mixpanel.com/docs/mcp) | For the EU and India it names other places to register and sign in than its servers do. We follow the servers |
| Todoist | A | [CIMD or DCR for any https address](https://developer.todoist.com/api/v1/) | |
| Fireflies | A | [Any tool with Streamable HTTP](https://docs.fireflies.ai/getting-started/mcp-configuration) | It does not say CIMD or DCR. We register. Whether `profile` and `email` are enough to read meetings, and to [rename, move and share them](https://docs.fireflies.ai/mcp-tools/overview). Changing who can see them needs `meetings.write.user` or `meetings.write.team`, which we do not ask for |
| Mailchimp | A | [Any client with DCR](https://mailchimp.com/developer/mcp/guides/connect) | It says that some clients have to sign in again every hour. People [can turn on Write and Send](https://mailchimp.com/developer/mcp/guides/permissions/) when they sign in, and whether our scopes prevent it was not tried |
| Typeform | A | [CIMD without asking first](https://www.typeform.com/developers/mcp/build-a-connector/). DCR only for approved clients | It says that people cannot choose among the permissions a client asks for. That we may ask for fewer than all is only in its example |
| Granola | A | [Any tool with Streamable HTTP and OAuth](https://docs.granola.ai/help-center/sharing/integrations/mcp) | It says discovery, not CIMD or DCR. We register. Its server asks for `mcp`, which the place to sign in does not list |
| Fathom | A | [Any tool that supports MCP](https://developers.fathom.ai/mcp-docs) | It does not say DCR, which is the only way its server offers |
| Otter | A | [Other tools, at one's own discretion](https://help.otter.ai/hc/en-us/articles/35287607569687-Otter-MCP-Server) | It says that they are still working on all applications, and to ask Otter Support for help |
| tl;dv | A | Only [Claude and ChatGPT](https://intercom.help/tldv/en/articles/15322415-mcp) are named | Whether it lets other clients register. Its server offers CIMD and DCR. We register. That it only reads is from [its blog](https://tldv.io/blog/how-to-connect-meeting-notes-to-claude-with-mcp/) |
| Wispr Flow | A | [Another MCP client](https://docs.wisprflow.ai/articles/4759919286-how-to-connect-wispr-flow-to-claude-chatgpt-and-other-ai-tools-mcp) | It does not say CIMD or DCR. We register. [One page](https://docs.wisprflow.ai/articles/5166327995-switching-to-wispr-flow-keep-all-your-notetakers-in-one-place-mcp) says that accounts with email and password cannot connect, the other that they can. That it can change tasks is from [Claude's directory](https://claude.com/connectors/wispr-flow) |

### Read and left out

- **Superwhisper**: its [MCP server](https://superwhisper.com/blog/cli-mcp) runs on each person's Mac, where this server cannot reach it.
- **Docusign**: the customer's own app needs its Go-Live process, and then Docusign itself [has to approve it for MCP](https://developers.docusign.com/platform/mcp-server/create-ik-mcp-connector).
- **Stripe**: it has one permission, `mcp`, and each person [chooses what it may do](https://docs.stripe.com/mcp) when they sign in. We cannot ask for only reading. A sign-in also ends after 14 days.
- **Cloudflare**: any client may connect, but at first only with `user:read` and `account:read`. More is [asked for while it works](https://github.com/cloudflare/mcp#missing-permissions), which we do not support.
- **Supabase**: with DCR it reaches [the whole organization](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/mcp-scoped-access). Limiting an app to some projects or to each member's role is a [private beta](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration).
- **Webflow**: [any agent may connect](https://developers.webflow.com/mcp/reference/getting-started), but no way to only read was found, and it can publish, delete and invite people.

## Leave out for now

- **Zendesk** (C, `own-address`, `https://<company>.zendesk.com/mcp`): still an [early access program](https://support.zendesk.com/hc/en-us/articles/11398710406554), open since November 10, 2026. An administrator joins under AI, External AI, and accepts its terms, and price and plans can change.
  Any provider can then be connected with [an OAuth client of the customer](https://support.zendesk.com/hc/en-us/articles/11400026079130). What is missing is which scopes to ask for: its pages do not say, and its server declares all of them, also `impersonate`. Look again when it is generally available.
- **Figma**: its registration [refuses clients that are not in its catalog](https://forum.figma.com/report-a-problem-6/remote-mcp-server-oauth-client-registration-issue-45936/index1.html).
- **Intercom**: every callback that is not localhost [needs an entry made by Intercom Support](https://developers.intercom.com/docs/guides/mcp).
- **Pipedrive, QuickBooks, Freshdesk, Wrike, Semrush**: no way to sign in was found at the address tried. Another address may work.

## What to solve on our side

1. **CIMD needs a server that is reachable from the internet.** The vendor reads `/connected/application.json` from us. `findDoor` chooses CIMD whenever the vendor offers it and our address is https, and does not fall back to DCR. From the code, a server that is only inside a VPN would fail when the person signs in. This would already affect Linear and Notion. Not reproduced. A service can also offer CIMD and then refuse it, as [Airtable says of itself](https://support.airtable.com/docs/using-the-airtable-mcp-server). For those, `oauth.register: true` in the file makes us register.
2. **The slash at the end matters.** `https://mcp.vercel.com` fails and `https://mcp.vercel.com/` works, because the address has to be the same as the `resource` that the server declares. An administrator who writes the address by hand can hit this. At Miro the sign-in is found without the slash too, but then its scopes are not.
3. **Permissions.** Without `oauth.scopes` we ask for all that the server declares: 86 at PagerDuty, 71 at Ramp, 44 at Atlassian. Set them in the file. They also count more than the ones a server names in its refusal, as Typeform and Mixpanel do.
4. **Settings in the address.** Klaviyo takes `?read-only=true` there, but declares its `resource` without it. The two [have to be the same](https://datatracker.ietf.org/doc/html/rfc9728#section-3.3), so its file says the other name in `oauth.resource`. `findDoor` compares with that, and takes it only on the same site as the address. Calls keep the whole address. Without it a sign-in is found too, but for `https://mcp.klaviyo.com`, which its server also declares. Whether a key for that opens `/mcp` was not tried.

## Microsoft 365

Added as [microsoft-365.yaml](../../apps/server/connectors/microsoft-365.yaml). No sign-in was tried with a real tenant. From Microsoft's pages:

- **App**: [single tenant, platform Web, the delegated permission `WorkIQAgent.Ask` and admin consent](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/claude). A Global Administrator [turns Work IQ on](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/enable-work-iq) once.
- **It can also write.** It has tools to create, change and delete, and to send mail, and `WorkIQAgent.Ask` [covers reading and writing](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/permissions). The tenant's policy [blocks changes at first](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/tool-reference), and an administrator can allow them. There is also a permission `WorkIQ.Read`, but the pages about MCP and the server itself only name `WorkIQAgent.Ask`.
- **Billing**: by use, in Copilot Credits, with a spending policy that has Work IQ API and the people who use it. Microsoft's [licensing news](https://www.microsoft.com/en-us/licensing/news/work-iq-general-availability) says that there is no licence for each person, also for other companies' agents. Only the [short Foundry guide](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/quickstart/foundry) asks for a Copilot licence for each. The [long one](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/work-iq) asks for it only for some connectors.
- **Renewing**: Microsoft gives a renewal key [only for `offline_access`](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc), and each normally lasts [90 days](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) and is replaced when used. We send the client in the header, which Microsoft's [metadata](https://login.microsoftonline.com/organizations/v2.0/.well-known/openid-configuration) lists. We send the grant type, the renewal key and an empty `code`, which [counts as left out](https://datatracker.ietf.org/doc/html/rfc6749#section-3.2). We send no `scope`, which is [optional](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), and no `resource`, because the addresses are given. Microsoft has not been asked with this request: only our side of it is tested.
- **Whose accounts**: the form refuses `common`, `organizations` and `consumers` as the tenant.

# Research: more connections for companies

Checked on 2026-12-29. No sign-in was completed. Added afterwards: Grafana on one's own servers and, still to be tried with real accounts, Atlassian, Airtable, HubSpot, Grafana Cloud, BigQuery, Google Slides, Google Contacts and Microsoft 365.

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
| Salesforce | `https://api.salesforce.com/platform/mcp/v1/platform/sobject-all` | C | Turns the server on and makes an External Client App with `mcp_api` and `refresh_token`. Enterprise Edition or above | [quick start](https://github.com/forcedotcom/mcp-hosted/wiki/Quick-Start-Guide) |
| HubSpot | `https://mcp.hubspot.com` | C | Development, MCP Connectors, Create MCP connector | [guide](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server) |
| Asana | `https://mcp.asana.com/v2/mcp` | C | Makes an "MCP app" and gives it to its workspace | [guide](https://developers.asana.com/docs/integrating-with-asanas-mcp-server) |
| monday.com | `https://mcp.monday.com/mcp` | B | Approves the connector and its callback (early access) | [dynamic connectors](https://developer.monday.com/api-reference/docs/mcp-dynamic-connectors) |
| Airtable | `https://mcp.airtable.com/mcp` | A | Nothing. If the company limits integrations, its administrator [allows ours by its client ID](https://support.airtable.com/docs/using-the-airtable-mcp-server). All plans | [other clients](https://airtable.com/developers/agents/mcp/other) |
| Miro | `https://mcp.miro.com` | A | Nothing. On Enterprise, an administrator turns MCP on | [questions](https://developers.miro.com/docs/miro-mcp-server-frequently-asked-questions) |
| Box | `https://mcp.box.com` | C | Admin Console, Integrations, Box MCP server, Add Integration Credentials | [guide](https://developer.box.com/guides/box-mcp/remote) |
| Zoom | `https://mcp.zoom.us/mcp/zoom/streamable` | C | Makes a General app in the Marketplace | [guide](https://developers.zoom.us/docs/mcp/servers/connect-to-zoom-mcp-servers/) |
| Datadog | `https://mcp.datadoghq.com/v1/mcp` (EU: `mcp.datadoghq.eu`) | B | Organization Settings, MCP OAuth Redirect URLs | [setup](https://docs.datadoghq.com/mcp_server/setup/) |
| Sentry | `https://mcp.sentry.dev/mcp` | A by its metadata | Nothing expected. Its rules for clients were not confirmed | endpoint only |
| Grafana Cloud | `https://mcp.grafana.com/mcp` | A | Has Grafana Assistant on, and people have the role Assistant Cloud MCP User | [guide](https://grafana.com/docs/grafana-cloud/ai-tools/mcp-servers/cloud-mcp/) |
| BigQuery | `https://bigquery.googleapis.com/mcp` | C | Turns on the API, gives roles and makes a client in Google Cloud | [guide](https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp) |

**Grafana on one's own servers** uses the open source [mcp-grafana](https://github.com/grafana/mcp-grafana). It has no sign-in, but takes each person's service account token in `X-Grafana-Service-Account-Token`, which `sign-in: key` with `header` already covers. Tried with version 2.10.0 and a real Grafana.

**Google Slides** and **Google contacts** are the cheapest of all: two more `parts` in `google-workspace.yaml`. Google lists both as [generally available](https://developers.google.com/workspace/guides/configure-mcp-servers): `https://slidesmcp.googleapis.com/mcp/v1` and `https://people.googleapis.com/mcp/v1`. The variant `/mcp/v1self` that we use for the others answers for Slides. Contacts does not have it, and its three tools only read.

## Second round

- **Snowflake** (C, `own-address`): [its address and app are made with SQL](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp). It has no DCR.
- **Zendesk** (C, `own-address`, `https://<company>.zendesk.com/mcp`): still an [early access program](https://support.zendesk.com/hc/en-us/articles/11398710406554).
- **Canva** (C): the customer [makes an app and turns on Canva MCP](https://www.canva.dev/docs/apps/mcp/access/), although its metadata offers CIMD.
- **Dropbox** (C, beta): registers by itself only [a trusted set of clients](https://help.dropbox.com/integrations/connect-dropbox-mcp-server). Others use an app of their own.
- **Vercel** (A): [no review is needed with CIMD](https://vercel.com/docs/agent-resources/vercel-mcp). The address must be `https://mcp.vercel.com/`, with the slash.
- **Docusign, Smartsheet, Front** (C by their metadata): they offer neither CIMD nor DCR.

These offer CIMD or DCR and pass `findDoor`, but **their rules for unknown callbacks were not read**. Try one sign-in before adding any of them:

- Sales and support: Gong, Apollo, ZoomInfo, Attio, Close, Outreach, Clay, Pylon, Plain
- Meetings: Fireflies, Granola, Calendly (with a slash at the end)
- Data and product: PostHog, Amplitude, Mixpanel, Hex
- Engineering: Cloudflare, New Relic, PagerDuty, Supabase, Neon, Buildkite, Postman, Netlify
- Marketing and content: Klaviyo, Mailchimp, Webflow, Ahrefs, Typeform, Jotform, Gamma, Lucid, Contentful, Sanity
- Work: Todoist, Shortcut, Coda, Guru, Egnyte, Zapier, Make
- Money: Stripe, Ramp, Brex, Mercury, PayPal, Square, Gusto. These can move money or show salaries, so they should start with read-only permissions.

## Leave out for now

- **Figma**: its registration [refuses clients that are not in its catalog](https://forum.figma.com/report-a-problem-6/remote-mcp-server-oauth-client-registration-issue-45936/index1.html).
- **Intercom**: every callback that is not localhost [needs an entry made by Intercom Support](https://developers.intercom.com/docs/guides/mcp).
- **Pipedrive, QuickBooks, Freshdesk, Wrike, Otter, tl;dv, Semrush**: no way to sign in was found at the address tried. Another address may work.

## What to solve on our side

1. **CIMD needs a server that is reachable from the internet.** The vendor reads `/connected/application.json` from us. `findDoor` chooses CIMD whenever the vendor offers it and our address is https, and does not fall back to DCR. From the code, a server that is only inside a VPN would fail when the person signs in. This would already affect Linear and Notion. Not reproduced. A service can also offer CIMD and then refuse it, as [Airtable says of itself](https://support.airtable.com/docs/using-the-airtable-mcp-server). For those, `oauth.register: true` in the file makes us register.
2. **The slash at the end matters.** `https://mcp.vercel.com` fails and `https://mcp.vercel.com/` works, because the address has to be the same as the `resource` that the server declares. An administrator who writes the address by hand can hit this.
3. **Permissions.** Without `oauth.scopes` we ask for all that the server declares: 86 at PagerDuty, 71 at Ramp, 44 at Atlassian. Set them in the file. A server that names scopes in its refusal overrides ours.

## Microsoft 365

Added as [microsoft-365.yaml](../../apps/server/connectors/microsoft-365.yaml). No sign-in was tried with a real tenant. From Microsoft's pages:

- **App**: [single tenant, platform Web, the delegated permission `WorkIQAgent.Ask` and admin consent](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/claude). A Global Administrator [turns Work IQ on](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/enable-work-iq) once.
- **It can also write.** It has tools to create, change and delete, and to send mail, and `WorkIQAgent.Ask` [covers reading and writing](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/permissions). The tenant's policy [blocks changes at first](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/tool-reference), and an administrator can allow them. There is also a permission `WorkIQ.Read`, but the pages about MCP and the server itself only name `WorkIQAgent.Ask`.
- **Billing**: by use, in Copilot Credits, with a spending policy that has Work IQ API and the people who use it. Microsoft's [licensing news](https://www.microsoft.com/en-us/licensing/news/work-iq-general-availability) says that there is no licence for each person, also for other companies' agents. Only the [short Foundry guide](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/quickstart/foundry) asks for a Copilot licence for each. The [long one](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/work-iq) asks for it only for some connectors.
- **Renewing**: Microsoft gives a renewal key [only for `offline_access`](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc), and each lasts [90 days](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) and is replaced when used. We send the grant type, the renewal key and an empty `code`, with the client in the header, which Microsoft's metadata allows. We send no `scope`, which is [optional](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), and no `resource`, because the addresses are given.
- **Whose accounts**: the form refuses `common`, `organizations` and `consumers` as the tenant.

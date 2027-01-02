# Tests

`scripts/test.sh` runs them in order on a fresh setup, with stand-ins for the model and the other services, so they cost nothing. They share
that setup: `1-basic` needs it fresh, and most others need `5-company` before. Those marked with Chrome need it installed.

| Suite | What it checks |
| --- | --- |
| `1-basic` | Sign-in, isolation, catalog, limits, administration |
| `4-files` | Opening and downloading files |
| `5-company` | Skills, bots, automations, integrations, folder, profile |
| `6-web` | The web, in Chrome |
| `7-teams` | Team spaces and roles, sharing, what administrators set, deleting data |
| `8-channels` | Assistants in Google Chat and ClickUp |
| `9-more` | Notices, keys and the public API, APIs for skills, people's own integrations, feedback |
| `10-work` | Files, pages by link, webhooks, the assistant's own browser |
| `11-bots` | Bots of one's own and the main chat that gives them work |
| `12-apps` | T3 Code's own desktop and phone apps |
| `13-teams` | Teams, sharing with them, faces |
| `14-email` | Writing to the assistant by email |
| `15-programs` | Apps that keep running, also hostile ones |
| `16-programs-web` | The same, in Chrome |
| `18-screen` | The assistant's screen, in Chrome. Needs `scripts/images.sh screen` |
| `19-roles` | What each role may and may not do, also in Chrome |
| `20-server` | Limits of processors and space, what goes off when memory is short, and bringing everything back on another server |
| `21-tools` | Programs that an administrator uploads, also in Chrome |
| `22-memory` | What teams and the company remember, also in Chrome |
| `23-listening` | What the company learns from groups in Google Chat and Slack, also in Chrome |
| `24-gitlab` | A company's own GitLab, also in Chrome and in T3 Code's pages |
| `25-market` | Icons, what is verified, who publishes, and what everyone has, in Chrome |
| `26-servers` | A second server, in a Docker inside Docker: connecting it, moving someone, going away in the middle, its copies and losing it |
| `27-feedback` | Feedback with screenshots, and the app that makes issues of it, in Chrome |
| `28-automations` | Automations that people share, their copies and newer versions, in Chrome |
| `29-computers` | A person's other computer: allowing it, a chat there from a browser, and all that cuts it, in Chrome |
| `30-library` | Who made each file, pictures of pages and apps, and the library itself, in Chrome |
| `31-mail` | Automations that start when an email arrives, what they tell and when they keep quiet, chats that wait, and improving a bot, in Chrome |
| `32-providers` | Other providers of models, the company's own address, and none, also in Chrome |
| `33-team-files` | Files and repositories of a team, with the assistants of two people, in Chrome |
| `34-edits` | What people type on the settings pages is not lost, and nobody undoes what someone else changed, in Chrome |
| `35-details` | What the pages say is what is so, and nothing happens twice, in Chrome |
| `36-projects` | A project on the server: its goal, folder, repositories and main chat, and what stops when it is archived |
| `37-projects-web` | Projects, bots and chats in the sidebar, and calling a bot with @, in Chrome |
| `38-background` | What a person puts behind their chats, and that words can be read on it, in Chrome |
| `39-bot-connections` | What a bot says it works with, its logos, and connecting what is missing from there, in Chrome |
| `17-hundred` | Administration with a hundred people, in Chrome. The last, because it leaves them there |

By hand:

- `2-life`: turning off, automations, and changing T3 Code's version and back. Needs an image of an older one:
  `docker build --build-arg T3_VERSION=0.1.17 -t workspace-env:0.1.17 apps/environment`.
- `3-real`: a few cents with the real model, on a setup without `tests/compose.yaml`.
- `screenshots.ts`: makes the pictures of the README again, with an invented company. Run `scripts/screenshots.sh`, which needs
  what `scripts/dev.sh` built, and Chrome.
- `evals/main-chat.ts`: whether a real model gives work to the right bot. Costs money too.
- `evals/review.ts`: which steps a real model lets pass with "Ask when unsure". Two cents.
- `TestIconEval` in `apps/server`: whether a real model chooses icons that make sense. A cent. `TestImproveEval`: whether it improves a bot with what a chat taught it.

`llm.ts` is the stand-in for the model, `outside.ts` for Google Chat, Gmail, Slack, ClickUp and email, and `gitlab.ts` for GitLab. `simulator/` is for the server's own tests.

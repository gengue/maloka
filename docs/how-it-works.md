# How it works

- **Sign-in**: any OpenID Connect provider. Only verified addresses of `ALLOWED_DOMAINS` get in. Everyone starts as a member.
- **Roles**, given in Admin, People. Nobody sees other people's conversations with any of them.
  - Member: uses the assistant and what is shared with them, and proposes bots, skills and changes to the instructions.
  - Content editor: also the instructions, the company's files, the home screen, and what people propose. Sees no spending, people's settings or keys.
  - Admin: also people, teams, connections, models, limits, spending and the activity log.
  - Owner: also decides who is an admin or an owner, and deletes the data of who left. There is always one. `OWNER_EMAILS` are owners.
  - Team lead, for one team and on top of any of these: brings people in and takes them out, writes the team's instructions, publishes its bots
    and skills, and sees what the team spends together, in whole dollars and only from three people on.
- **Environment**: a container, a volume and a private network per person. It stays on while the server has memory to
  spare. When it gets short, those unused for the longest are turned off, never one that is working, has automations or is open in a tab. It turns on when
  the person returns. If nothing can be turned off, whoever comes is asked to wait. Each has a limit of processors, memory and space. With their files over
  `HOME_GB`, the assistant waits until the person deletes some.
- **Models**: the environment only has a pass. The control plane swaps it for the real key, checks the model and the limits, and writes down the cost.
- **Internet**: only through the control plane, which refuses private addresses.
- **Interface**: each person chooses simple or advanced the first time. Advanced is T3 Code as it is; simple hides projects and git. The switch
  is always in the sidebar. "Done" in the simple list is T3 Code's settle, which also happens by itself after seven days without use.
- **Team spaces**: an account of its own that several people use, with its own environment, skills, integrations and limits. Members read, chat
  or own it. T3 Code itself refuses changes from those who only read, and taking someone out closes what they have open. T3 Code does not know
  who writes, so in a space each message starts with its author's name.
- **Teams**: groups of people, put together by an administrator in Admin, Teams, or by who leads them in Settings. Bots, skills and links shared with a team follow whoever joins or leaves it.
- **Sharing**: a copy of a file or a chat behind a link, for chosen teams and people or the whole company, and for anyone if `PUBLIC_LINKS` is `yes`.
- **Apps**: programs the assistant writes that keep running behind a link, with a server, SQLite and what else they need. Each has a container, a volume
  and a private network of its own, and an address of its own, so neither it nor its page reaches the product, its author's files or another app. The control
  plane checks each visitor and tells the app who it is. Its author allows, one by one, the sites and integrations it asks for, AI and staying on. Once
  others can open it, only integrations of the whole company work in it. It sleeps after 20 minutes and wakes with the next visit. A version that does
  not start leaves the earlier one and its data as they were; there is a copy of the data for each of the last seven days. When its author leaves it stops,
  until an administrator gives it to someone else or deletes it. `apps/server/apps.md` is what assistants read about them.
- **Memory** of a person: `~/work/.memory.md`. The agent writes it, every new chat has it, and the person can correct it in the web.
- **Memory** of teams and the company: short notes in Postgres. Assistants look them up and add to them with the tools `recall`, `remember` and `forget`,
  and nobody has to approve or file anything. What looks like a password or a key is refused. A note is there at once; afterwards a model ends the earlier
  ones of the same team that it puts out of date, and if it does not answer both stay and the newest counts.
  - A team's notes are seen and corrected by whoever is in it now, and by nobody else, administrators included.
  - The company's are seen by everyone. What anyone's assistant learns replaces them, unless a content editor wrote them. By hand, their author and content editors correct them.
  - What was deleted or replaced can be brought back for 30 days.
  - A search joins the order by words (BM25) with the order by meaning (`qwen/qwen3-embedding-8b`). Without an answer from the provider it goes by words.
  - In a team space only the company's are at hand.
- **Main chat**: the chat called Assistant gives jobs to bots with the tool `ask_bots`. Each bot works in a T3 Code subthread of that chat, which starts
  with its whole definition and is kept for its next jobs, until the bot changes. The tool waits 15 seconds for the answers. T3 Code brings later ones, and
  the bot's questions, to the main chat as a message. A chat that a person starts with a bot is a normal chat.
- **Learning from chats** (Google Chat and Slack): off until an administrator turns on a group in Admin, Memory. The list there is not configured anywhere:
  it is the open groups that this administrator is in, asked for with their own connection to each app. Only groups that anyone in the company can join and that have
  nobody from outside can be chosen, and this is checked before every reading. It goes on reading with the connection of
  who turned the group on. Every night the company's first model takes the lasting facts out of the new messages, day by day; messages are not kept. Each note links to
  its message, may have a last day, and never ends what a person wrote. News end what was read before; two that contradict each other, with nothing saying what
  changed, both stay until someone keeps one in the page. Until then assistants give both, or go by the one that a person wrote. Once a week the same model
  removes what nobody needs. Whatever goes can come back for 30 days. The cost is on that administrator's account. Another app needs a
  `chatSource` in `apps/server/listening.go` and a file in `apps/server/connectors/`.
- **Marketplace**: bots, skills and connections on one page, with those a person already has marked. Bots, skills and automations are for the company or a group, each with the skills it needs. People add what they want; what an
  administrator gives to everyone needs no adding. Members propose, editors and administrators publish or ask for changes, every version is kept. It is mounted
  read-only where OpenCode, Codex and Claude Code each look for administrators' files. Skills can come from a zip, from GitHub or from GitLab.
- **What every chat knows**: the company's text, that of the person's teams (people can suggest changes to both), the company's folder (`/company`, read-only), what `PROFILE_URL` answers about the person when they
  sign in, and what they write about themselves.
- **Connections**: MCP servers an administrator adds, open, with the company's key, or with each person's key or sign-in. Agents reach them
  through the control plane, which adds the key; it never enters an environment. An environment starts again when its integrations change, once
  its agent has finished.
  With OpenCode, a server that asks the person by itself (MCP elicitation) is refused at once, because T3 Code does not show it yet.
  An API works the same way: it is one tool that takes a method, a path and a body, and scripts call it through the control plane, without its key. People and team spaces can add their own
  integrations; those only reach the internet, never the server's own network.
  `apps/server/connectors/*.yaml` are the ones an administrator only has to set up, with the steps to follow. `CONNECTIONS_DIR` adds those a company starts
  with. One file can describe several servers that share a sign-in, like Google's (`parts`). A part can also be a plain API (`kind: api`): messages in Google Chat are sent that way. Parts left out can be added later, with the same client. That is only for systems whose renewal key stays the
  same after it is used.
- **GitLab**: gitlab.com or the company's own, whose address an administrator writes when adding it. "GitLab" gives agents its MCP server. "GitLab (glab)" is
  for people who write code: T3 Code's merge requests, `glab` and git over https work with each person's sign-in. Their key never enters the environment.
  It needs an application in GitLab, as the form explains.
- **Programs**: command-line programs that an administrator uploads with the skill that explains them, for everyone or a team. People sign in once, and the
  key stays outside the environment, as with integrations. See [programs](programs.md).
- **People**: they appear when they sign in, or before, when an administrator adds their addresses to put them in teams and give them limits.
- **Chat apps**: mention the assistant in Google Chat or ClickUp. In rooms and tasks a team space's assistant answers, and the chat is in that
  space; in a direct message in Google Chat, the person's own does. Only people who signed in once are answered. What was written is not kept
  outside the chat.
- **Notices**: people can ask for a message when an automation finishes, in Google Chat once they wrote to the assistant there, or by email.
- **Public API**: with a key from "My account" or a team space, in the advanced view.
- **Feedback**: people send it from the account menu, and administrators read it in Reviews.
- **Versions**: `ENVIRONMENT_IMAGES` lists the versions, the default first. An administrator can put one person on another version. T3 Code's data
  is copied before each change, and going back restores the copy: conversations made in between are set aside in `~/.t3-copies`.
- **Leaving**: an administrator removes someone's access, and can then delete their data. Anyone can download all their files.
- **Privacy**: administrators see spending and actions, not conversations. Whoever controls the server can still read its disks.

## Before real use

- The control plane has the Docker socket, so whoever takes it over controls the server. Give it a server of its own.
- Install gVisor and set `ENVIRONMENT_RUNTIME=runsc` on that server. A normal container shares the server's kernel with the agent. With gVisor an environment takes 10 to 20 seconds to start instead of about 3, and its answers feel a little slower.
- Serve it over HTTPS.
- Calls already in progress can go slightly over a limit.
- A tab left open keeps that person's environment on.
- Turn on [backups](backups.md), and restore them once on another server.
- `HOME_GB` is checked every ten minutes, not at once: Docker sets no limit on a volume. Whoever goes on writing over it is only stopped when the disk is almost full.
  Models that people reach with a subscription of their own keep working over it.
- An app over its 1 GB is turned off within 15 seconds, not at once: Docker sets no limit on a volume. Put Docker's data on a disk with room to spare.

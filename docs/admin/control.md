# Usage, apps, chats, server and activity log

## Usage and limits

**Admin**, **Usage and limits** shows what was spent on models in the last 30 days, by person and team space, by team, and by model. Someone in two teams counts in both. You see amounts, never conversations.

![The spending of the last 30 days, by day, person and team](../images/usage.webp)

Set the most that can be spent in a month under **Monthly limits**:

| Limit | What it covers |
| --- | --- |
| **Each person** | The same amount for each person and each team space. Someone's own **Monthly limit**, in **Admin**, **People**, takes its place |
| A team | What all its members spend together |
| **Whole company** | Everything |

All limits that apply to someone count, and the first one reached stops their assistant until the next month. Empty means no limit, and 0 means nothing can be spent. Raising a limit works at once.
To see who is about to stop, show **Close to their limit** in **Admin**, **People**: it lists those at 80% or more.

Requests already in progress finish, so spending can go slightly over a limit. People's [own subscriptions](../guide/privacy-and-limits.md#spending-limit) are not counted here. Prices come from the [provider](tools.md#model-provider): only OpenRouter says what each call cost, and for the others Maloka works it out.

## Apps

Apps are small programs that people made with their assistant and that keep running behind a link. **Admin**, **Apps** lists all of them. Open one to see who can open it and what it uses.

- **Turn off** stops an app until someone turns it on again. Its owner can do that too.
- **Give to someone** makes another person its owner, with its data. The new owner has to allow again what the app uses.
- **Delete** removes the app and its data for good.

When someone loses access, their apps stop and are marked **Owner left**. Give each one to someone or delete it.

What an app spends on AI counts for its owner. Each app also has a limit of its own for a day, 1 dollar unless the [settings](../operate/settings.md) say otherwise.

## Chats

**Admin**, **Chats** has new abilities of T3 Code. All are on. The switch says what people start with, and each can choose otherwise in the advanced view, under **Settings**, **Labs**. Close the lock and it is the same for everyone. Changes reach each assistant when it finishes what it is doing, and what people chose comes back when you open the lock.

| | |
| --- | --- |
| **Chat groups** | In the advanced view, related chats stay together. Chats that an assistant starts join the group of the one that started them |
| **Background compaction** | Long chats are summarized while the assistant works, so nobody waits for it. A summary that is not used in the end costs tokens too |
| **Delete old steps** | Only once the chats of one assistant take more than 1 GB: the details of steps are deleted **for good**, after 30 days without use, and those of its helpers after two. Long outputs from before a summary can go after two days. Messages stay |

On people's own computers, a lock counts each time the app opens.

T3 Code's guest links do not work here. They need T3's own service, T3 Connect, and whoever has the link would see a chat without the company's sign-in. People can [share a copy](../guide/files-and-sharing.md#share-a-file-or-a-chat) of a chat instead.

## Server

**Admin**, **Server** shows how much memory and disk are free, how many assistants are on, and the state of the backups.

### Memory

When less than 15% of the memory is free, the server turns off the assistants that have been unused for the longest. It never turns off one that is working, has automations or is open in someone's browser. Files and
chats stay, and the assistant turns on again when the person returns.

If memory is almost gone and nothing can be turned off, whoever comes next reads "Everything is in use right now. Try again in a few minutes." If that happens often:

- Turn off the [screen](tools.md#the-assistants-screen) for people who do not use it.
- Ask people to remove automations they no longer need, because those keep an assistant on.
- Give the server more memory, or [add another server](../operate/servers.md).

### Disk

How many files each person can have depends on their [size](people.md#sizes): 20 GB, or 50 GB with Power. Whoever has more appears under **Out of space**, and their assistant waits until they delete some. Models used with an account of their own keep working.

Files are counted every ten minutes, so someone can go over the limit for a while. If the disk is almost full, an assistant that is over its limit and keeps writing is turned off.

The numbers here are the usual ones. Change the sizes on this same page. Whoever runs the server can change the rest in the [settings](../operate/settings.md).

### Backups

The page shows when the last copy was made, and why one failed. Administrators and owners get a message when copies start to fail. **Back up now** makes one at once. **Not set up** means that everything is lost if the server is lost: see
[backups](../operate/backups.md).

## Activity log

**Admin**, **Activity log** says who changed what, and when: roles, teams, limits, connections, apps, published bots and skills, and sign-ins. Search by person or by what changed, or choose an area. Some
actions, such as changes to models or programs, only appear under **Everything**.

Conversations never appear in it. Entries cannot be changed or deleted in the product.

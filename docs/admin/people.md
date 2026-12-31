# People, teams and reviews

**Admin** is in the menu behind your name. Administrators and owners see all of it. Content editors see **Reviews**, **Instructions**, **Marketplace**, **Company files** and
**Home screen**.

## Roles

Set a role in **Admin**, **People**: open the person and choose it under **Role**. New people start as members, except the owners and administrators named in the server's settings.

| Role | May do |
| --- | --- |
| **Member** | Use the assistant and what is shared with them. Propose bots, skills and changes to the instructions |
| **Content editor** | Also change the instructions, the company's notes, company files and the home screen, decide on proposals, verify, and choose what everyone has. Sees no spending, people or keys |
| **Admin** | Also manage people, teams, connections, programs, chat apps, models, limits and apps, and read the activity log |
| **Owner** | Also decide who is an admin or an owner, remove an admin's access, and delete the data of someone who left |

No role shows you other people's conversations. What the person who runs the server can reach is in [security](../operate/security.md).

![A person's page in Admin, People, with the role, the teams, the limit and the size](../images/people.webp)

There is always at least one owner. The people in `OWNER_EMAILS` and `ADMIN_EMAILS` get their role back each time they sign in, so change those in the
[settings of the server](../operate/settings.md), not here.

## Add people

Anyone with an address of an allowed domain can sign in without being added. Add people first if you want them to have a team or a limit from the start:

1. In **Admin**, **People**, choose **Add people**.
2. Paste their email addresses, up to 1000 at a time.
3. Choose a **Team** if they share one, and add them.

No invitation is sent. Tell them the address of the product.

To change several people at once, select them in the list: you can add them to a team, remove them from one, or set their **Monthly limit** or [**Size**](#sizes). With nobody selected,
**Export** downloads the list as a file for a spreadsheet, with what each spent this month.

## Teams

A team is a group of people to share with. Files, bots, skills, connections, programs, instructions and notes given to a team reach whoever joins it, and leave with
whoever goes. A team has no assistant of its own: that is a [team space](../guide/teams.md), which people create themselves.

In **Admin**, **Teams**, write a name and choose **Add team**. Open the team to add people and to choose **Models they can use**. Someone in several teams can use the
models of all the teams that have a list. A team with **All models** does not widen another team's list.

**Delete team** leaves the team's bots, skills and shared automations with the people in it, for them alone: they keep using them, and the author and the
team leads own them. If the author has left, whoever deletes the team owns them too. What waited for a review becomes its author's own copy. What someone shared with
the team stays with its owner and with the people in the team. The team's files, limit, instructions, notes, connections and programs are deleted.
A [server](../operate/servers.md) that was only for the team is then for everyone. To keep new people off it, choose another team for it before.

### Team leads

A team lead looks after one team, with any role. To make someone a lead, open them in **Admin**, **People**, and mark **Team lead** next to the team.

They work in **Settings**, **Teams I lead**. There they add and remove people, write the team's instructions, decide on those that others suggest, and see roughly what the team spent this month. The amount is in
whole dollars, and only appears from three people on. They also publish bots and skills for the team, and find the proposals for it in **Marketplace**, under **Review**. Only an administrator removes a team lead.

## Sizes

An assistant is **Normal** or **Power**. Normal is enough for chats, documents and the browser. Power is for those who build and test software.

| | Memory | Processors | Files |
| --- | --- | --- | --- |
| **Normal** | 4 GB | 2 | 20 GB |
| **Power** | 16 GB | 8 | 50 GB |

These are the most that one assistant can take, not what it always takes: an assistant that waits uses about 260 MB. Change them in **Admin**, **Server**,
under **Sizes**. On a small server, no assistant gets more than three quarters of the memory.

- Give **Power** to a team with **Power assistants**, in **Admin**, **Teams**.
- Give it to one person or team space with **Size**, in their page in **Admin**, **People**. **Automatic** is what their teams give, and any other choice wins over it.

A change reaches each assistant when it finishes what it is doing, usually within a minute.

## Servers

If the company has [several servers](../operate/servers.md), a person's page shows theirs under **Server**. Choose another to move them with all their files and
chats. The move begins when their assistant has nothing to do, and they cannot use it for a few minutes.

## Reviews

What members want to share with the company waits in **Admin**, **Reviews**: bots, skills, automations and changes to the instructions. The menu behind your name shows how many wait.

Open a proposal to read all of it, then choose **Publish**, or **Ask for changes** and write what should change. The author reads your note and can send it again.
Read skills with care: their files run in the environment of whoever uses them.

### Without a review

An administrator can turn off **Require review** in **Admin**, **Marketplace**. From then on, anyone publishes a bot, a skill or an automation for the whole company at once, and
goes on changing it. Changes to the instructions and to what a team shares are still reviewed.

What nobody has looked at is under **Not verified** in **Reviews**. Open one and turn on **Verified** if it is good. Then:

- It loses **Not verified** in the Marketplace, comes first there and shows with the filter **Only verified**.
- This version stays in use. Later changes of its author wait for a review.

What a content editor or an administrator publishes or approves is verified from the start. A bot can only be verified if the skills it needs are. If you take that away, its author can
change it again without a review.

If you turn **Require review** on again, what is there stays in use. Its authors' changes wait for a review.

### What everyone has

In **Admin**, **Marketplace**, search for a bot or a skill under **Everyone has these** and choose **Add**. All accounts and team spaces have it at once, new accounts too. They always
use the current version, and nobody can remove it. This verifies it.

A team lead or a content editor does the same for a team: open the bot or the skill in **Marketplace** and turn on **The whole team has it**.

### Icons

The company's cheapest model chooses the topic of a skill or a shared automation once, and its icon if its author chose none. It costs about 0.0002 USD, on the author's spending. Without a
model, the words in the name and the description decide.

### Feedback

Administrators also find **Feedback** here, sent from the menu behind people's names, with up to 4 screenshots. Each message says who wrote it, on which page and with which model, browser and
version. What is in the chat is not added, but a screenshot can show it. **Done** takes a message off the list. It is deleted 90 days later.

To make an issue of each message in ClickUp, GitHub, Linear or any other tool, use a small app:

1. Connect the tool for the company in [**Tools**](tools.md). If each person signs in to it themselves, connect your own account too, and do not share the app: then it uses your sign-in.
2. Ask your own assistant, for example: "Make an app that makes a ClickUp task in the list Feedback from each feedback". Then choose **Allow** in the chat. Whoever owns the app has to be an
   administrator.
3. In **Admin**, **Reviews**, **Feedback**, choose the app in **Send to**. The choice appears once you have an app.

New messages then show an arrow that opens the issue. If the app fails, Maloka tries again for about 15 hours, and the message shows why. **Try again** sends it at once.
The issue has the person's name, and everyone who can read the issue sees it. Developers find what the app receives in [feedback](../develop/feedback.md).

## Remove someone

1. In **Admin**, **People**, open the person and choose **Remove access**. They are signed out, and their assistant, automations and apps stop. What they
   shared from their own account stops opening. Their data stays.
2. If others need one of their apps, [give it to someone](control.md#apps).
3. If nothing else is needed, an owner chooses **Delete their data** and types the person's email. This deletes their chats, files, automations and all their apps.

**Restore access** undoes the first step. To find the person again, search for the name or show **No access**. Nothing undoes the third step in the product, though
[backups](../operate/backups.md) keep a copy for some time. What they published for the company, their notes in shared memory, their spending and
their entries in the activity log stay.

## Other things in a person's page

- **Stop assistant** turns off an assistant that is running, also in the middle of its work. It turns on again when the person returns, and by itself
  if it has automations.
- **Assistant version** puts one person on another version, if the server has several. See [update](../operate/update.md).
- **Virtual screen (optional)** is described in [tools](tools.md#the-assistants-screen).

## People's own computers

To sign out one computer of a person, open them in **Admin**, **People** and choose **Sign out** under **Computers**.

People can use their own computers [from their other devices](../guide/devices.md#your-other-computers). Each allows it on the computer itself. To turn it off for the
whole company, open **Admin**, **People** and switch off **Use computers from other devices**, below the list. You do not see the switch if the server has no address for it: `APPS_URL` in the [settings](../operate/settings.md).

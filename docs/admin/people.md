# People, teams and reviews

**Admin** is in the menu behind your name. Administrators and owners see all of it. Content editors see **Reviews**, **Instructions**, **Company files** and
**Home screen**.

## Roles

Set a role in **Admin**, **People**: open the person and choose it under **Role**. New people start as members, except the owners and administrators named in the server's settings.

| Role | May do |
| --- | --- |
| **Member** | Use the assistant and what is shared with them. Propose bots, skills and changes to the instructions |
| **Content editor** | Also change the instructions, the company's notes, company files and the home screen, and decide on proposals. Sees no spending, people or keys |
| **Admin** | Also manage people, teams, connections, programs, chat apps, models, limits and apps, and read the activity log |
| **Owner** | Also decide who is an admin or an owner, remove an admin's access, and delete the data of someone who left |

No role shows you other people's conversations. What the person who runs the server can reach is in [security](../operate/security.md).

There is always at least one owner. The people in `OWNER_EMAILS` and `ADMIN_EMAILS` get their role back each time they sign in, so change those in the
[settings of the server](../operate/settings.md), not here.

## Add people

Anyone with an address of an allowed domain can sign in without being added. Add people first if you want them to have a team or a limit from the start:

1. In **Admin**, **People**, choose **Add people**.
2. Paste their email addresses, up to 1000 at a time.
3. Choose a **Team** if they share one, and add them.

No invitation is sent. Tell them the address of the product.

To change several people at once, select them in the list: you can add them to a team, remove them from one, or set their **Monthly limit**. With nobody selected,
**Export** downloads the list as a file for a spreadsheet, with what each spent this month.

## Teams

A team is a group of people to share with. Bots, skills, connections, programs, instructions and notes given to a team reach whoever joins it, and leave with
whoever goes. A team has no assistant of its own: that is a [team space](../guide/teams.md), which people create themselves.

In **Admin**, **Teams**, write a name and choose **Add team**. Open the team to add people and to choose **Models they can use**. Someone in several teams can use the
models of all the teams that have a list. A team with **All models** does not widen another team's list.

**Delete team** leaves the team's bots, skills and automation templates with the people in it, for them alone: they keep using them, and the author and the
team leads own them. If the author has left, whoever deletes the team owns them too. What waited for a review becomes its author's own copy. What someone shared with
the team stays with its owner and with the people in the team. The team's limit, instructions, notes, connections and programs are deleted.

### Team leads

A team lead looks after one team, with any role. To make someone a lead, open them in **Admin**, **People**, and mark **Team lead** next to the team.

They work in **Settings**, **Teams I lead**. There they add and remove people, write the team's instructions, and see roughly what the team spent this month. The amount is in
whole dollars, and only appears from three people on. They also publish bots and skills for the team, and find the proposals for it in **Marketplace**, under **In review**. Only an administrator removes a team lead.

## Reviews

What members want to share with the company waits in **Admin**, **Reviews**: bots, skills, automations and changes to the instructions. The menu behind your name shows how many wait.

Open a proposal to read all of it, then choose **Publish**, or **Ask for changes** and write what should change. The author reads your note and can send it again.
Read skills with care: their files run in the environment of whoever uses them.

Administrators also find **Feedback** here, sent from the menu behind people's names. **Done** deletes a message.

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

# Team spaces and teams

A team space is an assistant that several people share, with its own chats, files, automations and connections.

## Create a team space

1. Select the name at the top of the sidebar and choose **New team**.
2. Give it a name and choose **Create**.
3. Add people by name or email. They have to have signed in to Maloka once, or have been added by an administrator.

You can own up to 5 team spaces.

## Switch

The top of the sidebar shows where you are. Select it to go to another space, or to **Personal**, your own assistant. With many spaces there is a search, and those you used last come first.

![The menu at the top of the sidebar, open in a team space, beside a chat between two members](../images/teams.webp)

Every member sees every chat in the space, also those from before they joined. Each message shows who wrote it.

## What members can do

| | Can read | Can chat and edit | Owner |
| --- | --- | --- | --- |
| See chats, files and usage | Yes | Yes | Yes |
| Chat, change files, share | No | Yes | Yes |
| Change the name, instructions, connections and API keys | No | Yes | Yes |
| Add and remove members, change roles, delete the space | No | No | Yes |

New members start with **Can chat and edit**. An owner changes that under **Team settings**, in the same menu. **Copy link for members** there copies a link that opens the space. It lets nobody in who is not a member.

In the same place, **Instructions for the assistant** says what the assistant should know in every chat of this space.

## Leave or delete

- **Leave** is under **Team settings**. The last owner has to make someone else **Owner** first.
- **Delete team space** is for owners. It deletes the space's chats, files, automations and apps for all members, for good. If it stops halfway, choose it again. A space that is already gone from the list and shows **Not fully deleted** in **Admin**, **People** is finished there by an owner of the company, with **Finish deleting**.

## Teams

A team is a list of people who share things, not a place to work in. It has no chats. Administrators create teams, and some have a team lead.

| | Team space | Team |
| --- | --- | --- |
| Who creates it | Anyone | An administrator |
| What it is for | Working in the same chats and files | Giving a group of people the same things |
| What you get | A shared assistant | Files, bots, skills, connections, instructions and [team notes](memory.md) for your own assistant |

You can also [share](files-and-sharing.md) files, chats, pages and apps with a team. What a team has comes and goes with membership. Being in a team does not put you in a team space.

## Files of a team

In **Library**, **Files**, choose your team instead of **Me**. What is there, everyone in the team can open, and so can their assistants. Guides, price lists, templates and
summaries of a project fit well.

- **Add** adds files or a whole folder. A file can have up to 20 MB, and a team up to 500 MB in 2,000 files.
- Everyone in the team can add, replace and delete. After you delete something, choose **Undo** in the message that appears.
- To replace a file, add one with the same name. **Previous version** in its menu goes back to the one before.
- You can ask the assistant too: "Save this summary for the Harbor team". It also saves on its own what clearly belongs to the team, and says so. It never replaces a version that it
  has not read.

![The files of a team in the Library: two repositories, a folder and some documents](../images/team-files.webp)

## Repositories of a team

This is optional, for teams that keep their documentation or code in GitLab or GitHub. The team lead chooses **Add**, **Repository**, and picks up to 10. Each member's assistant then has them,
and brings what is new by itself.

- Everyone uses their own account. If you have not connected GitLab or GitHub yet, the repository shows **Connect**. Without access to it there, you do not get it here.
- **Save decisions here**, in the menu of a repository, makes it the place for what the team decides, its documents and its tasks. Assistants then write there, and the team's
  [memory](memory.md) takes no new notes. One repository of a team can have this.
- Assistants publish directly, in the name of whoever they work for. When two change the same lines, the assistant puts both together. Where the repository does not allow
  publishing directly, it opens a merge request or pull request.
- An `AGENTS.md` in the repository tells assistants how the team works in it.

An administrator adds [GitLab or GitHub](../admin/tools.md) first.

## If you lead a team

**Settings**, **Teams I lead** lets you add and remove members, write the team's instructions, decide on those that others suggest, and go to its files. You also see what the team spent this month, in whole dollars, if it has at least 3 people. You do not see its members' own chats or files. [People](../admin/people.md) has more about roles.

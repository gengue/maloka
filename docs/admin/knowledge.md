# What every assistant knows

Four pages in **Admin** decide what assistants know about your company and what people see first.

| Page | For | When the assistant reads it |
| --- | --- | --- |
| **Instructions** | What the company does, how it writes, its rules | In every chat |
| **Company files** | Long documents: price lists, guides, policies | When a question needs them |
| **Memory** | Single facts that change, such as a price or who is responsible | When a question may depend on them |
| **Home screen** | The company's name and logo, an announcement and suggested prompts | Never. It is for people |

Never put passwords in any of them. Except for a team's instructions, everyone in the company can see what is there.

## Instructions

Write the text under **For everyone**. The buttons above it, such as **+ What we do** and **+ Rules**, add a heading to start from. Keep it under about 600 words, because it
is read in every chat. Put long texts in **Company files**.

Each team can have its own text under **For one team**. It is added to the company's, only for people in that team. Its team leads can change it too.

New chats start with the saved text. **Version history** shows earlier texts, and **Use this text** puts one in the box for you to save.

People see these texts in **Settings**, **About you**, and can suggest a change. It arrives in [Reviews](people.md#reviews). If the text changed after someone suggested theirs, Reviews says so and shows both.

If the server is connected to your records about people (`PROFILE_URL` in the [settings](../operate/settings.md)), each assistant also knows what they say about its person.

## Company files

Add them with **Add**, as files or as a whole folder. They are shown in their folders, and the search looks in all of them. Click a file to read it. If it is text, such as
Markdown, **Edit** changes it. If a colleague saved the same file meanwhile, you choose which text stays. A file can have up to 20 MB, and all of them together 500 MB. A file with
the same name replaces the earlier one. Files whose name starts with a dot are left out.

Assistants can read them and not change them. Everyone in the company can open them.

## Memory

The company's memory is a list of short notes. Assistants save them while they work, and nobody has to approve them. In **Admin**, **Memory**, under **Notes**, you can add, correct and
delete them. Content editors do the same in **Settings**, **Memory**, **Company**. A team's notes are only seen by the people in it, and administrators are no exception.

If a note says **Contradicts another note**, choose **Keep this** on the right one. How notes work, and how to get one back, is in [memory](../guide/memory.md).

![Admin, Memory: two chat groups that are read, and the company's notes](../images/memory.webp)

### Learn from chats

The company's memory can also learn from groups in Google Chat and Slack. It is off until you turn on a group.

1. In **Admin**, **Connections**, set up Google Workspace, with its part **Google Chat**, or Slack. The form shows the steps. Create the Slack app in your company's own
   workspace, or Slack allows only one request a minute.
2. In **Settings**, **Connections**, sign in to it with your own account.
3. In **Admin**, **Memory**, turn on each group to read under **Learn from chats**.

The list only has groups that you are in, that anyone in the company can join, and that have nobody from outside. For some groups, Google Chat does not say whether the whole
company can join, and you are asked to confirm it. This is checked again before every reading.

A new group is read from 30 days back. After that, all are read every night after 4:00, or at once with **Read now**. The first model of the company takes out the lasting facts,
such as rules, prices, dates and who is responsible. Messages are not kept. Each note links to the message it comes from.

- Everyone in the company sees these notes.
- Groups are read with the connection of whoever turned them on, and the cost counts for that person's spending and limits. If they leave the group or stop being an administrator,
  the page says so. Another administrator turns the group off and on again.
- These notes never replace what a person wrote. If a later message contradicts it, both stay until someone chooses.
- What counts is when a message was written. An old message that is read late never replaces newer notes.
- Once a week, the same model removes company notes that nobody needs any more, from chats and from assistants. It leaves what people wrote by hand. What it removed is under **Removed** for 30 days, with **Restore**.
- When you turn a group off, its notes stay. The button beside it, such as **Remove its 12 notes**, takes them away.
- In Slack, answers are missed if their thread began more than two weeks before the last reading.

## Home screen

- **Company**: your company's name and logo, both optional. They take the place of Maloka's at the top left of the simple view, name the company menu of the advanced view,
  and appear on what people share with a link, also for people outside. If the logo already contains the name, leave the name empty. Only administrators see this part.
- **Announcement**: up to 500 characters, shown in the simple view above a new chat until each person closes it. A new text appears again for everyone. To take it away, empty the box and choose **Remove**.
- **Suggested prompts**: up to 12 buttons under the box of a new chat in the simple view. Each has a button text and what it asks the assistant. Without any, a few examples appear.

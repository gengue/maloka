# Projects

A project is something you work on for a while, such as a new website. It keeps its goal, its files and its chats together, so that no chat starts from zero.

Three things are easy to tell apart:

- **Project**: what you work on. It ends.
- **Bot**: who knows how to do something. It works in any project. See [bots and skills](bots-and-skills.md).
- **Chat**: one conversation. It can be loose, with a bot, or in a project.

## Start one

1. Next to **Projects** in the sidebar, select **+**. Without projects yet, select **New project**.
2. Give it a name. The square next to it is its icon: select it to choose another.
3. Under **Goal**, write what should be true at the end. All the chats of the project know it.
4. If it is about code, select **+** with the branch (**Add a repository**) and choose its repositories from GitLab or GitHub, or paste an address.
5. Select **Create**.

Its main chat opens, and the assistant starts with the goal.

## In a folder that you have

A new project gets a folder of its own. To use another one, select **Folder** in **New project**.

![The folder step of New project: a field to find a folder, the folders and the button to use one](../images/new-project.webp)

- **Find it**: write a part of its name. The button at the bottom says which folder it takes, for example **Use “boat-checks”**.
- **Look around**: select a folder to open it, or a name over the list to go back to that one.
- **Paste a path**, such as `~/code/shop`. **Tab** completes what you write, as in a terminal, **Enter** opens the folder and **Backspace** in the empty field goes one up.
- **New folder** makes one in the folder that is open.

In the cloud you can choose among your own files. The arrow at the top goes back without choosing.

In a folder that already has files, the goal waits in the message box and nothing starts until you send it. Each folder can have one project.

## On your computer

A project can also be on [a computer of yours](devices.md#your-other-computers), for example in a folder that already has a repository.

1. In **New project**, select **Cloud** and then the computer.
2. The rest is the same. Without choosing a **Folder**, it gets a new one in `Maloka`, in your home folder there.
3. Its repositories are copied into the folder of the project, with the access to git that the computer has. If it has none for a repository, the project is made without it and the page says why.

The laptop sign next to its name in the sidebar says that it is there. It works while that computer is on, with your company's app open. Otherwise it says **Offline**: you can read its chats, but not go on.

Making, changing, archiving or restoring the project never changes the files that are in your folder. Only the assistant does, when you ask for work.

Some things are only for projects in the cloud: **Starts by itself** and teams. To take a repository away, delete its folder there. If you use your own subscription there, a chat does not know the goal: write it in its first message.

## Work in it

![A project with its main chat: a bot has a question over the message box, and another chat is working](../images/project.webp)

Write in the main chat what you need next. To have a bot do a part, write **@** and choose it: it works in this project, in a chat of its own, and its answer arrives there. In a folder of your computer, the bot starts a new chat each time.

For something apart, point at the project in the sidebar and select **+**. That chat works with the same files.

At the top right, the number shows how many chats the project has. Select it to see them all. Those that are working, or wait for you, show over the message box by themselves.

When a bot has a question or needs your OK, it shows over the message box of the chat that gave it the job. Answer it there: you do not have to open the bot's chat. Sometimes the assistant answers first, when that chat already has the answer.

In the sidebar, a line under the project says how it is: who works, who has a question, or what finished while you were away. Without news there is no line. An orange number says how many chats of the project wait for your answer. Select it to open the first.

To bring in a chat that you already have, open its **…** menu and select **Move to a project**. The same menu takes it out.

## Change it

Select the gear at the top right. There you change the name, the icon, the goal and the repositories, and see what the project does by itself. **+** under **Starts by itself** adds an [automation](automations.md).

The files of a project are in a folder with its name, in **Library**, **Files**.

## Work with others

Only you see your projects. To work on one together, make it in a [team space](teams.md): everyone there sees it.

## Put it away

Select the gear and then **Archive project**. Its chats leave the sidebar, what is running stops and its automations wait. Its files stay.

To read it again, select **archived** under your projects. **Restore** brings everything back, and the automations that were on go on.

A chat can only move to a project in the same place: the cloud, or that computer.

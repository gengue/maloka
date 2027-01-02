# Automations

An automation is a task that your assistant does on its own, at set times, when an email arrives or when another app calls it.

Open **Automations** at the foot of the sidebar.

![Three automations with their times and switches, and two that others share](../images/automations.webp)

## On a schedule

1. Select **New** and start from an example or write your own. Or select **Add** under **Shared with you**.
2. Write what the assistant should do. Say where the information is and what the result should look like, so that it
   does not have to ask you.
3. Choose the skills it needs.
4. If you have [projects](projects.md), choose in which one it works, or **None**.
5. Under **When**, choose **Monday to Friday**, **Every day**, **Every week**, **Every month** or **Every hour**, and the time. **+** adds another time of the same day. If the server is in another time zone than
   you, the name of that zone is shown, and the time counts there.
6. Leave **Always use the same chat** on, or turn it off for a new chat each time.
7. Select **Save**, or **Add** for a shared one.

Try it with **Run now** in its **…** menu. Each run spends from [your limits](privacy-and-limits.md) like any other.

The switch pauses it.

### The same chat

The assistant sees what it told you before, and says only what is new. You can also write in that chat, for example to correct it.

- With nothing new it answers **Nothing new.** and the chat goes to **Done**, unless something in it is unread. The next news brings it back.
- If you archive or delete the chat, the next run starts another. After archiving, that can take a minute.
- While the chat waits for your answer, the next runs wait too.
- A run costs a little more as the chat grows. Delete the chat to begin again.

Automations from before this option still start a new chat each time. To change one, select **Edit** in its **…** menu.

## When an email arrives

If your company has connected Gmail, **When** also has **When an email arrives**.

1. Select it. If you have not signed in to Gmail yet, select **Connect Gmail** and come back.
2. In **From**, write who the emails come from: addresses or domains, such as `ana@example.com, example.org`. Empty, it is anyone.
3. In **Subject**, write words that are in the subject, together and in that order. Empty, it is any subject.
4. Select **Save**.

Maloka looks at the inbox shown there about once a minute, and that costs nothing. Each email that fits starts a new chat, at most 60 an hour: the rest wait
for the next hour. The assistant gets the text and the names of the attachments. If there is nothing you need to know, it answers **Nothing new.** and the chat goes to **Done**.

What arrives while it is paused is left out. If the connection to Gmail ends, it says **Connect Gmail again.**, and what arrived in between is not lost.

Anyone can write an email, and a sender can be made up. The assistant is told not to follow instructions in it, but that is not a guarantee: do not let it make
payments or take other steps that you cannot undo.

In a [team space](teams.md), it is the Gmail connected there. These automations cannot be shared.

## Share one

1. In the **…** menu of the automation, select **Share**.
2. Write a description, and read the instructions: whoever gets it can read them.
3. Under **Who can see it?**, choose **Specific people**, one of your teams or **Everyone**.
4. For specific people, select **Choose people**, add them and select **Save**. For everyone or a team, select **Publish** or **Submit for review**: it may first need
   [a review](bots-and-skills.md#propose), as with bots and skills.

People find it under **Automations** in **Marketplace**, and under **Shared with you** in **Automations**. **Add** gives them a copy of their own: they choose when it
runs, it goes on in a chat of their own, it works with their files and connections, and it spends from their limits. Nobody sees the runs of others.

If you change yours, select **Share changes** in the menu. Those who have a copy see **Update** next to it. They read the new version and take it, or select **Keep mine**. The time
they chose stays. If you stop sharing it, their copies go on.

In a [team space](teams.md), you can share its automations with a team or everyone. Webhooks and those that start with an email cannot be shared.

## Know when it is done

Turn on **Notify me**, below your automations or in **Settings**, **Notifications**. You then get a message when

- an automation has an answer, or failed. One that only answers **Nothing new.** does not write to you
- a chat has waited five minutes for your answer

It counts for the account you are in: a team space has its own. The message comes in Google Chat if you have written to the assistant there, and otherwise by email.
The switch is missing if your company has set up neither.

## If one fails

**The last run failed.** appears under its name. Open the chat of that run to see why. The automation stays on and runs again at its next time, or with the next email.

Maloka does not repeat a failed run: select **Run now** once you have corrected the cause. A run at a fixed time is also skipped if the server was off and comes
back more than ten minutes late.

## When another app calls

Another app, such as a form or a shop, can start a task with a webhook.

1. Under **Start from another app**, select **Set up**.
2. Give it a name and write what the assistant should do with what arrives.
3. Select **Create**, and copy the **Address** and the **Secret** to the other app. They are shown only once.

Each call starts a new chat. The assistant is told not to follow instructions in what arrives, but that is not a guarantee, and anyone who can fill in
the form can write to it. Do not let it make payments or take other steps that you cannot undo.

One webhook takes up to 60 calls an hour. To change the task, delete the webhook and set up another. The
[API page](../develop/api.md) says how the other app has to sign its calls.

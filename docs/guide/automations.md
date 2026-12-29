# Automations

An automation is a task that your assistant does on its own, at set times or when another app calls it.

Open **Automations** at the foot of the sidebar.

![Three automations with their times and switches, and two that others share](../images/automations.webp)

## On a schedule

1. Select **New** and start from an example or write your own. Or select **Add** under **Shared with you**.
2. Write what the assistant should do. Say where the information is and what the result should look like, so that it
   does not have to ask you.
3. Choose the skills it needs.
4. Under **When**, choose **Monday to Friday**, **Every day**, **Every week** or **Every hour**, and the time. If the server is in another time zone than
   you, the name of that zone is shown, and the time counts there.
5. Select **Save**, or **Add** for a shared one.

Try it with **Run now** in its **…** menu. Each run is a new chat in the sidebar, and spends from
[your limits](privacy-and-limits.md) like any other.

The switch pauses it.

## Share one

1. In the **…** menu of the automation, select **Share**.
2. Write a description, and read the instructions: whoever gets it can read them.
3. Under **Who can see it?**, choose **Specific people**, one of your teams or **Everyone**.
4. For specific people, select **Choose people**, add them and select **Save**. For everyone or a team, select **Publish** or **Submit for review**: it may first need
   [a review](bots-and-skills.md#propose), as with bots and skills.

People find it under **Automations** in **Marketplace**, and under **Shared with you** in **Automations**. **Add** gives them a copy of their own: they choose when it
runs, it works with their files and connections, and it spends from their limits. Nobody sees the runs of others.

If you change yours, select **Share changes** in the menu. Those who have a copy see **Update** next to it. They read the new version and take it, or select **Keep mine**. The time
they chose stays. If you stop sharing it, their copies go on.

In a [team space](teams.md), you can share its automations with a team or everyone. Webhooks cannot be shared.

## Know when it is done

Turn on **Notify me when done**, below your automations. It covers all your scheduled automations, and sends the answer or says that it failed.

The message comes in Google Chat if you have written to the assistant there, and otherwise by email. The switch is missing if your company has set up neither.

## If one fails

**The last run failed.** appears under its name. Open the chat of that run to see why. The automation stays on and runs again at its next time.

Maloka does not repeat a failed run: select **Run now** once you have corrected the cause. A run at a fixed time is also skipped if the server was off and comes
back more than ten minutes late.

## When another app calls

Another app, such as a form or a shop, can start a task with a webhook.

1. Under **Start from another app**, select **Set up**.
2. Give it a name and write what the assistant should do with what arrives.
3. Select **Create**, and copy the **Address** and the **Secret** to the other app. They are shown only once.

Each call starts a new chat. The assistant is told not to follow instructions in what arrives, but that is not a guarantee, and anyone who can fill in
the form can write to it. Do not let it make payments or take other steps that you cannot undo.

One webhook takes up to 60 calls an hour. **Notify me when done** does not cover them. To change the task, delete the webhook and set up another. The
[API page](../develop/api.md) says how the other app has to sign its calls.

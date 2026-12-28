# Automations

An automation is a task that your assistant does on its own, at set times or when another app calls it.

Open **Automations** in the menu behind your name.

## On a schedule

1. Select **New** and start from an example or write your own. Or select **Use template** under **Templates from your company**.
2. Write what the assistant should do. Say where the information is and what the result should look like, so that it
   does not have to ask you.
3. Choose the skills it needs.
4. Under **When**, choose **Monday to Friday**, **Every day**, **Every week** or **Every hour**, and the time. If the server is in another time zone than
   you, the name of that zone is shown, and the time counts there.
5. Select **Save**.

Try it with **Run now** in its **…** menu. Each run is a new chat in the sidebar, and spends from
[your limits](privacy-and-limits.md) like any other.

The switch pauses it. **Share** in the menu offers it to a team or everyone as a template. People who use the template get their own copy, so later changes
to yours do not reach them.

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

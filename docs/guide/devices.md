# Phone, computer and screen

You can use your assistant from a browser on any device, from the T3 Code apps, or from your company's own app if it offers one.

## T3 Code on a phone or computer

T3 Code has apps for Mac, Windows, Linux, iPhone and Android. They show your chats in T3 Code's own interface. The assistant still works in the cloud.

1. Install T3 Code.
2. In Maloka, open **Settings**, **Devices**. Under **Phone and email**, next to **Desktop and phone apps**, select **Connect**.
3. On a phone, scan the code with the T3 Code app. On a computer, select **Open on this computer**.

The code works once and for a few minutes. Do not send it to anyone: it opens your account.

If you lose a device, select **Disconnect all**. This disconnects every app, and each one needs a new code.

If there is no **Connect** button, your company has not turned this on. It is only for your own account, not for team spaces.

## Where a chat works

Before a new chat starts, the button above the box says where it works. Select it to choose:

![The menu of places, with the cloud and two computers](../images/places.webp)

- **Cloud**: a private computer in your company's cloud. It keeps working after you close the page.
- **A computer of yours**, by its name: with the files and programs of that one. It has to be on, with your company's app open. If it is not, the menu says since when.
  In the app, the computer in front of you is marked **This computer**. In a browser it has only its name, like the others.
- **A server of yours**, by its name: with the assistants installed there.

A web page cannot open the files of a computer, so each one needs your company's app, which is not the T3 Code app. In a browser, select **Add a computer** to get it
(**Get the app**, if your company does not let you use a computer from other devices). Then open it, write your company's address, the one you see in your browser, sign in there, and
confirm with **Continue**. Only continue if you have just opened the app.

On a computer the assistant works in the folder `Maloka` in your home folder, and starts with **Ask every time**. It can reach your other files too,
so read what it asks before you agree.

A chat stays where it started. Team spaces always work in the cloud.

In the app's advanced view, the menu of a chat can open it in a window of its own, with **Pop out into window**.

## Your other computers

You can ask from your phone, a browser or another computer, and the assistant works on the computer you choose. It has the same models, skills and connections there as in the cloud.

1. In a new chat, open the menu of places and select **Add a computer**.
2. On the computer you want to use, which can be the one in front of you, install the app from the address it shows and sign in with the same account.
3. There, the app asks if your other devices may use that computer. Select **Allow**.

The page where you started then says that it is ready. You can allow it only on the computer itself, and nobody else can use it.

**Settings**, **Devices**, **Computers** lists them all:

- **Use from other devices** turns it on or off for the computer in front of you.
- In the menu of another one, **Turn off** stops its use from elsewhere, **Rename** changes its name, and **Sign out** also ends the app's access to your account.

If a computer says that it has to be updated, install the newest app there. If there is no **Add a computer** in **Settings**, your company has not turned this on.

## Your servers

This is for people who work with SSH. Open **Settings**, **Devices**, and under **Servers** select **Connect a server**.

- **In your company's app**, write what you would give to `ssh`, like `me@example.com`. The app lists the names in your SSH settings and what is on in your Tailscale network.
  It asks for a password if there is no key, and forgets it when you close the app. The first time it installs T3 Code there, which takes a minute or two.
- **In a browser**, or with **Use a link**, write the link that `t3 serve` shows on that server. Your computer must reach that address, for example over Tailscale.
  A page with https can only use links with https.

The chat uses the assistants installed on that server, such as Claude Code or Codex, with the accounts signed in there. Your company's skills, connections and
limits do not apply. Chats that T3 Code already had there show too.

If T3 Code already runs on the server, the app uses it and leaves it running. If not, the app starts it, and **its work stops when you close the app**.

If the app says that an older T3 Code is running there, update it or use its link. When the app starts T3 Code on a server, an older version installed there can no
longer open the same chats until you update it.

Each app or browser has its own list of servers. Removing one from it deletes nothing on the server.

## The assistant's screen

An administrator can give your assistant a screen with a browser and office programs. You can watch it and use it yourself, for example to sign in to a website.

1. In a chat, open the **Side panel** and select **Screen**.
2. Select **Take control** to use the mouse and keyboard. The assistant's screen tools stop, but it can still work with files and commands.
3. Select **Give back control** when you are done. Closing the screen also gives it back.

All your chats share this one screen and take turns. A website that you sign in to there stays open to your assistant, so sign out
if it should not use it again. Team spaces have no screen.

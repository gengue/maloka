# Phone, computer and screen

You can use your assistant from a browser on any device, from the T3 Code apps, or from your company's own app if it offers one.

## T3 Code on a phone or computer

T3 Code has apps for Mac, Windows, Linux, iPhone and Android. They show your chats in T3 Code's own interface. The assistant still works in the cloud.

1. Install T3 Code.
2. In Maloka, open **Settings**, **Connections**. Under **Desktop, phone and email**, next to **Desktop and phone apps**, select **Connect**.
3. On a phone, scan the code with the T3 Code app. On a computer, select **Open on this computer**.

The code works once and for a few minutes. Do not send it to anyone: it opens your account.

If you lose a device, select **Disconnect all**. This disconnects every app, and each one needs a new code.

If there is no **Connect** button, your company has not turned this on. It is only for your own account, not for team spaces.

## Cloud or this computer

A new chat asks where it works:

- **Cloud**: a private computer in your company's cloud. It keeps working after you close the page.
- **This computer**: with the files and programs of the computer in front of you. It stops when the app closes or the computer sleeps.

**This computer** needs your company's app, which is not the T3 Code app. Select **This computer** to download it, or to see that you have to ask your
administrator. Then open it, write your company's address, the one you see in your browser, sign in there, and confirm with **Continue**. Only continue if you have just opened the app.

On your computer the assistant works in the folder `Maloka` in your home folder, and starts with **Ask every time**. It can reach your other files too,
so read what it asks before you agree.

A chat stays where it started. Team spaces always work in the cloud.

## Your own devices

A chat can also work on a server or another computer of yours. Select **+** beside **Cloud** and **This computer**, or open **Settings**, **Connections**, **My devices**, **Add device**.

- **In your company's app**, write what you would give to `ssh`, like `me@example.com`. The app suggests the names in your SSH settings and the devices that are on in your Tailscale network.
  It asks for a password if there is no key, and forgets it when you close the app. The first time it installs T3 Code there, which takes a minute or two.
- **In a browser**, or if you prefer, write the T3 Code link that `t3 serve` shows on that device. The address must be one that your computer can reach, for example over Tailscale.
  A page with https can only use links with https.

The chat uses the assistants installed on that device, such as Claude Code or Codex, with the accounts signed in there. Your company's skills, connections and
limits do not apply. Chats that T3 Code already had there show too.

If T3 Code already runs on the device, the app uses it and leaves it running. If not, the app starts it, and **its work stops when you close the app**.

If the app says that an older T3 Code is running there, update it or use its link. When the app starts T3 Code on a device, an older version installed there can no
longer open the same chats until you update it.

Each app or browser has its own list. Removing a device from it deletes nothing on the device.

To sign a computer out from somewhere else, open **Settings**, **Connections**, **Computers** and select **Sign out**.

## The assistant's screen

An administrator can give your assistant a screen with a browser and office programs. You can watch it and use it yourself, for example to sign in to a website.

1. In a chat, open the **Side panel** and select **Screen**.
2. Select **Take control** to use the mouse and keyboard. The assistant's screen tools stop, but it can still work with files and commands.
3. Select **Give back control** when you are done. Closing the screen also gives it back.

All your chats share this one screen and take turns. A website that you sign in to there stays open to your assistant, so sign out
if it should not use it again. Team spaces have no screen.

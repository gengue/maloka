# Several servers

One server is enough to begin. When it gets full, or some people need a larger one, add another in **Admin**, **Server**. Maloka itself, its database and
the [apps](../guide/apps.md) stay on the first server. The others only run assistants.

## Add a server

You need:

- Any Linux server with Docker 28 or later, from any provider, for this use alone. No port has to be open: the server calls Maloka.
- The same kind of processor as the first one, x86-64 or arm64.
- A way to reach `APP_URL` over HTTPS.
- gVisor, if the first one uses it.
- The network `10.<SUBNET>.0.0/16` free, as on the first one.

Choose **Add server**, give it a name, and run the command it shows on the new server. The command works once, for 10 minutes. Maloka then sends the images
of the assistants, which takes some minutes, and the dot turns green.

A server can be for everyone or for one team, for example a large one for developers.

## Who goes where

A new person goes to a server the first time they use their assistant: the one of their team if there is one, or else the one with the most room. A
[Power](../admin/people.md#sizes) assistant counts as four Normal ones. From then on they stay there, and nobody is moved without an administrator.

To move someone, open them in **Admin**, **People** and choose another **Server**. Maloka waits until their assistant has nothing to do and no copy is
being made, turns it off, copies their files and chats, and checks that both copies are the same. Only then does it use the new one. They cannot use
the assistant meanwhile, which takes a few minutes. If something fails, or you stop it with **✕** in their page, they stay where they were. The old files are deleted after 7 days.

**New assistants** turns off that new people go to a server. **Move everyone** empties it. An empty server can be removed.

## When a server does not answer

The people on it read "The server of your assistant does not answer", and everyone else goes on. It connects again by itself when it is back. Its log is in
`docker logs workspace-worker`, on that server.

If it is lost for good and there are [backups](backups.md), open it in **Admin**, **Server** and choose **Bring people back**. Everyone on it goes to the other
servers with their files from the last copy.

Someone without a copy stays where they are, and their page in **Admin**, **People** says so. **Start with empty files**, there, gives them a new
assistant on another server, without their files and chats. Their old files are not deleted from the lost server, in case it comes back, nor from one that they
left in the last 7 days. To move the person to that server again, first save what they need from the volume `workspace-home-NUMBER` and remove it: the message says which one.

## Update

[Updating](update.md) Maloka on the first server is enough: the others get the new images from it. If a server says that it runs an older version, choose
**Connect again** and run the new command there. Its people and files stay.

Old images stay on each server until you [remove them](backups.md#when-the-disk-is-full).

## Take a server out

Choose **Move everyone**, wait until it has nobody, and choose **Remove**. Then, on that server, `docker rm -f workspace-worker`. The old files of the people who
were there are still on its disk.

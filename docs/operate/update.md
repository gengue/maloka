# Update

An update has two parts: Maloka itself, and the image of the assistants. People's files and chats stay where they are.

## Update Maloka

1. Make a copy: **Admin**, **Server**, **Back up now**. Wait until **Last copy** shows the new time, and do not go on if it
   failed. Without [backups](backups.md), copy at least the database, and go on only if this says "copied":

       docker compose exec -T postgres pg_dump -U postgres --clean --if-exists postgres > before-update.sql && echo copied

2. Note the version you have: `git rev-parse HEAD`.
3. Get the new one and build its images:

       git pull
       scripts/images.sh               # and "scripts/images.sh screen" if you use screens
       scripts/version.sh image        # the name of the new image

4. If that name is not in `ENVIRONMENT_IMAGES`, change it in `.env`. Leave the old name behind the new one, separated by a comma, to be able to go back.
5. Run `docker compose up -d --build`.

With [several servers](servers.md), do this on the first one only.

Maloka is away for some seconds and changes its database by itself. Assistants stay on, but an answer in progress can fail.

## New image for the assistants

The first name in `ENVIRONMENT_IMAGES` is the default. An assistant changes to it the next time someone opens it after the update, but not while it is
working. Apps use the default too.

Before T3 Code's version changes, the assistant copies T3 Code's data to `~/.t3-copies`. That takes space from the space for the person's files.
The next update deletes that copy after making its own, so an assistant can only go back to the version it had before the last update.

## One person first

1. Build the new image, and put its name **after** the current one in `ENVIRONMENT_IMAGES`.
2. Run `docker compose up -d`.
3. In **Admin**, **People**, open the person and choose it under **Assistant version**. The field appears only when there are two or more images.
   Their assistant is stopped at once, also if it is working.
4. When it works, put the new name first. Set the person back to **Default**.

The web pages are always those of the Maloka that is running.

## Go back

**The assistants:** put the old name first in `ENVIRONMENT_IMAGES` and run `docker compose up -d`. If T3 Code's version changes, its data goes back to the copy
made before the update. Chats made in between are set aside in `~/.t3-copies`. They stay there until the assistant leaves
the version they were made with for a later one. Files in `~/work` stay as they are.

**Maloka:** the database only moves forward. If files were added to `apps/server/db/migrations` since your old version, the old version may not work with the
changed database. The safe way back is to [restore](backups.md#bring-everything-back) the copy from step 1 with the old version, on an empty
installation, such as another server. What people did since that copy is lost. If no file was added there, check out the old version and run
`docker compose up -d --build`.

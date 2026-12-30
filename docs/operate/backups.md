# Backups

Every night Maloka copies everything to a place outside of the server: the database, the shared folder, and the files and chats of every assistant and
app. [restic](https://restic.net) encrypts the copy before it leaves and sends only what changed. **Admin**, **Server** shows the last copy, and
**Back up now** makes one.

## Turn them on

Create a private bucket somewhere else, with a key that reaches only that bucket. Each installation needs a place of its own. Add its variables to `.env`,
with a password for the copies:

    RESTIC_PASSWORD=...            # openssl rand -hex 24

| Place | Variables |
| --- | --- |
| Google Cloud Storage | `RESTIC_REPOSITORY=gs:bucket:/platform` and `GOOGLE_BACKUP_KEY`, see below |
| AWS S3, and any storage that speaks S3 | `RESTIC_REPOSITORY=s3:https://s3.example.com/bucket/platform`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_DEFAULT_REGION` if it is not `us-east-1` |
| Cloudflare R2 | The same, with `s3:https://<account>.r2.cloudflarestorage.com/bucket/platform` and `AWS_DEFAULT_REGION=auto` |
| Backblaze B2 | `RESTIC_REPOSITORY=b2:bucket:platform`, `B2_ACCOUNT_ID`, `B2_ACCOUNT_KEY` |
| Azure | `RESTIC_REPOSITORY=azure:container:/platform`, `AZURE_ACCOUNT_NAME`, `AZURE_ACCOUNT_KEY` |
| A [restic server](https://github.com/restic/rest-server) of your own | `RESTIC_REPOSITORY=rest:https://user:password@copies.example.com/platform` |

Run `docker compose up -d`. The first copy begins about a minute later.

For Google Cloud Storage, create a service account with the role Storage Object Admin on that bucket and nothing else. Create a JSON key for it and put it
in base64: `GOOGLE_BACKUP_KEY=$(base64 < key.json | tr -d '\n')`. On a Google server that runs as that service account, leave the key out.

**Keep a copy of `.env` somewhere safe, away from this server.** Without `RESTIC_PASSWORD` nobody can read the copies. Without `APP_SECRET` the keys of the
connections in them are lost.

## What to expect

- The copy starts at `BACKUP_HOUR`, or as soon as the server is on if it was off then.
- While the last changes of someone's files are copied, their assistant is paused for some seconds, two minutes at most.
- One copy is kept of each of the last 7 days, 4 weeks and 6 months.
- When an owner deletes someone's data, the copies of their files go 30 to 37 days later. Anything else that is deleted stays in the monthly copies for up to
  six months. Both take longer if copies fail or are turned off, because old ones only go after a new one works.
- Caches (`~/.cache`, and `~/.npm/_cacache` with what npm downloaded), the plugins that Codex downloads by itself (`~/.codex/.tmp/plugins`) and the earlier
  versions of apps' data are not copied.

## With several servers

[Each other server](servers.md) sends the files of its own people straight to the same place, in a folder of its own there (`server-2`). It needs no settings.
A server that does not answer makes the copy fail, and the others are still copied.

## When a copy fails

**Admin**, **Server** shows the reason in red, and `docker compose logs platform` has it after `backup:`. Administrators and owners get one message when
copies start to fail, in Google Chat or by email. For that, they must have written to the assistant in Google Chat, or `SMTP_URL` must be set. Maloka tries
again after longer and longer waits, an hour at least, and at the next `BACKUP_HOUR`, or up to an hour later if a try has just failed. After you fix the cause, use **Back up now**: the next try can be hours
away. If the files of one person fail, those of the others are still copied.

| It says | Do this |
| --- | --- |
| `the place for the copies does not answer` | Check the address, that the bucket exists, and its keys |
| `there are copies of another installation in that place` | Restore those copies, or use an empty place |
| `too much changed while it was being copied` | Someone's assistant wrote a lot at that moment. If it repeats, choose another `BACKUP_HOUR` |
| `the copies are damaged` | Start again in an empty place, and keep the old one until the new one has a good copy |

## When the disk is full

**Admin**, **Server** shows the room left, and under **Out of space** whose files take more than their [size](../admin/people.md#sizes) allows. Ask them to delete files. Old images take much space too:
`docker image ls` lists them, and `docker image rm` removes the ones that `ENVIRONMENT_IMAGES` no longer names.

Do not run `docker system prune -a` or `docker volume prune -a`. They can delete the images of assistants, and the files of people.

## Bring everything back

On an empty server, with the same version of Maloka, the same `.env` and `compose.override.yaml`, and the [images of the assistants](install.md#7-start-it):

    docker compose up -d postgres
    docker compose run --rm --no-deps platform restore
    docker compose up -d

`restore 2030-01-31` brings back how everything was that day. It refuses if the installation has people already.

The people on [other servers](servers.md) are still there: those servers connect again by themselves. If one of them is lost too, use **Bring people back**.

Try it once on another server. In that trial, take `RESTIC_REPOSITORY` out of `.env` before the last command, or both servers write to the same copies. Once
it is on, the trial also runs people's automations and answers their email. Turn it off as soon as you have looked.

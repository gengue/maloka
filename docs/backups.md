# Backups

Every night the platform copies everything to a place outside of the server: the database, the shared folder, and the files and chats of every
assistant and app. [restic](https://restic.net) encrypts it before it leaves and sends only what changed. Admin, Server shows the last copy.

## Turn them on

They are off until you say where they go. Make a private bucket somewhere else, with a key that only reaches that bucket, and add its variables to `.env` with

    RESTIC_PASSWORD=...            # a long one of your own: openssl rand -hex 24

| Place | Variables |
| --- | --- |
| Google Cloud Storage | `RESTIC_REPOSITORY=gs:bucket:/platform` and `GOOGLE_BACKUP_KEY`, see below |
| AWS S3, and any storage that speaks S3 | `RESTIC_REPOSITORY=s3:https://s3.example.com/bucket/platform`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_DEFAULT_REGION` if it is not `us-east-1` |
| Cloudflare R2 | The same, with `s3:https://<account>.r2.cloudflarestorage.com/bucket/platform` and `AWS_DEFAULT_REGION=auto` |
| Backblaze B2 | `RESTIC_REPOSITORY=b2:bucket:platform`, `B2_ACCOUNT_ID`, `B2_ACCOUNT_KEY` |
| Azure | `RESTIC_REPOSITORY=azure:container:/platform`, `AZURE_ACCOUNT_NAME`, `AZURE_ACCOUNT_KEY` |
| A [restic server](https://github.com/restic/rest-server) of your own | `RESTIC_REPOSITORY=rest:https://user:password@copies.example.com/platform` |

Each installation needs a place of its own. Start the platform again with `docker compose up -d`: the first copy begins within a minute.

For Google Cloud Storage, make a private bucket and a service account that has the role Storage Object Admin on that bucket and nothing else. Create a JSON
key for it and put it in base64: `GOOGLE_BACKUP_KEY=$(base64 < key.json | tr -d '\n')`. On one of Google's own servers that runs as that service account,
leave the key out.

**Keep a copy of `.env` somewhere safe, away from this server.** Without `RESTIC_PASSWORD` nobody can read the copies, and without `APP_SECRET` the keys of
the integrations in them are lost.

The copy starts at `BACKUP_HOUR`, or as soon as the server is on if it was off then. If it fails it is tried again every hour. While the last changes of
someone's files are copied, their assistant is paused for some seconds, two minutes at most. One copy is kept of each of the last 7 days, 4 weeks and 6
months. When an owner deletes someone's data, the copies of
their files go 30 to 37 days later. Anything else that is deleted stays in the monthly copies for up to six months.

Caches (`~/.cache`) are not copied.

## Bring everything back

On an empty server, with the same version, the same `.env` and the images of the environments:

    docker compose up -d postgres
    docker compose run --rm --no-deps platform restore
    docker compose up -d

`restore 2030-01-31` brings back how everything was that day. It refuses if the installation has people already. Try it once in a while on another server: a
copy that was never restored is only a hope.

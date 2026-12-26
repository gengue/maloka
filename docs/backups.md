# Backups

Every night the platform copies everything to a place outside of the server: the database, the shared folder, and the files and chats of every
assistant and app. [restic](https://restic.net) encrypts it before it leaves and sends only what changed. Admin, Server shows the last copy.

## Turn them on

Get a bucket (S3, Backblaze B2, Azure) or a [restic server](https://github.com/restic/rest-server) somewhere else, and add to `.env`:

    RESTIC_REPOSITORY=s3:https://s3.example.com/bucket/platform
    RESTIC_PASSWORD=...            # a long one of your own: openssl rand -hex 24
    AWS_ACCESS_KEY_ID=...
    AWS_SECRET_ACCESS_KEY=...

For the variables of other places see [restic's documentation](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html).
Each installation needs a place of its own.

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

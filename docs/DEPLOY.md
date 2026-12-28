# Deploying

Boardom runs in `~/boardom` on the production server, beside the app in `~/purisms-web`, whose Caddy and
mail server it shares. There is no staging for it (owner, 2026-12-27).

## First install

Done 2026-12-27: the code in `~/boardom`, and `.env` there with `BOARDOM_PROXY_NETWORK=purisms-web_default`.
Since Milestone 1 `.env` must also have `BOARDOM_ORIGIN` and `BOARDOM_TOKEN_SECRET` (see `.env.example`), or every
`docker compose` command here refuses.
The container publishes no port, so nothing outside reaches it until the next part.

## Going live

Done 2026-12-27. The old settings are in `~/purisms-web/.env.before-boardom-20261227-213335`.

1. DNS: an A record for `boardom.purifone.cloud` to the server's address. Wait until it resolves.
2. In `~/purisms-web/.env`, add `BOARDOM_DOMAIN=boardom.purifone.cloud`, and add
   `:/home/ubuntu/boardom/deploy/caddy-overlay.yml` to the end of `COMPOSE_FILE`. Keep a copy of the old file.
3. In `~/purisms-web`, check the whole configuration. It must say "Valid configuration":
   `docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`
4. `docker compose up -d --no-deps caddy`. Every site on the server pauses for a few seconds.
5. Check Boardom and each of the other sites. If any fails, put the old `.env` back and repeat step 4.

From then on `~/boardom/deploy/` must stay in place: the shared Caddy reads its site file from there.

## An update

1. `sh scripts/ci.sh`, `bash scripts/linux-test.sh` and `sh scripts/browser-test.sh`, all clean.
2. On the server, `sh ~/boardom/deploy/backup.sh`. It prints where the copy is.
3. `git archive HEAD | ssh ubuntu@<server> 'tar xf - -C ~/boardom'`, then there `docker compose up -d --build`.
   Files deleted from the repo stay on the server until removed by hand.
4. `docker compose ps` says healthy, and `docker compose logs app` has no errors.
5. `docker builder prune -f --reserved-space 2GB`: build layers filled this server's disk once.

## Daily backup

On since 2026-12-27: one line in the server's `crontab -e`, for 03:17 UTC each night. The log holds only the last run:

`17 3 * * * sh $HOME/boardom/deploy/backup.sh >$HOME/boardom-backups/last-run.log 2>&1`

### The second copy

The owner's Windows PC fetches the newest one each day (`deploy/pull-backup.ps1`, from the task "Boardom backup").
The copies are in `BoardomBackups` in the owner's user folder, encrypted for that Windows account: they open only on
that PC, for that person. To use one, open it there with `-Open <file> -To <file.db>`, copy it to the server and
restore it as below. The opened file is not encrypted: delete it after use. Each run deletes copies that are 30 days
old, but never the newest one that opens. If it says a backup is damaged, run `backup.sh` again, also when it says no hash is noted, as after going back to an older version. If someone resets the Windows password instead of changing it, the copies may never open again.

### Warnings

`*/10 * * * * flock -n $HOME/boardom-backups/watch.lock sh $HOME/boardom/deploy/watch.sh >$HOME/boardom-backups/watch.log 2>&1`

It mails `BOARDOM_ALERT_TO` when the site doesn't answer, the nightly backup is missing or the second copy is a week
old, and when all is well again. It runs on this server, so it can't tell anyone when the whole server is down.

## Going back

The previous version may refuse a database the new one has upgraded. Deploy the previous commit as an
update, then `sh ~/boardom/deploy/restore.sh ~/boardom-backups/<file>` with the backup from before it.
What was saved since that backup is lost from the site, everyone has to log in again,
and passwords changed since are the old ones again.

The replaced database stays on the volume as `boardom.db.before-restore-<time>`. Files with the same
`<time>` and `-wal` or `-journal` at the end belong to it: copy them together. It holds accounts, so delete
it once the restore has proved good, and within 30 days, which is what the privacy page promises: `docker compose exec app sh -c 'rm /data/boardom.db.before-restore-*'`.

## Mail and sign-up

1. On the server, in `~/purisms-web`, make the mailbox with `deploy/mail-user.sh add` (never `setup email add`).
2. `sh ~/boardom/deploy/set-mail.sh <mailbox> <outside address>` asks for its password, saves the settings and
   sends a test mail. The settings before are kept in `.env.before-mail-<time>`.
3. Set `BOARDOM_SIGNUP=open`, sign up with an outside address, and check that the mail passed SPF, DKIM and
   DMARC. Set it back to `closed` if not.

Sign-up is open since 2026-12-27 22:45 UTC so that the owner can make an account. Then ask about closing it.

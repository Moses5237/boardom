# Deploying

Boardom runs in `~/boardom` on the production server, beside the app in `~/purisms-web`, whose Caddy and
mail server it shares. There is no staging for it (owner, 2026-12-27).

## First install

Done 2026-12-27: the code in `~/boardom`, and `.env` there with `BOARDOM_PROXY_NETWORK=purisms-web_default`.
The container publishes no port, so nothing outside reaches it until the next part.

## Going live

1. DNS: an A record for `boardom.purifone.cloud` to the server's address. Wait until it resolves.
2. In `~/purisms-web/.env`, add `BOARDOM_DOMAIN=boardom.purifone.cloud`, and add
   `:/home/ubuntu/boardom/deploy/caddy-overlay.yml` to the end of `COMPOSE_FILE`. Keep a copy of the old file.
3. In `~/purisms-web`, check the whole configuration. It must say "Valid configuration":
   `docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`
4. `docker compose up -d --no-deps caddy`. Every site on the server pauses for a few seconds.
5. Check Boardom and each of the other sites. If any fails, put the old `.env` back and repeat step 4.

From then on `~/boardom/deploy/` must stay in place: the shared Caddy reads its site file from there.

## An update

1. `sh scripts/ci.sh` and `bash scripts/linux-test.sh`, both clean.
2. Back up the database, once there is one worth keeping (F-5).
3. `git archive HEAD | ssh ubuntu@<server> 'tar xf - -C ~/boardom'`, then there `docker compose up -d --build`.
   Files deleted from the repo stay on the server until removed by hand.
4. `docker compose ps` says healthy, and `docker compose logs app` has no errors.
5. `docker builder prune -f --reserved-space 2GB`: build layers filled this server's disk once.

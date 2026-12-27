# Boardom

Team boards: lists of cards, each card with a status. TypeScript on Node 24, Fastify, SQLite, React.

## Run it

```sh
npm ci
npm run dev:server   # http://127.0.0.1:8788
npm run dev:web      # http://localhost:5174, passes /api to the server
```

The database is `server/data/boardom.db`, made on first start.

## Check it

```sh
sh scripts/ci.sh
```

Format, lint, types, tests, build and dependency audit, side by side. It names anything it could not run.

```sh
bash scripts/linux-test.sh
```

The tests on Linux through WSL, which the clean-stop test needs.

```sh
sh scripts/browser-test.sh
```

The web app against the real server, in Chromium and Firefox.

## Settings

`server/src/config.ts` is the only module that reads the environment.

| Variable                                                          | Default                 |                                                                                           |
| ----------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------- |
| `BOARDOM_HOST`                                                    | `127.0.0.1`             | Address to listen on                                                                      |
| `BOARDOM_PORT`                                                    | `8788`                  | Port to listen on                                                                         |
| `BOARDOM_DATA_DIR`                                                | `server/data`           | Folder of the database                                                                    |
| `BOARDOM_WEB_DIST`                                                | `web/dist`              | The built web app. If set, the server won't start without a build there                   |
| `BOARDOM_TRUST_PROXY`                                             | `false`                 | `true` behind Caddy                                                                       |
| `BOARDOM_HTTPS`                                                   | `false`                 | `true` when served over HTTPS                                                             |
| `BOARDOM_ORIGIN`                                                  | `http://localhost:5174` | The site's address. Required with HTTPS; changes from any other are refused               |
| `BOARDOM_TOKEN_SECRET`                                            | new each start          | 32 random bytes, base64url. Required with HTTPS                                           |
| `BOARDOM_SIGNUP`                                                  | `closed`                | `open` lets new people sign up                                                            |
| `BOARDOM_SMTP_HOST`                                               | none                    | The mail server. Without one, mail is written to the log (development) or dropped (HTTPS) |
| `BOARDOM_SMTP_PORT`                                               | `587`                   | 587 uses STARTTLS, 465 TLS from the start                                                 |
| `BOARDOM_SMTP_TLS_NAME`                                           | the host                | The name on the mail server's certificate                                                 |
| `BOARDOM_SMTP_USER`, `BOARDOM_SMTP_PASSWORD`, `BOARDOM_MAIL_FROM` | none                    | Required with a host                                                                      |

## Where things are

| Folder     |                                         |
| ---------- | --------------------------------------- |
| `server/`  | The API                                 |
| `web/`     | The browser app                         |
| `shared/`  | Types both use                          |
| `browser/` | The browser tests                       |
| `deploy/`  | The Caddy site file, backup and restore |
| `docs/`    | Threat model, follow-ups                |

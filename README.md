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

## Settings

`server/src/config.ts` is the only module that reads the environment.

| Variable              | Default       |                                                                         |
| --------------------- | ------------- | ----------------------------------------------------------------------- |
| `BOARDOM_HOST`        | `127.0.0.1`   | Address to listen on                                                    |
| `BOARDOM_PORT`        | `8788`        | Port to listen on                                                       |
| `BOARDOM_DATA_DIR`    | `server/data` | Folder of the database                                                  |
| `BOARDOM_WEB_DIST`    | `web/dist`    | The built web app. If set, the server won't start without a build there |
| `BOARDOM_TRUST_PROXY` | `false`       | `true` behind Caddy                                                     |
| `BOARDOM_HTTPS`       | `false`       | `true` when served over HTTPS                                           |

## Where things are

| Folder    |                          |
| --------- | ------------------------ |
| `server/` | The API                  |
| `web/`    | The browser app          |
| `shared/` | Types both use           |
| `deploy/` | The Caddy site file      |
| `docs/`   | Threat model, follow-ups |

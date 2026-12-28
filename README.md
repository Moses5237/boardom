# Boardom

Boards for a team: lists of cards, and every card says whether it is **Waiting**, **Working** or **Done**.

**Live at [boardom.purifone.cloud](https://boardom.purifone.cloud)**

![A board called Summer fair with three lists of cards. Each card shows its status, labels, due date and who is on it.](docs/images/board.png)

## What it does

- **Boards, lists and cards.** Drag a card, or move it from its menu with the keyboard. Undo with Ctrl+Z.
- **A status on every card**, changed without opening the card, and a progress bar for the board.
- **Card details:** description, due date, colored labels and a checklist.
- **Teams.** Invite people by email as owner, editor or viewer.
- **A picture and a status** for each person, such as “On holiday until Monday”.
- **Search and filters** by status, label and person.
- **People, comments and notifications.** Put people on a card, talk about it there, and see what is new under the bell.
- **Live.** What others change shows at once, without reloading.
- **Nothing typed gets lost.** Changes show at once and are kept until the server has them, also when the connection drops.
- **Light and dark**, on a computer or a phone.

![An open card in the dark theme, with its description, checklist, status, members, due date and labels.](docs/images/card.png)

## How it is built

One Node process serves the API and the web app, and keeps everything in one SQLite file.

| Part    | Made with                                                       |
| ------- | --------------------------------------------------------------- |
| Server  | Node 24, Fastify, SQLite (`node:sqlite`)                        |
| Web app | React, Vite                                                     |
| Tests   | Node's own test runner, Playwright in Chromium and Firefox, axe |
| Running | Docker, behind Caddy                                            |

All of it is TypeScript. Accounts are its own: scrypt for passwords, codes by email, and sessions that can be ended
from any device. [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md) says what it defends against and what it accepts.

## Run it on your computer

You need Node 24.9 or newer.

```sh
git clone https://github.com/Moses5237/boardom.git
cd boardom
npm ci
```

Then, in two terminals:

```sh
BOARDOM_SIGNUP=open npm run dev:server   # the API, on http://127.0.0.1:8788
npm run dev:web                          # the web app, on http://localhost:5174
```

In PowerShell, the first is `$env:BOARDOM_SIGNUP='open'; npm run dev:server`.

Open http://localhost:5174 and sign up. No mail is sent: the code is in the server's output.
The database is `server/data/boardom.db`, made on first start.

## Check it

| Command                      |                                                                       |
| ---------------------------- | --------------------------------------------------------------------- |
| `sh scripts/ci.sh`           | Format, lint, types, tests, build and dependency audit                |
| `sh scripts/browser-test.sh` | The web app against the real server, in Chromium and Firefox          |
| `bash scripts/linux-test.sh` | From Windows: the tests on Linux through WSL, for the clean-stop test |

The browser tests need their browsers once: `npx playwright install chromium firefox`.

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

To put it on a server, see [docs/DEPLOY.md](docs/DEPLOY.md). It describes our own, which shares its Caddy and mail
server with another app.

## Where things are

| Folder     |                                                      |
| ---------- | ---------------------------------------------------- |
| `server/`  | The API                                              |
| `web/`     | The browser app                                      |
| `shared/`  | Types and limits both use                            |
| `browser/` | The browser tests                                    |
| `deploy/`  | The Caddy site file, backup, restore and warnings    |
| `docs/`    | Design rules, threat model, deploying and follow-ups |

## What is next

What is in [docs/FOLLOW-UPS.md](docs/FOLLOW-UPS.md).

## Contact

Questions, or a security problem to report: boardom@purifone.cloud

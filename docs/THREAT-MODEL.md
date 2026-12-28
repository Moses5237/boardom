# Threat model

STRIDE over the design, written before Milestone 1. Each milestone adds its rows before it is built.
"Milestone N" means the control is planned, not present.

## What is here

- **Kept:** accounts (email, password hash, name), sessions (hashed), boards, lists, cards and their
  details; later comments, notifications and chat. The server can read all of it.
- **Trust boundaries:** the internet, then Caddy (TLS), then the app container, then its SQLite file on
  the `/data` volume, then the backups. The host, Caddy and the mail server are shared with another app.

## Actors

- **Outsider:** anyone on the internet.
- **Member:** a signed-in person; reaches only boards they belong to, within their role.
- **Thief:** holds a password, a laptop or a copied token.
- **Host intruder:** has a shell on the server, or a copy of the database or a backup.

## STRIDE

|       | Threat                                           | What stops it                                                                                                                                                                                                         | State                                  |
| ----- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **S** | Guessing a password                              | scrypt N=2^17; backoff per email, with a separate one shared by browsers that have logged in to it; limits per address, and per session where a logged-in person types it again; kept in the database                 | Present, tested                        |
|       | Using a stolen refresh token                     | HttpOnly, Secure, SameSite=Strict cookie; rotated on use; a reused one ends the session                                                                                                                               | Present, tested                        |
|       | A request from another site                      | Exact Origin check on every change; CSRF value for the session cookie; no CORS headers                                                                                                                                | Present, tested                        |
|       | A live connection opened by another site         | Exact Origin check before it opens. The token goes in the first message, never in the address                                                                                                                         | Present, tested                        |
|       | A false client address                           | `X-Forwarded-For` is trusted only with `BOARDOM_TRUST_PROXY`; the container publishes no port. Another container on the shared network could still forge it                                                           | Present                                |
| **T** | SQL injection                                    | Prepared statements only                                                                                                                                                                                              | Present, tested                        |
|       | Script in a title or description                 | Plain text rendered by React; CSP without inline script                                                                                                                                                               | CSP present                            |
|       | Text in comments that acts as code               | Shown as plain text only; nothing in it becomes a link or HTML                                                                                                                                                        | Present                                |
|       | An older build writing a newer database          | The server refuses to start                                                                                                                                                                                           | Present, tested                        |
|       | Changing what someone else said                  | Only the writer changes a comment; the writer and owners delete one. Viewers do neither                                                                                                                               | Present, tested                        |
| **R** | "I didn't do that"                               | JSON log with a request id. No activity history in this plan                                                                                                                                                          | Partly                                 |
| **I** | Reading another person's board                   | Each object is traced to its board and the role is checked; non-members get 404                                                                                                                                       | Present, tested on every route         |
|       | Learning who has an account                      | The same answer for known and unknown addresses                                                                                                                                                                       | Present, tested                        |
|       | Learning who has an account by inviting          | An invite gets the same answer for known and unknown addresses; an owner sees who joined, and an invite that was declined is gone from the list, which also says the account exists. Accepted                         | Present, tested                        |
|       | Members' addresses                               | Only owners see addresses and invites; members see names. An invite shows the address of the owner who sent it, so that nobody can pass for someone else by name                                                      | Present, tested                        |
|       | Someone removed who still has the board open     | Each request reads the role again; the next one gets 404                                                                                                                                                              | Present, tested                        |
|       | Live news reaching someone who may not see it    | Session, token and role are read again for each message. A removed member, or an ended session, gets nothing more and is told at once                                                                                 | Present, tested                        |
|       | Learning about a board through notifications     | Each holds the title as it was then. Someone removed loses the older ones about that board, and gets only the one that says so. That an invite was declined is told without a name                                    | Present, tested                        |
|       | Secrets in logs                                  | No query, headers, address or body is logged                                                                                                                                                                          | Present, tested                        |
|       | Errors describing the inside                     | One error shape; 5xx says only "internal"                                                                                                                                                                             | Present, tested                        |
|       | Reading files outside the web folder             | `@fastify/static` with a fixed root                                                                                                                                                                                   | Present, tested                        |
|       | A copied database or backup                      | Folder readable only by the app's user; off-host copy encrypted                                                                                                                                                       | Folder present; copy Milestone 2 (F-8) |
| **D** | Large bodies                                     | 64 KB limit; 30 seconds for a request to arrive                                                                                                                                                                       | Present, tested                        |
|       | A huge board that stalls everyone when read      | 2000 cards and 1,000,000 characters of descriptions on a board, 100 boards a person, 2000 things made or comments changed, and 600 descriptions saved an hour                                                         | Present, tested                        |
|       | Filling the disk with comments                   | 5000 characters each, 1000 a card, 5,000,000 characters a board, and the hourly limit on making things                                                                                                                | Present, tested                        |
|       | Filling someone's bell to hide other news        | The same news replaces the one not read yet; 40 about cards, and apart from those 10 about boards; putting people on cards counts in the hourly limit                                                                 | Present, tested                        |
|       | A sign-in flood using up memory                  | Two password checks at once, 24 waiting, then 503                                                                                                                                                                     | Present, tested                        |
|       | Piling up live connections                       | 20 a person, 20 a network that have not logged in, 2000 in all; 5 seconds to log in; 4 KB and 100 messages in 25 seconds; a slow reader is cut off at 4 MB; refused ones are closed                                   | Present, tested, except 2000 and 4 MB  |
|       | Bothering people with invites                    | 20 an hour a person, 50 people and invites a board, no mail; they can decline. Reading shows the 50 oldest. Someone declined can invite again (F-21)                                                                  | Present, tested                        |
|       | A full disk                                      | Health answers 503 below 200 MB free; container logs capped                                                                                                                                                           | Present, tested                        |
|       | This app starving the other one                  | Memory and process limits on the container                                                                                                                                                                            | Written, not load-tested               |
| **E** | Breaking out of the container                    | Non-root, read-only root, no capabilities, no new privileges                                                                                                                                                          | Written, not run                       |
|       | Giving yourself a higher role                    | Only owners change roles or invite; an invite can't make an owner; each route is tested for each role. Any owner can lower or remove another owner: owners are equals. Accepted                                       | Present, tested                        |
|       | Taking an invite meant for someone else          | It works only for the account whose confirmed address it names; to others it doesn't exist. A used one works again only while they are on the board, to repeat a lost answer, and goes when they are removed or leave | Present, tested                        |
|       | An invite from someone who is no longer an owner | Dropped when they are removed, leave or step down                                                                                                                                                                     | Present, tested                        |
|       | A board nobody can manage                        | The last owner can't leave, step down or be removed, checked in the same transaction                                                                                                                                  | Present, tested                        |
|       | A bad dependency                                 | Exact versions, lockfile, `npm audit`; images pinned by digest                                                                                                                                                        | Present                                |

## Accepted

- **Locking someone out on purpose.** Wrong passwords for an address make its next log in wait, up to
  15 minutes, whoever sent them. Counting per network only would let a botnet guess freely. A browser that
  has logged in before has its own count, so this only reaches the owner on a new browser.
- **Using up someone's codes.** Asking for reset codes for an address uses its 5 an hour, 15 a day. The owner
  then waits; the mail says to ignore it. Together with the wrong passwords above, a determined stranger can
  keep someone who forgot their password, or has only new browsers, out for as long as they keep at it.
- **Guessing codes.** A reset code is one of 30^8, with 75 tries a day for an address. A sign-up code is one of
  10^6, and a right guess only makes an account for an address that has none.
- **Other sites under purifone.cloud.** They count as the same site to a browser. They can't read or replace
  our `__Host-` cookies or pass the Origin check, but they can fill the shared cookie space, which logs
  people out or gets 431.
- **Sessions have no last day.** Each use renews the 30 days.
- **Mail in the log on a development machine.** Never over HTTPS, where unsent mail is dropped.

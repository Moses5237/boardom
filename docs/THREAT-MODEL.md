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

|       | Threat                                  | What stops it                                                                                                                                               | State                            |
| ----- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **S** | Guessing a password                     | scrypt N=2^17; backoff per email; limits per address, kept in the database                                                                                  | Milestone 1                      |
|       | Using a stolen refresh token            | HttpOnly, Secure, SameSite=Strict cookie; rotated on use; a reused one ends the session                                                                     | Milestone 1                      |
|       | A request from another site             | Origin check and CSRF value on the cookie route; no CORS headers                                                                                            | Milestone 1                      |
|       | A false client address                  | `X-Forwarded-For` is trusted only with `BOARDOM_TRUST_PROXY`; the container publishes no port. Another container on the shared network could still forge it | Present                          |
| **T** | SQL injection                           | Prepared statements only                                                                                                                                    | From Milestone 1                 |
|       | Script in a title or description        | Plain text rendered by React; CSP without inline script                                                                                                     | CSP present                      |
|       | An older build writing a newer database | The server refuses to start                                                                                                                                 | Present, tested                  |
| **R** | "I didn't do that"                      | JSON log with a request id. No activity history in this plan                                                                                                | Partly                           |
| **I** | Reading another person's board          | Each object is traced to its board and the role is checked; non-members get 404                                                                             | Milestone 2                      |
|       | Learning who has an account             | The same answer for known and unknown addresses                                                                                                             | Milestone 1                      |
|       | Secrets in logs                         | No query, headers, address or body is logged                                                                                                                | Present, tested                  |
|       | Errors describing the inside            | One error shape; 5xx says only "internal"                                                                                                                   | Present, tested                  |
|       | Reading files outside the web folder    | `@fastify/static` with a fixed root                                                                                                                         | Present, tested                  |
|       | A copied database or backup             | Folder readable only by the app's user; off-host copy encrypted                                                                                             | Folder present; copy Milestone 5 |
| **D** | Large bodies                            | 64 KB limit; 30 seconds for a request to arrive                                                                                                             | Present, tested                  |
|       | A sign-in flood using up memory         | Two password checks at once, 24 waiting, then 503                                                                                                           | Milestone 1                      |
|       | A full disk                             | Health answers 503 below 200 MB free; container logs capped                                                                                                 | Present, tested                  |
|       | This app starving the other one         | Memory and process limits on the container                                                                                                                  | Written, not load-tested         |
| **E** | Breaking out of the container           | Non-root, read-only root, no capabilities, no new privileges                                                                                                | Written, not run                 |
|       | A bad dependency                        | Exact versions, lockfile, `npm audit`; images pinned by digest                                                                                              | Present                          |

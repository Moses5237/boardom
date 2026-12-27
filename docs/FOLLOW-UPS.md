# Follow-ups

Every deferred item, cleared or re-dated at each milestone.

| Id   | Severity   | Where                      | What                                                                                                                                                                                                                          | Target      |
| ---- | ---------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| F-7  | should-fix | `deploy/caddy-overlay.yml` | The site is not public: the DNS record of `boardom.purifone.cloud` is proxied by Cloudflare instead of DNS only, and the shared Caddy has not been given the overlay. Once it is DNS only: see Going live in `docs/DEPLOY.md` | Milestone 1 |
| F-3  | should-fix | `scripts/ci.sh`            | gitleaks is not installed on the development PC, so secrets are not scanned                                                                                                                                                   | Milestone 1 |
| F-6  | should-fix | `scripts/ci.sh`            | Nothing runs the checks on push: there is no remote yet, and GitHub Actions credit is limited. Decide when a remote exists; until then `ci.sh` and `linux-test.sh` run before every commit                                    | Milestone 1 |
| F-8  | should-fix | `deploy/backup.sh`         | Backups stay on the server itself and are made by hand. Add a daily run and an encrypted copy elsewhere before the team keeps real work here                                                                                  | Milestone 2 |
| F-9  | nit        | `server/src/app.ts`        | A client that asks for large files and never reads them can hold its connection. Caddy is in front                                                                                                                            | Milestone 5 |
| F-10 | should-fix | `.env` on the server       | Mail is not set up: a no-reply mailbox, then a real code to an outside address passing SPF, DKIM and DMARC. Sign-up stays closed until then                                                                                   | Milestone 1 |

# Follow-ups

Every deferred item, cleared or re-dated at each milestone.

| Id   | Severity   | Where                         | What                                                                                                                                                                                       | Target      |
| ---- | ---------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| F-3  | should-fix | `scripts/ci.sh`               | gitleaks is not installed on the development PC, so secrets are not scanned                                                                                                                | Milestone 5 |
| F-6  | should-fix | `scripts/ci.sh`               | Nothing runs the checks on push: there is no remote yet, and GitHub Actions credit is limited. Decide when a remote exists; until then `ci.sh` and `linux-test.sh` run before every commit | Milestone 5 |
| F-8  | should-fix | `deploy/backup.sh`            | Backups run daily but stay on the server itself. Add an encrypted copy elsewhere, and a warning when a run fails, before the team keeps real work here                                     | Milestone 4 |
| F-9  | nit        | `server/src/app.ts`           | A client that asks for large files and never reads them can hold its connection. Caddy is in front                                                                                         | Milestone 5 |
| F-10 | should-fix | `.env` on the server          | A code mail reached an outside inbox on 2026-12-27. Not looked at yet: whether it shows SPF, DKIM and DMARC as passed                                                                      | Milestone 4 |
| F-12 | nit        | `server/src/limits.ts`        | The network limit counts an IPv6 /64, and one customer can hold a /48. Consider a looser second limit                                                                                      | Milestone 5 |
| F-13 | nit        | `web/`                        | Not tried in Safari, by dragging with a finger (also to a list off the screen), with a screen reader, on a phone, or with a password manager                                               | Milestone 5 |
| F-14 | nit        | `web/src/board-state.ts`      | Changes that were not sent yet are dropped without a word when someone else logs in on the same browser                                                                                    | Milestone 5 |
| F-15 | nit        | `server/src/routes/boards.ts` | Reading a board has no limit per person. A full board (2000 cards) is about 1 MB                                                                                                           | Milestone 5 |
| F-16 | nit        | `web/src/card-facts.tsx`      | A board left open past midnight says "Overdue" only once something on it changes                                                                                                           | Milestone 5 |

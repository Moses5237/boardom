# Follow-ups

Every deferred item, cleared or re-dated at each milestone.

| Id  | Severity   | Where                      | What                                                                                                                                                                                       | Target      |
| --- | ---------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| F-7 | should-fix | `deploy/caddy-overlay.yml` | The site is not public: `boardom.purifone.cloud` has no DNS record, and the shared Caddy has not been given the overlay. After the DNS record: see Going live in `docs/DEPLOY.md`          | Milestone 1 |
| F-3 | should-fix | `scripts/ci.sh`            | gitleaks is not installed on the development PC, so secrets are not scanned                                                                                                                | Milestone 1 |
| F-5 | should-fix | `deploy/`                  | Backup and restore scripts. Nothing is stored until Milestone 1                                                                                                                            | Milestone 1 |
| F-6 | should-fix | `scripts/ci.sh`            | Nothing runs the checks on push: there is no remote yet, and GitHub Actions credit is limited. Decide when a remote exists; until then `ci.sh` and `linux-test.sh` run before every commit | Milestone 1 |

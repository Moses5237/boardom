# Follow-ups

Every deferred item, cleared or re-dated at each milestone.

| Id  | Severity               | Where                              | What                                                                                                                                                                                       | Target             |
| --- | ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| F-1 | should-fix             | `docker-compose.yml`, `Dockerfile` | Never built or run: no Docker on the development PC. Build on staging; check health, volume permissions and the read-only root                                                             | Milestone 0 deploy |
| F-2 | blocker for the deploy | `deploy/boardom.caddy`             | A bad line stops the shared Caddy and the other app's sites with it. Run `caddy validate` on the whole configuration, with BOARDOM_DOMAIN set and unset, before the first reload           | Milestone 0 deploy |
| F-3 | should-fix             | `scripts/ci.sh`                    | gitleaks is not installed on the development PC, so secrets are not scanned                                                                                                                | Milestone 1        |
| F-5 | should-fix             | `deploy/`                          | Backup and restore scripts. Nothing is stored until Milestone 1                                                                                                                            | Milestone 1        |
| F-6 | should-fix             | `scripts/ci.sh`                    | Nothing runs the checks on push: there is no remote yet, and GitHub Actions credit is limited. Decide when a remote exists; until then `ci.sh` and `linux-test.sh` run before every commit | Milestone 1        |

# Rules for agents and people working in this repo

**Never break or remove anything production is running.** Read `docs/runbooks/live-runtime-safety.md` before building, deploying or changing a service.

- **A merge to GitHub `main` does not deploy anything.** Since 28 Nov 2026 every deploy is manual, one app at a time, with `docs/runbooks/deploy-container-apps.md`. The required GitHub check is still the gate: deploy only a commit on `main` whose check passed.
- Production is Azure subscription cae6fb0e, resource group `rg-craves-prod`, Container Apps environment `cae-craves-vnet`, registry `cravesacrcae6fb`. `docs/runbooks/production-environment.md` lists what runs; if this file disagrees with it, that page wins.
- Subscription 34eefd95 (registry `crcravesprod34eefd`, VM `vm-craves-compact`, Azure DevOps org `ravitejamm6`) ran production from 29 Oct to 27 Nov 2026 and is no longer production: never deploy to it.
- The old subscription 721906c9 (DevOps org rmorampudi09, resource group rg-craves-prodlow-centralindia) is idle. Read it if you need to, but never change, deploy to or run pipelines against it. Subscription 4f897b61, names ending l3ing6, registry cravesprodlowacr82121, Craves-Dev-Service-Connection and the ravitejamorampudi7777 org are retired: never use them.
- The ~250 `azure-pipelines-*.yml` files in this repo root still target the old org and resource group. Do not run them against production. No pipeline deploys to production now; deploy by hand with `docs/runbooks/deploy-container-apps.md`, and stop and ask if you are not sure.
- Deploy only code that is on GitHub `main`.
- Each backend service has `src/main/resources/live-runtime-lock.txt`. In production, a build that lacks any listed class refuses to start. Never delete a line to get a deploy through: restore the missing code. Remove a line only when retiring that code on purpose, and say so in the PR.
- When you add a controller, add it to that service's lock file. CI (`scripts/release/tests/test_launch_live_runtime_lock.py`) enforces this.
- Flyway migrations are append-only. Never renumber or edit one that production has applied.
- The required check "Exact-SHA complete regression evidence" covers the web app, the mobile app and seven Java services. Never merge with it red, and never put `[skip ci]` in a commit message on a branch that will be squashed.

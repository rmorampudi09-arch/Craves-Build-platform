# Deploy one app to production (Azure Container Apps, manual)

Since 28 Nov 2026 production is Container Apps in resource group `rg-craves-prod` (17 apps on 11 Dec 2026, listed in `production-environment.md`) (registry `cravesacrcae6fb`), one replica each, single-revision mode. No pipeline deploys to it: every deploy is this checklist, by hand, one app at a time. It replaces `deploy-vm.md`.

Rules that still apply (`AGENTS.md`, `live-runtime-safety.md`): deploy only a commit on GitHub `main`; never edit a lock file or an applied Flyway migration to get a deploy through; nothing that costs money without the owner's yes.

**Single-revision mode with one replica has no canary.** The new revision replaces the old one. If the new one never becomes ready, Container Apps keeps the old revision serving; if it becomes ready and then misbehaves, roll back (step 6).

**The app definitions are not in this repository yet.** They are JSON files in a private storage archive (migration report of 29 Nov 2026, "How to operate it"). A change made with `az containerapp update` is not written back to those files: after a deploy, also change the image tag in the archived definition and save the archive, or the next person to apply a definition restores the old image.

A copy **without values** can be kept here: `bash scripts/release/export-production-definitions.sh`, run in Cloud Shell from a checkout, writes `config/production/apps/<app>.json` (image, scale, ingress, secret names, setting names, and the values of on/off switches only). It only reads. Run it after every deploy or setting change and commit the diff, so a change made by hand shows up in review. It is not enough to rebuild an app: the values stay in the archive and the key vault. It ran against production on 26 Dec 2026 (17 apps; the only values it kept were `true`, `false`, `prodlow` and `production`); those files are not committed yet.

## 0. Pick the commit

1. Choose a commit `SHA` on `main` and check its required check. `main` runs the check on every push:

```bash
gh api --method GET "repos/rmorampudi09-arch/Craves-Build-platform/commits/$SHA/check-runs" \
  -f check_name='Exact-SHA complete regression evidence' --jq '[.check_runs[]] | max_by(.started_at) | .conclusion'
```

It must print `success`. Anything else: stop.

2. `TAG=$(git rev-parse --short=12 "$SHA")`. Image tags are the 12-character commit.

## 1. Record what runs now

```bash
APP=web                                  # the Container App's name
az containerapp show -g rg-craves-prod -n "$APP" --query "properties.template.containers[0].image" -o tsv   # write it down: PREV
az containerapp revision list -g rg-craves-prod -n "$APP" --query "[?properties.active].name" -o tsv
```

On 30 Nov 2026: web ran `craves/customer-web-next:8c9951a-pr700` and auth `craves/auth-service:a9e0cfd79157`; each was the only tag of its repository in the registry. Never delete the previous tag from the registry: it is the rollback target.

## 2. Know what the release carries

```bash
git log --oneline <PREV commit>.."$SHA" -- <the app's folder>
git diff --name-only --diff-filter=A <PREV commit> "$SHA" -- services/<service>/src/main/resources/db/migration
```

- **A migration cannot be undone.** If the second command lists any file, take a database backup first and read each migration.
- Each Java service has `src/main/resources/live-runtime-lock.txt`: a build missing a listed class refuses to start. Restore the code; never edit the file.
- From `a9e0cfd79157` to `main` on 30 Nov, auth adds **no** migration and its lock file is satisfied. Web has no database.
- The running web image is tagged `pr700`: pull request #700 (the support phone line on Contact us and Help) was open on 30 Nov. A build from `main` does not contain it until it is merged.

## 3. Build the image

Tag: `cravesacrcae6fb.azurecr.io/craves/<repository>:$TAG` (repositories: `customer-web-next`, `auth-service`, ...).

**Web needs build arguments** (`apps/customer-web-next/Dockerfile`): the six `NEXT_PUBLIC_FIREBASE_*` values, `NEXT_PUBLIC_RAZORPAY_MODE` (defaults to `sandbox`: a production build must set it), `NEXT_PUBLIC_CRAVES_ALLOW_CATALOG_FALLBACK` and `NEXT_PUBLIC_SYNCFUSION_LICENSE_KEY`. They are compiled into the pages. Read them from the live `web` (or `admin`) container app, never from memory: most are plain values on the app, but **`NEXT_PUBLIC_FIREBASE_API_KEY` and `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` are secret references**, so `az containerapp show` gives them no value and they must be read with `az containerapp secret show -g rg-craves-prod -n web --secret-name <secretRef>`. A build that missed them went live on 7 Dec and again on 28 Dec 2026 and nobody could sign in on craves.in. Both Dockerfiles now stop the build when the API key, auth domain, project ID or app ID is empty. After every web deploy, check the live pages carry the key (`claude/web-signin-firebase-build-gap.md` in the Craves-Dev project has the check). Never commit or print them. Java services need none.

Two ways to build. Say which one to the owner first:

- **(a) Build elsewhere and push. No build charge.** On a machine with Docker and a clean clone of `$SHA`:

```bash
az acr login -n cravesacrcae6fb
docker build --pull --platform linux/amd64 -t cravesacrcae6fb.azurecr.io/craves/auth-service:$TAG services/auth-service
docker push cravesacrcae6fb.azurecr.io/craves/auth-service:$TAG
```

  For web add one `--build-arg NAME=value` per argument, with `apps/customer-web-next` as the context. The image is only as trustworthy as that machine's checkout.

- **(b) `az acr build`. Costs money:** ACR Tasks bill build time per second, and it needs the owner's yes. It builds from the folder you send, in Azure:

```bash
az acr build -r cravesacrcae6fb -t craves/auth-service:$TAG services/auth-service
```

Either way the stored image adds to the registry's storage bill (a Basic registry includes 10 GB).

## 4. Deploy

```bash
az containerapp update -g rg-craves-prod -n "$APP" --image cravesacrcae6fb.azurecr.io/craves/<repository>:$TAG
```

Change nothing else in the same command. Do **not** apply the `gateway` definition from a file without `customDomains` (it removes the public domains).

## 5. Check

```bash
az containerapp revision list -g rg-craves-prod -n "$APP" --query "[].{n:name,active:properties.active,state:properties.runningState,created:properties.createdTime}" -o table
az containerapp replica list -g rg-craves-prod -n "$APP" --query "[].[properties.runningState,properties.containers[0].restartCount]" -o tsv
az containerapp logs show -g rg-craves-prod -n "$APP" --tail 100
```

- The new revision is active and `Running`, with restart count **0**. Do not trust the word "Running" alone: check the restart count again after five minutes.
- Java service logs: no `LIVE_RUNTIME_LOCK: refusing to start`, Flyway finished, `Started ...Application`.
- Web: `https://craves.in` answers 200, and the page the release adds answers 200 (for PR #719: `https://craves.in/delivery-partners/privacy/en` and `https://craves.in/account-deletion`). Sign in once.
- Auth: a phone OTP sign-in works on the website and in an app.

## 6. Roll back

```bash
az containerapp update -g rg-craves-prod -n "$APP" --image <PREV>
```

Then step 5 again. A database migration is not rolled back by this: that needs the backup from step 2, and is the owner's decision.

## 7. Record

Write the app, the previous and new tags, the commit and the time in the release notes, and change the image tag in the archived app definition.

## Order for the release after PR #719

1. `web` (privacy notice and account-deletion pages).
2. `auth` (a rider's whole-account deletion request reaches the admin queue).
3. Only then a live rider build 1.4.2 (`docs/riders/RELEASE.md`): it makes every rider's app ask for the update.

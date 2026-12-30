# Production environment: what is current

This is the one place that says which Azure subscription, resources and pipelines are production. If anything else in the repo disagrees, this page wins and the other file is wrong. `scripts/release/tests/test_no_retired_azure_names.py` fails CI if a retired name below comes back.

**Since 28 Nov 2026:** production runs on Azure Container Apps in subscription `cae6fb0e-2208-4485-abb7-df794a122536`, resource group `rg-craves-prod` (section "Current" below). The apps were created there on 27 Nov 2026 from 20:06 UTC. It replaced the single VM `vm-craves-compact` in subscription 34eefd95, which ran production from 17 to 27 Nov 2026 (section "Previous: subscription 34eefd95" below). **Deploys are manual: a merge to `main` does not reach production until someone deploys it by hand** with `docs/runbooks/deploy-container-apps.md`.

Checked on 11 Dec 2026: a read-only inventory of the subscription (resources, Container Apps and their images, registry, public addresses, DNS records), run by the owner, plus DNS and HTTPS checks from outside. Anything marked "not checked" was not in that inventory: confirm it before relying on it.

## Current (since 28 Nov 2026)

| What | Name |
|---|---|
| Azure subscription | `cae6fb0e-2208-4485-abb7-df794a122536` ("Azure subscription 1") |
| Tenant | `42d7f72a-51f9-48fd-8537-5353cf00b632` |
| Resource group | `rg-craves-prod`, Central India; Azure OpenAI `aoai-craves-prod` is in South India. Container Apps also manages `ME_cae-craves-vnet_rg-craves-prod_centralindia`, which holds the environment's load balancer `capp-svc-lb` and its public address `capp-svc-lb-ip` (98.70.218.216) |
| Compute | Container Apps environment `cae-craves-vnet`, in virtual network `vnet-craves-prod`; 17 apps, listed below. No virtual machines. Since 23 Dec 2026: planned maintenance window Tuesday 20:00 UTC for 8 hours (Wednesday 01:30 to 09:30 IST), and workload profile `d4` may grow from 1 to 3 nodes (was 2), so Azure can start a new node before it empties the old one. Before that, Azure maintenance stopped every app together on 10, 16 and 23 Dec |
| Public entry | The `gateway` app (Caddy: responses carry `server: Caddy` or `via: 1.1 Caddy`) holds the custom domains `craves.in`, `www`, `api`, `admin` and `voice.craves.in`, each bound since 23 Dec 2026 to an Azure-managed certificate (`mc-craves-in`, `mc-www-craves-in`, `mc-api-craves-in`, `mc-admin-craves-in`, `mc-voice-craves-in`; issued by DigiCert, renewed by Azure). Until then they used uploaded Let's Encrypt certificates (`craves-in`, `www-craves-in`, `api-craves-in`, `admin-craves-in`, `voice-craves-in`) that expire on 14 and 15 Feb 2027 and that nothing renews; those are still in the environment, unused, as the way back. The new ones were issued with HTTP validation. Microsoft's documented setup for a subdomain is a CNAME straight to the app's generated name, and `www`, `api`, `admin` and `voice` point at `vm.craves.in` instead; issuance passed that way, so a renewal should too, but it is not the documented path. Azure renews by itself while each address stays reachable over HTTP and any CAA record on `craves.in` allows `digicert.com` (there is none today). If a certificate still ends on 23 Jun 2027 in late May 2027, its renewal failed: re-submit that managed certificate, or point the four CNAMEs at the `gateway` app's generated name. On 25 Dec 2026 all five addresses still served the new certificates; a one-time scheduled Claude task looks at the dates on 20 May 2027 and tells the owner. The archived `gateway` definition names the uploaded ones: do not apply it without updating `customDomains`. No Front Door in this subscription, and DNS points straight at the environment, so `X-Azure-FDID` never arrives |
| API Management | None since 24 Dec 2026: `apim-craves-cae6fb` was deleted on 23 Dec at 18:36 UTC, with the owner's go-ahead. It was a BasicV2 instance created on 27 Nov 2026 with one catch-all API, `craves`, that forwarded every method and path to the `gateway` app's own address with the `X-Craves-Gw` key header (named value `gw-key`). Nothing used it: no DNS record or app setting pointed at it, the gateway sent it nothing, and of 368 calls in its 26 days none was answered successfully. Azure's record gave one hour to restore it, not the 48 hours its documentation gives, so it is gone for good. The `gateway` and `gw` apps still carry the `APIM_KEY` setting (secret `apim-key`) and the rule that accepts that header on the default hostname; both are unused and can go with the next gateway image |
| Container registry | `cravesacrcae6fb` (`cravesacrcae6fb.azurecr.io`); images are `craves/<repository>:<12-character commit>` |
| PostgreSQL | `pg-craves-prod`: Flexible Server, General Purpose `Standard_D2ds_v5`, PostgreSQL 16, 64 GB, no high availability (read 26 Dec 2026). Its databases: `craves_auth_db`, `craves_business_db`, `craves_integration_db`, `craves_advanced_db`, `craves_referral_db`. Since 23 Dec 2026 the only firewall rule is `apps-nat` (20.219.4.48): the rule for the old VM (20.235.67.50) was removed. Maintenance window since 23 Dec: Tuesday 20:30 UTC (Wednesday 02:00 IST) |
| Backups | Automatic, by Azure: 7 days of point-in-time restore, kept in this region only (geo-redundant backup is off). On 26 Dec 2026 the earliest restore point was 19 Dec 2026, 17:52 UTC. A restore has not been tested: it makes a second server that is billed while it exists. The VM's nightly dump job (section "Backups and recovery" under "Previous") ended with the VM, so nothing older than 7 days is kept |
| Key Vault | `kv-craves-cae6fb` |
| Managed identity | `id-craves-apps` (which apps use it: not checked) |
| Service Bus | `sb-craves-cae6fb` |
| Redis | none in the subscription. Seven apps still carry `REDIS_HOST=amr-craves-prod-34eefd…` (a Redis that no longer exists); the Redis features are off by default and no switch is set, so nothing uses it (checked 23 Dec 2026) |
| Email (since 23 Dec 2026) | `acs-craves-prod-cae6fb` linked to `ecs-craves-prod` (data location India), custom domain `notify.craves.in` verified (Domain, SPF, DKIM, DKIM2), sender `DoNotReply@notify.craves.in`. Only the `notification` app uses it (secret `acs-email-connection-string`). Until 23 Dec the app still used `acs-craves-prod-34eefd` in subscription 34eefd95, which refused every send ("Denied by the resource provider"). Default limit 30 emails a minute and 100 an hour; support request 2612230030002558 asks for 500 an hour |
| Voice AI (since 23 Dec 2026) | Foundry resource `ais-craves-voice-cae6fb` (Central India, S0) for Voice Live. The `voice` app's `VOICE_LIVE_ENDPOINT` and secret `voice-live-api-key` point at it. Until 23 Dec they pointed at `ais-craves-voice-prod-34eefd` in subscription 34eefd95, which answered the Voice Live handshake with 401 |
| Storage accounts | `stcravesmediacae6fb` and `stcravesdocscae6fb`: blob and container soft delete for 7 days since 23 Dec 2026. `stcravesmigcae6fb`, container `xfer`, holds what is left of the 27 Nov move: `mig-work.tgz` (the app definitions and the gateway's build files; it holds secret values), `sb.tgz`, `caddy.tgz` and `craves.zone`. The old server's `compose.json`, `creds.env`, `certs.tgz`, `dstsas.txt` and `srcsas.txt` were deleted from it on 23 Dec 2026. It takes TLS 1.2 or newer since then and has no soft delete on purpose, so a deleted file is gone at once |
| Logs | Log Analytics `law-craves-prod`. Every app's console output arrives in `ContainerAppConsoleLogs_CL` and the platform's events (starts, stops, revisions) in `ContainerAppSystemLogs_CL`; how long they are kept: not checked |
| Alerts (since 25 Dec 2026) | Action group `ag-craves-ops` emails everyone who holds the Owner role on the subscription (4 people on 25 Dec 2026; no address is stored in the group). Three log alert rules on `law-craves-prod` use it. Each is evaluated every 15 minutes over the last 30, emails once when it fires and resolves by itself: `craves-alert-lines` (any `CRAVES_ALERT` line, one alert per code; it leaves out `LEDGER_OUTBOX_BACKLOG`, which fires until a ledger publisher exists, and `CASHFREE_PAYOUT_REFUSED`, known since 15 Dec 2026: take that second filter out once Cashfree accepts transfers), `craves-failed-jobs` (a scheduled job threw, or the mail service refused an email: `Unexpected error occurred in scheduled task`, `ACS_EMAIL_REFUSED`, `ACS_EMAIL_SEND_UNKNOWN`) and `craves-platform-restart` (8 or more apps started within 30 minutes, as in the Azure maintenance of 10, 16 and 23 Dec; releasing 8 apps inside half an hour sets it off too). They were created by hand with the owner's go-ahead, not from `infra/monitoring/silent-failure-alerts.bicep`, and a test email arrived on 25 Dec at 10:05 IST. Until then `rg-craves-prod` had no alert rule and no action group. Not covered: an email or push the delivery worker gives up on (`Email delivery failed requestId=`, `Push delivery failed requestId=`); it logs no `CRAVES_ALERT` line and keeps the reason in the database. To remove: `az monitor scheduled-query delete -g rg-craves-prod -n <rule> --yes` for each rule, then `az monitor action-group delete -g rg-craves-prod -n ag-craves-ops` |
| Outbound address | NAT gateway `nat-craves-prod`, public address `pip-craves-nat` 20.219.4.48 (which subnets use it: not checked) |
| Network security group | `nsg-rehearsal` (what it is attached to: not checked) |
| DNS | Zone `craves.in` in `rg-craves-prod`. The apex and `vm` are A records to 98.70.218.216; `www`, `api`, `admin` and `voice` are CNAMEs to `vm.craves.in`. `*.svc`, an A record to the old VM's 20.235.67.50, was removed on 23 Dec 2026. Mail records point at Microsoft 365 |
| Releases | **Manual**, one app at a time: `docs/runbooks/deploy-container-apps.md`. That runbook (30 Nov 2026) says no pipeline deploys here; Azure DevOps was not checked on 11 Dec. The Azure DevOps org `ravitejamm6` and its `release-<feature>` pipelines deployed to subscription 34eefd95 until 17 Nov 2026 |
| Subscription 34eefd95 | Not production since 28 Nov 2026. Do not deploy to it. What is left in it, and whether it still costs money, is not checked: the account that ran the inventory cannot see it |

What runs (11 Dec 2026; `web`, `admin`, `catalog`, `order`, `integration`, `notification` and `advanced` re-read on 23 Dec 2026, 23:40 IST; `web`, `admin`, `integration`, `subscription` and `user-chef` again on 24 Dec 2026; database copies before the releases: `before-5eab02b17bfa` and `before-18b40afa6d1f` on `pg-craves-prod`). Every image tagged with a commit is on `main`.

| App | Image in `cravesacrcae6fb` | Commit |
|---|---|---|
| `gateway` | `gateway:v12` | not a commit tag; holds the custom domains |
| `gw` | `gateway:v15` | 30 Dec 2026, about 15:15 IST: v14 plus one rule (`@opr55`, `POST /api/v1/backoffice/chef-onboarding/follow-ups/{id}/stop|resume`), built from `release-followup/gw15/` on branch `tmp/followup-release`; roll back to `gateway:v14` (v13 and v14 added the FSSAI desk rules on 27 Dec and were not recorded here). The website and admin reach the backends through this app |
| `web` | `craves/customer-web-next:69a0dd48578c` | 27 Dec 2026, 19:37 IST (#847 crash reports to `/api/client-errors`, released through #851; also carries #849); read live as `88311474f8a7` before this release (`main` up to #848, with the #845 root-layout error page and the #846 HSTS header; released by another session on 27 Dec at 16:52 IST and not recorded here); roll back to `88311474f8a7`. Earlier: `508ea3c7ffa9`, 24 Dec 2026, 19:31 IST (#833); previous `18b40afa6d1f` (#830), `5eab02b17bfa` |
| `admin` | `craves/admin-web:f3c23bbd49b5` | 30 Dec 2026, about 17:35 to 18:10 IST (#867: follow-up calls to chefs who stopped before submitting: Kitchens > Follow-up calls); roll back `craves/admin-web:0429729f75b2`. Earlier: 27 Dec 2026, about 23:00 IST (#855: the All users search also finds profile names; also carries the web changes of #847, #852 and the kitchen FSSAI number, which this app does not serve to customers); roll back to `4ddb359c5079` (#849, 27 Dec about 21:45 IST). Earlier: `1632dd380caa`, 27 Dec 2026, about 17:20 IST (#836 admin lists and #838 passbook reading; read live as `f2b1bdea1015` before this release (FSSAI desk, #839, released by another session on 27 Dec and not recorded here)); roll back to `f2b1bdea1015`. Earlier: `18b40afa6d1f`, 24 Dec 2026, 17:14 IST (#830); previous `5eab02b17bfa` |
| `auth` | `craves/auth-service:9db111b4dd8b` | 28 Dec 2026, 05:09 IST (#860: a fixed sign-in code for Google Play's reviewer, off until `CRAVES_PLAY_REVIEW_PHONE` and `CRAVES_PLAY_REVIEW_CODE` are set, `docs/riders/GO-LIVE.md` section 11; no migration; revision `auth--0000011`, 0 restarts); roll back to `0429729f75b2`. Earlier: `0429729f75b2`, 27 Dec 2026, about 22:50 IST (#855: the admin list search accepts several account IDs; nothing else changed in this service since `1632dd380caa`); roll back to `1632dd380caa`. Earlier: `1632dd380caa`, 27 Dec 2026, about 17:20 IST (#836 admin lists and #838 passbook reading; read live as `7852f7d7a09d` before this release (#839 with V22, released by another session on 27 Dec and not recorded here)); roll back to `7852f7d7a09d`. Earlier: `3538abb38694`, 7 Dec 2026 |
| `catalog` | `craves/catalog-service:5eab02b17bfa` | 23 Dec 2026 (#822); previous `26a0c84ea0d8` |
| `user-chef` | `craves/user-chef-service:7ec17adff7e2` | 31 Dec 2026, about 01:10 IST (#871, text only: the assistants say customer ordering opens very soon, no date); roll back `craves/user-chef-service:a51855d185be`. Earlier: `a51855d185be`, 31 Dec 2026, about 00:25 IST (#869: a Sarvam voice agent can place and hold the follow-up calls; no migration; nothing else carried). The `CRAVES_SARVAM_*` settings are not set yet, so nothing changes until they are (`bash followup.sh sarvam`, branch `tmp/followup-release`). Roll back `craves/user-chef-service:f3c23bbd49b5`. Earlier: `f3c23bbd49b5`, 30 Dec 2026, about 17:35 to 18:10 IST (#867: follow-up calls to chefs who stopped before submitting; migration V26, two new tables; also carries #855). Settings added the same evening, calls OFF: `CRAVES_CHEF_FOLLOWUP_CALLS_ENABLED=false`, `CRAVES_EXOTEL_CALLER_ID`, `CRAVES_EXOTEL_APP_ID`, `CRAVES_EXOTEL_ACCOUNT_SID`, `CRAVES_CHEF_FOLLOWUP_CALLS_SKIP_PHONES` (secret `followup-skip-phones`, copied from auth's OTP test list). Not set yet: the Exotel API key and token, and the start date (`docs/voice-support/README.md`). Roll back `craves/user-chef-service:8c067dd1ca38` (the V26 tables stay; harmless). Earlier: read live on 27 Dec 2026, about 22:15 IST (#852, released by another session; includes #849, which was live as `4ddb359c5079` from about 21:45 IST). Earlier: `1632dd380caa`, 27 Dec 2026, about 17:20 IST (#836 admin lists and #838 passbook reading; read live as `7852f7d7a09d` before this release (#839, released by another session on 27 Dec and not recorded here)); roll back to `7852f7d7a09d`. Earlier: `2965145487c6`, 25 Dec 2026, 10:01 IST (#817; read live on 26 Dec, the release was not recorded here at the time); previous `26a0c84ea0d8` of 30 Nov 2026; settings changed on 23 Dec 2026 (below) and on 24 Dec 2026 (`CRAVES_KITCHENLAUNCHALERTS_RADIUSMETERS` = `5000`; an image from #833 or later has it built in), not in the archived definition |
| `voice` | `craves/voice-support-gateway:7ec17adff7e2` | 31 Dec 2026, about 01:10 IST (#871, text only: the assistants say customer ordering opens very soon, no date); roll back `craves/voice-support-gateway:f3c23bbd49b5`. Earlier: `f3c23bbd49b5`, 30 Dec 2026, about 17:35 to 18:10 IST (#867: follow-up calls to chefs who stopped before submitting: the agent recognises a call Craves placed); roll back `craves/voice-support-gateway:2965145487c6`. Earlier: 25 Dec 2026, 10:06 IST (#817; read live on 26 Dec, the release was not recorded here at the time); previous `26a0c84ea0d8` of 30 Nov 2026; `VOICE_LIVE_ENDPOINT` changed on 23 Dec 2026 (row "Voice AI"), not in the archived definition |
| `order` | `craves/order-service:5eab02b17bfa` | 23 Dec 2026 (#822, V47 to V50); previous `d2f5d9e7f42c`; settings changed on 23 Dec 2026 (below), not in the archived definition |
| `subscription` | `craves/subscription-service:508ea3c7ffa9` | 24 Dec 2026, 19:29 IST (#833); previous `33fd23f6ec00`; settings changed on 23 Dec 2026 (below), not in the archived definition |
| `integration` | `craves/integration-service:9db111b4dd8b` | 28 Dec 2026, 05:12 IST (#860: the reviewer's test rider may change phones, off until `CRAVES_FLEET_REVIEW_RIDER_ID` is set; no migration; revision `integration--0000040`, 0 restarts); roll back to `1632dd380caa`. Earlier: `1632dd380caa`, 27 Dec 2026, about 17:20 IST (#836 admin lists and #838 passbook reading; also carries #842, which changes nothing until a road tariff is switched on); roll back to `18b40afa6d1f`. Earlier: `18b40afa6d1f`, 24 Dec 2026, 09:47 IST (#830, V213; also carries #825); previous `5eab02b17bfa` (#822, V212); settings changed on 23 Dec 2026 (below), not in the archived definition. Its 02:00 IST courier score job failed every night from 16 Dec to the run of 24 Dec (a stored average of 100.00000000000001 broke the 0 to 100 check); the fix (#825) is live since 24 Dec 2026, and the run of 25 Dec at 02:00 IST completed (`archivedScores=4, providersProcessed=1, providerDaysFolded=2`) |
| `notification` | `craves/notification-service:5eab02b17bfa` | 23 Dec 2026 (#822); previous `a6a46c1f994b`. The archived app definition still names an older image and the old mail secret value: do not apply it without updating both |
| `referral`, `referral-members` | `craves/referral-service:6d47888df723` | 5 Nov 2026 (#618) |
| `advanced` | `craves/advanced-features-service:c944c7a79aa9` | 24 Dec 2026, 02:06 IST (#828); previous `ce0d7109546a` (#826), `5eab02b17bfa` (#822) and `b56289584150`; settings changed on 23 Dec 2026 (below), not in the archived definition. `CRAVES_ADV_SEARCH_EMBEDDINGS_URL` is set; search by meaning starts by itself when 20 dishes are on sale (`docs/runbooks/dish-search.md`, step 5) |
| `delivery-intel` | `craves/delivery-intelligence-admin:d6e77ecfe4fe` | 30 Oct 2026 |
| `valhalla` | `ghcr.io/valhalla/valhalla-scripted`, pinned by digest (`sha256:d6e6a155…`, read 26 Dec 2026; not from this registry) | not built from this repo; added 7 Dec 2026 |

Settings changed by hand on 23 Dec 2026. None is in the archived app definitions, so applying one of those puts the old value back:

| App | Setting | Now | Before |
|---|---|---|---|
| `user-chef`, `order`, `subscription` | `CRAVES_NOTIFICATION_INTERNAL_BASE_URL` | the `notification` app's own internal address | the internal gateway's `/api/v1/notifications`, which answers 401 to a call without a user token, so every notice failed |
| `user-chef`, `order`, `subscription` | `CRAVES_NOTIFICATION_INTERNAL_KEY` | secret `craves-internal-service-key` | set on `user-chef` only |
| `user-chef`, `order` | `CRAVES_NOTIFICATION_OUTBOX_DISPATCHER_ENABLED` | `true` | not set, so queued notices never left. The queue went out that evening: 31 notices from `user-chef`, 69 from `order` |
| `notification` | `CRAVES_AUTH_INTERNAL_SERVICE_SECRET` | secret `craves-internal-service-secret` | not set, so emailing a document could not look up the recipient |

All four rows read the same on 25 Dec 2026, after the releases of 23 and 24 Dec, and a kitchen-opened alert went to 3 customers on 24 Dec at 14:27 IST. Still not set that day: `CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED` on `order`, so a chef gets no new-order notice or reminder, kitchen auto-accept does nothing, and an order a chef does not answer is not timed out or refunded by itself (`OrderAlertMonitor` logs it as `CHEF_ACCEPTANCE_OVERDUE`, which the `craves-alert-lines` rule emails; it has logged none since the logs begin on 27 Nov 2026. What the switch does and what to weigh: `docs/release/2026-10-13-chef-app-backend-runbook.md`, step 5), and `CRAVES_CHEF_SIGNUP_ALERT_EMAIL` on `user-chef`, so the team gets no email about a new chef application.

Set the same evening for the release of #822 (what each one does: `docs/runbooks/advanced-features-release.md`). None existed before, except `CRAVES_DOMAIN_EVENT_ENABLED_TYPES`:

| App | Settings |
|---|---|
| `integration` | real refunds: `CRAVES_REFUND_CONSUMER_ENABLED`, `CRAVES_REFUND_STATUS_PUBLISHER_ENABLED`, `CRAVES_REFUND_PRODUCTION_RECONCILIATION_APPROVED`, `CRAVES_REFUND_RECONCILIATION_ENABLED`, `CRAVES_REFUND_PRODUCTION_PROVIDER_EXECUTION_APPROVED`, `CRAVES_REFUND_PROVIDER_EXECUTION_ENABLED` = `true`. Also `CRAVES_SCHEDULED_PAYMENT_GUARD_ENABLED`, `CRAVES_ADVANCED_CHECKOUT_COMPANY_SHARE_ENABLED` = `true`, `CRAVES_ADVANCED_INTERNAL_BASE_URL` (the `advanced` app) and `CRAVES_ADVANCED_INTERNAL_SECRET` (secret `craves-internal-service-secret`) |
| `order` | `CRAVES_DOMAIN_EVENT_ENABLED_TYPES` = `CHEF_ACCEPTED_ORDER,ORDER_READY_FOR_PICKUP,REFUND_REQUESTED,ORDER_CANCELLED` (before: the first two), `CRAVES_REFUND_STATUS_CONSUMER_ENABLED`, `CRAVES_ADVANCED_CHECKOUT_OPTIONS_ENABLED`, `CRAVES_ADVANCED_CHECKOUT_BATCH_HOLDS_ENABLED`, `CRAVES_ADVANCED_CHECKOUT_COMPANY_SHARE_ENABLED`, `CRAVES_ADVANCED_CHECKOUT_PARTY_ORDERS_ENABLED`, `CRAVES_SCHEDULED_ORDER_DEFAULT_ENABLED` = `true`, `CRAVES_KITCHEN_LOAD_MINUTES_PER_OPEN_ORDER` = `5`, `CRAVES_KITCHEN_LOAD_MAX_EXTRA_MINUTES` = `60` |
| `advanced` | `CRAVES_ADV_ORDER_INTERNAL_BASE_URL`, `CRAVES_ADV_CATALOG_INTERNAL_ORIGIN` (the two apps inside the environment), the Azure OpenAI address, model and key for Ask Craves (secret `azure-openai-key`, a copy of the one in the key vault) |
| `notification` | `CRAVES_NOTIFICATION_PUSH_ENABLED`, `CRAVES_NOTIFICATION_DELIVERY_WORKER_ENABLED` = `true`; `CRAVES_NOTIFICATION_EMAIL_ENABLED` was already `true` |

Before refunds were switched on, the readiness report had no blockers and all its counts were 0, and `order` had logged no waiting refund since 3 Dec. Staff rules saved in admin the same evening: problems can be reported for 3 days; party orders from 10 portions, 24 hours' notice, up to 30 days ahead, paid in full.

Finance settings saved in admin on 24 Dec 2026, about 08:07 IST (version 3 to 4), as the owner decided. Everything not named here stayed the same:

| Setting | Now | Before |
|---|---|---|
| Chef fee | 13%, with 18% GST on top | 7%, GST inside |
| Platform fee | ₹8.47, with 18% GST on top: ₹9.99 | ₹0.00 |
| GST on delivery | 5% | 18% |
| Delivery price, by straight line | ₹40.00 up to 2.308 km, then ₹9.10 a km | ₹40.00 up to 4 km, then ₹9.00 a km |

Taking the road as 1.3 times the straight line, the delivery price is ₹40 up to 3 km by road and then ₹7 a km: the same as the rider's pay since V213. Change one and the other must follow. The farthest delivery is 5 km in a straight line, about 6.5 km by road, since 24 Dec 2026, 17:44 IST (version 5; before: 50 km). The same 5 km is written in the website, the Craves app, meal plans (`subscription`) and the kitchen-opened alert (`user-chef`): change them together.

The image tags of 24 Dec are not in the archived app definitions.

### Read-only checks (audit of 26 Dec 2026)

Run in Cloud Shell on 26 Dec 2026, 17:30 IST, from a team account. Each only reads, changes nothing and costs nothing; run them again after any change.

What they showed:

- **Backups and server:** in the rows "PostgreSQL" and "Backups" above.
- **Replicas:** all 17 apps run at least 1 and at most 1.
- **Images:** as in the table above, after correcting `user-chef`, `voice` and `valhalla`.
- **Environment:** `CRAVES_ENVIRONMENT` is `prodlow` on every service, so the runtime lock applies.
- **Chef acceptance worker: on since 26 Dec 2026, about 18:07 IST** (owner's decision that day). `CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED` = `true` on `order`, revision `order--0000011` (before: `order--0000010`), read back healthy with one replica. A chef now gets the new-order notice and the reminders at 10 and 20 minutes, kitchen auto-accept works, and an order nobody answers in 30 minutes is declined and its refund asked for. Before the change the read showed `CRAVES_DOMAIN_EVENT_ENABLED_TYPES` with `REFUND_REQUESTED` and `CRAVES_NOTIFICATION_OUTBOX_DISPATCHER_ENABLED` = `true` on `order`. Undo: `az containerapp update -g rg-craves-prod -n order --set-env-vars CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED=false`. The sentence above that says it was not set describes 25 Dec.
- **Off:** no app sets a token revocation or auth rate limit switch (they need Redis).
- **Old subscription 34eefd95:** the account used sees only this subscription, so what is left there is still not checked.
- **Riders:** on `integration`, `CRAVES_FLEET_ENABLED`, `CRAVES_FLEET_RIDER_API_ENABLED`, `CRAVES_FLEET_LOCATION_INGEST_ENABLED` and `CRAVES_FLEET_CUSTOMER_POSITION_ENABLED` are `true`; `CRAVES_FLEET_TEST_MODE` and `CRAVES_FLEET_PAYOUT_EXECUTION_ENABLED` are `false`.
- **Meal plans:** on `subscription`, the billing generator, billing publisher, occurrence generator, capacity projection, order request worker and order publisher are on.
- **Empty values:** on `integration`, `CRAVES_RAZORPAY_WEBHOOK_INGRESS_ENABLED`, `CRAVES_DELIVERY_COMMAND_WEBHOOK_PROCESSING_ENABLED` and `CRAVES_DELIVERY_WEBHOOK_PROCESSING_ENABLED` are set to an empty value. What the services do with that is not checked.
- **Test sign-in left set:** on `auth`, `CRAVES_OTP_TEST_ENABLED` and `CRAVES_EMAIL_TEST_ENABLED` are `true`, with the test code and the 210 test numbers as plain values, not secrets. `CRAVES_OTP_TEST_EXPIRES_AT` is 11 Oct 2026, so `CentralOtpTestBypass` refuses every test sign-in; a new expiry would switch it back on. To close that, set the two `*_TEST_ENABLED` switches to `false` and remove `CRAVES_OTP_TEST_CODE`. Keep the two whitelists: `CentralOtpTestBypass` uses them to keep the test numbers out of real SMS even when the bypass is off.
- **Service Bus** (`sb-craves-cae6fb`, Standard): topic `craves-domain-events` has the seven subscriptions the code uses by default; the two `-v3` session subscriptions do not exist and their switches are off. Queues: `delivery-command`, `notification-command`, `payment-command`, `subscription-schedule`. No `fleet-timers` queue (`CRAVES_FLEET_TIMERS` is off). Nothing waiting and nothing dead-lettered anywhere.

```bash
# 1. Backups: server size, how many days are kept, the earliest point a restore can go back to.
az postgres flexible-server show -g rg-craves-prod -n pg-craves-prod \
  --query "{sku:sku.name,tier:sku.tier,backup:backup,ha:highAvailability.mode}"

# 2. Each app's image and replica limits.
az containerapp list -g rg-craves-prod -o table \
  --query "[].{app:name,min:properties.template.scale.minReplicas,max:properties.template.scale.maxReplicas,image:properties.template.containers[0].image}"

# 3. Which switches are set on each app. Prints on/off settings only; a setting that reads a secret prints no value.
for a in $(az containerapp list -g rg-craves-prod --query "[].name" -o tsv); do
  echo "== $a"
  az containerapp show -g rg-craves-prod -n "$a" -o tsv \
    --query "properties.template.containers[0].env[?contains(name,'ENABLED')||contains(name,'MODE')||name=='CRAVES_ENVIRONMENT'].[name,value]"
done

# 4. Service Bus: the code expects topic craves-domain-events and queues notification-command, delivery-command, fleet-timers.
az servicebus topic subscription list -g rg-craves-prod --namespace-name sb-craves-cae6fb \
  --topic-name craves-domain-events -o table --query "[].{subscription:name,waiting:countDetails.activeMessageCount,dead:countDetails.deadLetterMessageCount}"
az servicebus queue list -g rg-craves-prod --namespace-name sb-craves-cae6fb -o table \
  --query "[].{queue:name,waiting:countDetails.activeMessageCount,dead:countDetails.deadLetterMessageCount}"
```

What to look for:

- **Backups:** `backupRetentionDays` and `earliestRestoreDate` present means Azure keeps automatic backups. A restore has still not been tested; a test makes a second server that is billed while it exists.
- **Switches:** the code's default for most background workers is off (`application.yml` of each service). A worker missing from the output is off in production. Check at least `CRAVES_ENVIRONMENT` (must start with `prod`, or the runtime lock does nothing), `CRAVES_FLEET_ENABLED` on `integration`, and `CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED` on `order`.
- **Service Bus:** a subscription or queue the code names but the output lacks means those messages go nowhere. A `dead` count above zero means messages failed and were set aside.

The gateway's Caddy config and the app definitions are still only in `mig-work.tgz` (row "Storage accounts"). They hold secret values and this repository is public: do not commit them as they are. Putting a copy with the secret values removed into the repository is open work.

The delivery worker sends waiting email and push requests that are less than a day old; older ones stay unsent (rule in `NotificationDeliveryRepository.claim`). From switching it on until 23:45 IST it sent no email. Mind the email limit (row "Email" above). On 24 Dec one email request failed all 8 attempts, from 18:09 to 19:13 IST. The worker logs `Email delivery failed requestId= attempt=` without the reason and stores it in the database (`notification_request.last_error`, and `channel_delivery_dead_letter` after the last attempt), which was not read. The recipient lookup reached `auth`, which logged no rejection, so a recipient with no verified email address is the likeliest cause (not proven).

## Previous: subscription 34eefd95 (29 Oct – 27 Nov 2026)

> **Out of date since 28 Nov 2026.** Nothing in this section describes production now. It is kept as a record of the VM period. Anything here that tells you to change the VM, `/opt/craves/compose.json`, Caddy on the VM or the VM's backup job describes the old setup.

On the night of 16–17 Nov 2026 (IST) every app and the database moved from Container Apps to Docker containers on one VM, `vm-craves-compact`. The old container apps, flexible servers and network were deleted on 17 Nov between 03:52 and 04:37 IST. The tables below were checked against live Azure on 26 and 27 Oct 2026 (read only); the VM layout is from the owner, 19 Nov 2026. Production had moved to subscription 34eefd95 on 29 Oct 2026 (cut-over about 23:45 UTC).

### Subscription 34eefd95

| What | Name |
|---|---|
| Azure subscription | `34eefd95-1a19-416f-b9df-92b326500615` (account ravitejamm6@gmail.com) |
| Tenant | `182d6285-5895-47f8-9ade-77b10854ed0d` |
| Compute (since 17 Nov 2026) | VM `vm-craves-compact` in `rg-craves-compact-prod`. No Azure Container Apps remain |
| Resource groups | `rg-craves-compact-prod` (the VM). Until 17 Nov the apps ran in one group per feature, `rg-craves-<feature>-prod` (auth, catalog, order, user-chef, notification, subscription, integration, referral, voice, web, admin, delivery-intel), plus `rg-craves-data-business-prod`, `rg-craves-shared-prod`, `rg-craves-ops-prod`, `rg-craves-dns-prod`; which of them still hold anything production uses is to be confirmed by the owner |
| Container registry | Two, from the owner's findings (19 Nov 2026). `/opt/craves/images.txt` on the VM lists images as `cravesacr34eefd.azurecr.io/craves/<service>:<12-char commit>`; some running containers still name the older `crcravesprod34eefd` (images were copied between the two around 16 Nov). Read which one each service runs from with `docker ps` on the VM, not from `images.txt`. Registry storage is billed, so `docs/runbooks/deploy-vm.md` keeps new images on the VM |
| API gateway | Caddy on the VM. `api.craves.in` points at the VM. No API Management service exists since 17 Nov 2026. Caddy's config has an `api_routes` block with one matcher per route (the old APIM routes rewritten for Caddy); it lives on the VM and is not in this repo. A new route, or a gateway limit such as a body size or rate limit, needs a Caddy rule on the VM. The APIM files and scripts in this repo (`infra/apim/*`, `scripts/apim/*`) no longer configure production |
| Service Bus | `sb-craves-std-34eefd` (Azure; the apps on the VM connect to it) |
| Redis | Azure Managed Redis `amr-craves-prod-34eefd` (the apps on the VM connect to it; not re-checked on 19 Nov 2026) |
| DNS | zone `craves.in` in `rg-craves-dns-prod` (registrar GoDaddy) |
| Releases | **Manual since 17 Nov 2026.** Nothing deploys a merge to the VM: no deploy agent, CI runner, auto-updater or scheduled job runs on it, and nothing in this repo runs commands on it. The services are defined in one file on the VM, `/opt/craves/compose.json`, edited by hand (last on 18 Nov 2026). A flag set on the VM takes effect only once the service runs a build that has the code. Until 17 Nov the Azure DevOps org `ravitejamm6`, project `Craves-New-Original`, mirrored `main` and its `release-<feature>` pipelines rolled out to Container Apps; they no longer deploy anything. |
| What runs (19 Nov 2026) | Older merges that are on `main`, not current `main`: integration and order `66157cf` (#658, 14 Nov), user-chef `c3421f9` (#663, 14 Nov), web and admin `8c9951a` (16 Nov). The voice and web images carry PR-number tags (`pr699-…`, `…-pr700`) not yet traced to a commit. Nothing merged from 17 Nov 2026 onward (#677 on) is live |

### The VM (17–27 Nov 2026)

| What | Value |
|---|---|
| VM | `vm-craves-compact`, resource group `rg-craves-compact-prod`, subscription 34eefd95 |
| Open ports | The network security group allows only 80 and 443 from the internet. Port 22 (SSH) is reachable only from inside the virtual network |
| Gateway | a Caddy container, in front of the app containers (see "API gateway" above) |
| Apps | each service runs as a Docker container on the VM, defined in `/opt/craves/compose.json` |
| Database | one container, `craves-postgres-1`: PostgreSQL 16.9, image `postgis/postgis:16-3.5`, reachable only on Docker's private network on the VM |
| Deploy a service | by hand, one service at a time, with no Azure cost: `docs/runbooks/deploy-vm.md` |
| Gateway rules ready, not applied | courier webhook body limits, ring receipt and courier billing routes for Caddy: `infra/caddy/README.md` |
| Logs | Logs stay on the VM: Docker keeps 3 files of 20 MB per container. There is no Azure Monitor agent and nothing reaches Log Analytics (`law-craves-prod`). Production no longer writes `ContainerAppConsoleLogs_CL`, so the Kusto queries on this page and elsewhere find nothing new, and no alert rule in this repo can fire |

Each service and its database (all in `craves-postgres-1`):

| Service | Database | Key Vault until 17 Nov (used by the VM: to be confirmed) |
|---|---|---|
| auth | `craves_auth_db` | `kv-crv-auth-34eefd` |
| user-chef | `craves_business_db` | `kv-crv-userchef-34eefd` |
| subscription | `craves_business_db` | `kv-crv-subs-34eefd` |
| catalog | `craves_business_db` | `kv-crv-catalog-34eefd` |
| notification | `craves_business_db` | `kv-crv-notif-34eefd` |
| order | `craves_business_db` | `kv-crv-order-34eefd` |
| integration | `craves_integration_db` | `kv-crv-integ-34eefd` |
| advanced | `craves_advanced_db` | none listed |
| referral, referral-members | `craves_referral_db` | `kv-crv-referral-34eefd` |
| admin | none of its own | `kv-crv-admin-34eefd` |
| delivery-intel | none of its own | `kv-crv-delintel-34eefd` |
| web | none of its own | `kv-crv-web-34eefd` |
| voice | whether it runs on the VM is to be confirmed by the owner | `kv-crv-voice-34eefd` |

Extensions: `craves_business_db` has pgcrypto 1.3 and PostGIS 3.5.2; `craves_integration_db` has PostGIS 3.5.2 in schema `public` (added 19 Nov 2026, fix-program D-2); the others have only plpgsql. The database is not an Azure flexible server, so server parameters such as `azure.extensions` do not apply.

### Pre-launch gaps (19 Nov 2026)

- One VM runs every app and the database: if it stops, everything stops.
- Deploys are manual, with no pipeline, canary or rollback.
- Production runs merges from 14–16 Nov; deploy a build from current `main` next.
- No alerting: logs stay on the VM and nothing reaches Log Analytics.
- The courier webhook body size and rate limits (`infra/apim/courier-webhooks`) and the new admin and rider routes (ring receipt, courier billing) are not in Caddy's config.
- No database restore has been tested.

### Backups and recovery

- A cron job on the VM runs at 03:00 IST every day. It runs `pg_dump` of each database, keeps the dumps on the VM for 7 days and uploads each one to blob storage `stcravesdocs34eefd`, path `db-backups/<weekday>/`, also kept for 7 days. It first ran on 17 Nov 2026 at 03:25 IST.
- Gaps, as of 19 Nov 2026:
  - Daily only: up to about one day of data can be lost.
  - No Azure Backup of the VM.
  - No restore has been tested (procedure below).
  - The VM is a single point of failure.

#### Restore test

Restore into a scratch database, **never into the live one**. It uses the production VM's CPU and disk, so run it off-peak. Repeat for each database. Below, `<db>` is the live database (for example `craves_integration_db`) and `<name>` is its name without `craves_` and `_db` (for example `integration`). The admin role is `postgres`.

1. Find the dump. The backup job is `/etc/cron.d/craves-backup` (not root's crontab). Its dumps are in `/opt/craves/backup/nightly/`, one per database and day, named like `craves_integration_db-2026-11-18.dump`. The job runs `pg_dump -Fc`, so each dump is in custom format and is restored with `pg_restore`. `head -c 5 <dump>` must print `PGDMP`.
2. Check free disk. The restored copy needs about as much space as the live database, not the dump's size:

   ```bash
   docker exec craves-postgres-1 psql -U postgres -Atc "select pg_size_pretty(pg_database_size('<db>'))"
   df -h /var/lib/docker
   ```

   The VM had 28 GB free on 19 Nov 2026. Stop if the free space is not well above the database size.
3. Create the scratch database:

   ```bash
   docker exec craves-postgres-1 psql -U postgres -c "CREATE DATABASE restore_test_<name>"
   ```

4. Restore into it:

   ```bash
   docker exec -i craves-postgres-1 pg_restore -U postgres --no-owner --no-acl -d restore_test_<name> < /opt/craves/backup/nightly/<db>-<date>.dump
   ```

   Read the last line: `errors ignored on restore: N` lists errors that were skipped. No such line means none.
5. Compare with the live database. The main check is the number of tables, run in both `restore_test_<name>` and `<db>`; the two must match:

   ```bash
   for d in restore_test_<name> <db>; do
     docker exec craves-postgres-1 psql -U postgres -d "$d" -Atc "select count(*) from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema')"
   done
   ```

   Optionally, also count the rows of one busy table in each. The live count may be slightly higher, because the live database has moved on since 03:00.
6. Drop the scratch database: `docker exec craves-postgres-1 psql -U postgres -c "DROP DATABASE restore_test_<name>"`.
7. Record the date and the result here.

### Later, costs money (owner decision 19 Nov 2026: not now)

Nothing below is turned on. Each closes a gap named in "Pre-launch gaps" or "Backups and recovery" above, and each except the last adds to the Azure bill, so each needs the owner's go-ahead.

| Item | What it fixes | Cost |
|---|---|---|
| Azure Backup of the VM | No Azure Backup of the VM: the whole VM can be rebuilt quickly from a recovery point | Costs money: monthly, by disk size |
| More frequent database backups to storage, or a standby database or VM | Daily-only dumps and the single point of failure: lose less than a day of data, or keep running if the VM fails | Costs money: small (more uploads) to large (a second VM) |
| Send the VM's container logs to Log Analytics | No alerting: the alert rules in `infra/monitoring` can then work and page when something breaks (after their queries are changed to the new table) | Costs money: billed per GB ingested |
| Fleet timer messages through Service Bus (`infra/fleet-timers`), once `CRAVES_FLEET_TIMERS` is turned on | Riders hear of an order when its next check is due, not only on the delivery command's 5 s pass (`docs/riders/DISPATCH.md` "Timers") | Costs money: tiny, per message |
| Custom Caddy build with a rate-limit module | The courier webhook rate limit, which stock `caddy:2.10` cannot do (`infra/caddy/README.md`) | **No Azure cost**, effort only: built on the VM and kept in its local image store |

## Before 17 Nov 2026: rules on Container Apps

These held on Container Apps in subscription 34eefd95. Production is on Container Apps again since 28 Nov 2026, in another subscription with other names (section "Current"); what applies now is noted in each.

- **Each app runs as its own user-assigned identity** (`id-craves-<feature>-prod`) and must name it in `AZURE_CLIENT_ID`. The services' Azure SDK (`DefaultAzureCredential`) needs that setting to reach Service Bus; without it, the call fails with "Unable to load the proper Managed Identity" and no event leaves the service. Order, integration and subscription ran without it from the move until 1 Nov 2026, so no order event reached Service Bus in that time. Since 28 Nov 2026 the subscription has one user-assigned identity, `id-craves-apps`; whether each app names it in `AZURE_CLIENT_ID` is not checked.
- **Guest support chat trusts the web server only once told to.** On user-chef, set `CRAVES_SUPPORT_GUEST_FORWARDER_HEADER` and `CRAVES_SUPPORT_GUEST_FORWARDER_IPS` (the web app's address as user-chef sees it, same value as auth's `CRAVES_CENTRAL_OTP_FORWARDING_IPS`). On Container Apps these were `X-Azure-SocketIP` and the web app's outbound address. Since 28 Nov 2026 the setting goes on the `user-chef` container app in `rg-craves-prod`; the right header and address behind the `gateway` app (Caddy) are not checked. Until then any caller that reaches the API directly can name its own `X-Craves-Visitor` and take the whole shared guest chat budget. The header without the list stops the service from starting; remove the header first.
- **Traffic was pinned to a named revision** (multiple-revision mode). A setting changed with `az containerapp update` made a new revision that got no traffic until it was moved to it (`docs/riders/GO-LIVE.md` §8). Since 28 Nov 2026 the apps run in single-revision mode: a new revision replaces the old one (`docs/runbooks/deploy-container-apps.md`).
- **Rolling one app back** (handbook 108, added 10 Nov 2026): `bash scripts/release/rollback-revision.sh ca-craves-<feature>-prod [revision]` moved traffic between Container Apps revisions. It targets the old app names and has nothing to act on since 17 Nov 2026. Since 28 Nov 2026 a rollback puts the previous image back by hand (`docs/runbooks/deploy-container-apps.md`, step 6). The old org's narrow `azure-pipelines-*-rollback.yml` pipelines still target the old resource group: do not run them.

### Web and admin: answer only our Front Door (`X-Azure-FDID`)

> Written for Front Door `afd-craves-prod` in subscription 34eefd95, before 17 Nov 2026. Since 28 Nov 2026 no Front Door sits in front of craves.in, www or admin.craves.in (section "Current"), so `X-Azure-FDID` never arrives. Leave `CRAVES_FRONT_DOOR_CHECK` off: `enforce` would answer every request with 403.

`ca-craves-web-prod` (craves.in, www) and `ca-craves-admin-prod` (admin.craves.in) run the same app, `apps/customer-web-next`, and accept Azure Front Door's shared address ranges. Any other company's Front Door profile could send traffic to them and skip our WAF. Our profile, `afd-craves-prod`, stamps every request with `X-Azure-FDID: 59117d14-1c4f-402e-a98b-0fa1009de276`, and Front Door overwrites any value a client sends, so the app can trust the header. The id is not a secret.

The app checks the header first in `src/proxy.ts`, before anything else, in both the customer and the admin mode. Two settings control it, on each app:

| Setting | Value |
|---|---|
| `CRAVES_FRONT_DOOR_ID` | `59117d14-1c4f-402e-a98b-0fa1009de276`. The header must equal it exactly; whitespace around the setting is ignored. |
| `CRAVES_FRONT_DOOR_CHECK` | `off` (default), `report` or `enforce`, in lower case. Unset or any other value means off. |

- **off:** every request is answered, as before.
- **report:** a request whose header is missing or different is answered as before, and the app logs one line: `ORIGIN_CHECK_MISMATCH mode=report path=<path> hasFdid=<true|false>`. The line has no address, header value or query string.
- **enforce:** such a request gets `403 Forbidden` with `Cache-Control: no-store`.
- **A mode set but `CRAVES_FRONT_DOOR_ID` empty:** every request is answered (fail open, so a missing setting can never take the site down), and the app logs `ORIGIN_CHECK_MISCONFIGURED` once per process.
- Static `_next/static`, `_next/image` and `favicon.ico` are not checked (the proxy's `matcher` skips them).

The code ships switched off. The release template changes only the image and `CRAVES_BUILD_SHA`, so probes and these settings carry over to each release. Rollout, from Cloud Shell (not a pipeline), one app at a time, web first:

1. Make a new revision with:
   - the header `X-Azure-FDID: 59117d14-1c4f-402e-a98b-0fa1009de276` on the readiness probe, and on every other HTTP probe (startup, liveness) the app has. Under `enforce`, a probe without it gets 403: a failing readiness probe takes the revision out of service, and a failing liveness probe restarts it;
   - `CRAVES_FRONT_DOOR_ID=59117d14-1c4f-402e-a98b-0fa1009de276` and `CRAVES_FRONT_DOOR_CHECK=report`.

   Move traffic to it (previous bullet), then check craves.in, www and admin.craves.in.
2. Leave it a day, then read the mismatch lines in `law-craves-prod` (`rg-craves-shared-prod` → Logs):

   ```kusto
   ContainerAppConsoleLogs_CL
   | where TimeGenerated > ago(1d) and ContainerAppName_s in ("ca-craves-web-prod", "ca-craves-admin-prod") and Log_s has "ORIGIN_CHECK_"
   | parse Log_s with * "path=" path " hasFdid=" hasFdid
   | summarize count() by ContainerAppName_s, path, hasFdid
   | order by count_ desc
   ```

   If they come only from scanners, make another revision with `CRAVES_FRONT_DOOR_CHECK=enforce` and move traffic to it. Do not enforce if you see any of these:
   - any `ORIGIN_CHECK_MISCONFIGURED` line;
   - a steady stream of `path=/ hasFdid=false`. Front Door's own health probe (`HEAD /` over HTTPS, `User-Agent: Edge Health Probe`) counts only `200` as healthy, and Microsoft does not document whether the probe carries `X-Azure-FDID`. If it does not, enforce would mark the origin unhealthy. With every origin unhealthy, Front Door still sends traffic to all of them, so the site stays up, but the origin health metric drops and its alerts fire. After enforcing, watch the origin health percentage of the web and admin origin groups;
   - lines that match a release or monitoring job. The `release-web` and `release-admin` pipelines (Azure DevOps `ravitejamm6`) are not in this repo. If their canary health check calls the revision's own `*.azurecontainerapps.io` address without the header, every release would fail its health check and roll back under enforce.
3. Under `enforce`:
   - check craves.in, www, admin.craves.in and the availability tests;
   - check that a request with a wrong `X-Azure-FDID`, sent straight to the container app's `*.azurecontainerapps.io` address, gets 403.

To undo, make a revision with `CRAVES_FRONT_DOOR_CHECK=report` (or `off`) and move traffic to it, or move traffic back to the previous revision.

### Catalog: straight from Front Door

> Written for Container Apps in subscription 34eefd95, before 17 Nov 2026. `craves-catalog-direct-origin` pointed at catalog's container app, which was deleted on 17 Nov. Since 28 Nov 2026 `api.craves.in` points at the `gateway` app in `rg-craves-prod`, with no Front Door in the path. Do not run `scripts/frontdoor/configure-catalog-direct-route.sh`, and leave catalog's `CRAVES_FRONT_DOOR_CHECK` off.

Public catalog reads skip APIM. On 15 Nov 2026, with Front Door and APIM gateway logs turned on, APIM's two gateway machines each froze for 0.2–1 s at random (one about every 7 s, the other about every 30 s) at about 10 % of one unit's capacity, holding every request on that machine. APIM's own timer showed at most 3 ms for those requests, TCP connections to APIM never waited (1,754 opened, slowest 18 ms), and requests that skip APIM never stalled (Front Door p99: 15 ms for the web app, about 750 ms for anything through APIM). The freezes are inside the managed gateway, so catalog's busiest paths go around it.

| What | Value |
|---|---|
| Straight to catalog | route `craves-catalog-route` on endpoint `craves-prod-api` (api.craves.in): `/api/v1/catalog/*`, `/api/v1/discovery/kitchens`, `/api/v1/discovery/menu-items` → origin group `craves-catalog-origin-group` |
| Origins in that group | `craves-catalog-direct-origin` (catalog's own address) and `craves-catalog-apim-origin` (APIM, kept for the move and for undo) |
| Still through APIM | route `craves-catalog-apim-route`: `/api/v1/catalog/internal/*`, `/api/v1/catalog/admin/*`; and, through `craves-api-route`, everything else (signed-in discovery, `/api/v1/kitchens/me`, every other service) |
| Catalog's ingress | APIM, the 12 outbound addresses, and the web app's 157 Front Door ranges (`afd-*`) |

Catalog checks `X-Azure-FDID` like the web app (`FrontDoorOriginFilter`), with the same two settings, `CRAVES_FRONT_DOOR_ID` and `CRAVES_FRONT_DOOR_CHECK` (`off`, `report`, `enforce`). One difference: a request **without** the header is answered, because APIM and our own apps call catalog without Front Door. A request with a **different** id came through another company's profile: Front Door overwrites the header and no Front Door rule can change or remove it. Under `enforce` it gets `403` with `Cache-Control: no-store`; under `report` it is answered and logged as `ORIGIN_CHECK_MISMATCH mode=report path=<path>`. The settings carry over to each release.

Order, from Cloud Shell:

1. Make a catalog revision with `CRAVES_FRONT_DOOR_ID=59117d14-1c4f-402e-a98b-0fa1009de276` and `CRAVES_FRONT_DOOR_CHECK=report` (`az containerapp update --revision-suffix … --set-env-vars …`), give it 10 % of traffic for a few minutes once it is Healthy, then 100 %, and deactivate the old revision. With traffic still only through APIM there must be no `ORIGIN_CHECK_` lines (query above, with `ca-craves-catalog-prod`); then do the same with `enforce`.
2. `bash scripts/frontdoor/configure-catalog-direct-route.sh` prints the state. With `CONFIRM_FRONTDOOR_WRITE=true`: `allow-front-door` (refuses unless every revision taking traffic enforces the check), then `routes` (every request still goes through APIM), then `weight 100` (about 10 % straight to catalog), and `weight 1000` once the share looks right.
3. Watch which origin served each request and how long it took:

   ```kusto
   AzureDiagnostics
   | where Category == "FrontDoorAccessLog" and TimeGenerated > ago(30m) and requestUri_s has "/api/v1/catalog/"
   | summarize n = count(), p50 = percentile(todouble(timeTaken_s) * 1000, 50), p99 = percentile(todouble(timeTaken_s) * 1000, 99),
       errors = countif(toint(httpStatusCode_s) >= 500) by originName_s
   ```

**Undo:** `CONFIRM_FRONTDOOR_WRITE=true bash scripts/frontdoor/configure-catalog-direct-route.sh weight 0` sends every catalog request through APIM again within minutes; the routes and ingress ranges can stay.

Logs used for this (15 Nov 2026), all in `law-craves-prod`: diagnostic settings `fd-access-log` (Front Door access log) and `apim-gateway-log` (APIM gateway log, table `ApiManagementGatewayLogs`), and APIM's `azuremonitor` logger and diagnostic (every request, no client address, query strings hidden, no bodies or headers).

## Previous: subscription 721906c9 (idle since 29 Oct 2026, read only)

Everything below describes the old estate. Its apps, databases and storage still exist untouched as a fallback. Do not deploy to it, change it or run its pipelines.


| What | Name |
|---|---|
| Azure subscription | `721906c9-4a72-4606-830b-d3e7ace093ff` ("Azure subscription 1") |
| Tenant | `1e7e43ac-c7f5-4d47-a74f-289a7cc21508` |
| Resource group | `rg-craves-prodlow-centralindia` (Central India) |
| Container Apps environment | `cae-craves-prodlow-kmqgfy`, default domain `yellowdesert-9c7110ab.centralindia.azurecontainerapps.io` |
| Container registry | `cravesrm09prodlow6bf632` (`cravesrm09prodlow6bf632.azurecr.io`) |
| Key Vault | `kvcravesprodlowkmqgfy` |
| API Management | `apim-craves-prodlow-kmqgfy`; public host `api.craves.in` |
| Service Bus | `sb-craves-prodlow-kmqgfy` |
| PostgreSQL | `pg-craves-prodlow-kmqgfy` (`pg-craves-prodlow-kmqgfy.postgres.database.azure.com`) |
| Storage | `stcravesprodlowkmqgfy`; media `stcravesmediakmqgfy` |
| Redis | `amr-craves-prodlow-kmqgfy` |
| Azure Maps | `maps-craves-prodlow-kmqgfy` |
| Log Analytics / App Insights | `law-craves-prodlow-kmqgfy` / `appi-craves-prodlow-kmqgfy` |
| Front Door | profile `afd-craves-prodlow`, endpoint `craves-prodlow-721906c9-cfb3dyb2b7hnhee2.z02.azurefd.net`, WAF policy `craveswaf721906c9` |
| Email | `acs-craves-prodlow-721906c9`, `ecs-craves-prodlow-721906c9` (sender domain `notify.craves.in`) |
| DNS zone | `craves.in`: apex, `www`, `api` and `admin` point at the Front Door endpoint |
| Public hosts | `craves.in`, `www.craves.in`, `api.craves.in`, `admin.craves.in` |
| Migration backup | `stcravesbackup721906` in `rg-craves-migration-backup-centralindia` |
| GitHub repo | `rmorampudi09-arch/Craves-Build-platform` |
| Azure DevOps | org `rmorampudi09`, project `Craves`, service connection `Craves-RMORAMPUDI09-Service-Connection` |

Container apps (all in `cae-craves-prodlow-kmqgfy`, images from `cravesrm09prodlow6bf632`): `ca-craves-auth-service-prodlow`, `ca-craves-user-chef-service-prod`, `ca-craves-catalog-service-prodlo`, `ca-craves-order-service-prodlow`, `ca-craves-subscription-service-p`, `ca-craves-integration-service-pr`, `ca-craves-notification-service-p`, `ca-craves-referral-prodlow`, `ca-craves-delivery-intel-prodlow`, `ca-craves-web-prodlow` (behind `craves.in` and `www`), `ca-craves-admin-r92-ffe80e7c` (the admin portal, behind `admin.craves.in`). Planned, created by `Craves-Voice-Support`: `ca-craves-voice-prodlow` (the voice support line, reached by Exotel on its own FQDN) and the Foundry resource `ais-craves-voice-prodlow`. `ca-craves-referral-member-read` is internal only: part of the chef referral programme, with no traffic until its screens ship. The names are shortened where Azure limits required it; `config/production/azure-resource-inventory.json` holds the same values for scripts.

Each image tag is the GitHub commit it was built from. For an image pinned by digest, find its tag with `az acr manifest list-metadata -r cravesrm09prodlow6bf632 -n <repository>`. On 27 Oct 2026 every app behind Front Door or APIM ran a commit on `main`.

Leftovers (no traffic, not behind Front Door; do not deploy to them): `ca-craves-admin-web-prodlow`, an admin copy built on 30 Sep from the unmerged branch `fix/admin-operations-production-20260930`; and the manual job `cj-craves-referral-check-39033`, whose image registry `cravesramacr721906` no longer exists.

## Azure DevOps pipelines (rmorampudi09 / Craves)

Every pipeline you may run builds from GitHub `main`. All are manual (no triggers) except the health check.

| # | Pipeline | YAML on `main` | Use it for |
|---|---|---|---|
| 12 | `Craves-Customer-Web-Production` | `azure-pipelines-razorpay-customer-web.yml` | customer web (craves.in) image |
| 13 | `Craves-Approved-Chef-Publishing` | `azure-pipelines-approved-chef-publishing.yml` | approved chef publishing |
| 15 | `Craves-Customer-Location-Ola-Maps` | `azure-pipelines-customer-location-ola-maps.yml` | Ola Maps location release |
| 16 | `Craves-Support-Assistant` | `azure-pipelines-support-assistant.yml` | support assistant |
| 17 | `Craves-User-Chef-Release` | `azure-pipelines-rmorampudi09-address-readiness.yml` | user-chef service and address readiness |
| 19 | `Craves-Media-CDN` | `azure-pipelines-media-cdn.yml` | media CDN |
| 22 | `Craves-Production-Health-Check` | `azure-pipelines-production-stabilization.yml` | read-only health check, every 6 hours |
| 23 | `Craves-Chef-Onboarding-Release` | `azure-pipelines-chef-onboarding-release.yml` | chef onboarding release: backend, apim, web (also redeploys admin), catalog, media |
| 24 | `Craves-Referral-Chef-Release` | `azure-pipelines-referral-chef.yml` | chef referral programme: inspect, test, release, activate, verify |
| 28 | `Craves-Integration-Service-Release` | `azure-pipelines-integration-service.yml` | integration-service image from `main` (`imageTag` = the commit); no runtime change; its one plain secret, `referral-source-hmac`, is left as it is |
| 29 | `Craves-Rider-Fleet-APIM` | `azure-pipelines-rider-fleet-apim.yml` | rider and admin fleet APIs on `api.craves.in`; writes only with `confirmProductionChange`, then probes each route for a 401. Run it after integration-service, never during another release; undo with `azure-pipelines-rider-fleet-apim-rollback.yml` |
| (create once) | `Craves-Fleet-Engine` | `azure-pipelines-fleet-engine.yml` | rider fleet engine: tests, image and container app, all manual; deploys only with `confirmProductionChange` and a what-if that changes nothing but the engine's app (`infra/fleet-engine/README.md`) |
| (create once) | `Craves-Web-Certificate` | `azure-pipelines-web-letsencrypt-certificate.yml` | craves.in/www certificate: weekly renewal check, renews when fewer than 35 days remain (`infra/certificates/web-letsencrypt/README.md`) |
| (create once) | `Craves-Voice-Support` | `azure-pipelines-voice-support.yml` | voice support line: Foundry Voice Live resource, gateway `ca-craves-voice-prodlow`, kill switch (`docs/voice-support/README.md`) |
| (create once) | `Craves-Order-Service-Release` | `azure-pipelines-order-service.yml` | order-service image from `main` (`imageTag` = the commit); no runtime change |

Pipeline 18 (`azure-pipelines.yml`) fails on purpose: `AZURE_SERVICE_CONNECTION` stays unset because it can deploy `infra/main.bicep`.

**Turned off on 27 Oct 2026; never run, re-enable or recreate.** These ran old copies from the Azure Repos `Craves` repository, not GitHub `main`. Running one could put weeks-old code over newer live code. Their branches and history are kept as an archive.

| # | Old pipeline | Use instead |
|---|---|---|
| 3 | `Craves-RMORAMPUDI09-Product-Activation` | #17, or the pipeline for that service above |
| 4 | `Craves-RMORAMPUDI09-Finance-Referral-Completion` | #24 |
| 6 | `Craves` (chef registration fix) | #23 or #17 |
| 7, 8, 9, 10 | `Craves-Delivery-Borzo-Pidge-CI`, `Craves-Order-Delivery-120s`, `Craves-Integration-Delivery-120s`, `Craves-Delivery-Production-Activation` | their code is on `main`; release order/integration from `main` only |
| 11 | `Craves-Borzo-Secret-Binding` | none needed; the binding is live |
| 14 | `Craves (14)` | #23 |
| 20 | `Craves-Referral-Chef` | #24 |
| 21 | `Craves-Admin-Portal-Fix` | #23 (`operation=web` redeploys admin) |

If a release you need has no pipeline above, create a new one from GitHub `main` (Azure DevOps: New pipeline → GitHub → `rmorampudi09-arch/Craves-Build-platform` → existing YAML) and add it to this table in the same PR.

## Retired: never use

The first environment lived in another Azure account and is gone. Scripts that still use these names fail with "not found"; do not recreate them.

| What | Retired name |
|---|---|
| Subscription | `4f897b61-9b52-44b4-8cf1-bdac281cc1aa` |
| Tenant | `6ac26780-f774-41e0-bf31-45f5e6e7167d` |
| Resources | every name ending `l3ing6`: `cae-craves-prodlow-l3ing6`, `kvcravesprodlowl3ing6`, `apim-craves-prodlow-l3ing6` (`apim-craves-prodlow-l3ing6.azure-api.net`), `sb-craves-prodlow-l3ing6`, `pg-craves-prodlow-l3ing6`, `stcravesprodlowl3ing6` |
| Container registry | `cravesprodlowacr82121` (old release images were not copied) |
| Container Apps default domain | `happysand-aedc7165.centralindia.azurecontainerapps.io` |
| Email | `acs-craves-prodlow-4f897b61`, `ecs-craves-prodlow-4f897b61` |
| Front Door endpoint | `craves-prodlow-4f897b61-d4e6bvhscdbzbgbv.z01.azurefd.net` |
| Static Web App | `lemon-bay-06f924610.7.azurestaticapps.net` |
| Azure DevOps | org `ravitejamorampudi7777`, service connection `Craves-Dev-Service-Connection` |

Kept on purpose (old data or old builds): the mobile app's `LEGACY_PRODUCTION_API_ORIGINS` and the old menu-image URLs in `LegacyMenuImageRelocatorTest`. Dated documents (handovers, dated runbooks and release notes, launch-closure evidence) describe the retired environment and carry a "Historical" line at the top.

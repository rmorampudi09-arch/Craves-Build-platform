# advanced-features-service

Java 21 / Spring Boot 3.5 service for the Craves advanced features (handbook of 31 Oct 2026, Part B). It runs as its own
container app (`ca-craves-advanced-prod`, resource group `rg-craves-advanced-prod`), with its own database
(`craves_advanced_db`) and its own APIM APIs, so nothing here can break another Craves service.

## One feature = one isolated module

| Module | Package | Schema | API (via https://api.craves.in) | Contract | Switch |
|---|---|---|---|---|---|
| Food lists (E04) | `foodlists` | `adv_food_lists` | `/api/v1/advanced/food-lists`, `/api/v1/advanced/shared-food-lists` | `contracts/openapi/advanced/food-lists-v1.yaml` | `CRAVES_ADV_FOOD_LISTS_ENABLED` |
| Group orders (E13) | `grouporders` | `adv_group_orders` | `/api/v1/advanced/group-orders` | `group-orders-v1.yaml` | `CRAVES_ADV_GROUP_ORDERS_ENABLED` |
| Food facts (E19) | `foodfacts` | `adv_food_facts` | `/api/v1/advanced/food-facts` | `food-facts-v1.yaml` | `CRAVES_ADV_FOOD_FACTS_ENABLED` |
| Cuisine and diet taxonomy (E10) | `taxonomy` | `adv_taxonomy` | `/api/v1/advanced/taxonomy` | `taxonomy-v1.yaml` | `CRAVES_ADV_TAXONOMY_ENABLED` |
| Menu options and meal hours (E16) | `menuoptions` | `adv_menu_options` | `/api/v1/advanced/menu-options` | `menu-options-v1.yaml` | `CRAVES_ADV_MENU_OPTIONS_ENABLED` |
| Taste memory (E03) | `tastememory` | `adv_taste_memory` | `/api/v1/advanced/taste-memory` | `taste-memory-v1.yaml` | `CRAVES_ADV_TASTE_MEMORY_ENABLED` |
| Small batches and kitchen load (E05, E20) | `kitchencapacity` | `adv_kitchen_capacity` | `/api/v1/advanced/kitchen-capacity` | `kitchen-capacity-v1.yaml` | `CRAVES_ADV_KITCHEN_CAPACITY_ENABLED` |
| Promotions and coupons (E23) | `promotions` | `adv_promotions` | `/api/v1/advanced/promotions` | `promotions-v1.yaml` | `CRAVES_ADV_PROMOTIONS_ENABLED` |
| Party and bulk orders (E14) | `bulkorders` | `adv_bulk_orders` | `/api/v1/advanced/bulk-orders` | `bulk-orders-v1.yaml` | `CRAVES_ADV_BULK_ORDERS_ENABLED` |
| Corporate and team meals (E15) | `corporatemeals` | `adv_corporate_meals` | `/api/v1/advanced/corporate-meals` | `corporate-meals-v1.yaml` | `CRAVES_ADV_CORPORATE_MEALS_ENABLED` |
| Order amendments and substitutions (E17) | `orderamendments` | `adv_order_amendments` | `/api/v1/advanced/order-amendments` | `order-amendments-v1.yaml` | `CRAVES_ADV_ORDER_AMENDMENTS_ENABLED` |
| Reports, disputes and risk flags (E29) | `trust` | `adv_trust` | `/api/v1/advanced/trust` | `trust-v1.yaml` | `CRAVES_ADV_TRUST_ENABLED` |
| Experiments and product analytics (E30) | `experiments` | `adv_experiments` | `/api/v1/advanced/experiments` | `experiments-v1.yaml` | `CRAVES_ADV_EXPERIMENTS_ENABLED` |
| Post-order partner offers (E36) | `partner-offers` | `adv_partner_offers` | `/api/v1/advanced/partner-offers` | `partner-offers-v1.yaml` | `CRAVES_ADV_PARTNER_OFFERS_ENABLED` |
| Chef business analytics (E21) | `chef-insights` | `adv_chef_insights` (no tables) | `/api/v1/advanced/chef-insights` | `chef-insights-v1.yaml` | `CRAVES_ADV_CHEF_INSIGHTS_ENABLED` |
| Demand forecasting (E22) | `demand-forecast` | `adv_demand_forecast` (no tables) | `/api/v1/advanced/demand-forecast` | `demand-forecast-v1.yaml` | `CRAVES_ADV_DEMAND_FORECAST_ENABLED` |
| Saved feed, recovery, familiarity (E01, E02, E06) | `savedfeed` | `adv_saved_feed` | `/api/v1/advanced/saved-feed` | `saved-feed-v1.yaml` | `CRAVES_ADV_SAVED_FEED_ENABLED` |
| Personalized ranking (E07) | `personalized` | `adv_personalized` (no tables) | `/api/v1/advanced/personalized` | `personalized-v1.yaml` | `CRAVES_ADV_PERSONALIZED_ENABLED` |
| Semantic search (E09) | `semanticsearch` | `adv_semantic_search` | `/api/v1/advanced/semantic-search` | `semantic-search-v1.yaml` | `CRAVES_ADV_SEMANTIC_SEARCH_ENABLED` (dish index: `CRAVES_ADV_CATALOG_INTERNAL_ORIGIN`, by meaning: `CRAVES_ADV_SEARCH_EMBEDDINGS_*`, `docs/runbooks/dish-search.md`) |
| Conversational AI search (E08) | `aisearch` | `adv_ai_search` (no tables) | `/api/v1/advanced/ai-search` | `ai-search-v1.yaml` | `CRAVES_ADV_AI_SEARCH_ENABLED` (needs `CRAVES_ADV_AI_SEARCH_URL`, `_MODEL`, `_KEY`) |
| Live order activity (E39) | `liveactivities` | `adv_live_activities` | `/api/v1/advanced/live-activities` | `live-activities-v1.yaml` | `CRAVES_ADV_LIVE_ACTIVITIES_ENABLED` |
| Policies: serviceability, cancellation/refund, provider ranking, notification frequency (015, 062, 072, 088) | `policies` | `adv_policies` | `/api/v1/advanced/policies` | `policies-v1.yaml` | `CRAVES_ADV_POLICIES_ENABLED` |
| Account deletion requests (privacy) | `accountdeletion` | `adv_account_deletion` | `/api/v1/advanced/account-deletion` | `account-deletion-v1.yaml` | `CRAVES_ADV_ACCOUNT_DELETION_ENABLED` |
| Download my data (privacy) | `mydata` | `adv_my_data` (no tables) | `/api/v1/advanced/my-data` | `my-data-v1.yaml` | `CRAVES_ADV_MY_DATA_ENABLED` |
| Private taste data (E40) | `tastedata` | `adv_taste_data` | `/api/v1/advanced/my-taste-data` | `taste-data-v1.yaml` | `CRAVES_ADV_TASTE_DATA_ENABLED` |
| Feature switches | `platform.module` | – | `/api/v1/advanced/features` (public), `/modules` (staff) | `advanced-v1.yaml` | – |

Each module migrates its own schema with its own Flyway history. If one module's migration fails, or its switch is off,
only that module answers `503 FEATURE_UNAVAILABLE` / `FEATURE_DISABLED`; the rest keep serving (`ModuleRuntime`,
`ModuleGateFilter`, proven by `PlatformIT`). Each module also has its own concurrency budget (`CRAVES_ADV_MODULE_CONCURRENCY`, default 64).

## For the frontend

- Every route lives under `https://api.craves.in/api/v1/advanced/…` (one gateway API, so new modules need no gateway change). Send the user's Craves access token (`Authorization: Bearer …`), the same token the other APIs take; each operation's `x-craves-auth` in the contract says whether it is `public`, `user` or `staff`.
- The OpenAPI files in `contracts/openapi/advanced/` are generated from the code by `ContractsIT`, so they are always current.
- `GET /api/v1/advanced/features` (no sign-in) lists every feature with `enabled`/`available`: hide UI for features that are off.
- Errors: `{timestamp, code, message, details, correlationId}`; send `X-Correlation-ID` to trace a request.
- Create calls accept `Idempotency-Key` (8–128 chars): a retry returns the first response with `Idempotent-Replayed: true`.
- Updates that can race accept `If-Match: "<version>"` and answer `412 VERSION_MISMATCH` when stale.
- Money is integer paise. Times are ISO-8601 UTC.

## Security

RS256 JWTs verified exactly like the other services (issuer, audience, UUID subject, `roles`, `token_version`), staff tokens
re-checked live with Auth (`X-Craves-Admin-Session: verified-v1`), deny-by-default routes, ownership checks in every service
method, no-store responses, share tokens stored only as SHA-256, chef ownership confirmed with Catalog using the chef's own token.

The one exception to deny-by-default is `POST /internal/v1/account-erasure` (and `/blockers`, `/prepare`), called by the auth-service deletion
coordinator: no token, but the header `X-Craves-Internal-Secret` must equal `CRAVES_INTERNAL_SERVICE_SECRET` (401 otherwise; 503 while the secret is unset).
It erases the person in every module, including switched-off ones whose schema was migrated once; `my-taste-data` erase still skips switched-off modules.

## Build and test

```bash
# disposable PostgreSQL 16 (CI uses a service container)
export ADV_TEST_JDBC_URL=jdbc:postgresql://127.0.0.1:55432/postgres ADV_TEST_DB_USER=postgres ADV_TEST_DB_PASSWORD=...
mvn -B -ntp clean verify                      # unit + integration tests, contract drift check
ADV_WRITE_CONTRACTS=true mvn -B -ntp verify   # after an API change: regenerate contracts + APIM routes, then commit
```

## Deploy

One-time setup (owner, Azure Cloud Shell): `curl -fsSL https://raw.githubusercontent.com/rmorampudi09-arch/Craves-Build-platform/main/infra/advanced-features/setup-once.sh | bash`
(resource group, Key Vault, database, container app, gateway API `craves-adv-v1`, alerts, lock, release pipeline). After that a merge to `main` deploys through
Azure DevOps `release-advanced` (canary, auto-rollback) and the workflow "Advanced features live smoke" checks every route through api.craves.in.

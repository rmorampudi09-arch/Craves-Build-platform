# Smart search and Ask Craves on Azure AI Search

Smart search (M19, `/api/v1/advanced/semantic-search/dishes`) and Ask Craves (M20, `/api/v1/advanced/ai-search/dishes`) look dishes up in an Azure AI Search index, then ask Catalog which of them are sold and deliverable at that place right now. The index only decides the order; Catalog decides what is shown. Without the settings below, or when the index is slow, down or empty, both search Catalog's text as they did before.

The `advanced` app creates the index and fills it itself every 10 minutes: it reads every dish on sale from Catalog, sends only what changed and removes what is gone. There is nothing to import by hand, and the index can be deleted at any time: the next run builds it again.

Run the commands in Azure Cloud Shell, in the subscription named in `production-environment.md`. Steps 1 and 2 create Azure resources: the owner says yes first.

## Before you start

- `catalog` must run a build that has `GET /api/v1/catalog/internal/menu-items` (deploy `catalog` first, then `advanced`: `deploy-container-apps.md`). With an older `catalog` the log says `Catalog's dish feed answered HTTP 404` and the index stays empty.
- `advanced` must have `CRAVES_INTERNAL_SERVICE_SECRET`, with the same value as `catalog`. A different value shows as `HTTP 403` in the log.
- `CRAVES_INTERNAL_AUTH_ENFORCED_PATHS` on `catalog` must not cover `/api/v1/catalog/internal/**` (it is empty by default): `advanced` sends the shared key, not a signed caller token.

## 1. Create the search service (Free)

```bash
RG=rg-craves-prod; VAULT=kv-craves-cae6fb
SEARCH=srch-craves-prod          # the name must be free worldwide; it becomes https://<name>.search.windows.net
az search service create -g $RG -n $SEARCH --sku free -l centralindia -o none
az search service show -g $RG -n $SEARCH --query "{sku:sku.name,state:provisioningState}" -o table
```

One Free service is allowed per subscription. Put its two keys in Key Vault without printing them:

```bash
az keyvault secret set --vault-name $VAULT -n craves-search-admin-key -o none \
  --value "$(az search service admin-key list -g $RG --search-service-name $SEARCH --query primaryKey -o tsv)"
az keyvault secret set --vault-name $VAULT -n craves-search-query-key -o none \
  --value "$(az search service query-key list -g $RG --search-service-name $SEARCH --query '[0].key' -o tsv)"
```

Older Azure CLI versions use `az search admin-key show --service-name` and `az search query-key list --service-name`.

## 2. Create the embedding deployment (optional)

With embeddings, search also finds dishes by meaning ("something light for a fever"). Without them it matches words, filters and distance only, and everything else works the same. It can be added later: the next runs add the vectors.

```bash
az cognitiveservices account deployment create -g $RG -n aoai-craves-prod --deployment-name text-embedding-3-small \
  --model-name text-embedding-3-small --model-version 1 --model-format OpenAI --sku-name GlobalStandard --sku-capacity 100
az keyvault secret set --vault-name $VAULT -n craves-search-embeddings-key -o none \
  --value "$(az cognitiveservices account keys list -g $RG -n aoai-craves-prod --query key1 -o tsv)"
```

- `--sku-capacity 100` allows 100,000 tokens a minute. It is a limit, not a charge. A small limit only makes the first fill slower.
- In South India this model is offered as Global Standard or Data Zone Standard, not as regional Standard. Global Standard may process the text outside India. The text is dish names, categories and descriptions, and the words people search for; no name, phone, address or account goes with it. Whether that is acceptable is the owner's decision.
- Use a `text-embedding-3` model: the service asks for 512 numbers per text, which older models refuse.

## 3. Settings on the `advanced` app

| Variable | Value |
|---|---|
| `CRAVES_ADV_SEARCH_INDEX_URL` | `https://<name>.search.windows.net` |
| `CRAVES_ADV_SEARCH_QUERY_KEY` | secret reference; switches searching on |
| `CRAVES_ADV_SEARCH_ADMIN_KEY` | secret reference; switches filling on |
| `CRAVES_ADV_CATALOG_INTERNAL_ORIGIN` | Catalog's address inside the environment: `https://<catalog fqdn>` (below), or `http://catalog` |
| `CRAVES_ADV_SEARCH_EMBEDDINGS_URL` | optional: `https://aoai-craves-prod.openai.azure.com/openai/v1/embeddings` |
| `CRAVES_ADV_SEARCH_EMBEDDINGS_KEY` | optional, secret reference |
| `CRAVES_ADV_SEARCH_EMBEDDINGS_MODEL` | optional: the deployment's name, `text-embedding-3-small` by default |
| `CRAVES_ADV_SEARCH_INDEX_NAME` | optional, `craves-dishes` by default |
| `CRAVES_ADV_SEARCH_INDEX_MINUTES` | optional, `10` by default |

```bash
IDENTITY=$(az identity show -g $RG -n id-craves-apps --query id -o tsv)      # it needs the Key Vault Secrets User role on the vault
KV=https://$VAULT.vault.azure.net/secrets
az containerapp secret set -g $RG -n advanced -o none --secrets \
  "search-query-key=keyvaultref:$KV/craves-search-query-key,identityref:$IDENTITY" \
  "search-admin-key=keyvaultref:$KV/craves-search-admin-key,identityref:$IDENTITY" \
  "search-embeddings-key=keyvaultref:$KV/craves-search-embeddings-key,identityref:$IDENTITY"
CATALOG=$(az containerapp show -g $RG -n catalog --query properties.configuration.ingress.fqdn -o tsv)
az containerapp update -g $RG -n advanced -o none --set-env-vars \
  CRAVES_ADV_SEARCH_INDEX_URL=https://$SEARCH.search.windows.net \
  CRAVES_ADV_SEARCH_QUERY_KEY=secretref:search-query-key \
  CRAVES_ADV_SEARCH_ADMIN_KEY=secretref:search-admin-key \
  CRAVES_ADV_CATALOG_INTERNAL_ORIGIN=https://$CATALOG \
  CRAVES_ADV_SEARCH_EMBEDDINGS_URL=https://aoai-craves-prod.openai.azure.com/openai/v1/embeddings \
  CRAVES_ADV_SEARCH_EMBEDDINGS_KEY=secretref:search-embeddings-key
```

Leave the two embeddings lines and the third secret out when step 2 was skipped. `az containerapp update` makes a new revision with the same image. Write the new settings into the archived app definition too, or the next person who applies it removes them.

Ask Craves also needs its chat model, or it answers 503 `AI_SEARCH_NOT_CONFIGURED`: `CRAVES_ADV_AI_SEARCH_URL=https://aoai-craves-prod.openai.azure.com/openai/v1/chat/completions`, `CRAVES_ADV_AI_SEARCH_MODEL=vision` (the deployment's name), `CRAVES_ADV_AI_SEARCH_KEY_HEADER=api-key` and `CRAVES_ADV_AI_SEARCH_KEY` as a secret reference (the same Azure OpenAI key as above).

## 4. Check it

1. The first fill starts 1 to 2 minutes after the app is up:

   ```bash
   az containerapp logs show -g $RG -n advanced --tail 300 --format text | grep -i -E 'dish index|embeddings'
   ```

   Expected: `Dish index: <n> dishes on sale, <n> sent, 0 removed`. The run after that says `0 sent` when nothing changed.
2. The number of dishes in the index:

   ```bash
   curl -s "https://$SEARCH.search.windows.net/indexes('craves-dishes')/docs/\$count?api-version=2026-04-01" \
     -H "api-key: $(az keyvault secret show --vault-name $VAULT -n craves-search-query-key --query value -o tsv)"
   ```
3. A search near a kitchen:

   ```bash
   curl -s "https://api.craves.in/api/v1/advanced/semantic-search/dishes?q=veg%20paneer%20under%20200&latitude=17.44&longitude=78.39&radiusMeters=10000"
   ```

   Expected: `plan.foodType` is `VEG`, `plan.maxPricePaise` is `20000`, every dish has `foodType` `VEG`, and a dish that says only "paneer" is found too. Without the index the scores are 1, 2 or 3; with it they count down from the number of dishes the index found.

| Log line | Meaning |
|---|---|
| `Dish index settings are incomplete or invalid` | the address is not a plain `https://` address, or a key is missing |
| `Dish index fill stopped ... Catalog's dish feed answered HTTP 403` / `404` | the internal secret differs from `catalog`'s / `catalog` is too old, or the address does not reach it |
| `Dish index fill stopped ... is missing or not usable` | `CRAVES_INTERNAL_SERVICE_SECRET` or `CRAVES_ADV_CATALOG_INTERNAL_ORIGIN` is wrong |
| `Dish index fill stopped ... CATALOG_UNAVAILABLE` / `DISH_INDEX_UNAVAILABLE` with `not answering` | no answer from that address: check the address, or wait for the next run |
| `Dish index fill stopped ... create or update answered HTTP 400` | the code changed a field that Azure cannot change: set a new `CRAVES_ADV_SEARCH_INDEX_NAME`, check it, then delete the old index |
| `Dish index fill stopped ... dish index ... answered HTTP 403` | wrong key for the address (a query key cannot fill) |
| `Dish index refused <n> changes` | usually the Free storage is full (below) |
| `Search embeddings answered HTTP 429` | the deployment's limit per minute; the next run goes on from there |

Searches, answers and keys are never logged.

## 5. Switch it off

```bash
az containerapp update -g $RG -n advanced -o none --remove-env-vars CRAVES_ADV_SEARCH_INDEX_URL
```

Both searches go back to Catalog's text search at once; nothing else changes, and the everyday filters ("veg", "under 200") stay. Removing only `CRAVES_ADV_SEARCH_EMBEDDINGS_URL` keeps the index and stops the embedding calls. Deleting the search service is optional and loses nothing.

A key change: write the new key to Key Vault, then restart the app's revision so that it reads the secret again.

## 6. Cost, and when Free is too small

Prices from Azure's public price list for Central India on 23 Dec 2026, in US dollars, before tax.

| What | Cost |
|---|---|
| Azure AI Search, Free | 0 |
| Azure AI Search, Basic (1 unit) | 0.133 an hour, about 97 a month, whether it is used or not |
| Embeddings (`text-embedding-3-small`) | 0.02 to 0.03 for a million tokens: a few thousand dishes cost less than one cent, once; after that only changed texts and people's searches |

Free gives 50 MB, 3 indexes, shared hardware and no guarantee, and cannot be scaled up; Microsoft may delete one that is not used for a long time. The fill every 10 minutes keeps it in use. Our estimate, not measured: 5 to 10 KB for a dish with its vector, so room for about 5,000 dishes, and several times that without vectors.

Move to Basic when one of these is true: the log says `Dish index refused`; the portal (the service, Usage) shows more than 40 MB; searches often fall back (`Dish index search answered HTTP 429` or `503`, or `failed`). Free cannot be upgraded: create a Basic service under a new name (step 1 with `--sku basic`), store its keys, change `CRAVES_ADV_SEARCH_INDEX_URL` and delete the Free one after a check. The first run fills the new service; until then searches use Catalog.
